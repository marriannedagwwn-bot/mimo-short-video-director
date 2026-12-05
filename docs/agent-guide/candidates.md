# 候选生成、对照评审与修订

2026-12-03 归档。原文中的「当前」指记录时的版本。现行专题文档见[索引](README.md)。

## 候选结构、叙事路径与时长

<!-- 原 AGENTS.md 第 203–234 行 -->

（2026-10-24 起参考视频 Run 的主题变体是剧本格式 `theme_variants_script/1.0`，见上文「参考片仿写接进 AI 导演」；本段讲的是旧格式故事候选——旧 Run 里已有的、以及剧情入口「只给角色设定」的那一个。）`themeVariants` 保留原 wire shape 和 Artifact 名称，但 `variants[]` 已升级为递归 `additionalProperties:false` 的严格 Story Candidates。原有字段保留，只新增五个必填非空候选级字段：`keyChoice`、`climax`、`emotionalPayoff`、`novelty`、`visualPotential`；禁止在此阶段增加 Full Story、`characterBible`、`sceneScript`、`shotPlan` 或镜头级数据。确定性校验只负责严格字段、非空数组、唯一 id、Beat 连续编号与必填内容、固定主角，以及**任意两个**候选的 `dramaticFunction` 序列 + `keyChoice` + `climax` + `emotionalPayoff` 签名都不同。禁止用老人、下雨、礼物等题材关键词判断分化，禁止本地代码裁决选择是否有意义或情绪是否成立。

**可选叙事构件（2026-08-28）**：`characterSetup.careRecipient`、`characterSetup.helper`、`emotionalMedium`、`endingRitual` 是**可选键**，不是必填位。此前它们全部 required，等于强制每个候选长成「主角＋被关爱对象＋帮助者＋情感信物＋仪式结尾」，与本阶段要求的候选间根本差异直接矛盾——模板由容器签发，模型无法绕开。现在：写了就仍必须是非空字符串，不需要就整个键省略，**禁止输出空字符串或占位文本**。`characterSetup.protagonist` 仍必填，固定角色锁定语义逐字不变。Prompt 另加一条批次约束：`count` 个候选里最多 2 个可以同时写出 `careRecipient` 与 `helper`；该约束只在 Prompt 层，没有确定性校验。

**`newTask` / `environmentPressure` 一直是必填（2026-09-23）**：与上面四个可选构件不同，这两个字段在 schema 里始终是 `nonEmptyString`。但 `variantsPrompt` 曾把「任务」「天气/空间」也列进「可以更换，也可以整个不设」，slice_of_life 那条又写「没有非做不可的任务」，而全文没有一句定义这两个字段——提示词与契约自相矛盾。实测 MiMo（`mimo-v2.6-pro` 开思考）照字面执行，4 个候选里 3 个 `newTask:""` 被 `STORY_CANDIDATES_SCHEMA_EMPTY_STRING` 拦下；千问一直能过，是因为它自己写成「参与……」「无明确任务，参与……」绕开了矛盾。现已把这两项移出可选清单，并在字段说明里给出定义：`newTask` 写主角做的或参与的那件事（生活型写她参与了什么，不需要是非完成不可的任务），`environmentPressure` 写推动或限制这件事的环境条件（没有外部压力时写当时的时间、天气或空间状态）；命题定向修订提示词同一口径。**契约、schema、消费者均未改**；这是提示词约束，没有新增确定性兜底，空字符串仍由既有 schema 拦截。

**角色与道具边界（2026-09-09）**：候选 `characterSetup.careRecipient/helper` 与 Full Story `characterBible` 只登记人物、动物或候选正文已经明确设定的拟人角色，不要求会说话或主动发起行动。普通植物、物件被照料、保护或承载情感不构成角色身份；候选保留其动作与用途，Full Story 保留到 `keyProps`、`visibleAction` 与必要摄影说明，不填入角色表或 `characters`。旧候选的功能标签不能把普通物件升级成角色，也不得为满足登记新增拟人行为或删掉照料动作。起因是《迷路的蒲公英》候选没有 `careRecipient`，Full Story 却把蒲公英同时写成道具和被照料角色，连续触发角色出镜名单冲突。候选未登记 `careRecipient` 时，本次 Full Story 提示词不再展示其五字段模板，并在开头明确角色表只输出 `protagonist/helpers`；正文已有的其他跨场角色仍须登记到 `helpers`。这是生成说明，不是对输出的自动删字段。分类通过提示词约束，不新增物种词表、自动删字段或失败重写；既有 Scene Contract、Schema、签发与旧 Artifact 均保持原语义。

**两条叙事路径（2026-09-02）**：候选新增必填枚举 `narrativeMode`，取值 `dramatic` | `slice_of_life`。契约此前把戏剧结构写成无条件硬要求（施动性至少 3 拍是发起者、末拍必须有可引用的承诺、必须设计被拖住的问句、质感 Beat 仍须改变状态），而**参考片基本不靠戏剧结构留人**：逐支拆解 debug 里留存的四支重构记录，《打枣》的转折是「戴锅防砸」这种解决眼前小麻烦，《帮奶奶捐旧衣服》的转折是别人给的小红花，《晨练》是别人来救，《好朋友为你遮风挡雨》的主角**从第 3 场起一直睡到片尾**——几乎没有一个转折来自主角的主动决定。第一条约束就把后者判成不合格。我们建了一台制造戏剧结构的机器，而用户参考的片子不靠戏剧结构；观众感到的「刻意」正是这套约束在起作用。一个反证支持该判断：用户两次独立选片都选了结尾「生活多了一点东西」的候选（村民挂起秋千、奶奶把画贴冰箱上），而不是任务完成型的。

那四条硬约束因此加上「**仅 dramatic 适用**」限定，并为 `slice_of_life` 写对应三条：①主角不必是发起者，可以在反应、参与甚至旁观，但每一拍仍要有可见身体动作；②高潮拍写一个**具体的小办法或小意外**，量级参照戴锅防砸，不需要艰难抉择；③最后一拍写**一起完成之后的日常时刻**，不需要承诺、不需要总结。`keyChoiceBeat`/`climaxBeat` 语义随路径调整（生活型指向「决定参与或想到那个小办法」与「小办法起作用」），但派生机制逐字不变。两条路径**同样遵守**拍号绑定与派生、结构分化、可见事实字段规则、对白质量、生活质感与萌点约束、固定角色边界——放开的只有「必须有戏」这一层。

分布要求有确定性校验（数枚举值是纯算术，不含语义判断）：`validateVariantNarrativeModeMix()` 与 `validateVariantStructuralDivergence` 并列在 `ensureThemeVariantsMatchProfile` 里，`count >= 4` 时至少 2 个 `slice_of_life`，`count < 4` 时至少 1 个，诊断码 `STORY_CANDIDATE_NARRATIVE_MODE_MIX`。**校验只能数自报标签的个数，无法核实一个候选真的是生活片段**——那需要语义判断，是本方案已知的最大弱点，只能靠真实回放与人工评分观察，**不得靠加词表补救**。`narrativeMode` **不进入 Full Story 提示词**：它是候选期的创作路径声明，展开阶段只承接选中候选实际写出的内容。候选卡在「相似风险」旁展示**剧情型 / 生活型**徽章供用户按口味挑选。

**结构自由度（2026-08-28）**：`storyOutline` 由「恰好 6 拍 + 固定相位词表『钩子、障碍、关键选择、后果、高潮、兑现』+ `keyChoice`/`climax`/`emotionalPayoff` 钉死在 Beat 3/5/6」改为 5–7 拍、`phase` 由候选自己命名（**禁止**套用那套固定词表，也不得全组共用同一串 `phase`）。关键选择拍与高潮拍落在第几拍由候选自己的因果结构决定，只保留因果序约束：关键选择拍 < 高潮拍 < 最后一拍。Prompt 另要求两拍之间隔一拍写该选择的直接后果、且高潮拍不得首次引入决定性人物、物品、地点、线索或能力，这两条只作生成约束，不由校验器硬裁。拍数本身即为一种合法的结构分化。**关键拍号与服务端派生投影（2026-08-28，取代逐字投影校验）**：`keyChoice` / `climax` / `emotionalPayoff` **由服务端从 `storyOutline` 确定性派生**，模型只输出两个整数拍号 `keyChoiceBeat` / `climaxBeat`；`emotionalPayoff` 恒取最后一拍，不需要拍号。模型回显这三个字符串时**一律无条件覆盖**——能从上游唯一推导的值，回显不构成新事实。

此前要求模型自己在一份两万字符的 JSON 的两个远距离位置逐字重复同一个长句，实测不可靠：debug 侧车记录的真实调用中合规率两极分布（多次 0/12），加强措辞后仍出现 2/12 与 9/12 两次硬失败。失败模式是模型在**改写**而非复制——砍掉前置准备再把主语补回句首，让顶层成为能独立成句的摘要；而「顶层不得含准备」恰恰是 Prompt 自己的要求，两条规则互相冲突，调措辞救不了。派生把这类失败整类消除，同时让前置准备、时间标记可以自然留在拍内。

校验只裁决可唯一推导的部分：拍号必须是整数且在 `storyOutline` 范围内，且「关键选择拍 < 高潮拍」（**「高潮拍必须早于最后一拍」已移除**——它规定的是故事形状不是一致性，两者相同只让两个字段取到同一句话，是冗余不是矛盾）。「两拍之间隔一拍写后果」仍只留在 Prompt。签发时派生，入站复核只核对字符串与拍号一致（**不重新派生**——那会改变 content digest，破坏 `variant:<id>` 的 lineage 绑定）。诊断码：`STORY_CANDIDATE_BEAT_INDEX_INVALID` / `..._OUT_OF_RANGE` / `STORY_CANDIDATE_PROJECTION_OUT_OF_ORDER` / `STORY_CANDIDATE_PROJECTION_NOT_DERIVED`。

这条约束 Prompt 一直就写着，但此前**没有校验器**。放开固定拍号（原 Beat 3/5/6）后实测合规率从 60/60 掉到 31/48，某些上游甚至 0/12——顶层写压缩摘要、`storyOutline` 写另一件事，同一个候选出现两版剧情，下游 Full Story 无从判断哪个是事实。它是阻止候选内部多版本事实的唯一机制，因此补成确定性硬失败。

**剧情时长目标进入候选阶段（2026-09-05）**：`storyOutline[].estimatedSeconds` 的合计**事实上决定成片长度**——Full Story 照它排 `sceneScript` 时间轴，当时的 3.0 分镜再按时间轴派生镜头。该字段本身没有代码消费者、没有校验器（strict schema 只有 `{ "type": "number" }`），唯一影响路径是随 `JSON.stringify(variant)` 整体注入 Full Story 提示词。此前候选阶段完全收不到用户选的时长目标（浏览器请求体、Durable `buildInput` 白名单、`variantsPrompt` 三处都没有），模型只能凭空估。实测代价：目标 65 秒，候选估成 12/15/18/15/20/15 = 95 秒，Full Story 六场 `timeRange` 跨度逐位照抄，成片 95 秒、镜头数翻倍——当时 `fullStoryPrompt` 同时写着「忠实承接 Variant 实际写出的内容」与「合计必须落在 55-75 秒内」，两条都是硬约束且未定义优先级，模型选了承接上游。这是提示词自相矛盾，不是模型没打准。

修复三处缺一不可：`targetDurationSeconds` 传进 `/api/variants`（含 `server.js` 入口的 20–180 整数校验与 Durable `buildInput` 白名单——白名单是显式构造，漏掉会让任务队列路径静默丢字段）；`variantsPrompt` 要求合计落在窗口内并说明它决定成片长度；`fullStoryPrompt` 声明冲突优先级：**`estimatedSeconds` 不属于必须逐字承接的剧情内容**，`timeRange` 服从时长目标，允许按比例调整每拍长度但不得增删、合并、拆分或改写剧情动作。窗口比例（±15%）与取整方向只有一份，在 `public/story-duration.js` 的 `storyDurationWindow()`，两处提示词与变体卡片判色共用，禁止各自再写 `0.85` / `1.15`。**不加校验器**（与 Full Story 同规格：模型不听提示词是生成质量问题）；变体卡片的合计时长徽章是纯展示，不进 Artifact、不参与派生、不 stale 任何东西；不传目标时 `variantsPrompt` 与 `mockVariants` 逐字保持历史行为。已签发的旧候选 `estimatedSeconds` 不变，只能靠优先级声明兜底，同样没有确定性兜底。

**那三处实际只做了两处，2026-09-09 修好（证据来自六份真实导出包）**：白名单读的是 `raw.targetDurationSeconds`，而浏览器送进 `directorPipeline` 的 `shared` 输入里**从来没有这个键**——一键 AI 导演的候选阶段因此从未收到过时长目标，只有手动点「换一批」那条路送到了，现象是「换一批有效、一键跑无效」。`variantsPrompt` 取不到目标时 `durationRule` 整段省略，**静默降级、没有任何报错**。实测：五个带 lineage 的 run 全部生成于 09-05 之后，候选 `estimatedSeconds` 合计 **20/20 落在窗口外**（原片 33 秒的写成 56-60 秒、原片 122 秒的写成 60-90 秒）；唯一 4/4 落在窗口内的那份没有 lineage、导出形状也不同，四个候选精确等于窗口下界——像是拿到指令后贴着下界写（路径不同是推断，未核实）。修复是 `public/app.js` 的 `runWorkflow()` 补上这个键，`test/story-duration.test.js` 用源码断言锁住三处调用点，撤掉修复即失败。三处都是对象字面量，漏掉任何一处都不会有运行时错误，只能靠测试守着。

**同一批数据修正了上一段的一处措辞**：那句「候选 `estimatedSeconds` 的合计**事实上决定成片长度**」描述的是 ③ 落地**之前**的行为。③ 生效后 Full Story 服从时长目标——六份包里成片跨度 **6/6 精确等于 `Math.round(原片时长)`**（65/122/44/44/65/33），候选估的 46–90 秒被整体忽略。所以合计不再决定成片长度，但它**决定同一批动作要被塞进多长的时间**：60 秒大纲压进 33 秒、或摊到 122 秒，都是同一份动作链换了密度。压缩那一侧正是 `docs/待解决项.md` 第 1 条「单场动作过载」的上游（旧 3.0 时镜头时长由场次 `timeRange` 锁死、定向修订救不了它；4.0 下是否仍存在见该条）。**这仍然不构成加校验器的理由**，与下一段一致：模型不听提示词是生成质量问题。

每个 Candidate 必须有一个主要承担角色性格或人物关系质感的 Beat，但它仍必须改变关系、情绪、信息或后续选择条件；删除后必须损失角色弧、关系推进、情绪积累或后续因果之一。禁止恢复「完全不推进主线、删除后故事仍完整」的旧 Prompt 规则。

<!-- 原 AGENTS.md 第 523–769 行 -->

## 候选阶段的原片事实溯源与对照评审（2026-09-06）

**原片来源独立选取与服务端派生（2026-09-09，替代新候选路径中让模型自由写 source 的规则）**：两份原片上游齐全时，`createVariants` 先建立私有冻结目录，使用创建时的 variants provider/model 独立选择人物、事件、对白、画面四维的 evidenceId，再调用同一模型创作候选。选源输入不含 creatorProfile、Brief、Guardrails、候选、replacement 或旧 source；目录仅投影原片事实白名单，不带签章或媒体。所有 ID 必须已知、非空且不重复，不设置固定 4 条上限。对白引用附带同场 visibleActions 与 shotDesign 的画面原文；不同场次的同文不能按文本去重，必须按 evidenceId 保留。道具不由模型选择，直接取全部冻结 `scenes[].keyProps` 精确文本去重；合法空数组签发「原片没有可引用的场次道具清单记录」，仅声明清单空，禁止扩大成原片没有物件；缺键、非法类型与空白条目仍失败。

候选模型只输出五个 `replacement`，服务端从选择结果复制完整原文，覆盖已有五对字段的 `source` 后再跑完整 schema、派生与 profile 校验。不能补齐缺维度、修改 replacement 或掩盖额外字段。所有候选共享本次原片基线；不得从新角色或新剧情反推原片问题。私有目录及选源结果不进入 Task Store 或新 Artifact，只在本次调用内使用；一个 variants Task 两次顺序调用、一次提交，直接冻结 Analysis、Reconstruction、Brief、Guardrails 四份依赖，现有用量与 watchdog 覆盖两次调用，不自动重试。选源单独记录 `variantSourceBaseline` 模型输出日志。Demo 从真实 mock 上游确定性选取，不调用模型；缺两份上游的旧调用点及已签发候选保持旧来源兼容校验。Full Story 的新片事实只承接候选正文与 replacement，source 不构成新增人物、事件、道具、对白或字幕卡的要求。选源不能解决原片上游转写含混、外观缺失或事实冲突，不能把引用合法宣称为原片逐动作/逐字音频验证通过。

**replacement 只写本片、必须是对象；apply 报 Schema 码（2026-09-24）**：deriveSource 分支由是否具备两份原片上游决定，与模型无关，所有模型收到同一份候选提示词。该分支现明确要求每个 changed* 是 `{"replacement":"…"}` 对象、不得写成字符串，replacement 只写本片、不写「原片的 X 换成 Y」式对照句，并删去与「不要输出 source」矛盾的「供 transformationProof.source 引用」；缺上游的旧调用点逐字不变。依据：MiMo mimo-v2.6-pro 开思考 45/45 个 replacement 为对照句、一次压成字符串，千问 180 个为 0。同上游回放 MiMo 字符串 0/3、对照句 0/65，但 4 次仍全部因范围外原因失败（空垃圾键、数组孤立字符串、照抄空模板多写候选、内容审核），这些结构类失败随后由候选调用的 json_schema 约束解码消除（见 §2.7，接入后同上游回放 4/4 通过）。`apply()` 的候选形状错误不再沿用 `SOURCE_BASELINE_SELECTION_INVALID`，改报严格 Schema 同位置的 `STORY_CANDIDATES_SCHEMA_TYPE/_REQUIRED/_EMPTY_STRING/_MIN_ITEMS` 并带 JSON Pointer path，码名与 Schema 共用 `schemaErrorCode`；判定不变。见 `docs/variants-mimo-format-2026-09-24.md`。

`variantsPrompt` 现在按允许清单投影原片人物名称/特征、观察事实、场次动作/对白/道具，供机制对照和 `transformationProof.source` 引用；不带签章、摄影说明或媒体。此前上游已进入 workflow 与 validator，却没有进入实际候选提示词。Brief 正向投影去掉可能携带获奖/转赠链的 `emotionStructure.function`，`dramaticValue` 单列为来源价值解释，不是每个新片的必备事件；情绪曲线也不作为逐拍模板。候选阶段的角色规则投影将 `stageInstructions` 输出为空对象，隔离上游模型在阶段建议里写入的帮助、奖励、转赠模板；其余阶段仍消费原值，签发的角色事实及原 Artifact 均不改变。不对值做关键词分类。

同一天落地的四件事，起因是一次实测：19:04 那一轮**四个候选全部**把原片写成「企鹅快递员 / 快递送达」，而上游 `referenceAnalysis` 与 `sourceScriptReconstruction` 里「快递」出现 **0 次**（「穿着企鹅连体衣、背着绿色小包的小角色」是真的，快递员是补出来的职业）。同一份 `creativeBrief` 的 `allowedNarrativeComponents[0]` 还明写着「原片中咕嘎只是偶遇并递出棒棒糖，没有明确的送达任务或目的地」——**存在性判定写对了，别的字段照样编**。V1 更照着这个虚构把整条结构建成「主动承担送达任务」，一个不存在的原片结构成了改写基线。

污染链三段，全部实测复现：①`briefPrompt` 教 `mappingLogic` 怎么写时，举例正文里写死了「不继承原片企鹅服、**快递员身份**和视觉外壳」，当天简报输出「不继承原片企鹅连体衣、快递员身份和视觉外壳」——只换了两个词，是在抄举例；②防这件事的规则**已经存在**且反面例子一模一样，但它写在 `fullStoryPrompt` 里，而 `transformationProof` 是候选阶段先产出的，`variantsPrompt` 收不到；③`transformationProof` 与 `mappingLogic` 全项目零校验器。规则、依据、测试都有，只是装错了阶段。

**一、简报举例去污染。** `briefPrompt` 的 `mappingLogic` 举例改成不含任何参考片具体名词的写法，并明确「举例里的措辞可以照搬，具体名词不行」；仍需保留「企鹅快递员」的那句加上与 §Full Story 同款标注「来自另一部参考片，只示范判据，不要照抄内容」。**这一项没有确定性兜底**——判断模型有没有在抄举例需要语义判断；它的兜底是下一条。

**二、候选 `transformationProof` 改结构对 + 确定性溯源校验。** 五个 `changed*` 从自由字符串改成 `{source, replacement}`：`source` 只写原片是什么，`replacement` 只写本片改成什么。分开两个槽位是全部要点——混在一个字符串里时，程序无法知道哪一半在描述原片。`source` 只有两种合法取值：能在上游找到依据的原片事实（复用简报那套 `citationCoverage`，LCS 字符覆盖率、阈值 0.75、**允许转述**），或精确等于 sentinel `原片没有`（**完全相等**判定，`VARIANT_SOURCE_ABSENT_SENTINEL`）。

留这个出口是闸门能成立的前提：schema 要求 `source` 非空，若唯一合法写法是「一段真实原片事实」，那么原片确实没有送达任务时模型只有编一个或整批失败两条路，**逼出来的编造正是这条闸门要拦的东西**。

**判定是前缀，不是完全相等。** 第一版要求精确等于四个字，同日 21:10 那一轮实测 **20/20 全部失败**：四个候选五个字段无一例外把它当成句子开头补完（「原片没有明确任务」「原片没有人类角色对白」）。这不是模型不听话——`原片没有` 天然读作一句话的开头，要求它在这里戛然而止，是让措辞去对抗书写本能，本仓库已有多次同类失败记录。放宽到前缀会让「原片没有把糖递给女孩」这类带内容的否定句免检，第一版正是为此才要求完全相等；重新权衡后认为代价搞反了：**否定句不制造改写基线**——它没有声称原片有过任何可供承接的东西，最坏只是这一格信息量为零，而正向声称仍然逐条回上游核对，闸门的实际拦截能力没有变化。用整条流水线硬失败换这点收益不划算。

**同一次实测暴露的第二个问题没有确定性兜底：模型把 `source` 的提问方向写反了。** 它给 `changedDialogue.source` 写「原片没有人类角色对白」，而那部参考片有一句「再见啦~」；`changedDetailsAndProps.source` 写「原片没有美术教室与画具相关道具」，而原片有简历、棒棒糖、绿色挎包。它在回答「原片有没有我打算加的东西」，而这个字段问的是「原片这一维度**有什么**」。第一版提示词把缺席出口写成整段最显眼的一条，直接把模型推上了这条路。现已改为：正向引用是默认路径并给出**填好的样例**（举例是最强信号——本仓库刚因简报提示词里一句写死的举例被逐字抄走而付出代价），缺席出口降级为一行并注明「确实没有，而不是和本片不一样」。方向写反但格式合法的 `source` 无法用字符串判定识别，只能靠人工与后续回放观察。

**核对基准只有 `referenceAnalysis` 与 `sourceScriptReconstruction`，绝不含 `creativeBrief`**——当天正是简报自己先错，拿它当基准等于给虚构盖章。校验器 `validateVariantSourceFactCitations` 由 `ensureThemeVariantsMatchProfile` 的第 5 个参数 `upstream` 驱动，`if (upstream)` 才执行，与 `ensureCreativeBriefMatchesProfile` 同规格，旧调用点行为逐字不变。诊断码 `STORY_CANDIDATE_SOURCE_FACT_UNVERIFIED`。浏览器请求体与 Durable `buildInput` 白名单**本来就携带**这两份上游，无需管线改动。

实测判别力（同一份真实上游）：`企鹅连体衣` `绿色挎包` `咕嘎递出棒棒糖` `女孩坐在公交站的长椅上` 全部通过，`快递送达` 0.25、`企鹅快递员` 0.60 全部拦下。真的过、编的拦，阈值不动。**Full Story 的 `transformationProof` 本轮不动**（改它要连带动 `full-story-partial-repair` 白名单与 legacy schema），因此那条提示词规则**逐字保留、没有合并**：两处判据严格程度本就不同（那边写「逐字找到依据」，这边校验器允许转述），揉成一句要么悄悄放松那一侧、要么让这一侧的提示词比校验器更严。

**三、`highValueBeatMapping` 补 `failureSignal`。** 每条保留机制必须写出**证伪条件**：这条机制没迁移成功时会长成什么样（例：「结尾只靠夕阳、拥抱或台词宣布温暖」）。「温暖」「治愈」「关系改变」「重获希望」这类词单独出现不构成判据——它们描述结果，不描述观众看到什么。**只有 schema 形状校验，没有语义兜底。**

**四、候选对照评审（`storyCandidateReview`）。** 与剧情体检同规格：**只出报告**，不修改候选、不签发 Artifact、不进 lineage、不参与派生、不 stale 任何东西、**不改变候选数量**、不阻断后续 Full Story；手动触发 `POST /api/story-candidate-review`，刷新页面即失。

它要暴露的是「候选声称保留了原片精华，而动作链并不支持那个说法」。所以送审投影**按允许清单构造**（`buildStoryCandidateReviewProjection`，安全性来自构造而非事后过滤）：只送 id、title、hook、logline、`narrativeMode`、`characterSetup`、`storyOutline` 的动作链、`keyDialogueDirections` 与 `failureSignal`；**刻意剥掉** `novelty`、`visualPotential`、`experienceFidelity`、`transformationProof`、`originalityRiskCheck`、`highValueBeatMapping[].retainedValue` 以及每拍的 `dramaticFunction`。送进去就等于让解释替故事过关。`failureSignal` 反而要送——它是证伪条件不是成功声明，**把「陷阱」给评审看、把「答案」藏起来**是有意的不对称。浏览器再把评审结论与候选自己的说辞并排显示：模型看不到那一栏，用户看得到。

覆盖率由服务端确定性核验（`ensureStoryCandidateReviewCoversCandidates`）：候选数量相等且 `candidateId` 逐位相同、回显 `title` 必须**包含**原文（复用 `storyReviewEchoCoversSource`，不建第二套）、`beatIndexes` 必须在该候选 `storyOutline` 范围内、`recommendedOrder` 必须是全部候选 id 的一个排列；核验通过后服务端用原文无条件覆盖 `title`。**「判得对不对」是语义的，没有兜底**——只保证模型逐个候选看过。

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
`entry.sourceMechanism` 与已移到顶层的 `entry.whereInSource`，而 `escape(undefined)` 返回空串——
**页面上是两处空白，不是报错**；`coherenceChecks` 与顶层 `sourceMechanisms` 更是压根没有渲染代码。
一个只在页面上显示的阶段，消费者漏了就等于这两档整个没做。

现在浏览器：顶层清单置顶显示（每条 id + 机制 + 原片在哪兑现），逐条 `mechanismCheck` 旁显示它引用的
那条机制正文，`coherenceChecks` 单独成块、`kind` 五个枚举各有中文标签（枚举值本身是英文标识，直接
显示等于让人对着 `purpose_nullified` 猜）。`candidateReviewMetrics` 同步**数出**因果断裂条数与涉及
候选数，与剧情体检同规格、不问模型要总分；旧报告没有这个键时数出来是 0，但那是「这一档还不存在」
不是「查过了没问题」，所以摘要里那一段整段不显示。`test/story-candidate-review.test.js` 用源码断言
锁住这四处，撤掉渲染即失败（已实测）。

**首次真实调用（2026-09-10，两个包）**：新契约此前 **0 次真实调用**，只有 mock 单元测试证明过——
与 `docs/待解决项.md` 第 7 条是同一个形状，同一个阶段上踩了两次。补跑《打枣》与《捐旧衣服》：
两个包**都把清单收敛到 4 条**（上限）、逐条锚到原片场次，全部引用命中清单内的 id，新加的两条闸门
一条都没触发；因果自洽两个包都是 **2/4 个候选**，四条都锚到拍号且具体。旧契约那种「4 个候选写出
8–9 条各不相同的原片机制」两个包都没有再出现。

**同一批数据里的两条限制**：①两个包都有**没被任何候选引用**的机制（打枣的 M4 零引用），清单写满
4 条不等于 4 条都用得上；②判 `pass` 的三个候选都没有报出自洽问题，所以
`STORY_CANDIDATE_REVIEW_PASS_WITH_COHERENCE_BREAK` **至今仍未在 live 触发过**。
**《捐旧衣服》第一次还撞了一次 502**——`recommendedOrder` 只写了 1 个 id，被既有闸门判失败、
整份报告丢弃、¥0.27 白烧；那条闸门与本次改动无关，但它促成了下面 ⑦。

**⑦ 允许第一次做错：带诊断重试一次（2026-09-10）**。`createStoryCandidateReview` 从
`generateStageJson` 改走 `modelCallCoordinator.runJson`，`maxProviderCalls: 2`，**禁止第三次**，
形状照搬已删除的分镜定向修订的结论（历史文档 `docs/animation-plan-review-落地方案.md`）：「事前在提示词里定规矩→没用（三次加码都没用）；
事后拿数字打回去重做→有用」，以及「**修订必须设计成「允许第一次做错」**」。候选这一档此前
只搬了前两部分（提示词定规矩、确定性闸门）。

- **校验逐字不变**：改的是「错了之后怎么办」，不是「什么算错」。五条闸门一个字没动。
- **不需要错误类型转换**：`ensureStoryCandidateReviewCoversCandidates` 抛的 `OutputContractError`
  本来就被 `classifyAttemptError` 判为可重试，`details` 原样进 `issue.diagnostics`。
- **重试只发诊断，不把失败的报告发回去**（`storyCandidateReviewRetryPrompt`）：原提示词逐字保留，
  末尾追加校验器数出来的 `path / reason / code`，不另写一套人话翻译。没有结构化诊断时退回原提示词。
- **拦过一次必须说出来**：返回值多一个 `metadata.storyCandidateReview`（`provider` / `model` /
  `providerCalls` / `rejections`），浏览器在报告顶部以 warn 色显示。`providerCalls` 由
  `attemptObserver` 计数，不能从「有没有被拦」反推——传输失败时供应商确实被调用了两次而没有诊断。
- **两次都被拦时两次诊断都在响应里**（每条带 `attempt` 序号）：coordinator 抛的
  `ModelPipelineError` 只带最后一次的 diagnostics，所以这条路径自己重建错误、合并两次，其余字段
  逐字照抄。已删除的分镜定向修订当年没做到这一点，评审这一档一开始就做对。
- **走 coordinator 就拿不到 `generateValidatedJson` 自带的 recorder**，必须自己接 `attemptObserver`，
  否则静默不写、两次原文全部丢失。
- 传输失败同样吃这 2 次预算；`requestTimeoutMs` 不动。**其余八个走 `generateValidatedJson` 的阶段
  逐字不受影响**——不能给那个函数加重试，它是共用的单次调用路径。

**它救不了什么**：诊断只有那五条闸门那么宽。机制清单读错原片、自洽问题判错这类**语义**错误不产生
任何诊断，也就不会触发重试。这条路只把「模型漏抄了几个 id、整份报告被丢弃」从 502 变成重做一次，
**不提高报告的判断质量，更不改变候选本身**——评审始终只出报告。

**重试路径在 live 至今没有真实触发过**：接上之后跑的两次都一次就成，只证明改动没有破坏正常路径，
**不证明重试能救回来**。同一个包三次回放的结论还明显不同（`verdict` 从「2 pass / 2 revise」到
「2 revise / 2 drop」，因果断裂 2→3 处，`recommendedOrder` 三次都不一样）——「包与包之间很不齐」
现在还要加上**同一个包内部也不稳**。

**⑧ 命题定向修订 `storyCandidateRevision`（2026-09-10）**（`POST /api/story-candidate-revision`）。
评审只出报告、不改命题，这一档才是唯一会改动命题正文的地方——但它同样**只出候选、不签发任何东西**：
不写回 `themeVariants`、不进 lineage、不 stale。签发只发生在用户点「采纳」的那一刻。

**驱动信号是逐条锚定的那两类，不是 `verdict`**：上一段那组数字就是依据——`verdict` 与
`recommendedOrder` 在同一份输入上三次三样，而两个信号都逐条锚定（断裂锚到拍号，机制锚到清单 id）。
**一次只修一个命题。**

**两个信号，两套修法，不能混（第二个是 2026-09-11 补的）。** `coherenceChecks` 是「因果说不通」，
**必须修**，基本都能靠改写解掉；`mechanismChecks` 里判 `not_depicted` / `partially_depicted` 的是
「原片有、这个命题没接住的机制」，**由修订模型判断该不该接**。补第二个信号的依据是实测：
V4 被判 drop 的主因是三条机制全部 `not_depicted`，评审 summary 也写着「最该先改的是补充转赠动作」，
而修订当时只收到那条最轻的空间断裂，于是只把「小木箱」换成了「高脚木凳」——四条问题里最轻的
那条被修了，最重的三条根本没送到。`candidateUnmigratedMechanisms` 把机制正文按 id 从顶层
`sourceMechanisms` 查回来一并送出（`mechanismCheck` 自己只有一个 id，光送 id 模型做不了事），
查不到就整条丢弃、不编造。

**接机制必须有拒绝出口。** 原片那条机制没被接住不等于这个命题必须去接——一个刻意写成
「不靠外部奖励、自己满足」的故事，硬塞「获得表扬再转赠」不是修订是换故事。模型逐条判断，
拒绝时必须在 `changeSummary` 写明理由，不许假装接了或沉默跳过。与「`verdict: drop` 只是一句话」
同规格：**评审的判断不是命令。**

**与「不要靠加戏」的冲突靠提优先级解决，不是二选一。** 两条硬约束互相矛盾时模型只会随机选一条。
现在「不要往上堆」升为**铁律 4**、两类共用，只是宽严不同：第一类连换都不用换，第二类允许换但
**必须一换一**，拿不掉就回到拒绝。同批还补了一条：「换一个更好用的道具往往只是绕过问题」——
09-10 那次把小木箱换成高脚木凳，链条表面通了、故事一个字没变。

**修法小节跟着问题走**，没有那一类问题就整段不出现（有修法没问题会让模型去找活干）。这条是
单元测试抓出来的。

可写范围分三档（`src/story-candidate-revision.js` 各有一份常量）：**可写**是
`storyOutline[].action` / `emotion` / `estimatedSeconds`、`keyDialogueDirections`、`newTask`、
`environmentPressure`、`logline`；**派生或签发、出现即拒**是 `keyChoice` / `climax` /
`emotionalPayoff` 与 `transformationProof`；**冻结**是 `id` / `title` / `oneLineHook` /
`verticalFit` / `narrativeMode` / `characterSetup` / 两个拍号、每拍的 `beat` / `phase` /
`dramaticFunction`，以及全部自我评价字段。

`newTask` / `environmentPressure` 可写的依据是实测：一轮评审报出的三条断裂里**两条的根在任务设定**，
只改动作链改不掉。`dramaticFunction` 冻结的理由不同——它是 `storyCandidateStructureSignature`
的输入，让模型改它等于让它动 `validateVariantStructuralDivergence`。`title` 冻结是刻意的：
让人始终能在卡片上认出是同一个命题，也守住「修订」与「换一批」的界限。

**只覆盖、不增删**：模型按 `beat` 号定位、只列真正改了的拍，拍集合因此由构造保持不变。
闸门全是形状与字符串比较，另加一条 `CANDIDATE_REVISION_NO_CHANGE`——交回一份与原文逐字相同的
修订不是格式错误，是没干活。

**服务端独占合并，并从头复验。** `assertOnlyCandidateRevisionFieldsChanged` 跑在重新派生**之前**
（那一刻三个投影还是原值，正好证明模型没绕过「派生字段不可写」），之后
`deriveStoryCandidateProjections` 才按新 action 重新派生，再走完整校验链。**不传 upstream**
（`source` 逐字未变），**固定角色边界照常验签并复验**。提示词只带目标命题这一个，不带同批其余
命题、不带原片、不带 verdict；唯一与评审投影相反的是 **`dramaticFunction` 要送**——不能改但必须
看得到。走 coordinator、`maxProviderCalls: 2`、禁止第三次。

**采纳的代价是整批的**：`themeVariants` 是一份 Artifact，签发新版本会递归 stale 这一批全部命题的
下游，哪怕别的命题一个字没改。浏览器采纳前照「换一批」的规格征求同意，文案写明这一点。
**修订最省的用法是在选中命题之前**，那时代价为零。

**三条没有确定性兜底的**：执行者反转；一换一但复杂度暴涨（**本版刻意不设动作数量台账**，
命题阶段没有对应实测，凭推断加闸门违反「不得顺手扩大范围」，改为并排展示并数出动作链字数）；
以及 `dramaticFunction` 名义还在、实际已不成立（它是冻结字段、逐字未变，闸门查不出功能还在不在）。


**⑨ 双证据、原片骨架对照与换皮闸门（2026-09-12）。** 三处判定修正，全部在评审阶段。

**先记被证伪的四个想法（五组真实实验、约 60 次调用），不要重做**：①用 `citationCoverage`（LCS）确定性算表面相似度——六组 24 个候选跨度只有 0.049，已知是「四个同一个故事」的那组只比最低的高 0.05；LCS 量字面重合，而换皮恰好换掉全部字面只留结构，**这条路走死了**。②把 `storyEngine` 抽象成机制层——它根本不进候选提示词，观测到的差异实为改简报导致角色边界重签，**归因错误已撤回**。③Transfer Kernel（先规划机制再生成）——兑现率 80% vs 54%、与原片事件链重合 52.5 vs 40.0，而**盲评剧情质量 73.8 vs 85.6（六项全输）**：顺序反了，模型面对明确清单会找最容易证明自己做到的写法，那就是原片那个桥段。**机制迁移不得做成生成侧硬约束。**④拿掉候选提示词那 111 条否定式约束——四个候选当场塌成同一个故事，**不能删**。

**A. 双证据，只对真正需要前因的机制。** `mechanismCheck` 的 `whereInCandidate` 拆成 `causeEvidence` 与 `actionEvidence`；判据挂在**共享清单**上——`sourceMechanism` 新增必填 `requiresCause`（boolean），闸门只对 `true` 的机制生效：`verdict === "depicted"` 时 `causeEvidence` 必须非空，诊断码 `CANDIDATE_REVIEW_EVIDENCE_INCOMPLETE`。依据是三条实测的「已兑现」证据全是「第 5 拍把某物别到某人身上」，只有转移动作、没有前因；按双证据重评，整组兑现率从 70.8% 掉到 54.2%。**标记不放在逐候选的 check 里**：放在那儿，模型想让哪个候选过就对它写 `false`；放在清单上，改一次等于对全批放水——与 ⑥ 同一个招式。**接收方合不合格只看故事前面写没写出相应贡献，不看角色身份名称**：搭档、同伴、宠物一样可以是默默付出的那一方，反过来写成长辈也不因身份就算数；起因是一条证据被「接收方是并肩搭档」否掉，那是按身份名称直接判错。**这一条没有兜底。**

**B. `sourceScaffoldOverlap`：逐个候选与原片比，不是候选之间比。** 现有评审只比候选之间的差异，从来没比过候选与原片——四个候选彼此完全不同仍可能各自复刻原片，是两个独立问题（实测一组 12 个候选里 9 个任务性质与原片同类，候选间的重复检查一条都没报出来）。**判据是事件链**：`eventChain`（1–6 条）逐条写 `sourceEvent` → `candidateEvent` → `beatIndexes` → `linkage`（`same` / `reordered` / `different` / `absent`），问的是**因果接法与先后顺序是否相同**；`taskType` / `midSection` / `rewardSource` / `rewardHandling` / `endingShape` 降为辅助观察，**每项都允许 `not_applicable`**——那五项是照着「做任务—获奖—处理奖励」的参考片写的，无任务无奖励的生活片会被逼着乱填。任务同类、都在傍晚收尾、都有双人协作**本身都不足以判换皮**。`score` 是 0–100 整数，只看那条链。拍号与另外两个数组共用 `checkBeats`。

**C. 换皮闸门只有分数一个条件，刻意没有机制兑现率前置。** `score >= 70` 且 `verdict === "pass"` 即失败，诊断码 `STORY_CANDIDATE_REVIEW_PASS_WITH_SCAFFOLD_COPY`，纯整数比较零语义。原方案的「兑现率 ≥ 2/3 且分数 ≥ 70」有个明确漏洞：候选照搬事件链但情感前因没写好、兑现率反而低，就从闸门底下走掉——**换皮越彻底越安全，方向反了**；而 A 让这个漏洞必然发生（双证据把实测兑现率压到 54.2%，已低于 2/3，两条一起落地闸门永不触发）。阈值来自单次盲测（换皮组 95、正常组 10–50，**8/8 准确分类**，三轮重复性远好于 `verdict`），**但只验证过差距极大的两组之间**，中间地带样本三次跳了 25 分——**只能当分类器，不参与 `recommendedOrder`**；**不是最优值，不得为放行某个候选而下调**。判定只有一份：`SOURCE_SCAFFOLD_COPY_SCORE` 在 `public/story-review-metrics.js`，提示词、校验器与浏览器摘要共用。纯 shape 的检查只留在 schema，校验器里不重写第二份。

**事件链下界是 1，不是 2**：初版写 `minItems: 2`，落地当天用一份只有一个动作的原片打了两次真实调用，两次的第一次尝试都老实写了一条、被 schema 拒掉，重试时模型**编了一件原片没有的事**并把分数从 20 抬到 85。**要求填满而不留出口就是在逼模型编造**（与 `原片没有` sentinel 同理），原片有几件关键事件不可从我们这边唯一推导，「挑 3–5 件」只留在提示词里。那次输入是占位候选，只证明失败形状存在，不构成判定质量的结论。

**已知缺口**：`requiresCause` 与骨架分都是模型自报，全写 `false` 或压分都能绕过（与 `narrativeMode` 同型）；「前因对不对」「事件链读得对不对」需要语义判断，无兜底；**换皮闸门在 live 至今未触发过**，与 `STORY_CANDIDATE_REVIEW_PASS_WITH_COHERENCE_BREAK` 同处境，**触发之前不得声称它有效**。消费者面这次一并改了（浏览器两格证据、需要前因标记、骨架对照整块、`scaffoldCopies / scaffoldScored`；旧报告整段不显示），定向修订的 `candidateUnmigratedMechanisms` 改读 `actionEvidence` 并把 `causeEvidence` 一并送进提示词，旧键留一个回退——评审报告只活在页面上，而页面不会因服务端重启而刷新。

**⑩ 升级为「选题终审编辑」（2026-09-12）。** 评审此前只回答机制迁移、动作链自洽、骨架换皮三件事，现在同时回答「一个不了解创作背景的普通观众看完会不会继续看、能不能看懂、记不记得住角色、结尾的回报值不值得等」。仍然只出报告。

**A. 四个概念分开，候选级 `verdict` 不再由模型自报**：`11 维分数 → overallScore（加权）→ tier（五档）→ scoreBasedVerdict → 取最严 → effectiveVerdict + verdictOverrideReasons[]`，全部服务端派生。硬闸门三条：`coherenceChecks` 非空、`sourceScaffoldOverlap.score >= SOURCE_SCAFFOLD_COPY_SCORE`、`dominantDefect.severity === BLOCKER`（给模型一个显式一票否决口，不必靠压分）。**降级只改 `effectiveVerdict`，绝不改 `overallScore` 或 `tier`**——压分实现降级会把「故事很好但有一处硬问题」压成「故事不好」。报告因此能如实写成「9.2 分 / 最高档，但因果断裂未清 → 不放行」。**这条取代了 ⑤ 与 ⑨ 的两条 verdict 闸门**：它们从「拒收报告」变成降级理由，该类失败由构造消除（模型没有 verdict 可写错），代价是两个诊断码不再出现在 live——而它们本来就从未在 live 触发过。`recommendedWinner` / `runnerUp` / `rejectOrRegenerate` 同理改为派生，杜绝「判了淘汰却不在名单里」。

**B. 十一维权重（合计 1.00）在 `public/story-review-metrics.js` 一份**，提示词、校验器、浏览器共用：openingHook .10 / causalLogic .10 / protagonistAgency .08 / characterSpecificity .12 / storySpecificity .10 / originality .10 / progression .10 / emotionalPayoff .10 / visualMemorability .10 / productionFeasibility .05 / dialogueAndNaturalness .05。闸门只查齐全、无未知、无重复、0–10。**这条与剧情体检（以及已删除的分镜终审）写进契约的「不打总分、不设门槛」正面冲突，是用户看到数据后仍明确选择的路线**：那两处的依据是 13 份综合分全部挤在 7.8–8.3（中位 8.2，参考片 8.4）、两个模型评同一份 Plan 总分只差 0.06 而单维差 ±1.0。候选阶段没有自己的数据，所以先落地再用真实回放判断；要量的清单见 `docs/候选评审判定修正-落地方案-2026-09-12.md`，攒够 10–20 个批次前**不要凭感觉调权重**。

**C–F**：`dominantDefect` 定死枚举（type = 十一个维度 id ∪ brief_overconstraint / template_convergence / none，severity = BLOCKER/MAJOR/MINOR/NONE，带 `none` 出口，不逼模型硬找毛病）；顶层 `batchTemplateConvergence` 检查整批是不是共用同一套深层机制（**集合属性**，逐个看每个都能声称原创，横着看才发现是同一个故事换四套布景；与生成阶段 `validateVariantStructuralDivergence` 的字面签名比对是两件事）；`briefAlignment` 单独输出**不进质量分**（算进去评审就会学成「谁最像简报谁分高」），冲突判 C 类时在 `suggestBriefChange` 里**建议改简报**而不是逼候选改回模板；`top3RevisionSuggestions` 遵循 REPLACE BEFORE ADD，**除 `remove` 外四种 kind 都必须写 `whyOnlyHere`**（模板化不只发生在新增：「把结尾替换成摸摸头」是 replace，照样是模板）。

**G. 输入新增三份，按允许清单投影**：`creatorProfile`（硬事实）、`creativeBrief`（四项，**可以质疑的创作假设**）、`referenceAnalysis`（只送 retentionDrivers 与 dialogueStyle）。**简报不是原片事实**——机制清单与骨架对照的基准仍然只有 `sourceScriptReconstruction`。候选投影补送 `keyChoice` / `climax` / `emotionalPayoff`：它们由服务端从 `storyOutline` 按拍号确定性派生，保证与动作链逐字一致，**但拍号是模型选的，「这一拍真的是关键选择」仍要评审自己判断**。`creatorTasteProfile` 全项目零命中，本版不做（并进 `creatorProfile` 会作废全局角色边界）。

**H. 输出体积**：4 候选 × 11 维 = 44 条证据，`storyCandidateReview` 因此在 `buildStageDefaults` 单独把 `maxCompletionTokens` 抬到 32768（只改这一档，不碰全局默认）；提示词给长度预算但**不做 schema maxLength**（超一字 fail closed 会白烧一次调用）；**截断走单独重试分支**（`MODEL_OUTPUT_TRUNCATED` 已由 coordinator 抛出，原来的 retryPrompt 只认校验诊断，截断时原样重发只会再写超）。预算仍是 2 次。

**I. 首次真实回放当日补的三类漏判（2026-09-12，报告见 `docs/实验数据-2026-09-12/`）**：`ownership_or_authority`（`causalLogic` 另查一条世界规则——角色修改、拿走、赠送、销毁或长期占有一件物品时有没有处置权或谁许可过；**至今没有被清晰正面案例检验过**）；`setting_assumption`（候选偷偷引入上游从没建立过的背景事实，**确定性封顶 MAJOR**，`CANDIDATE_REVIEW_DEFECT_SEVERITY_CAP`——它是候选自己加的设定，不是对已签发角色事实的违反，而 BLOCKER 在这里有机械后果；封顶是政策决定不是推导）；`physicalAssumptions`（物理机制**不许二选一**，三档 established/conditional/unlikely，后两档必须写出依赖条件与失败风险，`CANDIDATE_REVIEW_ASSUMPTION_INCOMPLETE`）。第三条**明确有效**——实测把「下雨天用胶带贴湿落叶防水」从「物理上可行」翻转为 unlikely 并顺带报出一处因果断裂。**代价**：同一个包第二次回放总分极差从 2.72 缩到 1.33、九维极差变小、首选从 pass 掉到 revise，且能看出具体路径（V2 的 productionFeasibility 9→7 恰对应它被判 conditional 的那条机制）；**但单次对单次分不清是改动效果还是回放噪声，要分开需同一契约下重复回放取分布，不要因此回头调权重或删掉物理审视**。

**J. 跨包回放命中了 `batchTemplateConvergence` 的一个带标准答案的已知正例（2026-09-12）**：「身体拟物」那一批（泥坑企鹅滑行／人形晾衣杆／飞机翅膀／螺旋桨），外部评审当时写出过期望输出「角色通过把身体想象成工具或交通工具来解决日常问题，V1–V4」，本阶段独立写出同一条机制、四个候选全中，并多找到一条对方没提的（四个都用同一个拟声词）。**目前最强的一次验证。** 同一次里四个全 `drop`，`recommendedWinner` 派生为空——「全批淘汰」分支第一次在 live 走到。**但同一次也暴露两个不得当成已解决的问题**：①简报判断方向在两个包之间**完全相反**（一个说放宽「外部奖励转赠长辈」，另一个说强制保留），后者还与它自己抓到的收敛结论有张力——**`briefAlignment` / `briefProblemsDetected` 目前不稳，不得当成改简报的依据**；②`recommendedOrder` 与派生总分**不一致**（推荐先做 6.83 分的 V1，而 V4 是 6.89），说明加权分与模型整体排名不是同一件事，**本版刻意不为此加闸门**，但要进统计。

**K. 抖动测量（2026-09-12，两个包各 3 次，同契约同输入，约 ¥4.6，数据在 `docs/实验数据-2026-09-12/抖动回放/`）**：①**「分数收窄是改动造成的」不成立，已撤回**——同契约三次的批内极差本身在 1.33/2.06/1.72 浮动，旧契约那次 2.72 落在噪声内，不要为此调权重或删物理审视；②**加权分能可靠分出最好与最差，分不出中间次序**——有真实差异的包里最佳候选 3/3 排第一、sd 仅 0.09，中间两个 sd 0.45–0.46 且排序三次三样，**`recommendedOrder` 的第一名可用、中段不可用**；③**`briefAlignment` 明确不可用**——同一输入同一候选三次给出互相矛盾的合规判定（PASS/WARN 直接对调过），只能当线索给人看。同一轮里**重试路径第一次在 live 触发并成功**（`briefProblemsDetected[0]` 被写成对象 → schema 拦下 → 带诊断重做通过），根因是输出模板给的是空数组、没有元素示例，与已删除的分镜终审 `shotEvaluations[].issues` 同型，已补非空示例并加测试锁住。

**L. 抖动数据到手后的三处定型（2026-09-12）**：①**两个「谁更好」的系统拆开命名，都不删也不强制对齐**——`recommendedOrder` 改名 `holisticPreferenceOrder`（模型的整体判断，仍走排列校验），另加服务端派生的 `scoreOrder`（加权分从高到低，同分按原顺序），**winner / runnerUp / rejectOrRegenerate 改从 `scoreOrder` 派生**；依据是加权分能可靠分出最好与最差（最佳 3/3 排第一、sd 0.09）而分不出中段（sd 0.45–0.46），winner 只取第一名正好落在可靠段。两份不一致**是有价值的观察不是错误**，提示词明说不必一致、不得为此回头改分数，页面在不一致时点出来；**不必去修中段不稳**——水平接近的创意本来就有审美随机性。②**`briefAlignment` 正式降级为编辑参考信息并完全隔离**：继续输出，但不参与分数/tier/verdict、不自动改简报、不作为定向修订的强制任务，有测试锁住「改它不改变任何派生结果」。③**`physicalAssumptions` 新增 `literalDependency`（required / optional / make_believe）**，与 `confidence` 是两个正交轴（前者问「故事需不需要它真成立」，后者问「现实里成不成立」）；**扣分只针对 `required` 且 confidence 不好的**，`make_believe` 不得因现实做不到而扣 `productionFeasibility` / `causalLogic`，只提醒镜头别拍成实的。起因是《罐装阳光》被判 conditional 后 productionFeasibility 9→7，说明模型把「不是现实物理」当成了质量问题，会误杀童真想象。**③ 没有新增闸门**——是否照此扣分需要语义判断。

**M. 回应型台词：先问它在回应什么（2026-09-18，数据见 `docs/story-review-dialogue-response-ab-2026-09-18.md`）。** 起因是《蒲扇下的毛豆游戏》第 5 拍「剥了一个最大的喂进奶奶嘴里，清晰地说了一句「谢谢」」——付出的一方自己道谢。五次模型输出对白维度全部 9–9.5，其中两次的理由直接就是「符合简单人话设定」「符合角色限制」，展开前体检的 `keepThis` 还要求保留它：creatorProfile 作为硬事实送进来，「会说谢谢」被读成合规加分，而第 11 维原来只问「对白像不像这个角色会说的话」。现在第 11 维先问「它回应的是观众刚看见的哪个动作、刚听见的哪句话」「观众能不能不靠猜就说出他在谢什么」，写明「合乎说话限制只是底线，不是加分理由」；`contradiction` 补上「台词与同一拍动作方向相反」这一形状（抽象写法，不含具体名词，同 ⑤ 的举例纪律）。报进 `coherenceChecks` 即派生 `coherence_break`，展开前体检沿用现有路由送进 root 修订，**路由与闸门代码逐字未改**。**只做到了一半，落地时用户看过数据明确接受**：事前登记要求毛豆 2/2 进因果断裂，实测 1/2（另一次看出来了——「观众需猜测是谢烹饪还是谢陪伴」——却只扣分没升级）；新正例信箱、风铃各 2/2，理由只写在候选括号里的录音笔 0/2（评审读得到括号，观众读不到）；有效反例 0 误报。漏掉的由剧情体检 `dialogue_logic` 兜住（毛豆 3/3）。端到端：生产 root 修订收到这条断裂后把「谢谢」改成「奶奶吃」，只动这一处。第一版只问「方向对不对」，模型会替它找理由（「回应了奶奶煮豆子的**隐性付出**」），**不要退回那个问法**。判得对不对没有确定性兜底。

**已知缺口**：分数准不准、收敛判得对不对、简报冲突成不成立、`whyOnlyHere` 答得成不成立全是语义判断，**没有兜底**；十一维评分本身是最大的未验证假设；拆成「盲评 + 简报对齐」两次调用是明确不做的后续选项；修订路径按严格 schema 校验传入报告，**旧形状报告会被 400 拒掉**（重新体检即可）。

**不打总分**（§剧情体检已实测总分没有分辨力；**候选对照评审自 2026-09-12 起是明确的例外，理由与代价见上面 ⑩B**）。`verdict` 的 `drop` **只是报告里的一句话**：不删候选、不重新生成、不触发任何 stale，分布校验（`STORY_CANDIDATE_NARRATIVE_MODE_MIX`）不受影响，淘汰与否由用户决定。评审默认沿用 `variants` 阶段的 provider，也就是写这些候选的那个模型，**自己批自己会偏松是已知偏差**，如实记录、不靠静默换家掩盖；它是纯文本阶段，可按阶段 override 换任意一家。

---
