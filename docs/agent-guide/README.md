# 项目规则与架构文档索引

从任务所在行进入，优先查现行专题文档的对应章节。需要追溯字段由来、已否决方案或真实回放时，再查同一行的归档。`docs/agent-guide/*.md` 保留了 2026-12-03 整理前项目根目录 `AGENTS.md` 的正文，包含后续已替换或删除的方案；其中「当前」「尚未实现」等表述对应记录当时的版本，实际行为须核对当前调用链与测试。

| 任务 | 现行专题文档 | 原 AGENTS.md 归档 |
| --- | --- | --- |
| 生产入口、参考片转写与仿写、粘贴剧情、导演助手与故事规划 | [工作流规范](../workflow-spec.md) · [参考片仿写](../reference-rewrite-2026-10-24.md) · [剧情入口](../story-entry-phase1-2026-10-09.md) · [导演助手对话栏](../director-agent-chat-2026-10-09.md) · [一句话修改](../one-sentence-edit-2026-10-11.md) · [DirectorV7 双脑导演接入](../qwen4-director-v7-integration-2026-12-12.md) · [V7 云端启动说明](../../scripts/qwen4-director-v7/README.md) | [生产流程与入口](workflow.md) |
| 原片解读、创意简报及其输入输出 | [工作流规范 · 简报](../workflow-spec.md#阶段三creativebrief) · [简报瘦身与回放](../creative-brief-slim-2026-09-23.md) | [创意简报](creative-brief.md) |
| 候选结构、原片溯源、选题评审、修订与评分 | [工作流规范 · 候选](../workflow-spec.md#阶段五themevariants--story-candidates) · [候选评审方案](../候选评审判定修正-落地方案-2026-09-12.md) · [首次真实回放报告](../实验数据-2026-09-12/选题终审-首次真实回放-报告.md) · [离线质量评测](../story-quality-evaluation.md) | [候选生成与评审](candidates.md) |
| Full Story 正文、时间轴、展开前体检、剧情修订与纠错 | [工作流规范 · 完整剧情](../workflow-spec.md#阶段六fullstory) · [展开前体检](../full-story-precheck-ab-2026-09-16.md) · [编辑点评离线测试](../full-story-editor-critique-ab-2026-09-17.md) · [剧情按问题修改](../story-quality-repair-ab-2026-09-18.md) · [台词回应评审回放](../story-review-dialogue-response-ab-2026-09-18.md) | [完整剧情](full-story.md) |
| Visual Guardrails、角色签名、场次出镜名单、画外声、对白来源 | [工作流规范 · 角色边界](../workflow-spec.md#阶段四visualguardrails) | [角色边界与场次契约](characters.md) |
| Animation Plan 4.0、旧分镜退役、切镜、表情与单镜提示词 | [4.0 自主分镜实施与证据](../animation-storyboard-implementation-2026-09-21.md) · [全集分镜写法](../storyboard-style-full-series-2026-10-20.md) · [近景表情](../storyboard-closeup-expression-2026-10-26.md) · [分镜审阅结构化输出](../storyboard-review-structure-2026-10-21.md) · [单镜提示词攻略](../video-prompt-guide.md) · [H3 提示词与音频驱动](../minimax-h3-prompt-and-audio-drive.md) | [分镜、画风与提示词](storyboard.md) |
| 分镜画布、全景取景、机位重绘、账号与积分、镜头视频与剪辑导出 | [画布与剪辑规范](../workflow-spec.md#分镜画布媒体工具) · [LibTV、Lovart 与即梦官网](../libtv-media.md) · [本地 H3](../local-h3-2026-10-25.md) · [Veo](../veo-shot-video.md) · [Gemini Omni](../gemini-omni-shot-video.md) · [Meta AI](../meta-ai-shot-video.md) | [画布与镜头媒体](media.md) |
| Run、Durable Task、运行控制、浏览器工作区、恢复、签发与测试包 | [生产状态与依赖契约](../production-lineage-state.md) | [状态、隔离与导入导出](state.md) |
| 模型能力、流式请求、JSON Schema 适配、重试、错误原文与系统代理 | [模型策略](../workflow-spec.md#3-模型与媒体策略) · [Claude 接入](../claude-provider-2026-10-19.md) · [MiMo 流式传输](../mimo-streaming-2026-09-22.md) · [输出退化截停](../output-degeneration-2026-09-24.md) · [分析 JSON Schema](../analysis-mimo-json-schema-2026-10-18.md) · [候选 MiMo 格式适配](../variants-mimo-format-2026-09-24.md) · [系统代理](../system-proxy-follow-2026-09-10.md) | [供应商与错误处理](providers.md) |
| 工程纪律、未决问题反例、GitHub Benchmark 与本地调试侧车 | [AGENTS.md](../../AGENTS.md) · [CLAUDE.md](../../CLAUDE.md) · [待解决项](../待解决项.md) · [Benchmark 后续改造待办](../GitHub-Benchmark-后续改造待办.md) · [Debug 目录说明](../../debug/README.md) | [工程约定原文](engineering.md) |

---

## 历史章节号与归并文档对照表

源码或测试注释中出现的旧 `AGENTS.md` / `CLAUDE.md` 章节编号及已归并历史文档，按以下映射查阅：

| 旧引用 | 现行查阅位置 |
| --- | --- |
| `AGENTS.md` / `CLAUDE.md` `§2.1`、`§2.3`、`§2.4`、`§2.5`（4.0 分镜、时长上下限、无配乐收尾句、画幅/画风草稿优先级） | [storyboard.md](storyboard.md) · [4.0 自主分镜实施与证据](../animation-storyboard-implementation-2026-09-21.md) |
| `AGENTS.md` / `CLAUDE.md` `§2.6`（单镜视频、全能参考、审核不自动重试） | [media.md](media.md) · [工作流规范](../workflow-spec.md#交付与镜头视频) |
| `AGENTS.md` / `CLAUDE.md` `§2.7`、`§5` / 第五章（供应商路由、流式与思考、禁止隐藏错误/静默降级、错误码展示层） | [providers.md](providers.md) · [engineering.md](engineering.md) · [CLAUDE.md](../../CLAUDE.md) |
| `AGENTS.md` / `CLAUDE.md` `§2.8`～`§2.14`（角色边界、Full Story 场次契约、候选派生/评审/修订、剧情体检与按问题修改） | [characters.md](characters.md) · [candidates.md](candidates.md) · [full-story.md](full-story.md) |
| `docs/animation-plan-review-落地方案.md`、`docs/animation-plan-revision-实施计划.md`（事后带诊断重试、单权威常量定义） | [4.0 自主分镜实施与证据 · 沿用的历史实测定论](../animation-storyboard-implementation-2026-09-21.md#沿用的两条历史实测定论原-30-评审与定向修订归档) |
| `docs/storyboard-style-2026-10-19.md`（第 1 集分镜写法，次日升级为全集版） | [全集分镜写法](../storyboard-style-full-series-2026-10-20.md) |
| `docs/finetune-meeting-2026-12-11.md`（微调路线演进、画布喜剧失分诊断与反刻意法则） | [DirectorV7 双脑导演接入 · 微调演进与喜剧红线](../qwen4-director-v7-integration-2026-12-12.md#4-微调演进脉络与喜剧数据质检红线2026-12-02--12-12-实证归档) |

旧记录中的文件路径以仓库根目录为起点。遇到旧材料引用 `AGENTS.md` 章节，可在仓库根目录运行 `rg -n '章节名或字段名' docs/agent-guide/` 定位原文（每段保留了原文件行号）。
