# Google Cloud Vertex AI Veo 3.1（`Veo`）镜头视频接入说明

## 为什么走 Vertex AI

Google 已于 2026 年下线 AI Studio（`generativelanguage.googleapis.com`）上的独立 Veo 预览模型；官方正式版 Veo 3.1 GA 运行在 **Google Cloud Vertex AI**，并使用 OAuth 2.0 Bearer Token 鉴权（不支持 `GEMINI_API_KEY`）。本仓库同时保留 `GeminiOmni`（走 AI Studio `GEMINI_API_KEY`）和 `Veo`（走 Vertex AI）两个独立供应商，互不影响。

## 支持型号与规格限制

- **模型列表**：
  - `veo-3.1-generate-001`（默认，标准旗舰版，支持最多 3 张参考图）
  - `veo-3.1-fast-generate-001`（高速版，支持最多 3 张参考图）
  - `veo-3.1-lite-generate-001`（轻量版，**不支持参考图**）
- **分辨率**：支持 `720p`（默认）、`1080p`（按项目规则不放 `4k`）；可通过 `VEO_VIDEO_RESOLUTION` 覆盖默认值。
- **时长约束（严格拦截，不静默改写）**：
  - 仅支持 `4`、`6`、`8` 秒整数时长；
  - 使用参考图或选择 `1080p` 分辨率时，**必须为 `8` 秒**。
- **参考素材（全能参考）**：
  - 仅支持 `image/jpeg`、`image/png`、`image/webp` 参考图（合计 ≤ 20 MiB）；
  - 标准/Fast 版最多 3 张（因此请勿同时勾选会占满 5 帧的「用上一镜抽帧」）；Lite 版不支持参考图；
  - 暂不支持参考音频与参考视频。

## `.env` 配置说明

1. 设置 Google Cloud 项目与区域：

```env
VERTEX_PROJECT_ID=你的-gcp-project-id
VERTEX_LOCATION=us-central1
```

2. OAuth 凭据三选一：
   - **Service Account / ADC JSON 文件（推荐）**：
     ```env
     VERTEX_SERVICE_ACCOUNT_KEY_FILE=/path/to/service-account.json
     # 或复用 Google 官方环境变量：
     # GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
     ```
     需确保账号具备 `roles/aiplatform.user` 权限且已启用 Vertex AI API。
   - **本机 `gcloud` CLI 凭据**：
     ```env
     VERTEX_USE_GCLOUD_AUTH=true
     ```
   - **临时静态 Access Token（约 1 小时过期）**：
     ```env
     VERTEX_ACCESS_TOKEN=ya29....
     ```

3. 可选配置：
   - `VEO_VIDEO_MODEL`：默认 `veo-3.1-generate-001`
   - `VEO_VIDEO_RESOLUTION`：`720p` 或 `1080p`
   - `VEO_GENERATE_AUDIO`：默认 `true`（原生音画同生）
   - `VEO_VIDEO_ENDPOINT`：自定义完整 `:predictLongRunning` 端点覆盖
   - `VEO_VIDEO_TIMEOUT_MS`、`VEO_VIDEO_POLL_INTERVAL_MS`、`VEO_VIDEO_POLL_TIMEOUT_MS`
