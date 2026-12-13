# Qwen4-35B-A3B V7.2 双脑导演微调服务接入说明（2026-12-12）

## 1. 背景与双脑分工

针对 93 部 B 站群像冷面喜剧标杆视频（`我要吃蛋炒饭饭`）微调 `Qwen/Qwen4-35B-A3B` 的实验验证表明：MoE `GatedDeltaNet` 在长 `<think>` 链下经过 `r=32` LoRA 会产生隐状态漂移与梦境式逻辑跳跃，而关闭思考链直接出分场剧本时则具备极佳的冷面喜剧演出质感。因此生产接入采用 **V7.2 双脑协同（Dual-Brain）**：

- **默认极速混合双脑（`qwen4-director-v7-gemini4-hybrid`，推荐）**：
  - **Stage-1 云端旗舰编剧脑（Google `Gemini 4`，默认 `gemini-4-argon`）**：负责灵感选题（含 6 进 2 毒舌盲评，6–10 秒秒回）、多轮聊天共创（4–7 秒秒回，支持图片/视频参考）与四拍物理因果蓝图补齐（4–5 秒）；
  - **Stage-2 云端 A100 演出台本脑（`qwen4-director-v7-lora`）**：Colab A100 默认开启 `--lora_only_merged` 原地合并 V7 `checkpoint-epoch4` LoRA 权重（消除 130 层 PEFT 动态前向钩子开销）+ Triton `flash-linear-attention` 融合算子，强制 `enable_thinking: false, reasoning_effort: "off"`，零思考漂移直出标准分场剧本（约 30–50 秒出稿，AutoDL `vLLM` 下约 10–15 秒）。
- **备选纯 A100 双脑（`qwen4-director-v7-dual-brain`）**：Stage-1（`qwen4-director-v7-base` 未合并原生基座）与 Stage-2（`qwen4-director-v7-lora`）全部在云端 A100 上完成（需启动 A100 服务时设 `DIRECTOR_V7_LORA_ONLY_MERGED=0`）。

## 2. 本地导演台与资料库调用链

- **供应商与模型标识**：供应商 ID 为 `DirectorV7`，前端「模型设置」中仅在 **故事规划（`storyPlanner`）** 与 **剧情终审精修（`storyPlannerReview`）** 阶段开放选择型号 `qwen4-director-v7-dual-brain`，不污染 `QWEN_BASE_URL` 及其他多模态/分镜阶段。
- **权威事实与契约校验**：
  - `src/director-v7-client.js` 直接通过 `DirectorPlanLibrary.current(series)` 读取最新修订版人物与设定卡，不截断关键 OOC 条款；
  - 纯文本五段蓝图、共创标签块与分场台本在本地确定性结构化后，统一通过既有严格 Schema 契约（`ensureDirectorPlanTopicsContract`、`ensureDirectorPlanTurnContract`、`ensureDirectorPlanDraftContract`、`ensureDirectorPlanDraftPolishContract`）；
  - `lintDirectorV7Script` 动态提取人物卡中的短句字数上限、「别人抱不动，唯独 X 抱得动」、「坚称没胖/禁 200 斤承重梗」及禁用词，首轮违规时附带精确诊断自动触发最多 1 次重写（单阶段总调用 `<= 2`），仍违规显式报 `ModelPipelineError`（`502`），绝不静默放行。
- **下游无缝衔接**：导演台点「采纳并填入」或「填入并拆镜头」后，分场剧本正文直接回填左侧剧情入口，走既有 `/api/production/run/story/start` → `Visual Guardrails` → `Full Story` → `Animation Plan 4.0`。

## 3. 云端一键启动与 `.env` 切换

云端推理脚本位于 `scripts/qwen4-director-v7/`：
- **Colab A100 80GB 临时隧道**：运行 `scripts/qwen4-director-v7/colab_start_server_cell.py`（自动 CPU-PLE 卸载 + `cloudflared` 隧道）。
- **AutoDL / RunPod 常驻服务**：运行 `scripts/qwen4-director-v7/vllm_start.sh`（支持 `MODE=ple80` 单卡 80GB 或 `MODE=vllm` 多 LoRA 常驻）。

本地 `.env` 配置项：
```dotenv
DIRECTOR_V7_BASE_URL=https://xxxx.trycloudflare.com/v1
DIRECTOR_V7_API_KEY=可选Bearer密钥
DIRECTOR_V7_BASE_MODEL=qwen4-director-v7-base
DIRECTOR_V7_LORA_MODEL=qwen4-director-v7-lora
DIRECTOR_V7_STREAM_IDLE_TIMEOUT_MS=180000
```
