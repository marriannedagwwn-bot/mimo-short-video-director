# Qwen4-35B V7 → Qwen3-14B Stage-2 云端蒸馏与 Apple M4 16GB 本地推理管线

本目录将云端 A100/H100 上的 **`Qwen4-35B-A3B V7 (checkpoint-epoch4)` 演出台本脑（Stage-2）** 蒸馏到适合 **Apple M4 · 16 GB 统一内存** 本地离线运行的 **`Qwen3-14B Q4_K_M` GGUF**，并直接通过现有的 **`qwen4-director-v7-gemini4-hybrid`（Stage-1 Gemini 4 构思四拍因果蓝图 + Stage-2 本机 14B 直出分场演出台本）** 无缝接入导演台，无需修改任何前端或业务状态流。

---

## 为什么采用这套架构

1. **双脑解耦保上限**：`Qwen3-14B` 不承担「从零空想复杂喜剧因果」，由云端 `Gemini 4` 负责 Stage-1 选题、多轮共创和五段式物理因果蓝图；本地 `Qwen3-14B` 专注 Stage-2（按钉死的五段蓝图与角色红线卡，零 `<think>` 直出带冷热温差、1–2 秒静音停顿和微表情的分场演出剧本），并继续受本地 `lintDirectorV7Script` 动态 OOC 拦截保护。
2. **跨架构无损序列蒸馏**：`Qwen4-35B-A3B`（`GatedDeltaNet` MoE）与 `Qwen3-14B`（标准 Dense GQA）结构不同，不搞脆弱的跨架构 Logits 对齐，而是用 V7 Teacher 在多班底（真实「星铁」+ 真实「原神」+ 8 套跨圈层虚构群像班底）上批量采样并经硬标尺严筛出黄金对（兼收同蓝图违规负例供可选 DPO），再与 **83 集人类原片（3× 过采样锚定真人冷幽默锐度）** 混合做全精度 BF16 LoRA 微调；**10 集留出人类验证集严格隔离**，零泄漏。
3. **从根源封死本地 `<think>` 泄漏**：训练阶段将 `<|im_start|>assistant\n<think>\n\n</think>\n\n` 精确划入 `-100` 掩码前缀；导出 GGUF 前自动修补 `chat_template`，使任何本地引擎默认预填闭合空思考块，配合 `llama-server --reasoning-budget 0` 双保险直出 `**1　内/外...**`。

---

## 四步完整执行清单

### 第一步（本机 Mac，随时可先跑）：打包蒸馏种子与 V7 权重

```bash
node scripts/qwen3-14b-v7-distill/01-prepare-distill-bundle.mjs --pack
```

产出位于 `reports/qwen3-14b-v7-distill-bundle/`：
- `human_stage2_train.jsonl`（82 集人类原片 Stage-2 标准格式，标注 `isCompactSingleStory` 区分 3–5 场紧凑单故事与多段长片）与 `human_stage2_val.jsonl`（10 集隔离验证集）
- `cast_catalog.json`（真实 `library.sqlite` 中的「星铁」+「原神」2 套纯净常驻阵营子班底 + 8 套原创跨领域群像班底）
- `corpus_dialogue_fingerprints.json`（严格仅取自 `train` 的 `>=12` 字原话台词指纹库）与 `targeted_anti_memorization_dpo.jsonl`（同蓝图防跨集串台词 / 防 6+ 场平行瞬移 / 防丢字面规矩锚点的定向 DPO 正负偏好对）
- `seed_situations.json`（去老梗日常微窘境种子）与 `imatrix_calibration.txt`（仅取自训练集）
- `cloud_distill_upload.tar.gz`（把脚本、上述种子和本地备份的 `qwen4-35b-v7-split-mode-lora.tar.gz` 打成单文件压缩包，上传云端显卡实例解压即用）

---

### 第二步（云端 80GB A100 / H100）：启动 V7 Teacher 并批量合成过检台本

把 `cloud_distill_upload.tar.gz` 上传到云端工作目录（如 `/workspace/distill`）并解压：

```bash
mkdir -p /workspace/distill && cd /workspace/distill
tar -xzf cloud_distill_upload.tar.gz
```

先在同一张 80GB 显卡上启动 V7 双脑 Teacher 服务（见 [scripts/qwen4-director-v7/README.md](../qwen4-director-v7/README.md)）：
- 若用**零 API 费用的纯显卡双脑造数**（Stage-1 用原生 `Qwen4-35B-A3B` Base + Stage-2 用 V7 LoRA）：启动 `serve_dual_brain.py`（不加 `--lora_only_merged`）或 `MODE=ple80 bash vllm_start.sh`；
- 若想**极速造数**：设置 `export GEMINI_API_KEY=...`，以 `--lora_only_merged` 模式启动 V7 Teacher，合成脚本加 `--stage1_mode gemini --concurrency 4`。

运行严筛造数（默认合成 750 条 100% 过检台本，支持随时中断与 `--resume` 断点续跑）：

```bash
# 模式 A：零外部 API 费用（纯本机显卡 Qwen4 Base 产蓝图 + V7 LoRA 产台本）
python3 scripts/02-cloud-synthesize-v7-teacher.py \
  --bundle_dir ./bundle \
  --out_dir ./distill_work \
  --teacher_base_url http://127.0.0.1:8000/v1 \
  --stage1_mode base \
  --target_accepted 750 \
  --k_samples 2 \
  --concurrency 1

# 模式 B：极速混合造数（Gemini 产蓝图 + 显卡专职跑合并版 V7 LoRA）
GEMINI_API_KEY="你的密钥" python3 scripts/02-cloud-synthesize-v7-teacher.py \
  --bundle_dir ./bundle \
  --out_dir ./distill_work \
  --teacher_base_url http://127.0.0.1:8000/v1 \
  --stage1_mode gemini \
  --target_accepted 800 \
  --k_samples 2 \
  --concurrency 4
```

造数完成后，**停掉 `Qwen4-35B` Teacher 进程**释放显存，进入 `Qwen3-14B` 训练。

---

### 第三步（云端 80GB A100 / H100）：全精度 BF16 微调 `Qwen/Qwen3-14B` 并导出 `imatrix Q4_K_M` GGUF

```bash
# 1A) 标准全流程：全精度 BF16 LoRA 微调 + 定向 DPO 偏好精修
#     （仅对 3-5 场紧凑原片过采样，>5 场长拼盘固定 1x；当 Teacher 合成数较少时自动收紧过采样防止 9 轮死记硬背）
python3 scripts/03-cloud-train-qwen3-14b.py \
  --base_model Qwen/Qwen3-14B \
  --bundle_dir ./bundle \
  --teacher_dir ./distill_work \
  --output_dir ./qwen3_14b_v7_run \
  --human_oversample 3 \
  --epochs 3 \
  --lr 8e-5 \
  --lora_r 32 \
  --lora_alpha 64 \
  --run_dpo

# 1B) 极速增量微调（约 2–3 分钟）：若云端已有上一轮训好的 merged_bf16，无需重跑 40 分钟 SFT，
#     直接用 bundle 内置的 targeted_anti_memorization_dpo.jsonl 跑一轮轻量 r=16 DPO 压制串台词/碎切瞬移/丢规矩：
python3 scripts/03-cloud-train-qwen3-14b.py \
  --dpo_only \
  --sft_merged_dir ./qwen3_14b_v7_run/merged_bf16 \
  --bundle_dir ./bundle \
  --teacher_dir ./distill_work \
  --output_dir ./qwen3_14b_v7_dpo_patched

# 2) 转 BF16 GGUF -> 跑 imatrix 重要性矩阵 -> 导出 Apple M4 16GB 专用 Q4_K_M.gguf
MERGED_DIR=./qwen3_14b_v7_run/merged_bf16 \
IMATRIX_TXT=./bundle/imatrix_calibration.txt \
OUT_DIR=./gguf_export \
bash scripts/04-cloud-export-gguf.sh
```

把 `./gguf_export/qwen3-14b-v7-stage2-Q4_K_M.gguf`（约 8.7 GB）和 `SHA256SUMS.txt`（连同 `./qwen3_14b_v7_run/best_sft_lora_adapter/` 备份）下载回 Mac（推荐放到仓库 `models/qwen3-14b-v7-stage2-Q4_K_M.gguf`）。

---

### 第四步（本机 Apple M4 16GB）：一键启动本地 Stage-2 并接入导演台

1. 确保本机已安装 `llama.cpp`（`brew install llama.cpp`），并核对下载文件的 SHA-256：
   ```bash
   shasum -a 256 models/qwen3-14b-v7-stage2-Q4_K_M.gguf
   ```
2. 启动针对 M4 16GB 调优好的本地推理服务（单槽 12K 上下文 `q8_0` KV Cache 仅占约 1.00 GiB，总占用约 9.85 GiB）：
   ```bash
   bash scripts/qwen3-14b-v7-distill/05-local-serve-m4.sh models/qwen3-14b-v7-stage2-Q4_K_M.gguf
   ```
3. 在仓库根目录 `.env` 中将 `DIRECTOR_V7_BASE_URL` 指向本机（保留 `GEMINI_API_KEY` 供 Stage-1 使用）并重启导演台服务：
   ```dotenv
   DIRECTOR_V7_BASE_URL=http://127.0.0.1:8081/v1
   DIRECTOR_V7_MODEL=qwen4-director-v7-gemini4-hybrid
   ```
4. 在导演台「模型设置 → 故事规划」选择 `DirectorV7` / `qwen4-director-v7-gemini4-hybrid` 即可开始写剧本。
5. **切换本地生图/生视频前的内存释放**：写完剧本进入分镜画布后，若要在本机跑本地 FLUX 或本地 H3，执行一行命令即可释放 9.5 GiB 统一内存：
   ```bash
   bash scripts/qwen3-14b-v7-distill/05-local-serve-m4.sh --stop
   ```
