# Google Gemini Omni（`gemini-omni-1.2-flash`）镜头视频接入说明

## 背景

Google 已于 2026-06-30 下线 Gemini API 的 Veo 2.0 / 3.0 端点，并于 2026-10-22 下线 `veo-3.1-*-preview` 预览端点；Google AI Studio 目前推荐的视频生成替代模型为 **Gemini Omni Flash（`gemini-omni-1.2-flash`）**，通过 Interactions API（`POST /v1beta/interactions`）生成 3–15 秒带原生音频的视频。

因此在工作流中新增镜头视频供应商 `GeminiOmni`，**直接复用 `.env` 里的 `GEMINI_API_KEY`**（无需另外申请 GCP / Vertex AI 凭据）。

## 用法与限制

- **模型设置**：在导演台的「模型设置 → 镜头视频」选择 `Google Gemini Omni`（默认型号 `gemini-omni-1.2-flash`），点击「应用模型设置」。
- **分辨率**：支持 `360p`、`720p`（默认）、`1080p`（按项目规则不提供 `4k`）；可通过环境变量 `GEMINI_OMNI_VIDEO_RESOLUTION` 覆盖默认值。
- **时长与画幅**：支持 3–15 秒整数时长（4.0 分镜为 4–15 秒，不静默改写时长），支持 `16:9` 与 `9:16`。
- **参考素材（全能参考）**：
  - 仅支持 **1–6 张参考图**（`image/jpeg`、`image/png`、`image/webp`，合计不超过 20 MiB）；
  - 勾选「用上一镜抽帧」时，服务端抽取的 5 张关键帧也会计入 6 张上限（即最多只能再带 1 张角色或场景图）；
  - Google AI Studio 接口当前**不支持参考音频和参考视频**，携带时会在弹窗预览阶段、建任务接口（HTTP 400）及 worker 中明确拦截，不静默丢弃。
- **可选环境变量**：
  - `GEMINI_API_KEY`：复用现有 Google AI Studio API Key；
  - `GEMINI_OMNI_VIDEO_MODEL`：默认 `gemini-omni-1.2-flash`；
  - `GEMINI_OMNI_VIDEO_ENDPOINT`：默认 `https://generativelanguage.googleapis.com/v1beta/interactions`；
  - `GEMINI_OMNI_VIDEO_RESOLUTION`：`360p` / `720p` / `1080p`；
  - `GEMINI_OMNI_VIDEO_TIMEOUT_MS`、`GEMINI_OMNI_VIDEO_POLL_INTERVAL_MS`、`GEMINI_OMNI_VIDEO_POLL_TIMEOUT_MS`：单次 HTTP 超时与轮询超时。
