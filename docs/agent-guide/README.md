# 项目规则与架构文档索引

从任务所在行进入，优先查专题文档的对应章节。需要追溯字段由来、已否决方案或真实回放时，再查同一行的归档。归档保留了 2026-12-03 整理前项目根目录 `AGENTS.md` 的正文，也包含已经替换或删除的方案。「当前」「尚未实现」等表述对应记录当时的版本，实际行为须核对当前调用链与测试。

| 任务 | 专题文档 | 原 AGENTS.md 记录 |
| --- | --- | --- |
| 生产入口、参考片转写与仿写、粘贴剧情、导演助手 | [工作流规范](../workflow-spec.md) · [参考片仿写](../reference-rewrite-2026-10-24.md) · [剧情入口](../story-entry-phase1-2026-10-09.md) · [导演助手](../director-agent-chat-2026-10-09.md) · [一句话修改](../one-sentence-edit-2026-10-11.md) · [Qwen4 V7.2 双脑导演接入](../qwen4-director-v7-integration-2026-12-12.md) | [生产流程与入口](workflow.md) |
| 原片解读、创意简报及其输入输出 | [简报契约与回放](../creative-brief-slim-2026-09-23.md) | [创意简报](creative-brief.md) |
| 候选结构、原片溯源、选题评审、修订与评分 | [候选评审方案](../候选评审判定修正-落地方案-2026-09-12.md) · [回放报告](../实验数据-2026-09-12/选题终审-首次真实回放-报告.md) | [候选生成与评审](candidates.md) |
| Full Story 正文、时间轴、展开前体检、剧情修订、旧格式与纠错 | [正文与版本](../full-story-narrative-ab-2026-09-14.md) · [展开前体检](../full-story-precheck-ab-2026-09-16.md) · [剧情按问题修改](../story-quality-repair-ab-2026-09-18.md) | [完整剧情](full-story.md) |
| Visual Guardrails、角色签名、场次出镜名单、画外声、对白来源 | [工作流规范](../workflow-spec.md) · [角色与道具](../full-story-character-prop-boundary-2026-09-09.md) · [对白来源](../full-story-dialogue-rules-ab-2026-09-14.md) | [角色边界与场次契约](characters.md) |
| Animation Plan 4.0、旧分镜退役、切镜、表情与单镜提示词 | [自主分镜](../animation-storyboard-implementation-2026-09-21.md) · [全集分镜写法](../storyboard-style-full-series-2026-10-20.md) · [近景表情](../storyboard-closeup-expression-2026-10-26.md) · [单镜提示词](../video-prompt-guide.md) | [分镜、画风与提示词](storyboard.md) |
| 分镜画布、全景取景、机位重绘、账号与积分、全能参考、尾帧和镜头视频 | [画布媒体工具](../workflow-spec.md#分镜画布媒体工具) · [LibTV 与 Lovart](../libtv-media.md) · [本地 H3](../local-h3-2026-10-25.md) · [Veo](../veo-shot-video.md) · [Gemini Omni](../gemini-omni-shot-video.md) | [画布与镜头媒体](media.md) |
| Run、Durable Task、浏览器工作区、作废、恢复、签发与测试包 | [生产状态与依赖](../production-lineage-state.md) · [工作区验收](../browser-workspace-acceptance-2026-09-09.md) · [任务状态与导出](../task-status-and-export-acceptance-2026-09-09.md) | [状态、隔离与导入导出](state.md) |
| 模型能力、流式请求、重试、错误原文与系统代理 | [模型策略](../workflow-spec.md) · [流式传输](../mimo-streaming-2026-09-22.md) · [输出退化处理](../output-degeneration-2026-09-24.md) · [系统代理](../system-proxy-follow-2026-09-10.md) | [供应商与错误处理](providers.md) |
| 工程验证、旧优先级、GitHub Benchmark 实施与验收 | [工程验证技能](../../.agents/skills/verified-engineering-loop/SKILL.md) · [Benchmark 执行清单](../GitHub-Benchmark-后续改造待办.md) · [待解决项](../待解决项.md) | [工程约定原文](engineering.md) |

旧记录中的文件路径以仓库根目录为起点。遇到旧材料引用 `AGENTS.md` 章节，可以在仓库根目录运行 `rg -n '章节名或字段名' docs/agent-guide/` 定位原文。每段保留了原文件行号。
