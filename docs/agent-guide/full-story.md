# Full Story、剧情评审与有界纠错

2026-12-03 归档。原文中的「当前」指记录时的版本。现行专题文档见[索引](README.md)。

## 正文格式、对白来源与展开前体检

<!-- 原 AGENTS.md 第 72–119 行 -->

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

**体检面板只属于一个命题（2026-10-05 修复）**：此前切换命题时面板原样留着，修订返回时也不核对当前命题；在 V2 拿到修订稿后切到已有剧情的 V1，点「采纳修订并展开」会签发 V2 的修订、再为 V1 付费展开。现在面板渲染时记下所属命题，`renderStoryPage` 只在那个命题页上显示它（切走只隐藏、不丢状态，回来仍能看到已付费的修订稿）；三个按钮先核对面板归属（按面板而非体检状态判断——体检失败时状态已清空，失败面板上的「重试」「按原候选展开」仍只属于原命题），不符即作废、不签发也不展开；签发期间切走则修订照常生效、但不替用户展开另一个命题。导演助手读的体检状态（`fullStoryPrecheckState` / `fullStoryPrecheckFailure`）按命题 id 取，不受面板显隐影响。另：换工作区时 `clearVideoWorkspaceUi` 此前不复位 `storyPrecheckRunning`，而体检流程看到 epoch 已变会直接返回，「生成完整剧情」从此静默失效；现在一并复位并清掉旧面板。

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

## 剧情时间轴

<!-- 原 AGENTS.md 第 243–244 行 -->

**Full Story 时间轴检查**：镜头骨架只作为 Full Story 签发前的时间轴检查保留——`validateFullStoryForSigning` 对新版 Full Story（1.1/1.2）调用 `deriveDirectShotSkeleton()`（`src/direct-shot-timeline.js`），只检查、不生成镜头，结果也不进 4.0 分镜。全部明确失败、禁止退回默认值、猜测或钳制：`timeRange` 不可解析、跨度非正、起点早于上一场终点、单场跨度低于供应商 4 秒下限时抛 `OutputContractError`，诊断码分别是 `DIRECT_SHOT_SCENE_TIME_RANGE_INVALID`、`..._OUT_OF_ORDER`、`..._DURATION_BELOW_PROVIDER_MINIMUM`；场次之间允许留白，只禁重叠与回退。`parseSceneTimeRangeSeconds` 与 `parseSceneTimeRangeBounds` 共用唯一一份正则，秒位接受 `0–99`——`00:60` 在 mm:ss 下只可能是 60 秒，与 `01:00` 完全等价，按 `m*60+s` 折算是确定性算术而非推断。项目层面没有 4–6 秒限制；4–15 秒是 Seedance 2.0 与 MiniMax H3 的能力交集，已有值不合法必须拒绝，不能钳制、补长或缩短。单场动作塞得太满的问题见 `docs/待解决项.md` 第 1 条。

<!-- 原 AGENTS.md 第 770–814 行 -->

## 剧情体检 = FullStory 终审编辑（`story-quality-review/2.0`，2026-09-18）

Full Story 生成之后的**独立验收，只出报告**：不修改剧情、不签发 Artifact、不进 lineage、不参与派生、不 stale 任何东西、**不阻断后续 Animation Plan**。与 `boundaryWarning` 同规格，纯展示；刷新页面即失。手动触发，`POST /api/story-quality-review`。三层评审里它回答**「选中的故事有没有被展开坏」**——候选对照评审选哪个故事，4.0 自主分镜自带的审阅查镜头有没有实现坏。

**两次顺序调用，第一次看不到候选**：① 编辑诊断（只有 fullStory 与固定角色设定，输出十类 `issues`）；② 承诺核对（候选 + fullStory，只输出 `checks`）。依据是 2026-09-18 五轮离线 A/B（约 60 次真实调用）：两件事放进同一次调用时，被漏判的那句话每次都被同一次调用引用成「承诺已兑现」的证据；拆开后手段-目的冲突 1/2 → 2/2，`missing_reference_state` 0/36 → 2/2 且对已修好的版本 0/2。

**1.0 的两张覆盖表已删除**：`sceneFunctionChecks` 被实测为重言式（六场全判 depicted，同时漏掉四个真问题）；`retentionChecks` 的对象 `retentionPlan` 在 `full_story/1.1` 里已不存在。**代价：2.0 没有「模型逐场看过」这个确定性覆盖属性。**

**服务端派生、模型不写**：`promisePreservation.status` 由逐条 status 算出（任一 MISSING/CONTRADICTED → FAIL，任一 WEAKENED → WARN，否则 PASS）。**`checks[].source` 是枚举数组**（`PROMISE_SOURCE_FIELDS` 只有一份），只能指向候选字段或固定角色设定，剧情自己的 `characterBible` 结构上写不进来——实测模型写出过自证式来源。

**台词分三档**：措辞不是承诺；台词交代的**事实**是（对白、动作或画面成立都算）；**表演形式约定本身就是承诺**。依据是 `fullStoryPrompt` 自己写的「不能因少写台词丢失剧情前提」。**编辑诊断先分三档再报**：明确矛盾 / 信息不足 / 可选优化，只有第一档能判 MAJOR/BLOCKER。

**第十类 `dialogue_logic`（2026-09-18，数据见 `docs/story-review-dialogue-response-ab-2026-09-18.md`）**：逐句问台词回应的是观众刚看见的哪个动作、刚听见的哪句话，说话人凭什么知道话里的事；回应型台词（道谢、道歉、夸奖、答应）再问「**观众能不能不靠猜就说出他在谢什么**」——要猜就是接不上，没演出来的「隐性付出」「平时照顾」不能替它圆，**台词符合语言限制、或是角色表里登记的招牌动作，只说明能说、不说明该说**。它与 `fullStoryPrompt` 早就有的两问（「此刻为什么对这个对象说」「凭什么已经知道」）一一对应——此前生成侧有、评审侧没有。起因同候选评审 ⑩M：毛豆结尾那句「谢谢」，旧编辑诊断 0/1，第一版（只问方向）0/2——剧情自己的角色表把「双手捧脸颊表达感谢」登记成了招牌动作，评审读成「严格符合设定」。第二版毛豆 2/2（落地后开发服务器上再跑 1/1）、新正例 8/8（旧提示词 2/4 且都只判 MINOR），12 次反例里方向正确的道谢 0 次被报；另报出一条「画面是竹匾、台词说篮子」，确有其事但判成 MAJOR 偏重。**第二版比第一版严**：边界样本「递画谢刚当过模特的对方」也被判接不上。端到端：体检报出后交给「按问题修改」，它在喂完之后补半句「奶奶笑着也剥了一颗喂进小白子嘴里」再道谢，两条候选承诺都保住、签发校验通过。**判得对不对、判多重都没有确定性兜底**；5 份正例里毛豆是设计样本，过线只说明在这批样本上不再漏。

**允许第一次做错**：两次调用各 `maxProviderCalls: 2`、禁止第三次，`metadata.storyQualityReview` 如实上报调用次数与每次被拦的诊断。`evidenceInCandidate` 只展示、**绝不当闸门**（阈值已被实测证伪，且它分不开真假阳性）。

**已知缺口**：失去逐场覆盖保证；三档严重度、「事实有没有被别的方式承载」、`type` 归属都没有确定性兜底且会朝过严方向抖；`type` 归属不稳，**不得按它做统计或闸门**；五轮全部跑在同一批开发回归集上，**至今无任何全新盲样本**。

「有没有兑现」本身是语义判断，**没有确定性兜底**：校验只保证形状与引用真实，不保证它看得对。

**明确不做，三条都有实测依据**：①**不打总分、不设门槛**——实测 13 份的模型综合分挤在 7.8–8.3、中位 8.2，ChatGPT 给参考片也才 8.4，此刻画任何线都是拍脑袋；可比对的数字改由 `public/story-review-metrics.js` 从逐条判定里**数出来**（未兑现数、三档硬伤数），跨故事直接可比、不随措辞漂。②**不自动改剧情**——实测「评审→重写」单轮平均只涨 +0.17（6 组对照，落在评分者噪声 MAD 0.45 内），且 40% 撞契约硬失败。2026-09-18 起有用户逐条勾选、看过逐字对照才签发的「按问题修改」（见下一节），它是局部替换不是整篇重写，**服务端仍然不会自动写回**。③**不阻断生产**——现有闸门全是确定性的，模型意见当硬闸门是另一回事，「当前全局角色边界」一节明写「用户明确肯定/否定 > 已签发模型推断」。

**评审模型的已知偏差**：默认沿用剧情阶段的 provider，也就是写这份剧情的那个模型，自己批自己会偏松（实测同一份剧情自评「AI 可执行性 8.0 / 物理可信度 8.0」，外部模型给 6.8 / 6.8）。本来要默认换一家，但同一批 10 份实测下来现有备选都不胜任：`mimo-v2.5-pro` 7/10 成功且太松（2/62 处 vs 千问 13/91 处），`deepseek-v4-flash` 5/10、反复产不出严格 JSON，`deepseek-v4-pro` 连接中断。一个查不出问题的评审比偏松的评审更没用，稳定性也是硬要求。**先用能干活的那个并如实记下偏差，不靠静默降级掩盖**；它是纯文本阶段（不在 `requiresMediaModel` 里），可按阶段 override 换任意一家。

## 剧情按问题修改（`story-quality-repair/1.0`，2026-09-18）

剧情体检之后的**修订稿**：用户在体检报告里勾选要修的条目（编辑诊断与没守住的承诺；引用号 `I1…` / `P1…` 由 `storyQualityRepairableItems` 按位置编，浏览器勾选框与服务端选择校验共用一份），`POST /api/story-quality-repair` 另起**一次**调用写局部修改。**只出修订稿，不签发任何东西**——与命题定向修订同规格：用户看过逐字对照、点「采纳」时才由浏览器走既有 fullStory 签发（依赖清单与生成剧情共用 `fullStoryDependencyIds`），新版本递归 stale 该变体的镜头计划与媒体。只支持 `full_story/1.1`（旧格式还有 beatSheet 这第二份动作稿）。

**体检本身不动；修改另起一次调用，而且看得见候选——与编辑诊断刻意相反。** 依据是 2026-09-18 两轮真实测试（5 份样本 × 2，记录见 `docs/story-quality-repair-ab-2026-09-18.md`）：第六轮让编辑诊断顺手附带修改，逐字执行与签发校验 30/30 通过、复检修好率 81%，但**打上的 32 条里 4 条把候选承诺改弱或改坏**（「双手扶着」→「双手松开」判 CONTRADICTED 等），另 1 条删光路人少女的出场、她却还登记在 `characters` 里——根因是编辑诊断刻意看不到候选（那是它诊断准的原因）。第七轮用同一批问题改成独立调用，输入候选与「现在守住的承诺」清单：承诺退化 4 → 1，修好率 85%，执行与校验 26/26，19% 的条目模型选择不改。

**模型只写 `{sceneId, field, find, replace}`，原文由服务端逐字替换**（`applyStoryRepairPatches`，`src/story-quality-repair.js`），判定全是字符串比较、零语义：

- `field` 只能是 `visibleAction` / `shotAndSound` / `dialogue`（`STORY_REPAIR_PATCH_FIELDS` 一份）；一条问题最多 3 处，**原子执行**；
- `find` 必须在该场该字段**逐字出现恰好一次**，0 次或多次都拒、不猜；台词里「整句原文 + 空替换」= 删这一句，只删半句导致台词变空则拒；
- **不得让一个出镜角色从本场的动作和对白里消失**（`STORY_REPAIR_REMOVES_ON_SCREEN_CHARACTER`）：增删出镜角色要改 `characters`，不是文字替换能做的事；
- 逐条合并，**每一条采用前整份剧情重跑与 `createFullStory` 同一条签发校验链**（`validateFullStoryForSigning`，一份定义、两处调用）；过不了只拒这一条（`STORY_REPAIR_RESULT_INVALID`），原文已被前一条改掉的如实标 `STORY_REPAIR_CONFLICTS_WITH_EARLIER`；`assertOnlyStoryRepairFieldsChanged` 自证可写字段之外逐字节不变。

**出错分两种**：模型输出结构不对（条数、引用号顺序、字段类型、`note` 缺失）整份都用不上，带诊断重试一次、禁止第三次；单条执行不了只拒那一条，**不为它整份重做**——重做会让已经写对的那些条跟着抖。「不改」是合法出口，必须写 `note`。`metadata.storyQualityRepair` 如实上报调用次数与被拦诊断；它走 `modelCallCoordinator`，自己接 `attemptObserver` 写侧车 scope `storyQualityRepair`。

**没有确定性兜底、页面必须摆在采纳按钮前面的**：①删掉的是不是候选承诺过的细节——第七轮唯一那次退化是**明知故犯**（承诺就在清单里，为解决一条 MAJOR 的节奏问题删了「均匀」「石头」，`note` 如实写了删了什么）；②动作的执行者有没有被调换；③同一条问题两次决定会抖（同一处「完好的干花」一次拒改一次改）。按字面比对「删掉的字在不在候选原文里」会被常用词淹没，与已证伪的 `evidenceInCandidate` 阈值同类，**不做**。

**毛病出在候选本身时它会拒改**（候选高潮原文就是「戳破并卷起」），那类问题要回到候选层（展开前体检 / 命题定向修订）解决；本版**不提供**「接受偏离候选、强制改」的出口。样本只有 5 份（4 份开发回归集 + 1 份盲样本），全过也是偏乐观的上界。首次生产路径真实调用（《糖浆泡泡糖葫芦》，36 秒、3419 completion tokens）：5 条里 3 条因候选冲突拒改、1 条把本场没登记的「路人小孩」写进可见动作被签发校验拦下、1 条（「透明」承诺）改成并采纳签发为 `fullStory-V2-r2`。

---

<!-- 原 AGENTS.md 第 914–1016 行 -->

## 当前模型内容纠错边界

当前主流程中，任何已经解析为候选对象的模型内容错误都不得通过“把完整失败 Artifact 发回模型并要求整包重写”恢复。只有 validator 输出稳定 `code + RFC 6901 JSON Pointer + reason`，候选完整、目标已存在、事实来源唯一且对应 stage adapter 明确授权时，才允许签发一次有界局部纠错。没有可信 diagnostics、没有唯一权威、整个对象/数组项丢失、候选非对象或 adapter 不支持时必须 fail closed；不得解析人类错误消息猜 path，也不得自动扩大可写范围。

当前生产纠错只有一个 Full Story 专用协议：Legacy Full Story 仅支持由签发固定角色边界唯一恢复 protagonist `name` 的安全子集，使用 `full_story_partial_repair/1.0`（protagonist `name` 缺失/类型错误/空字符串且验签边界提供唯一姓名）。Animation Foundation 的 `artifact_partial_repair/1.0`、语义 Prompt 修复 `animation_video_prompt_semantic_repair/1.0` 与镜头台词补写 `animation_shot_dialogue_repair/1.0` 已随旧 3.0 分镜删除，不得重新引入；4.0 自主分镜不做局部纠错，只带诊断整体重做一次。服务端独占私有签发身份、`baseDigest`、authorityDigest、repairId、目标 path、mutablePointers 与 authority；模型取得的序列化计划不能作为可合并计划。第二次模型请求只发送目标 currentValue、diagnostics、修复说明和最小权威投影。模型只能返回等量、同序 `{repairId,replacement}`，不能返回 path、op、完整 Artifact 或额外字段。服务端必须在 clone 上原子合并，证明目标内未授权事实与全部目标外数据不变，重新投影并验证当前 authority，并从头执行该阶段完整 Schema、角色、剧情与跨字段校验。

Full Story 的未知正文错位、配角姓名或身份错误、`characters` 与 `visibleAction`/`dialogue` 的跨字段冲突，以及没有签发值来源的必填剧情字段必须 fail closed，不能让模型通过猜字段、改名、删对白、删动作或另编剧情消除校验错误。其他已解析内容错误当前直接失败，不能宣称已被自动纠正；唯一的再取证例外是 `referenceAnalysis` 原生视频候选仅因 `VIDEO_EVIDENCE_TIME_INVALID` 失败且已有关键帧时，系统丢弃该候选并用既有 frames 重取一次，不发送失败 Artifact，也不属于 repair。网络、鉴权、429、timeout、lineage stale、签名失效同样不是内容 repair。

### Legacy Full Story Beat–Scene 提交前复核

Legacy Full Story 另有一次与失败候选 repair 严格分离的 Beat–Scene 提交前复核。它只能在初轮候选（包括已经完成唯一允许的 retry 或 protagonist `name` 局部纠错）通过 exact Schema、Scene Contract、固定角色/Profile、Variant 与既有语义边界的完整校验后执行；失败候选不得借此补写正文。复核使用当前 Full Story 已明确选择的同一文本 provider/model，第二次请求的业务内容只能包含这份完整、已合法的 Full Story JSON 与专用复核提示，不得再次上传或展开 `creatorProfile`、Theme Variant、Creative Brief、Visual Guardrails、`referenceAnalysis`、Reconstruction 或其他边界/变体数据。

`beatSheet` 在该复核中是只读的叙事目标，模型只判断它与 `sceneScript` 是否存在会造成可拍叙事断裂的明显遗漏。若不存在明显遗漏，必须返回 unchanged；若存在，模型也不得自由创作 suffix。每条提议必须指向已有 scene 和唯一 `beatSheet[beatIndex]`，其 `addition` 必须是对应 `beatSheet[beatIndex].storyAction` 中一段连续、逐字相同的原文，并且必须包含该 review 逐字返回的 `beatEvidence`；全部证据只能使用该 `storyAction` 与目标/相关场次现有 `visibleAction` 的逐字 excerpt，不能引用其他 Story 字段或上游数据。无法把所需内容逐字投影为该连续原文时必须返回 `blocked`，不得概括、改写、拼接不连续片段或自行补写。

唯一可写范围仍是把受信 `addition` append 到已有 `sceneScript[i].visibleAction` 末尾，原值必须保持为逐字前缀。一次 postpass 最多补 3 个已有场次，每条 `addition` 最多 600 字，全部 additions 合计最多 1200 字；超限、`beatIndex`/证据错绑、addition 未包含 `beatEvidence` 或原文不连续均按协议错误 fail closed。场次数量与顺序、`sceneId`、`timeRange`、`location`、`characters`、对白、`shotAndSound`、`emotionNode`、`dramaticFunction`、`shootingNotes` 以及 `sceneScript` 外全部字段必须逐字冻结。明显遗漏仅指重要剧情节拍、可见结果、状态变化或因果过渡没有任何可拍证据；合法省略、蒙太奇概括、末项代表整组、或现有终态已经覆盖节拍时不得重复投影。

复核返回 `blocked`、协议错误、供应商错误、越界 diff、非追加式改写或最终完整复验失败时必须 fail closed：不得保存原候选作为 fallback，不得发起第二轮复核，也不得扩大到整包重写。正常路径为 Full Story 初轮生成加一次复核，共 2 次 provider call；初轮若消耗唯一允许的 retry 或局部纠错调用，成功后再复核时整个 operation 最多 3 次，禁止第四次调用。append 合并在 clone 上完成，并从头重新执行 Full Story 全部校验；只有最终 unchanged 或合法追加后的 Story 提交一次 Artifact。初轮候选、复核响应和合并中间态都不是 Artifact、revision、Checkpoint 或第二份 Story 事实源。该 postpass 不扩展上述 partial-repair adapter，也不是 Full Story v2、Canonical Story 或通用 Auditor。

每次服务端或 `run:video` 已成功签发 repair plan 后，必须在第二次 provider call 之前启动 `debug/partial-repairs/` 本地观测记录，并按触发、局部 Prompt、模型 replacement 投影、最终结果四阶段落盘。只允许写入命中 target 的 currentValue、结构化 diagnostics、最小 authority 与拒绝原因；禁止写入完整 Story/Animation Plan、原始 HTTP 响应、Header、密钥、Cookie、Data URL 或 Base64 媒体。没有签发 plan 时不得创建记录。Debug 写入必须 fail-open 并只输出脱敏告警，不得改变 repair 的成功/失败、增加模型调用或回退保存 raw；这些文件不是 Artifact、Production Lineage、业务事实来源、恢复数据或导出包内容。

Full Story 另有一条与 partial-repair Debug 严格隔离的、服务端环境显式开启的全量模型输出日志。只有 `FULL_STORY_MODEL_OUTPUT_LOG_DIR` 为非空私有路径时，才允许把每次实时 Full Story primary、retry/repair 与 Beat–Scene postpass completion 的完整 `content` 按阶段原样落盘，并在日志 metadata 中保存明确的 `stage`；不得把请求 Prompt、HTTP 请求/响应包、Header、API Key、Cookie、Data URL 或 Base64 媒体一并保存。浏览器 Production token 只能通过旁路 Header 传递，服务端必须核对 current running stage 后分别记录 `productionRequestId` 与 `providerRequestId`，不得把 trace context 混入 Workflow input、Prompt、Full Story、Artifact 或导出包。目录位于 `public/` 时必须禁用。日志不截断模型 content，文件权限必须私有并原子写入；写入失败 fail-open，不得改变校验、repair、postpass、重试预算、lineage 或业务错误。为避开 Windows 长路径，目录可以使用 project/run、production request 与 operation 的稳定短摘要，但 `metadata.json` 必须保留完整标识；摘要不构成 lineage。该日志只是本机敏感观测 sidecar，不是第二份 Story、Production Lineage、恢复数据或事实来源。attempt 目录不得用 `fs.mkdtemp` 创建，必须用 `createUniqueDirectory`（`src/unique-directory.js`，2026-10-05）：在没开长路径支持的 Windows 上，实测 `mkdir`/写文件/`rename`/`chmod`/`realpath`/删除在 300+ 字符路径上全部正常，唯独 `mkdtemp` 在结果路径到 ~248 字符时报 `ENAMETOOLONG`、再长报 `ENOENT`；浏览器 Run 内 unbound 日志的 op 目录本身就有 252 字符，每次都是上层目录建好、attempt 目录建不出来、按 fail-open 静默放弃（10-05 一次 742 秒分析的原文因此没留下）。替代函数语义与 `mkdtemp` 一致：随机 6 位后缀 + 非递归 `mkdir`（父目录不存在报 `ENOENT`、绝不重建已清理的 Run 祖先），`EEXIST` 换后缀重试；目录布局与 `metadata.json` 逐字不变。Run 内镜头视频的 `media-work/shot-video-*` 同样改用它；`os.tmpdir()` 下的短路径未改。

Animation Plan 原始 completion 使用独立的 `ANIMATION_PLAN_MODEL_OUTPUT_LOG_DIR` 与固定 `scope=animationPlan`。服务端必须在真实 `/chat/completions` 响应交给 JSON parser 前，从克隆响应中只提取 `choices[0].message.content`、finish reason、usage 数值和 provider requestId；不得保存或传递原始 HTTP envelope、请求 Prompt、Header、密钥或媒体。它由 prompt capture 抓取分镜路由与单镜提示词路由里的每次调用（4.0 分镜各步与单镜提示词），按调用顺序记录；未发生的调用不得伪造记录。Production Header 只可在服务端核对 `animationPlan:<variantId>` current running stage、requestId 与 expected revision 后标记 verified；不匹配只能记为 unbound，不能搜索 Run 猜归属或阻断业务。输出观测失败必须 fail-open，不能改变 Response、provider 调用次数、validator、repair、Plan commit 或错误文字；日志仍不是 Artifact、事实源或恢复数据。观测器读响应副本时的失败分类与 `classifyAttemptError` 同口径：复读叫停（`SseStreamDegenerateError`）记为 `MODEL_OUTPUT_DEGENERATE / degeneration`（2026-10-05 之前被记成 `MODEL_STREAM_ABORTED / transport`，跨包统计时复读与断网分不开），其余分支不变。

工作流各阶段由第四套 sidecar `STAGE_MODEL_OUTPUT_LOG_DIR` 覆盖，按 stage 分 scope，成功与失败都记；完整清单是 `server.js` 的 `STAGE_MODEL_OUTPUT_LOG_SCOPES`（参考视频链路各阶段、候选对照评审与命题修订、剧情体检与按问题修改、承诺核对、4.0 自主分镜六步 `storyboardCharacterFacts` / `storyboardDesign` / `storyboardReview` / `storyboardRevision` / `storyboardReviewFinal` / `shotVideoPrompt`、导演助手、一句话修改、主题变体（剧本格式，scope `referenceRewrite`））。走 `generateValidatedJson` 的阶段在那里注册即生效；走 `modelCallCoordinator` 的阶段由调用方自己接 `attemptObserver`（自主分镜由 `storyboard-workflow.js` 的共用 `call()` 接，剧情按问题修改由 `createStoryQualityRepair` 接，导演助手由 `createDirectorAgentTurn` 接，一句话修改由 `createOneSentenceEdit` 接，主题变体（剧本格式）由 `createScriptVariants` 接），每次 provider 调用各留一条记录。**scope 取值必须逐字等于 stage 名**：writer map 按 scope 建、按 stage 查，对不上就静默不写；2026-09-07 之前曾有阶段没注册，失败时模型原文永久丢失，只能靠反推根因。原始 completion 由三个 client 的`requestJson` 通过可选 `onCompletion` 回调交出——回调只观测，抛错或 reject 一律吞掉，不得改变模型调用的成败；阶段判定复用已导出的 `classifyAttemptError`，错误 category/code 只保留一份来源，禁止另建映射。一次调用内 client 内部的 JSON 重试或视频退回逐帧各留一条记录，只有最后一条带本次阶段判定，更早的标记 `superseded`。这些阶段在该层没有 lineage 上下文，记录一律落在 unbound 路径；`logContext` 的 verified 判定不得为此改动。其余约束（不写 Prompt/Header/密钥/媒体、私有权限、原子写、fail-open、不是 Artifact 或恢复数据）与前三套逐字一致。

---

# 2. Full Story 架构说明

## 当前存在

当前项目使用：

Legacy Full Story

负责：

- 生成完整剧情
- 输出 sceneScript
- 提供 Animation Plan 输入

## Legacy Full Story 有界子树纠错

Legacy Full Story 的唯一一次模型纠错只在首次 completion 已解析为完整 JSON 对象、全部结构化 diagnostics 都精确指向 `/characterBible/protagonist/name` 的 required/type/empty-string 错误，并且当前验签 `fixedCharacterBoundary.characterName` 提供唯一正确值时启用。服务端以当前进程内私有签发身份独占 path、repairId、mutableFields、expectedFields、原候选 baseDigest 与 authorityDigest；模型只看 protagonist 当前子树、诊断、签发姓名和最小权威上下文，只返回 replacement，不得自报 path、JSON Patch 或重写整份 Story。

replacement 只能把 protagonist `name` 设为 expectedFields 中逐字签发的固定角色姓名；identity、traits、speechRules、signatureBehaviors 与所有目标外数据必须保持不变。未知正文、配角姓名/身份错误、`characters` 与 `visibleAction`/`dialogue` 冲突、没有签发值来源的必填剧情字段都不得进入计划。服务端合并前必须确认收到的是原始私有签发计划并重新核验当前 authority；在 clone 上原子合并后，必须从头重新执行 exact schema、Scene Contract 和 `ensureFullStoryMatchesProfile`。任何协议、签发、权威、合并或完整复验失败都不得提交 Artifact，也不得产生第三次 provider call。

无法安全局部化的已解析候选必须明确失败，不能静默回退为“把完整失败 Story 发给模型重写”；无完整候选的截断/JSON 语法或供应商协议错误仍可使用既有 completion retry。内部 `full_story_partial_repair/1.0` 只是同一次 Legacy operation 的临时响应协议，不是 Full Story v2、Canonical Story、新事实源或 Production Lineage revision。合法反例：少于 6 个节拍、整个场次丢失、配角角色名缺失、没有验签边界的 protagonist 姓名错误、场次人物名单与动作/对白冲突、独立缺少 `storyAction`、无结构化路径的 Profile 错误，都不能伪造成局部修复。

## Legacy Full Story Beat–Scene 提交前复核

完整合法的初轮 Full Story 在 Artifact 提交前还必须独立调用一次 AI，对照其只读 `beatSheet` 与可拍 `sceneScript`。该调用只接收完整 Full Story JSON 和专用提示；它没有边界、变体或其他上游上下文的独立输入，也无权改写剧情或自由生成 suffix。唯一合法变化，是把对应 `beatSheet[beatIndex].storyAction` 中连续、逐字相同的 `addition` 投影到已有场次的 `visibleAction` 末尾；`addition` 必须包含该 review 的 `beatEvidence`，且全部证据只可引用该 `storyAction` 和相关 `visibleAction`。一次最多 3 个场次、每条 addition 最多 600 字、合计最多 1200 字；无法逐字投影必须返回 `blocked`。其他字段全部冻结。unchanged 可直接进入最终复验；`blocked`、协议/供应商错误、证据错绑、越界或非追加变化、最终复验失败均终止，不得 fallback 或重试 postpass。正常 operation 共 2 次 provider call，初轮消耗一次允许的 retry/repair 时最多 3 次；最终仍只提交一次 Full Story Artifact。


## 当前不存在

禁止认为以下功能已经存在：

Full Story v2
Canonical Story
Canonical Pipeline
完整批量 Production Package / production workspace
Receipt
Canonical Provenance

当前 HEAD 已包含独立的 Production Lineage v1、本地 Run/Stage/Artifact/Checkpoint 状态库和签名的 v3 测试/规划包；它们不是 Canonical Story、完整批量 Production Package、供应商 Receipt 或 Canonical Provenance。


---

# 3. fullStoryV2 命名说明

代码中可能存在：

fullStoryV2
cast
registry
confirmation

这些属于：

Phase 2 Cast / Character Governance

或者未来规划。

不能解释为：

Full Story v2 已实现

修改代码时必须区分：

正确：

Character Registry
Cast Proposal

错误：

Canonical Story 已接入

---

<!-- 原 AGENTS.md 第 1117–1171 行 -->

## 保持职责隔离

必须保持：

## Full Story

负责：

叙事结构
角色
场景
对白
剧情逻辑

不负责：

镜头动画实现
动作生成
视频生成

### 承接范围与可选构件（2026-08-28）

承接范围只有一个来源：**当前选中 Variant 实际写出的内容**。此前该阶段把七项 taxonomy（送达任务、旅途结构、情感媒介、获得帮助、被关爱对象、天气或空间推动情绪、生活化或仪式化结尾）与 Variant 内容并列写成「都必须忠实承接」，与 Creative Brief 阶段「`allowedNarrativeComponents` 只记录原片是否存在某类构件，不会把该构件变成每个新方案的必选项」直接冲突——效果是候选阶段省略掉的构件会在下一阶段被原样补回来，模板只是推迟一个阶段重新长出。

现在明确：七项 taxonomy 是 Creative Brief 记录「原片有没有某类通用构件」的分类，**不是本片必备构件，也不是承接清单**。Variant 没写 `careRecipient` 就不得新增被照料对象，没写 `helper` 就不得新增提供帮助的外部角色，没写 `emotionalMedium` 就不得发明信物，没写 `endingRitual` 就不得加仪式化收尾。

对应地 `characterBible.careRecipient` 是**可选键**：不存在时整个省略，不输出空对象或占位文本；输出时 `nameOrLabel`/`identity`/`explicitNeed`/`implicitNeed`/`relationshipToProtagonist` 五个子字段必须齐全。`characterBible.protagonist` 与 `characterBible.helpers` 仍必填，`helpers` 无帮助者时输出 `[]`。旧 Story 带着 `careRecipient` 仍然合法，本次不重新签发任何已落盘 Artifact。

### 对白质量（2026-08-28）

Prompt 级硬约束，**没有确定性校验兜底**——判断一句台词是否在复述画面需要语义判断，写死词表会误伤合法的反应性台词，而 Full Story 失败代价很高：

- 对白不得复述同场 `visibleAction` 里观众已经能直接看见的信息。
- 不得用旁白式台词直接播报人物内心。
- 能靠表情、动作、停顿、眼神和道具互动表达的内容优先写进 `visibleAction` 或 `shotAndSound`，不写成台词；宁可一场戏没有对白，也不要用台词解说画面。
- `dialogueStyleGuide.forbiddenDialoguePatterns` 必须至少列出「复述画面已有信息」和「台词直接播报内心」两条。

### JSON 引号契约

`JSON_ONLY`（`src/prompts.js`）是 **10 个阶段提示词共用**的输出格式契约，其中一条规定：

- 字符串值内部不得出现半角双引号 `"`。
- 需要引用词句时用 `「」` 或单引号 `'…'`。
- 上游文本里的全角引号 `“”` 必须原样保留，不得改写成半角双引号。

这条规则讲的是 JSON 序列化本身，**不是 Full Story 的局部补丁**——Analyze 与 Reconstruct 同样要把带引号的原片字幕转抄进字符串值。禁止把它挪进任何单个阶段的正文。**不要求模型写 `\"` 转义**：转义正是它失败的那个动作，换一个没有 ASCII 同形字的字形才能从源头消除危险。

依据（2026-08-30 字节级取证）：当天 20 次 Full Story 调用只有 8 次产出可解析 JSON，12 次以 `finish=length` 截断，每次烧满 16384 输出 token、耗时 214–284 秒。12 次退化段的起点全部落在同一字段同一偏移（约 490）——模型把 `creatorProfile.constraints` 里的全角 `“谢谢、再见”` 抄进 `characterBible.protagonist.speechRules` 时吐成未转义的半角 `"`，当场闭合字符串，随后在 `:"",  ":"` 上重复到上限。对照 08-14→08-29 留存的 99 份输出：全部可解析，41 份自发用单引号、2 份用全角引号、**0 份用裸半角**。该规则只是把已被验证有效的写法显式化。

**「为什么偏偏是当天」没有查出来。** 危险字符（`constraints` 开头一个孤立半角 `"`、两对全角 `“”`）自 08-25 起逐字不变，而此后 99/99 成功；当天唯一的 `constraints` 改动与断裂点无关。最可能是上游模型服务行为漂移，本地不可控，因此修复针对机制而非触发源。

**没有确定性校验兜底**：无法在生成前预判模型会吐哪种引号。断裂的输出本来就解析失败、fail closed，没有错误数据能流到下游，代价只是时间与 token。

---
