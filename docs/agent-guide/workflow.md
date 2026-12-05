# 项目、生产入口与导演助手

2026-12-03 归档。原文中的「当前」指记录时的版本。现行专题文档见[索引](README.md)。

<!-- 原 AGENTS.md 第 1–38 行 -->

## 项目身份

项目名称：

mimo-short-video-director

项目定位：

AI 短视频生产工作流系统。

目标：

将输入视频/创意素材转换为：

去配乐与转写
→ 视频分析
→ 剧情理解
→ 创意重构
→ Visual Guardrails
→ Story
→ Animation Plan 4.0（自主分镜）
→ 角色参考图与单镜提示词
→ 视频生成（全能参考）
→ 导出生产数据

当前系统重点是保证：

- 剧情一致性
- 角色一致性
- 镜头连续性
- AI 输出可验证性
- 生产流程可恢复性


---

# 1. 当前架构事实（必须遵守）

## 剧情入口、导演助手与参考片仿写

<!-- 原 AGENTS.md 第 45–59 行 -->

**从剧情开始（2026-10-09，第一期）**：首页新增第二个入口，Run 元数据 `entryMode: "story"`（缺省即参考视频 Run，旧 Run 不回填）。用户粘贴完整故事（`storyMode: "fullStoryText"`，严格按原文）或只给固定角色设定（`"characterOnly"`，原创一个）。`POST /api/production/run/story/start` 按 v3 导入的顺序建 Run（校验 → 清空本页视频与旧 Run → createRun → 服务端提交 `storySource` → 绑定工作区），`storySource` 是用户原文唯一的存放处：浏览器通用提交口拒收（`STORY_SOURCE_SERVER_ONLY`），服务端只在开 Run 与导入 3.1 测试包时写它（2026-10-10，见 §9），Run 元数据一次写定 `storySourceDigest`，各任务读取时核对（`STORY_SOURCE_TAMPERED`）；原文不进 Task Store、浏览器存储或 `creatorProfile`。`storyPipeline` 父任务（与 `directorPipeline` 并列、互不复用，无暂停/终止）按 Run 元数据里的 `storyMode` 跑两步，第一步都是只看文字的角色边界（复用 `visualGuardrails` 阶段设置，`sourceSimilarityRules` 必须为空）。只给角色设定时第二步是单个故事候选（复用 `variants` 阶段设置），之后由服务端签发 `variant:V1`。**粘贴完整故事不生成候选**（2026-10-09 补充，起因是用户反馈「给了剧情就不要再改一遍」）：第二步直接按原文拆出可翻拍镜头 `fullStory:V1`（子任务 `storySceneScript`，复用 `fullStory` 阶段设置，与分场页「重新拆分」的独立 `fullStory` 任务调同一个函数）；这类 Run 里 `V1` 是「故事位」而不是候选编号，`fullStory.selectedVariantId` 由服务端写成 `V1`（与 `targetDurationSeconds` 由时间轴派生同规格），完整剧情、分镜、角色图与人物精修的请求体出现 `variant` / `themeVariants` / `candidateBinding` / `selectedVariant` 任一副本一律 400 `STORY_ENTRY_INPUT_INVALID`。角色边界 `sourceDigest` 剧情 Run 用第 2 版（固定角色设定三项 + `storySource`，版本号写进哈希输入），参考视频那一版逐字节不变；候选（只给角色设定）用从视频版严格 Schema 派生的一份（去掉四个对照原片的字段、恰好一个、id 由服务端签发）。完整剧情、4.0 分镜、人物精修、角色参考图与镜头视频按 Run 元数据分支依赖与边界校验，视频 Run 行为不变；剧情 Run 上的参考视频专用任务一律 409 `TASK_ENTRY_MODE_MISMATCH`，只支持 4.0 分镜，不支持展开前体检、候选评审/修订与按问题修改；测试包签 3.1（2026-10-10 起，见 §9）。粘贴原文模式用新的按原文拆场提示词（`storySceneScriptPrompt`）：原文是唯一依据、提示词里没有候选，主角改名（原文称呼与固定角色名不同时改成固定角色名，唯一允许改的字）与台词只能逐字取自原文的规则都在其中；与完整剧情共用的规则（场次合同、输出结构、角色与道具之分、外观不等于能力、时间轴写法）在运行时从视频版 `fullStoryPrompt` 按锚点逐字截取，锚点对不上直接抛错，视频版提示词由 golden 测试锁定逐字不变；4.0 分镜锁定台词；粘贴原文的 Run 不提供「检查剧情硬伤」（它拿候选核对承诺）；另有只读的台词核对（`/api/production/story-entry/dialogue-check`，只提示不拦截）。完整契约与已知缺口见 `docs/story-entry-phase1-2026-10-09.md`。

**导演助手对话栏（2026-10-09，导演 Agent 第二期）**：页面右侧的对话栏按进度提议下一步，用户点卡片上的「确认执行」才执行，执行的是页面原有按钮背后的同一段代码；每步做完给一段只报计数的总结，失败写出原因（审核拦截说明不会自动重试）。分两半：「能做哪几步、下一步、花多少」**只由** `public/director-agent-progress.js` 从页面状态算（固定规则）；`POST /api/director-agent/turn` 只把用户打的字对到这份清单里的一个编号（或 `none`）再写一句回复——只出建议，不签发、不建任务、不执行（`docs/GitHub-Benchmark-后续改造待办.md:283/:467` 排除了把对话当事实来源和让模型编排业务流程）。挑故事候选**只做成按钮**、不进模型能选的清单（:477 禁止默认选第一个候选），请求里出现即 400。卡片带 `guard`（Run、epoch、故事/分镜版本、卡片上显示的画幅/画风/配乐/模型），点之前对不上就作废；弹窗开着或有步骤在跑时不提任何可执行动作；「设为人物参考图」会作废已有镜头视频，所以角色参考图排在镜头视频之前。对话只在页面内存里，不进 Task Store、Artifact、localStorage 或 sessionStorage，刷新即清空。发给模型的进度说明只有状态、计数、固定标签和规则写出的补充说明，**不含**故事原文、候选标题、模型写的文字或供应商报错原文；请求不走 `api()`，免得对话用量混进正在进行的那一步。新阶段 `directorAgent`（可选、默认文本模型、上限 8192、每次关闭思考），最多 2 次调用、禁止第三次。花费：文本步骤写调用次数**下限**与本 Run 上次同类实际用量（¥ 只在单价已知时显示），出图/视频只报数量。模型回复的文字没有确定性兜底（待解决项第 21 条）。导入测试包（2026-10-10）：剧情包读回 Run 之前对话栏不观察，免得把半截状态报成「原文改过了」「刚拆好」；读回之后原来有 Run 说「已经换成新的 Run。」，原来没有 Run 而导入的 Run 已有结果说「已经打开新的 Run。」，都按新进度提议。详见 `docs/director-agent-chat-2026-10-09.md`。

**一句话修改（2026-10-11，导演 Agent 第三期）**：在导演助手里说一句话（「第 3 场改成雨停了」「A04 别让她回头」），对剧情、4.0 分镜或某一镜的视频提示词写局部修改。导演助手的模型只把这句话对到三个修改动作之一（`editStory` / `editStoryboard` / `editShotPrompt`：模型能选，但从不作为下一步、不做成按钮；至少一镜有视频之后，点名某一镜只改它的提示词，免得别的镜头视频作废），卡片带用户这一句原话。`POST /api/one-sentence-edit/draft` 另起一次调用按原话写修改稿，**只出修改稿、不签发**：被改的那一份与它的上游由服务端从 Run 读当前版本，请求里出现任何副本 400、基准版本变了 409、相关任务在跑 409；当前版本自己过不了签发校验就在调模型之前拒绝。模型只写「在某个字段里找到唯一一段原文 → 换成什么」（`{decision: edit|decline, patches(≤6), note}`），原文由服务端逐字替换：剧情复用「按问题修改」的执行器（可选参数放宽为还能改情绪节点、剧情功能与两份梗概，不传时行为逐字不变）并走 `validateFullStoryForSigning`；分镜复用 `applyEditorial` 的可改清单再去掉角色外观；提示词不许整段替换，改完必须仍逐字含这一镜的台词、出镜角色名、画风与无配乐收尾句，且不含素材编号（`shotVideoPromptViolations`，与写提示词共用一份判据；角色名与素材编号两条 2026-10-12 加入，旧规则写的提示词过不了时请先重新生成这一镜的提示词）。做不到的（加场、加人、改时长、新增台词、话没说清楚）写 decline。结构错或执行不了带诊断重试一次、禁止第三次，审核拦截不重试。采纳走 `POST /api/production/one-sentence-edit/adopt`：服务端拿当前版本重新应用同一组修改，结果摘要必须等于修改稿上的（否则 409），再以**与上一版完全相同的依赖**签发（分镜另签媒体命名空间），剧情 Run 因此仍能导出 3.1 包；原文永远不动。作废：改剧情→分镜及其下游；改分镜→单镜提示词、镜头视频与角色候选图（已设为人物参考图的图在分镜里，保留）；改提示词→什么都不作废。新阶段 `oneSentenceEdit`（可选、默认文本模型、上限 ≥32768、不改思考设置）。修改稿与原话只在页面内存里，不进 Task Store、Artifact 或浏览器存储。「粘贴完整故事」的 Run 也能改情节和台词，改过的台词会出现在台词核对的「在原文里找不到」里。改得对不对没有确定性兜底（待解决项第 22 条）。详见 `docs/one-sentence-edit-2026-10-11.md`。

**参考片仿写接进 AI 导演（2026-10-24）**：参考视频的 AI 导演从五步变成六步：第一步是本机的「去配乐与转写」，主题变体改由模型看片写 N 篇完整剧本，选中一篇后完整剧情按剧本拆场。用户先后否定了「独立按钮写四稿、选一稿填进粘贴完整故事」那一版（84c0c16），那条路已经删掉。
- **去配乐与转写**：子任务 `sourceTranscript`（不调模型）把页面工作区里的参考视频副本复制进 Run 的 `media-work/` 并核对 SHA-256（≤180 秒），Bandit v2 Multi 分对白/音乐/音效（`tools/reference-audio-stems.py`），再用用户外置盘上的 Mel-RoFormer（`SAM-Audio-Breath/retain_vocalizations.py`，只读调用、子进程只拿到 PATH/HOME 等几个环境变量并禁止联网）从「原声减对白」里把 Bandit 漏掉的叫声、笑声捞回来、与对白轨合成人声轨（2026-10-24 晚：Bandit 会把咕嘎这类尖细叫声分进音效或音乐轨，对白轨常常是空的），mlx-whisper（Apple GPU；默认 large-v3-turbo 的 MLX 版，模型目录 `<模型目录>/mlx-whisper-<模型名>` 要事先放好，子进程只拿到几个环境变量并禁止联网；10-24 晚从 CPU 版 small 换过来，有对白的片子明显更准、快 2–8 倍）转写原声/人声轨/原声减音乐三组并附有声区间（人声区间按捞回后的人声轨算，切坏的替换字符「�」去掉，连续重复 8 次以上的同一个字或短语压成一次加「（重复 N 次）」）；whisper 提示词不写角色名（实测会让有对白的片子整段塌成角色名），配乐里有人唱歌时歌词也会进人声轨，提交 Artifact `sourceTranscript`（`source_transcript/1.0`，只有文字与处理参数，无 Artifact 依赖，靠 `sourceVideoDigest` 绑定这支视频）。转写稿逐字作为 `sourceTranscriptText` 进分析与还原：两份提示词只在有转写时多一段「自动转写」，没有时逐字不变（golden 锁住）；它也进封印 `evidenceContextDigest`（只在有时加 `sourceTranscriptHash`，旧封印算出来不变），还原照旧核对分析的封印。页面「字幕 / 对白补充」照旧单列。分析依赖 `[sourceTranscript]`，还原依赖 `[referenceAnalysis, sourceTranscript]`，重做转写递归作废下游。本机工具由 `REFERENCE_REWRITE_BANDIT_DIR` / `REFERENCE_REWRITE_VOCAL_RECOVERY_DIR` / `REFERENCE_REWRITE_WHISPER_BIN`（及可选的 whisper 模型名与目录）配置，缺任何一样 `/api/health` 的 `sourceTranscript.reason` 逐项写明，建 AI 导演任务之前 409 `SOURCE_TRANSCRIPT_TOOLS_UNAVAILABLE`、不建任务；**不跳过这一步，不回退到不去配乐的转写，人声捞回失败不退回 Bandit 对白轨，不让 whisper 自己下载模型**；子进程都有超时与 SIGKILL，每步前复核页面工作区还活着。演示模式用占位转写。
- **复用规则**：流水线复用某一步的 current 产物时，要求它的依赖包含这一步现在的全部依赖（`pipelineArtifactReusable`，此前只看状态）。旧 Run 点「继续 AI 导演」会从转写开始重跑，不会拿没听过台词稿的旧分析接着用。
- **主题变体（剧本格式）**：模型阶段 `referenceRewrite`（页面叫「主题变体」），默认 **Claude Opus 5.5、effort xhigh，不跟随 `DEFAULT_LLM_PROVIDER`**，支持在模型设置中显式选用 Claude、MiMo 或 Gemini；建任务之前就查所选供应商可用（409 `SCRIPT_VARIANTS_STAGE_UNAVAILABLE`），不自动换家。输入是：这一步从服务端副本现切的接触表（每秒 2 帧、超过 120 秒 1 帧、6×4）、转写稿、已签发的角色事实（`fullStoryCharacterFacts`）、赛道与创作限制、候选数量、剧情时长目标（没给时与原片对齐）、视频文件名（作素材）；**不给 MiMo 写的分析、还原、简报正文**，它们只用来验角色边界的签名，所以仍是这一步的依赖。产出仍是 Artifact `themeVariants`，格式 `theme_variants_script/1.0`：`original`（原片拆解，只展示、不是事实来源）、`variants[{id, format:"script", title, direction, summary, script}]`、`materials`（帧数、帧率、张数）、`model`；id、format、schemaVersion 由服务端发。校验只查形状：恰好 N 篇、标题不重复、「标题＋剧本」≤5000 字、剧本里写出签发的角色名（`SCRIPT_VARIANT_PROTAGONIST_NAME_MISSING`），coordinator 最多 2 次调用、重试只发诊断。「换一批」走同一阶段。剧情入口「只给角色设定」的故事候选仍用 `variants` 阶段与原严格 Schema，一字不动（页面那一栏改叫「故事候选（从剧情开始）」）。写稿要求（2026-10-26）：第 4 条的「开场 3 秒内就带着声音和大动作出场」换成「每一声都要有由头」（应声、身上出事或看见什么时的反应、和伙伴一起玩；独自开心是轻哼，不为显得活泼一出场就大喊），加第 9 条写完自查（开头一两场立住等什么、担心什么；中段一层比一层难、每层靠主角自己的样子过去；结尾兑现后有回扣前面的落点；表情写认真带笑，不写眯眼、鼓腮、皱眉、抿紧嘴）。只写抽象判法、不举具体例子（免得被照抄），不加判据，出声有没有由头没有确定性兜底；回放见 `docs/reference-rewrite-2026-10-24.md` 第 13 节。
- **按剧本拆场**：`createFullStory` 见到 `variant.format === "script"` 时用 `variantScriptSceneScriptPrompt`——在 `storySceneScriptPrompt` 的输出上逐字锚点替换（系统消息、「用户故事原文」换成「剧本原文」、故事位 V1 换成这篇的编号），剧情入口那份逐字不动（golden 锁住）。台词逐字取自剧本；角色边界照旧按参考视频那一版验签；`selectedVariantId` 由服务端写成这篇的编号。展开前体检、候选评审、命题修订、剧情体检、按问题修改遇到剧本格式一律拒绝（`SCRIPT_VARIANT_NOT_SUPPORTED`，不调模型）；台词核对复用粘贴故事那份判据，原文换成这篇的「标题＋剧本」，只提示不拦截；4.0 分镜锁台词（与粘贴完整故事同一份提示词）。一句话修改不变。
- **旧 Run**：旧格式的故事候选照常可用（体检、评审、修订、按候选展开都按原样走），只是视频 Run 不再产出它。旧的视频写候选代码（`createVariants` 两次调用、来源基线、`/api/variants` 直调路由与 CLI `workflow.run`）没有删，留作单独决定。3.0 测试包不校验 themeVariants 内容，剧本格式照原样带走；包里不带 `sourceTranscript`。
- **页面**：步骤条六步；转写结果卡（转写稿默认折起）；剧本卡（原片拆解在上，「看剧本」展开，按钮「拆成完整剧情 →」，「下载剧本」由浏览器生成 Markdown）；时间轴采样仍最多显示 10 张，最后一张悬停显示「+N」（跑过主题变体后按实际切出的帧数，之前按时长估，判定在 `public/reference-rewrite.js`）；「AI 导演」在转写工具不齐时禁用并写明原因；导演助手的 AI 导演最少 5 次调用，选剧本变体写「拆成完整剧情」、不带体检。独立的「参考片仿写」按钮与剧情入口的四稿列表都去掉了。
- 这是**参考片生产流水线唯一让 Claude 收图的阶段**（见 §2.7 末尾那一段）。依据是 10-23 对照实验：同一份资料 Claude Opus 5.5 复现了 Claude Code 手写的四稿，MiMo v2.6 pro 读错情节、拿到拆解就换皮。写得好不好、原片读对没有都没有确定性兜底。详见 `docs/reference-rewrite-2026-10-24.md`。

<!-- 原 AGENTS.md 第 150–182 行 -->

## 当前主流程

当前运行流程：

去配乐与转写（2026-10-24，本机 Bandit + whisper，不调模型，Artifact sourceTranscript）
 ↓
Analyze
 ↓
Reconstruct
 ↓
Brief
 ↓
Visual Guardrails
 ↓
主题变体（`themeVariants` wire name；2026-10-24 起是模型看片写的 N 篇完整剧本，旧 Run 里的旧格式故事候选照常可用）
 ↓
Full Story（浏览器请求 full_story/1.2；剧本变体按剧本拆场；1.1 与无版本旧格式照常读取）
 ↓
Animation Plan 4.0 自主分镜
 ↓
角色参考图 → 单镜提示词 → Video Generation（全能参考）

「从剧情开始」的 Run（2026-10-09）走另一条前段，后段复用上面的 4.0 分镜、角色参考图、单镜提示词与视频生成：

storySource（用户原文或只有角色设定）
 ↓
Visual Guardrails（只看固定角色设定，sourceDigest 第 2 版）
 ↓
粘贴完整故事：按原文拆出可翻拍镜头 fullStory:V1（full_story/1.2，没有候选，V1 是故事位）
只给角色设定：单个故事候选（themeVariants，恰好一个，id = V1）→ 服务端签发 variant:V1 → Full Story full_story/1.2
 ↓
Animation Plan 4.0 → Video Generation
