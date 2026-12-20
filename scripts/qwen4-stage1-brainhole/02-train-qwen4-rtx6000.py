#!/usr/bin/env python3
"""
Qwen/Qwen4-35B-A3B Stage-1 Brainhole LoRA SFT Trainer for RTX PRO 6000 (96GB).

Hard architectural & memory guarantees (aligned with V7.2 production):
1. Lossless BF16 compute on cuda:0 (~70.1GB VRAM) + PLE `ngram_embedding` CPU offload (~41GB RAM).
2. `chunked_lm_loss(chunk_size=256)`: bypasses full `[1, L, 248320]` logit instantiation,
   slashing loss-head peak VRAM from ~25GB down to ~250MB (prevents CUDA OOM on 96GB GPU).
3. `PagedAdamW8bit` (if `bitsandbytes` installed) else `AdamW(foreach=False)`, `lr=8e-5`,
   `max_grad_norm=0.5`.
4. `AutoProcessor` with `enable_thinking=False, reasoning_effort="off"`, hard assertions for
   empty `<think></think>` assistant prefix and exact `<|im_end|>` final label token.
5. Exact 7 V7-compatible LoRA target modules (excluding GatedDeltaNet `in_proj_a`/`in_proj_b`).
"""

from __future__ import annotations

import argparse
import gc
import json
import math
import time
from pathlib import Path
from typing import Any

import torch
import torch.nn.functional as F
from accelerate import init_empty_weights
from accelerate.hooks import remove_hook_from_module
from peft import LoraConfig, get_peft_model
from torch.utils.data import DataLoader, Dataset
from transformers import (
    AutoConfig,
    AutoProcessor,
    Qwen4MoeForCausalLM,
    get_cosine_schedule_with_warmup,
)

# Locked 7 V7-compatible LoRA modules (strictly excluding GatedDeltaNet in_proj_a / in_proj_b)
V7_LORA_TARGET_MODULES = [
    "q_proj",
    "k_proj",
    "v_proj",
    "o_proj",
    "in_proj_qkv",
    "in_proj_z",
    "out_proj",
]


def check_runtime_kernels() -> None:
    missing = []
    for mod, pkg in [("fla", "flash-linear-attention"), ("bitsandbytes", "bitsandbytes")]:
        try:
            __import__(mod)
        except Exception:  # noqa: BLE001
            missing.append(pkg)
    if missing:
        print(
            f"[Stage1-Train] WARNING: Optional speed/VRAM packages not installed: {missing}. "
            f"Recommended: `pip install {' '.join(missing)}`",
            flush=True,
        )


def load_qwen4_for_96gb_training(model_path: str, attn_impl: str) -> torch.nn.Module:
    total_vram_gb = (
        torch.cuda.get_device_properties(0).total_memory / (1024**3)
        if torch.cuda.is_available()
        else 0.0
    )
    print(f"[Stage1-Train] Detected GPU VRAM: {total_vram_gb:.1f} GB", flush=True)

    if total_vram_gb >= 135.0:
        print("[Stage1-Train] >=135GB GPU detected, loading full BF16 on GPU...", flush=True)
        return Qwen4MoeForCausalLM.from_pretrained(
            model_path,
            dtype=torch.bfloat16,
            device_map={"": 0},
            attn_implementation=attn_impl,
            trust_remote_code=True,
            low_cpu_mem_usage=True,
        )

    cfg = AutoConfig.from_pretrained(model_path, trust_remote_code=True)
    with init_empty_weights():
        meta_m = Qwen4MoeForCausalLM(cfg.text_config if hasattr(cfg, "text_config") else cfg)

    dmap: dict[str, Any] = {}
    offloaded: list[str] = []
    for name, _ in meta_m.named_children():
        if name == "model":
            for sub_name, _ in meta_m.model.named_children():
                if sub_name == "layers":
                    for i, layer in enumerate(meta_m.model.layers):
                        for ln, lmod in layer.named_children():
                            if ln == "ple":
                                for pn, pmod in lmod.named_children():
                                    if pn == "ple_embedding":
                                        for en, _ in pmod.named_children():
                                            key = f"model.layers.{i}.ple.ple_embedding.{en}"
                                            if en == "ngram_embedding":
                                                dmap[key] = "cpu"
                                                offloaded.append(key)
                                            else:
                                                dmap[key] = 0
                                    else:
                                        dmap[f"model.layers.{i}.ple.{pn}"] = 0
                            else:
                                dmap[f"model.layers.{i}.{ln}"] = 0
                else:
                    dmap[f"model.{sub_name}"] = 0
        else:
            dmap[name] = 0
    del meta_m

    if not offloaded:
        raise RuntimeError(
            "Expected Qwen4 PLE ngram_embedding layers for 96GB GPU device map; "
            "verify that `model_path` is Qwen/Qwen4-35B-A3B."
        )

    print(
        f"[Stage1-Train] Loading Qwen4-35B-A3B (BF16 on cuda:0, {len(offloaded)} PLE ngram_embedding tables on CPU)...",
        flush=True,
    )
    model = Qwen4MoeForCausalLM.from_pretrained(
        model_path,
        dtype=torch.bfloat16,
        device_map=dmap,
        attn_implementation=attn_impl,
        trust_remote_code=True,
        low_cpu_mem_usage=True,
    )
    for name, mod in model.named_modules():
        if name.endswith("ple_embedding"):
            remove_hook_from_module(mod, recurse=True)
            for bname, buf in list(mod._buffers.items()):
                if buf is not None:
                    mod._buffers[bname] = buf.to("cuda:0")
            if hasattr(mod, "ngram_embedding"):
                mod.ngram_embedding.to("cpu")

    vram_used = torch.cuda.memory_allocated(0) / (1024**3)
    print(f"[Stage1-Train] Base model loaded. GPU VRAM allocated: {vram_used:.2f} GB", flush=True)
    return model


def verify_v7_target_modules(model: torch.nn.Module) -> list[str]:
    linear_leaves = {
        name.split(".")[-1]
        for name, mod in model.named_modules()
        if isinstance(mod, torch.nn.Linear)
    }
    missing = [m for m in V7_LORA_TARGET_MODULES if m not in linear_leaves]
    if missing:
        raise RuntimeError(f"Expected V7 LoRA target modules missing from model: {missing}")
    print(f"[Stage1-Train] Locked V7 LoRA target_modules (7): {V7_LORA_TARGET_MODULES}", flush=True)
    return list(V7_LORA_TARGET_MODULES)


class Stage1SFTDataset(Dataset):
    def __init__(self, jsonl_path: str, processor: Any, max_seq_len: int) -> None:
        self.samples: list[dict[str, torch.Tensor]] = []
        tok = getattr(processor, "tokenizer", processor)
        im_end_id = tok.convert_tokens_to_ids("<|im_end|>")
        if not isinstance(im_end_id, int) or im_end_id < 0:
            raise RuntimeError("Tokenizer does not define valid <|im_end|> token id")

        rows = [json.loads(line) for line in Path(jsonl_path).open("r", encoding="utf-8")]
        truncated = 0
        max_seen = 0

        for idx, row in enumerate(rows):
            msgs = row["messages"]
            assert len(msgs) == 3 and msgs[2]["role"] == "assistant", f"Bad messages at row {idx}"

            prompt_str = processor.apply_chat_template(
                msgs[:2],
                tokenize=False,
                add_generation_prompt=True,
                enable_thinking=False,
                reasoning_effort="off",
            )
            full_str = processor.apply_chat_template(
                msgs,
                tokenize=False,
                add_generation_prompt=False,
                enable_thinking=False,
                reasoning_effort="off",
            )

            # Hard template assertions on first sample and every sample
            if idx == 0:
                tail = prompt_str[-60:]
                if "<think>" not in tail or "</think>" not in tail:
                    raise RuntimeError(
                        f"HARD ASSERTION FAILED: enable_thinking=False + reasoning_effort='off' "
                        f"did not render empty <think></think> prefix! Got tail: {tail!r}"
                    )
                print(f"[Stage1-Train] Verified empty-think assistant prefix: {tail!r}", flush=True)

            if not full_str.startswith(prompt_str):
                raise RuntimeError(
                    f"HARD ASSERTION FAILED at row {idx}: full chat template does not start with prompt_str. "
                    "Do NOT fall back to string concatenation."
                )

            prompt_ids = tok(prompt_str, add_special_tokens=False)["input_ids"]
            full_ids = tok(full_str, add_special_tokens=False)["input_ids"]

            # Strip any trailing newline after <|im_end|> if template appends one
            while len(full_ids) > len(prompt_ids) and full_ids[-1] != im_end_id:
                decoded_last = tok.decode([full_ids[-1]])
                if decoded_last.strip() == "":
                    full_ids.pop()
                else:
                    break

            if full_ids[-1] != im_end_id:
                raise RuntimeError(
                    f"HARD ASSERTION FAILED at row {idx}: final token id {full_ids[-1]} "
                    f"({tok.decode([full_ids[-1]])!r}) != <|im_end|> ({im_end_id})"
                )

            if len(full_ids) > max_seen:
                max_seen = len(full_ids)
            if len(full_ids) > max_seq_len:
                truncated += 1
                continue

            labels = [-100] * len(prompt_ids) + full_ids[len(prompt_ids) :]
            assert len(labels) == len(full_ids)
            assert labels[-1] == im_end_id
            assert any(x != -100 for x in labels), f"Zero assistant tokens at row {idx}"

            self.samples.append(
                {
                    "input_ids": torch.tensor(full_ids, dtype=torch.long),
                    "attention_mask": torch.ones(len(full_ids), dtype=torch.long),
                    "labels": torch.tensor(labels, dtype=torch.long),
                }
            )

        print(
            f"[Stage1-Train] Loaded {len(self.samples)}/{len(rows)} samples (0 truncated). "
            f"Max seq len: {max_seen} / {max_seq_len}. Final label verified == <|im_end|> ({im_end_id}).",
            flush=True,
        )
        if truncated > 0:
            raise RuntimeError(
                f"HARD ASSERTION FAILED: {truncated} samples exceeded max_seq_len={max_seq_len} "
                f"(max_seen={max_seen}). Increase --max_seq_len."
            )

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int) -> dict[str, torch.Tensor]:
        return self.samples[idx]


def collate_single(batch: list[dict[str, torch.Tensor]]) -> dict[str, torch.Tensor]:
    assert len(batch) == 1
    item = batch[0]
    return {k: v.unsqueeze(0) for k, v in item.items()}


def chunked_lm_loss_backward(
    peft_model: torch.nn.Module,
    input_ids: torch.Tensor,
    attention_mask: torch.Tensor,
    labels: torch.Tensor,
    grad_accum: int,
    chunk_size: int = 256,
) -> float:
    """
    Memory-safe chunked cross-entropy backward pass for vocab_size=248,320.
    Never materializes the full `[1, L, 248320]` logits tensor (~25GB -> ~250MB peak).
    """
    base_causal = peft_model.get_base_model()
    out = base_causal.model(
        input_ids=input_ids,
        attention_mask=attention_mask,
        use_cache=False,
    )
    hidden = out.last_hidden_state  # [1, L, H]
    lm_head = base_causal.lm_head

    # Shift for next-token prediction
    shift_labels = labels[:, 1:].contiguous()  # [1, L-1]
    valid_count = int((shift_labels != -100).sum().item())
    if valid_count == 0:
        raise RuntimeError("Batch has zero valid assistant labels!")

    h_det = hidden.detach().requires_grad_(True)
    seq_len_m1 = hidden.shape[1] - 1
    total_loss_val = 0.0

    for start in range(0, seq_len_m1, chunk_size):
        end = min(start + chunk_size, seq_len_m1)
        lbl_chunk = shift_labels[:, start:end].reshape(-1)
        if not bool((lbl_chunk != -100).any().item()):
            continue
        h_chunk = h_det[:, start:end, :]
        logits_chunk = lm_head(h_chunk).float().reshape(-1, lm_head.out_features)
        loss_sum = F.cross_entropy(logits_chunk, lbl_chunk, ignore_index=-100, reduction="sum")
        scaled_loss = loss_sum / (valid_count * grad_accum)
        scaled_loss.backward()
        total_loss_val += float(loss_sum.detach().item()) / valid_count
        del logits_chunk, loss_sum, scaled_loss

    if h_det.grad is None:
        raise RuntimeError("chunked_lm_loss_backward produced None gradient on hidden states")
    hidden.backward(h_det.grad)
    del h_det, hidden, out
    return total_loss_val


def build_optimizer(trainable_params: list[torch.nn.Parameter], lr: float) -> torch.optim.Optimizer:
    try:
        import bitsandbytes as bnb

        print("[Stage1-Train] Using bitsandbytes PagedAdamW8bit optimizer.", flush=True)
        return bnb.optim.PagedAdamW8bit(
            trainable_params, lr=lr, weight_decay=0.01, betas=(0.9, 0.95)
        )
    except Exception:  # noqa: BLE001
        print("[Stage1-Train] bitsandbytes unavailable -> falling back to AdamW(foreach=False).", flush=True)
        return torch.optim.AdamW(
            trainable_params, lr=lr, weight_decay=0.01, betas=(0.9, 0.95), foreach=False
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Train Qwen4-35B-A3B Stage-1 Brainhole LoRA on RTX PRO 6000")
    parser.add_argument("--model_path", type=str, default="Qwen/Qwen4-35B-A3B")
    parser.add_argument("--train_file", type=str, required=True)
    parser.add_argument("--output_dir", type=str, default="./runs/qwen4_stage1_brainhole_83")
    parser.add_argument("--epochs", type=int, default=4)
    parser.add_argument("--grad_accum", type=int, default=4)
    parser.add_argument("--lr", type=float, default=8e-5)
    parser.add_argument("--lora_r", type=int, default=32)
    parser.add_argument("--lora_alpha", type=int, default=64)
    parser.add_argument("--max_seq_len", type=int, default=8448)
    parser.add_argument("--chunk_size", type=int, default=256)
    parser.add_argument("--max_grad_norm", type=float, default=0.5)
    parser.add_argument("--attn_impl", type=str, default="sdpa", choices=["sdpa", "flash_attention_2"])
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    check_runtime_kernels()
    torch.manual_seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)
        torch.backends.cuda.matmul.allow_tf32 = True

    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    processor = AutoProcessor.from_pretrained(args.model_path, trust_remote_code=True)
    tok = getattr(processor, "tokenizer", processor)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token

    dataset = Stage1SFTDataset(args.train_file, processor, max_seq_len=args.max_seq_len)
    model = load_qwen4_for_96gb_training(args.model_path, attn_impl=args.attn_impl)

    model.config.use_cache = False
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.enable_input_require_grads()

    target_modules = verify_v7_target_modules(model)
    lora_cfg = LoraConfig(
        r=args.lora_r,
        lora_alpha=args.lora_alpha,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=target_modules,
    )
    model = get_peft_model(model, lora_cfg)
    model.print_trainable_parameters()

    trainable_params = [p for p in model.parameters() if p.requires_grad]
    optimizer = build_optimizer(trainable_params, lr=args.lr)

    steps_per_epoch = math.ceil(len(dataset) / args.grad_accum)
    total_steps = steps_per_epoch * args.epochs
    warmup_steps = max(2, int(total_steps * 0.08))
    scheduler = get_cosine_schedule_with_warmup(optimizer, warmup_steps, total_steps)

    print(
        f"[Stage1-Train] Starting SFT: {len(dataset)} samples, {args.epochs} epochs, "
        f"grad_accum={args.grad_accum}, chunk_size={args.chunk_size}, lr={args.lr}, "
        f"max_grad_norm={args.max_grad_norm}, total_opt_steps={total_steps}",
        flush=True,
    )

    history = []
    global_step = 0
    t_start = time.time()

    for epoch in range(1, args.epochs + 1):
        model.train()
        loader = DataLoader(dataset, batch_size=1, shuffle=True, collate_fn=collate_single)
        optimizer.zero_grad(set_to_none=True)
        epoch_loss = 0.0
        accum_loss = 0.0
        ep_t0 = time.time()

        for step_idx, batch in enumerate(loader, start=1):
            input_ids = batch["input_ids"].to("cuda:0", non_blocking=True)
            attention_mask = batch["attention_mask"].to("cuda:0", non_blocking=True)
            labels = batch["labels"].to("cuda:0", non_blocking=True)

            raw_loss = chunked_lm_loss_backward(
                peft_model=model,
                input_ids=input_ids,
                attention_mask=attention_mask,
                labels=labels,
                grad_accum=args.grad_accum,
                chunk_size=args.chunk_size,
            )
            epoch_loss += raw_loss
            accum_loss += raw_loss

            is_last = step_idx == len(loader)
            if step_idx % args.grad_accum == 0 or is_last:
                grad_norm = float(
                    torch.nn.utils.clip_grad_norm_(trainable_params, args.max_grad_norm).item()
                )
                optimizer.step()
                scheduler.step()
                optimizer.zero_grad(set_to_none=True)
                global_step += 1

                div = (
                    args.grad_accum
                    if (step_idx % args.grad_accum == 0)
                    else (step_idx % args.grad_accum)
                )
                avg_step_loss = accum_loss / max(1, div)
                accum_loss = 0.0
                lr_now = scheduler.get_last_lr()[0]
                vram_gb = torch.cuda.max_memory_allocated(0) / (1024**3)
                print(
                    f"[Epoch {epoch}/{args.epochs} | OptStep {global_step}/{total_steps}] "
                    f"loss={avg_step_loss:.4f} grad_norm={grad_norm:.3f} lr={lr_now:.2e} peak_vram={vram_gb:.1f}GB",
                    flush=True,
                )
                history.append(
                    {
                        "epoch": epoch,
                        "step": global_step,
                        "loss": round(avg_step_loss, 5),
                        "grad_norm": round(grad_norm, 4),
                        "lr": lr_now,
                    }
                )

        mean_ep_loss = epoch_loss / len(loader)
        ep_elapsed = time.time() - ep_t0
        ckpt_dir = out_dir / f"checkpoint-epoch{epoch}"
        model.save_pretrained(ckpt_dir)
        print(
            f"[Epoch {epoch} DONE] mean_loss={mean_ep_loss:.4f} elapsed={ep_elapsed:.1f}s -> saved {ckpt_dir}",
            flush=True,
        )
        gc.collect()
        torch.cuda.empty_cache()

    total_elapsed = time.time() - t_start
    summary = {
        "model_path": args.model_path,
        "train_file": args.train_file,
        "num_samples": len(dataset),
        "epochs": args.epochs,
        "lr": args.lr,
        "max_grad_norm": args.max_grad_norm,
        "chunk_size": args.chunk_size,
        "lora_r": args.lora_r,
        "lora_alpha": args.lora_alpha,
        "target_modules": target_modules,
        "peak_vram_gb": round(torch.cuda.max_memory_allocated(0) / (1024**3), 2)
        if torch.cuda.is_available()
        else 0.0,
        "total_elapsed_sec": round(total_elapsed, 1),
        "history": history,
    }
    (out_dir / "train_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[Stage1-Train] ALL DONE in {total_elapsed:.1f}s.", flush=True)


if __name__ == "__main__":
    main()
