# CLAUDE.md

Claude Code 在本仓库的工作规则。

跨任务通用约束以 [AGENTS.md](AGENTS.md) 为准。涉及具体阶段字段、历史演进或供应商边界时，从 [专题文档与历史归档索引](docs/agent-guide/README.md) 查阅对应专题，并以当前调用链和自动化测试核对。

---

## 一、项目与当前架构总览

`mimo-short-video-director`（母题导演台）是在本机运行的 AI 短视频生产工作流系统，核心目标是**剧情一致性、角色一致性、镜头连续性、AI 输出可验证性、生产流程可恢复性**。

当前存在三条创作入口，后段共用同一套 **Full Story → Animation Plan 4.0 自主分镜 → 分镜画布与单镜媒体 → 剪辑工作台导出 MP4**：

1. **参考视频入口（AI 导演六步）**：
   `sourceTranscript`（本机 Bandit + Mel-RoFormer + mlx-whisper 去配乐与转写）→ `referenceAnalysis` → `sourceScriptReconstruction` → `creativeBrief`（`creative_brief/2.0`）→ `visualGuardrails`（签发固定角色边界）→ `themeVariants`（`referenceRewrite` 阶段，默认 Claude Opus 5.5 `xhigh`，可选 Claude / MiMo / Gemini，产出 `theme_variants_script/1.0` 完整剧本）→ 选定剧本拆解为 `fullStory`（`full_story/1.2`）。
   （注：旧版 `Story Candidates` 仍在旧 Run 兼容、剧情入口 `characterOnly` 模式、`/api/variants` 直调接口及 `npm run run:video` CLI 中保留。）
2. **从剧情开始（`entryMode: "story"`）**：
   原文由服务端唯一写入 `storySource`（带 `storySourceDigest` 校验）。`fullStoryText`（粘贴完整故事）执行「文字角色边界 → 按原文拆场 `fullStory:V1`」且锁定台词；`characterOnly`（只给角色设定）执行「文字角色边界 → 单个故事候选 `variant:V1` → 展开完整剧情」。导出签 `3.1` 测试包（参考视频 Run 签 `3.0` 包）。
3. **导演助手 · 故事规划与制作协同**：
   - **故事规划**：结合系列资料库（人物、关系、世界规则、梗库、参考素材）与风格圣经，完成选题、多轮共创（支持图片/视频参考）、策划单确认、初稿与独立五维终审精修，采纳后回填剧情入口或直接拆镜头。支持 `DirectorV7`（Qwen4-35B-A3B V7.2 云端演出台本脑 + Gemini 4 / 原生基座编剧脑）专用路由。
   - **进度对话栏与一句话修改**：右侧进度建议由 `public/director-agent-progress.js` 确定性计算，模型只做动作匹配与回复；一句话修改（`editStory` / `editStoryboard` / `editShotPrompt`）只产出精确文本替换草稿，用户点「采纳」后由服务端复验摘要并签发。
4. **4.0 自主分镜、分镜画布与单镜视频**：
   - **Animation Plan 4.0**：唯一支持的分镜版本（4–15 秒整数片段，设计 → 审阅 → 按问题修订 → 终审复查，每步经 coordinator 最多 2 次调用）。Plan 不内嵌 `videoPrompt`。
   - **分镜画布**：管理角色图与场景图（支持即梦、GeminiImage、LibTV、Lovart、LocalFlux 五家生图，以及 720° 全景图、AI 选机位/重绘、宫格切分、视频抽帧、去字幕、AI 变超清、上一镜尾帧连接与角色样音绑定）。草稿保存在 Run 的 `canvas/<variantId>.json`。
   - **单镜提示词与视频生成**：按目标模型分流为三套提示词规范——通用中文（Seedance / MetaAI 等）、Google 专用（GeminiOmni / Veo）、H3 三段式英文多模态 + `<d>` 对白标签（MiniMax / LocalH3），支持可选 `shotVideoPromptReview` 终审。单镜视频仅支持 `all_reference` 全能参考模式，已接入 `Seedance`、`MiniMax`、`LocalH3`、`MetaAI`、`GeminiOmni`、`Veo`、`LibTV`、`Lovart` 八家供应商。
5. **剪辑工作台与成片导出**：
   在画布切至「剪辑」页，支持时间轴片段裁剪/分割/排序/变速、导入本地 MP4、上传背景音乐与对白区间静音避让，由服务端 FFmpeg 渲染混音导出自动 / 1080P / 2K / 4K MP4。

---

## 二、运行与命令

| 用途 | 命令 |
| --- | --- |
| 启动服务 | `npm start` |
| 开发模式（watch） | `npm run dev` |
| 全量测试 | `npm test` |
| 本地参考视频 CLI | `npm run run:video` |

- **必须使用 Node.js 24**（`.nvmrc` = `24`，`engines: ">=24 <25"`）。服务运行期间修改了服务端文件，必须重启服务并验证改动生效。
- **保留 `--use-env-proxy`**：Node 内置 `fetch` 默认不读环境变量代理，macOS 另由 `src/system-proxy.js` 跟随 `scutil --proxy`（每 2 秒刷新）。排查口诀：**`curl` 通而服务不通，先查代理**。
- **`npm test` 通过是必要条件而非充分条件**：测试失败必须区分**业务失败 / 环境失败 / 测试本身问题**。涉及模型输出或契约的修改，必须回放原始失败样本、验证至少一个合法反例，并从真实入口核验。

---

## 三、Claude Code 专属规则

1. **复杂修改先进入 Plan 模式**：只要触及字段语义，或改变 Prompt / Schema / Validation / Retry / Recovery / Source of Truth 的业务行为，必须先产出计划并获确认后再改生产代码。
2. **严禁顺手重构**：未经明确批准，不得顺手重构、顺手优化或“统一架构”；保留用户已有改动与约定范围外的文件。
3. **契约修改五面同步检查**：修改任何数据契约时，必须同步核查**生产者、消费者、校验器、Prompt、测试**五个面，缺一不可。
4. **严禁掩盖错误或静默降级**：
   - 禁止为了通过测试放宽校验标准、添加关键词白名单或改变字段含义；
   - 禁止失败时返回默认值，或静默切换用户/阶段显式选定的 provider 与 model；
   - 供应商错误码翻译（`src/provider-error-codes.js`）只是纯展示层：供应商原文必须逐字保留在 `detail` / `providerMessage`，码表只抄官方文档并标注出处与核对日期，匹配不到返回 `null`，内容审核拦截（`MODEL_CONTENT_FILTERED` / 方舟审核码）绝不自动重试。

---

## 四、不存在与已退役的功能红线

- **当前不存在（禁止在代码、文档或回复中假定已上线）**：`Full Story v2`、`Canonical Story`、`Canonical Pipeline`、跨机器完整批量 `Production Package`、`Receipt`、`Canonical Provenance`。（代码中的 `fullStoryV2` / `cast` / `registry` 仅属预留治理模块，主流程仍是 Legacy Full Story。）
- **已于 2026-10-11 彻底删除（禁止重新引入）**：
  - 旧 2.0（首尾帧 `startFrame`/`endFrame`、`first_last_frame`、`shotFrameImage`）与 3.0（`direct_shot`、Foundation + 镜头批次、3.0 终审与定向修订、`shotVideoBatch`、方言改写）分镜；遇到非 4.0 分镜统一按 `ANIMATION_PLAN_VERSION_UNSUPPORTED`（剧情入口/包按对应明确错误码）拒绝，不自动升级。
  - 三个弃置编译器（Character Feature Compiler、Static Frame Compiler、本地 Prompt Compiler）、逐镜 `negativePrompts` 与 `character-reference-sync`。
  - 可灵（Kling v2.1 / v3）与自定义 `VideoHTTP` 视频供应商（`.env` 残留配置在启动与 worker 端均显式报错阻断）。

---

## 五、改动前必读导航

| 改动领域 | 必读文档 |
| --- | --- |
| 阶段字段契约、历史规则与旧 `§2.x` 章节映射 | [docs/agent-guide/README.md](docs/agent-guide/README.md) |
| 全链路工作流、模型路由、画布与剪辑规范 | [docs/workflow-spec.md](docs/workflow-spec.md) |
| Run / Durable Task / 工作区生命周期 / v3.0 & v3.1 包 | [docs/production-lineage-state.md](docs/production-lineage-state.md) |
| 4.0 自主分镜、全集分镜写法与单镜提示词 | [docs/animation-storyboard-implementation-2026-09-21.md](docs/animation-storyboard-implementation-2026-09-21.md) · [docs/video-prompt-guide.md](docs/video-prompt-guide.md) |
| DirectorV7 双脑微调服务与喜剧质检红线 | [docs/qwen4-director-v7-integration-2026-12-12.md](docs/qwen4-director-v7-integration-2026-12-12.md) |
| 已确认存在但未定方案的问题（含**已排除的死路**） | [docs/待解决项.md](docs/待解决项.md) |
| GitHub Benchmark 后续改造清单与勾选纪律 | [docs/GitHub-Benchmark-后续改造待办.md](docs/GitHub-Benchmark-后续改造待办.md) |
| 本地 Debug 侧车落盘语义 | [debug/README.md](debug/README.md) |
