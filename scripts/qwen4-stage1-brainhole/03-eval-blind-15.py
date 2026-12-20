#!/usr/bin/env python3
"""
Blind evaluation + automatic QC runner for Qwen4-35B-A3B Stage-1 Brainhole LoRA on RTX PRO 6000.

Features:
1. Uses `AutoProcessor` with `enable_thinking=False, reasoning_effort="off"` and explicit
   Qwen4 multi-EOS token id list (`eos_token_id`, `<|im_end|>`, `<|endoftext|>`).
2. Built-in automated QC on every generated blueprint:
   - 5-section tag completeness
   - Title length (10-22 chars)
   - Banned tropes check (全身石化 / 温情说教 / AI套话)
   - Max 4-gram overlap against ALL 83 training blueprints (anti-memorization detector)
3. Optional `--compare_base` for unadapted base model A/B comparison.
4. Optional `--stage2_v7_lora_dir` to hot-swap onto the existing Stage-2 V7 script LoRA
   on the same 96GB GPU and render end-to-end shooting scripts from the blind blueprints.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import time
from pathlib import Path
from typing import Any

import torch
from peft import PeftModel
from transformers import AutoProcessor

REQUIRED_TAGS = [
    "【不剧透短标题】",
    "【核心喜剧机制】",
    "【开场 5 秒钩子】",
    "【四拍严密因果链】",
    "【高潮反转与干脆定格】",
]

BANNED_TROPES = [
    "全身石化",
    "变灰石化",
    "变成石像",
    "石化成空心白圈眼",
    "比耶道谢",
    "老实掏钱买单",
    "两重错位叠加",
    "三重错位叠加",
    "其实一家人",
    "温暖的笑容",
    "相视一笑",
]

STAGE2_LORA_SYSTEM_PROMPT = """你是专精 B 站二次元/Q版高反差日常轻喜剧的短视频编导。
严格服从输入给定的「项目资料库权威角色档案、双向专属称呼与 OOC 死红线」，绝不跨班底串戏、绝不新增列表外路人、绝不更改固定穿搭、物理设定或专属称呼。
围绕蓝图给出的生活小欲望或日常窘境，按戏核聚焦 2–4 名角色展开符合各自性格的实质博弈与交锋（每场参与因果的功能道具不超过 2 件、全片不超过 3–4 件，每件道具都推动笑点或改变状态，严禁强塞无关道具拼盘与降智恶搞）；时长紧凑控制在 75–95 秒（3–4 场，最多不超过 5 场干脆打完）。
写分场剧本时严格使用标准纯文本格式：
1. 场头用 **场号　内/外　地点　日/夜　（起–止 秒）**（严禁写“第1场”，室内标「内」、室外标「外」）。
2. 动作行用干净直观的白描动作、1–2 秒静音微表演推进因果，动作描写与说话人标签统一使用角色标准登记名，绝不加任何【】或 [固定中景] 等方括号标签，绝不口头解释笑点。
3. 台词行严格用 > 角色名：台词原话（绝不在台词后跟括号动作注记；台词内容严格遵守每名角色的家庭称呼/昵称与字数红线；每 12–15 秒须有一句实质短台词推进喜剧认知）。
4. 只输出分场剧本正文（约 1200–2100 字，从 **1　...** 开始，禁止写「全身石化 / 全身变灰石化」），不要输出剧名标题行、不要 JSON、不要代码块、不要任何尾注解释。"""


def extract_authority_block_for_stage2(user_prompt: str) -> str:
    for marker in ("\n## 【防撞车避重清单", "\n## 【作者本轮指定方向", "\n## 【本次构思任务】"):
        idx = user_prompt.find(marker)
        if idx != -1:
            return user_prompt[:idx].strip()
    return user_prompt.strip()


def import_trainer_helpers() -> tuple[Any, Any]:
    train_script = Path(__file__).parent / "02-train-qwen4-rtx6000.py"
    spec = importlib.util.spec_from_file_location("stage1_trainer", train_script)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod.load_qwen4_for_96gb_training, mod.check_runtime_kernels


def char_ngrams(text: str, n: int = 4) -> set[str]:
    clean = re.sub(r"\s+", "", text)
    if len(clean) < n:
        return set()
    return {clean[i : i + n] for i in range(len(clean) - n + 1)}


def load_train_ngrams(train_file: str | None) -> list[tuple[str, str, set[str]]]:
    if not train_file or not Path(train_file).exists():
        return []
    out = []
    for line in Path(train_file).open("r", encoding="utf-8"):
        r = json.loads(line)
        bp = r["messages"][2]["content"]
        out.append((r["sourceEpisodeId"], r.get("originalEpisodeTitle", ""), char_ngrams(bp, 4)))
    return out


def run_blueprint_qc(text: str, train_ngrams: list[tuple[str, str, set[str]]]) -> dict[str, Any]:
    present_tags = [t for t in REQUIRED_TAGS if t in text]
    missing_tags = [t for t in REQUIRED_TAGS if t not in text]

    title_line = ""
    m = re.search(r"【不剧透短标题】([^\n]+)", text)
    if m:
        title_line = m.group(1).strip()
    title_len = len(title_line)
    title_ok = 10 <= title_len <= 22

    banned_hits = [w for w in BANNED_TROPES if w in text]

    max_4gram = 0.0
    nearest_ep = ""
    cand_ngrams = char_ngrams(text, 4)
    if cand_ngrams and train_ngrams:
        for ep_id, ep_title, ref_ng in train_ngrams:
            overlap = len(cand_ngrams & ref_ng) / len(cand_ngrams)
            if overlap > max_4gram:
                max_4gram = overlap
                nearest_ep = f"{ep_id} ({ep_title})"

    return {
        "tags_complete": f"{len(present_tags)}/{len(REQUIRED_TAGS)}",
        "missing_tags": missing_tags,
        "title": title_line,
        "title_len": title_len,
        "title_len_ok": title_ok,
        "banned_hits": banned_hits,
        "max_train_4gram_overlap": round(max_4gram, 4),
        "nearest_train_ep": nearest_ep,
    }


@torch.inference_mode()
def generate_one(
    model: torch.nn.Module,
    processor: Any,
    tok: Any,
    eos_ids: list[int],
    messages: list[dict[str, str]],
    max_new_tokens: int,
    temperature: float,
    top_p: float,
) -> tuple[str, float]:
    prompt_str = processor.apply_chat_template(
        messages,
        tokenize=False,
        add_generation_prompt=True,
        enable_thinking=False,
        reasoning_effort="off",
    )
    inputs = tok(prompt_str, return_tensors="pt").to("cuda:0")
    t0 = time.time()
    out_ids = model.generate(
        **inputs,
        max_new_tokens=max_new_tokens,
        do_sample=temperature > 0.0,
        temperature=temperature if temperature > 0.0 else None,
        top_p=top_p if temperature > 0.0 else None,
        repetition_penalty=1.05,
        eos_token_id=eos_ids,
        pad_token_id=tok.pad_token_id or tok.eos_token_id,
    )
    elapsed = time.time() - t0
    gen_ids = out_ids[0, inputs["input_ids"].shape[1] :]
    text = tok.decode(gen_ids, skip_special_tokens=True).strip()
    return text, elapsed


def main() -> None:
    parser = argparse.ArgumentParser(description="Run blind eval + auto-QC on Stage-1 Brainhole LoRA")
    parser.add_argument("--model_path", type=str, default="Qwen/Qwen4-35B-A3B")
    parser.add_argument("--lora_dir", type=str, required=True)
    parser.add_argument("--eval_file", type=str, required=True)
    parser.add_argument("--train_file", type=str, default="", help="Optional train_83.jsonl for 4-gram memorization check")
    parser.add_argument("--out_prefix", type=str, default="./eval_out/blind_eval_epoch3")
    parser.add_argument("--compare_base", action="store_true")
    parser.add_argument("--stage2_v7_lora_dir", type=str, default="", help="Optional Stage-2 V7 LoRA dir for end-to-end script gen")
    parser.add_argument("--stage2_limit", type=int, default=6, help="Max items to run optional Stage-2 full script gen on")
    parser.add_argument("--temperature", type=float, default=0.75)
    parser.add_argument("--top_p", type=float, default=0.9)
    parser.add_argument("--max_new_tokens", type=int, default=900)
    parser.add_argument("--attn_impl", type=str, default="sdpa", choices=["sdpa", "flash_attention_2"])
    parser.add_argument("--seed", type=int, default=1234)
    args = parser.parse_args()

    load_qwen4, check_runtime_kernels = import_trainer_helpers()
    check_runtime_kernels()

    torch.manual_seed(args.seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(args.seed)

    eval_items = json.loads(Path(args.eval_file).read_text(encoding="utf-8"))
    train_ngrams = load_train_ngrams(args.train_file)

    processor = AutoProcessor.from_pretrained(args.model_path, trust_remote_code=True)
    tok = getattr(processor, "tokenizer", processor)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token

    eos_ids = [
        tid
        for tid in {
            tok.eos_token_id,
            tok.convert_tokens_to_ids("<|im_end|>"),
            tok.convert_tokens_to_ids("<|endoftext|>"),
        }
        if isinstance(tid, int) and tid >= 0
    ]
    print(f"[Eval] Qwen4 multi-EOS ids: {eos_ids}", flush=True)

    base_model = load_qwen4(args.model_path, attn_impl=args.attn_impl)
    # Prevent PeftModel.from_pretrained from re-dispatching mixed cpu/cuda hf_device_map hooks onto PLE buffers
    saved_dmap = getattr(base_model, "hf_device_map", None)
    if hasattr(base_model, "hf_device_map"):
        delattr(base_model, "hf_device_map")
    model = PeftModel.from_pretrained(base_model, args.lora_dir, adapter_name="stage1_brainhole", device_map={"": "cuda:0"})
    if saved_dmap is not None:
        from accelerate.hooks import remove_hook_from_module

        for name, mod in model.named_modules():
            if name.endswith("ple_embedding"):
                remove_hook_from_module(mod, recurse=True)
                for bname, buf in list(mod._buffers.items()):
                    if buf is not None:
                        mod._buffers[bname] = buf.to("cuda:0")
                if hasattr(mod, "ngram_embedding"):
                    mod.ngram_embedding.to("cpu")
    has_stage2 = False
    if args.stage2_v7_lora_dir and Path(args.stage2_v7_lora_dir).is_dir():
        print(f"[Eval] Loading optional Stage-2 V7 LoRA from {args.stage2_v7_lora_dir} ...", flush=True)
        model.load_adapter(args.stage2_v7_lora_dir, adapter_name="stage2_v7")
        has_stage2 = True
    model.set_adapter("stage1_brainhole")
    model.eval()

    results = []
    md_lines = [
        f"# Stage-1 Brainhole 盲测审片卷（{Path(args.lora_dir).name}）",
        "",
        f"- 基座：`{args.model_path}`",
        f"- Stage-1 权重：`{args.lora_dir}`",
        f"- 采样：`temperature={args.temperature}, top_p={args.top_p}, enable_thinking=False, reasoning_effort=off`",
        f"- 防背书 4-gram 参照：`{args.train_file or '未指定'}`",
        "",
    ]

    for idx, item in enumerate(eval_items, start=1):
        print(f"[Eval {idx}/{len(eval_items)}] {item['id']} ({item['series']}) ...", flush=True)
        model.set_adapter("stage1_brainhole")
        lora_text, lora_sec = generate_one(
            model, processor, tok, eos_ids, item["messages"],
            max_new_tokens=args.max_new_tokens, temperature=args.temperature, top_p=args.top_p,
        )
        qc = run_blueprint_qc(lora_text, train_ngrams)

        base_text, base_sec, base_qc = "", 0.0, None
        if args.compare_base:
            with model.disable_adapter():
                base_text, base_sec = generate_one(
                    model, processor, tok, eos_ids, item["messages"],
                    max_new_tokens=args.max_new_tokens, temperature=args.temperature, top_p=args.top_p,
                )
            base_qc = run_blueprint_qc(base_text, train_ngrams)

        stage2_script, stage2_sec = "", 0.0
        if has_stage2 and idx <= args.stage2_limit:
            model.set_adapter("stage2_v7")
            auth_block = extract_authority_block_for_stage2(item["messages"][1]["content"])
            s2_user = (
                f"{auth_block}\n\n"
                f"## 【本集五段式喜剧演出蓝图】\n{lora_text}\n\n"
                "## 【演出与篇幅规格】\n"
                "- 目标总时长：约 80 秒（共 3–4 场，最多不超过 5 场；场号头标清连续起止秒数，如 **1　内　客厅　夜　（0–20 秒）**）\n"
                "- 目标总字数：1100–2100 字，把肢体微动作、道具位置错位与 1–2 秒静音反应停顿演足，在反转最高点干脆切黑定格，严禁拖泥带水总结陈词\n\n"
                "请直接从第一场场号头（**1　...**）开始输出完整分场剧本："
            )
            s2_msgs = [
                {"role": "system", "content": STAGE2_LORA_SYSTEM_PROMPT},
                {"role": "user", "content": s2_user},
            ]
            stage2_script, stage2_sec = generate_one(
                model, processor, tok, eos_ids, s2_msgs,
                max_new_tokens=2200, temperature=0.65, top_p=0.88,
            )

        rec = {
            "id": item["id"],
            "group": item["group"],
            "episodeId": item.get("episodeId"),
            "series": item["series"],
            "trigger": item["trigger"],
            "lora_output": lora_text,
            "lora_sec": round(lora_sec, 2),
            "lora_qc": qc,
            "base_output": base_text,
            "base_sec": round(base_sec, 2),
            "base_qc": base_qc,
            "stage2_script": stage2_script,
            "stage2_sec": round(stage2_sec, 2),
            "_reference_for_human_eyes_only": item.get("_reference_for_human_eyes_only"),
        }
        results.append(rec)

        md_lines.append(f"## {idx}. `{item['id']}`（{item['series']} · {item['group']}）")
        md_lines.append(f"- **输入引子**：{item['trigger']}")
        ref = item.get("_reference_for_human_eyes_only") or {}
        if ref.get("originalEpisodeTitle"):
            md_lines.append(
                f"- **原片标题（仅人工对照，模型未见）**：`{ref['originalEpisodeTitle']}`（真实角色：{ref.get('realCharacters', [])}）"
            )
        md_lines.append(
            f"- **自动质检**：标签 `{qc['tags_complete']}` | 标题 `{qc['title_len']}字`({'OK' if qc['title_len_ok'] else '超标'}) "
            f"| 违禁词 `{qc['banned_hits'] or '无'}` | 最高训练集 4-gram 重合 `{qc['max_train_4gram_overlap']*100:.1f}%` ({qc['nearest_train_ep'] or '-'})"
        )
        md_lines.append("")
        md_lines.append(f"### Stage-1 LoRA 输出（{lora_sec:.1f}s）")
        md_lines.append(lora_text)
        md_lines.append("")
        if args.compare_base:
            md_lines.append(
                f"### 原生基座对照（{base_sec:.1f}s | 标签 `{base_qc['tags_complete']}` | 4-gram `{base_qc['max_train_4gram_overlap']*100:.1f}%`）"
            )
            md_lines.append(base_text)
            md_lines.append("")
        if has_stage2:
            md_lines.append(f"### 端到端 Stage-2 V7 分场剧本（{stage2_sec:.1f}s）")
            md_lines.append(stage2_script)
            md_lines.append("")
        md_lines.append("---")
        md_lines.append("")

    # Summary header at top
    full_tags = sum(1 for r in results if r["lora_qc"]["tags_complete"] == "5/5")
    zero_banned = sum(1 for r in results if not r["lora_qc"]["banned_hits"])
    avg_4gram = sum(r["lora_qc"]["max_train_4gram_overlap"] for r in results) / max(1, len(results))
    summary_block = [
        "## 汇总指标",
        f"- 五段标签完整率：`{full_tags}/{len(results)}`",
        f"- 零违禁词通过率：`{zero_banned}/{len(results)}`",
        f"- 平均最高训练集 4-gram 重合率：`{avg_4gram*100:.1f}%`",
        "",
    ]
    md_lines[6:6] = summary_block

    out_prefix = Path(args.out_prefix)
    out_prefix.parent.mkdir(parents=True, exist_ok=True)
    out_json = out_prefix.with_suffix(".json")
    out_md = out_prefix.with_suffix(".md")
    out_json.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    out_md.write_text("\n".join(md_lines), encoding="utf-8")
    print(f"[Eval DONE] Saved:\n  - {out_json}\n  - {out_md}", flush=True)


if __name__ == "__main__":
    main()
