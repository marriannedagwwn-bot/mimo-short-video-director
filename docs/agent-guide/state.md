# Run、任务、媒体隔离与导入导出

2026-12-03 归档。原文中的「当前」指记录时的版本。现行专题文档见[索引](README.md)。

## 任务进度与浏览器工作区

<!-- 原 AGENTS.md 第 68–71 行 -->

**任务进度与失败原因（2026-09-25）**：4.0 自主分镜每个阶段开始前把 `step`/`stepIndex`/`stepMax` 写进 Durable Task progress（经既有心跳在 Run 锁内合并），MiMo/Qwen 心跳另报 `reasoningChars`（只存推理字数、不存推理文字），页面显示「第 n/m 步 阶段名 · 推理中（已推理 N 字）| 已接收 N 字」；无 step 的任务文案不变。任务错误新增可选 `providerError`，由 HTTP 出口与 Task Store 共用的 `describeServerProviderError()` 识别（同一份码表），经既有脱敏限长落盘、识别不出就省略，`code/category/message/retryable` 不变；浏览器各任务失败文字用 `taskErrorMessage()` 拼上 `providerErrorText()`。欠费千问真实请求核对为「阿里云账户欠费」并带原文。人物参考精修与镜头视频弹窗不再写死供应商名，精修按 `characterReference` 阶段实际设置显示。

**浏览器工作区生命周期（2026-09-09）**：新的浏览器 Run 必须绑定服务端 `metadata.browserWorkspaceId`。原视频副本在私有 BrowserWorkspaceStore 持久化，Run metadata 记录其 URL 和 SHA-256；Task Store 仍不保存视频、Prompt 或完整请求体。同一标签页刷新/服务重启恢复副本并重新抽帧，不自动重调 provider；更换视频必须先清旧 Run/媒体/应用源副本。pagehide 或页面生命周期连接断开有 60 秒刷新宽限期，5 秒 sweep 清理；后台页连接仍在时不因心跳节流过期，无连接也无关闭通知时最后心跳起 2 分钟兜底，停服期间下次启动补清。sessionStorage 保存 workspace ID，每文档 pageId 与 source generation 分别阻止旧关闭通知和旧输入回写；不再恢复旧 localStorage Run 指针。长期保存仅创作宇宙七项设置（角色、赛道、限制、画风、候选数量、画幅、时长；2026-10-09 起画风接替原来的表情规则），模型覆盖只存 sessionStorage。画风和三个生成偏好不得并入 creatorProfile。清理须核对页面归属，scheduler → Run 锁撤销任务后删源副本、Run、其命名空间媒体及 Run 内 Debug；迟到 Runner/worker 不得重建已清数据。已有无页面归属历史 Run、用户原文件、主动导出文件、签名密钥不能由此清理。详见 `docs/production-lineage-state.md` 的浏览器工作区生命周期。

## 生产状态、任务执行与中断恢复

<!-- 原 AGENTS.md 第 183–202 行 -->

上述业务 JSON 之外，Production Lineage v1 作为服务端 sidecar 运行：每次浏览器主流程创建独立 project/run；各成功阶段提交 Artifact revision、content digest、实际上游 dependencies、Stage 状态与 Checkpoint。它不改变模型字段含义，也不是第二份角色或剧情事实来源。

**Durable Task v1（2026-09-01）**：浏览器主流程不再持有长 provider workflow 或提交模型 Artifact。服务端把 AI 导演表示为一个 `directorPipeline` 父任务和去配乐与转写、Analyze、Reconstruct、Brief、Visual Guardrails、Variants 六个顺序子任务（第一步 2026-10-24 加入，不调模型）；Full Story、Animation Plan、人物精修、角色图片、单镜提示词 shotVideoPrompt 和 shotVideo 也由同一 Task Manager 执行、校验并 commit。Task Store 位于每个 Run 的私有 `tasks/index.json`，只保存执行状态、冻结 lineage refs、创建时的 provider/model（镜头视频另记这次用的分辨率，2026-10-10）、progress、usage、结果 Artifact refs 和脱敏错误；禁止保存 Prompt、Data URL、Base64、完整请求体或第二份业务内容。ProductionStateStore 的 current Artifact 仍是唯一业务权威。

Task 状态只有 `queued | running | completed | failed | conflicted | interrupted | abandoned | cancelled`。`conflicted` 只由 provider 前/后或 commit 前冻结 revision/digest 变化以及 `ARTIFACT_REVISION_CONFLICT` / `ARTIFACT_DEPENDENCY_STALE` 产生；冻结后绝不自动刷新成新 current 内容。**目标的期望版本是 `latest` 指向的那一版、不论是否已 stale**——与状态库提交门 `commitArtifactUnlocked`、完整剧情展开前复核和浏览器同一口径，Task Manager 的创建冻结、调用前复检与锁内提交前复检三处共用 `targetLatestRevision()`；运行中目标被上游弄 stale 由冻结依赖复检拦截。2026-09-18 之前 stale 目标被冻结成 `null`，任何已失效目标经 Durable Task 重新生成都必然冲突（完整剧情在调模型前被拒，其余阶段在调用做完、提交时被拒），实际路径是采纳展开前体检的候选修订后再展开，详见 `docs/production-lineage-state.md` §4。所有写目标在创建时原子 claim，`directorPipeline` 一次 claim 六个目标；未 claim 的既有浏览器快速提交和 import 保持可用，有 claim 时只允许 active owner/child commit。相同 operation 复用 taskId，同目标不同 operation 返回 `TASK_TARGET_BUSY`；release/watchdog/restart 后迟到 Runner 不能回写。`abandoned` 和 `cancelled` 都不是远端取消，远端调用仍可能计费。

Durable Task 没有总墙钟 deadline。provider 调用的无进展 watchdog 使用该 provider 自身 request/poll timeout + 120 秒（流式的 Qwen/MiMo 没有总时长，这里的 timeout 是空闲超时，默认 120 秒），本地校验/合并/commit 使用 300 秒，并在 provider 返回、图片流事件、候选和阶段进展时续期。workflow/text 池为 2 running / 8 queued，media 池为 4 running / 8 queued，全局 queued 请求体预算默认 140MB；超过容量返回 `TASK_CAPACITY_EXCEEDED`，不伪造失败 Task。

**状态文件原子写入在 Windows 上要重试（2026-10-05）**：`tasks/index.json` 与 `manifest.json` 都是写临时文件再 `rename` 覆盖。Windows 上覆盖一个正被并发读取（不加锁的 Task GET、lineage 读取）或被杀毒扫描的文件会偶发 `EPERM`，此前直接失败且留下孤儿 `.tmp`。现在两处都走 `src/atomic-file.js` 的 `replaceFile`：只在 win32 对 `EPERM/EACCES/EBUSY` 退避重试（合计约 2.3 秒），最终仍失败时删掉临时文件、原样抛出原错误——仍是 fail closed。证据：当时那台 Windows 机器的 runtime 下 8 个孤儿 `.tmp`（09-05～09-06），其中 2 次是「强制释放」的 manifest 写入，释放没生效、任务照跑照计费。浏览器工作区 `session.json` 是同一写法，但目录随清理删除、无从取证，未改。

**AI 导演 Run 控制（2026-09-10）**：`directorPipeline` 根任务支持既有 `/api/tasks/:id/control` 的 `pause | resume | terminate`。暂停先写 `progress.controlState=pausing` 阻止新调用与提交，再在 Run 锁外 abort 当前 Qwen/MiMo/DeepSeek HTTP/SSE 连接；当前子任务以 `interrupted/DIRECTOR_STAGE_PAUSED` 收尾后父任务进入 `paused`，不释放五个 claims、不自动重调、不新增 Task status。未派发的 queued 父任务可直接 paused；已运行的暂停父任务保留当前进程输入和 workflow 槽位，暂停期间不计 watchdog。继续复用父 taskId 与创建时输入/模型，新子 taskId/requestId 重新执行首个未完成阶段，已签发 current 阶段保持 revision/digest。中断前那次请求可能已经计费，继续可能再次计费，禁止称为供应商原请求续传。终止写 `terminating`、断开当前连接，父子 active 任务最终 `cancelled` 并释放 claims，保留 Run 和已完成 Artifact；不得宣称远端计算或计费已确认停止。control 的 controller/gate 必须在锁内捕获后锁外操作，防止连续 pause/resume 误伤新请求或遗失唤醒。页面清理撤销任务后也须在锁外唤醒暂停 Runner，不能遗留池槽位。刷新恢复 paused；Node 重启仍按 v1 变 interrupted，不自动调模型。用量只计供应商实际返回的结构化 usage，`calls` 在 fetch 派发点计数，`reportedCalls/unreportedCalls/usageComplete` 明确标识未知；父任务按所有子尝试汇总，不能覆盖成最后一次继续的用量或重复累加。

**完整剧情任务控制（2026-09-10）**：`fullStory` 根任务通过同一 control 接口支持暂停、继续和终止，页面沿用 AI 导演的左终止、右暂停/继续按钮与 44px 点击区、32px 悬停背景。暂停中断当前 HTTP/SSE，保留创建时输入、模型、全部冻结依赖、目标 expected revision 和 claim；继续保持同一 taskId，以新的 requestId 重新执行整个 Full Story operation（新版包含初轮与实际必要的有界修复；旧格式还包含 Beat–Scene postpass），不是续传或只重做 postpass。各次尝试的已知 usage 和未返回用量的实际调用累计保留；旧尝试的迟到回调不得写入新尝试。终止保留此前已签发 Story、Plan、媒体和 Run。commit 与 control 由同一 Run 锁裁决：本次 request 已提交成功时，控制不再改变执行状态，也不重调模型。刷新重新 attach paused，不自动继续；Node 重启仍按 v1 interrupted/reconciliation 规则。页面控制必须绑定当前候选的 root Full Story task，切换候选不能控制另一个候选或被其迟到响应切回。

per-Run Coordinator 是显式不可重入 FIFO 锁。持锁代码只能调用 `commitArtifactUnlocked`、`recordStageUnlocked`、`loadRunUnlocked` 和 Task Store unlocked 方法，禁止从锁内调用公开的 `commitArtifact()` / `recordStage()` / `loadRun()`；临界区内禁止 provider、网络、FFmpeg 或模型校验。`readCurrentLineageSnapshot`、Task GET 和 atomic manifest snapshot 的 `loadRun` 必须锁外读取；provider 返回后仍保留复检与锁内 commit guard。

刷新/HTTP 断线只移除等待者，Runner 在同一 Node 进程继续。Node 重启时，大型请求体和 provider 执行上下文没有持久化：已由同 requestId 成功提交的任务可 reconciliation 为 completed，其余 queued/running 必须标 `interrupted` 并释放 claim，绝不自动重调 provider。继续 Analyze/Reconstruct/Visual Guardrails 时必须重新上传 SHA-256 与 Run metadata 中 `sourceVideoDigest` 相同的原文件；Brief/Variants 可直接复用 current 上游。T04 quarantine、T05 provider task-id 接管/重启恢复、lease 和正式跨进程 batch queue 仍未实现，禁止把 Durable Task v1 描述成完成了它们。

Variant 内容变化必须递归使旧 Full Story、Animation Plan 和媒体 Artifact stale。模型请求开始时冻结依赖 revision，返回时同时经过浏览器 request token 与服务端 `expectedCurrentRevision`/dependency 校验。Animation Plan 每个 revision 签发独立 media namespace。

## 选中候选与恢复

<!-- 原 AGENTS.md 第 235–238 行 -->

用户明确选择后，完整 Candidate 作为 `variant:<id>` Artifact 签发。`POST /api/full-story` 必须同时绑定该 Artifact 的精确 `artifactId/revision/contentDigest`；服务端在调用 Full Story 模型前后都必须复验 current Candidate、请求副本 digest、running target/request 和 target revision，并用落盘 Candidate 替换客户端副本。`candidateBinding` 只是请求 sidecar，不进入 Prompt、Legacy Full Story wire shape 或 Artifact。同 id 任意内容变化都必须换 digest/revision 并使旧下游 stale。

状态恢复时，current Full Story 或 Animation Plan 可恢复其 `selectedVariantId`；没有下游时，只有 current `variant:<id>` 明确选择记录才能恢复。仅有 `themeVariants` 时 `selectedVariantId` 必须保持 `null`，禁止默认回退到 V1。离线质量基线只记录固定 fixture、九项人工评测维度、真实 token usage 和确定性 validation failure；不调用外部模型，不伪造主观分数。当前没有 Story Selection/Blueprint/Script Doctor/Production Package 4.0，也没有自动的 Targeted Rewrite——一句话修改（2026-10-11）是用户在导演助手里提出、看过修改稿点「采纳」才签发的局部修改，不是自动改写；Phase 2 只预留「已签发 Candidate 内容 + 精确 lineage reference」输入接缝。

<!-- 原 AGENTS.md 第 1307–1362 行 -->

# 8. 状态隔离要求

当前 Production Lineage v1 已实现并要求所有新功能继续考虑：

variant
story revision
plan revision
request id
media namespace
digest

禁止：

只依赖：

variant.id
shotId
timestamp

作为唯一身份。


原因：

避免：

- 旧 Story 污染新 Story
- 旧视频覆盖新视频
- 异步请求回写错误版本


---

# 9. 导入导出规则

当前浏览器可导出的 JSON 分为普通创意 JSON，以及服务端签发的 v3 测试/规划包。后者必须包含：

- schema version
- digest
- signature
- production lineage
- validation

v3 包导入时必须验证上述字段和 parent lineage，并建立隔离的新 Run；禁止与现态静默混合。包内旧媒体结果不得直接恢复。包里的 `animationPlan` 必须是 4.0：封装与导入都拒绝旧分镜（参考视频的 3.0 包 `ANIMATION_PLAN_VERSION_UNSUPPORTED`，剧情的 3.1 包 `PRODUCTION_PACKAGE_PLAN_VARIANT_MISMATCH`，见「已删除的功能（2026-10-11）」）。它仍不是包含批量执行、供应商状态和完整 canonical provenance 的 Production Package。

「从剧情开始」的 Run 签 `3.1` 包（2026-10-10；第一期曾明确返回 `PRODUCTION_PACKAGE_ENTRY_MODE_UNSUPPORTED`）：同一个包类型，必带 `entryMode: "story"` 与 `storyMode`；参考视频的包仍是 `3.0`，签名字节不变（golden 测试锁定）。版本号不能省——沿用 3.0 时旧程序会把「只给角色设定」的包当成参考视频的包导入、得到坏掉的 Run 且不报错。包里的原文、角色边界、候选、选中记录与固定角色设定一律由服务端从 Run 读出，页面只发 `exportedAt` / `mode` / `modelInfo` 与剧情、分镜两份副本（副本只用来核对是当前版本），多发任何字段 400 `PRODUCTION_PACKAGE_STORY_INPUT_INVALID`。每份产物的上游必须与唯一一份依赖图 `STORY_PACKAGE_GRAPH` 逐项完全相等，第一期第一版的「粘贴完整故事」Run（带候选）导出时 409 `PRODUCTION_PACKAGE_LINEAGE_UNSUPPORTED`；签名前与导入时共用 `validateStoryPackageBody`，「只给角色设定」必须恰好一个候选 V1 且与选中记录相同。导入先写 Run 元数据（入口、剧情模式、原文摘要、规整后的 `creatorProfile`、来源包摘要、`startedBy: "package-import"`），再由服务端按依赖图顺序提交原文与各份产物，分镜签发新的媒体命名空间，角色边界不重签；**这是除开 Run 以外唯一写 `storySource` 的地方**。页面导入剧情包后从服务端读回 Run（同刷新恢复），不从包内容拼状态。导出的文件里有故事原文。详见 `docs/production-lineage-state.md` §7。「导出完整 JSON」仍是普通创意 JSON。


禁止：

将普通 JSON 描述为：

可信生产包

---
