# Qwen4-35B-A3B Stage-1 脑洞模型极简微调包（RTX PRO 6000 96GB · V2 净化版）

极简闭环：**100% 真实 83 集原片（零剧透静态客串卡 + 去剧透轻引子重构）+ 10 集封存盲测 + 5 道全新未见道具题 + 1 道抗背书压测题**，不掺任何合成假数据。

## 文件清单

- `reports/qwen4-stage1-brainhole/stage1_qwen4_train_83.jsonl`：83 条真实训练样本（45 条自然多样化的零剧透轻引子 + 38 条纯自由脑洞；已剥离全部 20 处重复别名/死物卡、将 156 处合法客串卡重写为跨集通用静态档案，严格隔离 10 篇封存验证集 `ep05/14/23/32/41/50/60/70/79/89`）。
- `reports/qwen4-stage1-brainhole/holdout_blind_eval_15.json`：16 道盲测题（10 篇封存集已按 `breakdowns/epXX.json` 精准补齐真实角色静态卡 + 5 道 93 集从未出现过的全新道具题 + 1 道抗背书压测题）。
- `scripts/qwen4-stage1-brainhole/02-train-qwen4-rtx6000.py`：RTX PRO 6000 (96GB) OOM-safe BF16 LoRA 训练脚本（PLE `ngram_embedding` CPU offload + `chunked_lm_loss(chunk_size=256)` + `PagedAdamW8bit` + `AutoProcessor` + `enable_thinking=False, reasoning_effort="off"` + 锁定 7 个 V7 标准 LoRA 模块）。
- `scripts/qwen4-stage1-brainhole/03-eval-blind-15.py`：16 题盲测 + 自动质检脚本（含五段标签、标题长度、违禁词、83 集 4-gram 防背书重合率、原生基座 A/B 对照，以及可选 `--stage2_v7_lora_dir` 端到端出本）。

## 云端 RTX PRO 6000 (96GB) 一键执行

### 1. 训练（83 条 × 4 epochs，每 epoch 自动落盘 checkpoint）

```bash
python3 /content/stage1_brainhole/02-train-qwen4-rtx6000.py \
  --model_path <LOCAL_QWEN4_DIR> \
  --train_file /content/stage1_brainhole/stage1_qwen4_train_83.jsonl \
  --output_dir /content/stage1_brainhole/runs/qwen4_stage1_brainhole_83 \
  --epochs 4 --grad_accum 4 --lr 8e-5 --max_grad_norm 0.5 \
  --lora_r 32 --lora_alpha 64 --max_seq_len 7168 --chunk_size 256
```

### 2. 跑 16 题盲测 + 自动质检（带原生基座 A/B 对照，可选挂 Stage-2 V7 端到端出本）

```bash
python3 /content/stage1_brainhole/03-eval-blind-15.py \
  --model_path <LOCAL_QWEN4_DIR> \
  --lora_dir /content/stage1_brainhole/runs/qwen4_stage1_brainhole_83/checkpoint-epoch3 \
  --eval_file /content/stage1_brainhole/holdout_blind_eval_15.json \
  --train_file /content/stage1_brainhole/stage1_qwen4_train_83.jsonl \
  --out_prefix /content/stage1_brainhole/eval_out/blind_eval_epoch3 \
  --compare_base
```
