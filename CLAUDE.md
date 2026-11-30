# CLAUDE.md

Claude Code 在本仓库的工作规则。

**`AGENTS.md` 是完整契约正文与唯一事实来源。** 本文件是它的操作性精修：保留会改变行为的硬约束，删去重复叙述。两者冲突时以 `AGENTS.md` 为准；任何一方变更必须同步另一方。涉及具体字段语义时，先回到 `AGENTS.md` 对应章节读原文，不要只凭本文件的摘要下判断。

---

## 项目速览

`mimo-short-video-director` — AI 短视频生产工作流系统。

当前主流程（唯一在跑的链路）：

```
去配乐与转写 → Analyze → Reconstruct → Brief → Visual Guardrails → 主题变体（`themeVariants`，2026-10-24 起是 N 篇完整剧本）
       → Full Story（浏览器请求 full_story/1.2；剧本变体按剧本拆场）→ Animation Plan 4.0 自主分镜
       → 角色参考图 → 单镜提示词 → 镜头视频（全能参考）
```

「从剧情开始」的 Run 前段不同（见下一段），后段复用同一套 4.0 分镜、角色参考图、单镜提示词与镜头视频。旧 2.0/3.0 分镜已不再支持，见「六、已删除的功能（2026-10-11）」。

**从剧情开始（2026-10-09，第一期）**：第二个入口，Run 元数据 `entryMode: "story"`。用户原文（或只有固定角色设定）由服务端写入 `storySource`，它是原文唯一的存放处（浏览器通用提交口拒收，服务端只在开 Run 与导入 3.1 测试包时写它；元数据一次写定 `storySourceDigest` 并在每次读取时核对）。`storyPipeline` 父任务按 `storyMode` 跑两步：只看文字的角色边界 → 第二步。只给角色设定时第二步是单个故事候选，再由服务端签发 `variant:V1`；**粘贴完整故事不生成候选**，第二步直接按原文拆出可翻拍镜头 `fullStory:V1`，`V1` 是「故事位」（`fullStory.selectedVariantId` 由服务端写定），请求体出现任何候选副本一律 400。之后复用 4.0 分镜、角色参考图与镜头视频，依赖与边界校验按 Run 元数据分支，**视频 Run 行为不变**。三条硬约束：①角色边界 `sourceDigest` 剧情 Run 用 `story_source/2`，参考视频那一版逐字节不变（golden 测试）；②原创候选的严格 Schema 从视频版派生，只去掉四个对照原片的字段，**不得放宽视频版 Schema**；③剧情入口的提示词只能在既有提示词上做逐字锚点替换、逐字截取（按原文拆场的共用规则从视频版完整剧情提示词截取）或另写新提示词，视频版提示词不动（golden 测试）。台词核对只提示不拦截。详见 `docs/story-entry-phase1-2026-10-09.md`。

**导演助手对话栏（2026-10-09，导演 Agent 第二期）**：页面右侧的对话栏按进度提议下一步，用户点卡片上的「确认执行」才执行，执行的是页面原有按钮背后的同一段代码；每步做完给一段只报计数的总结，失败写出原因（审核拦截说明不会自动重试）。分两半：「能做哪几步、下一步、花多少」**只由** `public/director-agent-progress.js` 从页面状态算（固定规则）；`POST /api/director-agent/turn` 只把用户打的字对到这份清单里的一个编号（或 `none`）再写一句回复——只出建议，不签发、不建任务、不执行（`docs/GitHub-Benchmark-后续改造待办.md:283/:467` 排除了把对话当事实来源和让模型编排业务流程）。挑故事候选**只做成按钮**、不进模型能选的清单（:477 禁止默认选第一个候选），请求里出现即 400。卡片带 `guard`（Run、epoch、故事/分镜版本、卡片上显示的画幅/画风/配乐/模型），点之前对不上就作废；弹窗开着或有步骤在跑时不提任何可执行动作；「设为人物参考图」会作废已有镜头视频，所以角色参考图排在镜头视频之前。对话只在页面内存里，不进 Task Store、Artifact、localStorage 或 sessionStorage，刷新即清空。发给模型的进度说明只有状态、计数、固定标签和规则写出的补充说明，**不含**故事原文、候选标题、模型写的文字或供应商报错原文；请求不走 `api()`，免得对话用量混进正在进行的那一步。新阶段 `directorAgent`（可选、默认文本模型、上限 8192、每次关闭思考），最多 2 次调用、禁止第三次。花费：文本步骤写调用次数**下限**与本 Run 上次同类实际用量（¥ 只在单价已知时显示），出图/视频只报数量。模型回复的文字没有确定性兜底（待解决项第 21 条）。导入测试包（2026-10-10）：剧情包读回 Run 之前对话栏不观察，免得把半截状态报成「原文改过了」「刚拆好」；读回之后原来有 Run 说「已经换成新的 Run。」，原来没有 Run 而导入的 Run 已有结果说「已经打开新的 Run。」，都按新进度提议。详见 `docs/director-agent-chat-2026-10-09.md`。

**一句话修改（2026-10-11，导演 Agent 第三期）**：在导演助手里说一句话（「第 3 场改成雨停了」「A04 别让她回头」），对剧情、4.0 分镜或某一镜的视频提示词写局部修改。导演助手的模型只把这句话对到三个修改动作之一（`editStory` / `editStoryboard` / `editShotPrompt`：模型能选，但从不作为下一步、不做成按钮；至少一镜有视频之后，点名某一镜只改它的提示词，免得别的镜头视频作废），卡片带用户这一句原话。`POST /api/one-sentence-edit/draft` 另起一次调用按原话写修改稿，**只出修改稿、不签发**：被改的那一份与它的上游由服务端从 Run 读当前版本，请求里出现任何副本 400、基准版本变了 409、相关任务在跑 409；当前版本自己过不了签发校验就在调模型之前拒绝。模型只写「在某个字段里找到唯一一段原文 → 换成什么」（`{decision: edit|decline, patches(≤6), note}`），原文由服务端逐字替换：剧情复用「按问题修改」的执行器（可选参数放宽为还能改情绪节点、剧情功能与两份梗概，不传时行为逐字不变）并走 `validateFullStoryForSigning`；分镜复用 `applyEditorial` 的可改清单再去掉角色外观；提示词不许整段替换，改完必须仍逐字含这一镜的台词、出镜角色名、画风与无配乐收尾句，且不含素材编号（`shotVideoPromptViolations`，与写提示词共用一份判据；角色名与素材编号两条 2026-10-12 加入，旧规则写的提示词过不了时请先重新生成这一镜的提示词）。做不到的（加场、加人、改时长、新增台词、话没说清楚）写 decline。结构错或执行不了带诊断重试一次、禁止第三次，审核拦截不重试。采纳走 `POST /api/production/one-sentence-edit/adopt`：服务端拿当前版本重新应用同一组修改，结果摘要必须等于修改稿上的（否则 409），再以**与上一版完全相同的依赖**签发（分镜另签媒体命名空间），剧情 Run 因此仍能导出 3.1 包；原文永远不动。作废：改剧情→分镜及其下游；改分镜→单镜提示词、镜头视频与角色候选图（已设为人物参考图的图在分镜里，保留）；改提示词→什么都不作废。新阶段 `oneSentenceEdit`（可选、默认文本模型、上限 ≥32768、不改思考设置）。修改稿与原话只在页面内存里，不进 Task Store、Artifact 或浏览器存储。「粘贴完整故事」的 Run 也能改情节和台词，改过的台词会出现在台词核对的「在原文里找不到」里。改得对不对没有确定性兜底（待解决项第 22 条）。详见 `docs/one-sentence-edit-2026-10-11.md`。

**参考片仿写接进 AI 导演（2026-10-24）**：参考视频的 AI 导演从五步变成六步：第一步是本机的「去配乐与转写」，主题变体改由模型看片写 N 篇完整剧本，选中一篇后完整剧情按剧本拆场。用户先后否定了「独立按钮写四稿、选一稿填进粘贴完整故事」那一版（84c0c16），那条路已经删掉。
- **去配乐与转写**：子任务 `sourceTranscript`（不调模型）把页面工作区里的参考视频副本复制进 Run 的 `media-work/` 并核对 SHA-256（≤180 秒），Bandit v2 Multi 分对白/音乐/音效（`tools/reference-audio-stems.py`），再用用户外置盘上的 Mel-RoFormer（`SAM-Audio-Breath/retain_vocalizations.py`，只读调用、子进程只拿到 PATH/HOME 等几个环境变量并禁止联网）从「原声减对白」里把 Bandit 漏掉的叫声、笑声捞回来、与对白轨合成人声轨（2026-10-24 晚：Bandit 会把咕嘎这类尖细叫声分进音效或音乐轨，对白轨常常是空的），mlx-whisper（Apple GPU；默认 large-v3-turbo 的 MLX 版，模型目录 `<模型目录>/mlx-whisper-<模型名>` 要事先放好，子进程只拿到几个环境变量并禁止联网；10-24 晚从 CPU 版 small 换过来，有对白的片子明显更准、快 2–8 倍）转写原声/人声轨/原声减音乐三组并附有声区间（人声区间按捞回后的人声轨算，切坏的替换字符「�」去掉，连续重复 8 次以上的同一个字或短语压成一次加「（重复 N 次）」）；whisper 提示词不写角色名（实测会让有对白的片子整段塌成角色名），配乐里有人唱歌时歌词也会进人声轨，提交 Artifact `sourceTranscript`（`source_transcript/1.0`，只有文字与处理参数，无 Artifact 依赖，靠 `sourceVideoDigest` 绑定这支视频）。转写稿逐字作为 `sourceTranscriptText` 进分析与还原：两份提示词只在有转写时多一段「自动转写」，没有时逐字不变（golden 锁住）；它也进封印 `evidenceContextDigest`（只在有时加 `sourceTranscriptHash`，旧封印算出来不变），还原照旧核对分析的封印。页面「字幕 / 对白补充」照旧单列。分析依赖 `[sourceTranscript]`，还原依赖 `[referenceAnalysis, sourceTranscript]`，重做转写递归作废下游。本机工具由 `REFERENCE_REWRITE_BANDIT_DIR` / `REFERENCE_REWRITE_VOCAL_RECOVERY_DIR` / `REFERENCE_REWRITE_WHISPER_BIN`（及可选的 whisper 模型名与目录）配置，缺任何一样 `/api/health` 的 `sourceTranscript.reason` 逐项写明，建 AI 导演任务之前 409 `SOURCE_TRANSCRIPT_TOOLS_UNAVAILABLE`、不建任务；**不跳过这一步，不回退到不去配乐的转写，人声捞回失败不退回 Bandit 对白轨，不让 whisper 自己下载模型**；子进程都有超时与 SIGKILL，每步前复核页面工作区还活着。演示模式用占位转写。
- **复用规则**：流水线复用某一步的 current 产物时，要求它的依赖包含这一步现在的全部依赖（`pipelineArtifactReusable`，此前只看状态）。旧 Run 点「继续 AI 导演」会从转写开始重跑，不会拿没听过台词稿的旧分析接着用。
- **主题变体（剧本格式）**：模型阶段 `referenceRewrite`（页面叫「主题变体」），默认 **Claude Opus 5.5、effort xhigh，不跟随 `DEFAULT_LLM_PROVIDER`**，只允许 Claude 与 MiMo；建任务之前就查所选供应商可用（409 `SCRIPT_VARIANTS_STAGE_UNAVAILABLE`），不自动换家。输入是：这一步从服务端副本现切的接触表（每秒 2 帧、超过 120 秒 1 帧、6×4）、转写稿、已签发的角色事实（`fullStoryCharacterFacts`）、赛道与创作限制、候选数量、剧情时长目标（没给时与原片对齐）、视频文件名（作素材）；**不给 MiMo 写的分析、还原、简报正文**，它们只用来验角色边界的签名，所以仍是这一步的依赖。产出仍是 Artifact `themeVariants`，格式 `theme_variants_script/1.0`：`original`（原片拆解，只展示、不是事实来源）、`variants[{id, format:"script", title, direction, summary, script}]`、`materials`（帧数、帧率、张数）、`model`；id、format、schemaVersion 由服务端发。校验只查形状：恰好 N 篇、标题不重复、「标题＋剧本」≤5000 字、剧本里写出签发的角色名（`SCRIPT_VARIANT_PROTAGONIST_NAME_MISSING`），coordinator 最多 2 次调用、重试只发诊断。「换一批」走同一阶段。剧情入口「只给角色设定」的故事候选仍用 `variants` 阶段与原严格 Schema，一字不动（页面那一栏改叫「故事候选（从剧情开始）」）。写稿要求（2026-10-26）：第 4 条的「开场 3 秒内就带着声音和大动作出场」换成「每一声都要有由头」（应声、身上出事或看见什么时的反应、和伙伴一起玩；独自开心是轻哼，不为显得活泼一出场就大喊），加第 9 条写完自查（开头一两场立住等什么、担心什么；中段一层比一层难、每层靠主角自己的样子过去；结尾兑现后有回扣前面的落点；表情写认真带笑，不写眯眼、鼓腮、皱眉、抿紧嘴）。只写抽象判法、不举具体例子（免得被照抄），不加判据，出声有没有由头没有确定性兜底；回放见 `docs/reference-rewrite-2026-10-24.md` 第 13 节。
- **按剧本拆场**：`createFullStory` 见到 `variant.format === "script"` 时用 `variantScriptSceneScriptPrompt`——在 `storySceneScriptPrompt` 的输出上逐字锚点替换（系统消息、「用户故事原文」换成「剧本原文」、故事位 V1 换成这篇的编号），剧情入口那份逐字不动（golden 锁住）。台词逐字取自剧本；角色边界照旧按参考视频那一版验签；`selectedVariantId` 由服务端写成这篇的编号。展开前体检、候选评审、命题修订、剧情体检、按问题修改遇到剧本格式一律拒绝（`SCRIPT_VARIANT_NOT_SUPPORTED`，不调模型）；台词核对复用粘贴故事那份判据，原文换成这篇的「标题＋剧本」，只提示不拦截；4.0 分镜锁台词（与粘贴完整故事同一份提示词）。一句话修改不变。
- **旧 Run**：旧格式的故事候选照常可用（体检、评审、修订、按候选展开都按原样走），只是视频 Run 不再产出它。旧的视频写候选代码（`createVariants` 两次调用、来源基线、`/api/variants` 直调路由与 CLI `workflow.run`）没有删，留作单独决定。3.0 测试包不校验 themeVariants 内容，剧本格式照原样带走；包里不带 `sourceTranscript`。
- **页面**：步骤条六步；转写结果卡（转写稿默认折起）；剧本卡（原片拆解在上，「看剧本」展开，按钮「拆成完整剧情 →」，「下载剧本」由浏览器生成 Markdown）；时间轴采样仍最多显示 10 张，最后一张悬停显示「+N」（跑过主题变体后按实际切出的帧数，之前按时长估，判定在 `public/reference-rewrite.js`）；「AI 导演」在转写工具不齐时禁用并写明原因；导演助手的 AI 导演最少 5 次调用，选剧本变体写「拆成完整剧情」、不带体检。独立的「参考片仿写」按钮与剧情入口的四稿列表都去掉了。
- 这是**参考片生产流水线唯一让 Claude 收图的阶段**（见 §2.7 末尾那一段）。依据是 10-23 对照实验：同一份资料 Claude Opus 5.5 复现了 Claude Code 手写的四稿，MiMo v2.6 pro 读错情节、拿到拆解就换皮。写得好不好、原片读对没有都没有确定性兜底。详见 `docs/reference-rewrite-2026-10-24.md`。

Production Lineage v1 作为服务端 sidecar 并行运行：每次浏览器主流程创建独立 project/run，各成功阶段提交 Artifact revision、content digest、上游 dependencies、Stage 状态与 Checkpoint。**它不改变模型字段含义，不是第二份剧情或角色事实来源。**

**Durable Task v1（2026-09-01）**：浏览器只创建、轮询和重新 attach；服务端 Runner 执行 provider 调用、校验与 Artifact commit。AI 导演是一个 `directorPipeline` 父任务和去配乐与转写、Analyze、Reconstruct、Brief、Visual Guardrails、Variants 六个顺序子任务（第一步 2026-10-24 加入，不调模型），父任务创建时原子 claim 六个目标。Task Store 是每个 Run 私有的 `tasks/index.json`，只保存执行状态、冻结 lineage、创建时 provider/model（镜头视频另记这次用的分辨率，2026-10-10）、progress、usage、结果 refs 与脱敏错误；Prompt、Data URL、Base64 和完整请求体禁止落盘，ProductionStateStore 的 current Artifact 仍是唯一业务事实。

**进度与状态文字（2026-09-25）**：4.0 自主分镜在每个阶段开始前把 `step`（阶段 key）/ `stepIndex` / `stepMax` 写进 progress（经既有心跳在 Run 锁内合并，客户端字数心跳不会冲掉它），MiMo/Qwen 心跳另报 `reasoningChars`（只存推理字数，不存推理文字）；页面显示「第 n/m 步 设计分镜/审阅分镜/按问题修订/终审复查 · 推理中（已推理 N 字）| 已接收 N 字」。起因是 MiMo 开思考每步先推理几分钟、正文为 0，页面只剩「正在生成…」且每步从 0 开始，被当成死循环。每步写进度是 `await` 的：任务已取消或中止时会抛错、不再开始下一次计费调用。人物参考精修的状态文字原来写死「正在用 MiMo 分析」，而实际模型由「人物图修正」（`characterReference`）阶段设置决定、未改时服务端默认千问，现在按 `effectiveStageSetting("characterReference")` 显示；镜头视频弹窗的初始标题不再写死供应商名。均由 Codex 在独立 worktree 编写，Claude 审查、合入。

**浏览器工作区生命周期（2026-09-09）**：新的浏览器 Run 必须绑定服务端 `metadata.browserWorkspaceId`。源视频副本存在私有 BrowserWorkspaceStore，Run metadata 只记 URL 与 SHA-256；**Task Store 仍不保存视频、Prompt 或完整请求体**，这条与 Durable Task v1 逐字同规格。同一标签页刷新或服务重启会恢复副本并重新抽帧，**不自动重调 provider**；换视频前必须先清旧 Run、媒体与源副本。

过期判定分三档，不要合并：连接断开有 60 秒宽限（5 秒 sweep）；后台页只要连接还在就**不因心跳节流判过期**；既无连接又无关闭通知时从最后一次心跳起 2 分钟兜底，停服期间的漏清在下次启动补。

存储位置是硬约束：workspace ID 与模型覆盖只进 `sessionStorage`；**长期只存创作宇宙七项设置**（角色、赛道、限制、画风、候选数量、画幅、时长；2026-10-09 起画风接替原来的表情规则）；旧的 `localStorage` Run 指针不再恢复。**画风与三个生成偏好不得并入 `creatorProfile`**——理由见 §2.5：`creatorProfile` 恰好三个字段且整体进 `sourceDigest`，并进去会让改一个下拉就作废全局角色边界。

清理必须核对页面归属，顺序是 scheduler → Run 锁撤销任务 → 删源副本、Run、其命名空间媒体与 Run 内 Debug；迟到的 Runner/worker **不得重建已清数据**。**四类东西永远不由它清**：无页面归属的历史 Run、用户原文件、主动导出文件、签名密钥。详见 `docs/production-lineage-state.md`。

状态固定为 `queued | running | completed | failed | conflicted | interrupted | abandoned`。冻结后绝不自动换成新 current；每次 provider 调用前后及锁内 commit 都复验 revision/digest。**目标的期望版本是 `latest` 那一版、不论是否已 stale**（与状态库提交门同一口径，Task Manager 三处复检共用 `targetLatestRevision()`）；2026-09-18 之前 stale 目标被冻结成 `null`，任何已失效目标重新生成都必然冲突（详见 `docs/production-lineage-state.md` §4）。相同 active operation 复用 taskId，同目标不同 operation 返回 `TASK_TARGET_BUSY`；只有相同 requestId、digest 与 dependencies 的重复 finalize 可复用 revision。任务没有总墙钟 deadline：provider watchdog 使用自身 timeout 加 120 秒（流式的 Qwen/MiMo 用空闲超时，见 §2.7），本地阶段使用 300 秒无进展窗口并随进度续期，超时为 `failed/TASK_STALLED`。`abandoned` 与 `interrupted` 都不表示远端取消，供应商调用可能已经计费。`tasks/index.json` 与 `manifest.json` 的原子替换走 `src/atomic-file.js` 的 `replaceFile`：只在 win32 对 `EPERM/EACCES/EBUSY` 退避重试约 2.3 秒，最终失败删掉临时文件、原样抛错（2026-10-05；此前 Windows 上并发读取或杀毒扫描会让写入直接失败并留下孤儿 `.tmp`，强制释放因此没生效、任务照跑照计费）。

per-Run Coordinator 是不可重入 FIFO 锁。持锁路径只能调用 `commitArtifactUnlocked`、`recordStageUnlocked`、`loadRunUnlocked` 和 Task Store unlocked 方法；禁止从锁内调用对应公开方法，也禁止在临界区执行 provider、网络、FFmpeg 或模型校验。lineage snapshot、Task GET 与 atomic manifest load 均为锁外读。

刷新或 HTTP 断线不停止同一 Node 进程内 Runner。Node 重启后，同 requestId 已完成 commit 的任务可 reconciliation 为 completed，其余 active 任务标 `interrupted`、释放 claim 且绝不自动重调 provider。继续需要媒体的阶段必须重新上传 SHA-256 与 Run metadata 中 `sourceVideoDigest` 一致的源文件。T04 quarantine、T05 provider task-id 接管/重启恢复、lease、多 worker 与正式 batch queue 仍未实现。

（2026-10-24 起参考视频 Run 的主题变体是剧本格式 `theme_variants_script/1.0`，见上文「参考片仿写接进 AI 导演」；本段讲的是旧格式故事候选——旧 Run 里已有的、以及剧情入口「只给角色设定」的那一个。）Story Candidates 仍使用 `themeVariants.variants[]` wire shape，但必须通过递归 strict Schema，且只新增 `keyChoice/climax/emotionalPayoff/novelty/visualPotential` 五个候选级字段。本地校验不使用题材关键词或主观语义打分。选中候选以 current `variant:<id>` Artifact 的精确 revision/digest 绑定 Full Story，服务端在模型调用前后复验；`candidateBinding` 不进入 Prompt 或 Legacy Full Story wire shape。状态恢复只认 current Story/Plan 或明确 `variant:<id>` 记录，仅有 Theme Variants 时必须保持未选中，禁止默认 V1。当前没有 Story Selection/Blueprint/Script Doctor/Production Package 4.0，也没有自动的 Targeted Rewrite——一句话修改（2026-10-11）是用户在导演助手里提出、看过修改稿点「采纳」才签发的局部修改，不是自动改写；Phase 2 只预留「已签发 Candidate 内容 + 精确 lineage reference」接缝。

**可选叙事构件（2026-08-28）**：`characterSetup.careRecipient`、`characterSetup.helper`、`emotionalMedium`、`endingRitual` 以及 Full Story 的 `characterBible.careRecipient` 全部从 required 降级为**可选键**。它们曾强制每个候选长成「主角＋被关爱对象＋帮助者＋情感信物＋仪式结尾」，与 Prompt 要求的候选间根本差异直接矛盾。写了就仍必须合规（非空字符串；`careRecipient` 对象五个子字段齐全），不需要就整个键省略，**禁止输出空字符串或占位文本**。`characterSetup.protagonist`、`characterBible.protagonist` 与 `characterBible.helpers`（可为 `[]`）仍必填，固定角色锁定不受影响。

**`newTask` / `environmentPressure` 一直是必填（2026-09-23）**：与上面四个可选构件不同，这两个字段在 schema 里始终是 `nonEmptyString`。但 `variantsPrompt` 曾把「任务」「天气/空间」也列进「可以更换，也可以整个不设」，slice_of_life 那条又写「没有非做不可的任务」，而全文没有一句定义这两个字段——提示词与契约自相矛盾。实测 MiMo（`mimo-v2.6-pro` 开思考）照字面执行，4 个候选里 3 个 `newTask:""` 被 `STORY_CANDIDATES_SCHEMA_EMPTY_STRING` 拦下；千问一直能过，是因为它自己写成「参与……」「无明确任务，参与……」绕开了矛盾。现已把这两项移出可选清单，并在字段说明里给出定义：`newTask` 写主角做的或参与的那件事（生活型写她参与了什么，不需要是非完成不可的任务），`environmentPressure` 写推动或限制这件事的环境条件（没有外部压力时写当时的时间、天气或空间状态）；命题定向修订提示词同一口径。**契约、schema、消费者均未改**；这是提示词约束，没有新增确定性兜底，空字符串仍由既有 schema 拦截。

**角色与道具边界（2026-09-09）**：`characterSetup.careRecipient/helper` 与 Full Story `characterBible` **只登记角色**——人物、动物，或候选正文已明确设定的拟人角色；不要求它会说话或主动发起行动。**普通植物、物件被照料、保护或承载情感不构成角色身份**：候选照常写它的动作与用途，Full Story 把它放进 `keyProps`、`visibleAction` 与必要摄影说明，**不进角色表、不进 `characters`**。

起因是《迷路的蒲公英》：候选没写 `careRecipient`，Full Story 却把蒲公英同时当道具和被照料角色，连续触发角色出镜名单冲突。因此候选未登记 `careRecipient` 时，本次 `fullStoryPrompt` **不再展示那五字段模板**，并在开头写明角色表只输出 `protagonist/helpers`（`src/prompts.js` 的 `hasCareRecipient` 分支）；正文里其它跨场角色仍须登记进 `helpers`。

两个方向都禁止：不得为了填满角色字段**新增拟人行为**，也不得因为没有 `careRecipient` 就**删掉照料植物或物件的剧情**。旧候选的功能标签不能把普通物件升级成角色。**分类只靠提示词约束**——不新增物种词表、不自动删字段、不失败重写；既有 Scene Contract、Schema、签发语义与旧 Artifact 逐字不变。

**两条叙事路径（2026-09-02）**：候选新增必填枚举 `narrativeMode`，取值 `dramatic` | `slice_of_life`。契约此前把戏剧结构写成无条件硬要求（施动性至少 3 拍是发起者、末拍必须有可引用的承诺、必须设计被拖住的问句、质感 Beat 仍须改变状态），而**参考片基本不靠戏剧结构留人**：逐支拆解 debug 里留存的四支重构记录，《打枣》的转折是「戴锅防砸」这种解决眼前小麻烦，《帮奶奶捐旧衣服》的转折是别人给的小红花，《晨练》是别人来救，《好朋友为你遮风挡雨》的主角**从第 3 场起一直睡到片尾**——几乎没有一个转折来自主角的主动决定。第一条约束就把后者判成不合格。我们建了一台制造戏剧结构的机器，而用户参考的片子不靠戏剧结构；观众感到的「刻意」正是这套约束在起作用。一个反证支持该判断：用户两次独立选片都选了结尾「生活多了一点东西」的候选（村民挂起秋千、奶奶把画贴冰箱上），而不是任务完成型的。

那四条硬约束因此加上「**仅 dramatic 适用**」限定，并为 `slice_of_life` 写对应三条：①主角不必是发起者，可以在反应、参与甚至旁观，但每一拍仍要有可见身体动作；②高潮拍写一个**具体的小办法或小意外**，量级参照戴锅防砸，不需要艰难抉择；③最后一拍写**一起完成之后的日常时刻**，不需要承诺、不需要总结。`keyChoiceBeat`/`climaxBeat` 语义随路径调整（生活型指向「决定参与或想到那个小办法」与「小办法起作用」），但派生机制逐字不变。两条路径**同样遵守**拍号绑定与派生、结构分化、可见事实字段规则、对白质量、生活质感与萌点约束、固定角色边界——放开的只有「必须有戏」这一层。

分布要求有确定性校验（数枚举值是纯算术，不含语义判断）：`validateVariantNarrativeModeMix()` 与 `validateVariantStructuralDivergence` 并列在 `ensureThemeVariantsMatchProfile` 里，`count >= 4` 时至少 2 个 `slice_of_life`，`count < 4` 时至少 1 个，诊断码 `STORY_CANDIDATE_NARRATIVE_MODE_MIX`。**校验只能数自报标签的个数，无法核实一个候选真的是生活片段**——那需要语义判断，是本方案已知的最大弱点，只能靠真实回放与人工评分观察，**不得靠加词表补救**。`narrativeMode` **不进入 Full Story 提示词**：它是候选期的创作路径声明，展开阶段只承接选中候选实际写出的内容。候选卡在「相似风险」旁展示**剧情型 / 生活型**徽章供用户按口味挑选。

**关键拍号与服务端派生投影（2026-08-28，取代逐字投影校验）**：`keyChoice` / `climax` / `emotionalPayoff` **由服务端从 `storyOutline` 确定性派生**，模型只输出两个整数拍号 `keyChoiceBeat` / `climaxBeat`；`emotionalPayoff` 恒取最后一拍，不需要拍号。模型回显这三个字符串时**一律无条件覆盖**——能从上游唯一推导的值，回显不构成新事实。

此前要求模型自己在一份两万字符的 JSON 的两个远距离位置逐字重复同一个长句，实测不可靠：debug 侧车记录的真实调用中合规率两极分布（多次 0/12），加强措辞后仍出现 2/12 与 9/12 两次硬失败。失败模式是模型在**改写**而非复制——砍掉前置准备再把主语补回句首，让顶层成为能独立成句的摘要；而「顶层不得含准备」恰恰是 Prompt 自己的要求，两条规则互相冲突，调措辞救不了。派生把这类失败整类消除，同时让前置准备、时间标记可以自然留在拍内。

校验只裁决可唯一推导的部分：拍号必须是整数且在 `storyOutline` 范围内，且「关键选择拍 < 高潮拍」（**「高潮拍必须早于最后一拍」已移除**——它规定的是故事形状不是一致性，两者相同只让两个字段取到同一句话，是冗余不是矛盾）。「两拍之间隔一拍写后果」仍只留在 Prompt。签发时派生，入站复核只核对字符串与拍号一致（**不重新派生**——那会改变 content digest，破坏 `variant:<id>` 的 lineage 绑定）。诊断码：`STORY_CANDIDATE_BEAT_INDEX_INVALID` / `..._OUT_OF_RANGE` / `STORY_CANDIDATE_PROJECTION_OUT_OF_ORDER` / `STORY_CANDIDATE_PROJECTION_NOT_DERIVED`。

这条约束 Prompt 一直就写着，但此前**没有校验器**。放开固定拍号（原 Beat 3/5/6）后实测合规率从 60/60 掉到 31/48，某些上游甚至 0/12——顶层写压缩摘要、`storyOutline` 写另一件事，同一个候选出现两版剧情，下游 Full Story 无从判断哪个是事实。它是阻止候选内部多版本事实的唯一机制，因此补成确定性硬失败。

系统的核心目标是：剧情一致性、角色一致性、镜头连续性、AI 输出可验证性、生产流程可恢复性。任何修改都以这五项为验收方向，而不是代码量或实现速度。

---

## 运行与命令

| 用途 | 命令 |
| --- | --- |
| 启动服务 | `npm start` |
| 开发模式（watch） | `npm run dev` |
| 全量测试 | `npm test` |
| CLI 生成 | `npm run run:video` |

- **必须使用 Node 24**（`.nvmrc` = `24`，`engines: ">=24 <25"`）。禁止直接用 25+ 运行。
- **`npm start` / `npm run dev` 带 `--use-env-proxy`，不要删。** Node 的内置 `fetch` **默认不读 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量**，而在需要代理才能出网的环境里，服务进程会直连各家 API 并超时——表现是所有阶段一起报「服务器内部错误」或 `TypeError: fetch failed`，而同一台机器上 `curl` 却完全正常（curl 自己读代理）。2026-09-04 实测：直连 `dashscope.aliyuncs.com` 超时 12 秒，加上该 flag 后立刻拿到正常响应。没有代理的环境上这个 flag 无害。
  排查口诀：**`curl` 通而服务不通，先查代理**，别去翻供应商余额或改代码。非 macOS 走环境代理时，`/api/health` 的 `networkProxy` 按启动时的环境变量如实报 `proxy` / `direct`（2026-10-05 之前恒报 `direct`，与实际相反）。
- 服务运行期间修改了服务端相关文件，需要自动重启服务器。
- `npm test` 通过是**必要条件，不是充分条件**：它不能证明新引入的业务契约正确。

---

## 改动前必须先读的文件

| 改动类型 | 先读 |
| --- | --- |
| 任何字段语义 / 契约 | `AGENTS.md` 对应章节 |
| Animation Plan 4.0 自主分镜 / 单镜提示词 | `docs/animation-storyboard-implementation-2026-09-21.md` |
| 工作流阶段契约 | `docs/workflow-spec.md` |
| Lineage / Run / Stage / Artifact 状态 | `docs/production-lineage-state.md` |
| Benchmark 后续改造 | `docs/GitHub-Benchmark-后续改造待办.md`（见下方"待办勾选"） |
| Debug 落盘语义 | `debug/README.md` |
| 任何想恢复旧 2.0/3.0 分镜、首尾帧、可灵、编译器的念头 | 本文件「六、已删除的功能（2026-10-11）」 |
| **评审 / 修订 / 单场动作过载相关的任何改动** | `docs/待解决项.md`——里面登记了已确认存在但尚未决定怎么改的问题，**尤其是每条下面「已经排除的做法」**。那些是实测走死过的路，重走一遍会重复付出真实调用的代价 |

---

## 一、Claude Code 补充规则

1. **复杂修改必须先进入 Plan 模式**，产出计划并获得确认后再动生产代码。
2. **未经明确批准不得执行架构重构。** 顺手重构、顺手优化、"统一架构"一律禁止。
3. **修改数据契约时，必须同步检查五个面：生产者、消费者、校验器、Prompt、测试。** 少查任何一个都视为未完成。

判断"是否算复杂修改"的门槛：只要触及字段语义，或改变 Prompt / Schema / Validation / Compiler / Retry / Recovery / Fallback / Source of Truth 的业务行为，就按复杂修改处理。

---

## 二、当前架构事实（不可假设、不可绕过）

### 2.1 Animation Plan 4.0 自主分镜

**只支持 4.0**（`STORYBOARD_PLAN_VERSION = "4.0"`，`src/storyboard-*.js`）。旧 2.0/3.0 的处理见「六、已删除的功能（2026-10-11）」。完整契约与回放证据见 `docs/animation-storyboard-implementation-2026-09-21.md`。

- 请求必须带 `animationPlanVersion: "4.0"`；缺省或其他值在调用模型前 `InputError`（400，`code: ANIMATION_PLAN_VERSION_UNSUPPORTED`；剧情 Run 先被剧情入口拦下，400 `STORY_ENTRY_PLAN_VERSION_UNSUPPORTED`）。`animationPlanMode` 不再读取。输出 `promptSchemaVersion: "4.0"`、`productionStrategy.format: "storyboard_video"`。
- 输入是完整 Full Story、角色事实、画幅、时长窗口、赛道风格与画风/配乐/表情参数。完整上游照常冻结与验签，但**不进分镜创作提示词**。旧剧情缺配角事实时只为本次 Plan 整理一次（`storyboardCharacterFacts`），不改写、不重签 Full Story。
- 模型自定片段与时间，可合并相邻场次；每段整数 4–15 秒（数字只有一份，在 `src/shot-duration-limits.js`，提示词与校验共用），总长落在共享时长窗口内。步骤：设计分镜 → 审阅分镜 → 按问题修订（审阅报出问题时）→ 终审复查（修订实际改动时）。每步走 coordinator，最多 2 次 provider 调用（带诊断重试一次，不发回失败输出），**禁止第三次**；两次都被拦时两次诊断都在（`storyboardPipelineFailure`），`metadata.storyboard` 如实上报调用次数与被拦诊断。审阅的语义意见不阻断；字段、时间、引用、角色与签名仍严格。审阅与终审复查的校验（`validateStoryboardReview`）一次报出全部问题，写明哪个字段错成什么样，指针精确到出错字段，重试用审阅自己的话术（`storyboardReviewRetryPrompt`）；判据不变（2026-10-21）。审阅提示词的输出协议末尾写明「所有文字用中文写，quote 照原文逐字复制。」：带上 Schema 后 Opus 有 1/5 份审阅整份写成英文，提示词此前没写过用什么语言；加上后 Opus 0/5、MiMo 0/3。选 Claude 时这两道审阅另带一份按 Claude 结构化输出子集写的 Schema（`claudeResponseSchema`，`src/contracts/storyboard-review-claude-schema.js`），MiMo 等另外三家不读它、请求体逐字不变；起因与回放见 `docs/storyboard-review-structure-2026-10-21.md`。
- 服务端签发 `shotId`（`A01`…连续编号）、`productionStrategy` 的全部字段（模型写不到）与 `characterReferencePrompts`；签发前由 `ensureStoryboardPlan` 全量校验。
- **Plan 不含 `videoPrompt`。** 点某一镜的生成按钮才创建 `shotVideoPrompt` Durable Task，签发独立 Artifact `shotVideoPrompt:<variantId>:<shotId>`，依赖 current Plan、绑定 Plan digest 与视频/写稿模型配置；Task Store 不保存提示词正文。单镜提示词的确定性校验只在 `shotVideoPromptViolations` 一份：结构只能是非空 `videoPrompt`、每句对白逐字出现（`SHOT_PROMPT_DIALOGUE_MISSING`）、关闭配乐时逐字收尾（§2.4）、签发了画风时逐字写出（`SHOT_PROMPT_ART_STYLE_MISSING`）、出镜角色登记名原样写出（`SHOT_PROMPT_CHARACTER_NAME_MISSING`）、不写素材编号（`SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN`）；后两条与写法见本节末尾「单镜视频提示词写法」。
- 旧媒体接口需要的字符串（`characterAction` / `cameraMotion` / `dialogueOrSubtitle` 等）由 `storyboardShotForVideo()` 只读投影，不回写成第二份分镜。
- 粘贴完整故事的 Run 锁定台词：分镜设计与修订都不得改动原文台词。用户在导演助手里的一句话修改除外：它可以改剧情与分镜里的台词，`storySource` 原文不动，改过的台词会出现在台词核对的「在原文里找不到」里（见上文「一句话修改」）。

**单镜视频提示词写法（2026-10-12）**：4.0 单镜提示词按 ai-video-prompt skill 的写法组织（`shotPrompt`，`src/storyboard-prompts.js`）：开场（时段与光线、地点、画风与色调）→ 逐个 beat（分镜换了机位或地点、景别或角度直接跳变写「在第N秒的地方，切镜头，」，同一机位继续或从上一拍构图直接开始的连续运镜写「第N秒起，镜头不切换，」；每个 beat 写镜头、分镜写了的站位与朝向（没写的不补位置、不补行进方向）、点名到人的动作、中文双引号台词、声音与声源位置）→ 结束状态 → 固定无配乐收尾句。**角色与参考图靠登记名对上**：生成视频时页面按 beats 的角色名挑参考图（`shotRelatedCharacterReferences`），服务端核对每张都是已签发 Plan 里的那张、按 Plan 写名字，并在提示词前面拼素材清单，写稿不知道编号，所以不写 @图片N（服务端不核对这个角色在不在本镜 beats 里，绕过页面直接调接口可以附上本镜没出场的角色，要不要加这道检查待定）；镜头、效果与时长归分镜管，写稿不补新东西。`shotVideoPromptViolations` 在原有四条之后加了两条确定性判据：`SHOT_PROMPT_CHARACTER_NAME_MISSING`（全部 beat `characters` 的并集都要原样写出，口径 `storyboardShotCharacterNames`，挑参考图直接调用同一个函数，画外说话者不要求；画外说话者上传过参考声音时照样附上，提示词里不一定写出他的名字，这段声音没有判据兜底，要不要把说话人也纳入待定）与 `SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN`（`@图片`、`参考图N`、`图片N`、`<Subject N>` 一律拒；台词原话、画风、角色名本身含这种写法时先遮掉再扫，否则写进去被判素材编号、不写被判漏写，永远过不了）。**不加**禁代词、方位/朝向词、切镜头次数、每拍写秒数、长度上限这类检查——要么需要语义判断，要么只是代理指标（待解决项第 23 条）。生成时一次报出全部问题，单镜写稿用自己的 `shotPromptRetryPrompt`（共用那份叫模型重新拆 beat，与写稿不许改分镜冲突），预算仍 2 次。一句话修改共用判据，旧规则写的提示词过不了改前检查时提示先重新生成。没有升 `SHOT_VIDEO_PROMPT_VERSION`，旧提示词在分镜与模型不变时照常复用。**站位只照分镜写、不补**：第一版要求每个角色都写位置，回放里模型在分镜没给位置处自编（追逐方向相反、同一镜两次行进方向相反），改后与分镜矛盾的为 0（16 份仍有 1 份补了左右方向），不要改回「每个角色都写位置」。写稿输出 token 约为旧写法的 2.6 倍、耗时约 2.5 倍。站位、朝向、切点写得对不对没有兜底；2026-10-12 在 Ark Seedance 2.0 上成片验证：切点照做，但新旧写法成片差不多，人物出场方向与路线都乱（MiniMax H3 未验证）。详见 AGENTS.md「单镜视频提示词写法」。

**分镜写清进出画面方向（2026-10-13）**：成片里出场方向乱的根因在分镜不写方向。设计提示词第 6 条要求角色进出画面或移动时写清从哪侧来、往哪侧去、停在哪里，追赶写清谁前谁后，反复走位按秒数压缩成一段看得清的路线；第 8 条要求相邻片段方向接得上（朝右跑出 → 下一片段从左进来继续朝右，反之亦然；追赶一方跟在后面、不出现在前方；片段结束仍在移动的人写明方向，下一片段 transitionIn 写明从哪侧进来；换对面机位导致反向在 camera 写明）。单镜提示词第三版站位写 beat 开始时的样子，这一 beat 里才移动到位的角色先写从哪来、停在哪里留到动作里写。回放：写明方向的移动 beat 旧 9/18、新 20/20，第 8 条改过一次措辞后相邻片段无说明反向为 0；单镜第三版判据 16/16、明确切点 14/14。不加判据、不加 Schema 字段、不改审阅修订。按新分镜出的成片（同日 4 条）：两段方向接上 4/4、绕杆追逐成形 2/2、角色增减 0；A05 绕杆演成直线跑过、切点早约 1 秒。详见 AGENTS.md「分镜写清进出画面方向」。

**分镜写法（2026-10-19）**：用户拆了《天使降临到我身边》第 1 集的分镜与人声写法后，要求替换原来的创作规则。`directorGuidance` 整段换成「分镜写法」：一镜一 beat、每个 beat 至少 1 秒且整数秒、不写 1 秒以下的快切；开场由远到近的空镜、换天换地点先给外观或钟、来人前先拍空门口（空镜 beat 的 characters 为空）；先局部后脸；大动作拆起中落三镜、切点在动作中间、放同一片段；「期待的脸 → 揭底特写 → 反应的脸」；出画留空约 1 秒、先空后入；角色不说词的人声（喘气、闷哼、闭嘴低闷声、鼻音、哈欠、哼歌、倒吸气、叹气、哭腔）写进 soundDesign 并点名，**不是台词、不写进 dialogue，锁台词时也能加**；声音先于画面只在同一片段内部。原导演方法里关于剧情气质、接触支点、对白前提与 visualDesign 的约束压缩保留。`baseStoryboardPrompt` 只改第 3、6 条各一句和 soundDesign 的说明，方向句、锁台词锚点句与其余硬规则逐字不动；单镜写稿加三句（人声点名写出、空镜不补人、无配乐时人声照常保留），审阅不把空镜、留空、先局部后脸与人声当错误。不加字段、不加判据、不改校验器与固定无配乐句。回放 8/8 过判据、锁台词改动 0 条、新写法空镜与点名人声明显增多；成片 3 段人声 3/3 出声，切点仍早（待解决项第 23 条）。同日第二轮（用户嫌 MiMo 分镜不如手写版灵动）：一般 2–3 秒一镜、每段最多 4 镜（写明一个片段是一次视频生成）、一镜一件关键事、镜头大多固定、关键接触特写与机位高度、视角镜头、主角用过的拟声叫声每段至少一声，加一段「角色甲乙」写法示范；定稿回放 4/4 过判据，平均 2.3–2.7 秒一镜，鲸鱼风筝特写约 31%、视角镜头 2 个；MiniMax H3 成片 3 段，7 个切点都在写的秒数 0.25 秒以内、人声都出来了，偏差在道具形态与走位方向；同一份分镜用 Seedance 2.0 480p 再出一遍，人声同样都在，8 个切点里 4 个早 0.6–1.4 秒。详见 AGENTS.md「分镜写法」与 `docs/storyboard-style-2026-10-19.md`。

**分镜写法换成全集版（2026-10-20）**：用户把《天使降临》全 12 集拆完，按全集规则手写了《请对我凶一点》《咕嘎和蜗牛》两份分镜，要求接进 4.0 分镜。

- **`directorGuidance` 整段换成全集写法**：
  - 节奏：平均约 3–4 秒一镜（有台词 4–5 秒、反应 2–3 秒、空镜 2 秒），动作快，对话和真心话慢；时长紧时先删次要镜头，不把镜头剪短。
  - 开场按场景选：外观空镜、只拍脚、道具、声音先到，或直接给人。晚上的外观压着声音；换天空镜用同一组、同顺序。
  - 场内跳时间：用无声物件空镜，或同一机位溶镜。
  - 人离开：出画留空 0.3–1 秒；画里还有人就停在留下的人身上。
  - 撞倒：被撞的人先僵住，倒下放在下一个全景里。
  - 揭底镜本身无人声，那一声放在前一镜末尾。
  - 同一件事第二次发生：用同一构图，更短，不给反应。
  - 对话：冷场；对话用固定主镜头，单人近景多数给说话的人。
  - 心动和真心话：真心话慢—快—慢，关键一拍给手，说完回到日常；心动不出声。
  - 人声写明放在镜头开头、末尾、跨切点还是画外；揭底、心动、跳时间空镜、落水、挨打、跑完累倒的 beat 写「无人声」。
  - 冷场和示范写成「接剧情里的下一句」，不让锁台词的 Run 新增台词。
- **审阅**：「不当错误」的清单补上：无人声的揭底镜、冷场里的静默、同构图重复、跳时间的物件空镜、角色图案背景。
- **单镜写稿**补三句：同构图照那一镜写；画面效果照写；写了「无人声」的 beat 不补人声。
- **没动**：`baseStoryboardPrompt`、方向句、锁台词锚点、校验器、Schema、无配乐句、Claude 客户端、默认模型。
- **回放**（《咕嘎和蜗牛》，锁台词，只跑设计一步，各 2 次）：
  - 判据：全集写法 Opus 4/4、MiMo 3/4 通过（MiMo 1 次时间轴加错）；锁台词改动 0。
  - 第 1 集写法的 MiMo：「无人声」和同构图都是 0。全集写法下两家都用上了手写版的这些写法：同构图试步、两次点头再睡、无声溶镜跳时间、醒来急吸气、无声揭底。
  - 第二轮加「不要把每个镜头剪短」之后：Opus 平均每镜 2.7–2.9 秒（手写 3.4）；有台词镜头 3.3–3.5 秒，和手写的 3.5 一致。
- **生产路径选 Opus 5.5**：设计一次通过；**审阅 0/2**（一次把 `guidance` 写成数组，一次引用漏了一个字）。没有放宽逐字核对，也没有改审阅提示词，待用户定。

详见 AGENTS.md「分镜写法换成全集版」与 `docs/storyboard-style-full-series-2026-10-20.md`。

**近景表情写法（2026-10-26）**：《借伞》剧本写「眼睛眯成一条缝，嘴抿得紧紧的，一声不吭」，完整剧情、分镜、单镜提示词一路照抄，成片近景画成生气、像在忍着哭的脸；手改成「一滴雨砸在脸上，眨眼、缩脖子、抿嘴、鼓腮」又是忍着哭；按参考视频《打枣》那种平视、头和肩膀、眼睛睁圆、一脸认真、嘴角带一点笑，加一句「不眯眼、不鼓腮帮子、不皱眉、不哭」才对（用户确认）。现在：
- `directorGuidance` 加「近景表情」一节：拍脸平视、拍头和肩膀、留出环境；表情写轻、眼睛睁着；认真、坚持、守着、不服气、硬撑写成睁圆眼、认真、嘴角带一点笑，不叠「眯成一条缝」「抿得紧紧的」「咬着牙」「鼓着腮帮子」「皱着眉」「东西砸在脸上、缩脖子」，Full Story 原文这样写的也改写；真哭、疼、怕、生气照写、只写一处；笑可以笑眯了眼。
- 单镜写稿第 3 条：近景写清眼睛、眉毛、嘴角；认真、坚持类近景末尾加「[登记名]不眯眼、不鼓腮帮子、不皱眉、不哭。」（写稿「只翻译不补」的明确例外）。
- 审阅不把写轻了的近景表情当成与原文矛盾。
- 不加字段、不加判据，剧本与完整剧情的提示词不动；没有确定性兜底。
- 回放（同一份完整剧情，Sonnet ×2 + MiMo ×1 全部签发）：那一镜 3/3 写成睁圆眼、认真、嘴角带一点笑，全片用力词 0（改前 2）；写稿 2/2 在那一 beat 加了排除句，吃花生「笑眯了眼」的片段没加。本地 H3 出了一次这一镜：近景眼睛都睁着、认真、嘴角微微翘起，没有眯眼鼓腮流泪。

详见 AGENTS.md「近景表情写法」与 `docs/storyboard-closeup-expression-2026-10-26.md`。

### 2.2 镜头与场次标识不得混淆

| 字段 | 典型值 | 含义 |
| --- | --- | --- |
| `shotId` | `A01` | 当前 Plan revision 内的**业务镜头顺序**，服务端连续编号。脱离 project/run/plan revision/digest 不能单独标识媒体。 |
| `shotPlan[].sourceSceneIds` | `["S2","S3"]` | 本片段承接的 Full Story **剧情场次**，可以是相邻的多场。不是场地。 |
| `shotPlan[].beats[].sourceSceneIds` | `["S3"]` | 这一拍演的场次，必须包含在所属片段的 `sourceSceneIds` 里（`STORYBOARD_BEAT_SOURCE_OUT_OF_SHOT`）。 |
| `visualDesign.locations[]` | `{name, sourceSceneIds, …}` | 地点设计。4.0 没有 3.0 的 `sceneId`（`LOC01`）场景视觉参考组；2026-10-25 起可以给地点配场景参考图（可选的 `locationReferences`，按场次编号对上镜头，见 §2.6）。 |

每个剧情场次要么被某个片段承接，要么在 `adaptations` 里说明省略（`STORYBOARD_SCENE_NOT_CARRIED`）。

### 2.3 Full Story 时间轴检查

镜头骨架只作为 **Full Story 签发前的时间轴检查**保留：`validateFullStoryForSigning` 对新版 Full Story（1.1/1.2）调用 `deriveDirectShotSkeleton()`（`src/direct-shot-timeline.js`），只检查、不生成镜头，结果也不进 4.0 分镜。

- **全部明确失败，禁止退回默认值、猜测或钳制**：`timeRange` 不可解析、跨度非正、起点早于上一场终点、单场跨度低于供应商 4 秒下限 → `OutputContractError` 带 `DIRECT_SHOT_SCENE_TIME_RANGE_INVALID` / `..._OUT_OF_ORDER` / `..._DURATION_BELOW_PROVIDER_MINIMUM`。场次之间允许留白，只禁重叠与回退。
- `parseSceneTimeRangeSeconds` / `parseSceneTimeRangeBounds`（`src/validation.js`）共用**唯一一份**正则，秒位接受 `0–99`：`00:60` 在 mm:ss 下只可能是 60 秒，与 `01:00` 完全等价，按 `m*60+s` 折算是确定性算术而非推断。
- 时长：**没有项目级 4–6 秒限制**。4–15 秒是 Seedance 2.0 与 MiniMax H3（含本地 H3）的能力交集。已有值不合法必须拒绝，不得钳制、补长或缩短。
- 单场动作塞得太满的问题见 `docs/待解决项.md` 第 1 条。

### 2.4 `productionStrategy.backgroundMusicMode`

背景音乐开关，取值只有 `"none"` / `"allowed"`，**默认 `none`**。由服务端根据请求 `backgroundMusicEnabled` 签发进 4.0 Plan 的 `productionStrategy`，**模型写不到**。

- `none` 时每条单镜提示词必须以 `全片无背景音乐，只保留现场环境声与动作声。` **逐字收尾**（`NO_BACKGROUND_MUSIC_SENTENCE`，诊断码 `SHOT_PROMPT_BACKGROUND_MUSIC_SENTENCE`）。三家视频供应商（含本地 H3）共用这条约束；`allowed` 时不施加该校验。
- 关闭的**只是背景音乐**，不是现场声：beats 的 `soundDesign` 照常写环境声、物理动作声与对白。不做关键词禁用——那需要语义判断，会误伤「他哼起了歌」这类剧情内声音。
- 运行时参考素材清单拼在提示词**之前**，所以禁配乐句仍是整条提示词的最后一句（§2.6）。
- 已有 Plan 时拨动开关**必须重新生成整个 Animation Plan**：签发新 Plan revision 与 media namespace，递归 stale 该变体已生成的全部媒体。页面必须先明确征求同意，拒绝时开关回弹到 Plan 当前值，不改 Plan、不 stale 媒体。
- **开关只在分场页「生成分镜」旁（2026-10-25），拨的只能是正在看的这一篇**；候选卡上只显示「配乐 开/关」。起因：开关原来在每张候选卡右上角，挑别的篇时误碰一下、确认框一点，就把那篇已有的分镜整份重新生成了。确认框写明篇号、标题和会作废几镜的单镜提示词与视频；重新生成没成（失败、任务被强制释放）时开关回到 Plan 当前值。分场页的分镜进度只显示这一篇的任务，别的篇在跑时按钮仍禁用（页面一次只跑一份分镜）并写明在等哪一篇；别的篇跑完时页面不跳到那一篇，也不在当前这一篇下面报错。
- Demo mock 与真实契约保持一致：演示模式的单镜提示词按同一 `backgroundMusicMode` 逐字收尾，不得出现 mock 通过而 live 失败的偏差。

### 2.5 画幅、画风与表情规则

**画幅**：`targetAspectRatio` 只允许 `9:16` 或 `16:9`，生成时锁入 `productionStrategy.targetAspectRatio`。不得给镜头增加逐镜 `aspectRatio`。

- **画幅只在生成前选择。** 浏览器把画幅控件放在「设定创作宇宙」面板（`#animationAspectRatio`），它只是**新 Plan 的默认值**（全局默认 `16:9`）：写进 `state.animationAspectRatioDefault`，取值优先级为「该变体草稿 → 该变体已签发 Plan → 全局默认」。拨动它**不触碰任何已签发 Plan**——不签发 revision、不 stale 媒体。已生成的 Plan 卡片里画幅是**纯展示**，要换画幅只能重新生成 Plan。
- `withAnimationPlanAspectRatio()`（`public/animation-plan-settings.js`）与其单元测试**有意保留**，随时可重新接回 UI。一旦接回，「已有 Plan 就地切换画幅」必须满足：不调用模型、不重写 shot，但签发新 Plan revision/media namespace 并 stale 旧画幅媒体。

**角色画风（2026-10-09，接替角色表情规则那一栏）**：「设定创作宇宙」面板的 `#characterArtStyle`，全片统一的画面风格，默认「二维日系动画」，清空就是不指定。生成 4.0 分镜时作为请求字段 `artStyle` 发出，两条分镜输入链都透传、两个分镜路由都校验（类型与 200 字上限），服务端写进 `productionStrategy.artStyle`，模型写不到。三个使用方只在画风非空时出现：分镜设计/审阅/修订（制作参数 + 一句「按这个画风写，不写成真人照片」）、单镜视频提示词（必须逐字写出画风，`SHOT_PROMPT_ART_STYLE_MISSING` 确定性校验，写漏走既有的一次带诊断重试）、角色参考图提示词（「画风：……」一行）；为空时三处提示词逐字不变。已签发分镜保持签发时的画风，改这一栏只影响下一次生成；旧分镜没有 `artStyle` 键照常可用。不得并入 `creatorProfile`，浏览器用独立 key `directorCharacterArtStyle`。判定只有一份，在 `public/character-art-style.js`。起因与做法见 `docs/待解决项.md` 第 17 条。

**角色表情规则（2026-08-31；2026-10-09 起退出页面）**：页面上这一栏已由角色画风接替，页面不再发 `characterExpressionRules`，浏览器启动时删掉旧存档。**服务端继续接受这个请求字段**：两个分镜路由只拦类型错误与超长（1000 字符，判定与上限在 `public/character-expression-rules.js`，浏览器与服务端共用一份），不裁决内容。4.0 把它原样写进 `productionStrategy.characterExpressionRules`（页面不发时是空串），并随冻结输入 JSON 进分镜设计/审阅/修订与单镜提示词；**没有专门的注入句**。原来 3.0 的两个专门注入面已随 3.0 删除。

**禁止把它并进 `creatorProfile`。** `creatorProfile` 恰好三个字段且整体进 `character-boundary.js` 的 `sourceDigest`，`handleProfileInput` 在它变动时作废全局角色边界并要求重跑整条工作流。表情是**表演表现**，不该承受那个代价；发色那类**身份事实**则相反，就该写进 `fixedCharacter` 并承受重跑。

它**只管表情与表演，不得改变角色身份、外观或物种**，`fixedCharacterBoundary` 始终优先。这条**有确定性兜底**：模型若把它写成外观事实并命中禁止特征，4.0 分镜签发时 `ensureCharacterReferenceMatchesBoundary` 仍硬失败；镜头视频这一步 2026-10-25 起只提醒、照常出片（见 §2.8「执行力度分两档」）。但「模型有没有照着写表情」没有兜底——那需要语义判断。

### 2.6 镜头视频（全能参考）

- 只有一种模式 `all_reference`：图片/视频/音频仅作多模态参考，须至少含合法图片或视频（不能只有音频），不得混用 `first_frame` / `last_frame`。视频弹窗默认就是它。
- 模式**只**由请求 `generationMode` 决定，只接受 `all_reference`；其他值（包括已删除的 `first_last_frame`）**明确失败**，不静默改写，也**不得**根据 provider、模型名或素材存在性推断。
- 供应商有三家：云端 Seedance 2.0（标准、fast、mini）、云端 MiniMax H3，以及本地 H3（`LocalH3`，2026-10-25，见本节末尾「本地 H3」）；三者消费同一条单镜提示词；默认 Seedance。本地 H3 只在 `.env` 显式写 `SHOT_VIDEO_PROVIDER=LocalH3` 时才是默认，配了地址不会自动变成默认。4.0 分镜没有负面词，视频请求不带负面提示词。文档里单写「H3」「MiniMax H3」指云端；本地那一家一律写「本地 H3」。
- **H3 Context-IR 有公开接口（2026-10-25 更正）。** 原来这条写的是「没有公开 API、不要重新接」，依据是 08-30 的提交 `3503e57`：当时官方仓库只说 Context-IR 未开源，worker 里 `POST /v2/h3_context_ir` 又一直出错。2026-10-25 核对：官方 README 的「Full 2K Workflow」就是「开放平台调 Context-IR + 本地 H3-Base」，示例脚本调的正是 `POST {MiniMax 区域}/v2/h3_context_ir`、轮询 `/v2/query/video_generation/{task_id}`、结果在 `task.content.prompt`；不带 Key 请求时国内、海外两个区域都回 401（不存在的路径回 404）；用用户的 Key 真调 A04 一次成功（109 秒，42,902 tokens，约 0.5 元）。**云端 H3 这一家仍不单独调它**（云端 `/v2/video_generation` 自己做预处理，单镜提示词照旧直接发）；只有本地 H3 在出片前调它。原来那套「H3 提示词方言」仍是已删除的功能，不要恢复。
- **镜头视频的生成分辨率（2026-10-10，取代原来只讲 MiniMax 的那条）**：镜头视频弹窗可以按次选分辨率，请求字段 `resolution`。**它不是 Plan 字段、不进提示词、不进 `modelOverrides`**，改它不碰 4.0 单镜提示词的缓存键。每个模型能选哪些只有一份定义，在 `public/shot-video-resolutions.js`，页面、服务端、worker 共用：Seedance 2.0 标准版 480p / 720p / 1080p，fast、mini 480p / 720p，MiniMax H3 768P / 2K，本地 H3 只有 768P（开源的 H3-Base 原生短边 768，2K 要靠官方没开源的 H3-Regenerate-2K）。**按用户决定不放 4k**：没核对到官方文档，而且 4k 文件大，长镜头容易超过「用上一镜抽帧」50MB 的上限。
  - 优先级：这次请求选的 > 供应商配置文件 > `*_VIDEO_RESOLUTION` > 代码默认值（Seedance 720p，MiniMax 2K，本地 H3 768P）。请求值逐字比较（大小写也要对），配置值大小写不敏感。
  - **不合法一律明确失败，不得静默回退**。建任务之前就 400、不建任务：`SHOT_VIDEO_RESOLUTION_INVALID`（不在清单里）、`..._UNSUPPORTED`（模型没有这个参数却传了）、`..._DEFAULT_INVALID`（没选，而配置的默认值不适用于所选模型，比如 fast 配了 1080p；页面要求先明确选一个）。生成器在调供应商前按实际读到的配置文件再核对一次，worker 是最后一道。原来 Seedance 配错会悄悄改成 720p；MiniMax 的 `.env` 曾长期写着非法的 `MINIMAX_VIDEO_RESOLUTION=1080K` 并被悄悄改写成 2K，计费与产出都与配置不符——这正是「失败时返回默认值」的典型代价。
  - 没选时发给 worker 和供应商的请求逐字节不变，golden 测试锁住 Seedance 与 MiniMax 两家的请求体。
  - 记录：每条候选 `resolution`（取自 worker 回执，就是实际请求体里的值）与 `measuredWidth` / `measuredHeight`（ffprobe 实测，0 表示没测到），任务 `modelSnapshot.shotVideo.resolution`。请求值与实测并列显示、不判失败：「2K」这类叫法没有权威的像素换算，与成片时长同一态度。
  - 默认值经 `/api/health` 的 `resolutionDefaults` 交给页面，配错时照实带 `error`、不替换。页面每个视频模型各记一份上次的选择，只存 sessionStorage（`directorShotVideoResolutions`），选回默认值就不记、请求里也不带。
  - MiniMax H3 的 `ratio` 规则不变：未配置时才走缺省 `adaptive`，显式配置了六种画幅加 `adaptive` 以外的值必须明确失败。
- **供应商轮询失败必须把它自己给出的原因带回来**，包括可查码表的结构化错误对象。worker 是独立进程，错误只能以 stderr 文本回到服务端，所以 `describeProviderTaskFailure()` 在人类可读摘要之后再附一段 `{"error":{...}}`——`splitTransportPrefix` 从第一个 `{` 起解析，没有它则 `describeProviderError` 一律返回 `null`，用户只看到原文、拿不到下一步动作。典型场景是内容审核 `1027`（输出涉敏），它是**非确定性**的：同一条提示词重试常能通过。**当前没有、也不得擅自加入对内容审核的自动重试**——那等于在第三方安全闸门上套「问到放行为止」的循环，且代码无法区分误判与真违规；是否重试由用户显式决定。
- **成片实际时长与 Plan 要求时长并列上报，偏差既不静默也不硬失败。** `assertUsableVideoOutput()` 返回实测时长，每条候选记录 `plannedDurationSeconds` 与 `measuredDurationSeconds`（`0` 表示该链路未测得，不表示时长为零）。实测 H3 请求 5 秒稳定产出 5.167 秒（9/9 完全一致）、请求 4 秒得 4.458 秒——这是供应商的确定性行为，**硬失败会让该供应商 100% 不可用，重生成也拿不到不同结果**。是否以及如何对齐成片总长（容差、失败还是告警、以谁为准）仍是未决的契约问题，不得在此擅自选边。
- `continuityReferenceMode: "none" | "previous_shot_frames"` 是独立的运行时开关，**不改变也不推断 `generationMode`**，也不是 Plan 字段。4.0 只有 `transitionIn.type` 为 `continuous` 的片段默认请求上一镜抽帧（`storyboardUsesPreviousFrames()`），首段、硬切与时间省略不默认继承。启用时：上一镜只由当前 Plan `shotPlan[]` 紧邻前项确定；服务端读取上一镜 current `shotVideo` Artifact 的已选候选，只接受当前 media namespace 内的受信 mp4，用 FFmpeg 按 `t = 时长×i/4` 均匀截取 **5 张** JPEG（首帧、末帧和中间三等分点；末帧回退 0.1 秒以保证可解码）作为普通 `reference_image`，与其他图片共同受 9 图上限约束，超限明确失败。上限数字只有一份，在 `public/all-reference-limits.js`，禁止在校验器或浏览器预检里各自再写一遍字面量。张数固定，不随镜头时长变化——单镜可长达 15 秒，每秒一帧会让超过 9 秒的镜头直接撞上限，也会把锁角色长相的角色参考图挤出这 9 个位置。5 张同时落在 MiniMax 的免费额度内。它只增强一致性，**不能覆盖**当前 Full Story/Plan 或 `fixedCharacterBoundary`。
- `POST /api/generate-shot-video` 必须始终绑定当前签发 Animation Plan，不接受无 lineage 的请求；Plan 不是 4.0 时 409（`ANIMATION_PLAN_VERSION_UNSUPPORTED`）。服务端从 Plan 唯一解析 exact shot；只允许 `promptOverride` 覆盖本次媒体提示词，动作/时长/场景/声音/验收条件仍来自 Plan。输出文件名必须含不可碰撞的请求 nonce，返回前须过 ffprobe 视频流/时长校验。
- **运行时参考素材清单**：`all_reference` 模式下服务端在本次视频提示词**之前**确定性拼一段清单，说明每张素材是什么（`buildReferenceManifestText()`，`src/shot-video-continuity.js`）。参考图以 `reference_image` 发送时不带任何文字身份，模型无从分辨哪张是角色、哪张是上一镜抽帧。**前置而非后置**，以保证 `backgroundMusicMode: none` 的禁配乐句仍是整条提示词的最后一句。
  - **抽帧不承接角色外观与服装，冲突时让位给角色参考图。** 原措辞让抽帧「承接角色外观、服装、道具与场景状态」，而角色参考图那句同时写着「锁定该角色的长相与服装」——两句都声称管服装，清单自己把冲突制度化了。实测代价：A01 把校服画成米色无袖（本身就违背角色参考图），抽帧把这个错误当成事实传给 A02，模型拿到互相矛盾的视觉证据，在 8 秒内两次换装。**上一镜是待核实的产出，角色参考图才是签发权威**，冲突时没有理由让前者赢。现在抽帧只承接「场景、道具、光线与位置关系」，并在**本次确实带了角色参考图时**才追加「角色的长相与服装一律以角色参考图为准」——没带就不追加，否则等于指向一个不存在的素材。
  - **抽帧成组时必须点名末帧。** 五张按 `t = 时长×i/4` 均匀采样，只有最后一张是「上一镜结束时的状态」，另外四张是过程。清单原来把它们当成一个整体介绍，模型没有理由认为第五张比第一张更重要——实测 A02 的奔跑段直接复用了参考图3（A01 的**起点**构图），角色在空间上倒退了整整一镜：A01 结束时她已贴到房子边，A02 却把她送回大树下重跑一遍。现在清单确定性点名「其中参考图N 是上一镜的最后一帧，本镜必须从它的状态与位置继续，其余几张只说明这一镜经过了什么，不代表本镜的起始位置」；末帧编号由 `buildReferenceManifestText` 从分组区间末位直接得出，不需要推断。同时抽帧那句**不再声称承接「位置关系」**——位置只由末帧那一张给出，说成整批承接正是让模型可以挑任意一张的原因。
  - 这只消除**清单自相矛盾**这一个成因。抽帧同时携带外观与构图，而我们只想要场景侧信息，通道上无法分离；「不要复制它的构图与动作」是一行文本，对面是 5 张同构图的图像，实测结尾仍会复制上一镜构图（芙芙猫回到怀里、奶奶退回背景挂被子）。要不要减少抽帧数量是**未决的取舍**，不得在此擅自选边。
  - 清单**只能**使用受控来源枚举、Plan 权威的 `sourceCharacterName`（由 `resolveAuthoritativeShotVideoReferenceAssets` 按已签发 `characterReferencePrompts[].referenceImageDataUrl` 唯一匹配后覆写）、Plan 权威的 `sourceLocationName`（按 `locationReferences[].referenceImageDataUrl` 同样覆写）、lineage 解析出的 `sourceShotId` 与帧数。**禁止写入 `upload` 素材的 `name`/`logicalName`**——那是原始用户文件名，是这条链路唯一的注入面，上传素材一律只写「用户上传的参考素材」。安全性来自构造，不是事后校验。
  - 它不是 Plan 字段、不改 Schema、不签发 revision、不 stale 媒体、不调模型；`effectiveVideoPrompt` 与回执字段 `referenceManifest` 记录本次实际发送内容。
  - 不要在这里补 `ensureCharacterPromptMatchesBoundary`：视频提示词天然多角色，走 `promptScope: "multi_character"`，而该分支在 `src/validation.js` 里**无条件短路返回空串**，加上去只是一个看起来像闸门的空操作。`server.js` 现有那道检查同理，它对视频提示词也不生效。
- **场景参考图（2026-10-25）。** 角色有参考图、场景原来没有：第一镜只靠文字，后面的镜头最多拿到上一镜 5 张抽帧，拍不到的部分全靠模型编。run-cf9e4c2c 的 A01、A02 就把同一个「爷爷家小院院子」画成了两样（A01 空地加远墙，A02 两边有房子、塑料布和爷爷），A01 里院门还换了边。现在分镜有一个**可选**顶层键 `locationReferences: [{locationName, referenceImageDataUrl, referenceImageName, referenceImageNotes}]`，给 `visualDesign.locations[]` 的地点各配一张图；旧分镜没有这个键照常可用。
  - 判定与对应关系只有一份，在 `public/location-references.js`：`locationName` 必须恰好对上一个地点名（同名地点就拒，不猜），条目不重名，图只收 PNG/JPEG/WebP 的 base64 data URL、≤ 8MB。镜头用哪张图按**场次编号**对：镜头的 `sourceSceneIds` 与地点的 `sourceSceneIds` 有交集就用（`shotLocationReferences`），纯集合运算，不按 beat 里的地点文字猜；一镜跨两个地点就两张都附。地点名不会被一句话修改改掉（`editable` 排除 `name`）。`ensureStoryboardPlan` 与浏览器提交口（`assertBrowserCommittableArtifact`，400 `LOCATION_REFERENCE_INVALID`）都跑这份校验；`storyboardDesignFromPlan` 不取它，写稿与审阅看不到。
  - 来源两种：即梦按地点生成空景（地点行「用即梦生成」打开「生成场景参考图」弹窗，挑一张「设为场景参考图」），或在地点行上传。空景走 Durable Task `locationReferenceImages`，结果存 `locationImages:<variantId>:<地点序号>`（依赖当前分镜，只在页面内存里展示、刷新不接管生成中的任务）；地点按序号从冻结的分镜里取，同名地点 409。提示词只有一份，在 `public/location-reference-prompt.js`，页面预览框（可编辑）与服务端回退共用：首行要求只画地点、不出现人物或动物，再写地点、布局、光线、画风（为空省略）、平视广角全景构图；布局里写到**已登记角色名**（`productionStrategy.characterNames`，逐字匹配）的分句整句不写进来，不做词表判断；光线**只写开场那个时段**（`openingLighting`：取第一句到第一个「；」「。」，再取第一个分句到第一个「，」）——分镜的 lighting 写的是随剧情时间的变化，整段写进去时即梦把晴天、乌云和积水画进了同一张图（run-cf9e4c2c 第一张空景）。纯按标点切、不按词判断，切掉的静态细节用户在预览框里补。出图尺寸跟分镜画幅（16:9 → 2560x1440，9:16 → 1440x2560，与角色图的 1728x2304 同属即梦 2K 档），格式 JPEG；这两个参数没有对照官方文档、也没在即梦上真跑过，供应商拒绝就原样报错、不回退。即梦流式收图那段从角色图执行器里抽成两种任务共用的函数，角色图的行为与结果形状不变。**参照另一个地点的场景图（2026-10-26）**：run-7494cdb4 先给「李爷爷家院子」设了空景，再生成「李爷爷家屋檐下」时只发文字，即梦画成了瓦色、墙色都不一样的另一栋房子。弹窗「参照已设的场景图」只列已设图、名字唯一、不是目标本身的地点（`locationReferenceSources`，页面与服务端共用），默认选与目标 `sourceSceneIds` 有交集的第一个（同场出现过，纯集合运算，不按名字猜），没有就不带；请求只带 `referenceLocationIndex`，图由服务端从冻结的分镜里取、走即梦单图 `image` 字段，参照不存在或没设图 409 `TASK_LOCATION_REFERENCE_MISSING`、指向自己或同名 409 `TASK_LOCATION_REFERENCE_INVALID`，不悄悄改成不带；提示词在「地点：」后加一行，说明参考图管房屋、屋顶、墙、门窗、地面的样式材质颜色与画风，取景按本地点布局；不带时提示词与请求体逐字不变（测试锁）。只带一张，即梦照不照画没有兜底，还没真跑过。原来还能在放大播放镜头视频时截一帧，同日去掉：run-cf9e4c2c 截的 A02 第 1.8 秒里有爷爷和咕嘎，不是干净的场景图。设、换、移除都与「设为人物参考图」同规格：页面提交分镜新 revision 并签新媒体命名空间，这篇已有的单镜提示词与镜头视频递归过期；已有镜头视频时页面先确认，取消不改。重新生成分镜后场景图要重设（与人物参考图相同）。
  - 生成镜头视频时，弹窗「加入本镜头的场景参考图」默认勾上，按场次附上本镜地点的图（排在角色图之后、用户上传之前），来源 `location_reference`。`resolveAuthoritativeShotVideoReferenceAssets` 只认本镜所属地点在分镜里的那张：不是分镜里的图 409 `SHOT_VIDEO_LOCATION_REFERENCE_UNTRUSTED`，是别的地点的图 409 `..._NOT_IN_SHOT`；名字按分镜覆写进 `sourceLocationName`。清单写「参考图N 是「地点」的场景参考图：这个地点固定的房屋、门、墙和树的样子与位置以它为准；镜头角度和景别按本镜的描述，不要照抄它的构图；图里如果有人物，不要带进本镜」。道具会随剧情变，所以只说固定的房屋、门、墙和树。同时带了上一镜抽帧时，抽帧那句从「只用于承接场景、道具与光线」改成「只用于承接道具状态与光线，地点的样子以场景参考图为准」——两样素材都声称管场景，就是当年抽帧与角色图都声称管服装的那种冲突；没带场景图时清单逐字不变（测试锁）。
  - **局限**：参考图不保证照画，一张图只覆盖一个角度，反打角度仍要模型补；清单那几句是提示词约束，照不照做没有确定性兜底。空景里有没有人、布局画得对不对没有确定性兜底；上传的图里有人时，「不要带进本镜」同样只是一句话。一句话修改作废分镜时，作废清单把 `locationImages:*` 计入「其它」，也不提示场景图跟着没了。成片效果还没有真实验证。
- **角色参考声音只发给本镜的明确说话人（2026-09-03）。** 用户可以给每个角色上传参考语音（`characterReferencePrompts[].referenceAudioClips`），但**发不发送由该角色是不是本镜说话人决定，不是由它出不出镜决定**。判据是 `shot.dialogueOrSubtitle` 里出现 exact 角色名后紧跟冒号（允许一个表演括注），判定只有一份 `shotRelatedCharacterAudioClips()`（`public/character-reference-audio.js`），单镜与服务端权威解析共用；服务端 `resolveAuthoritativeShotVideoReferenceAssets` 对非说话人的音频硬拒，诊断码 `SHOT_VIDEO_CHARACTER_AUDIO_REFERENCE_NOT_SPEAKER`（409）。角色参考**图**不受此约束，仍按出镜发送。
  依据是 2026-09-03 的 A01 实测：芙芙猫在该镜没有任何对白，只是出镜，系统仍附带了它 4.73 秒的样音，成片里整段背景持续喵叫，与原样音在相同时间位置高度相关——**供应商把样音直接混进了成片，不是提取音色再合成**。判定刻意偏向漏判：判不出说话人就不发。回扫历史 574 条有对白的镜头，53% 根本没写说话人标注，这些镜头一律不发音频——漏发只是少一个音色参考，误发会让整段样音铺满全片。
  **供应商侧没有 per-character 绑定，这条闸门治标不治因。** MiniMax 官方文档写明 `audio_url` 只是「参考音频（仅多模态参考场景）」，**没有任何把音色定向到画面中某个主体的机制**；我们唯一的绑定是参考素材清单里那句中文，模型可以无视。所以在该角色确实说话的镜头里，原音被直接播放仍可能重演。清单文案因此显式排除观察到的两种误用（当背景音铺满、在不发声的时间重复），但那是 Prompt 约束，**没有确定性校验兜底**。要「加工后的叫声」必须在本链路之外做独立的声音生成或替换步骤，**不得把 raw 样音当成音色合成器**。
  格式：MiniMax 只接受 **WAV 与 MP3**，单段 2–15 秒、每镜 ≤3 段、合计 ≤15 秒。MP3 的 IANA MIME 是 `audio/mpeg`，而 MiniMax 从 MIME 子类型反推扩展名会读成 `.mpeg` 并以 2013 拒绝，因此**只在 MiniMax 传输边界**把标签改写成 `audio/mp3`（`MINIMAX_AUDIO_MIME_ALIASES`，必须声明在 worker 顶层 `await main()` 之前，否则子进程路径会落进暂时性死区）；Artifact 里仍保留 IANA 正确的 `audio/mpeg`，字节一个不改。`.m4a` MiniMax 不收，会在提交前明确失败。
- **生成期间的过期复验是硬约束**：服务端把复验回调交给 `generateShotVideo`，生成器必须在①任何供应商调用与文件写入之前、②每条候选提交供应商之前、③每条候选落盘并通过 ffprobe 之后、④组装返回值之前各执行一次，**覆盖全部供应商**，禁止按 provider 或模型设门。任一次失败即 fail closed：删除本次已写入的全部候选 mp4，`ProductionStateError`（409）原样上抛，禁止包装、禁止保留产物、禁止降级为成功。清理只删本次调用自己算出的含 nonce 路径，禁止扫描目录。只有过期触发清理——供应商错误与 ffprobe 失败维持既有语义。浏览器的事后关卡与它是叠加关系，不能用来解释复验缺失。

**本地 H3（2026-10-25，分支 `feat/local-h3`）**：第三个镜头视频供应商 `LocalH3`，在用户自己租的显卡（一张 A100 40G）上用 ComfyUI 跑 MiniMax H3 的「参考生视频」，Mac 经 SSH 隧道访问（`LOCAL_H3_COMFYUI_URL`，通常 `http://127.0.0.1:8188`；隧道在项目外维持，项目不执行 ssh）。一次出片分两步，都在 worker 里（之前先做一次出片前检查，见下面「出片前检查」）：
1. **Context-IR 预处理**：把与云端 H3 相同的请求体（中文提示词 + 按顺序的参考素材，`buildAllReferenceContent` 加 `withMiniMaxAudioMime`）发给 MiniMax 的 `/v2/h3_context_ir`，用 `MINIMAX_API_KEY` 与 MiniMax 配置的区域，拿回英文结构化提示词（`task.content.prompt`）。同一次请求的多条候选共用一份：生成器把第一条回执里的扩写稿带给后面几条，worker 核对 SHA-256 后复用。
2. **ComfyUI 出片**：参考图与参考音频按顺序上传到 `input/mimo-local-h3/<taskId>-<nonce>/`，按仓库里固定的一份工作流（`workers/comfyui/minimax-h3-r2v.api.json`，来自官方模板 `video_minimax_h3_r2v`，去掉了加速 LoRA 分支、按百万像素推算尺寸的节点、示例图片与示例提示词）拼出这一镜：型号 ID 对应一档出片方式（下面「出片档位」），UNETLoader 写这一档的主模型文件，宽高按画幅写死 1344×768 / 768×1344，时长交给模板里「17 的倍数 + 5」帧的公式，种子随机并记录；`POST /prompt`，轮询 `/history/<id>`，在 SaveVideo 节点的输出里找唯一的 mp4（不假定字段名），`/view` 下载。

**出片档位（2026-10-26）**：型号 ID → {主模型文件, 加速 LoRA, 步数} 的对应只有一份，在 `public/local-h3-models.js` 的 `LOCAL_H3_MODEL_PRESETS`（页面、服务端、worker 共用；`src/shot-video-providers.js` 原样转出），第一项是默认档。现在两档，在「模型设置」里当成本地 H3 的两个型号选：
- `minimax_h3_ref2va_pruned_int8_convrot`：原模型 20 步（默认）。拼出的工作流与加档位之前逐字节相同（测试锁住 SHA-256）。
- `minimax_h3_ref2va_pruned_int8_convrot_turbo8`：同一份主模型接官方 4 步加速 LoRA `minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16`，跑 8 步。接法照官方模板「Enable Lightning LoRA」那条分支：LoraLoaderModelOnly 强度 1、只接到 BasicGuider，BasicScheduler 仍接主模型、只改步数。模板里那条开关分支没有带进来，LoRA 节点在拼工作流时现加。
- 依据：《借伞》A01 同一镜同一种子在 A100 上实测 20 步 434 秒；LoRA 4 步 98 秒但场景跑偏（多出的绳子、栏杆、光斑条纹，蹲下那帧帽子变形）、音量 −18 LUFS 峰值 −0.7 dB；LoRA 8 步 177 秒，画面干净、−24 LUFS 峰值 −8.9 dB，接近 20 步。**8 步不是官方档位，只测过这一镜**，没有确定性兜底。
- 两档之间切换不重写单镜提示词（`shotPromptTarget` 把本地 H3 的任何型号都记成云端 H3）。页面结果标签写「本地 H3 INT8 · 加速 8 步」，视频弹窗的提示多一句说明加速档只实测过一镜；「模型设置」的型号下拉在 ID 前写档位（「20 步 · …」「加速 LoRA 8 步 · …」），因为两档 ID 只差结尾，下拉窄了会截成一样。

**出片前检查（2026-10-26）**：worker 在调 Context-IR **之前**用 `GET /object_info/UNETLoader`（加速档再查 `/object_info/LoraLoaderModelOnly`）确认 ComfyUI 连得上、这一档要的文件都在显卡机上（`checkLocalH3ModelFiles`，`workers/local-h3-comfyui.mjs`）；连不上或缺文件就明确报错、写明缺哪个文件该放哪个目录，不先花 Context-IR 的钱。清单格式看不懂也报错，不当成「文件不在」。型号不在档位表里，worker 直接拒绝，不回落成默认档。

约束：
- **两步都不得静默退回。** Context-IR 失败不改用原提示词出片；ComfyUI 拒收（`node_errors`）、执行出错、找不到 mp4、连不上（报「连不上本地 H3……检查 SSH 隧道」）都明确报错。Context-IR 那一步的报错以「Context-IR（MiniMax）」开头，生成器据此把错误记到 MiniMax 名下，查得到 MiniMax 官方码表；ComfyUI 那一步没有官方码表，原文照显示。
- **不是已删除的 VideoHTTP 的翻版。** 不读自由格式的请求体模板，配置只有地址、超时与模型 ID；工作流只认仓库里那一份，按节点类型逐一核对（MiniMaxH3ReferenceToVideo、UNETLoader、BasicGuider、BasicScheduler、RandomNoise、PrimitiveFloat、SaveVideo 各恰好一个，BasicGuider 与 BasicScheduler 的 model 都必须直接接 UNETLoader，模板里不许预先放素材加载节点或预接参考输入），对不上就报错。
- **只有 768P**（`public/shot-video-resolutions.js`），时长 4–15 秒整数，参考图最多 9 张、音频最多 3 段、合计最多 12 项（与云端 H3 同）。**第一版不接参考视频**：服务端建任务前 400（`SHOT_VIDEO_LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED`），生成器与 worker 各再拦一次。
- **单镜提示词与云端 H3 共用一份**：写提示词时 `LocalH3` 的目标记成 `{provider:"MiniMax", model:"MiniMax-H3"}`（`shotPromptTarget`，`public/storyboard-plan.js`，页面与服务端共用），在本地与云端 H3 之间切换不触发重写；切到 Seedance 仍重写。
- **记录**：回执多 `contextIr`（任务号、是否复用、耗时、用量、扩写稿全文与 SHA-256）和 `comfyui`（prompt_id、种子、工作流 SHA-256、步数、LoRA 文件名（没用为空串）、宽高、时长、素材数）。`effectiveVideoPrompt` 仍是发给 Context-IR 的中文原文，扩写稿只在 `contextIr.expandedPrompt`；页面在镜头视频结果下折叠显示扩写稿。Context-IR 的 token 用量只记在回执里，不进任务用量统计。
- **超时**：看门狗时长 = Context-IR（默认 10 分钟，`LOCAL_H3_CONTEXT_IR_TIMEOUT_MS`）+ 出片（默认 30 分钟，`LOCAL_H3_POLL_TIMEOUT_MS`）。A100 上 20 步实测 5 秒约 7 分钟、7 秒约 12 分钟、9 秒约 20 分钟，每步耗时随时长近似平方增长，更长的镜头可能等不完 30 分钟，要用这个变量调大。等出片期间工作区被关掉就不再等，但 ComfyUI 那边不会因此停下；隧道断了这一镜直接失败，不接管。
- **已知缺口**：Context-IR 会把上一镜最后一帧标成「首帧锚点」，ComfyUI 的参考生视频节点没有首帧输入，只能当普通参考图传；任务被放弃时不会去中断 ComfyUI；三种出法（云端、量化版原提示词、量化版加 Context-IR）的雨声都弱。2026-10-25 在 Comfy Cloud 上的对照、Context-IR 实测、10-26 A100 实测与加速档对比见 `docs/local-h3-2026-10-25.md`。

**creative_brief/2.0：简报只做原片解读（2026-09-23）**。简报现在只产出两项：`storyEngine`（原片的驱动结构，含观众对人物关系理解的 before/after）与 `recastTest`（换一个性格完全不同的角色，逐场问还成立吗）。它们是原片分析与脚本还原都没有直接给出的东西；其余十二个旧字段全部停产，服务端在校验通过后盖 `schemaVersion: "creative_brief/2.0"`（模型不输出）。

依据是 09-23 的全局审查（`docs/creative-brief-slim-2026-09-23.md`）：
- 下发给候选的「定位」字段是逐字抄原片分析：5 个导出包里 `targetAudience` 4/5 与 `referenceAnalysis.targetAudience.primary` 逐字相同，`emotionStructure` 的情绪加强度 5/5 与 `emotionCurve` 相同。
- `allowedNarrativeComponents` / `roleAndOccupationMapping` / `minimumTransformationRules` / `creativeDistancePolicy` 没有任何阶段按字段读取，`mustRetain` / `samePlotDriver` 只进了已降级的 `briefAlignment`。
- 82 次简报调用失败 16 次；可归因的 13 次契约失败里 12 次在七项构件引文核对上，其中 4 次是原片确有其事的转述被 0.75 阈值误伤。
- 按字段名投影挡不住原片情节：`emotionStructure.stage` 把「高潮：获得奖励与反哺」这类原片事件名当正向要求送进了候选阶段。

契约五个面：
- **生产者**：`briefPrompt` 只收原片分析与脚本还原，不再收固定角色、赛道与创作限制——两项讲的都是原片，转述用户设定只会造出第二份事实（09-23 那份把搭档写进了「固定角色」，而简报会被送进角色边界阶段）。`storyEngine` 与 `recastTest` 的定义、反例逐字保留。
- **校验器**：`ensureOutputContract(_, "creativeBrief")` 顶层只允许这两个键，多一个就 `CREATIVE_BRIEF_UNEXPECTED_FIELD`（与 `recastTest`「恰好三个键」同规格，模型写了 `schemaVersion` 同样算多余）。七项构件、受保护表达、角色映射的校验器与 `ensureCreativeBriefMatchesProfile` 已删除；引文覆盖率算法仍由候选溯源使用。
- **消费者 · 候选**：定位、受众、情绪曲线与观看动力改由 `variantsSourcePositioningProjection` 直接从 `referenceAnalysis` 取——`format` / `genre` / `targetAudience.primary` / `psychologicalNeeds` / `emotionCurve[].{emotion,intensity}` / `retentionDrivers[].driver`。白名单按「内容是否天然带原片情节」取舍：`emotionCurve.phase` 与 `trigger`、`contentPromise`、`whyWatchToEnd`、`retentionDrivers.payoff` 一律不取（问句形态仍由 `sourceViewerQuestionForms` 单独给出）。`recastTest.collapses` 照旧从简报读。旧简报的 Run 走同一条路径，不做版本分支。`highValueBeatMapping.briefBeat` 写迁移的是哪一种原片机制（观看动力名称或 `collapses` 的一条），候选 schema 不变。
- **消费者 · 角色边界**：`visualGuardrailsPrompt` 不再放简报，原片表面表达直接取原片分析与脚本还原。**同时由服务端给出一份确定性的候选短词表**（`sourceSurfaceCatalogText`：各场 `keyProps` 逐字原文、按原文去重、带第一次出现的 sourcePath），要求从候选里选时一条规则只写一个、原样抄。这是回放打回来的：09-19 那批 10/10 通过的输出里，`sourceSimilarityRules` 的证据 82%（47/57）引用的是简报 `protectedExpressions`——那份能原样抄的短词表才是这一阶段过「逐字绑定」闸门的主要来源；直接去掉后 5 次有效调用里 2 次写出原文没有的简称（证据写「企鹅连体衣」它写「企鹅装」）被拦下。补的是一份不经过模型的摘录，不回到简报；与候选溯源直接取 `keyProps` 同一个做法。人物 `traits` 不进这份表：真实数据里全是「可爱 / 活泼」这类性格词。**签名摘要 `computeCharacterBoundarySourceDigest` 仍包含整份简报**——拿掉它会让所有已有 Run 的边界当场失效，需要单独设计带版本的摘要，本次不做。
- **消费者 · 其它**：候选评审只按旧有允许清单投影（新简报只有 `storyEngine` / `recastTest`，其余两项为 null / []），schema 不变；Full Story 1.1/1.2 与自主分镜 4.0 本来就不读简报。
- **浏览器**：简报卡改为「创意简报 · 原片解读」，只显示这两项并标明写的是原片；旧简报多出的字段只显示一行说明。旧卡片把 `mustRetain` 标成「必须保留」、把 `protectedExpressions` 标成「禁止直接复制」、给七项构件一律打 ✓，三处都与契约相反。

旧简报只在生成路径被校验，下游只做 `requireObject`，所以照常加载、导入导出，不迁移、不重签。真实回放数据见 `docs/creative-brief-slim-2026-09-23.md`。

**`storyEngine` 五个子字段的定义与 `turningMechanism` 两槽位（2026-09-10）**：`briefPrompt` 此前对
`storyEngine` 与它的 `desire` / `obstacle` / `escalation` / `turningMechanism` / `payoff` **一条说明都没有**——
六个词各出现恰好 1 次，就是输出模板里那个空槽位。它是整份简报里**唯一**一个子字段全无定义的子对象
（`nonNegotiableExperience.samePlotDriver` / `sameBeatValue`、`reusableHighValueBeats[].beat` /
`dramaticValue` / `mustRetain` 都有定义），而且零校验器、改动前**零消费者**
（`src/validation.js` 只在 required 键名里出现，浏览器只展示 desire/obstacle/payoff 三格）。

实测后果：三个真实导出包里 `turningMechanism` 一份是真机制、一份可用、一份写成剧情概括
（「主角主动采取防护措施继续参与活动，展现机灵与懂事」）。**那不是模型写错**——「转折机制」
最自然的读法就是剧情转折点，没人告诉过它这个字段要写的是关系/理解的改变。质量随包而异
不是模型不稳定，是**一个未定义字段上的猜测**。

现在五个键各写定义，`turningMechanism` 改成 **`{before, after}` 两个槽位**：
`before` 写前半段观众以为这是一段什么关系，`after` 写看完之后重新理解成什么。
提示词**明写它不是剧情转折点**、不是「主角做了什么」——那是最自然的误读，不点破它，
写再多正面定义都会被它盖过。两端必须是**对同一组人物关系的两种理解**，不能写成
「任务没完成 → 任务完成了」或「情绪低落 → 情绪变好」；转变不必是反转，小幅度的重新理解也算数。

`validateStoryEngine`（`src/validation.js`）挂在 `ensureOutputContract` 的 `creativeBrief` 分支，
与 `validateNarrativeComponents` / `validateProtectedExpressions` 并列。判定**全是类型、非空与字符串
比较，零语义**：四个文本键非空；`turningMechanism` 必须是**恰好含 before/after 两个键**的对象
（多一个键就会把定义稀释掉）；两端非空；归一化后 `before !== after`，复用现成的
`normalizeStoryReviewEcho`（去空白与中英文标点），**不另写第二份**。

**闸门只抓退化，不保证判对。** 它能抓住「两边写同一句话」这种同义重复，**无法**判断写出来的转变
是不是真的发生在关系上——那需要语义判断，没有确定性兜底。

**只在生成路径生效。** `ensureOutputContract(_, "creativeBrief")` 全项目只在 `createBrief` 里调用两次；
下游 variants / visualGuardrails / fullStory 都是裸 `requireObject`。所以 `turningMechanism` 仍是字符串的
旧简报**不会被拒绝**，照常加载（所有调用点都是生成路径）；
简报卡的「理解转变」格因此写了两个分支，旧简报不会显示成空白。

**真实回放（2026-09-10，从源视频重跑 analyze → reconstruct → brief）**：导出包**不能**直接回放
`/api/brief`——`groundedStageInput` 对 `sourceScriptReconstruction` 无条件验签且没有出口
（`WORKFLOW_SIGNATURE_POLICY` 只覆盖角色边界签名），外来包的 seal 一律 400。因此改从源视频重跑整条链
（`打枣.mp4` 的 SHA-256 与包内 `sourceVideo.digest` 逐字节一致，确认是同一个文件）。
三个包的结果**有好有坏**：

- **反面样本修好了**：那份剧情概括变成「观众以为这是一段长辈照顾晚辈、晚辈被动接受关爱的关系」→
  「观众重新理解为晚辈也在用自己的方式主动参与劳动、回应长辈的爱」，方向与一份外部评审对同一部
  参考片的独立读解一致。
- **旧值可用的那个没变差**，两端比旧值更明确。
- **旧值最好的那个反而退了一步**：旧值精确点名了两人各自的角色（「从打扰者与被干扰者转变为模特与
  创作者」），新值写成「单方面照顾 → 双向陪伴」，更笼统，而且补了一句「两人共同完成了一幅作品」——
  按还原稿那个角色是**被画的对象**，画由另一人独自完成。**闸门抓不到这个**：`before !== after` 照常通过。

**这批数据能支持的结论很窄**：三个包里只有一个原本是反面样本，所以它证明的是「已知的那个反面样本
被修好了」，**不是**「定义写清楚就一定能拿到好机制」；而第三个包说明**它也可能把已经写对的换成更差的**。

两条没有确定性兜底的观察：①两端都以「观众以为…／观众重新理解为…」开头，**3/3 全中**——模型在照抄
提示词的措辞框架，内容随包不同、是真实读解，但这个开头已经成了公式；②新值可能引入与原片不符的
断言（上面那句「共同完成」），闸门只查两端不相同，判不出哪一端说错了原片。

**`recastTest`：换个角色来演，什么会塌掉（2026-09-11）**。`creativeBrief` 顶层新增必填字段，
与 `storyEngine` **平级**（**不放进 `storyEngine`**——那会污染它的事件结构模型）。

起因是用户的一个判断：**我们提炼的是「参考视频叙事的过程」，不是观众实际看到的东西。**
「一个小辈帮助长辈」是事件；观众看到的是「一个可爱的孩子发挥自己的天性、用自己的方式帮身边的人」。

量化证据支持这个判断：候选提示词 **26,873 字里有 108 条否定式约束、55 次「必须」、
0 次邀请模型用自己的判断、1 次提到「好看」**。而两轮真实回放写出的 `turningMechanism`：
3.7-max 写「双向情感反哺的深厚羁绊」、3.8-max-0902 写「家庭间互相照料的亲情循环」——
质感不同，**两个都停在事件层与关系层**。`storyEngine` 的五个键（欲望／阻碍／升级／转折／回报）
**本身就是一个完整的事件结构模型**，问 `desire` 必然答「她想要什么」；在那个框架里加定义、
加力度只会拿到更精确的事件描述，**换模型也不解决**。

**它刻意是一个操作，不是一句定义。** 形状 `{recastAs, collapses, survives}`：先把主角换成一个
性格完全不同的角色（`recastAs` 必须写出具体性格），再逐场问「这一场换了这个角色还成立吗」，
不成立的进 `collapses`（= **只有这个角色才给得了的东西**），照样成立的进 `survives`（= 谁来做都一样）。

写成操作而不是定义是有依据的：`turningMechanism` 加定义之后实测 **3/3 全部照抄提示词的措辞框架**。
这仓库里成功的改动全是**结构性**的（拆槽位、清单收敛到 4 条、拍号派生），失败的全是**措辞性**的
（三次加码「不许净增动作」三次被绕过）。所以举例**一律用反例**（品质词、谁都能做、含糊其辞），
**不给正例**——§2.12b 的「企鹅快递员」事故正是举例被逐字照抄造成的，而反例不会被抄成内容。

**两侧同时必填是全部要点。** 只要 `collapses` 的话模型可以把所有东西都塞进去；要求同时列出
`survives`，它就**必须做区分**——与 `transformationProof` 拆成 `{source, replacement}` 同一个招式：
分开放，程序才知道哪边是哪边。

`validateRecastTest`（`src/validation.js`）挂在 `ensureOutputContract` 的 `creativeBrief` 分支，
与 `validateStoryEngine` 并列。五条闸门**全是类型、非空与集合比较，零语义**：恰好三个键
（`..._INVALID`）；`recastAs` 非空（`..._FIELD_EMPTY`）；两侧各至少 1 条非空（`..._SIDE_EMPTY`）；
**两侧归一化后不得有交集**（`..._OVERLAP`，核心闸门——换了角色它要么成立要么不成立，
同一条两边都写说明根本没做区分）；同侧不得重复（`..._DUPLICATE`）。归一化复用
`normalizeStoryReviewEcho`，**不另写第二份**。

**闸门抓不到**：`collapses` 里写的是品质词（「她很活泼」）而不是具体动作。那需要语义判断，
**没有确定性兜底**，只能靠提示词的三条反例加人工看。

**只在生成路径生效**，与 `storyEngine` 同型：`ensureOutputContract(_, "creativeBrief")` 只在
`createBrief` 里调用，下游全是裸 `requireObject`，所以旧简报照常加载；简报卡整块不显示，不留空白。

**候选阶段只拿到 `collapses`，拿不到 `survives`**（`variantsCreativeBriefProjection`）。
送 `collapses` 是要候选迁移**同一性质**的东西——换个性格的角色就想不到的具体动作，
**不是复现原片那些动作**（照搬就是换皮）；`survives` 留在简报侧，它的作用是逼简报做区分，
送到候选阶段只会变成又一份可以照抄的事件清单。

### 2.12b 候选阶段的原片事实溯源与对照评审（2026-09-06）

起因是实测：一轮**四个候选全部**把原片写成「企鹅快递员 / 快递送达」，而上游 `referenceAnalysis` 与 `sourceScriptReconstruction` 里「快递」出现 **0 次**（「穿着企鹅连体衣」是真的，快递员是补的）。同一份简报的 `allowedNarrativeComponents[0]` 还写对了「原片没有明确的送达任务」——**存在性判定写对了，别的字段照样编**，V1 还照着虚构把整条结构建成「主动承担送达任务」。

污染链三段：①`briefPrompt` 的 `mappingLogic` 举例正文写死了「不继承原片企鹅服、**快递员身份**和视觉外壳」，当天输出只换了两个词，是在抄举例；②防这件事的规则**已存在**且反面例子一模一样，却写在 `fullStoryPrompt` 里，而 `transformationProof` 是候选阶段先产出的；③两个字段全项目零校验器。

**① 简报举例去污染**：`mappingLogic` 举例不再含任何参考片具体名词，仍需保留的「企鹅快递员」加上 §2.10 同款标注「来自另一部参考片，只示范判据，不要照抄内容」。**没有确定性兜底**，兜底在 ②。

**原片来源独立选取与服务端派生（2026-09-09，取代下面 ② 里「模型自由写 `source`」那半条）**：两份原片上游齐全时，`createVariants`（`src/workflow.js:664`）先用 `createVariantSourceBaseline` 建一份**本次调用私有的冻结证据目录**，用创建时的 variants provider/model 独立选出人物、事件、对白、画面四维的 evidenceId，再用同一模型创作候选。**一个 variants Task 因此是两次顺序调用、一次提交**，四份依赖在开头一起冻结，现有用量与 watchdog 覆盖两次调用，**不自动重试**。

隔离是这套机制的全部要点：选源输入**不含** `creatorProfile`、Brief、Guardrails、候选、`replacement` 或旧 `source`——**不得从新角色或新剧情反推原片有什么**。目录只投影原片事实白名单，不带签章与媒体。ID 必须已知、非空、不重复，**没有固定 4 条上限**；对白引用附带同场 `visibleActions` 与 `shotDesign` 原文，**不同场次的同一句话不能按文本去重**（同样的词在不同场次说话人可能不同），只按 evidenceId 去重。

道具**不由模型选**：直接取全部冻结 `scenes[].keyProps` 精确文本去重；合法空数组签发「原片没有可引用的场次道具清单记录」，**只声明清单为空，禁止扩大成「原片没有物件」**；缺键、类型非法与空白条目仍然硬失败。

候选模型只输出五个 `replacement`，服务端 `apply()` 从选择结果**复制完整原文覆盖五对字段的 `source`**，然后才跑 schema、派生与 profile 校验。它不补齐缺失维度、不修改 `replacement`、不掩盖多余字段。**全批候选共用同一份原片基线。**私有目录与选源结果**不进 Task Store、不进 Artifact**，只在本次调用内存在；选源单独记 `variantSourceBaseline` 模型输出日志。Demo 从真实 mock 上游确定性选取，不调模型；缺两份上游的旧调用点与已签发候选走旧来源兼容校验。

**它解决不了的事要说清楚**：选源不能修复原片上游转写含混、外观缺失或事实冲突，也**不能把「引用合法」宣称成「原片逐动作 / 逐字音频已验证」**。Full Story 的新片事实只承接候选正文与 `replacement`，`source` 不构成新增人物、事件、道具、对白或字幕卡的要求。

**replacement 只写本片、必须是对象；`apply()` 报 Schema 码（2026-09-24）**：候选提示词的 deriveSource 分支（由「有没有两份原片上游」决定，**与模型无关**，所有模型拿到同一份文本）原来写「记录……的改编」「每项只输出 `{"replacement":"本片改成什么"}`」，并说原片事实「供 transformationProof.source 引用」，下文又说「不要输出 source」。MiMo `mimo-v2.6-pro` 开思考把它读成要写原片到本片的对照：45/45 个 replacement 是「X 换成 Y」，一次把只有一个键的对象压成字符串整批被拒；同期千问 180 个里是 0。现在明写：每项必须是对象、不能写成字符串，replacement 只写本片、不写对照句；去掉那句「供 source 引用」。缺上游的旧调用点逐字不变。同一份上游回放 MiMo：字符串 0/3、对照句 0/65（能解析的 3 次），**但 4 次仍全部失败**，原因在范围外：随机多出空键（`emotionalPayoffNote`）、数组里混进孤立字符串、照抄空输出模板多写一个候选、内容审核拦截。这些结构类失败随后由候选调用的 json_schema 约束解码消除（见 §2.7「候选调用的 MiMo JSON Schema 约束解码」，接入后同一上游回放 4/4 通过）。另外，`apply()` 的候选形状错误原本沿用 `SOURCE_BASELINE_SELECTION_INVALID`，看起来像是来源选取失败了；现在改报严格 Schema 在同一位置会报的码（`STORY_CANDIDATES_SCHEMA_TYPE / _REQUIRED / _EMPTY_STRING / _MIN_ITEMS`）并带 path，码名与 Schema 共用 `schemaErrorCode`。判定逻辑不变。数据见 `docs/variants-mimo-format-2026-09-24.md`。

**`variantsPrompt` 的上游投影（2026-09-09）**：候选提示词现在按允许清单投影原片人物名称/特征、观察事实、场次动作/对白/道具，供机制对照与 `source` 引用，不带签章、摄影说明或媒体。**此前这些上游已经进了 workflow 与 validator，却从没进过实际候选提示词**——校验器在核对模型根本没看过的东西。

同时收紧三处投影：Brief 正向投影去掉可能携带「获奖 → 转赠」链的 `emotionStructure.function`；`dramaticValue` 单列为来源价值解释，**不是每个新片的必备事件**，情绪曲线也不作逐拍模板；角色规则投影把 `stageInstructions` 输出为**空对象**，隔离上游模型写在阶段建议里的帮助/奖励/转赠模板。其余阶段仍消费原值，签发的角色事实与旧 Artifact 不变。**不对值做关键词分类。**

**② 候选 `transformationProof` 改 `{source, replacement}` 结构对 + 确定性溯源校验**（**`source` 的写法已被上面 2026-09-09 那条取代：它现在由服务端从冻结目录签发，模型只写 `replacement`，缺席 sentinel 在主路径上已不可达；两个槽位分开的理由与校验器本身仍然成立**）。分开两个槽位是全部要点——混在一个字符串里时程序无法知道哪一半在描述原片。`source` 只有两种合法取值：能在上游找到依据的原片事实（复用简报那套 `citationCoverage`，LCS 覆盖率 0.75，**允许转述**），或精确等于 sentinel `原片没有`（`VARIANT_SOURCE_ABSENT_SENTINEL`，**完全相等**判定）。

留这个出口是闸门能成立的前提：schema 要求非空，没有出口就是在逼模型编造。**判定是前缀，不是完全相等**——第一版要求精确四个字，当天实测 **20/20 全部失败**：四个候选五个字段无一例外把它当成句子开头补完（「原片没有明确任务」「原片没有人类角色对白」）。`原片没有` 天然读作一句话的开头，要求它戛然而止是让措辞对抗书写本能。放宽的代价是带内容的否定句免检，但**否定句不制造改写基线**——它没有声称原片有过任何可供承接的东西，最坏只是这一格信息量为零；正向声称仍逐条核对，拦截能力不变。

同一次实测还暴露第二个问题：模型把 `source` 的**提问方向写反了**——`changedDialogue.source` 写成「原片没有人类角色对白」，而那部参考片有一句「再见啦~」，还有女孩、咕嘎、简历、棒棒糖、绿色挎包。它在回答「原片有没有我要加的东西」，而这个字段问的是「原片这一维度**有什么**」。第一版提示词把缺席出口写成最显眼的一条，直接导致 20/20 全走这条路。现已改为：正向引用是默认路径并给出**填好的样例**，缺席出口降级为一行并注明「确实没有，而不是和本片不一样」。**这一条没有确定性兜底**——方向写反但格式合法的 source 无法用字符串判定识别。

**核对基准只有 `referenceAnalysis` 与 `sourceScriptReconstruction`，绝不含 `creativeBrief`**——当天正是简报先错，拿它当基准等于给虚构盖章。`validateVariantSourceFactCitations` 由 `ensureThemeVariantsMatchProfile` 第 5 参数 `upstream` 驱动，`if (upstream)` 才执行，旧调用点逐字不变；诊断码 `STORY_CANDIDATE_SOURCE_FACT_UNVERIFIED`。浏览器请求体与 Durable `buildInput` 白名单本来就带这两份上游，无需管线改动。实测判别力：`企鹅连体衣`/`绿色挎包`/`咕嘎递出棒棒糖` 通过，`快递送达` 0.25、`企鹅快递员` 0.60 拦下，阈值不动。

**Full Story 的 `transformationProof` 本轮不动**，那条提示词规则**逐字保留、没有合并**：两边判据严格程度本就不同（那边写「逐字找到依据」，这边校验器允许转述），揉成一句要么悄悄放松那一侧、要么让这一侧提示词比校验器更严。

**③ `highValueBeatMapping` 补 `failureSignal`**：每条保留机制必须写证伪条件（这条机制没迁移成功时会长成什么样）。「温暖/治愈/关系改变/重获希望」单独出现不构成判据。**只有 schema 形状校验，没有语义兜底。**

**④ 候选对照评审 `storyCandidateReview`**（`POST /api/story-candidate-review`）：与 §2.13 同规格，**只出报告**——不改候选、不签发 Artifact、不进 lineage、不 stale、**不改变候选数量**、不阻断后续；刷新即失。

送审投影**按允许清单构造**（`buildStoryCandidateReviewProjection`，安全性来自构造）：只送 id/title/hook/logline/`narrativeMode`/`characterSetup`/`storyOutline` 动作链/`keyDialogueDirections`/`failureSignal`；**刻意剥掉** `novelty`、`visualPotential`、`experienceFidelity`、`transformationProof`、`originalityRiskCheck`、`retainedValue` 与每拍 `dramaticFunction`。`failureSignal` 反而要送——**把「陷阱」给评审看、把「答案」藏起来**是有意的不对称。浏览器把评审结论与候选自述并排显示。

覆盖率由 `ensureStoryCandidateReviewCoversCandidates` 确定性核验：数量相等且 `candidateId` 逐位相同、`title` 回显必须包含原文（复用 `storyReviewEchoCoversSource`）、`beatIndexes` 必须在该候选拍数范围内、`recommendedOrder` 是候选 id 的排列；通过后用原文覆盖 `title`。**「判得对不对」没有兜底。不打总分**（§2.13 已实测总分没有分辨力）。`verdict: drop` **只是一句话**，不删候选、不触发 stale，`STORY_CANDIDATE_NARRATIVE_MODE_MIX` 不受影响。评审默认沿用 `variants` 的 provider，**自己批自己偏松是已知偏差**，如实记录不静默换家。

**⑤ 因果自洽检查 `coherenceChecks`（2026-09-09，来自第一次真实回放）**：`candidateCheck` 新增必填数组（空数组合法），每条写 `kind` / `beatIndexes` / `problem`。
`kind` 五个取值都来自实际观察到的失败形状：`contradiction`（同一候选两处描述互相否定）、`tool_misuse`（角色手上已有能解决问题的东西却用更差的替代物）、
`purpose_nullified`（任务目的被链条里另一件事当场抵消）、`space_or_time`（前面说够不到或来不及，后面用更弱的办法却成了）、`other`。
**提示词里的举例一律是抽象形状，不含任何参考片或候选的具体名词**——§2.12b 的「企鹅快递员」事故正是举例被逐字照抄造成的。

闸门只有一条，**纯算术加枚举比较**：`coherenceChecks` 非空就不能判 `pass`，诊断码 `STORY_CANDIDATE_REVIEW_PASS_WITH_COHERENCE_BREAK`。
它不裁决那条自洽问题成不成立。拍号合法性判定与 `mechanismChecks` **共用一份** `checkBeats`。

起因是 2026-09-09 用一份真实导出包做的首次回放（该阶段此前**从未真实调用过**，`docs/待解决项.md` 第 7 条）。
评审把一个候选判成 `pass` 并排在第 2，而它的动作链有三处矛盾：对白说「顺路」而同一拍写「反方向」；
角色怀里已抱着能解决问题的道具，却另找更差的替代物去保护它；任务目的在最后一拍被另一条线抵消。
评审的 `coreInteraction` 还把其中一条**原样抄下来**当成功案例。根因不是模型不行，是 **`verdict` 声称的比评审实际检查的多**：
`pass` 的定义是「可以直接展开」，而评审只审「机制有没有迁移过来」。这与 §2.13 查的不是同一件事——那边是「声明 vs 呈现」，这边是「呈现 vs 呈现」。

**三条必须如实记着的局限：**

1. **命中率 38%，但绝不是完备闸门。** 四个包 16 个候选里有 6 个被报出自洽问题。抓到的内容具体且锚到拍号——
   例如「第 2 拍写够不到、第 3 拍搬木箱、第 4 拍站上去还是够不到」，以及「长辈手里已经有旧星图并能指出位置，
   那件道具要解决的问题在第 1 拍就不成立了」。但**已知有 3 处矛盾的那个候选只被抓到 1 处**，另两处始终没抓到。
   **不得据此宣称「自洽问题会被拦住」。**
2. **`pass` 闸门在 live 至今没被触发过**：报出自洽问题的候选，模型本来就判了 `revise` 或 `drop`。闸门只有单元测试证明有效。
3. **判定质量在包与包之间很不齐，目前不能当挑选依据。** 与一份外部评审对同一批候选的评分比对：一个包完全吻合
   （`pass` 的两个正是外部评分最高的两个，`revise` 的两个正是最低的两个），一个包部分吻合，一个包**方向相反**
   （我们唯一判 `revise` 的那个是外部评分并列最高的），还有一个包全部判 `drop`。`recommendedOrder` 同样不稳：
   同一份输入两次回放的排序不同。**不得把 `verdict` 或 `recommendedOrder` 当成自动选择依据。**
4. **不得为了提高命中率去加词表或反复改提示词**（§5 第 2 条与「看到错误日志就直接改提示词」）。
   最初只跑了一个包就得出「召回率很低」的结论，而那个包恰好被判全 `drop`、模型不再继续找——
   **单包结论在这个阶段是不可靠的**，任何比例都要跨包统计。

**同一次回放还暴露了旧契约的一个更根本的问题（当时没有确定性修复，现由下面 ⑥ 结构性解决）**：回放 1（旧契约）给四个候选提炼出 **8 条各不相同**的「原片机制」，
每条都是照着**那个候选本身**写的，于是 6/8 判 `depicted`——**从候选反推原片机制，再判定它已兑现，是循环论证**。
改动后两次回放收敛到**同一条**具体机制并 8/8 判 `not_depicted`，与一份外部评审对同一批候选的结论一致。
但**无法证明是这次改动修好了循环论证**，只能记录：改后 2/2 一致且与外部结论吻合。这条没有确定性兜底，判断「机制提炼得对不对」需要语义判断。

**⑥ 原片机制清单改为全批共享、候选按 id 引用（2026-09-09）**：`storyCandidateReview` 新增**顶层**
`sourceMechanisms: [{id, mechanism, whereInSource}]`（schema 限定 **2–4 条**），`mechanismCheck` 的
`sourceMechanism` / `whereInSource` 换成 `sourceMechanismId`。闸门两条，**都是纯集合成员比较、零语义**：
id 必须唯一（`CANDIDATE_REVIEW_DUPLICATE_MECHANISM`），每个引用必须在清单里
（`CANDIDATE_REVIEW_UNKNOWN_MECHANISM`）。拍号合法性与 `coherenceChecks` 共用同一份 `checkBeats`。

它修的是上一条末尾记的那个循环论证，而且**是结构性修复不是措辞修复**：四个包的实测里，
只有一个包把原片机制收敛成 3 条，另外三个各提炼出 **8–9 条**、每条都照着那个候选本身写，
于是 6/8 判 `depicted`。清单上限 4 条之后，「4 个候选写出 8 条互不相同的原片机制」在**构造上**不再可能。
提示词同步改口径：先只读原片写出清单（「在看任何候选之前先做这一步」），再逐个候选核对它命中哪一条；
自检方法写成「把全部候选删掉，你写的这几条应该一字不变」。旧口径「先从原片动作稿里挑出
**这个候选试图迁移的**机制」正是诱因，已删除并由测试锁定不得回来。

招式与 `variant-source-baseline` 的冻结证据目录同规格：共享权威清单 + 按 id 引用。
评审只出报告、不进 lineage、不落盘，所以改它的契约代价极低。
**「机制提炼得对不对」仍然没有确定性兜底**——闸门只保证全批共用一份清单，不保证那份清单读对了原片。

**⑤⑥ 落地当天漏掉了「五个面」里的消费者面，而且是静默漏（2026-09-10 补）。** 生产者、校验器、
Prompt、测试当天都动了，`public/app.js` 的 `renderStoryCandidateReview` 没动：它还在读改名前的
`entry.sourceMechanism` 与移到顶层的 `entry.whereInSource`，而 `escape(undefined)` 返回空串——
**页面上是两处空白，不是报错**；`coherenceChecks` 与顶层 `sourceMechanisms` 更是压根没有渲染代码。
一个只在页面上显示的阶段，消费者漏了就等于这两档整个没做。

现在浏览器：顶层清单置顶显示（每条 id + 机制 + 原片在哪兑现），逐条 `mechanismCheck` 旁显示它
引用的那条机制正文，`coherenceChecks` 单独成块、`kind` 五个枚举各有中文标签（枚举值本身是英文
标识，直接显示等于让人对着 `purpose_nullified` 猜）。`candidateReviewMetrics` 同步**数出**因果
断裂条数与涉及候选数，与 §2.13 同规格不问模型要总分；旧报告没有这个键时数出来是 0，但那是
「这一档还不存在」不是「查过了没问题」，所以摘要里那一段整段不显示。
`test/story-candidate-review.test.js` 用源码断言锁住这四处，撤掉渲染即失败（已实测）。

**首次真实调用（2026-09-10，两个包）**：新契约此前 **0 次真实调用**，只有 mock 单元测试证明过——
与 `docs/待解决项.md` 第 7 条是同一个形状，同一个阶段上踩了两次。补跑《打枣》与《捐旧衣服》：
两个包**都把清单收敛到 4 条**（上限）、逐条锚到原片场次，全部引用命中清单内的 id，
新加的两条闸门一条都没触发；因果自洽两个包都是 **2/4 个候选**，四条都锚到拍号且具体
（「寻找主人的任务目的在下一拍被消解——灯笼本就不需要归还」）。
旧契约那种「4 个候选写出 8–9 条各不相同的原片机制」两个包都没有再出现。

**同一批数据里的两条限制**：①两个包都有**没被任何候选引用**的机制（打枣的 M4 零引用），
清单写满 4 条不等于 4 条都用得上，合法但说明上限是够用的；
②判 `pass` 的三个候选都没有报出自洽问题，所以
`STORY_CANDIDATE_REVIEW_PASS_WITH_COHERENCE_BREAK` **至今仍未在 live 触发过**，与 ⑤ 里记的一致。
**《捐旧衣服》第一次还撞了一次 502**——`recommendedOrder` 只写了 1 个 id，被既有闸门判失败、
整份报告丢弃、¥0.27 白烧。那条闸门与本次改动无关，但它是这一档没有重试路径的第一份真实代价，
促成了下面 ⑦。

**⑦ 允许第一次做错：带诊断重试一次（2026-09-10）**。`createStoryCandidateReview` 从
`generateStageJson` 改走 `modelCallCoordinator.runJson`，`maxProviderCalls: 2`，**禁止第三次**。
形状照搬已删除的分镜定向修订的结论（见历史文档）：
`docs/animation-plan-review-落地方案.md` §4 写着「事前在提示词里定规矩→没用（三次加码都没用）；
事后拿数字打回去重做→有用（两个模型都一次过）」，以及「**修订必须设计成「允许第一次做错」**」。
候选这一档此前只搬了前两部分（提示词定规矩、确定性闸门），第三部分没搬。

- **校验逐字不变**——改的是「错了之后怎么办」，不是「什么算错」。五条闸门（覆盖率、拍号、
  排列、机制 id 唯一与成员）一个字没动。
- **不需要错误类型转换**：`ensureStoryCandidateReviewCoversCandidates` 抛的
  `OutputContractError` 本来就被 `classifyAttemptError` 判为可重试，`details` 原样进
  `issue.diagnostics`。比修订那边简单——那边得先把 `ReviewContractError` 转过来。
- **重试只发诊断，不把失败的报告发回去**（`storyCandidateReviewRetryPrompt`）：原提示词逐字
  保留在前面，末尾追加校验器数出来的那几条 `path / reason / code`，**不另写一套人话翻译**
  （翻译一次就多一个会和校验器漂移的地方）。提示词本身已含全部候选投影与原片动作稿，
  把两千字报告再塞回去是纯浪费。没有结构化诊断时退回原提示词——只说「你错了」不说错在哪，
  第二次只会重复第一次。
- **拦过一次必须说出来**：返回值多一个 `metadata.storyCandidateReview`
  （`provider` / `model` / `providerCalls` / `rejections`），浏览器在报告顶部以 warn 色显示
  「第 N 次调用的结果，第一次被什么拦下」。`providerCalls` 由 `attemptObserver` 计数，
  **不能从「有没有被拦」反推**——传输失败时供应商确实被调用了两次而没有诊断，少报就等于
  把花掉的钱藏起来。旧报告没有这个键，整段不显示。
- **两次都被拦时两次诊断都在响应里**（每条带 `attempt` 序号）。coordinator 抛的
  `ModelPipelineError` 只带最后一次的 diagnostics，所以这条路径自己重建错误、合并两次的诊断，
  其余字段（category / code / origin / httpStatus / retryable / attempts / cause）逐字照抄。
  已删除的分镜定向修订当年没做到这一点（`docs/待解决项.md` 第 3 条，已关闭）。
- **走 coordinator 就拿不到 `generateValidatedJson` 那条路自带的 recorder**（它挂在
  `client.generateJson` 的 `onCompletion` 上，coordinator 走 `requestCompletion`），
  必须自己接 `attemptObserver`，否则**静默不写**、两次原文全部丢失。
- 传输失败同样吃这 2 次预算。`requestTimeoutMs` 不动（全局 900000；实测该阶段 117–130 秒出字，
  两次调用各自计时）。**其余八个走 `generateValidatedJson` 的阶段逐字不受影响**——
  不能给那个函数加重试，它是共用的单次调用路径（`docs/待解决项.md` 第 4 条）。

**它救不了什么**：诊断只有那五条闸门那么宽。机制清单读错原片、自洽问题判错这类**语义**错误
不产生任何诊断，也就不会触发重试。这条路只把「模型漏抄了几个 id、整份报告被丢弃」这类
失败从 502 变成重做一次，**不提高报告的判断质量，更不改变候选本身**——评审始终只出报告。

**重试路径在 live 至今没有真实触发过**：接上之后跑的两次都一次就成。那两次证明的是改动没有
破坏正常路径（报告形状正常、`metadata` 如实上报），**不证明重试能救回来**——与
`STORY_CANDIDATE_REVIEW_PASS_WITH_COHERENCE_BREAK` 的处境一样，只有单元测试证明有效。

**同一个包三次回放的结论明显不同**（`verdict` 从「2 pass / 2 revise」到「2 revise / 2 drop」，
因果断裂 2→3 处，`recommendedOrder` 三次都不一样）。⑤ 里记的「包与包之间很不齐」现在还要加上
**同一个包内部也不稳**，更强化那条结论：`verdict` 与 `recommendedOrder` 不得当成自动选择依据。

**⑧ 命题定向修订 `storyCandidateRevision`（2026-09-10）**（`POST /api/story-candidate-revision`）。
评审只出报告、不改命题，这一档才是唯一会改动命题正文的地方——但它同样**只出候选，不签发任何
东西**：不写回 `themeVariants`、不进 lineage、不 stale。签发只发生在用户点「采纳」的那一刻。

**驱动信号是逐条锚定的那两类，不是 `verdict`。** 依据就是上一段那组数字：`verdict` 与
`recommendedOrder` 在同一份输入上三次三样，而两个驱动信号都逐条锚定——因果断裂锚到拍号，
机制未迁移锚到清单 id。拿不稳的信号当修订入口只会让人白花钱。
**一次只修一个命题**：最终只有一个会被展开成 Full Story，一次一个的输出短、失败率低、对照也清楚。

**两个信号，两套修法，不能混（第二个是 2026-09-11 补的）：**

| 信号 | 来自 | 修法 |
| --- | --- | --- |
| 因果说不通 | `coherenceChecks` | **必须修**，基本都能靠改写解掉，不许添东西 |
| 原片有、这个命题没接住的机制 | `mechanismChecks` 里 `not_depicted` / `partially_depicted` | **由修订模型判断该不该接**；接就得先腾位置 |

补第二个信号的依据是实测：V4 被判 `drop` 的主因是三条机制**全部** `not_depicted`，评审自己的
summary 也写着「最该先改的是补充将画作转赠长辈的具体动作」，而修订当时只收到那条最轻的空间
断裂，于是只把「小木箱」换成了「高脚木凳」——**四条问题里最轻的那条被修了，最重的三条
根本没送到模型面前**。`candidateUnmigratedMechanisms` 因此把机制正文按 id 从顶层
`sourceMechanisms` 查回来一并送出：`mechanismCheck` 自己只有一个 id，光送 id 模型什么也做不了。

**接机制必须有拒绝出口，这是这一档能成立的前提。** 原片那条机制没被接住，**不等于这个命题
必须去接它**——一个刻意写成「不靠外部奖励、自己满足」的故事（V4 的 `emotionalPayoff` 原文就
明写「无外部奖励介入」），硬塞一个「获得表扬再转赠」的机制不是修订，是换了个故事。
所以提示词要求模型逐条判断，拒绝时**必须在 `changeSummary` 里写明理由**，不许假装接了、
也不许沉默跳过。这与「`verdict: drop` 只是一句话，不删候选」同规格：**评审的判断不是命令。**

**与「不要靠加戏」的冲突已解决，办法是提优先级而不是二选一。** 这两条一度会打架
（接机制通常要加动作），而两条硬约束互相矛盾时模型只会随机选一条——那是提示词自相矛盾，
不是模型的错。现在「不要往上堆」升为**铁律 4**，两类共用，只是宽严不同：第一类连换都不用换，
第二类允许换但**必须一换一**（先拿掉一个分量相当的），拿不掉就说明这个命题装不下，回到拒绝。

**同一次实测还补了一条提示词约束**：「换一个更好用的道具往往只是绕过问题」。09-10 那次修订
把小木箱换成高脚木凳，链条表面通了、故事一个字没变。提示词现在要求先问一句：这条链讲不通，
是因为工具不趁手，还是因为**这件事本来就不该这么办**。

**修法小节跟着问题走**：没有那一类问题就整段不出现。有修法没问题只会让模型去找活干——
这条是单元测试抓出来的，不是设计时想到的。

可写范围分三档，`src/story-candidate-revision.js` 里各有一份常量：

| | 字段 |
| --- | --- |
| **可写** | `storyOutline[].action` / `emotion` / `estimatedSeconds`、`keyDialogueDirections`、`newTask`、`environmentPressure`、`logline` |
| **派生或签发，出现即拒** | `keyChoice` / `climax` / `emotionalPayoff`、`transformationProof` |
| **冻结，逐字保留** | `id` / `title` / `oneLineHook` / `verticalFit` / `narrativeMode` / `characterSetup` / `keyChoiceBeat` / `climaxBeat`、每拍的 `beat` / `phase` / `dramaticFunction`、全部自我评价字段 |

`newTask` / `environmentPressure` 可写的依据是实测：一轮评审报出的三条断裂里**两条的根在任务设定**
（「寻找主人的目的被当场抵消」「任务目标是修好秋千而非做新秋千」），只改动作链改不掉。
`dramaticFunction` 冻结的理由不同——它是 `storyCandidateStructureSignature` 的输入，
让模型改它等于让它动 `validateVariantStructuralDivergence` 这个现有闸门。
`title` 冻结是刻意的：让人始终能在卡片上认出是同一个命题，也守住「修订」与「换一批」的界限。

**只覆盖、不增删**：模型按 `beat` 号定位，**只列真正改了的拍**（抄原文既没意义，也容易在抄的
过程中把措辞改掉——已删除的 3.0 台词补写实测过：让模型返回整条原文，它会把措辞整体换掉）。拍集合因此由构造保持不变，
`keyChoiceBeat` / `climaxBeat` 永远指得对。

四条闸门全是形状与字符串比较：`CANDIDATE_REVISION_SEALED_FIELD_PRESENT` /
`..._FROZEN_FIELD_PRESENT` / `..._OUT_OF_SCOPE` / `..._UNKNOWN_BEAT` / `..._DUPLICATE_BEAT` /
`..._BEAT_EMPTY` / `..._SUMMARY_MISSING`，外加一条 `CANDIDATE_REVISION_NO_CHANGE`——模型可以
合规地交回一份与原文逐字相同的修订，那不是格式错误，是没干活。

**服务端独占合并，并从头复验。** 顺序不能换：`assertOnlyCandidateRevisionFieldsChanged` 跑在
重新派生**之前**（那一刻三个投影还是原值，正好证明模型没绕过「派生字段不可写」），之后
`deriveStoryCandidateProjections` 才按新 action 重新派生，再走
`ensureOutputContract` + `ensureThemeVariantsMatchProfile`。**不传 upstream**——`source` 逐字未变，
重跑溯源核对是浪费；**固定角色边界照常验签并复验**，改动作链正是可能混进禁止特征的地方。
提示词只带**目标命题这一个**，不带同批其余命题、不带原片、不带评审的 verdict
（与「修订只带分镜、不带 fullStory」同源）。唯一与评审投影相反的一处：**`dramaticFunction` 要送**
——不能改但必须看得到，否则无从判断改完还成不成立。

**允许第一次做错**：走 coordinator，`maxProviderCalls: 2`，禁止第三次；两次都被拦时两次诊断都在。

**采纳的代价是整批的。** `themeVariants` 是**一份** Artifact，`variant:<id>` 依赖它，Full Story
再依赖 `variant:<id>`。所以签发新版本会**递归 stale 这一批全部命题的下游**，哪怕别的命题一个字
没改——digest 级联的必然结果，本版不改这个架构。浏览器采纳前照「换一批」的规格列出全部会失效的
下游并明确征求同意，文案写明「包括没有被修订的那些命题」。**推论：修订最省的用法是在选中命题
之前**，那时没有下游，代价为零。

**四条没有确定性兜底的，都要靠人在预览时看：**
0. **接机制那两个判断全在模型手里**：拒绝得对不对（是真的立意冲突，还是懒得改），
   以及声称「腾了位置」是不是真腾了。闸门只查形状，两条都判不了。本版**刻意不加台账**
   （理由见下面第 2 条），所以这两件事目前只有 `changeSummary` 的自述加人工核对。
1. **执行者反转**（已删除的分镜定向修订记过的形状，见 `docs/animation-plan-revision-实施计划.md`：「甲替乙做某事」被写成乙替甲）。
2. **一换一但复杂度暴涨**：本版**刻意不设动作数量台账**——已删除的分镜修订那套净预算是三次提示词加码失败
   之后才引入的，命题阶段没有对应实测，凭推断加闸门违反「不得顺手扩大范围」。改为并排展示
   原文与修订稿并数出动作链字数，先积累数据。**这是已知缺口**，因为 `docs/待解决项.md` 第 1 条
   （单场动作过载）的上游正是命题的动作密度。
3. **`dramaticFunction` 名义还在、实际已不成立**：提示词写了「保持每一拍的 dramaticFunction 真的
   成立」，但它是冻结字段、逐字未变，闸门查不出改完之后那个功能还在不在。


**⑨ 双证据、原片骨架对照与换皮闸门（2026-09-12）**。三处判定修正，全部在评审阶段。

**先记被证伪的四个想法，不要重做**（五组真实实验、约 60 次调用）：
①用 `citationCoverage`（LCS）确定性算表面相似度——六组 24 个候选跨度只有 **0.049**，
已知是「四个同一个故事」的那组只比最低的高 0.05。LCS 量的是字面重合，而换皮恰好换掉全部
字面、只留结构。那个函数的本职是「你引用的原片事实是不是真的」，**反过来用是误用，这条路走死了**。
②把 `storyEngine` 抽象成机制层——**它根本不进候选提示词**，当时观测到的差异来自改简报导致
`sourceDigest` 失效、角色边界重签，**归因错误已撤回**。
③Transfer Kernel（先规划四组机制再生成）——预规划组兑现率 80% vs 54%、与原片事件链重合
52.5 vs 40.0，而**盲评剧情质量 73.8 vs 85.6（六项全输）**：更听话 + 更像原片 + 故事更差。
顺序反了——自由写是「先有故事再贴标签」，预规划是「先有标签再造故事」，而模型面对明确清单会找
**最容易证明自己做到**的写法，那个写法就是原片那个桥段（一条机制五次兑现里四次写成同一个动作）。
**推论：`kernelFidelity` 这类「有没有照着做」的指标在系统性惩罚好故事，机制迁移不得做成生成侧硬约束。**
④拿掉候选提示词那 111 条否定式约束——四个候选当场塌成同一个故事，**那些约束不能删**。

**A. 双证据，但只对真正需要前因的机制。** `mechanismCheck` 的 `whereInCandidate` 拆成
`causeEvidence`（前因）与 `actionEvidence`（兑现动作）。依据是三条实测的「已兑现」证据全是
「第 5 拍把某物别到某人身上」——只有转移动作，没有一条指出那东西怎么成为她在意的、
她舍不舍得；按双证据重评，整组兑现率从 70.8% 掉到 54.2%。

**判据挂在共享清单上，不一刀切**：`sourceMechanism` 新增必填 `requiresCause`（boolean），
闸门只对标了 `true` 的机制生效——`verdict === "depicted"` 时 `causeEvidence` 必须非空，
诊断码 `CANDIDATE_REVIEW_EVIDENCE_INCOMPLETE`（`actionEvidence` 由 schema 保证非空）。
「会不会跑」「有没有陪着」这类机制本就不需要前因，对它们也要两条证据是在逼模型编一段。
**标记声明在清单上而不是逐候选的 check 里**：放在 check 里，模型想让哪个候选过，就对那个候选
写 `false`；放在清单上，改它等于对全批四个候选同时放水——与 ⑥ 的共享清单、
`variant-source-baseline` 的冻结目录同一个招式。

**接收方合不合格只看故事前面写没写出相应贡献，不看角色身份名称。** 提示词明写：搭档、同伴、
宠物、同龄人**一样可以是默默付出的那一方**；反过来，一个被写成长辈或照顾者的角色，
前面没写他付出过什么也不因为身份就算数；要点名是**哪一拍**写了，或者确实一拍都没写。
起因是同一批实测里有一条证据被否掉的理由是「接收方是并肩搭档，根本不是默默付出的关爱者」——
那是**按角色身份名称直接判错**，与 §2.12b 禁止的词表分类、与「普通植物被照料不构成角色身份」
是同一类错误。**这一条没有确定性兜底。**

**B. `sourceScaffoldOverlap`：候选各自与原片比，不是候选之间比。** 现有评审只比候选**之间**的
差异（`coherenceChecks`、`recommendedOrder`），**从来没比过候选与原片**——四个候选彼此完全
不同，仍然可能各自都在复刻原片，那是两个独立问题。实测：一组 12 个候选里 9 个的任务性质与
原片同类，而候选之间的重复检查一条都没报出来。

**判据是事件链，那五个维度只是辅助观察。** `eventChain`（schema 限定 2–6 条）逐条写
`sourceEvent` → `candidateEvent` → `beatIndexes` → `linkage`（`same` / `reordered` /
`different` / `absent`）：原片的关键事件、候选里对应的事件，以及两者的**因果接法与先后顺序
是否相同**。`taskType` / `midSection` / `rewardSource` / `rewardHandling` / `endingShape`
保留为辅助观察，但**每项都允许 `not_applicable`**——那五个字段是照着一部「做任务—获奖—处理
奖励」的参考片写的，遇到无任务、无奖励的生活片会逼模型乱填。提示词明写：任务同类、都在傍晚
收尾、都有两个人一起做事，**本身都不足以判换皮**；判据只有一条——两边是不是以近乎相同的方式
串成了同一条故事链。`score` 是 0–100 整数，**只看那条链**，换掉全部名词而保留同一条因果链
分数就应该很高。拍号合法性与 `mechanismChecks` / `coherenceChecks` **共用同一份** `checkBeats`。

**C. 换皮闸门只有分数一个条件，刻意没有机制兑现率前置。** `score >= 70` 且 `verdict === "pass"`
即失败，诊断码 `STORY_CANDIDATE_REVIEW_PASS_WITH_SCAFFOLD_COPY`，**纯整数比较、零语义**。
落地方案原写的是「兑现率 ≥ 2/3 **且** 分数 ≥ 70」，那个组合有个明确漏洞：候选照搬了原片事件链、
但情感前因没写好，机制兑现率反而低，于是从闸门底下走掉——**换皮程度越高越安全，方向正好反了**。
同一份计划里的 A 还让这个漏洞必然发生：双证据把实测兑现率从 70.8% 压到 54.2%，**已经低于 2/3**，
两条一起落地闸门就永远不会触发。

阈值来自 2026-09-11 单次盲测：把已知换皮的 4 个与正常的 4 个混在一起去掉标签，模型 **8/8 准确
分类**（换皮组 95、正常组 10–50），还主动聚成一组；三轮重复性也远好于 `verdict`（表面相似平均
极差 3.8，八个里六个三次完全相同，而 `verdict` 同一输入三次能从「2 pass/2 revise」翻到
「2 revise/2 drop」）。**但它只验证过「差距极大的两组之间」，没验证过差距小的候选**——中间地带
那个样本三次跳了 25 分。**所以它只能当分类器，不参与 `recommendedOrder`、不做排序依据。**
阈值**不是实证过的最优值**，真实回放攒够再调，**不得为了让某个候选通过而下调**（§5 第 1 条）。
判定只有一份：`SOURCE_SCAFFOLD_COPY_SCORE` 在 `public/story-review-metrics.js`，
提示词、校验器与浏览器摘要共用，**禁止任何一处再写字面量 70**。

**纯 shape 的检查只留在 schema**（枚举合法、`score` 是 0–100 整数、事件链 1–6 条）：
校验器里再写一遍就是第二份事实来源；schema 就是唯一且足够的闸门。

**事件链下界是 1，不是 2——这条是落地当天被真实调用打回来的。** 初版写 `minItems: 2`，
当天用一份**只有一个动作**的原片打了两次真实调用：两次的第一次尝试都老实写了**一条**事件链、
被 schema 拒掉；重试时模型**编了一件原片没有的事**（「原片动作结束」），并为了自洽把两条
链接全改成 `same`、分数从 20 抬到 85。**逼出来的那件事直接把判定从「完全不同」翻成「高度重合」。**
这与 `原片没有` sentinel 是同一条道理：**要求填满而不留出口就是在逼模型编造**，
而编出来的原片事实会一路污染下游判定。原片有几件关键事件**不可从我们这边唯一推导**，
本来就不该由 schema 裁决；「挑 3–5 件」留在提示词里，并明写「原片确实只有一两件事就只写
一两条，绝不许为了凑数编一件原片没有的事」。**那次调用的输入是占位候选，所以它只证明这个
失败形状存在，不构成任何关于判定质量的结论。**

**已知缺口，逐条如实记着**：①`requiresCause` 与骨架分**都是模型自报**，把标记全写成 `false`、
或压着分数打，都能整体绕过——与 `narrativeMode` 那条「校验只能数自报标签」同型；
②「前因写得对不对」「事件链读得对不对」都需要语义判断，**没有兜底**；
③**换皮闸门在 live 至今没有触发过**，与 `STORY_CANDIDATE_REVIEW_PASS_WITH_COHERENCE_BREAK`
同处境，只有单元测试证明有效——**触发之前不得声称它有效**。

**消费者面这次一起改了**（⑤⑥ 就是栽在这一面上）：浏览器渲染两格证据、清单上的「需要前因」
标记、骨架对照整块（事件链 + 五维 + 分数 + 越线提示）；`candidateReviewMetrics` 数出
`scaffoldCopies / scaffoldScored`，旧报告没有这一档时**整段不显示**——显示一个 0 会被读成
「查过了没换皮」。定向修订的 `candidateUnmigratedMechanisms` 同步改读 `actionEvidence`，
并把 `causeEvidence` 一并送进修订提示词（一条机制被判 `partially_depicted` 十有八九就是前因
没写，只送动作证据等于把「差在哪」那一半藏起来）；旧键留一个回退，因为评审报告只活在页面上，
**而页面不会因为服务端重启而刷新**。

**⑩ 升级为「选题终审编辑」：十一维评分、批次模板检查与简报冲突（2026-09-12）**。
评审此前只回答一个很窄的问题（机制迁移、动作链自洽、骨架换皮），现在同时回答：
**一个不了解创作背景的普通观众看完会不会继续看、能不能看懂、记不记得住角色、
结尾的情绪回报值不值得等。** 仍然只出报告，不进 lineage、不 stale、不阻断后续。

**A. 四个概念彻底分开，候选级 `verdict` 不再由模型自报。** 派生链：

```
11 维分数（模型）→ overallScore（加权）→ tier（五档）→ scoreBasedVerdict
                                                    → 取最严 → effectiveVerdict + verdictOverrideReasons[]
```

硬闸门三条：`coherenceChecks` 非空 → `coherence_break`；
`sourceScaffoldOverlap.score >= SOURCE_SCAFFOLD_COPY_SCORE` → `scaffold_copy`；
`dominantDefect.severity === "BLOCKER"` → `blocker_defect`（给模型一个显式的一票否决口，
**不必靠压分实现**）。**降级只改 `effectiveVerdict`，绝不回头改 `overallScore` 或 `tier`**——
用压低质量分来实现降级，会把「这故事其实很好，但有一处不能带进 Full Story 的问题」
压成「这故事不好」，两件事从此再也分不开。报告因此可以如实写成
**9.2 分 / 最高档，但因果断裂未清 → 不放行**。

**这条取代了 ⑤ 与 ⑨ 的两条 verdict 闸门。** `STORY_CANDIDATE_REVIEW_PASS_WITH_COHERENCE_BREAK`
与 `..._PASS_WITH_SCAFFOLD_COPY` 从「拒收整份报告」变成「派生时的降级理由」：
模型根本没有 verdict 可写错，该类失败**由构造消除**。
代价是这两个诊断码不再出现在 live——而它们本来就**从未在 live 触发过**。
`recommendedWinner` / `runnerUp` / `rejectOrRegenerate` 同理改为服务端从
`recommendedOrder` 与派生判定推出，杜绝「某候选判了淘汰、名单却是空的」这种自相矛盾。

**B. 十一个维度与权重（合计 1.00）在 `public/story-review-metrics.js` 一份，
提示词、校验器、浏览器共用**：`openingHook .10` / `causalLogic .10` / `protagonistAgency .08` /
`characterSpecificity .12` / `storySpecificity .10` / `originality .10` / `progression .10` /
`emotionalPayoff .10` / `visualMemorability .10` / `productionFeasibility .05` /
`dialogueAndNaturalness .05`。闸门只查齐全、无未知、无重复、分数在 0–10
（`CANDIDATE_REVIEW_DIMENSION_*`，判定照搬原分镜终审校验 `animation-plan-review-validation.js` 那段，该文件已随旧分镜删除）。

**这条与 §2.13（以及已删除的分镜终审）写进契约的结论正面冲突，是用户在看到数据后仍然明确选择的路线。**
那两处写死「不打总分、不设门槛」的依据是：剧情体检 13 份的综合分**全部挤在 7.8–8.3**、
中位 8.2，而 ChatGPT 给参考片本身也才 8.4；分镜终审（已删除）两个模型评同一份 Plan 总分只差 **0.06**，
而单个维度能差 **±1.0**。**候选阶段没有自己的数据**，所以先按写定的权重落地、再用真实回放判断。
落地后要量的东西写在 `docs/候选评审判定修正-落地方案-2026-09-12.md`：
`overallScore` 标准差与 tier 分布、各维度各自的标准差、每维与 `recommendedOrder` 的相关性、
winner 与 runnerUp 的平均分差、换模型重评的一致性。攒够 10–20 个四候选批次再判断；
**在那之前不要凭感觉调权重**，如果同样挤在窄带里，这条阈值就不该继续当选题依据。

**C. `dominantDefect` 定死枚举**：`type` = 十一个维度 id ∪ `brief_overconstraint` /
`template_convergence` / `none`；`severity` ∈ `BLOCKER | MAJOR | MINOR | NONE`。
定死是为了防漂移——同一个问题被写成 `weak_hook` / `hook_problem` / `poor_hook` 三种拼法之后，
跨批次统计就全废了。`none` 出口是有意留的：**不逼模型为了填字段硬找毛病**。

**D. `batchTemplateConvergence`（顶层）**：逐个评完之后必须把整批放在一起看，
检查它们是不是共用同一套问题结构、解决结构、萌点结构、情绪回报结构、高潮机制或人物关系公式。
**即使题材与道具各不相同，深层机制一致就要判 `converged: true`。** 它是**集合属性**，
所以放顶层——逐个看，四个都可以声称自己原创；只有横着看才会发现是同一个故事换了四套布景。
闸门是纯集合比较：判 true 就至少点名两个真实候选并写出机制，判 false 就不许点名任何候选。
注意与候选生成阶段的 `validateVariantStructuralDivergence` 是两件事：那条比的是
`dramaticFunction` 序列加三个派生投影的**字面签名**，这条比的是深层机制，签名不同也可能收敛。

**E. `briefAlignment` 单独输出，不进质量总分。** 一个高质量候选没执行简报的某条 `mustRetain`
时不自动扣分，先分清是「违反用户真正的硬约束」（FAIL）、「破坏受众定位或核心情绪」（WARN），
还是「只是用了比简报更自然的剧情引擎」（PASS + 在 `suggestBriefChange` 里**建议改简报**）。
顶层 `briefProblemsDetected` 记这一批暴露出的简报问题。**把合规算进总分就会让评审学成
「谁最像简报谁分高」，那整个终审编辑就废了。**

**F. `top3RevisionSuggestions`：REPLACE BEFORE ADD，且除 `remove` 外都必须写 `whyOnlyHere`。**
只对 `add` 强制是不够的——模板化不只发生在新增：「把结尾替换成奶奶摸摸头」是 `replace`，
照样是模板。只要提出正向创作方案，就必须说明它依赖这个故事已有的哪个角色、道具、动作或伏笔
（`CANDIDATE_REVIEW_SUGGESTION_WHY_MISSING`）。**闸门只查非空，答得对不对没有兜底。**

**G. 输入面新增三份，按允许清单投影**（`buildStoryCandidateReviewUpstream`）：
`creatorProfile`（硬事实）、`creativeBrief`（`storyEngine` / `recastTest` 两侧 /
`nonNegotiableExperience` / `reusableHighValueBeats` 四项）、`referenceAnalysis`
（只送 `retentionDrivers` 与 `dialogueStyle`——多送会喂出「越像参考片越好」的倾向）。
**`creativeBrief` 不是原片事实**：机制清单与骨架对照的基准仍然只有 `sourceScriptReconstruction`，
拿简报当基准等于给 §2.12b 那类上游虚构盖章。三份都可选，缺了不阻断评审。
候选投影另补送 `keyChoice` / `climax` / `emotionalPayoff`，措辞必须准确：
它们**由服务端从 `storyOutline` 按拍号确定性派生**，所以保证与动作链逐字一致、不是第二版剧情；
**但拍号是模型选的，「这一拍真的构成关键选择」仍要评审自己判断。**

**`creatorTasteProfile` 全项目零命中，本版不做。** 它不能并进 `creatorProfile`（恰好三字段
且整体进 `sourceDigest`，加字段会作废全局角色边界、要求重跑整条工作流，§2.5）；
v1 用 `vertical + constraints` 近似承担「创作目标」。真要独立口味档案，
正确做法是照「角色表情规则 / 剧情时长目标」那套**只进提示词、不写 Artifact、不进 digest** 单独加。

**H. 输出体积与截断，这次一起处理。** 4 个候选 × 11 维 = **44 条维度证据**，
每条写 200 字就是 8800 字起步。`storyCandidateReview` 因此在 `buildStageDefaults` 里
**单独把 `maxCompletionTokens` 抬到 32768**（只改这一档，
不碰全局默认）；提示词另给长度预算（evidence ≤80 字、suggestion ≤120 字、
收敛证据 ≤200 字），**刻意不做 schema `maxLength`**——超一个字就 fail closed 会白烧一次调用。
**截断走单独的重试分支**：`model-call-coordinator.js` 本来就在 `finishReason === "length"` 时抛
`MODEL_OUTPUT_TRUNCATED`，而原来的 `retryPrompt` 只认「有没有校验诊断」，
截断时没有诊断 → 原样重发 → 第二次照样写超。现在识别该码后要求压缩措辞、保留全部字段，
`retryTokenLimit` 顺带把上限抬 1.5 倍。预算仍是 2 次，禁止第三次。

**I. 首次真实回放暴露的三类漏判，当日补上（2026-09-12）**。
报告在 `docs/实验数据-2026-09-12/选题终审-首次真实回放-报告.md`。

- **`ownership_or_authority`**（新缺陷类型）：`causalLogic` 那一维现在必须另查一条世界规则——
  **角色修改、拿走、赠送、销毁或长期占有一件物品时，它有没有处置权、谁明确许可过**。
  这与物理成不成立是两回事（学校的东西拿回家、公共场所物品擅自改造、别人的东西转送第三人）。
  **这条至今没有被一个清晰的正面案例检验过**：两次回放都没触发，而那个案例本身是边界情况
  （候选自己写了「管理员说只能当废纸处理」，构成处置权的隐含释放）。
- **`setting_assumption`**（新缺陷类型，**确定性封顶 MAJOR**，诊断码
  `CANDIDATE_REVIEW_DEFECT_SEVERITY_CAP`）：问一句「这个候选是不是偷偷引入了一个上游从没
  建立过、但会明显改变观众对角色关系理解的背景事实」。典型是把固定搭档写成平时睡院子纸箱里——
  角色设定只说它是固定搭档，没规定它住哪儿。**封顶是政策决定不是推导**：它是候选自己加的设定，
  不是对已签发角色事实的违反，而 BLOCKER 在这里有机械后果（直接降级）。真致命的情况仍可换成
  别的类型判 BLOCKER。第二次回放立刻用上了（判在「奶奶突然出现在图书馆长椅上」）。
- **`physicalAssumptions`**（新数组，可为空）：物理机制**不许「可行 / 不可行」二选一**。
  三档 `established` / `conditional` / `unlikely`，后两档必须写出 `necessaryAssumptions`
  （材料干湿、摩擦力、承重、粘合强度、尺寸、位置……）与 `failureRisk`，闸门只查非空
  （`CANDIDATE_REVIEW_ASSUMPTION_INCOMPLETE`）。
  起因是实测把「下雨天用胶带把落叶贴在纸箱上防水」判成「物理上可行」并给 causalLogic 8 分；
  逼它改判「不可行」只是换个方向的过度自信，**真正缺的那一档是「换个条件就成立」**。
  **这条修复明确有效**：第二次回放四条机制判得都对，V3 那条翻转过来并顺带报出一处因果断裂。

**J. 跨包回放：`batchTemplateConvergence` 命中了一个带标准答案的已知正例（2026-09-12）。**
拿「身体拟物」那一批（泥坑企鹅滑行／人形晾衣杆／飞机翅膀／螺旋桨）回放，外部评审当时
直接写出过期望输出「角色通过把身体想象成工具或交通工具来解决日常问题，V1–V4」。
本阶段独立写出「放弃常规工具，将主角身体或配饰夸张地拟态为某种机械/动物工具
（企鹅/晾衣杆/飞机/螺旋桨），配合「嗷呜」拟声词来解决日常小困境」，四个候选全中，
并多找到一条对方没提的（四个都用同一个拟声词）。**这是目前最强的一次验证**：
为这个场景设计的字段在这个场景上独立复现了同一判断。同一次回放里四个候选全部 `drop`，
`recommendedWinner` 派生为空字符串——「全批淘汰」那条分支第一次在 live 走到。

**同一次回放暴露的两个问题，都不得当成已解决**：
①**简报判断方向在两个包之间完全相反**——包一说「放宽『外部奖励转赠长辈』」，
包二说「强制要求保留」，而后者与它自己抓到的收敛结论有张力（这批的病根是身体拟物模板，
不是丢了奖励转赠），也与已确认的判断相左。**`briefAlignment` / `briefProblemsDetected`
目前不稳，不得当成改简报的依据**，只能当线索由人判。
②**`recommendedOrder` 与派生总分不一致**：推荐先做 V1（6.83），而 V4 分更高（6.89）。
说明十一维加权分与模型的整体排名不是同一件事。**本版刻意不为此加闸门**——两者都由模型给，
强行对齐只会掩盖分歧；但它是「加权分到底在测什么」的直接证据，要进那批统计数据。

**K. 抖动测量：同契约、同输入，两个包各 3 次（2026-09-12，共约 ¥4.6）。**
数据在 `docs/实验数据-2026-09-12/抖动回放/`。它回答了三个此前悬着的问题：

1. **「分数收窄是这次改动造成的吗」→ 不成立，撤回该担心。** 同契约三次的批内极差本身就在
   **1.33 / 2.06 / 1.72** 之间浮动，而旧契约那次是 2.72——差距落在噪声量级内。
   **不要为此回头调权重或删掉物理审视。**
2. **加权分能可靠分出「最好」与「最差」，分不出中间次序。** 有真实差异的那个包里，
   最佳候选三次全排第一、分数 **sd 仅 0.09**（8.06–8.29），最差候选稳定垫底（sd 0.21）；
   而中间两个 sd 0.45–0.46，三次排序各不相同。四个同模板的那个包里排序完全是噪声
   （三次三样，`recommendedWinner` 两次为空一次有值）——这与「没有真实差异可分」一致，
   不是判定失效。**因此 `recommendedOrder` 的第一名可用，中段次序不可用。**
3. **`briefAlignment` 明确不可用**：同一份输入、同一个候选，三次给出互相矛盾的合规判定
   （V1 与 V2 的 PASS/WARN 直接对调过；另一个包三次 WARN×4、WARN×4、PASS×4），
   再加上跨包那次方向相反的改简报建议。**只能当线索给人看，不得当成任何自动依据。**

**同一轮里重试路径第一次在 live 触发并成功**：一次输出把 `briefProblemsDetected[0]`
写成对象、被 schema 拦下，带诊断重做一次即通过（该次 ¥1.31）。根因是输出模板里那个字段是
**空数组、没有元素示例**——与已删除的分镜终审 `shotEvaluations[].issues` 栽的是同一跤，已补非空示例并加测试锁住。

**改动本身的代价（现已知无法归因于改动）**：第二次回放十一维里九维极差变小、首选从
8.70（pass）掉到 8.06（revise），且看得出具体路径（V2 的 `productionFeasibility` 9→7
恰对应它那条被判 `conditional` 的玻璃罐机制）。抖动数据显示这些都在同契约的自然波动范围内。

**L. 抖动数据到手后的三处定型（2026-09-12）。**

**① 两个「谁更好」的系统拆开命名，都不删、也不强制对齐。**
`recommendedOrder` 改名为 **`holisticPreferenceOrder`**（模型看完之后凭整体判断给的顺序，
仍由模型产出、仍走排列校验），另加**服务端派生**的 **`scoreOrder`**（十一维加权分从高到低，
同分时按原顺序，保证可复算）。**`recommendedWinner` / `runnerUp` / `rejectOrRegenerate`
现在从 `scoreOrder` 派生**，不再从模型那份取。
依据是抖动数据：加权分**能可靠分出最好与最差**（最佳候选 3/3 排第一、sd 0.09，最差稳定垫底），
**分不出中间次序**（中段 sd 0.45–0.46，三次排序各不相同）——而 winner 只取第一名，
正好落在它可靠的那一段。**两份顺序不一致是有价值的观察，不是要消除的错误**
（实测一次回放里模型推荐先做 V1 6.83，而 V4 6.89 分更高）；提示词明确告诉模型
不必与评分一致、**不要为了看起来一致而回头改分数或改顺序**，浏览器在不一致时直接点出来。
**不必去修「中段排序不稳」**：两个水平接近的创意本来就存在审美随机性。

**② `briefAlignment` 正式降级为编辑参考信息，完全隔离。**
它继续输出 `briefAlignment` / `briefProblemsDetected` / `suggestBriefChange`，但
**不参与分数、不参与 tier、不参与 verdict、不自动改简报、不作为定向修订的强制任务**，
只展示给人看。依据是抖动数据：同一份输入、同一个候选三次回放，PASS / WARN 互相翻转过；
跨包时改简报的方向甚至完全相反（一个包说放宽「外部奖励→转赠长辈」，另一个说强制保留），
而后者与已确认的创作方向相左。提示词与页面都写明这一点，并有测试锁住
「改 `briefAlignment` 不改变任何派生结果」。**这个模块不删，但必须隔离。**

**③ `physicalAssumptions` 新增 `literalDependency`：`required` / `optional` / `make_believe`。**
它与 `confidence` 是**两个正交的轴**——`confidence` 回答「现实里成不成立」，
这一项回答「**故事需不需要它真的成立**」。
起因是《罐装阳光》：把阳光装进玻璃罐在物理上当然 `unlikely`，但剧情从没要求它真成立，
而实测该候选的 `productionFeasibility` 9→7、`causalLogic` 9→8，
说明模型很可能把「不是现实物理」本身当成了质量问题——**那会把童真想象误杀**。
提示词因此写死：**扣分只针对 `required` 且 confidence 不好的那些**；
`make_believe` 的机制**不得因为现实里做不到就扣 `productionFeasibility` 或 `causalLogic`**，
它唯一要提醒的是镜头别把它拍成实的（例如玻璃罐内部真的凭空发光），这句写进 `failureRisk`。
**没有新增闸门**——「有没有照着这条扣分」需要语义判断，加不了确定性兜底。

**M. 回应型台词：先问它在回应什么（2026-09-18）。** 数据见
`docs/story-review-dialogue-response-ab-2026-09-18.md`。起因是《蒲扇下的毛豆游戏》第 5 拍
「剥了一个最大的喂进奶奶嘴里，清晰地说了一句「谢谢」」——**付出的一方自己道谢**。
五次模型输出对白维度全部 9–9.5，其中两次的理由直接就是「符合简单人话设定」「符合角色限制」，
展开前体检的 `keepThis` 还要求保留它：creatorProfile 作为硬事实送进来，「会说谢谢」被读成
合规加分，而第 11 维原来只问「对白像不像这个角色会说的话」。

现在第 11 维先问「它回应的是观众刚看见的哪个动作、刚听见的哪句话」
「**观众能不能不靠猜就说出他在谢什么**」，写明「合乎说话限制只是底线，不是加分理由」；
`contradiction` 补上「台词与同一拍动作方向相反」这一形状（抽象写法，不含具体名词，同 ⑤ 的举例纪律）。
报进 `coherenceChecks` 即派生 `coherence_break`，展开前体检沿用现有路由送进 root 修订，
**路由与闸门代码逐字未改**。

**只做到了一半，落地时用户看过数据明确接受**：事前登记要求毛豆 2/2 进因果断裂，实测 1/2
（另一次看出来了——「观众需猜测是谢烹饪还是谢陪伴」——却只扣分没升级）；新正例信箱、风铃各 2/2，
**理由只写在候选括号里的录音笔 0/2**（评审读得到括号，观众读不到）；有效反例 0 误报。
漏掉的由剧情体检 `dialogue_logic` 兜住（毛豆 3/3，见 §2.13）。端到端：生产 root 修订收到这条断裂后
把「谢谢」改成「奶奶吃」，只动这一处。第一版只问「方向对不对」，模型会替它找理由
（「回应了奶奶煮豆子的**隐性付出**」），**不要退回那个问法**。判得对不对没有确定性兜底。

**已知缺口**：①分数打得准不准、模板收敛判得对不对、简报冲突成不成立、`whyOnlyHere`
答得成不成立，**全是语义判断，没有兜底**——闸门只保证自报的数字与标签之间不打架；
②十一维评分本身是本次最大的未验证假设（见 B）；
③把评审拆成「盲评质量」+「简报对齐」两次调用是**明确不做**的后续选项，
等真的观测到「看了简报之后评分被锚定」再拆，**不要靠往提示词里堆「不要被污染」来救**。
④修订那条路径按严格 schema 校验传入的报告，所以**旧形状的报告会被 400 拒掉**
（页面不会因服务端重启而刷新，这种情况真实存在）——重新体检一次即可，拒得是诚实的。

### 2.13 剧情体检 = FullStory 终审编辑（`story-quality-review/2.0`，2026-09-18）

Full Story 生成之后的**独立验收，只出报告**：不修改剧情、不签发 Artifact、不进 lineage、不参与派生、不 stale 任何东西、**不阻断后续 Animation Plan**。与 `boundaryWarning` 同规格，纯展示；刷新页面即失（有意不持久化）。手动触发，`POST /api/story-quality-review`。它在三层评审里的位置：候选对照评审选哪个故事，**这一档查选中的故事有没有被展开坏**，4.0 自主分镜自带的审阅查写好的故事有没有被镜头实现坏。

**两次顺序调用，第一次看不到候选。** 这不是设计偏好，是 2026-09-18 五轮离线 A/B（约 60 次真实调用，数据在 `~/Downloads/fullStory-review-upgrade-ab-2026-09-18/`）实测出来的：

1. **编辑诊断**（`storyQualityEditorialPrompt`）—— 输入只有 fullStory 与用户的固定角色设定，**不含候选**，输出十类 `issues`。
2. **承诺核对**（`storyQualityPromisePrompt`）—— 输入候选 + fullStory，只输出 `checks`，不输出 issues。

把两件事放进同一次调用时，被漏判的那句话**每次都被同一次调用引用成「承诺已兑现」的证据**：风铃的手段-目的冲突 1/2、阶梯餐厅的物理冲突 0/2，而两处缺陷都写在候选原文里。拆开之后手段-目的冲突升到 2/2，`missing_reference_state` 从 **0/36 升到 2/2** 且对已修好的版本 **0/2**。与 §2.12b ⑥「共享机制清单先于候选产出」、展开前承诺核对拆两次调用是同一个招式。

**1.0 的两张覆盖表已删除，各有实测依据。** `sceneFunctionChecks`（逐场核对 `dramaticFunction`）被证明是**重言式**——它查「声称的事画面里有没有」，而当声称本身很弱时这个检查恒为真：实测六场全判 `depicted`，同时漏掉人工读出的四个真问题。`retentionChecks` 的对象 `retentionPlan` 在 `full_story/1.1` 里**根本已经不存在**，校验器一直在核对一个空数组，而测试之所以全绿是因为它喂的是 legacy mock。**代价必须记着：2.0 没有「模型逐场看过」这个确定性覆盖属性。**

**服务端派生，模型不写**：`promisePreservation.status` 由逐条 status 算出（任一 `MISSING`/`CONTRADICTED` → `FAIL`，任一 `WEAKENED` → `WARN`，否则 `PASS`），纯枚举计数、零语义，与 §2.12b ⑩A 同规格。

**`checks[].source` 是枚举数组，不是自由文本**（`PROMISE_SOURCE_FIELDS`，`public/story-review-metrics.js` 一份，提示词、schema、校验器、浏览器共用，测试断言 schema 的 enum 与它逐项相等）。依据：实测模型写出过 `source: "characterSetup / 完整剧情 characterBible"`——拿剧情自己当承诺来源，就成了自己声明、自己证明。候选与固定角色设定提供「应当保留什么」，剧情提供「实际写出了什么」，后者只能出现在 `evidence` 里。**结构上消除比靠措辞可靠**：限成枚举之后剧情自己的字段写不进来。

**台词分三档：措辞不是承诺，台词交代的事实是，表演形式约定本身就是承诺。** 依据不是新发明的——`fullStoryPrompt` 逐字写着「不能因少写台词丢失剧情前提」，生成侧本来就是「可以不用那句话、但不能丢那个前提」，评审侧按同一条判才自洽。三版实测：没有这一段时该类误报 8/10；一刀切成「台词一律不算承诺」误报清零、但**把「事实也跟着丢了」一起豁免了**；拆成三档之后同一条承诺在原稿判 `PRESERVED`、在只删了两句载体的 C 稿判 `MISSING`（各 2/2）。

**编辑诊断必须先分三档再报**：明确矛盾 / 信息不足 / 可选优化，**只有第一档能判 MAJOR 或 BLOCKER**。外加三条红线：存在不额外增加关键设定的合理解释就不得判「物理上不可能」；不得先补一个剧情没给的不利条件再据此定罪；`evidence` 必须是原文、不得把概括当引用。实测效果是同样 10 条观察里 **MAJOR 从 7 降到 2**，四条被点名的误报逐条消失——**不是发现得更少，是分类更准**。

**第十类 `dialogue_logic`：台词在回应什么（2026-09-18，数据见 `docs/story-review-dialogue-response-ab-2026-09-18.md`）。** 逐句问台词回应的是观众刚看见的哪个动作、刚听见的哪句话，说话人凭什么知道话里的事；回应型台词（道谢、道歉、夸奖、答应）再问「**观众能不能不靠猜就说出他在谢什么**」——要猜就是接不上，没演出来的「隐性付出」「平时照顾」不能替它圆，**台词符合语言限制、或是角色表里登记的招牌动作，只说明能说、不说明该说**。它与 `fullStoryPrompt` 早就有的两问（「此刻为什么对这个对象说」「凭什么已经知道」）一一对应——**此前生成侧有、评审侧没有**。起因同 §2.12b ⑩M：毛豆结尾那句「谢谢」，旧编辑诊断 0/1，第一版（只问方向）0/2——剧情自己的角色表把「双手捧脸颊表达感谢」登记成了招牌动作，评审读成「严格符合设定」。第二版毛豆 2/2（落地后开发服务器上再跑 1/1）、新正例 8/8（旧提示词 2/4 且都只判 MINOR），12 次反例里方向正确的道谢 0 次被报；另报出一条「画面是竹匾、台词说篮子」，确有其事但判成 MAJOR 偏重。**第二版比第一版严**：边界样本「递画谢刚当过模特的对方」也被判接不上。端到端：体检报出后交给「按问题修改」，它在喂完之后补半句「奶奶笑着也剥了一颗喂进小白子嘴里」再道谢，两条候选承诺都保住、签发校验通过。**判得对不对、判多重都没有确定性兜底**；5 份正例里毛豆是设计样本，过线只说明在这批样本上不再漏。新类型的枚举、标签、schema 与提示词清单由测试锁住逐项对齐。

**允许第一次做错**：两次调用各自走 `modelCallCoordinator.runJson`、`maxProviderCalls: 2`、**禁止第三次**；重试只发校验器数出来的诊断、不把失败的报告发回去；`metadata.storyQualityReview` 如实上报 provider/model/调用次数/每一次被拦的诊断，**拦过一次浏览器就必须显示出来**。走 coordinator 拿不到 `generateValidatedJson` 自带的 recorder，所以**必须自己接 `attemptObserver`**，不接就静默不写侧车。

**`evidenceInCandidate` 只展示，绝不当闸门。** 服务端按原 3.0 台词闸门（已删除）同一口径——最长连续逐字命中——算出 `evidenceRun`（`longestCommonRun` 与 `normalizeDialogueChars` 已提取为 `src/validation.js` 的导出函数共享，**不得再写第二份**），但**不设阈值**：实测同一个道具在两个样本上的命中长度落在 7/8 与 15，只因为展开时多插了两处修饰词；更根本的是它**分不开真假阳性**——真问题（台阶，13/17）与误报（竹席，15/15）都写在候选里。

**四条已知缺口，不得宣称已解决**：①失去逐场覆盖保证（见上）。②三档严重度、「事实有没有被别的方式承载」、`type` 归属都**没有确定性兜底**，而且实测判断会**朝过严的方向抖**——同一条事实在原稿判 `PRESERVED`、在只删了别处两句的 C 稿翻成 `MISSING`，而那两个事实剧情里是有的。③**`type` 归属不稳**：同一缺陷一次被归 `setup_or_provenance`、一次被归 `physical_or_world_logic`（提示词逐字未变），**不得按 `type` 做统计或做闸门**。④**五轮全部跑在同一批开发回归集上，至今没有任何全新盲样本**，所有「全过」都是偏乐观的 in-sample 上界估计。

**明确不做，三条都有实测依据**：①**不打总分、不设门槛**——实测 13 份的模型综合分挤在 7.8–8.3、中位 8.2，ChatGPT 给参考片也才 8.4，此刻画任何线都是拍脑袋；可比对的数字改由 `public/story-review-metrics.js` 从逐条判定里**数出来**（承诺没守住数、三档硬伤数），跨故事直接可比、不随措辞漂。②**不自动改剧情**——实测「评审→重写」单轮平均只涨 +0.17（6 组对照，落在评分者噪声 MAD 0.45 内），且 40% 撞契约硬失败；`optionalSuggestion` 是 advisory，**服务端不得自动写回 fullStory**，浏览器必须标明「实测改法会有方向搞反的情况」（2026-09-18 起有用户逐条勾选、看过逐字对照才签发的「按问题修改」，见本节末尾，它是局部替换不是重写，服务端仍然不自动写回）。③**不阻断生产**——现有闸门全是确定性的，模型意见当硬闸门是另一回事，§2.8 明写「用户明确肯定/否定 > 已签发模型推断」。

**评审模型的已知偏差**：默认沿用剧情阶段的 provider，也就是写这份剧情的那个模型，自己批自己会偏松（实测同一份剧情自评「AI 可执行性 8.0 / 物理可信度 8.0」，外部模型给 6.8 / 6.8）。本来要默认换一家，但同一批 10 份实测下来现有备选都不胜任：`mimo-v2.5-pro` 7/10 成功且太松（2/62 处 vs 千问 13/91 处），`deepseek-v4-flash` 5/10、反复产不出严格 JSON，`deepseek-v4-pro` 连接中断。一个查不出问题的评审比偏松的评审更没用，稳定性也是硬要求。**先用能干活的那个并如实记下偏差，不靠静默降级掩盖**；它是纯文本阶段（不在 `requiresMediaModel` 里），可按阶段 override 换任意一家。

**按问题修改（`story-quality-repair/1.0`，2026-09-18）**。用户在体检报告里勾选条目（引用号 `I1…`/`P1…` 由 `storyQualityRepairableItems` 按位置编，浏览器与服务端共用一份），`POST /api/story-quality-repair` 另起**一次**调用写局部修改。**只出修订稿，不签发任何东西**；采纳时浏览器走既有 fullStory 签发（依赖清单与生成剧情共用 `fullStoryDependencyIds`），递归 stale 该变体的镜头计划与媒体。只支持 `full_story/1.1`。

**体检不动，修改另起调用且看得见候选——与编辑诊断刻意相反。** 依据是两轮真实测试（`docs/story-quality-repair-ab-2026-09-18.md`）：让编辑诊断顺手附修改时执行与校验 30/30、修好率 81%，但**打上的 32 条里 4 条把候选承诺改弱或改坏**，另 1 条删成「幽灵角色」——编辑诊断看不到候选正是它诊断准的原因，也正是它改坏承诺的原因。改成独立调用（候选 + 「现在守住的承诺」清单）后同一批问题退化 4 → 1、修好率 85%、执行与校验 26/26，19% 的条目选择不改。

模型只写 `{sceneId, field, find, replace}`，**原文由服务端逐字替换**（`src/story-quality-repair.js`）：`field` 只能是 `visibleAction`/`shotAndSound`/`dialogue`；一条 ≤3 处且原子执行；`find` 在该场该字段**恰好出现一次**，否则拒、不猜；台词「整句原文 + 空替换」= 删句；**不得让出镜角色从本场动作与对白里消失**（`STORY_REPAIR_REMOVES_ON_SCREEN_CHARACTER`，增删出镜角色要改 `characters`）。逐条合并，每一条采用前重跑**与 `createFullStory` 同一条**签发校验链（`validateFullStoryForSigning`，一份定义两处调用），过不了只拒这一条；`assertOnlyStoryRepairFieldsChanged` 自证可写字段之外逐字节不变。

**结构错（条数、引用号顺序、字段、`note` 缺失）带诊断重试一次、禁止第三次；单条执行不了只拒那一条，不整份重做。** 「不改」是合法出口，必须写 `note`。走 coordinator，自己接 `attemptObserver`（scope `storyQualityRepair`）。

**没有确定性兜底，页面必须摆在采纳按钮前**：①删的是不是候选承诺过的细节——唯一那次退化是**明知故犯**（承诺就在清单里，为解一条 MAJOR 节奏问题删了细节，`note` 如实写了）；②执行者有没有被调换；③同一问题两次决定会抖。按字面比对「删掉的字在不在候选里」会被常用词淹没，与已证伪的 `evidenceInCandidate` 同类，**不做**。**毛病出在候选本身时它会拒改**，要回到候选层（展开前体检 / 命题定向修订）解决，本版不提供「强制改」出口。样本 5 份（1 份盲样本），全过也是偏乐观的上界。首次生产路径真实调用：5 条里 3 条因候选冲突拒改、1 条写进本场没登记的角色被签发校验拦下、1 条改成并签发。

### 2.7 模型 provider 边界

工作流 LLM provider：**Qwen / MiMo / DeepSeek / Claude**。

**文本客户端流式传输（Qwen 2026-09-05；MiMo 2026-09-22）**：Qwen 与 MiMo 对全部模型发送 `stream: true`，响应共用 `src/sse-stream.js`。Qwen 额外发送 `stream_options: { include_usage: true }`；MiMo 官方接口直接在 SSE 尾块返回 usage，实测无需该未文档化参数。MiMo 的模型、thinking、JSON 模式、媒体内容和原有输出/媒体修复预算不变；成功与断流均先记实际收到的结构化用量，再做取消/冻结检查；推理与正文分离，每 10 秒最多一次 Durable 心跳，不完整流绝不作为结果提交，也不降级非流式。HTTP 错误仍读取普通错误体。DeepSeek 本次未改，仍为非流式。页面仍只展示已完成并校验的业务结果。Animation Plan 输出日志并行读取响应 clone，结束前不阻塞客户端接收 SSE；日志只投影正文与 usage，断流不标通过。验收见 `docs/mimo-streaming-2026-09-22.md`。

**单次请求的思考开关（2026-10-09）**：三家文本客户端的 `requestCompletion` 新增可选 `thinking: "enabled" | "disabled"`（`src/thinking-override.js`），只有导演助手会传，用来在全局开着思考时让一条对话几秒出结果。**不传时请求体逐字不变**（`test/text-client-thinking-override.test.js` 用改动前算出的金标准锁住，含键顺序）。千问的 GLM-5.3 关不掉思考，要求关闭时客户端抛带码的 `ModelResponseError`（`MODEL_THINKING_UNSUPPORTED`；不用 TypeError，协调器会把它当成网络故障重试），导演助手在调用之前先给出 400，不静默照开。

依据是 debug 侧车的实测：非流式长请求会在约 306 秒被上游掐断。kimi-k3 与 qwen3.8-max-0902 各两次，耗时 306503 / 306696 / 306704 / 306861 ms，浮动仅 358ms、**跨两个不同模型**——是确定性的固定超时，不是网络抖动；四次全部 `usage: null`、`finishReason: ""`、零字节输出。而全部成功调用 ≤ **234 秒**（最慢是 qwen3.7-max 的 variants，14321 completion tokens），余量只剩 72 秒。**悬崖在传输层不在模型**，所以不维护按模型的清单——那是治标，换个更长的 prompt 就会再撞上。

**根因只定位到一半，如实记录**：已排除我们自己的 fetch timeout（`QWEN_REQUEST_TIMEOUT_MS=900000`）；也已排除本地代理（`127.0.0.1:7892`）的隧道空闲超时——实测纯 CONNECT 与 CONNECT+TLS 两条隧道静默 **600 秒以上仍然存活**。dashscope 固有往返开销实测 1.9–4.2 秒，与「上游约 300 秒响应超时 + 建连开销」一致，但**具体是哪一层未能确定**（区分需要向 dashscope 发真实长请求，会计费）。这不影响结论：只要超时判据是「长时间没有数据」，流式就是对症的。

约束：

- **流不完整必须失败，绝不返回半截内容。** 读到流结束但既没有 `[DONE]` 也没有任何 `finish_reason` 时抛 `MODEL_STREAM_INCOMPLETE`。返回半截内容会让残缺 JSON 被下游报成「JSON 格式错误」，把传输问题伪装成模型输出问题。
- 该错误码在 `classifyAttemptError` 里**必须单独分类**为 `category: "transport"` + `retryable: true`。不单独分类会落到 `ModelResponseError` 的兜底分支（`status=0` → `protocol` 且 `retryable: false`），把可重试的网络中断变成不可重试的协议错误。
- **禁止非流式自动回退。** 流式失败就如实报错——自动降级是第五节第 4 条的「失败时返回默认值」。
- **流式请求只判空闲，不设总时长（2026-09-23）。** Qwen 与 MiMo 从发出请求起，**连续** `streamIdleTimeoutMs`（`QWEN_STREAM_IDLE_TIMEOUT_MS` / `MIMO_STREAM_IDLE_TIMEOUT_MS`，默认 120 秒）没有收到任何东西才中断；等响应头也按这个判，响应头、正文、`reasoning_content`、SSE 心跳注释都算「有数据」。`requestTimeoutMs`（全局与按阶段覆盖）对这两家**不再生效**，只约束非流式的 DeepSeek——它等待期间本来就没有数据，区分不了「在算」与「挂了」。依据是 2026-09-22 MiMo 候选阶段：流一直活着、已收到 6929 个推理数据块，仍在 900 秒整被 `AbortSignal.timeout` 切断。生成总长度已由 max tokens 封顶，不需要墙钟再兜一次。等响应头超时仍是 `TimeoutError`（`MODEL_TIMEOUT`）；读流途中超时报 `MODEL_STREAM_IDLE_TIMEOUT`，与 `MODEL_STREAM_ABORTED` 同为可重试的 transport。计时器只有一份，在 `src/stream-idle-timeout.js`。Durable watchdog 在调用前按「空闲超时 + 120 秒宽限」排期（不少于 300 秒无进展窗口），读流期间每 10 秒心跳续期。
- **输出上限放到实测最大值，死循环改由边收边查截停（2026-09-24，取代 09-23 的「统一默认 32768、调大而不取消」）。** MiMo 全局、剧情、动画默认 131072（页面提供的 5 个型号 v2.5、v2.5-pro、v2.6-flash、v2.6-pro、v2.6-pro-ultraspeed 用极小请求实测全部接受，v2.6-pro 不带该参数时默认也是它），Qwen 全局与各阶段默认 65536（09-23 实测接受）；DeepSeek 非流式、中途看不到内容，仍是 32768。数值与依据只有一份，在 `src/output-token-ceilings.js`。09-23 那条的理由是「上限是模型陷入重复输出时唯一的刹车」，现在刹车换成了下一条的逐字重复检测，上限只剩「不重复但极长」这一种情况的兜底。起因：09-23 回放里 MiMo 开思考跑候选推理了 2.9 万 token 被 32768 截断、整次作废，那不是死循环，是本来就长。MiMo 的上限包含推理 token，千问看起来不含（未对照官方文档）。**重试抬额度一律「只抬不降、不超上限」**（`growOutputTokenLimit`）：此前 MiMo 客户端与 coordinator 的重试把结果夹在 32768，默认一抬高，重试反而会把上限压回去；请求里本来没写上限时重试也保持不写，让客户端默认生效（旧逻辑会把它变成 12288）。coordinator 不知道供应商是谁，只抬到三家都实测接受的 65536。
  - **例外：参考片分析单独默认 16384（2026-10-05）**：Qwen 与 MiMo 共用 `ANALYSIS_OUTPUT_TOKEN_DEFAULT`（`src/output-token-ceilings.js`），不跟随全局上限，`QWEN_ANALYSIS_MAX_COMPLETION_TOKENS` / `MIMO_ANALYSIS_MAX_COMPLETION_TOKENS` 可调。本机 20 次真实分析只输出 2854–6929 token；10-05 一次 `mimo-v2.6-pro` 在 65536 下写了 18.3 万字、742 秒后才截断失败，不是逐字重复，复读检测抓不到。分析走 `generateValidatedJson`（`jsonRetryAttempts: 0`），截断不重试，所以这是单次调用的硬上限。
  - **按阶段换供应商时，上限取那一家自己的阶段配置（2026-10-05，用户选定）**：`buildStageDefaults` 用同一张阶段表（`stageDefaultsFor`）给 Qwen/MiMo/DeepSeek 各算一次，`src/stage-token-caps.js` 挂成 `maxCompletionTokensByProvider`，`resolveStage` 按「显式覆盖 > 实际供应商自己的阶段上限 > 默认值」取（任务快照同一函数）。此前浏览器按阶段只发 `{provider, model}`，换成 DeepSeek 实际收到 65536/131072、换成 MiMo 被压到 65536。代价：换成 MiMo 的阶段上限从 65536 抬到 131072，失控输出最坏多跑一倍时间。CLI 与测试不带该映射，行为不变。
- **流式输出陷入逐字重复时主动中断（2026-09-24）。** 共用的 `readSseCompletion` 对正文与推理各自每新增 1000 字检查一次最后 2000 字：末尾一段不超过 80 字符的单元首尾相接重复、连续覆盖不少于 60%，就关掉连接（`reader.cancel`，别让供应商继续吐、继续计费），抛 `MODEL_OUTPUT_DEGENERATE`，消息写明是正文还是推理、重复单元与次数；**绝不返回半截内容**。判定只有一份，在 `src/output-degeneration.js`，只看形状、不看内容好坏，不引入第二个模型。两个客户端都必须在「中途断开 → `MODEL_STREAM_ABORTED`」分支**之前**识别它，否则主动叫停的死循环会被当成网络中断。`classifyAttemptError` 归为 `category: "degeneration"`、`retryable: true`，与截断同口径：只在各阶段已有的重试预算内再试，不新增重试路径，截断专用的「要求压缩、抬额度」不对它生效。离线验证（`scripts/output-degeneration-replay.mjs`，扫 debug 全部 model-output）：08-30 那 12 份陷入重复的完整剧情 12/12 命中，而且都在读到第 2000 字时就判出（那批在约 490 字处就开始打转）；2184 份正常结束的输出误报 0。**它抓不到**：不逐字重复的「越想越长」、换着措辞兜圈子；推理流从来没有落盘，手里没有推理陷入循环的样本，对推理流是否有效没有验证过，那一侧仍靠上限兜底。死循环没法在真实模型上故意触发，这一路只有单元测试与离线回放证明有效。依据与回放见 `docs/output-degeneration-2026-09-24.md`。
- **截断必须在解析 JSON 之前判定（2026-09-23）。** `finish_reason === "length"` 时三家 client 的 `generateJson` 一律抛 `MODEL_OUTPUT_TRUNCATED`（`assertCompletionNotTruncated`，`src/mimo-client.js` 一份），消息写出截断前的正文字数与 completion token 数。此前只有 Qwen 判了，MiMo 与 DeepSeek 把截断报成「未返回严格 JSON」：实测 MiMo 候选阶段 16384 额度全部用在推理上、正文 0 字，用户看到的却是 JSON 格式错误。
- **内容审核拦截同样在解析 JSON 之前判定，且不自动重试（2026-09-23）。** `finish_reason === "content_filter"` 时三家 client 的 `generateJson` 与 `ModelCallCoordinator` 一律抛 `MODEL_CONTENT_FILTERED`（`assertCompletionNotContentFiltered`，`src/mimo-client.js` 一份），`classifyAttemptError` 归为 `category: "content-filter"`、`retryable: false`；client 内的 JSON 内容重试循环也不会碰它（判定放在 try 之外）。消息写明被审核拦截、已输出多少 token、供应商原文，并说明「审核结果不稳定，同一提示词重试常能通过；系统不会自动重试」。实测 MiMo 候选阶段推理 10534 token 后被拦，正文只有「The request was rejected because it was considered high risk」，此前被报成「未返回严格 JSON」并按可重试处理——那等于在第三方安全闸门上「问到放行为止」，与 §2.6 视频审核 `1027` 同一原则：是否再跑由用户显式决定。
- **`terminated` 的包装判据是「收到过任何数据块」，不是「收到过正文」（2026-09-07）。** 连接中途被切断时 `qwen-client` 把它包装成可重试的 `MODEL_STREAM_ABORTED`，判据原为 `partialContentLength > 0`。但下一条明写 `reasoning_content` 单独收集、不算正文，而 qwen3.8-max 实测 **82% 的 completion token 是推理**（`reasoning_tokens` 23449 / `completion_tokens` 28466）——推理期断线时正文长度仍是 0，裸 `TypeError` 漏出包装、一路冒到 HTTP 层变成**不可重试的 500**。实测两次（已删除的）分镜终审失败（158 秒、649 秒）都是这个形状：流一直活着、模型一直在推理，只是还没吐正文。判据改为 `partialChunks > 0`，`classifyAttemptError` 逐字未改。**只改包装条件，不改「流不完整必须失败」的结论。** Qwen 与 MiMo（2026-09-22 起）都适用，只有非流式的 DeepSeek 不涉及。
- `delta.reasoning_content` 单独收集，**绝不混进正文**；`usage` 只在最后一个数据块里返回，缺 `stream_options` 就拿不到 token 记账。
- 解码必须用 `TextDecoder` 的 `{ stream: true }`：一个汉字的 UTF-8 字节可能被拆到两个数据块，对每块单独解码会产生乱码。
- 返回形状与非流式**逐字一致**的 7 个字段：`content` / `finishReason` / `requestId` / `usage` / `providerName` / `model` / `raw`。`providerName` 被 `model-call-coordinator` 与 `workflow` 用于错误归属，`model` 用于用量记账，漏掉会静默降级到回退值。
- 测试 mock 必须发 SSE，判定只有一份在 `test/helpers/sse-response.js`。三个 client 共用同一个 baseUrl 的 mock 按请求自报的 `stream` 决定响应格式，与真实服务器一致。

**尚未实测**：`.env` 的 `QWEN_JSON_MODE=true` 会让非 Zhipu 模型同时带 `stream: true` 与 `response_format`。这个组合是否被 dashscope 兼容模式支持没有核实过；若不支持，应改为流式时按模型跳过 `response_format`——本地严格 JSON 校验本来就在，不依赖 provider 的 JSON mode。


**候选调用的 MiMo JSON Schema 约束解码（2026-09-24）**：MiMo 官方文档只写了 `json_object`（「只保证合法 JSON，结构由提示词决定」），但实测接口接受 `response_format: {type: "json_schema", json_schema: {name, schema, strict: true}}` 并真的约束解码：嵌套 `additionalProperties:false`、数组元素类型、`maxItems`、enum、`minimum`、`$ref/$defs`、`required` 都生效，流式、开思考都可用，字段顺序按 Schema 强制。候选阶段开思考时的三类结构失败（随机空键、数组里的孤立字符串、照抄空模板多写一个候选）输出都是合法 JSON，`json_object` 挡不住。
- **只接了候选调用**（deriveSource 那一支）：`storyCandidatesModelSchema(count)`（`src/contracts/story-candidates-model-schema.js`）从服务端候选严格 Schema **派生**，不另写一份。变换：去掉 `pattern`、非空字符串改用 `minLength: 1`；`transformationProof` 各项只有 `replacement`；去掉服务端派生的 `keyChoice/climax/emotionalPayoff`；`variants` 锁成 `minItems = maxItems = count`（count 与提示词共用 `variantsCount`）；字段按提示词输出模板排序。严格 Schema 结构变了、变换找不到目标时直接抛错。
- **`pattern` 不能发给 MiMo**：它被当成全串匹配，`pattern:"\\S"` 把 `"V1"` 截成 `"V"`，开思考时还吐出非法 JSON。全空白字符串仍由服务端严格 Schema 拦下。
- 提示词文本不变，所有模型共用一份。`responseSchema` 是请求参数：MiMo 客户端发 json_schema；千问（欠费无法验证）与 DeepSeek（官方只支持 json_object）按参数名解构会忽略它，照旧发 `json_object`。选源调用、缺上游的旧调用点、其他阶段都不带（下一条的候选对照评审除外）。
- **候选对照评审同样接入（2026-09-24）**：展开前体检复用 `createStoryCandidateReview`，MiMo 开思考两次都在 `candidateChecks` 数组里写出孤立字符串 `"holisticPreferenceOrder:["`（第一次还把 `dominantDefect.type` 写成枚举外的 `contradiction`），带诊断重试也没救回来——与候选阶段同形。`storyCandidateReviewModelSchema(count)`（`src/contracts/story-candidate-review-model-schema.js`）按同一做法从评审严格 Schema 派生：`pattern` 改 `minLength: 1`；`schemaVersion` 的 `const` 换成已实测生效的单值 `enum`；去掉服务端派生的 `scoreOrder/recommendedWinner/runnerUp/rejectOrRegenerate` 与每个候选的 `overallScore/tier/scoreBasedVerdict/effectiveVerdict/verdictOverrideReasons`；`candidateChecks` 与 `holisticPreferenceOrder` 锁成 `minItems = maxItems = 候选数`；字段按提示词模板排序；严格 Schema 结构变了时抛错。coordinator 重试沿用同一个 request，第二次调用也带着它。提示词、校验、重试预算都不变。回扫该阶段全部 96 份留存输出：能过严格 Schema 的 59 份全部能过模型 Schema，其余 37 份两边都拒，判定完全一致、没有过严。同一份输入经开发服务器回放 2 次：评审 2/2 拿到合法报告、结构失败 0/3 次调用（其中一次先被覆盖率核验拦下——引用了清单外的机制 id，属跨字段引用、约束解码管不到——带诊断重试通过）。样本小。**同一次回放暴露、已处理**：承诺核对第一步把标题判成 `not_a_promise` 时模型写 `promise: ""`，校验器要求非空（浏览器体检面板会逐条显示它），提示词却没说该写什么，拒绝理由「写清楚观众因此期待看到什么」进了重试提示词又自相矛盾，所以重试照样写空；千问 09-18 也这样失败过 2 次，与模型无关。现在 `fullStoryPromiseListPrompt` 第 4 条写明这时 `promise` 写一句话说明标题为什么没有许诺看得见的东西，校验器理由按 kind 写；判定、码、路径不变。MiMo 同一候选直接回放 4 次：4/4 通过、0 次被拦，其中 2 次判 `not_a_promise` 都写出了说明（改动前 2/2 写空失败）。
- **自主分镜 4.0 的「设计分镜」同样接入（2026-09-24）**：MiMo 开思考在 run-7336db89 上两次都被拦——第一次把 `locations`/`props` 写到顶层而不是 `visualDesign` 里（结构错），带诊断重试改对了结构却又出现 `STORYBOARD_BEAT_SOURCE_OUT_OF_SHOT`，2 次预算用完、整份 Plan 失败。`storyboardDesignModelSchema()`（`src/contracts/storyboard-design-model-schema.js`）从 `storyboardDesignSchema` 派生：`pattern` 改 `minLength: 1`；去掉没在 MiMo 上实测过的 `uniqueItems`/`exclusiveMinimum`（只放宽模型那侧，服务端照旧拦）；派生结果只允许已实测的关键字，出现其他关键字或别的 pattern 直接抛错；`shotPlan` 条数不锁。`src/storyboard-workflow.js` 的 `call()` 新增可选 `responseSchema`，**只有** `storyboardDesign`（及其重试）带，角色事实、审阅、修订、终审、单镜写稿都不带。提示词、严格校验、重试预算不变。离线：失败那次第一份输出被派生 Schema 拒、第二份放行。同输入真实回放 2 次：2/2 设计通过，结构错 0/3 次调用，其中一次先被 `STORYBOARD_BEAT_SOURCE_OUT_OF_SHOT` 拦下、重试通过。**同日已处理（提示词）**：当天 MiMo 结构合格的 4 份设计里 2 份是同一形状——片段末尾的过渡拍标了「本场 + 下一场」，片段自身的 `sourceSceneIds` 却只写本场。根因是校验器一直要求 beat 来源包含在片段来源里，而设计分镜提示词第 9 条从没说过。现第 9 条补一句（演到下一场就把那一场补进片段的 `sourceSceneIds`，不要只标在 beat 上）；`STORYBOARD_BEAT_SOURCE_OUT_OF_SHOT` 的拒绝理由改为点名越界场次与本片段现有场次、并给出「补进片段 / 从 beat 去掉」两种改法（原句「本片段只允许 S2」只暗示删掉那一种）；判定、码、路径不变，正解不唯一所以仍不自动修。同输入真实回放 3 次：3/3 第一次调用就通过，该错 0/3。**要继续观察**：这 3 份里跨场过渡拍与多场次片段都是 0（改动前 5 份里分别有 2 份、1 份），模型是靠不再跨场来避开的；样本太小，分不清是不是这句提示词压掉了相邻场次合并。两处代码均由 Codex 按任务说明编写，审查与回放由 Claude 完成。
- **参考片分析同样接入（2026-10-18）**：同一个参考片连跑两次分析，MiMo 开思考（`json_object`、上限 16384）两次都在 `retentionDrivers` 最后一项后漏了 `]`，`"whyWatchToEnd":` 只能写成 `"whyWatchToEnd",`，之后一路往这个数组里写字符串（`"analysisConfidence72v2"`…`v1104`、随机十六进制串）直到写满上限，`MODEL_OUTPUT_TRUNCATED`；复读检测只认逐字重复，抓不到。与候选对照评审的孤立字符串同形。分析**没有严格 Schema 可派生**，`referenceAnalysisModelSchema(input)`（`src/contracts/reference-analysis-model-schema.js`）直接引用服务端判据：顶层与数组字段取 `REFERENCE_ANALYSIS_FIELDS` / `REFERENCE_ANALYSIS_ARRAY_FIELDS`（`src/validation.js`），`observedFacts` 与证据对象取 `src/reconstruction-grounding.js` 导出的常量，证据写法与上限取 `analysisEvidenceShape(input)`（`src/prompts.js`，提示词与 Schema 共用：有原生视频写秒，`endSecond` ≤ 时长向上取整；否则写帧号 ≤ 关键帧数）；服务端不查的嵌套字段按提示词输出模板逐键写死，测试解析模板 JSON 锁住键集合与顺序。**模型一侧比服务端严（用户确认）**：只收紧结构不收紧内容，除 `observation` 外不加 `minLength`；人物、主角身份、被关爱对象、情绪曲线、留存驱动五处 `evidence` 统一成与 `observedFacts` 相同的证据对象（10-05 那批 7 份里《简历》这五处写的是带时间的描述字符串，`variant-source-baseline` 会把 `characters[].evidence` 的字符串收进原片目录，以后不会再有）。`workflow.analyze` 用与提示词同一份 `promptInput` 构造，`VIDEO_EVIDENCE_TIME_INVALID` 改用抽帧时跟着换 frame 写法。提示词逐字未变（golden）；校验、签发、16384 上限、截断不重试都不变。回测 10-05 那批 7 份 MiMo 结果：键集合与顺序 7/7 与模板一致，模型 Schema 6/7 通过，《简历》只因那五处字符串被拒。同一份输入真实回放（`scripts/analysis-schema-replay.mjs`，`prompt_tokens` 与失败那两次同为 8663）：视频方式 3/3、抽帧方式 1/1 签发，截断 0/5、结构失败 0/5，输出 3.2k–4.8k token（改前两次写满 16384）；其中一次视频输出有 3 处 `startSecond == endSecond`（Schema 表达不了），按既有设计被 `VIDEO_EVIDENCE_TIME_INVALID` 拦下、用抽帧重取一次才签发，所以视频方式一次签发是 2/3。只有这一个参考片，样本小。 见 `docs/analysis-mimo-json-schema-2026-10-18.md`。
- `MIMO_JSON_SCHEMA=false` 退回 `json_object`（文档外行为，供应商可能不通知就改）。接口拒绝 Schema 时如实报错，**不自动退回**。服务端严格 Schema 与全部校验不变，仍是唯一裁决方。
- 实测：接入前同一上游 MiMo 0/7，其中结构类失败 5 次；接入后 4/4 通过全部服务端校验、结构失败 0。**没有兜底的观察**：careRecipient 与 helper 使用率变高（16 个候选里 9/8 个，helper 7 个是固定搭档芙芙猫），careRecipient 9 个里 6 个是「独居老人」；样本小，分不清是否与约束有关。数据见 `docs/variants-mimo-format-2026-09-24.md`。

DeepSeek **只允许**用于纯文本阶段：Brief、Variants、Legacy Full Story、Animation Plan。

**禁止** DeepSeek 用于需要图片或视频输入的阶段：Analyze、Reconstruct、Visual Guardrails、Character Reference。

DeepSeek 模型 ID 只登记 `deepseek-v4-flash`（页面首选）与 `deepseek-v4-pro`（只能显式选择）。不得静默切换 provider/model。配置 `DEEPSEEK_API_KEY` 不改变现有 Qwen/MiMo 默认路由。`DEFAULT_LLM_PROVIDER`（只接受 `Qwen` / `MiMo`）可显式指定默认路由，未设置时保持「配了 Qwen 就用 Qwen」；指定的那家未配置时启动失败，不静默换家（`resolveDefaultLlmProvider`，`src/config.js`）。

**Claude（Anthropic）纯文本接入（2026-10-19）**：第四家文本模型，客户端 `src/claude-client.js`，走官方 SDK `@anthropic-ai/sdk`（`package.json` 锁死 `0.131.0`），与 DeepSeek 同一档：**只用于纯文本阶段**，看图或视频的四个阶段由服务端阶段检查、客户端 `generateJsonWithMedia`（`MODEL_MEDIA_UNSUPPORTED`）、页面 `providerAllowedForStage`（纯文本供应商集合 {DeepSeek, Claude}）三道关拒绝，也不能做 `DEFAULT_LLM_PROVIDER`。型号只登记 `claude-sonnet-5-5`（默认，按《鲸鱼风筝》对比定的）/ `claude-opus-5-5` / `claude-haiku-5-5` / `claude-fable-5-1`；健康检查只核对所选型号，不把 `/v1/models` 的旧型号交给页面（参数规则不同，选到会 400）。对齐另外三家的约定：流式、只判空闲（`CLAUDE_API_STREAM_IDLE_TIMEOUT_MS`，ping 也算数据；SDK 的 timeout 只管等响应头，放到 1 小时）；SDK 自带重试关掉（`maxRetries: 0`），重试只归 coordinator 与各阶段预算；完整与否只看 `message_stop`；`stop_reason` 只统一两个值——`max_tokens` / `model_context_window_exceeded` → `length`（`MODEL_OUTPUT_TRUNCATED`），`refusal` → `content_filter`（`MODEL_CONTENT_FILTERED`，不可重试，消息带 `stop_details` 的类别与说明）。**不开 server-side `fallbacks`**：被拒时它会自动换另一个模型继续跑，等于静默换模型。不发 temperature / top_p、不做预填；**不发 `output_config.format`**——Claude 结构化输出不支持我们派生 Schema 里的 `minLength` / `maxItems` / `minimum`，`minItems` 只能 0 或 1，直接发会 400，所以 `responseSchema` 与千问、DeepSeek 一样被忽略，JSON 靠提示词、本地严格解析与既有重试预算；例外是 4.0 分镜审阅与终审复查（2026-10-21）：阶段传入单独的 `claudeResponseSchema`（只用 `type` / `properties` / `required` / `additionalProperties: false` / `items`），客户端才发 `output_config.format`，实测可与流式、自适应思考一起用；用单独的参数名是因为 MiMo 认 `responseSchema`；唯一的放宽是整段正文恰好被一对 Markdown 代码块包着（开头一行 ``` 或 ```json、结尾一行 ```、中间再没有以 ``` 开头的行）时，客户端先去掉这层包裹再交给严格解析（`unwrapWholeCodeFence`，返回值带 `contentUnwrappedFromCodeFence: true`，raw 保留原样）；代码块前后多了说明文字、两个代码块、没有收尾的，一律原样交回、照旧判失败。思考默认 `{type: "adaptive", display: "summarized"}`，深浅用 `CLAUDE_API_EFFORT`；单次关闭（只有导演助手传）按型号映射：Sonnet 5.5 发 `between_tools`、Haiku 5.5 发 `disabled`，Opus 5.5 / Fable 5.1 关不掉、没登记的型号不猜，都在发请求前抛 `MODEL_THINKING_UNSUPPORTED`（导演助手调用前 400），effort 为 xhigh/max 时关思考同样报错；判定只有一份 `CLAUDE_THINKING_OFF` / `claudeThinkingOffProblem`。错误码表抄 https://platform.claude.com/docs/en/api/errors （按 `error.type`），流途中的 `event: error` 按类型还原状态码。**环境变量一律 `CLAUDE_API_*`，不读 `ANTHROPIC_*` 与 `CLAUDE_EFFORT`**：Claude Code 会给它启动的进程导出 `CLAUDE_EFFORT`、`ANTHROPIC_BASE_URL`（也可能有 `ANTHROPIC_API_KEY`），从 Claude 会话里启动的服务会继承它们；传给 SDK 的 apiKey / baseURL 显式给出、`authToken: null`、`logLevel: "warn"`。不配置时默认路由与三家请求体逐字不变，只是页面下拉多一项、`/api/health` 的 `maxCompletionTokensByProvider` 多一个 Claude 键。已知缺口：`ANIMATION_PLAN_MODEL_OUTPUT_LOG_DIR` 的抓取器只认 `/chat/completions`，抓不到 Claude（`STAGE_MODEL_OUTPUT_LOG_DIR` 照常有原文）。真实小请求已核对（四个型号接受 128000、思考参数与能力表一致、推理摘要单独流回），《鲸鱼风筝》设计分镜对比（`scripts/claude-storyboard-compare.mjs`，各型号 2 次、不重试）：Sonnet 2/2、Fable 2/2、Haiku 1/2、Opus 0/2 过判据，失败的 3 次都是「未返回严格 JSON」；Haiku 再跑 4 次存下原文，确认是整段 JSON 被 ```json 代码块包着、里面完整合法，于是加了上面的去包裹规则，默认型号定为 Sonnet 5.5。详见 `docs/claude-provider-2026-10-19.md`。

**参考片生产流水线中，只有主题变体（剧本格式）向 Claude 发图（2026-10-24）**。独立的故事规划对话也支持作者手动附图及视频抽帧（2026-11-30），附件仅用于当前规划，发送、移除与大小限制见 `docs/workflow-spec.md`。`requestCompletion` 新增可选 `frames`（`dataUrl`）与 `effort`：给了 `frames` 时 `buildClaudeRequestBody` 把 content 写成 `[image…, text]`（只收 jpeg/png/gif/webp 的 base64 data URL，否则 `MODEL_MEDIA_INVALID`，带码的 `ModelResponseError`），不给时请求体逐字不变（原 golden 测试未动）；`effort` 按次覆盖全局 `CLAUDE_API_EFFORT`。`generateJsonWithMedia` 照旧抛 `MODEL_MEDIA_UNSUPPORTED`，四个看图阶段的三道关不变；页面 `providerAllowedForStage` 对 `referenceRewrite`（主题变体）单独放行 Claude 与 MiMo。阶段设置里的 `effort` 只有这一步带（`resolveStage` 只在供应商是 Claude 且阶段默认值带 effort 时返回它，其余阶段的返回形状不变）。见 `docs/reference-rewrite-2026-10-24.md`。

### 2.8 全局角色边界

- `Visual Guardrails` 是固定角色语义的**唯一生成阶段**。允许视觉模型结合用户设定、参考分析、脚本还原与模型常识（creative_brief/2.0 起不再读简报）生成开放语义边界；**不得新增本地物种关键词字典替代模型判断**。
- 服务端签发的 `fixedCharacterBoundary` 是后续 Variants、Legacy Full Story、Animation Plan、人物参考精修、角色图与视频生成的**唯一**固定角色事实来源。后续阶段不得重新解析 `creatorProfile.fixedCharacter`、重新推断关键词或生成第二份边界。
- **边界不得同时要求与禁止同一特征，判定是单向子串包含（2026-09-06）。** `validateGlobalCharacterBoundary`（`src/validation.js`）对每个 required term `R` 与 forbidden term `F`，`R.includes(F)` 即硬失败，消息同时点名两端（`required「无头饰」包含 forbidden「头饰」`）。这条不变量本来就在，只是此前写成 `Set.has()` 的**精确相等**，而下游每一个扫描器（`hasForbiddenOccurrence` / `findMissingGlobalCharacterTraits`）用的都是 `text.indexOf` **子串**——守卫用相等、扫描器用子串，中间那条缝就是全部原因。
  依据是 2026-09-05 实测：用户 `fixedCharacter` 写「无头饰，但头顶有一个光环」，Guardrails 把「无头饰」签成 requiredTrait、又把「头饰」签成 forbiddenTrait，Full Story 模型把那份 requiredTraits 清单几乎逐字抄进 `characterBible.protagonist.traits`（上游叫 requiredTraits，Story 字段就叫 traits，它是在**服从**边界），于是连续三次 `OUTPUT_CONTRACT_INVALID`、约 7.6 万 token、6.2 分钟，而错误消息指向 `traits[4]`、完全没提边界矛盾。改后同一份数据在 `assertGlobalCharacterBoundary` 就失败：**0 次 provider 调用、2 毫秒**。
  **方向必须单向，反方向是合法的。** required 文本里必然出现 `R`，若 `F ⊆ R` 则服从 required 就自动违反 forbidden，无解；反过来 `R ⊆ F` 完全成立——「猫耳少女」含 required「猫耳」而不含 forbidden「非猫耳动物器官」。回扫 95 份已签发边界：正方向碰撞 3 份（`无头饰⊃头饰`、`无兽尾⊃兽尾`、`浅灰蓝色长发⊃蓝色长发`），**反方向碰撞 14 份且全部合法**（`去除猫耳特征⊃猫耳`、`非嗷呜拟声词⊃嗷`），做成双向会误杀 15%。`allowedTraits` 方向碰撞为 0，本次不扩大范围。
  **否定型不是唯一形状，正向型没有兜底。** 否定型（`无头饰⊃头饰`）在角色参考链路被 `allowNegativeContext: true` 救下，只在 strict 扫描致命；而 `浅灰蓝色长发⊃蓝色长发` 是边界把某个必需事实的**可接受写法之一**与禁止写法重叠，已实测按边界自己认可的拼法写就在成片渲染前硬失败（`混入全局边界禁止特征：蓝色长发`；2026-10-25 起镜头视频这一步改为只提醒，分镜签发仍拦），它此前静默通过，只因模型碰巧写了「浅灰蓝色长直发」。
  配套在 `visualGuardrailsPrompt` 加了两条生成约束（必需写法不得包含禁止写法；否定短语只进 `forbiddenTraits`）。守卫是 fail closed，没有配套指引会变成反复拒绝而模型不知道怎么改。**这不是降低校验标准**，是让一条已被接受的契约按它自己的语义生效，判定为纯字符串包含，不含语义判断。已签发的旧边界仍可加载查看，只在生成新的下游阶段时被拒——所有调用点都是生成路径。
- **`characterName` 能从用户输入唯一推导，提示词必须把它说出来（2026-09-19）。** `ensureVisualGuardrailsMatchesProfile` 要求 `fixedCharacterBoundary.characterName` 逐字等于 `extractFixedCharacterName(creatorProfile.fixedCharacter)`，而 `visualGuardrailsPrompt` 此前**从没给出这个名字**，也没说创作限制里的其它角色不属于这份边界，模型只能猜。实测《累了就歇会》（参考片是两个女孩并排躺着分橘子，创作限制里写着固定搭档「芙芙猫」）批量回放 5 次卡在这一步，**5/5** 把名字写成「小白子与芙芙猫」、`bodyForm` 写成「人类少女与小猫」，并把芙芙猫的卷发、猫耳、猫尾签成**小白子的 requiredTraits**，来源还标成 `creatorProfile.fixedCharacter`。同一批另外 3 次通过的边界也 3/3 把「芙芙猫搭档」标成出自固定角色一栏——这个模糊地带一直在，只是没撞上逐字比较。
  **这条检查拦得对，不得放宽成子集或包含匹配**：放宽后那份边界会签发出去，下游角色参考与成片渲染会要求小白子长猫耳猫尾。
  现在提示词用**同一个函数**取名并逐字给出（取不出名字时不给——那时校验器也不核对名字，编一个等于让模型照着不存在的要求写）；写明创作限制、`creativeBrief` 与原片里的其它角色（固定搭档、宠物、家人、路人）不进 `characterName` / `canonicalDescription` / `bodyForm`，它们的外观与身体特征不进三份 traits；证据出自创作限制时 `sourcePath` 写 `creatorProfile.constraints`。规则只写抽象形状、不含任何具体角色名（§2.12b ⑤ 的举例纪律），名字是运行时插值。判定逐字不变，报错补上模型实际写的名字（`characterName 写的是「小白子与芙芙猫」`）。
  **取名标签只认第一段（2026-10-05 修复）**：`extractFixedCharacterName` 的标签（含单字「叫」）此前全文任何位置都算——「…开心时会发出嗷呜的叫声」取成「声」、「大家都叫她小白」取成「她小白」，而提示词让模型逐字照写，错名就通过逐字比较被签发。现在标签起点必须落在第一个分隔符之前，否则按「第一段即名字」；词表不变，当时本机 5 份历史设定取名逐字不变。
  **演示数据同一处漂移了三份**：`mockVisualGuardrails` / `mockFullStory` / 当时的 `mockAnimationPlan`（已随 3.0 删除）各自按逗号切名字、不认冒号，「名字：描述」写法在演示模式第一步就被拦；现在都改调 `extractFixedCharacterName`，并用一条跑通整条演示链的测试锁住。
  **已知局限**：「固定角色」一栏只登记一个角色，写两个名字时边界只围绕取出的那一个；多固定角色属于 Character Registry / Cast，未实现。模型照不照做**没有新增的确定性兜底**，兜底仍是那条逐字比较；这一阶段仍是单次调用、被拦不重试。
  **真实回放过了事先登记的线**：同一份上游、同一个模型，《累了就歇会》改前 4/4 失败、改后 **6/6 通过**（线是 ≥5/6），回归《打枣》《一份长途》4/4；芙芙猫外观被签成小白子特征 **0/10**，搭档条目来源标成固定角色一栏 0/10（改前同批通过的 3 份 3/3 标错）。只有 3 个参考片、1 份创作设定，且《累了就歇会》本身是设计样本。数据与局限见 `docs/待解决项.md` 第 15 条。
- **角色参考图提示词单份构建。** `/api/generate-character-reference-images` 送给图像模型的提示词由 `public/character-reference-prompt.js` **单份**构建，浏览器预览框与服务端回退共用它——用户看到并可编辑的必须逐字等于实际发送的。字段顺序按 `docs/video-prompt-guide.md` 模板 1：首行 → 角色外观 → 姿态表情 → 干净背景 → 画风（「风格与色调」那一格）→ 景别/取景/机位；4.0 分镜没有光线来源，不写光线行。画风取 4.0 分镜签发的 `productionStrategy.artStyle`，写成「画风：……」一行，为空就省略，**不编造**。**上传参考图是可选的（2026-10-09，两个入口）**：第一行随有没有上传变化，没上传时是「生成一张角色参考图。」；没上传时请求不带图片字段、即梦请求不带 `image`；预览为空时只用 placeholder，不把提示文字当提示词值；「设为人物参考图」的 `referenceImageNotes` 不再一律写「根据上传参考图生成」。
  起因见 `docs/待解决项.md` 第 17 条：角色图不知道全片画风，写实图会被 Seedance 当成真人拒收，也直接冲突「角色一致性」这个验收方向。
- **执行力度分两档，事实来源不变。** 角色参考阶段——`/api/refine-character-reference` 的精修结果、`/api/generate-character-reference-images` 的 `characterReference` 与用户可编辑 prompt——遇到边界偏差**只提醒不阻断**：服务端仍按边界完整判定，把偏差原文放进响应 `boundaryWarning` 或 `boundary-warning` 流事件，浏览器以 `warn` 色展示并照常完成本次操作，用户不必重新上传。依据是本节已有的「用户明确肯定/否定 > 已签发模型推断」。`boundaryWarning` **只用于展示**，浏览器写回 Plan 前必须剥离，不进入 Artifact。只提醒的那几处改调同一判定的收集器 `characterReferenceBoundaryMismatch` / `characterPromptBoundaryMismatch`（返回空串即合规），偏差原文前加 `CHARACTER_BOUNDARY_WARNING_PREFIX`「角色边界提醒（未拦截）：」（`src/validation.js` 一份；原来写「模型输出未通过校验：」，操作照常完成，用户却读成被拦）。判定规则只有一份，禁止另建第二套词表。
  **镜头视频这一步也只提醒（2026-10-25，用户决定，改了契约）。** `/api/generate-shot-video` 对角色参考的写法偏差原来硬失败，现在改调 `shotVideoCharacterBoundaryWarning`（`src/shot-video-continuity.js`，逐条调用同一个 `characterReferenceBoundaryMismatch`），照常生成；偏差挂在返回值 `boundaryWarning` 上，镜头视频任务转成 `notices`、写 Artifact 前剥掉；页面把它挂在这一镜的页面状态上，在镜头卡与生成弹窗里以 warn 色显示，「设为当前」提交这一镜前剥掉，刷新即失。起因：固定角色「咕嘎」穿企鹅连体衣，边界禁止「真实企鹅」「企鹅脚」，精修写出「脚下是橙黄色脚套（服装配套，非真实企鹅脚）」——模型在服从边界，否定判定（`isNegatedTermOccurrence`）却不认「非」「不是」，那一镜在调供应商之前被拦死；判定与否定识别都**没有改**。这段角色参考文字本来不发给视频供应商（只有单镜写稿会读它）。**代价要记着**：真写错（比如精修把咕嘎写成真企鹅）也会照常出片、照常计费，只剩一条提示。**仍然硬失败的**：4.0 分镜生成与签发时的固定角色边界检查（`fixedCharacterBoundaryErrors`、签发前的 `ensureCharacterReferenceMatchesBoundary`），以及「镜头里有固定角色、请求却没带它的角色参考」（缺数据，不是写法偏差）。`ensureCharacterPromptMatchesBoundary` 那道对视频提示词正文的检查本来就恒为空（见下一条），没动。
- **已核实的实现细节，别按字面理解上一条**：`characterPromptBoundaryMismatch`（`src/validation.js`）在 `promptScope === "multi_character"` 时**无条件短路返回空串**，不做任何词条匹配。而成片渲染链路 `/api/generate-shot-video`（`server.js`）传的**正是** `multi_character`。因此这里对**提示词正文**的扫描实际不生效；对结构化角色参考的判定（`characterReferenceBoundaryMismatch`，没有该短路）2026-10-25 之前在渲染前硬失败，之后只提醒（见上一条）。
  这个短路本身是有意的：视频/多图提示词天然含多个角色，程序无法把某个禁止特征归属到具体角色，硬扫会误伤合法配角。**要不要给多角色提示词补一套可归属的判定，是架构决定，不得在实施顺手改 `promptScope` 或放宽该函数。** 在此之前，任何声称「渲染前提示词正文已被边界拦截」的推断都是错的。
- **精修不得因改写外观而丢掉必需事实。** `/api/refine-character-reference` 允许按参考图改写 `appearancePrompt`，但判定是**字面比对**：把「穿着适合户外写生的村民服装」换成具体衣物，identity 类的「村民」就没了。所以提示词必须逐条列出每条 `requiredTraits` 的可接受写法，并说明身份、性格、职业、剧情功能类事实写进 `identity` 或 `consistencyTags` 同样算数；服务端在返回前用与判定**共用**的扫描口径（`characterReferenceRestorableMissingTraits`）补回缺失事实：只能在 `consistencyTags` 尾部按签发顺序追加 exact `canonicalName`，**冻结 `appearancePrompt`**，不用同义词、不重排。**补写只覆盖非 `appearance` scope**——外观必需事实缺失意味着模型真把长相写错了，补个标签不会让图里长出狼耳，那种情况必须继续走 `boundaryWarning`（镜头视频这一步 2026-10-25 起也只提醒，不再硬失败）。服务端改了模型输出就必须说出来：`boundaryRestoreNotice` 与 `boundaryWarning` 同规格，只用于展示，浏览器写回 Plan 前必须剥离。
- **分镜签发前的固定角色边界检查提前到设计与修订，角色边界的写法要收用户原话（2026-10-24）。** run-702dbf0c：用户写「帽子上有黄色的嘴」，角色边界签成「帽子上的黄色的嘴 / 黄色嘴形帽饰 / 帽子前方的黄色嘴状装饰」，剧情照原话写、分镜改写成「帽子前方有黄色的嘴形装饰」，设计、审阅、修订、终审 4 次调用全部通过，最后签发时才因外观事实缺失硬失败（126k token、约 15 分钟）。**判定逐字不变、外观事实照旧不补**，改了三处：①`fixedCharacterBoundaryErrors`（`src/storyboard-workflow.js`）在设计结构通过后、修订合并后各跑一次与签发相同的检查（同一份拼装 `storyboardCharacterReferences`），缺外观事实报 `STORYBOARD_FIXED_CHARACTER_TRAIT_MISSING`、混进禁止写法报 `STORYBOARD_FIXED_CHARACTER_FORBIDDEN_TRAIT`，路径 `/visualDesign/characters/<i>/appearance`，诊断写出全部可接受写法，走这两步已有的那次重试、禁止第三次；签发时的检查保留。②设计提示词在有外观必需事实时逐条列出可接受写法（写法列表与诊断共用 `requiredTraitAcceptedWordings`，没有角色边界时提示词逐字不变）。③角色边界提示词的共用规则 `userWordingTerm`（视频版与剧情入口两份都有）：外观必需事实的证据出自固定角色一栏时，terms 要收一条用户原话。**③只是提示词、没有闸门**：这一步单次调用、被拦不重试（`docs/待解决项.md` 第 15、20、24 条），上闸门要先加重试。磁盘上 20 份边界里外观事实 124 条，不含用户原话的只有 2 条、都是这段咕嘎原文（MiMo 签 5 次漏 2 次）。重试能不能救回来只有单元测试与离线回放证明。详见 `docs/animation-storyboard-implementation-2026-09-21.md` 末节。
- **人物参考精修的冲突优先级分两档。** `/api/refine-character-reference` 遇到参考图与文字设定冲突时：**配角（非固定角色）以用户上传的参考图为准**——按图改写 `appearancePrompt` / `consistencyTags` / `forbiddenChanges`，即使图里明显是另一种角色也照图改写，不得以「与当前角色不符」为由放弃采用；`characterName` 与 `storyRole` 承担的剧情功能不变，变的只是外观。依据同样是本节的「用户明确肯定/否定 > 已签发模型推断」：配角的文字设定本身是模型推断产物，而上传图片是用户的明确动作。**固定角色仍以已签发 `fixedCharacterBoundary` 为准**，参考图只能补充不冲突的细节——让图片覆盖边界只会把偏差带到镜头视频（2026-10-25 起那里只提醒、照常出片，偏差会直接进成片）。覆盖结果由模型写进 `referenceImageOverrideNotice`，与 `boundaryWarning` 同规格：**只用于展示**，浏览器写回 Plan 前必须剥离，不进入 Artifact；固定角色路径一律丢弃该字段，那条路的唯一提醒通道仍是 `boundaryWarning`。分档判定只用 `characterName` 与边界名的身份比较，不新建第二套词表。
- **签名密钥必须持久化**：`groundingKey` 与 `characterBoundaryKey` 保存在状态根目录的 `.grounding-key` / `.character-boundary-key`（可由 `WORKFLOW_GROUNDING_KEY` / `WORKFLOW_CHARACTER_BOUNDARY_KEY` 覆盖，环境变量优先），与 `.package-signing-key` 共用`src/persistent-key.js` 的读取或创建逻辑。**跨进程重启不得改变**——换钥会让全部已落盘 Artifact 的 `groundingSeal` 与`boundarySignature` 作废。缺失即生成；环境变量非法、文件损坏或长度不足一律硬失败，**禁止静默回退为随机生成**，也禁止覆盖长度不足的文件。密钥材料不得进入 config 对象、响应或日志。已落盘 Artifact 不得用新密钥重新签发。
- 生产环境必须校验 `boundarySignature`。**仅当**服务端显式配置 `WORKFLOW_RUNTIME_ENVIRONMENT=test|development` 且 `WORKFLOW_SIGNATURE_POLICY=test_package_unverified` 时可跳过 HMAC 比较（`sourceDigest` 与 `boundaryDigest` 仍必须匹配）。该策略**只能来自服务端环境，禁止由请求体控制**。
- 冲突优先级：**用户明确肯定/否定 > 已签发模型推断**。无法消解的冲突必须阻断，不能静默选边。用户或权威上游数据改变后，旧边界必须失效并重新生成。

### 2.9 来源字段表达规则

- **（仅旧简报，creative_brief/2.0 已停产这些字段）**Creative Brief 的 `controlledRewriteVariables.sourceValue`、`protectedExpressions.sourceExpression`，以及 Visual Guardrails 的 `sourceSimilarityRules.sourceExpression`，在列举同类多个具体物品时**每一项都必须重复完整中心名词**（"绿色邮箱、红色邮箱、蓝色邮箱"），禁止"绿色、红色、蓝色邮箱（组合）"式缩写。该规则只规范已有来源事实，**不授权补充新物品**；下游也不得靠颜色词或中文语法猜被省略的名词。旧 Artifact 含歧义缩写时必须**重新生成对应上游阶段**，不能原地推断或改写已签发内容。
- **（仅旧简报，creative_brief/2.0 已停产）** `allowedNarrativeComponents[].component` 是服务端固定的**七项 taxonomy**：送达任务、旅途结构、情感媒介、获得帮助、被关爱对象、天气或空间推动情绪、生活化或仪式化结尾。Prompt 必须展开完整七项；模型只能填每项非空的 `howToReuseSafely`，**不得改名、合并、省略、重复或增加**。不适用时也必须保留该项并说明不采用或限制条件。**每条 `howToReuseSafely` 必须以 `【原片有】` 或 `【原片没有】` 开头**作出存在性判定（只陈述上游已发生的事实，不描述新片打算怎么拍），缺前缀即确定性失败——防止模型把"新片可以怎么用"写成复用授权，替原片补出它没有的构件。`【原片有】` 还必须用「」引出上游依据，服务端按字符覆盖率（LCS，阈值 0.75）回到 `sourceScriptReconstruction`/`referenceAnalysis` 核对；**允许转述，不要求逐字**，覆盖率不足即失败（仅在校验器收到上游时执行）。Story Candidates 的分化规则在后续严格契约中独立执行，不属于 Creative Brief taxonomy。数组顺序不承载业务语义。七项名称由服务端常量与 validator **共用**，禁止在 Prompt、Mock 或校验器中各自维护第二份列表。
- 上述来源字段与 `sourceSimilarityRules` 只是原片表面表达的 provenance，**不是下游正文禁词**。原片道具、拟声词、角色组合允许按当前选定剧情出现在任意正向业务字段（含 `visibleAction`、对白、声音、`videoPrompt`）；但不得仅因它们存在于来源上下文就机械注入下游。`sourceSimilarityRules` 只在实际生成请求确实携带原片参考时为 `reference_leak` 提供证据。`dialogueRules` 只能来自用户明确约束，不得把原片对白或拟声词自动升级为对白规则。该放行不改变 `fixedCharacterBoundary` 的优先级。

### 2.10 Story Contract

**Full Story 单一正文格式（2026-09-14）**：当前生成默认要求显式 `schemaVersion: "full_story/1.1"`，独立严格 Schema 只保留 `selectedVariantId/title/oneLinePremise/targetDurationSeconds/shootingSynopsis/characterBible/sceneScript/keyProps/dialogueStyleGuide/uncertainties` 与版本键。`sceneScript` 是唯一完整动作稿；删除 `beatSheet/retentionPlan/experienceFidelity/transformationProof/continuityAndSafetyCheck/shootingPlan`，`keyProps` 不再写 `avoidSimilarityNote`，不得自动删旧输出字段来过新版校验。至少一场；`shootingNotes` 必填字符串、允许空，其余场次字段、出镜/对白/角色注册合同保持严格。生成 Prompt 取消六场、身体大动作与无关生活细节配额，按已选候选动作与共同体验收尾，外观不授予新能力。镜头指导不属于本阶段职责，但模型是否遵守须看真实原文，不能靠字段声明认定合格。

输入仍通过完整上游冻结与验签，再由 `fullStoryCandidateFacts()` / `fullStoryCharacterFacts()` 只读投影选中故事事实与完整角色 traits（含 scope）/对白规则。原片具体场次、Brief 的改编要求、候选来源证明和自评不再进入 FullStory Prompt；完整 Artifact 不变，不生成 Kernel 或第二份事实源，`narrativeMode` 现在作为候选已声明的展开路径进入该阶段。新版只运行 primary 与实际必要的已有有界修复，不调用没有 beatSheet 目标的 postpass，不伪造语义审查通过；时间线在 commit 前复用 `deriveDirectShotSkeleton()` 检查下游可消费。旧无版本数据继续原严格 Schema、六场/六拍和原 postpass；未知版本拒绝，不自动升级、迁移或改 digest。Full Story control 对新版继续同一 taskId 重跑整个 operation，旧格式仍包括 postpass；候选冻结、claims、usage 累计、迟到回写和媒体 stale 语义不变。后文涉及整份 Brief/原片注入、六场、第二份 beatSheet 与默认 postpass 的旧记录仅描述旧格式和历史实验，以此段为当前生成规则。证据见 `docs/full-story-narrative-ab-2026-09-14.md`。

**Full Story 对白规则来源隔离（2026-09-14）**：`fullStoryCharacterFacts()` 的只读投影仅沿用 `text` 非空、存在非空 `triggerEvidence`，且每条证据的 `sourcePath` 都是 `creatorProfile.fixedCharacter` 或 `creatorProfile.constraints` 的规则。原片/Brief、混合来源与未知来源的规则不得整体提升为用户说话命令；不按“温暖”“太阳味”等词过滤，也不拆句猜测哪部分属于用户。合法用户规则、固定角色 traits 与用户原始 constraints 保持原样；完整上游 Artifact、签名、digest 和既有结构校验不变。此检查只证明来源路径属于用户字段，不证明模型对用户原话的语义解释正确。此次两候选配对回放证实实际请求只改变四条来源规则的有无，但 V2 仍点题、V4 仍未呈现品尝就评价味道；来源边界修复不能等同于对白质量达标。见 `docs/full-story-dialogue-rules-ab-2026-09-14.md`。

**展开前体检（2026-09-16，路由验收通过后于 09-17 接入浏览器）**：`POST /api/full-story-precheck` 在
完整剧情展开之前跑一次体检——**原样调用**现有候选对照评审（只送选中的这一个候选，评审的提示词与
校验逐字未改），再加一档承诺核对（标题与一句话钩子许诺的东西，动作链有没有演出来），
两份结果**确定性**合成路由：评审派生的降级理由 ∪ 没兑现的承诺，非空就先修订候选、空就直接展开。
承诺核对是**两次顺序调用**：第一次看不到动作链、只凭标题与钩子写出观众必须看到什么；第二次拿这份
冻结的清单去动作链里逐条找，判 found 必须逐字引用该拍原文；verdict 由服务端按找到几条派生，
模型不写。命题定向修订新增可选的 `scope: "root"`（只送因果断裂、未兑现承诺、换皮环节与 BLOCKER 硬伤，
**不送未迁移机制**）与单候选评审报告入口；手动修订按钮的提示词与行为逐字不变，由测试锁定。
它只出报告：不签发 Artifact、不进 lineage、不 stale，与候选对照评审同规格。

**浏览器入口只有一个 `startFullStory`**：点「生成完整剧情」与选中命题后的自动生成都走它，
`generateFullStory` 保持**纯展开**——采纳之后的续跑、durable task 恢复都直接走它，
所以**改完不会再体检一次**。判直接展开就原样继续；判需修订就立刻出一份 `scope: "root"` 修订稿
**并排展示、什么都不签发**，用户点「采纳修订并展开」才签发新的 themeVariants 版本再展开，
也可以「按原候选展开」。**体检失败不静默跳过**：如实显示原因，给「重试体检」与「按原候选展开」。
采纳的语义（过期复核、下游征求同意、递归 stale、作废旧报告）与评审面板**共用**
`adoptThemeVariantsRevision` 一份，测试锁住两个入口都不许自己写 commit。
**已判直接展开、命题又一字未变时不重复体检**（`precheckPassStillValid`）：展开失败后再点生成直接展开，
候选一变（采纳修订、换一批）或页面刷新才重新体检——再跑一次没有新信息，只是重掷骰子、白付一次钱。

**体检面板只属于一个命题（2026-10-05 修复）**：面板渲染时记下所属命题，`renderStoryPage` 只在那个命题页上显示（切走只隐藏、不丢已付费的修订稿）；「采纳修订并展开」「按原候选展开」「重试体检」先按**面板**核对归属（体检失败时状态已清空，只能看面板），不符即作废、不签发不展开；签发期间切走则修订照常生效、但不替用户展开另一个命题。此前在 V2 拿到修订稿后切到 V1，会签发 V2 的修订再为 V1 付费展开。换工作区时 `clearVideoWorkspaceUi` 一并复位 `storyPrecheckRunning` 并清掉旧面板，否则「生成完整剧情」会永久静默失效。

**三版的实测轨迹，三条都不要重做**：①单次调用的承诺核对被证伪——同一个标题在两个候选上写出
**相反**的期待（一边「多次往返」一边「同时携带」），因为期待是照着动作链倒推的；
②拆成两次调用后旧版运书 0/2 → 2/2，但合格基线 r2 误报一次（盲写从「滑稽的方式」派生出
「面部夸张用力的表情」这类只有表演才能决定的细节）；③只把盲写那一步的尺度从「观众必须看到什么」
收紧为「这条承诺不落空的最低要求」，三个样本各 2/2 达到事前登记的通过线。

**它不保证判得对。** 承诺清单写得准不准、定位读得对不对都需要语义判断，闸门只查摘句是不是真的
来自标题或钩子、每一项有没有逐条回答、判 found 有没有逐字引用。**尺度这件事只是在三个样本上
校准过**，随时可能在别的标题上复现。

**评审那一路的可靠性是体检可用率的上限**：2026-09-17 的六次里有两次整次失败，两次都失败在
**未改动的现有评审**上（`evidenceRefs` 超过 2 条 / 元素不是字符串），失败时没有任何路由判定。
同一天《追风》的换皮分在 65 与 85 之间跳（阈值 70），直接决定换皮信号会不会被送进修订——
**不得为此调阈值**（§2.12b ⑨）。
完整数据、逐条判定与已排除的做法见 `docs/full-story-precheck-ab-2026-09-16.md` 与
`docs/待解决项.md` 第 1b 条。

对白范围补充：`keyDialogueDirections` 是候选期台词草案，不再进入 FullStory 输入；候选 `storyOutline` 的全部动作与原 Artifact 保持不变。FullStory 按动作、人物已知信息与用户明确对白限制生成交流，已签发 FullStory 台词仍由 Animation Plan 逐字承接。检查说话动机和信息前提，不禁止所有自然亲密反应，也不靠关键词判断自然度。实际 B4 仍出现结尾点题与未尝先评价味道，属于未通过的质量验收；不能因签发成功称为合格产品。



每个 scene 必须有：`sceneId`、`location`、`characters`、`visibleAction`、`shotAndSound`。

`characterBible.careRecipient` 是可选键：当前 Variant 没有被照料对象时整个省略，`helpers` 无帮助者时输出 `[]`。**Full Story 不得把候选阶段省略的叙事构件补回来**——七项 taxonomy 是 Creative Brief 记录「原片有没有某类构件」的分类，不是本片必备构件，也不是承接清单。承接范围只有一个来源：当前选中 Variant 实际写出的内容。

**剧情时长目标（2026-08-29）**：浏览器「设定创作宇宙」面板的「剧情时长」下拉（`#storyDurationTarget`）提供「与原片对齐」与 45/60/75/90 四档，默认对齐原片。原片时长两级回退：上传时读出的 `metadata.duration`（精确）→ `sourceScriptReconstruction` 末场时间轴终点（恢复旧 run 时用，与真实时长差 0–5 秒）→ 60 秒。**该值只作为目标进入 Full Story 提示词，不写入任何 Artifact、不参与派生**——`targetDurationSeconds` 仍由 `deriveFullStoryTargetDuration()` 从 `sceneScript` 时间轴确定性派生并覆盖模型输出，模型没打准时 Artifact 与页面显示的都是时间轴的真实合计。提示词窗口跟随目标（±15%）而非固定 45-90——原片 96 秒时仍写「必须落在 45-90 秒内」会与「与原片对齐」自相矛盾。请求侧只校验 20–180 的整数秒，**不新增校验拦截「模型没达到目标」**：那是生成质量不是数据一致性。不传该字段时提示词文案与历史逐字一致。

**目标必须同时进入主题变体阶段（2026-09-05）**：候选 `storyOutline[].estimatedSeconds` 的合计**事实上决定成片长度**——Full Story 照它排 `sceneScript` 时间轴，当时的 3.0 分镜再按时间轴派生镜头。而该字段没有代码消费者、没有校验器（schema 只有 `{ "type": "number" }`）、`src/validation.js` 零引用，它对下游的唯一影响路径是随 `JSON.stringify(variant)` 整体注入 Full Story 提示词。此前变体阶段**完全收不到时长目标**（浏览器请求体、Durable `buildInput` 白名单、`variantsPrompt` 三处都没有），模型只能凭空估。

实测代价：用户选「与原片对齐 · 65 秒」，候选六拍估成 12/15/18/15/20/15 = 95 秒，Full Story 的六场 `timeRange` 跨度**逐位照抄**这六个数字，成片 95 秒、镜头数按 15 秒上限翻倍。当时 Full Story 提示词同时写着「忠实承接 Variant 实际写出的内容」和「合计必须落在 55-75 秒内」，**两条都是硬约束且没有定义优先级**，模型选了承接上游——这是提示词自相矛盾，不是模型没打准。

因此：①`targetDurationSeconds` 与 Full Story 同规格地传进 `/api/variants`（浏览器请求体、`server.js` 入口校验、Durable `buildInput` 白名单三处缺一不可，白名单是显式构造，漏掉会让任务队列路径静默丢字段）；②`variantsPrompt` 要求 `estimatedSeconds` 合计落在窗口内，并说明这个合计会直接决定成片长度；③`fullStoryPrompt` 明确冲突优先级——**`estimatedSeconds` 不属于必须逐字承接的剧情内容**，`timeRange` 服从时长目标，允许按比例调整每拍长度但不得增删或改写剧情动作。

**那三处实际只做了两处，2026-09-09 修好（证据来自六份真实导出包）**：白名单读的是 `raw.targetDurationSeconds`，而浏览器送进 `directorPipeline` 的 `shared` 输入里**从来没有这个键**——一键 AI 导演的候选阶段因此从未收到过时长目标，只有手动点「换一批」那条路送到了，现象是「换一批有效、一键跑无效」。`variantsPrompt` 取不到目标时 `durationRule` 整段省略，**静默降级、没有任何报错**。实测：五个带 lineage 的 run 全部生成于 09-05 之后，候选 `estimatedSeconds` 合计 **20/20 落在窗口外**（原片 33 秒的写成 56-60 秒、原片 122 秒的写成 60-90 秒）；唯一 4/4 落在窗口内的那份没有 lineage、导出形状也不同，四个候选精确等于窗口下界——像是拿到指令后贴着下界写（路径不同是推断，未核实）。修复是 `public/app.js` 的 `runWorkflow()` 补上这个键，`test/story-duration.test.js` 用源码断言锁住三处调用点，撤掉修复即失败。三处都是对象字面量，漏掉任何一处都不会有运行时错误，只能靠测试守着。

**同一批数据修正了上一段的一处措辞**：那句「候选 `estimatedSeconds` 的合计**事实上决定成片长度**」描述的是 ③ 落地**之前**的行为。③ 生效后 Full Story 服从时长目标——六份包里成片跨度 **6/6 精确等于 `Math.round(原片时长)`**（65/122/44/44/65/33），候选估的 46–90 秒被整体忽略。所以合计不再决定成片长度，但它**决定同一批动作要被塞进多长的时间**：60 秒大纲压进 33 秒、或摊到 122 秒，都是同一份动作链换了密度。压缩那一侧正是 `docs/待解决项.md` 第 1 条「单场动作过载」的上游（旧 3.0 时镜头时长由场次 `timeRange` 锁死、定向修订救不了它；4.0 下是否仍存在见该条）。**这仍然不构成加校验器的理由**，与下一段一致：模型不听提示词是生成质量问题。

窗口比例（±15%）与取整方向（下界 `floor`、上界 `ceil`）只有一份，在 `public/story-duration.js` 的 `storyDurationWindow()`，两处提示词与变体卡片判色共用；`storyOutlineTotalSeconds()` 同理。**禁止在提示词、浏览器或校验器里各自再写 `0.85` / `1.15`。**

**仍然不加校验器**，与本节上一条一致：模型不听提示词是生成质量问题。变体卡片新增的合计时长徽章（绿色=在窗口内、橙色=超窗）是**纯展示**，不进 Artifact、不参与派生、不进 digest、不 stale 任何东西。不传目标时 `variantsPrompt` 与 `mockVariants` 都逐字保持历史行为（mock 合计仍为 44 秒）。已签发的旧变体 `estimatedSeconds` 不会改变，只能靠 ③ 的优先级声明兜底，而那同样没有确定性兜底。

**原片空间与对白密度投影（2026-09-01）**：`fullStoryPrompt` 从 `sourceScriptReconstruction` **现算**原片的地点数、时长、每 10 秒地点密度与带对白场次比例，作为本片的靠拢目标，**不写死任何数值**——换参考片自动跟着变。起因是实测过冲：要求 `visualPotential` 写主角身体动作后，模型给每个动作配了一个新地点，44 秒六场六个地点（1.36/10 秒），而原片《打枣》44 秒只用两个地点（0.45），六场大动作全在同一个院子里完成。提示词明确「换的是动作和机位，不是地点」。对白同理：原片 6/6 场带对白，密度不低，短在**每句都不承担剧情推进**——因此不要靠减少对白显得克制。提示词里写死的举例（铁锅头盔、听收音机）已标注「来自另一部参考片，只示范判据，不要照抄内容」。

**生活质感硬约束（2026-08-29）**：至少 2 场的 `visibleAction` 要包含一个**与主线任务无关或只有半相关**的生活动作或环境道具；至少一处萌点必须是**幅度大到一眼能看见的身体动作**，且**必须由固定主角本人完成**并**同时承担剧情功能**。**皱眉、歪头、眨眼这类微表情不算，宠物舔爪子、打呼噜同样不算**——前者幅度太小，后者是环境细节不是主角萌点。功能性判据看原片的铁锅头盔：前因（刚被提醒会被砸）、环境（院子里本来就有锅）、人物（她会用笨办法）、声音（枣砸锅上）、视觉（轮廓变滑稽）、后续（戴着继续捡枣）六条同时成立。自查：删掉这个萌点剧情会不会缺一块。候选阶段同步收紧 `visualPotential`——**至少一条必须是固定主角本人的身体动作**，三条全写质感、痕迹、光影、并置这类画面状态即不合格。依据是实测：一份 `visualPotential` 全是静物的候选，展开后六场全是桌前微表情，Full Story 再加约束也救不回来；模型还会把萌点要求满足在宠物身上绕开。自查方法：这个动作放进四秒镜头、不看脸只看身体轮廓，观众能否认出在做什么。原片质感来源（`retentionDrivers` 的观看动力与兑现、`observedFacts` 里 `visible_object` 的环境道具、`shotRhythm.shotPatterns` 的景别构成）提成具名投影，与对白风格投影同规格——数据一直在 `referenceAnalysis` 里，此前只埋在整份 JSON 中、无任何指令让模型对齐。依据是实测对照：原片萌点是「把铁锅扣头上当头盔」这类大动作、氛围来自「趴桌听收音机」这类与主线无关的细节，而生成的一份六场全是桌前微表情。**这些是 Prompt 生成约束，没有确定性校验兜底**——判断动作够不够萌、细节算不算生活化需要语义判断。

**注意这一节只约束动作的「类型」，不约束单场动作的「数量」。** 后者在旧 3.0 上被实测证明是个真问题：镜头时长由场次锁死，某片 S3（12 秒）的 `visibleAction` 塞了约 14 个动作，分镜修订两次都腾不出位置，fail closed。4.0 自主分镜可以自定片段与时长，这个问题是否仍存在待观察。详见 `docs/待解决项.md` 第 1 条，**那里也记着已经走死的几条路**。

对白质量硬约束：**禁止复述同场 `visibleAction` 里观众已经能直接看见的信息**（自查方法：遮住这句台词只看 `visibleAction`，观众不会漏掉任何信息就说明它在复述），禁止用旁白式台词直接播报人物内心，**禁止任何角色把本片主题、意义或感悟说出来**（结尾最易犯，总结型台词一律删掉让画面收尾）。**对白信息密度必须对齐 `referenceAnalysis.dialogueStyle`**——该字段过去只埋在整份 JSON 里、提示词从未提及，实测后果是原片密度为「低」（台词只承担关系、末场无对白）而成片让配角用三句台词分别扛起冲突、转折与主题；现已提成具名投影并要求对齐。能靠表情、动作、停顿、眼神和道具互动表达的内容优先不写成台词；宁可一场戏没有对白，也不要用台词解说画面。`dialogueStyleGuide.forbiddenDialoguePatterns` 必须至少列出「复述画面已有信息」「台词直接播报内心」「角色说出本片主题或感悟」三条。这些是 Prompt 生成约束，**没有确定性校验兜底**——判断一句台词是否在复述画面需要语义判断，写死词表会误伤合法的反应性台词。

**JSON 引号契约（2026-08-30）**：`JSON_ONLY`（`src/prompts.js`）被 **10 个阶段提示词共用**，其中一条是「字符串值内部不得出现半角双引号；引用词句用「」或单引号；上游文本里的全角引号“”必须原样保留，不得改写成半角」。它讲的是 JSON 序列化本身，**不是 Full Story 的局部补丁**，Analyze / Reconstruct 同样要把带引号的原片字幕转抄进字符串值，禁止把它挪进某个阶段正文。

依据是 2026-08-30 的字节级取证：当天 20 次 Full Story 调用只有 8 次产出可解析 JSON，12 次以 `finish=length` 截断，每次烧满 16384 输出 token、耗时 214–284 秒。12 次的退化段起点全部落在同一字段同一偏移（约 490）——模型把 `creatorProfile.constraints` 里的全角 `“谢谢、再见”` 抄进 `characterBible.protagonist.speechRules` 时吐成了未转义的半角 `"`，当场闭合字符串，随后在 `:"",  ":"` 上重复到上限。08-14→08-29 留存的 99 份输出全部可解析，其中 41 份自发用单引号、2 份用全角引号、**0 份用裸半角**；这条规则只是把已被验证有效的写法显式化。**不要求模型写 `\"` 转义**——转义正是它失败的那个动作，换一个没有 ASCII 同形字的字形才能从源头消除危险。

**「为什么偏偏是当天」没有查出来**：危险字符（`constraints` 开头一个孤立半角 `"`、两对全角 `“”`）自 08-25 起逐字不变而此后 99/99 成功，当天唯一的 `constraints` 改动与断裂点无关；最可能是上游模型服务行为漂移，本地不可控。因此修复针对机制而非触发源。同样**没有确定性校验兜底**——无法在生成前预判模型会吐哪种引号；断裂的输出本来就解析失败、fail closed，没有错误数据能流到下游。

`characters` = **本场实际出镜角色**，不是被提及的人、地点名称、道具归属或回忆对象。

```
"铃木奶奶站在院子里浇花"  → characters: ["铃木奶奶"]   ✅
"铃木奶奶家的门口"        → 不能认为铃木奶奶出镜        ❌
"空院子里的雨水落进水缸"  → characters: []             ✅
```

**「出镜」只看画面里能不能看见，与远近和主次无关（2026-08-30）。** 远景里弯腰翻晒谷子的奶奶、背景中路过的行人、屋檐下不说话的老人，都必须写进 `characters`。实测反面例子：`visibleAction` 写「远处，奶奶正弯腰用木耙翻晒金黄的谷子」，`characters` 却只有主角和宠物——同一轮连续三次 `FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING` 都是这一个误解，模型把远景背景人物当成了不出镜。此前提示词只反复讲画外音那一种情况，从没说过「站得远也算出镜」。

**反过来：可见事实字段里不得出现不在画面里的角色名（2026-08-31，取代原「三种豁免」）。** `visibleAction` 与 `shotAndSound` 写进一个名字，就等于声称这个人在画面里，**没有例外**。原先列的三种豁免（地点归属称呼、只被提到、回忆转述）不再是豁免，而是必须改写成不带名字的写法：画外声音不带主体（「屋外传来喊白子回家的声音」/「一个苍老女声的呼喊」）、道具只写可见特征（「贴着手写标签的快递盒」）、地点归属称呼放进 `location`（`location` 照写「李奶奶家门口」，`visibleAction` 只写「小白子站在木门前」）。**去掉的只有名字，不是可见细节**——「一个快递盒」不合格。名字在 `location`、`dialogue[].line`、`beatSheet`、`characterBible`、`shootingNotes` 里都可以自由出现，扫描只覆盖那两个可见事实字段，所以信息实际上不丢；`shotAndSound` 更是压根不进 Animation 阶段的场次投影。

**第四种写法：屏幕上的文字（2026-09-06）。** 片尾卡、字幕、招牌、门牌、快递单里的角色名同样要去掉——不写「黑屏浮现白色文字『继续加油~ 小白子！』」，写「黑屏浮现一行白色发光文字」，卡面原话按上面的既有路由进 `shootingNotes`。裸子串匹配分不出这三个字是「画面里站着一个人」还是「屏幕上要渲染的字形」。**两个字段都适用**：实测模型 22:21 在 `visibleAction` 被拦，22:26 把引文挪进 `shotAndSound`、`visibleAction` 改干净，又被同一条规则拦住——它读懂了规则并照做，只是没有第三个地方可去。前三条范式一条都不覆盖这个形状，所以补第四条。

**第五种写法：道具的来历或经手人（2026-09-12）。** 不写「奶奶刚叠好的被子」，写「刚叠好的蓬松被子」。它与第二条「名字写在道具上」是两个形状——名字不在道具上，而是在交代这件东西是谁弄的——裸子串匹配分不出两者。可见特征全部保留，经手人进 `shootingNotes` 或 `dialogue[].line`。

**同时定了一条优先级：候选正文的措辞不属于必须逐字承接的内容。** `fullStoryPrompt` 原先同时要求「Variant 已选用的……必须忠实承接」与「可见事实字段不得出现不在画面里的角色名」，**对同一句话没有定义谁优先**；而候选的 `storyOutline[].action` 对角色名零约束（校验器只在 fullStory 这一侧），所以候选可以合法地写出一句照抄就死的话。现在明确：承接的是**剧情事实**不是**字句**，冲突时以可见事实字段规则为准；**反方向同样禁止**——不得借此删可见细节或改变候选已定的动作、道具、地点与结果。

依据是 2026-09-12 的两次基线回放（候选 V2《罐装阳光与太阳味》，包内 `fullStories: []`、从未展开过）：候选拍 3 写「把罐子放在**奶奶**刚叠好的、带着阳光味道的被子上」，两次独立调用都原样抄进 `sceneScript[2].visibleAction`，**同场同名硬失败**（112 / 108 秒，提示词 44,680 字符，`finish=stop` 未截断——整份完整的故事因一个定语里的名字被丢弃）。这一类**不会重试**：`shouldRetry` 只覆盖「没解析出对象」与 protagonist 姓名局部纠错。规模：25 份有原文的 primary 尝试里 9 次契约失败，**全部**是角色登记这一对（`VISUAL_CHARACTER_MISSING` 6 / `NOT_REGISTERED` 3），该阶段整体 20/53 = 37.7% 失败。**校验器逐字未改**，改的只是提示词自相矛盾；`test/full-story-prompt-narrative-scope.test.js` 用源码断言锁住两处。

**修复后同一份固定输入回放两次，2/2 通过**（104.5 / 104.7 秒，提示词 45,201 字符，各 2 次 provider 调用 = 初轮 + Beat–Scene 复核），**两次都逐字写出范式给的那句「刚叠好的蓬松被子」**，名字去掉、可见特征保留、道具与动作未变，六场可见字段零违规。对照基线 0/2。**这只证明这一个失败形状被消除，不证明别的**：同一批数据里 `beatSheet[].retainedValueFromBrief` 两次都仍把原片奖励机制写进来（「善举获得外部认可」／「善举或探索获得正向反馈」），而第二次回放的 S6 还从原片重构稿逐字抄了 **9 字**「奶奶露出欣慰的笑容」——第一次回放没抄（最长 4 字），所以那次的干净是抖动不是修好。**原片机制经 `reusableHighValueBeats[].beat` / `mustRetain` / `samePlotDriver` / `sameBeatValue` / `creativeDistancePolicy` 漏进展开阶段这条缝仍然开着**：候选提示词刻意屏蔽了这五个并配了「原片实例不是本片命令」整段，而 `fullStoryPrompt` 整份下发、正文 0 次提及。那是另一处改动，本次未动。

**参考片的片尾署名字幕卡是来源表达，不是必须复用的构件。** 成因在提示词构造：`fullStoryPrompt` 把**整份** `referenceAnalysis` 与 `sourceScriptReconstruction` `JSON.stringify` 进提示词，模型因此逐字读到《明天》的片尾卡（analysis `observation`「黑屏显示文字「⋯⋯继续加油~ 咕嘎！」」）并照抄，只换名字。它撞的正是同段已有的「允许不等于必须使用：不得因为来源上下文列出了这些表达，就机械把它们补进 `visibleAction`/`shotAndSound`」——**这是把已有抽象规则具体化，不是新增禁令**：用最后一场的画面收尾；`sceneScript` 凑不满 6 场时把某一拍展开成两场戏，**加一张文字卡不算一场戏**（选中候选只有 5 拍是本次助因）。规模已测量：现存 25 份可解析候选中，《明天》两个 run **5/5** 带卡，其余 8 个 run **0/20**；五份带卡的全部 6 场、末场 `characters: []`，四份写了名字判失败，第五份写「明天也要加油哦～」不带名字则通过——**名字是唯一触发点**，且这张卡并不承接自候选（候选末拍本来就是画面结尾）。**没有确定性校验兜底**：判断一段文字属于「屏幕文字」还是「画面里的人」需要语义判断，写死词表会误伤合法写法（§5 第 2 条）。校验器逐字未改，已失败的候选重放后仍然失败。

**归属称呼放进 `location` 之后不要再抄进 `visibleAction`，而 `location` 本身必须保留归属（2026-09-02）。** 实测卡住的写法是：`location` 写「奶奶的客厅」，`visibleAction` 跟着抄成「小白子和芙芙猫在奶奶的客厅里玩」，而奶奶在卧室睡觉、根本没出镜——抄过去就等于声称她在画面里。**`location` 不在扫描范围内，它从来不是失败原因**：实测 `location`「奶奶的客厅」+ 干净 `visibleAction` 直接通过。

因此不要靠「`location` 也不许写归属」来消除这个诱因。`location` 是唯一能区分同类空间的字段：下游分镜按它设计地点（4.0 的 `visualDesign.locations[]`），判断「是不是同一个地点」只能看 `location` 与 `visibleAction`，后者按上面的规则不许写归属。两个不同的院子都写成「院子」会被当成同一个地点、共用一套地点设计，**且没有任何校验器会报错**——那是拿一个响亮的硬失败换一个静默的错误合并，与第五节第 4 条「隐藏错误」的方向相反。回扫 124 份历史故事：62% 的 `location` 带归属，剥掉后 2.4% 出现真实碰撞（「院子」← 小白子家院子 / 小禾家院子；「门口」← 爷爷家门口 / 奶奶家门口）。另有 2 次 live 探针显示模型本来就写对了（`location`「李奶奶家门口」+ `visibleAction`「小白子站在木门前」），所以这是个别失败，不是规则失效。

这条**让现有校验器变正确，而不是让它变聪明**——裸子串匹配（`literalContractTextIncludes`）恰好就是这条规则的判据，永远不需要语义判断。依据是 2026-08-31 取证：契约从 08-30 起承诺那三条豁免，扫描却一条都没实现，回扫 180 份可解析历史输出，`FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING` 命中 45 条，**约三分之二是模型照提示词写了合法文本反被判失败**（17 条写在物件上的名字、5 条地点归属称呼、1 条画外声音、1 条他人转述，另约 6 条散在「其它」里）。

**曾短暂存在过一个 `nonVisualMentions` 登记字段，已删除，不要重新引入。** 它让模型逐字摘出非视觉提及来换豁免，问题是它连 `visibleAction` 一起豁免——而本节自己写着「登记只豁免 `shotAndSound`」是这套机制不沦为免检后门的唯一原因。上线后三次真实调用**全部**拿它登记离场动作（`mentionExcerpt: "奶奶回屋拿更多被子"`），只因为模型是从 `beatSheet` 抄的摘录、比 `visibleAction` 少一个「转身」，才被逐字核对拦下；照 `visibleAction` 抄就会全部放行。`offscreenSoundSources` 保留——它只豁免 `shotAndSound`，是安全的那个不对称，降级为「名字实在去不掉」时的兜底。

**离场不单独做机制，它是同一条纪律的另一个触发点。** `characters` 是本场的**选角声明**，`visibleAction` 不能演一个没选的角色。三条出路：①确实露了脸（哪怕只是转身走开的背影）→ 写进 `characters`；②想让他不在这一场 → **写离场的结果，不写离场的动作**（不写「奶奶转身回屋拿更多被子」，写「木门在身后合上，晾衣绳边只剩下小白子」）；③这个动作属于上一场 → 挪到上一场结尾。

前三版提示词都在跟模型争「她算不算出镜」，**七次调用、三个提示词版本，一次都没让步**：加「离场也算出镜」后 `prompt_tokens` 14096→14243 证明新文本确实送达，同一句照样失败，其中一次模型还在 `shotAndSound` 写了「中景展示奶奶离开的背影」——它知道她在画面里。第四版改成承认模型意图并直接给替代写法，**但没有把握**，失败仍是响亮硬失败。**不得给它挂自动纠错**：校验器只证明「名字出现了」，正解有两个（她真在画面里 → 补进 `characters`；她不在但文本写错了 → 改文本），推导不唯一，猜错就是凭空签发一条视觉事实、让下游把人渲染进画面。

**空数组是无人场次的正确值，不是错误。** 空院子雨水、屋外烟囱远景、桌面道具特写、城市建立镜头、角色离开后的空镜、纯转场环境镜头都合法；禁止空数组只会逼模型硬塞一个没出镜的角色，反而污染这个字段。放开不打开缺口——真正出镜的标准角色仍被 `visibleAction` 扫描抓住，有对白的场次仍被说话人校验抓住，两者都不猜「这句话里有没有人」。空镜场次照样可以有 `visibleAction`、`shotAndSound` 和 `offscreenSoundSources`。

唯一新增的兜底是故事级的：**所有场次的 `characters` 全为空时抛 `FULL_STORY_NO_VISIBLE_CHARACTER_SCENE`**（path `fullStory.sceneScript`）。单场空镜合法，整片没有任何角色出镜则不成立；`ensureFullStoryMatchesProfile` 只查整个 JSON 含不含固定角色名，`characterBible` 里有名字就能通过，兜不住这一条。

**`offscreenSoundSources`（可选数组）= 本场只以声音出现、明确不出镜的角色名。** `shotAndSound` 一条自由文本里同时承载画面描述（可能出镜）与声音来源（不代表出镜），程序无法也不得靠正则或词表区分，因此改为要模型**显式登记**。语义边界：

| 字段 | 含义 | 扫描口径 |
| --- | --- | --- |
| `visibleAction` | 可见主体事实的唯一字段 | 只认 `characters` |
| `shotAndSound` | 画面 + 声音混合描述 | 认 `characters` ∪ `offscreenSoundSources` |

- **登记只豁免 `shotAndSound`，绝不豁免 `visibleAction`**——这条不对称是整个机制不沦为免检后门的唯一原因：实际参与本场的人物必须写进 `visibleAction`，藏了会在那一档被抓，不写就等于承认没出镜。
- 同一名字同时出现在 `characters` 与 `offscreenSoundSources` → `FULL_STORY_SCENE_SOUND_SOURCE_ALSO_VISIBLE`，明确失败不选边。
- 登记了但 `shotAndSound` 没提到该名字是**合法的**：登记本身不产生视觉事实。
- 名称精确性与 `characters` 共用一份判定（`FULL_STORY_SCENE_CHARACTER_NAME_INEXACT`），禁止另建第二套词表。
- 该字段**不在**局部纠错可写范围内，Beat–Scene postpass 也必须逐字冻结它。`dialogue[].speaker` 语义不变，仍必须逐字存在于同场 `characters`；画外声音只描述在 `shotAndSound`，不编码成 `dialogue` 条目。
- 旧 Story 不带该字段时行为逐字不变（strict schema 里它不是 required）。

`location` = **本场实际发生的可拍摄物理地点**，不是画风、光线或色调。垂直赛道里出现的风格词不得流进 `location`——视觉风格由下游 Animation Plan 统一设计（4.0 的 `visualDesign` 与签发的画风），在 Full Story 重复它会让每场地点看起来一模一样，反而丢掉地点信息。

```
vertical: "治愈/日常/日系 2.5D 新海诚光景"
→ location: "集市旁草地"                          ✅
→ location: "日系2.5D新海诚光景风格的集市旁草地"   ❌
```

该约束写在 `fullStoryPrompt` 硬约束里，**没有确定性校验兜底**：判断一个词属于地点还是画风需要语义判断，写死词表会误伤「日系村落」这类合法地名，而 Full Story 失败的代价很高。上游 `sourceScriptReconstruction.scenes[].location` 不受此约束影响，它本来就只写原片观察到的地点。

角色一致性禁止项：自动新增未登记主要角色、修改 variant 中已有角色身份、修改 `careRecipient`、修改 `protagonist`。任何角色变化必须明确登记、明确理由、明确影响范围。

### 2.11 职责隔离

| 层 | 负责 | 不负责 |
| --- | --- | --- |
| Full Story | 叙事结构、角色、场景、对白、剧情逻辑 | 镜头动画实现、动作生成、视频生成 |
| Animation Plan（4.0） | 片段划分与时长、beats 里的景别/机位/可见动作/对白/声音、未指定的角色与地点外观设计、镜头连续性 | 重新创作剧情、修改核心因果与角色身份关系、改变结局与故事主题；单镜视频提示词另由 `shotVideoPrompt` 按需编写 |


### 2.12 状态隔离

所有新功能必须继续考虑：`variant`、`story revision`、`plan revision`、`request id`、`media namespace`、`digest`。

**禁止**只用 `variant.id`、`shotId`、`timestamp` 作为唯一身份——这会导致旧 Story 污染新 Story、旧视频覆盖新视频、异步请求回写错误版本。

- Variant 内容变化必须**递归**使旧 Full Story、Animation Plan 和媒体 Artifact stale。
- 模型请求开始时冻结依赖 revision，返回时同时经过浏览器 request token 与服务端 `expectedCurrentRevision`/dependency 校验。
- Animation Plan 每个 revision 签发独立 media namespace。
- 用上一镜抽帧生成的后镜 `shotVideo` Artifact 必须**同时**依赖当前 Animation Plan 与上一镜 `shotVideo` 的精确 revision/digest；上一镜重生成或切换候选必须递归 stale 下游视频。切换后镜自身候选时保留既有媒体依赖。
- **之前生成的版本（2026-10-24）**：每生成一次，这一镜的 `shotVideo` 就整份换成新的一批候选，旧的只留在 superseded 修订里。分镜卡直接显示当前候选（10-11 删旧版分镜时播放器那一格一起删了，4.0 卡片一度只在生成弹窗里看得到视频），下面折叠「之前生成的版本」。`POST /api/production/shot-video/history` 只列**当前分镜版本**下生成、选中视频文件仍在当前 media namespace 的修订，并由服务端写明能不能换回；`POST /api/production/shot-video/restore` 在 Run 锁内把那一版**原样重新签发**（内容与依赖都从 Run 读，不收页面副本；`expectedCurrentRevision` 必须对得上；依赖必须仍是当前有效版本，上一镜换过视频就接不上、明确拒绝；任务占着这个目标时不写），之后照常递归 stale 依赖原当前版本的下游，页面换回前先说明会作废哪一镜。通用实现是状态库的 `listArtifactRevisions` / `restoreArtifactRevision`。
- 设、换、移除场景参考图（`locationReferences`，§2.6）与「设为人物参考图」同规格：分镜新 revision + 新媒体命名空间，递归 stale 这篇的单镜提示词与镜头视频。
- 浏览器中的 `shotVideoResults` 必须按 **variant + shotId** 隔离，禁止只用 `A01` 作状态键；单个媒体 stale 只移除对应结果，不清空其他 current 媒体。

---

## 三、模型内容纠错边界（fail closed 优先）

**已经解析为候选对象的模型内容错误，绝不允许通过"把完整失败 Artifact 发回模型要求整包重写"来恢复。**

只有同时满足以下条件，才允许签发**一次**有界局部纠错：validator 输出稳定 `code + RFC 6901 JSON Pointer + reason`、候选完整、目标已存在、事实来源唯一、对应 stage adapter 明确授权。

没有可信 diagnostics、没有唯一权威、整个对象/数组项丢失、候选非对象、adapter 不支持时 → **必须 fail closed**。不得解析人类错误消息猜 path，不得自动扩大可写范围。

### 当前唯一的 adapter

| 协议 | 覆盖 |
| --- | --- |
| `full_story_partial_repair/1.0` | 仅 protagonist `name` 缺失/类型错误/空字符串，且验签边界提供唯一姓名 |

Animation Foundation 的 `artifact_partial_repair/1.0`、语义 Prompt 修复 `animation_video_prompt_semantic_repair/1.0` 与镜头台词补写 `animation_shot_dialogue_repair/1.0` 已随旧 3.0 分镜删除，不得重新引入。4.0 自主分镜不做局部纠错，只带诊断整体重做一次（§2.1）。

### 通用协议约束

- 服务端**独占**私有签发身份、`baseDigest`、authorityDigest、repairId、目标 path、mutablePointers 与 authority。模型取得的序列化计划不能作为可合并计划。
- 第二次模型请求只发送：目标 currentValue、diagnostics、修复说明、最小权威投影。
- 模型只能返回等量、同序 `{repairId, replacement}`。**不得返回 path、op、完整 Artifact 或额外字段。**
- 服务端必须在 clone 上原子合并，证明目标内未授权事实与全部目标外数据不变，重新投影并验证当前 authority，然后**从头执行该阶段完整 Schema、角色、剧情与跨字段校验**。
- 唯一的再取证例外：`referenceAnalysis` 原生视频候选仅因 `VIDEO_EVIDENCE_TIME_INVALID` 失败且已有关键帧时，丢弃该候选并用既有 frames 重取一次——不发送失败 Artifact，不属于 repair。
- 网络、鉴权、429、timeout、lineage stale、签名失效**都不是内容 repair**。

### Legacy Full Story Beat–Scene 提交前复核

以下仅适用于无版本的旧格式，`full_story/1.1` 不生成 beatSheet，也不调用此协议。

与失败候选 repair **严格分离**。只能在初轮候选（含已用掉的唯一 retry 或 protagonist `name` 局部纠错）通过 exact Schema、Scene Contract、固定角色/Profile、Variant 与既有语义边界的完整校验**之后**执行；失败候选不得借此补写正文。

- 使用同一已选文本 provider/model；第二次请求只包含这份完整合法的 Full Story JSON 与专用复核提示，**不得**再次上传 `creatorProfile`、Theme Variant、Creative Brief、Visual Guardrails、`referenceAnalysis`、Reconstruction 或其他边界/变体数据。
- `beatSheet` 在复核中是**只读**叙事目标。无明显遗漏必须返回 unchanged。
- 唯一可写范围：把受信 `addition` **append** 到已有 `sceneScript[i].visibleAction` 末尾，原值必须保持为逐字前缀。`addition` 必须是对应 `beatSheet[beatIndex].storyAction` 中一段**连续、逐字相同**的原文，且必须包含该 review 逐字返回的 `beatEvidence`；证据只能引用该 `storyAction` 与目标/相关场次现有 `visibleAction`。
- 配额：一次最多补 **3** 个已有场次，每条 addition ≤ **600** 字，合计 ≤ **1200** 字。
- 其余全部冻结：场次数量与顺序、`sceneId`、`timeRange`、`location`、`characters`、对白、`shotAndSound`、`emotionNode`、`dramaticFunction`、`shootingNotes` 及 `sceneScript` 外全部字段。
- 无法逐字投影必须返回 `blocked`，禁止概括、改写、拼接不连续片段或自行补写。
- `blocked`、协议错误、供应商错误、越界 diff、非追加式改写、最终完整复验失败 → **fail closed**：不保存原候选作为 fallback，不发起第二轮复核，不扩大为整包重写。
- Provider call 预算：正常 **2** 次（初轮 + 复核）；初轮消耗 retry 或局部纠错时最多 **3** 次，**禁止第四次**。
- 初轮候选、复核响应、合并中间态都不是 Artifact / revision / Checkpoint / 第二份 Story 事实源。该 postpass **不扩展** partial-repair adapter，也不是 Full Story v2 / Canonical Story / 通用 Auditor。

### Debug 观测 sidecar（四套，互相隔离）

| 环境变量 | 内容 |
| --- | --- |
| `PARTIAL_REPAIR_DEBUG_DIR` | 已成功签发 repair plan 后的四阶段记录（trigger / prompt / response / result），单文件默认 ≤ 256 KiB |
| `FULL_STORY_MODEL_OUTPUT_LOG_DIR` | Full Story primary / retry-repair / Beat–Scene postpass 的完整 completion `content`，metadata 含 `stage`；attempt 目录用 `createUniqueDirectory`（`src/unique-directory.js`）而不是 `fs.mkdtemp`——未开长路径支持的 Windows 上 `mkdtemp` 约 248 字符就失败，浏览器 Run 内这层目录本身约 250 字符，此前整条日志被静默丢掉 |
| `ANIMATION_PLAN_MODEL_OUTPUT_LOG_DIR` | 分镜路由与单镜提示词路由里的原始 completion（经 prompt capture 抓取），固定 `scope=animationPlan`；读响应副本时复读叫停记为 `MODEL_OUTPUT_DEGENERATE / degeneration`，与 `classifyAttemptError` 同口径（2026-10-05 之前记成断流） |
| `STAGE_MODEL_OUTPUT_LOG_DIR` | 工作流各阶段的原始 completion，按 stage 分 scope，完整清单是 `server.js` 的 `STAGE_MODEL_OUTPUT_LOG_SCOPES`：参考视频链路各阶段、候选对照评审与命题修订、剧情体检与按问题修改、承诺核对、4.0 自主分镜六步（`storyboardCharacterFacts` / `storyboardDesign` / `storyboardReview` / `storyboardRevision` / `storyboardReviewFinal` / `shotVideoPrompt`）、导演助手、一句话修改与主题变体（剧本格式，scope `referenceRewrite`）。成功与失败都记，失败判定复用 `classifyAttemptError`。走 `generateValidatedJson` 的阶段注册 scope 即生效；走 `modelCallCoordinator` 的阶段由调用方自己接 `attemptObserver`（自主分镜由 `storyboard-workflow.js` 的共用 `call()` 接，按问题修改由 `createStoryQualityRepair` 接，导演助手由 `createDirectorAgentTurn` 接，一句话修改由 `createOneSentenceEdit` 接，主题变体（剧本格式）由 `createScriptVariants` 接），每次 provider 调用各留一条。**scope 取值必须逐字等于 stage 名**——writer map 按 scope 建、按 stage 查，对不上就静默不写（2026-09-07 之前曾有阶段没注册，失败时原文永久丢失） |

统一约束（第四套与前三套逐字同规格）：

- **只写**目标 currentValue、结构化 diagnostics、最小 authority、拒绝原因、模型 completion content。**禁止写入**完整 Story/Animation Plan（partial-repair 记录）、请求 Prompt、原始 HTTP envelope、Header、API Key、Cookie、Data URL、Base64 媒体。
- 没有签发 plan 时不得创建 repair 记录；未发生的 repair 不得伪造记录。
- 目录位于 `public/` 时必须禁用；文件权限必须私有并原子写入。
- **必须 fail-open**：写入失败只输出脱敏告警，不得改变 repair/postpass 的成功失败结论、不得增加模型调用、不得回退保存 raw、不得改变 validator/Plan commit/错误文案/重试预算/lineage。
- 这些文件**不是** Artifact、Production Lineage、业务事实来源、恢复数据或导出包内容。

---

## 四、修改流程

### 第一步：确认现状

必须实际检查：当前 git HEAD、文件是否存在、当前调用链、当前测试覆盖。

**禁止**：根据旧聊天记录判断代码状态；根据文件名推断功能存在；根据 TODO 推断已实现。

### 第二步：证据分层

明确区分并写出来：已确认事实 / 当前既有契约 / 推断 / 尚未确认的问题 / 新提出的架构决定。

同时明确：相关字段**由谁生成**、**由谁消费**、**哪个字段是权威事实来源**、**冲突时的优先级**、**至少一个合法反例**。

若事实来源、字段语义或冲突优先级尚未明确：

- 不得修改生产代码；
- 不得新增自动覆盖、自动同步或默认值恢复；
- 不得在冲突中选择任一字段作为真相；
- 应继续只读调查，或明确请求架构决定。

> 两个模型输出字段发生冲突，只能证明数据不一致，**不能证明其中某一方正确**。
> 自动修复只有在正确值能从权威上游**唯一推导**、且不会删除合法信息时才允许实施。

### 第三步：明确修改范围

计划必须说明：① 改哪些文件 ② 为什么改 ③ 是否改变数据结构 ④ 是否影响已有流程 ⑤ 如何验证。

优先小步：**增加校验、增加隔离、增加测试、增加边界**。避免大规模重写、替换整个流程、重新设计全部模型。

### 第四步：实施中的止损

出现新证据推翻原假设时**立即停止叠加补丁**，返回根因调查。**不得用第二个修复掩盖第一个修复。**

### Bug 修复流程

```
复现 → 确认调用链、字段职责与事实来源 → 定位能解释全部现象的根因
     → 检查合法反例 → 设计最小修复 → 增加测试
     → 回放原始失败数据 → 验证完整流程
```

涉及模型输出时，还必须回放原始失败数据并验证至少一个合法反例。

**禁止**：看到错误日志就直接改提示词。

---

## 五、绝对禁止

1. 为了通过测试**降低校验标准**。
2. 增加**关键词白名单**绕过真实问题。
3. **改变字段含义**。
4. **隐藏错误**——失败时返回默认值是错的，明确报错才是对的。
5. 顺手重构 / 顺手优化 / "统一架构"（未获明确授权时）。

### 5.1 供应商错误码提示（`src/provider-error-codes.js`）

把供应商返回的错误码翻译成可执行中文提示，是**纯展示层**：不影响是否抛错、抛什么错、重试预算或 HTTP 状态码，也不参与任何业务校验。三条硬规则：

- **只增不减**：供应商原文逐字保留在既有 `detail` 字段，解释放在新增的 `providerError` 里。用友好文案顶替原文就是上面第 4 条说的隐藏错误。
- **匹配不到就返回 `null`**，调用方回退原文。编一句「可能是网络问题」比不解释更糟。
- **码表只抄官方文档**，文件头标注每张表的出处 URL 与核对日期；供应商改表就更新这里，不得靠猜测补条目。

接入点只有三处错误出口（视频 / 图片 / 文本），全部在 `src/server-error.js`。**后台任务失败时同样保留（2026-09-25）**：此前 Durable Task 的 `sanitizeTaskError` 只存 `code/category/message/details`，供应商原因在这一步丢掉，用户只看到「Qwen 请求失败（400）」而看不到「阿里云账户欠费」。现在任务错误多一个可选 `providerError`，由 HTTP 出口与任务共用的 `describeServerProviderError()` 识别（内部仍是同一份 `describeProviderError` 码表，不另写映射），经 Task Store 既有脱敏与限长后落盘；识别不出来就不写这个键，`code/category/message/retryable` 逐字不变，旧任务记录照常加载。浏览器的任务状态、导演与 `waitForDurableTask` 抛出的错误都用 `taskErrorMessage()` 拼上 `providerErrorText()`。用今天欠费的千问账号真实请求核对过：识别为 `Arrearage` → 阿里云账户欠费，并带供应商原文。命中依据分 `code`（供应商业务码）与 `httpStatus`（按状态兜底）两种，展示标签必须如实标明是哪一种——按状态命中时不得把响应体里那个无关的 `code` 显示成来源。这三处的 `retryable` 跟随官方文档判定。

**原文必须真的显示出来（2026-08-30）。** 按 `httpStatus` 兜底命中时，`guidance` 只能给通用建议（「检查请求参数是否符合该供应商的接口要求」），此时供应商原文是唯一可执行的信息，`providerErrorText`（`public/compiler-observability.js`）必须把 `providerError.providerMessage` 一并渲染。注意 `ModelResponseError` 分支（`src/server-error.js`）的响应体**没有 `detail` 字段**，原文只存在于 `providerMessage`——只渲染 `title`/`guidance` 会让唯一有用的那句消失。实测代价：kimi-k3 的「Parameter 'temperature'=0.3 is not supported」被吞掉，用户屏幕上只剩三句同义的「请求不合法」，只能靠翻 debug 目录才查得出来。

**火山方舟内容审核码（2026-10-14）。** `ARK_CODES`（Seedance 与即梦共用）补上官方「推理错误码」表里 HTTP 400 的全部 24 个审核码（`*SensitiveContentDetected*` 与 `*RiskDetection*` 两组），出处改为 `https://www.volcengine.com/docs/82379/1299023`：原来写的 82379/1359411 是方舟「常见问题」页，上面没有错误码表。起因是 A04 连续三次 `InputTextSensitiveContentDetected`，表里没有审核码，按 HTTP 400 兜底成「请求不合法 / 检查请求参数」，把人引去查参数；现在显示「内容审核判定输入文本可能包含敏感信息」并带供应商原文。官方含义一律是「请您更换（输入内容）后重试」，所以 `retryable` 全为 `false`；指引只建议改提示词或参考素材，并写明改完是否重新生成由用户决定、系统不会自动重试（§2.6）。同表的 `ContentSecurityDetectionError` 是风险识别服务自身失败、不是内容被拦，文档也没给处理建议，没收录，仍按 HTTP 400 兜底。同日删掉了这页上已经没有的 `InvalidEndpoint.NotFound`（现在叫 `InvalidEndpointOrModel.NotFound`，未补）与 `ModelLoadingError`，它们改按 HTTP 状态兜底。

**按模型拒绝 `temperature` 的清单（`src/qwen-client.js`）与错误码表同规格。** `MODELS_REJECTING_TEMPERATURE` 只登记供应商实测返回的事实，标注来源与核对日期；**禁止按模型名前缀推断**——`kimi-k2.7-code` 实测接受 `temperature`，写成前缀匹配会静默改变一批模型的采样行为。命中时**只摘掉 `temperature`**，`top_p`/`response_format`/`max_tokens` 一个都不能少，否则就是借着修一个参数改变采样行为。不在清单里的模型照常发送，供应商拒绝就如实抛错，**不静默重试、不降级**。来源：2026-08-30 实测 `kimi-k3` → HTTP 400 `Parameter 'temperature'=0.3 is not supported for kimi-k3 model.`

---

## 六、当前不存在的功能

**禁止**在代码、文档或回复中认为以下功能已经存在：

- Full Story v2
- Canonical Story
- Canonical Pipeline
- 完整批量 Production Package / production workspace
- Receipt
- Canonical Provenance

当前 HEAD 确实包含独立的 Production Lineage v1、本地 Run/Stage/Artifact/Checkpoint 状态库和签名的 v3 测试/规划包——**它们不是**上述任何一项。

### `fullStoryV2` 命名说明

代码中的 `fullStoryV2`、`cast`、`registry`、`confirmation` 属于 **Phase 2 Cast / Character Governance** 或未来规划。

正确表述：Character Registry、Cast Proposal。
错误表述：Canonical Story 已接入 / Full Story v2 已实现。

### 已删除的功能（2026-10-11）

用户 2026-10-11 决定：**不再支持旧 2.0（v2 首尾帧，`startFrame`/`endFrame`）与 3.0（`direct_shot`，`promptSchemaVersion: "3.0"`）Animation Plan**，只保留 4.0 自主分镜。**下列功能都已删除，不得重新引入**；真有需要，先拿出新的失败数据并取得明确的架构决定。

**遇到旧 Plan 时**（判定只有一份：`public/storyboard-plan.js` 的 `legacyAnimationPlanVersion()` / `legacyAnimationPlanMessage()` / `ANIMATION_PLAN_VERSION_UNSUPPORTED`，不得另写判定）：

| 位置 | 行为 |
| --- | --- |
| 生成（`createAnimationPlanWithMetadata`） | 只接受 `animationPlanVersion: "4.0"`，缺省或其他值 `InputError`（HTTP 400） |
| 契约（`ensureOutputContract(_, "animationPlan")`） | 非 4.0 抛 `OutputContractError`。这是函数级契约，目前没有生产调用者（4.0 生成直接用 `ensureStoryboardPlan`），线上生效的拦截是本表的生成、服务端消费与提交口 |
| 服务端消费（镜头视频、单镜提示词、角色参考精修与出图、一句话修改的改分镜与改单镜提示词等读 Plan 的任务与路由） | HTTP 409 |
| 通用提交口 `/api/production/artifact/commit` | 拒收非 4.0 的 `animationPlan`，也拒收新的 `shotFrame:*` 产物 |
| 测试包 | `sealPackage` 拒绝封装；`validatePackage` 在建 Run 之前拒绝导入（`ProductionStateError` 400） |
| 页面 | 显示「这是旧版 X 分镜，已不再支持（只支持 4.0 自主分镜）。请重新生成分镜。」与「重新生成分镜」按钮；旧 Run 的 `shotFrame:*` 留在磁盘、不再读取 |

错误码：参考视频 Run 的生成、契约、服务端消费、提交口拒收旧 `animationPlan`、3.0 测试包的封装与导入，都是 `ANIMATION_PLAN_VERSION_UNSUPPORTED`。三处例外：剧情 Run 生成分镜时版本不是 4.0，先被剧情入口拦下（400 `STORY_ENTRY_PLAN_VERSION_UNSUPPORTED`）；剧情 Run 的 3.1 测试包里分镜不是 4.0（400 `PRODUCTION_PACKAGE_PLAN_VARIANT_MISMATCH`）；提交新的 `shotFrame:*` 产物（400 `SHOT_FRAME_ARTIFACT_UNSUPPORTED`）。不迁移、不自动升级，也不当成 4.0 读取。旧任务记录照常读出；创建已删除类型的任务得到 `TASK_KIND_UNSUPPORTED`，请求已删除的路由得到未知路由的 404。

**删除的模块与能力**：

- 三个弃置编译器：Character Feature Compiler、Static Frame Compiler（含 Grounding）、本地 Prompt Compiler，以及它们的配置（`STATIC_FRAME_COMPILER_*`）、模型阶段 `staticFrameCompiler` 与页面。
- 首尾帧：`first_last_frame` 视频模式、首尾帧出图（`/api/generate-shot-frame-image`、任务 `shotFrameImage`）。
- 只支持首尾帧的可灵（Kling v3、v2.1）与自定义 VideoHTTP 视频供应商；镜头视频只剩 Seedance 2.0 与 MiniMax H3（2026-10-25 起另有本地 H3，见 §2.6，它不是 VideoHTTP 的翻版）。
- 3.0 生成链：Foundation 与镜头批次生成、逐镜语义审计与修复、台词补写、Foundation 局部纠错（`artifact_partial_repair/1.0`）。
- 3.0 终审与定向修订（`/api/animation-plan-review`、`/api/animation-plan-revision`）、批量视频（任务 `shotVideoBatch`）、方言改写（`/api/animation-plan/video-prompts/rewrite`、任务 `animationPromptRewrite`，含 `minimax_h3` 退役 Profile 与 Plan 级 `videoPromptProfile`）。
- 负面词体系（逐镜 `negativePrompts`）与 `character-reference-sync`（设为人物参考图后改写镜头提示词）。

**升级注意**：`.env` 里 `SHOT_VIDEO_PROVIDER` 还写着 `Kling` / `VideoHTTP`，或者还配着 `VIDEO_HTTP_CONFIG` 时，服务启动明确失败（与 `DEFAULT_LLM_PROVIDER` 指定的那家没配置时同规格，不悄悄改用 Seedance），报错写明「可灵（Kling）与自定义 VideoHTTP 已于 2026-10-11 删除，请把 .env 里的 SHOT_VIDEO_PROVIDER 改成 Seedance、MiniMax 或 LocalH3（本地 H3）」；`VIDEO_HTTP_CONFIG` 原来会被 worker 合并进 Seedance / MiniMax 的请求体，所以同样不得悄悄忽略（`src/shot-video-providers.js` 的 `assertNoRemovedVideoHttpConfig`，启动与 worker 各查一次）。

历史设计与实测记录在带「历史文档」横幅的 `docs/animation-plan-source-of-truth.md`、`docs/animation-plan-review-落地方案.md`、`docs/animation-plan-revision-实施计划.md`、`docs/Character-Feature-Static-Frame-Compiler-改造说明-2026-07-29.md`、`docs/negative-prompt-refactor-examples.md` 等文件里，只作历史参考。

---

## 七、导入导出

浏览器可导出的 JSON 分两类：普通创意 JSON，以及服务端签发的 **v3 测试/规划包**。

v3 包必须包含：schema version、digest、signature、production lineage、validation。导入时必须验证上述字段与 parent lineage 并建立**隔离的新 Run**；禁止与现态静默混合，包内旧媒体结果不得直接恢复。

包里的 `animationPlan` 必须是 4.0：封装与导入都拒绝旧分镜（参考视频的 3.0 包 `ANIMATION_PLAN_VERSION_UNSUPPORTED`，剧情的 3.1 包 `PRODUCTION_PACKAGE_PLAN_VARIANT_MISMATCH`，见「六、已删除的功能」）。

它仍**不是**包含批量执行、供应商状态和完整 canonical provenance 的 Production Package。**禁止把普通 JSON 描述为"可信生产包"。**

「从剧情开始」的 Run 签 `3.1` 包（2026-10-10；第一期曾明确拒绝导出）。同一个包类型，必带 `entryMode: "story"` 与 `storyMode`；参考视频的包仍是 `3.0`，签名字节不变（golden 测试锁定）。**版本号不能省**：沿用 3.0 时旧程序会把「只给角色设定」的包当成参考视频的包导入，得到坏掉的 Run 且不报错。

- **包内容由服务端从 Run 读出**：原文、角色边界、候选、选中记录、固定角色设定一律不用浏览器副本，否则等于借打包导入绕过 `STORY_SOURCE_SERVER_ONLY`。页面只发 `exportedAt` / `mode` / `modelInfo` 与剧情、分镜两份副本（只用来核对是当前版本），多发任何字段 400 `PRODUCTION_PACKAGE_STORY_INPUT_INVALID`。
- **依赖图只有一份**（`STORY_PACKAGE_GRAPH`），每份产物的上游必须逐项完全相等；第一期第一版的「粘贴完整故事」Run（带候选）导出时 409 `PRODUCTION_PACKAGE_LINEAGE_UNSUPPORTED`，不改它的结构。签名前与导入时共用 `validateStoryPackageBody`；「只给角色设定」必须恰好一个候选 V1 且与选中记录相同，否则导入后再跑剧情准备会重签选中记录、把剧情和分镜判成过期。
- **导入重建独立的剧情 Run**：先写 Run 元数据（含 `startedBy: "package-import"` 与来源包摘要），再由服务端按依赖图顺序提交原文与各份产物，分镜签发新的媒体命名空间，角色边界不重签。**这是除开 Run 以外唯一写 `storySource` 的地方。** 页面导入剧情包后从服务端读回 Run（同刷新恢复），不从包内容拼状态。
- 导出的文件里有故事原文（导入要靠它重建 Run），服务端不留存。详见 `docs/production-lineage-state.md` §7。

---

## 八、测试与文档

- 修改后必须运行 `npm test`。
- 测试失败时必须说明属于哪一类：**业务失败 / 环境失败 / 测试本身问题**。不能简单忽略。
- 新增架构必须同步更新：`docs/`、`README.md`、`AGENTS.md`、本文件。避免代码与文档长期偏离。
- **待办勾选**：GitHub Benchmark 后续改造以 `docs/GitHub-Benchmark-后续改造待办.md` 为执行清单。每完成一个实施步骤，必须在同一次工作中勾选对应子项；只有验收标准全部满足才能勾选父任务，并填写完成记录。

---

## 九、优先级

| 级别 | 内容 |
| --- | --- |
| **P0**（已实现，必须保持） | variant digest、story revision、plan revision、media namespace；上游 revision 变化递归 stale 下游；request token + `expectedCurrentRevision` 双层拒绝旧异步回写；媒体目录与文件名绑定 project/run/plan revision/digest |
| **P1** | Full Story Contract：角色提及误判、临时角色漏检、`careRecipient` 漂移、variant context 绑定 |
| **P2** | 已实现导入验证、签名机制、持久化状态、媒体生命周期；**尚未实现**远端任务接管、批量队列、完整视觉 QA、成片恢复 |

---

## 最重要的原则

修改任何代码之前：**先理解系统。**

不要假设。不要扩大范围。不要为了让测试通过破坏业务约束。
优先保证 **正确性、一致性、可追踪性、可恢复性**，而不是代码数量减少、实现速度或表面通过。
