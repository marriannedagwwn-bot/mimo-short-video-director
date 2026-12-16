#!/usr/bin/env python3
"""
Step 03（云端 GPU 第 2 步）：`Qwen/Qwen3-14B` 全精度 BF16 LoRA 蒸馏微调 + 可选轻量 DPO + 无损合并
====================================================================================================
核心工程保障：
  1. **纯 BF16 训练（严禁 4-bit NF4 量化噪声）**：`Qwen/Qwen3-14B` BF16 底模仅占约 28 GB 显存，
     单张 80GB A100/H100（甚至 48GB L40S/A6000）即可开启 `gradient_checkpointing` 全精度平稳收敛；
  2. **黄金配比混合**：83 集纯人类原片（默认 `--human_oversample 3` -> 249 条，锚定真人冷幽默锐度）
     + Step 02 严筛过检的 V7 Teacher 台本（如 600–900 条）；严格在 10 集留出人类验证集上选最优 `eval_loss` 权重；
  3. **精确到 token 的 Qwen3 Off-Mode 掩码**：
     显式将 `<|im_start|>assistant\n<think>\n\n</think>\n\n` 划入 `labels = -100` 提示词前缀，
     损失 100% 仅计算在纯净分场剧本正文 + `<|im_end|>` 上，不依赖易随版本破坏的 `trl.SFTTrainer`；
  4. **GGUF 默认禁思考模板固化**：`merge_and_unload()` 导出 `merged_bf16/` 时，自动修补 `chat_template.jinja`
     与 `tokenizer_config.json`，使任何本地推理引擎（`llama-server` / `Ollama` / `LM Studio`）即使未传
     `chat_template_kwargs` 也会默认预填 `<think>\n\n</think>\n\n`，从根源杜绝本地吐 `<think>` 标签。
"""

from __future__ import annotations

import argparse
import gc
import json
import math
import os
import random
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import torch
import torch.nn.functional as F
from torch.utils.data import Dataset
from peft import LoraConfig, get_peft_model
from transformers import (
    AutoModelForCausalLM,
    AutoTokenizer,
    Trainer,
    TrainingArguments,
)


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows = []
    for ln in path.read_text(encoding="utf-8").splitlines():
        s = ln.strip()
        if s:
            rows.append(json.loads(s))
    return rows


def render_qwen3_offmode_prompt(tokenizer: Any, system_text: str, user_text: str) -> str:
    messages = [
        {"role": "system", "content": system_text},
        {"role": "user", "content": user_text},
    ]
    try:
        rendered = tokenizer.apply_chat_template(
            messages,
            tokenize=False,
            add_generation_prompt=True,
            enable_thinking=False,
        )
    except TypeError:
        rendered = tokenizer.apply_chat_template(
            messages,
            tokenize=False,
            add_generation_prompt=True,
        )
    if not rendered.endswith("<think>\n\n</think>\n\n"):
        if rendered.endswith("<|im_start|>assistant\n"):
            rendered += "<think>\n\n</think>\n\n"
        else:
            raise RuntimeError(f"Unexpected Qwen3 prompt tail: {rendered[-80:]!r}")
    return rendered


class Stage2OffModeSftDataset(Dataset):
    def __init__(
        self,
        rows: list[dict[str, Any]],
        tokenizer: Any,
        max_seq_len: int = 6144,
    ) -> None:
        self.samples: list[dict[str, list[int]]] = []
        self.truncated_count = 0
        for row in rows:
            msgs = row["messages"]
            sys_txt = next((m["content"] for m in msgs if m["role"] == "system"), "")
            usr_txt = next((m["content"] for m in msgs if m["role"] == "user"), "")
            asst_txt = next((m["content"] for m in msgs if m["role"] == "assistant"), "")
            asst_clean = re.sub(r"<think>[\s\S]*?</think>", "", asst_txt, flags=re.I).lstrip("\n").strip()
            if not asst_clean:
                continue

            prompt_str = render_qwen3_offmode_prompt(tokenizer, sys_txt, usr_txt)
            answer_str = f"{asst_clean}<|im_end|>\n"

            prompt_ids = tokenizer(prompt_str, add_special_tokens=False)["input_ids"]
            answer_ids = tokenizer(answer_str, add_special_tokens=False)["input_ids"]

            if len(prompt_ids) + len(answer_ids) > max_seq_len:
                self.truncated_count += 1
                keep_ans = max(256, max_seq_len - len(prompt_ids))
                if len(prompt_ids) >= max_seq_len - 256:
                    prompt_ids = prompt_ids[: max_seq_len - 512]
                    keep_ans = 512
                answer_ids = answer_ids[:keep_ans]

            input_ids = prompt_ids + answer_ids
            labels = ([-100] * len(prompt_ids)) + answer_ids
            self.samples.append({
                "input_ids": input_ids,
                "attention_mask": [1] * len(input_ids),
                "labels": labels,
            })

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int) -> dict[str, list[int]]:
        return self.samples[idx]


@dataclass
class Stage2PadCollator:
    pad_token_id: int

    def __call__(self, features: list[dict[str, list[int]]]) -> dict[str, torch.Tensor]:
        max_len = max(len(f["input_ids"]) for f in features)
        # Pad to multiple of 8 for Tensor Core efficiency on A100/H100
        max_len = ((max_len + 7) // 8) * 8

        batch_ids = []
        batch_mask = []
        batch_labels = []
        for f in features:
            pad_n = max_len - len(f["input_ids"])
            batch_ids.append(f["input_ids"] + [self.pad_token_id] * pad_n)
            batch_mask.append(f["attention_mask"] + [0] * pad_n)
            batch_labels.append(f["labels"] + [-100] * pad_n)

        return {
            "input_ids": torch.tensor(batch_ids, dtype=torch.long),
            "attention_mask": torch.tensor(batch_mask, dtype=torch.long),
            "labels": torch.tensor(batch_labels, dtype=torch.long),
        }


def patch_offmode_default_chat_template(merged_dir: Path) -> bool:
    """
    将导出的 Qwen3 `chat_template` 中生成提示段的：
        `{%- if enable_thinking is defined and enable_thinking is false %}`
    修补为：
        `{%- if not (enable_thinking is defined and enable_thinking is true) %}`
    从而在 `convert_hf_to_gguf.py` 写入 GGUF 元数据后，任何本地引擎默认以 Off-Mode 预填 `<think>\\n\\n</think>\\n\\n`。
    """
    old_clause = "enable_thinking is defined and enable_thinking is false"
    new_clause = "not (enable_thinking is defined and enable_thinking is true)"
    patched_any = False

    jinja_file = merged_dir / "chat_template.jinja"
    if jinja_file.exists():
        raw = jinja_file.read_text(encoding="utf-8")
        if old_clause in raw:
            jinja_file.write_text(raw.replace(old_clause, new_clause), encoding="utf-8")
            patched_any = True

    tok_cfg_file = merged_dir / "tokenizer_config.json"
    if tok_cfg_file.exists():
        cfg = json.loads(tok_cfg_file.read_text(encoding="utf-8"))
        ct = cfg.get("chat_template")
        if isinstance(ct, str) and old_clause in ct:
            cfg["chat_template"] = ct.replace(old_clause, new_clause)
            tok_cfg_file.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            patched_any = True

    return patched_any


def sequence_logprobs(model: torch.nn.Module, input_ids: torch.Tensor, labels: torch.Tensor) -> torch.Tensor:
    logits = model(input_ids=input_ids, use_cache=False).logits[:, :-1, :]
    target = labels[:, 1:]
    mask = target != -100
    safe_target = target.masked_fill(~mask, 0)
    token_logp = F.log_softmax(logits.float(), dim=-1).gather(-1, safe_target.unsqueeze(-1)).squeeze(-1)
    return (token_logp * mask.float()).sum(dim=-1)


def run_lightweight_dpo(
    sft_merged_model: torch.nn.Module,
    tokenizer: Any,
    dpo_rows: list[dict[str, Any]],
    out_dir: Path,
    beta: float = 0.1,
    lr: float = 5e-6,
    max_seq_len: int = 5600,
) -> torch.nn.Module:
    """
    零双倍显存开销的同蓝图 DPO 精修：
    利用 PEFT `with peft_model.disable_adapter():` 直接把刚合并好的 SFT BF16 底模当作冻结 Reference Policy，
    训练一层轻量 `r=16` DPO LoRA 专门压制 OOC、编造路人、散文注水与温情说教，结束后再次无损 `merge_and_unload()`。
    """
    print(f"[Distill-Step03-DPO] 启动轻量同蓝图 DPO 精修（pairs={len(dpo_rows)}, beta={beta}, lr={lr}）...", flush=True)
    dpo_cfg = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    )
    peft_model = get_peft_model(sft_merged_model, dpo_cfg)
    peft_model.gradient_checkpointing_enable()
    peft_model.train()

    opt = torch.optim.AdamW([p for p in peft_model.parameters() if p.requires_grad], lr=lr, weight_decay=0.01)
    grad_accum = 4
    opt.zero_grad()

    losses = []
    for idx, row in enumerate(dpo_rows):
        prompt_str = render_qwen3_offmode_prompt(tokenizer, row["system"], row["prompt"])
        p_ids = tokenizer(prompt_str, add_special_tokens=False)["input_ids"]
        c_ids = tokenizer(row["chosen"].strip() + "<|im_end|>\n", add_special_tokens=False)["input_ids"]
        r_ids = tokenizer(row["rejected"].strip() + "<|im_end|>\n", add_special_tokens=False)["input_ids"]

        if len(p_ids) + max(len(c_ids), len(r_ids)) > max_seq_len:
            continue

        c_in = torch.tensor([p_ids + c_ids], dtype=torch.long, device="cuda:0")
        c_lb = torch.tensor([[-100] * len(p_ids) + c_ids], dtype=torch.long, device="cuda:0")
        r_in = torch.tensor([p_ids + r_ids], dtype=torch.long, device="cuda:0")
        r_lb = torch.tensor([[-100] * len(p_ids) + r_ids], dtype=torch.long, device="cuda:0")

        with torch.no_grad(), peft_model.disable_adapter():
            ref_c = sequence_logprobs(peft_model, c_in, c_lb)
            ref_r = sequence_logprobs(peft_model, r_in, r_lb)

        pol_c = sequence_logprobs(peft_model, c_in, c_lb)
        pol_r = sequence_logprobs(peft_model, r_in, r_lb)

        logits_diff = beta * ((pol_c - ref_c) - (pol_r - ref_r))
        loss = -F.logsigmoid(logits_diff).mean() / grad_accum
        loss.backward()
        losses.append(float(loss.item() * grad_accum))

        if (idx + 1) % grad_accum == 0 or (idx + 1) == len(dpo_rows):
            torch.nn.utils.clip_grad_norm_(peft_model.parameters(), 1.0)
            opt.step()
            opt.zero_grad()

        if (idx + 1) % 20 == 0 or (idx + 1) == len(dpo_rows):
            avg_l = sum(losses[-20:]) / max(1, len(losses[-20:]))
            print(f"  [DPO] {idx + 1}/{len(dpo_rows)} | avg_loss={avg_l:.4f}", flush=True)

    peft_model.save_pretrained(str(out_dir / "dpo_adapter"))
    merged = peft_model.merge_and_unload()
    merged.eval()
    return merged


def main() -> None:
    ap = argparse.ArgumentParser(description="Train Qwen3-14B BF16 LoRA on V7 distilled + human gold dataset")
    ap.add_argument("--base_model", type=str, default="Qwen/Qwen3-14B", help="HF repo ID or local path to Qwen3-14B")
    ap.add_argument("--bundle_dir", type=str, default="./bundle", help="Step 01 bundle directory")
    ap.add_argument("--teacher_dir", type=str, default="./distill_work", help="Step 02 output directory")
    ap.add_argument("--output_dir", type=str, default="./qwen3_14b_v7_run", help="Checkpoints & merged BF16 output")
    ap.add_argument("--human_oversample", type=int, default=3, help="Oversample multiplier for 83 pure human episodes")
    ap.add_argument("--epochs", type=float, default=3.0)
    ap.add_argument("--lr", type=float, default=8e-5)
    ap.add_argument("--lora_r", type=int, default=32)
    ap.add_argument("--lora_alpha", type=int, default=64)
    ap.add_argument("--max_seq_len", type=int, default=6144)
    ap.add_argument("--grad_accum", type=int, default=8)
    ap.add_argument("--per_device_batch_size", type=int, default=1)
    ap.add_argument("--run_dpo", action="store_true", help="Run post-SFT lightweight DPO pass against anti-memorization & OOC pairs")
    ap.add_argument("--dpo_only", action="store_true", help="Skip 40-min SFT and run 3-min targeted DPO directly on an existing merged BF16 model (--sft_merged_dir)")
    ap.add_argument("--sft_merged_dir", type=str, default="", help="Existing merged BF16 directory for --dpo_only fast refinement")
    ap.add_argument("--min_dpo_pairs", type=int, default=20, help="Minimum DPO preference pairs required to run DPO")
    ap.add_argument("--disable_overfit_guard", action="store_true", help="Disable automatic human oversample cap when teacher_rows is small")
    ap.add_argument("--seed", type=int, default=20261214)
    args = ap.parse_args()

    if not torch.cuda.is_available():
        raise RuntimeError("需要 NVIDIA GPU（建议 A100 / H100 80GB 或 48GB L40S）执行 BF16 训练。")

    random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.backends.cuda.matmul.allow_tf32 = True
    torch.backends.cudnn.allow_tf32 = True

    bundle_dir = Path(args.bundle_dir)
    teacher_dir = Path(args.teacher_dir)
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    human_train = load_jsonl(bundle_dir / "human_stage2_train.jsonl")
    human_val = load_jsonl(bundle_dir / "human_stage2_val.jsonl")
    val_ids = {r["id"] for r in human_val}

    teacher_sft_path = teacher_dir / "teacher_sft_accepted.jsonl"
    teacher_rows = load_jsonl(teacher_sft_path) if teacher_sft_path.exists() else []

    # 严格断言零验证集泄漏
    for r in human_train + teacher_rows:
        if r.get("id") in val_ids:
            raise RuntimeError(f"发现验证集样本泄漏进训练集: {r.get('id')}")

    # 聚合捆绑包内置的「反串戏/反6+场瞬移/反丢规矩锚点」定向 DPO 对 + Teacher 合成违规 DPO 对
    combined_dpo_rows: list[dict[str, Any]] = []
    seen_dpo_ids: set[str] = set()
    for candidate_dpo_path in (
        bundle_dir / "targeted_anti_memorization_dpo.jsonl",
        teacher_dir / "teacher_dpo_pairs.jsonl",
    ):
        if candidate_dpo_path.exists():
            for d_row in load_jsonl(candidate_dpo_path):
                src_ep = d_row.get("sourceEpisodeId") or d_row.get("id")
                if src_ep in val_ids:
                    raise RuntimeError(f"发现验证集样本泄漏进 DPO 偏好对: {src_ep}")
                did = str(d_row.get("id") or len(combined_dpo_rows))
                if did not in seen_dpo_ids:
                    seen_dpo_ids.add(did)
                    combined_dpo_rows.append(d_row)

    # 防过拟合与防 6+ 场多线注水配比保护：
    # 1) >5 场或 >135s 的多段拼盘长片固定只放 1x（绝不 3x 过采样放大碎切与多支线习惯）；
    # 2) 当 Teacher 合成样本不足（< len(human_train)）时，自动将紧凑人类集过采样下调为 1x 并限制 epochs<=2，
    #    根治 82 集×3×3=9 轮死记硬背导致的跨集原话台词串戏。
    compact_human = [
        r for r in human_train
        if r.get("isCompactSingleStory")
        or (3 <= int(r.get("sceneCount", 4)) <= 5 and int(r.get("durationSeconds", 85)) <= 135)
    ]
    long_multi_human = [r for r in human_train if r not in compact_human]

    effective_compact_oversample = max(1, args.human_oversample)
    effective_epochs = args.epochs
    if not args.disable_overfit_guard and len(teacher_rows) < len(human_train):
        if effective_compact_oversample > 1 or effective_epochs > 2.0:
            print(
                f"[Distill-Step03] 防背课文保护触发：当前 Teacher 合成集仅 {len(teacher_rows)} 条 (<{len(human_train)})，"
                f"自动将紧凑人类原片过采样从 {effective_compact_oversample}x 收紧为 1x、epochs 收紧至 {min(effective_epochs, 2.0)}，"
                f"防止 9 轮重复背诵导致台词跨集串戏。",
                flush=True,
            )
            effective_compact_oversample = 1
            effective_epochs = min(effective_epochs, 2.0)

    mixed_train: list[dict[str, Any]] = []
    for _ in range(effective_compact_oversample):
        mixed_train.extend(compact_human)
    mixed_train.extend(long_multi_human)  # >5场/长拼盘固定 1x，只学语气不放大多场注水
    mixed_train.extend(teacher_rows)
    random.shuffle(mixed_train)

    print(
        f"[Distill-Step03] 数据集配比：紧凑3-5场原片={len(compact_human)}×{effective_compact_oversample} "
        f"+ 长篇原片={len(long_multi_human)}×1 + V7严筛合成={len(teacher_rows)} -> 总训练={len(mixed_train)} "
        f"| 可用DPO对={len(combined_dpo_rows)} | 独立留出验证={len(human_val)}",
        flush=True,
    )

    tokenizer = AutoTokenizer.from_pretrained(args.base_model, trust_remote_code=True)
    if tokenizer.pad_token_id is None:
        tokenizer.pad_token = tokenizer.eos_token

    train_ds = Stage2OffModeSftDataset(mixed_train, tokenizer, max_seq_len=args.max_seq_len)
    val_ds = Stage2OffModeSftDataset(human_val, tokenizer, max_seq_len=args.max_seq_len)
    print(
        f"[Distill-Step03] Tokenize 完成：train={len(train_ds)} (截断={train_ds.truncated_count}) | val={len(val_ds)}",
        flush=True,
    )

    has_fa2 = False
    try:
        import flash_attn  # noqa: F401
        has_fa2 = True
    except Exception:  # noqa: BLE001
        has_fa2 = False

    attn_impl = "flash_attention_2" if has_fa2 else "sdpa"
    base_eval: dict[str, Any] = {}
    best_eval: dict[str, Any] = {}
    train_runtime_sec: float | None = None
    dpo_applied = False

    if args.dpo_only:
        sft_src = Path(args.sft_merged_dir) if args.sft_merged_dir else (out_dir / "merged_bf16")
        if not sft_src.exists():
            raise RuntimeError(f"--dpo_only 需要有效的已合并 SFT 模型目录，未找到: {sft_src}")
        if len(combined_dpo_rows) < max(1, args.min_dpo_pairs):
            raise RuntimeError(
                f"--dpo_only 需要至少 {args.min_dpo_pairs} 条 DPO 偏好对，当前仅找到 {len(combined_dpo_rows)} 条"
            )
        print(f"[Distill-Step03] --dpo_only 极速精修模式：直接加载已有 SFT 模型 {sft_src} ...", flush=True)
        merged_model = AutoModelForCausalLM.from_pretrained(
            str(sft_src),
            torch_dtype=torch.bfloat16,
            device_map={"": 0},
            attn_implementation=attn_impl,
            trust_remote_code=True,
        )
        merged_model.config.use_cache = False
        t_dpo0 = torch.cuda.Event(enable_timing=True)
        t_dpo1 = torch.cuda.Event(enable_timing=True)
        t_dpo0.record()
        merged_model = run_lightweight_dpo(merged_model, tokenizer, combined_dpo_rows, out_dir=out_dir)
        t_dpo1.record()
        torch.cuda.synchronize()
        train_runtime_sec = round(t_dpo0.elapsed_time(t_dpo1) / 1000.0, 2)
        dpo_applied = True
    else:
        print(f"[Distill-Step03] 加载全精度 BF16 基座 {args.base_model} (attn={attn_impl}) ...", flush=True)
        base_model = AutoModelForCausalLM.from_pretrained(
            args.base_model,
            torch_dtype=torch.bfloat16,
            device_map={"": 0},
            attn_implementation=attn_impl,
            trust_remote_code=True,
        )
        base_model.config.use_cache = False

        lora_cfg = LoraConfig(
            r=args.lora_r,
            lora_alpha=args.lora_alpha,
            lora_dropout=0.05,
            bias="none",
            task_type="CAUSAL_LM",
            target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        )
        model = get_peft_model(base_model, lora_cfg)
        model.print_trainable_parameters()

        steps_per_epoch = max(1, math.ceil(len(train_ds) / (args.per_device_batch_size * args.grad_accum)))
        print(f"[Distill-Step03] steps_per_epoch={steps_per_epoch} | epochs={effective_epochs} | lr={args.lr}", flush=True)

        train_args = TrainingArguments(
            output_dir=str(out_dir / "checkpoints"),
            num_train_epochs=effective_epochs,
            per_device_train_batch_size=args.per_device_batch_size,
            per_device_eval_batch_size=1,
            gradient_accumulation_steps=args.grad_accum,
            learning_rate=args.lr,
            lr_scheduler_type="cosine",
            warmup_ratio=0.06,
            weight_decay=0.01,
            max_grad_norm=1.0,
            bf16=True,
            tf32=True,
            gradient_checkpointing=True,
            gradient_checkpointing_kwargs={"use_reentrant": False},
            logging_steps=max(1, steps_per_epoch // 5),
            eval_strategy="epoch",
            save_strategy="epoch",
            save_total_limit=3,
            load_best_model_at_end=True,
            metric_for_best_model="eval_loss",
            greater_is_better=False,
            report_to="none",
            seed=args.seed,
            remove_unused_columns=False,
        )

        trainer = Trainer(
            model=model,
            args=train_args,
            train_dataset=train_ds,
            eval_dataset=val_ds,
            data_collator=Stage2PadCollator(pad_token_id=int(tokenizer.pad_token_id)),
        )

        base_eval = trainer.evaluate()
        print(f"[Distill-Step03] Base Epoch-0 val_loss = {base_eval.get('eval_loss'):.4f}", flush=True)

        train_res = trainer.train()
        train_runtime_sec = train_res.metrics.get("train_runtime")
        best_eval = trainer.evaluate()
        print(f"[Distill-Step03] 最优 SFT Checkpoint val_loss = {best_eval.get('eval_loss'):.4f}", flush=True)

        sft_adapter_dir = out_dir / "best_sft_lora_adapter"
        model.save_pretrained(str(sft_adapter_dir))
        tokenizer.save_pretrained(str(sft_adapter_dir))

        print("[Distill-Step03] 正在无损合并 BF16 LoRA 至完整权重 ...", flush=True)
        merged_model = model.merge_and_unload()
        del trainer
        gc.collect()
        torch.cuda.empty_cache()

        if args.run_dpo:
            if len(combined_dpo_rows) >= max(1, args.min_dpo_pairs):
                merged_model = run_lightweight_dpo(merged_model, tokenizer, combined_dpo_rows, out_dir=out_dir)
                dpo_applied = True
            else:
                print(
                    f"[Distill-Step03] DPO 样本仅 {len(combined_dpo_rows)} 条 (<{args.min_dpo_pairs})，跳过 DPO 保持纯净 SFT 权重。",
                    flush=True,
                )

    merged_dir = out_dir / "merged_bf16"
    merged_dir.mkdir(parents=True, exist_ok=True)
    merged_model.config.use_cache = True
    merged_model.save_pretrained(str(merged_dir), safe_serialization=True, max_shard_size="5GB")
    tokenizer.save_pretrained(str(merged_dir))

    patched = patch_offmode_default_chat_template(merged_dir)
    print(f"[Distill-Step03] 已导出合并后全精度 BF16 模型 -> {merged_dir} (默认 Off-Mode 模板固化={patched})", flush=True)

    # 即席冒烟测试（取第 1 条隔离验证集样本检查是否零 <think> 直出标准场号头）
    merged_model.eval()
    sample_msgs = human_val[0]["messages"]
    test_prompt = render_qwen3_offmode_prompt(tokenizer, sample_msgs[0]["content"], sample_msgs[1]["content"])
    inp = tokenizer(test_prompt, return_tensors="pt", add_special_tokens=False).to("cuda:0")
    with torch.no_grad():
        gen_ids = merged_model.generate(
            **inp,
            max_new_tokens=320,
            do_sample=True,
            temperature=0.65,
            top_p=0.88,
            pad_token_id=tokenizer.pad_token_id,
            eos_token_id=tokenizer.eos_token_id,
        )
    smoke_out = tokenizer.decode(gen_ids[0][inp["input_ids"].shape[1] :], skip_special_tokens=True)
    print("\n=== [Distill-Step03] 合并模型 Off-Mode 冒烟生成前 320 tokens ===", flush=True)
    print(smoke_out[:600], flush=True)
    assert "<think>" not in smoke_out.lower(), "冒烟失败：输出中出现了 <think> 标签！"

    summary = {
        "baseModel": args.base_model,
        "mode": "dpo_only" if args.dpo_only else ("sft+dpo" if dpo_applied else "sft"),
        "humanTrainCount": len(human_train),
        "compactHumanCount": len(compact_human),
        "longMultiHumanCount": len(long_multi_human),
        "effectiveCompactOversample": effective_compact_oversample,
        "effectiveEpochs": effective_epochs,
        "teacherAcceptedCount": len(teacher_rows),
        "dpoPairCount": len(combined_dpo_rows) if dpo_applied else 0,
        "totalTrainExamples": len(train_ds),
        "valCount": len(val_ds),
        "baseValLoss": base_eval.get("eval_loss"),
        "bestSftValLoss": best_eval.get("eval_loss"),
        "trainRuntimeSeconds": train_runtime_sec,
        "offModeTemplatePatched": patched,
        "mergedBf16Dir": str(merged_dir),
    }
    (out_dir / "training_summary.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"\n[Distill-Step03] 全部训练与合并完成！指标已写入 {out_dir / 'training_summary.json'}", flush=True)


if __name__ == "__main__":
    main()
