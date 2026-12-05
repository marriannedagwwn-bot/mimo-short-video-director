#!/usr/bin/env python3
"""Remote Colab A100 script: download Gemma 4 12B IT from ModelScope, benchmark base,
fine-tune language-backbone LoRA with assistant-only loss, benchmark fine-tuned, save artifacts."""

import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
from pathlib import Path

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True")

import torch
from datasets import Dataset
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import (
    AutoConfig,
    AutoModelForCausalLM,
    AutoModelForImageTextToText,
    AutoProcessor,
    AutoTokenizer,
    BitsAndBytesConfig,
    Trainer,
    TrainingArguments,
    set_seed,
)

WORK_DIR = Path(os.environ.get("WORK_DIR", "/content/work"))
MODEL_DIR = Path(os.environ.get("MODEL_DIR", "/content/models/gemma-4-12B-it"))
ADAPTER_DIR = WORK_DIR / "adapter"
OUTPUT_DIR = WORK_DIR / "checkpoints"
MODELSCOPE_CANDIDATES = [
    "google/gemma-4-12B-it",
    "google/gemma-4-12b-it",
    "LLM-Research/gemma-4-12B-it",
]
PROJ_LEAF_NAMES = ("q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj")
MAX_SEQ_LEN = 4096
NUM_EPOCHS = int(os.environ.get("NUM_EPOCHS", "3"))
MAX_NEW_TOKENS = int(os.environ.get("MAX_NEW_TOKENS", "1536"))
MAX_SEQ_LEN_OVERRIDE = int(os.environ.get("MAX_SEQ_LEN_OVERRIDE", "0"))


def log(msg):
    ts = time.strftime("%H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def inspect_environment():
    if not torch.cuda.is_available():
        raise RuntimeError("CUDA GPU is not available in this Colab runtime.")
    props = torch.cuda.get_device_properties(0)
    vram_gb = props.total_memory / (1024 ** 3)
    disk = shutil.disk_usage("/content")
    free_gb = disk.free / (1024 ** 3)
    import transformers, peft, trl, modelscope
    log(f"GPU: {props.name} | VRAM: {vram_gb:.1f} GB | Disk free: {free_gb:.1f} GB")
    log(
        f"Versions: python={sys.version.split()[0]} torch={torch.__version__} "
        f"transformers={transformers.__version__} peft={peft.__version__} "
        f"trl={trl.__version__} modelscope={modelscope.__version__}"
    )
    return props.name, vram_gb


def download_from_modelscope():
    config_file = MODEL_DIR / "config.json"
    if config_file.is_file() and any(MODEL_DIR.glob("*.safetensors")):
        log(f"Model already cached at {MODEL_DIR}")
        return str(MODEL_DIR)

    from modelscope.hub.snapshot_download import snapshot_download
    from modelscope.hub.api import HubApi

    api = HubApi()
    chosen_repo = None
    for candidate in MODELSCOPE_CANDIDATES:
        try:
            info = api.get_model(candidate)
            if info:
                chosen_repo = candidate
                log(f"Verified ModelScope repo: {chosen_repo}")
                break
        except Exception as err:
            log(f"Candidate {candidate} check failed: {type(err).__name__}: {err}")

    if not chosen_repo:
        raise RuntimeError(
            f"Could not find public Gemma 4 12B IT repo on ModelScope among {MODELSCOPE_CANDIDATES}"
        )

    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    log(f"Downloading {chosen_repo} from ModelScope into {MODEL_DIR} ...")
    t0 = time.time()
    downloaded_path = snapshot_download(chosen_repo, local_dir=str(MODEL_DIR))
    log(f"ModelScope download finished in {time.time() - t0:.1f}s -> {downloaded_path}")
    return str(MODEL_DIR)


def load_model_and_tokenizer(model_path, vram_gb):
    cfg = AutoConfig.from_pretrained(model_path, trust_remote_code=True)
    log(f"Model config: model_type={getattr(cfg, 'model_type', None)} architectures={getattr(cfg, 'architectures', None)}")

    tokenizer = AutoTokenizer.from_pretrained(model_path, trust_remote_code=True)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"

    use_qlora = vram_gb < 70.0
    if use_qlora:
        log(f"VRAM {vram_gb:.1f} GB < 70 GB -> loading 4-bit NF4 QLoRA")
        quant_config = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=torch.bfloat16,
            bnb_4bit_use_double_quant=True,
        )
        load_kwargs = dict(
            quantization_config=quant_config,
            torch_dtype=torch.bfloat16,
            device_map="auto",
            trust_remote_code=True,
        )
    else:
        log(f"VRAM {vram_gb:.1f} GB >= 70 GB -> loading full bfloat16")
        load_kwargs = dict(
            torch_dtype=torch.bfloat16,
            device_map="auto",
            trust_remote_code=True,
        )

    archs = [str(a) for a in (getattr(cfg, "architectures", None) or [])]
    if any("ForCausalLM" in a for a in archs) and not any("ConditionalGeneration" in a for a in archs):
        model = AutoModelForCausalLM.from_pretrained(model_path, **load_kwargs)
    else:
        try:
            model = AutoModelForImageTextToText.from_pretrained(model_path, **load_kwargs)
        except Exception as err:
            log(f"AutoModelForImageTextToText failed ({err}), falling back to AutoModelForCausalLM")
            model = AutoModelForCausalLM.from_pretrained(model_path, **load_kwargs)

    # Check whether chat template supports enable_thinking=False
    supports_enable_thinking = False
    try:
        rendered = tokenizer.apply_chat_template(
            [{"role": "user", "content": "hi"}],
            tokenize=False,
            add_generation_prompt=True,
            enable_thinking=False,
        )
        if rendered:
            supports_enable_thinking = True
    except TypeError:
        supports_enable_thinking = False
    log(f"Chat template supports enable_thinking=False: {supports_enable_thinking}")
    return model, tokenizer, supports_enable_thinking, use_qlora


def render_chat(tokenizer, messages, add_generation_prompt, supports_enable_thinking):
    kwargs = dict(tokenize=False, add_generation_prompt=add_generation_prompt)
    if supports_enable_thinking:
        kwargs["enable_thinking"] = False
    return tokenizer.apply_chat_template(messages, **kwargs)


def strip_thought_blocks(text):
    cleaned = str(text or "").strip()
    cleaned = re.sub(r"<\|channel>thought[\s\S]*?<channel\|>", "", cleaned).strip()
    cleaned = re.sub(r"<\|thought\|>[\s\S]*?(?:<\|/thought\|>|<thought\|>)", "", cleaned).strip()
    cleaned = re.sub(r"<thought>[\s\S]*?</thought>", "", cleaned).strip()
    return cleaned


def run_eval_inference(model, tokenizer, eval_prompts, supports_enable_thinking, label, needs_token_type_ids=False):
    log(f"Running {label} inference on {len(eval_prompts)} prompts...")
    model.eval()
    prev_padding_side = tokenizer.padding_side
    tokenizer.padding_side = "left"
    results = []
    for idx, item in enumerate(eval_prompts):
        set_seed(42 + idx)
        messages = [
            {"role": "system", "content": item["systemPrompt"]},
            {"role": "user", "content": item["userPrompt"]},
        ]
        prompt_text = render_chat(tokenizer, messages, add_generation_prompt=True, supports_enable_thinking=supports_enable_thinking)
        inputs = tokenizer(prompt_text, return_tensors="pt", add_special_tokens=False)
        inputs = {k: v.to(model.device) for k, v in inputs.items()}
        if needs_token_type_ids and "token_type_ids" not in inputs:
            inputs["token_type_ids"] = torch.zeros_like(inputs["input_ids"])

        t0 = time.time()
        with torch.no_grad():
            out_ids = model.generate(
                **inputs,
                max_new_tokens=MAX_NEW_TOKENS,
                do_sample=True,
                temperature=0.7,
                top_p=0.9,
                repetition_penalty=1.05,
                pad_token_id=tokenizer.pad_token_id,
                eos_token_id=tokenizer.eos_token_id,
            )
        gen_ids = out_ids[0, inputs["input_ids"].shape[1]:]
        raw_text = tokenizer.decode(gen_ids, skip_special_tokens=True)
        script_text = strip_thought_blocks(raw_text)
        elapsed = round(time.time() - t0, 1)
        log(f"  [{label}] {item['evalId']} ({item['title']}) -> {len(script_text)} chars in {elapsed}s")
        results.append({
            "evalId": item["evalId"],
            "kind": item["kind"],
            "title": item["title"],
            "output": script_text,
            "rawOutputLength": len(raw_text),
            "generatedTokens": int(gen_ids.shape[0]),
            "elapsedSeconds": elapsed,
        })
    tokenizer.padding_side = prev_padding_side
    return results


def resolve_language_lora_targets(model):
    all_proj = []
    lang_proj = []
    excluded_samples = []
    for name, mod in model.named_modules():
        leaf = name.split(".")[-1]
        if leaf not in PROJ_LEAF_NAMES:
            continue
        all_proj.append(name)
        lower = name.lower()
        if any(bad in lower for bad in ("vision", "audio", "clippable", "projector", "tower")):
            excluded_samples.append(name)
            continue
        if "language_model" in lower:
            lang_proj.append(name)

    log(f"Module scan: total proj={len(all_proj)}, language_model proj={len(lang_proj)}, excluded={len(excluded_samples)}")
    if excluded_samples:
        log(f"  Sample excluded multimodal layers: {excluded_samples[:4]}")
    if lang_proj:
        log(f"  Sample language_model target layers: {lang_proj[:4]}")
        return r".*language_model.*\.(q_proj|k_proj|v_proj|o_proj|gate_proj|up_proj|down_proj)$"

    # Fallback if text-only CausalLM has no language_model prefix
    text_only = [n for n in all_proj if n not in set(excluded_samples)]
    log(f"  No language_model prefix; targeting {len(text_only)} non-multimodal proj layers, e.g. {text_only[:4]}")
    return list(PROJ_LEAF_NAMES)


def tokenize_sft_dataset(jsonl_path, tokenizer, supports_enable_thinking, max_seq_len=MAX_SEQ_LEN):
    rows = [json.loads(line) for line in Path(jsonl_path).read_text(encoding="utf-8").splitlines() if line.strip()]
    processed = []
    truncated = 0
    for idx, row in enumerate(rows):
        msgs = row["messages"]
        assert len(msgs) == 3 and msgs[0]["role"] == "system" and msgs[1]["role"] == "user" and msgs[2]["role"] == "assistant"
        full_text = render_chat(tokenizer, msgs, add_generation_prompt=False, supports_enable_thinking=supports_enable_thinking)
        asst_content = msgs[2]["content"]
        asst_anchor = asst_content[:40]
        search_from = max(0, len(msgs[0]["content"]) + len(msgs[1]["content"]))
        char_pos = full_text.find(asst_anchor, search_from)
        if char_pos < 0:
            char_pos = full_text.rfind(asst_anchor)
        if char_pos < 0:
            raise RuntimeError(f"Could not locate assistant turn in rendered chat for {row.get('id', idx)}")

        prefix_text = full_text[:char_pos]
        suffix_text = full_text[char_pos:]
        prefix_ids = tokenizer(prefix_text, add_special_tokens=False)["input_ids"]
        suffix_ids = tokenizer(suffix_text, add_special_tokens=False)["input_ids"]
        if tokenizer.eos_token_id is not None and (not suffix_ids or suffix_ids[-1] != tokenizer.eos_token_id):
            suffix_ids = suffix_ids + [tokenizer.eos_token_id]

        full_ids = prefix_ids + suffix_ids
        prefix_len = len(prefix_ids)
        if len(full_ids) > max_seq_len:
            full_ids = full_ids[:max_seq_len]
            truncated += 1

        labels = ([-100] * min(prefix_len, len(full_ids))) + full_ids[min(prefix_len, len(full_ids)):]
        unmasked = sum(1 for x in labels if x != -100)
        if unmasked < 10:
            raise RuntimeError(f"Sample {row.get('id', idx)} has too few unmasked assistant tokens: {unmasked}")

        processed.append({
            "input_ids": full_ids,
            "attention_mask": [1] * len(full_ids),
            "labels": labels,
        })

        if idx == 0:
            log(f"Sanity Sample 0: total_tokens={len(full_ids)}, prompt_masked={prefix_len}, assistant_tokens={unmasked}")
            preview = tokenizer.decode([x for x in labels if x != -100][:60], skip_special_tokens=False)
            log(f"Sanity Sample 0 assistant start: {preview!r}")

    lengths = [len(x["input_ids"]) for x in processed]
    log(f"Dataset {jsonl_path.name}: n={len(processed)}, min_tok={min(lengths)}, max_tok={max(lengths)}, truncated={truncated}")
    return Dataset.from_list(processed)


class SftPaddingCollator:
    def __init__(self, pad_token_id, include_token_type_ids=False):
        self.pad_token_id = pad_token_id
        self.include_token_type_ids = include_token_type_ids

    def __call__(self, features):
        max_len = max(len(f["input_ids"]) for f in features)
        input_ids, attention_mask, labels = [], [], []
        for f in features:
            pad_len = max_len - len(f["input_ids"])
            input_ids.append(f["input_ids"] + [self.pad_token_id] * pad_len)
            attention_mask.append(f["attention_mask"] + [0] * pad_len)
            labels.append(f["labels"] + [-100] * pad_len)
        batch = {
            "input_ids": torch.tensor(input_ids, dtype=torch.long),
            "attention_mask": torch.tensor(attention_mask, dtype=torch.long),
            "labels": torch.tensor(labels, dtype=torch.long),
        }
        if self.include_token_type_ids:
            batch["token_type_ids"] = torch.zeros_like(batch["input_ids"])
        return batch


def main():
    t_start = time.time()
    gpu_name, vram_gb = inspect_environment()
    model_path = download_from_modelscope()
    model, tokenizer, supports_enable_thinking, use_qlora = load_model_and_tokenizer(model_path, vram_gb)
    needs_token_type_ids = "token_type_ids" in model.forward.__code__.co_varnames
    log(f"Base model forward needs_token_type_ids={needs_token_type_ids}")

    eval_prompts = json.loads((WORK_DIR / "eval_prompts.json").read_text(encoding="utf-8"))

    # 1. Zero-shot baseline inference BEFORE attaching LoRA (reuse if already cached)
    eval_base_path = WORK_DIR / "eval_base.json"
    if eval_base_path.is_file() and len(json.loads(eval_base_path.read_text(encoding="utf-8")).get("results", [])) == len(eval_prompts):
        log(f"Reusing cached {eval_base_path}")
    else:
        base_results = run_eval_inference(model, tokenizer, eval_prompts, supports_enable_thinking, "base", needs_token_type_ids=needs_token_type_ids)
        eval_base_path.write_text(
            json.dumps({"model": "google/gemma-4-12B-it", "stage": "base", "results": base_results}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    # 2. Prepare model & attach language-backbone LoRA
    # Note: avoid prepare_model_for_kbit_training() upcasting 262k-vocab embeddings & multimodal towers to fp32 (+7GB VRAM).
    if use_qlora:
        model.enable_input_require_grads()
    model.gradient_checkpointing_enable()
    model.config.use_cache = False

    target_modules = resolve_language_lora_targets(model)
    lora_r = 16 if use_qlora else 32
    lora_alpha = lora_r * 2
    lora_cfg = LoraConfig(
        r=lora_r,
        lora_alpha=lora_alpha,
        target_modules=target_modules,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
    )
    model = get_peft_model(model, lora_cfg)
    model.print_trainable_parameters()

    # 3. Tokenize train/val with assistant-only masking
    max_seq_len = MAX_SEQ_LEN_OVERRIDE if MAX_SEQ_LEN_OVERRIDE > 0 else (4096 if vram_gb >= 35.0 else 2816)
    log(f"Using max_seq_len={max_seq_len} for VRAM={vram_gb:.1f} GB")
    train_ds = tokenize_sft_dataset(WORK_DIR / "train.jsonl", tokenizer, supports_enable_thinking, max_seq_len=max_seq_len)
    val_ds = tokenize_sft_dataset(WORK_DIR / "val.jsonl", tokenizer, supports_enable_thinking, max_seq_len=max_seq_len)

    needs_token_type_ids = "token_type_ids" in model.get_base_model().forward.__code__.co_varnames
    collator = SftPaddingCollator(tokenizer.pad_token_id, include_token_type_ids=needs_token_type_ids)
    log(f"Collator include_token_type_ids={needs_token_type_ids}")

    # 4. Dummy 1-sample forward pass sanity check before training
    torch.cuda.empty_cache()
    sample_batch = collator([train_ds[0]])
    sample_batch = {k: v.to(model.device) for k, v in sample_batch.items()}
    with torch.no_grad():
        out = model(**sample_batch)
        loss_val = float(out.loss)
        log(f"Sanity forward pass OK: initial loss={loss_val:.4f} | peak_mem_gb={torch.cuda.max_memory_allocated() / 1024**3:.2f}")
    del sample_batch, out
    torch.cuda.empty_cache()
    if not torch.isfinite(torch.tensor(loss_val)):
        raise RuntimeError(f"Initial sanity loss is not finite: {loss_val}")

    per_device_bs = 1 if use_qlora else 2
    grad_accum = 8 // per_device_bs
    training_args = TrainingArguments(
        output_dir=str(OUTPUT_DIR),
        num_train_epochs=NUM_EPOCHS,
        per_device_train_batch_size=per_device_bs,
        per_device_eval_batch_size=1,
        gradient_accumulation_steps=grad_accum,
        learning_rate=1.5e-4,
        lr_scheduler_type="cosine",
        warmup_steps=6,
        weight_decay=0.01,
        bf16=True,
        optim="paged_adamw_8bit" if use_qlora else "adamw_torch",
        logging_steps=2,
        eval_strategy="epoch",
        save_strategy="epoch",
        save_total_limit=2,
        load_best_model_at_end=True,
        metric_for_best_model="eval_loss",
        greater_is_better=False,
        report_to="none",
        prediction_loss_only=True,
        seed=42,
        remove_unused_columns=False,
    )

    trainer = Trainer(
        model=model,
        args=training_args,
        train_dataset=train_ds,
        eval_dataset=val_ds,
        data_collator=collator,
    )

    log("Starting LoRA SFT training...")
    t_train = time.time()
    train_output = trainer.train()
    train_seconds = round(time.time() - t_train, 1)
    log(f"Training completed in {train_seconds}s | train_loss={train_output.training_loss:.4f}")

    # 5. Save best LoRA adapter & metrics
    ADAPTER_DIR.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(ADAPTER_DIR))
    tokenizer.save_pretrained(str(ADAPTER_DIR))

    metrics = {
        "gpu": gpu_name,
        "vram_gb": round(vram_gb, 2),
        "precision": "qlora_nf4_bf16" if use_qlora else "bf16_lora",
        "lora_r": lora_r,
        "lora_alpha": lora_alpha,
        "train_samples": len(train_ds),
        "val_samples": len(val_ds),
        "train_seconds": train_seconds,
        "final_train_loss": float(train_output.training_loss),
        "log_history": trainer.state.log_history,
    }
    (WORK_DIR / "train_metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")

    # 6. Post-training inference on the exact same 4 eval prompts
    try:
        model.gradient_checkpointing_disable()
    except Exception:
        pass
    model.config.use_cache = True
    finetuned_results = run_eval_inference(model, tokenizer, eval_prompts, supports_enable_thinking, "finetuned", needs_token_type_ids=needs_token_type_ids)
    (WORK_DIR / "eval_finetuned.json").write_text(
        json.dumps({"model": "google/gemma-4-12B-it + LoRA", "stage": "finetuned", "results": finetuned_results}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # 7. Bundle adapter tar.gz for easy download
    tar_path = WORK_DIR / "adapter.tar.gz"
    with tarfile.open(tar_path, "w:gz") as tar:
        tar.add(ADAPTER_DIR, arcname="adapter")
    log(f"ALL DONE in {round(time.time() - t_start, 1)}s | adapter.tar.gz size={tar_path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
