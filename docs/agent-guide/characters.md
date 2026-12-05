# 固定角色边界与场次契约

2026-12-03 归档。原文中的「当前」指记录时的版本。现行专题文档见[索引](README.md)。

<!-- 原 AGENTS.md 第 879–913 行 -->

## 当前全局角色边界

`Visual Guardrails` 是固定角色语义的唯一生成阶段。它允许视觉模型结合用户设定、参考分析、脚本还原和模型常识（creative_brief/2.0 起不再读简报）生成开放语义边界，不得新增本地物种关键词字典替代模型判断。

**（仅旧简报，creative_brief/2.0 已停产这些字段）**Creative Brief 的 `controlledRewriteVariables.sourceValue`、`protectedExpressions.sourceExpression` 以及 Visual Guardrails 的 `sourceSimilarityRules.sourceExpression` 在列举同一类别的多个具体物品时，每一项都必须重复完整中心名词，例如“绿色邮箱、红色邮箱、蓝色邮箱”；禁止输出“绿色、红色、蓝色邮箱（组合）”这类共享末项名词的缩写。该规则只能规范已有来源事实，不授权模型补充新物品；下游也不得通过颜色词、后缀或本地中文语法规则猜测被省略的中心名词。旧 Artifact 含歧义缩写时必须重新生成对应上游阶段，不能原地推断或改写已签发内容。其中「下游不得补全被省略的中心名词」这一半现已由确定性校验强制：`visualGuardrails.sourceSimilarityRules[].sourceExpression` 的每一并列项都必须逐字出现在本条规则自己的 `triggerEvidence[].evidence` 中，否则 fail closed（只归一化引号、空白与句末标点，不做任何中文语法推断）。上游 Creative Brief 是否写出了缩写本身仍只由 Prompt 约束——判定它需要的正是本规则禁止的中心名词推断，因此不做本地实现。

**（仅旧简报，creative_brief/2.0 已停产这些字段）**Creative Brief 的 `allowedNarrativeComponents[].component` 是服务端固定的七项 taxonomy：送达任务、旅途结构、情感媒介、获得帮助、被关爱对象、天气或空间推动情绪、生活化或仪式化结尾。生成 Prompt 必须展开完整七项；模型只能填写每项非空的 `howToReuseSafely`，不得改名、合并、省略、重复或增加分类。不适合当前素材时也必须保留该项，并在说明中记录不采用或限制条件。每条 `howToReuseSafely` 必须以 `【原片有】` 或 `【原片没有】` 开头，先对原片是否真的存在该构件作出显式判定，再谈复用；该判定只描述上游 `referenceAnalysis`/`sourceScriptReconstruction` 已发生的事实，不描述新片打算怎么拍。缺少判定前缀时确定性校验直接失败，防止模型把"新片可以怎么用"写成复用授权，替原片补出它没有的叙事构件。写 `【原片有】` 时还必须用「」引出上游依据，服务端回到 `sourceScriptReconstruction`/`referenceAnalysis` 核对。判据是字符覆盖率（最长公共子序列，阈值 0.75）而非逐字子串——Brief 阶段的模型在做归纳，引用必然转述，逐字比对会把忠实转述判成编造并阻断整个阶段。引用缺失或覆盖率不足即失败。该核对只在校验器实际收到上游时执行。标记常量与七项名称同样由服务端与 validator 共用。数组顺序不承载业务语义。七项名称由服务端常量与 validator 共用，不得在 Prompt、Mock 或校验器中各自维护第二份列表。

上述 Creative Brief 来源字段与 `sourceSimilarityRules` 都只是原片表面表达的 provenance，不是 Variants、Legacy Full Story 或 Animation Plan 的正文禁词。原片道具、拟声词和角色组合允许按当前选定剧情出现在任意正向业务字段，包括 `visibleAction`、对白、声音以及 `videoPrompt`；但不得仅因它们存在于来源上下文就机械注入下游内容。`sourceSimilarityRules` 只在实际生成请求确实携带原片参考时，为 `reference_leak` 提供证据；不得据此扫描或拒绝无原片参考的正文。`dialogueRules` 只能来自用户明确约束，不得把原片对白或拟声词自动提升为对白规则。该放行不改变 `fixedCharacterBoundary` 的优先级：固定主角的签发身份与外观仍是硬边界，复用原片角色组合不授权改写固定主角。

服务端签发的 `fixedCharacterBoundary` 是后续 Variants、Legacy Full Story、Animation Plan、人物参考精修、角色图与视频生成的唯一固定角色事实来源。后续阶段不得重新解析 `creatorProfile.fixedCharacter`、重新推断关键词或生成第二份角色边界。角色边界的**事实来源唯一，但执行力度分两档**：角色参考阶段（`/api/refine-character-reference` 的精修结果、`/api/generate-character-reference-images` 的 `characterReference` 与用户可编辑 prompt）遇到偏差只回传提醒不阻断，服务端仍完整判定并把偏差原文放进 `boundaryWarning` 或 `boundary-warning` 流事件，浏览器以警告色展示、照常完成本次操作，用户不必重新上传；依据是本节的「用户明确肯定/否定 > 已签发模型推断」。`boundaryWarning` 只用于展示，写回 Plan 前必须剥离，不进入 Artifact。人物参考精修允许按参考图改写 `appearancePrompt`，但不得因此丢掉全局必需角色事实——判定是字面比对，「穿着适合户外写生的村民服装」换成具体衣物后 identity 类的「村民」就没了。精修提示词必须逐条列出每条 `requiredTraits` 的可接受写法，并说明身份、性格、职业、剧情功能类事实写进 `identity` 或 `consistencyTags` 同样算数；服务端返回前用与判定共用的扫描口径补回缺失事实，只能在 `consistencyTags` 尾部按签发顺序追加 exact `canonicalName`，冻结 `appearancePrompt`，且**只覆盖非 `appearance` scope**：外观必需事实缺失是模型真把长相写错了，必须继续提醒（镜头视频这一步 2026-10-25 起也只提醒，不再硬失败）。补写结果经展示用 `boundaryRestoreNotice` 如实回报，写回 Plan 前剥离。人物参考精修的**冲突优先级同样分两档**：`/api/refine-character-reference` 遇到参考图与文字设定冲突时，配角（非固定角色）以用户上传的参考图为准，按图改写 `appearancePrompt` / `consistencyTags` / `forbiddenChanges`，即使图中明显是另一种角色也照图改写，不得以「与当前角色不符」为由放弃采用；`characterName` 与 `storyRole` 承担的剧情功能不变，变的只是外观——依据是本节的「用户明确肯定/否定 > 已签发模型推断」，配角的文字设定本身是模型推断产物，上传图片则是用户的明确动作。固定角色仍以已签发 `fixedCharacterBoundary` 为准，参考图只能补充不冲突的细节，否则偏差会被带到镜头视频（2026-10-25 起那里只提醒、照常出片，偏差会直接进成片）。覆盖结果由模型写进 `referenceImageOverrideNotice`，与 `boundaryWarning` 同规格：只用于展示，写回 Plan 前必须剥离，不进入 Artifact；固定角色路径一律丢弃该字段。分档判定只用 `characterName` 与边界名的身份比较，不新建第二套词表。只提醒的那几处改调同一判定的收集器 `characterReferenceBoundaryMismatch` / `characterPromptBoundaryMismatch`，偏差原文前加 `CHARACTER_BOUNDARY_WARNING_PREFIX`「角色边界提醒（未拦截）：」（`src/validation.js` 一份；原来写「模型输出未通过校验：」，操作照常完成，用户却读成被拦），判定规则只有一份，禁止另建第二套词表。**镜头视频这一步也只提醒（2026-10-25，用户决定，改了契约）**：`/api/generate-shot-video` 对角色参考的写法偏差原来硬失败，现在改调 `shotVideoCharacterBoundaryWarning`（`src/shot-video-continuity.js`，逐条调用同一个 `characterReferenceBoundaryMismatch`），照常生成；偏差挂在返回值 `boundaryWarning` 上，镜头视频任务转成 `notices`、写 Artifact 前剥掉，页面挂在这一镜的页面状态上、在镜头卡与生成弹窗里以 warn 色显示，「设为当前」提交前剥掉，刷新即失。起因是固定角色「咕嘎」穿企鹅连体衣、边界禁止「真实企鹅」「企鹅脚」，精修写出「脚下是橙黄色脚套（服装配套，非真实企鹅脚）」——模型在服从边界，否定判定（`isNegatedTermOccurrence`）却不认「非」「不是」，那一镜在调供应商之前被拦死；判定与否定识别都没有改。这段角色参考文字本来不发给视频供应商，只有单镜写稿会读它。代价：真写错（比如精修把咕嘎写成真企鹅）也会照常出片、照常计费，只剩一条提示。仍然硬失败的是 4.0 分镜生成与签发时的固定角色边界检查（`fixedCharacterBoundaryErrors`、签发前的 `ensureCharacterReferenceMatchesBoundary`），以及「镜头里有固定角色、请求却没带它的角色参考」（缺数据，不是写法偏差）；`ensureCharacterPromptMatchesBoundary` 对视频提示词正文走 `multi_character`，本来就恒为空，没动。

**边界不得同时要求与禁止同一特征，判定是单向子串包含（2026-09-06）。** `validateGlobalCharacterBoundary`（`src/validation.js`）对每个 required term `R` 与 forbidden term `F`，`R.includes(F)` 即硬失败，错误消息同时点名两端（`required「无头饰」包含 forbidden「头饰」`），只列一端时用户无法判断该改哪边。这条不变量此前就存在，但写成 `Set.has()` 的精确相等，而下游全部扫描器（`hasForbiddenOccurrence`、`findMissingGlobalCharacterTraits`）用的是 `text.indexOf` 子串——守卫与扫描器口径不一致，是 2026-09-05 Full Story 连续三次失败（约 7.6 万 token、6.2 分钟）的唯一共因：用户写「无头饰，但头顶有一个光环」，Guardrails 同时签出 requiredTrait「无头饰」与 forbiddenTrait「头饰」，Full Story 模型把那份 requiredTraits 清单几乎逐字抄进 `characterBible.protagonist.traits`（上游叫 requiredTraits，Story 字段就叫 traits），它是在服从边界。改后同一份数据在 `assertGlobalCharacterBoundary` 就失败，0 次 provider 调用、2 毫秒。

判定**必须单向**：required 文本里必然出现 `R`，若 `F ⊆ R`，服从 required 就自动违反 forbidden，无解；反过来 `R ⊆ F` 完全合法——「猫耳少女」含 required「猫耳」而不含 forbidden「非猫耳动物器官」。回扫 95 份已签发边界，正方向碰撞 3 份（`无头饰⊃头饰`、`无兽尾⊃兽尾`、`浅灰蓝色长发⊃蓝色长发`），反方向碰撞 14 份且全部合法（`去除猫耳特征⊃猫耳`、`非嗷呜拟声词⊃嗷`），双向判定会误杀 15%。`allowedTraits` 方向碰撞为 0，不扩大范围。否定型（`无头饰⊃头饰`）在角色参考链路被 `allowNegativeContext: true` 救下、只在 strict 扫描致命，而正向型（`浅灰蓝色长发⊃蓝色长发`）没有任何兜底：边界把某个必需事实的可接受写法之一与禁止写法重叠，按边界自己认可的拼法写就在成片渲染前硬失败（2026-10-25 起镜头视频这一步改为只提醒，分镜签发仍拦），此前静默通过只因模型碰巧选了另一个拼法。

`visualGuardrailsPrompt` 配套加了两条生成约束：任何 requiredTrait 的 canonicalName 与 terms 都不得包含任一 forbiddenTrait 的写法；否定短语（「无 X」「没有 X」）只写进 `forbiddenTraits`，不写进 `requiredTraits`——禁止清单本身就表达「不得出现 X」。守卫是 fail closed，没有配套指引会变成反复拒绝而模型不知道怎么改。这不是降低校验标准，是让一条已被接受的契约按自己的语义生效，判定为纯字符串包含、不含语义判断。已签发的旧边界仍可加载查看，只在生成新的下游阶段被拒（所有调用点都是生成路径）。

**`characterName` 能从用户输入唯一推导，提示词必须把它说出来（2026-09-19）。** `ensureVisualGuardrailsMatchesProfile` 要求 `fixedCharacterBoundary.characterName` 逐字等于 `extractFixedCharacterName(creatorProfile.fixedCharacter)`，而 `visualGuardrailsPrompt` 此前从没给出这个名字，也没说创作限制里的其它角色不属于这份边界，模型只能猜。实测《累了就歇会》（参考片是两个女孩并排躺着分橘子，创作限制里写着固定搭档「芙芙猫」）批量回放 5 次卡在这一步，5/5 把名字写成「小白子与芙芙猫」、`bodyForm` 写成「人类少女与小猫」，并把芙芙猫的卷发、猫耳、猫尾签成小白子的 requiredTraits，来源还标成 `creatorProfile.fixedCharacter`；同一批另外 3 次通过的边界也 3/3 把「芙芙猫搭档」标成出自固定角色一栏。这条检查拦得对，不得放宽成子集或包含匹配：放宽后那份边界会签发出去，下游角色参考与成片渲染会要求小白子长猫耳猫尾。

现在提示词用同一个函数取名并逐字给出（取不出名字时不给——那时校验器也不核对名字）；写明创作限制、`creativeBrief` 与原片里的其它角色（固定搭档、宠物、家人、路人）不进 `characterName` / `canonicalDescription` / `bodyForm`，它们的外观与身体特征不进三份 traits；证据出自创作限制时 `sourcePath` 写 `creatorProfile.constraints`。规则只写抽象形状、不含任何具体角色名，名字是运行时插值。判定逐字不变，报错补上模型实际写的名字。演示数据的 `mockVisualGuardrails` / `mockFullStory` / 当时的 `mockAnimationPlan`（已随 3.0 删除）此前各自按逗号切名字、不认冒号，「名字：描述」写法在演示模式第一步就被拦，现在都改调 `extractFixedCharacterName`，并由一条跑通整条演示链的测试锁住。已知局限：「固定角色」一栏只登记一个角色，写两个名字时边界只围绕取出的那一个，多固定角色属于 Character Registry / Cast，未实现；模型照不照做没有新增的确定性兜底，这一阶段仍是单次调用、被拦不重试。真实回放过了事先登记的线：同一份上游、同一个模型，《累了就歇会》改前 4/4 失败、改后 6/6 通过（线是 ≥5/6），回归《打枣》《一份长途》4/4；芙芙猫外观被签成小白子特征 0/10，搭档条目来源标成固定角色一栏 0/10。只有 3 个参考片、1 份创作设定，且《累了就歇会》本身是设计样本；数据与局限见 `docs/待解决项.md` 第 15 条。

**取名本身曾会取错，而这条提示词会让模型照写错名（2026-10-05 修复）**：`extractFixedCharacterName` 的取名标签（含单字「叫」）此前在全文任何位置都算——「…开心时会发出嗷呜的叫声」取成「声」、「喜欢叫奶奶陪她玩」取成「奶奶陪她玩」、「大家都叫她小白」取成「她小白」；本条提示词让模型逐字照写，错名于是通过逐字比较并被签发（改前这类输入会在这一步报错停下）。现在标签的起点必须落在第一段（第一个分隔符之前）才算取名，否则按「第一段即名字」的既有规则；标签词表不增不减。当时本机 5 份历史设定按新规则取名逐字不变，所以已签发边界不受影响；「她叫小白」「名叫小白子」「角色名：小白子」照旧按标签取名。

**分镜签发前的固定角色边界检查提前到设计与修订，角色边界的写法要收用户原话（2026-10-24）。** run-702dbf0c：用户写「帽子上有黄色的嘴」，角色边界签成「帽子上的黄色的嘴 / 黄色嘴形帽饰 / 帽子前方的黄色嘴状装饰」，剧情照原话写、分镜改写成「帽子前方有黄色的嘴形装饰」，设计、审阅、修订、终审 4 次调用全部通过，最后签发时才因外观事实缺失硬失败（126k token、约 15 分钟）。判定逐字不变、外观事实照旧不补，改了三处：①`fixedCharacterBoundaryErrors`（`src/storyboard-workflow.js`）在设计结构通过后、修订合并后各跑一次与签发相同的检查（同一份拼装 `storyboardCharacterReferences`），缺外观事实报 `STORYBOARD_FIXED_CHARACTER_TRAIT_MISSING`、混进禁止写法报 `STORYBOARD_FIXED_CHARACTER_FORBIDDEN_TRAIT`，路径 `/visualDesign/characters/<i>/appearance`，诊断写出全部可接受写法，走这两步已有的那次重试、禁止第三次；签发时的检查保留。②设计提示词在有外观必需事实时逐条列出可接受写法（写法列表与诊断共用 `requiredTraitAcceptedWordings`，没有角色边界时提示词逐字不变）。③角色边界提示词的共用规则 `userWordingTerm`（视频版与剧情入口两份都有）：外观必需事实的证据出自固定角色一栏时，terms 要收一条用户原话。③只是提示词、没有闸门：这一步单次调用、被拦不重试（`docs/待解决项.md` 第 15、20、24 条），上闸门要先加重试。磁盘上 20 份边界里外观事实 124 条，不含用户原话的只有 2 条、都是这段咕嘎原文（MiMo 签 5 次漏 2 次）。重试能不能救回来只有单元测试与离线回放证明。详见 `docs/animation-storyboard-implementation-2026-09-21.md` 末节。


`groundingSeal` 与 `fixedCharacterBoundary.boundarySignature` 所用的两把密钥必须持久化在状态根目录（`.grounding-key` / `.character-boundary-key`，可由 `WORKFLOW_GROUNDING_KEY` / `WORKFLOW_CHARACTER_BOUNDARY_KEY` 覆盖），跨进程重启保持不变。缺失即生成，损坏、长度不足或环境变量非法一律硬失败，**禁止静默回退为随机生成**——换钥会让全部已落盘 Artifact 的签名作废。已落盘 Artifact 不得用新密钥重新签发。

生产环境必须校验 `fixedCharacterBoundary.boundarySignature`。仅当服务端显式配置 `WORKFLOW_RUNTIME_ENVIRONMENT=test|development` 且 `WORKFLOW_SIGNATURE_POLICY=test_package_unverified` 时，为支持重启后继续回放本地测试包，可以跳过 HMAC 签名比较；`sourceDigest` 与 `boundaryDigest` 仍必须匹配。该策略只能来自服务端环境，禁止由请求体控制。

冲突优先级：用户明确肯定/否定 > 已签发模型推断。无法消解的冲突必须阻断，不能选择任一方静默覆盖。用户或权威上游数据改变后，旧边界必须失效并重新生成。

**`sourceDigest` 有两版（2026-10-09）。** 参考视频 Run 沿用最初那一版：哈希输入是固定角色设定三项 + 原片分析 + 脚本还原 + 创意简报，函数体逐字不变，由 golden 测试锁定。「从剧情开始」的 Run 用 `story_source/2`：固定角色设定三项 + `storySource`，并把版本号写进哈希输入——两版键集合不相交，互相验证必失败。用哪一版只由服务端按 Run 元数据决定（`workflow.assertGlobalCharacterBoundary(input, { storyEntry })`，`storyEntry` 从不取自请求体）；媒体阶段在剧情 Run 上一律取 Run 里的固定角色设定与 current `visualGuardrails` 校验（`verifyBoundaryForMedia`）。

<!-- 原 AGENTS.md 第 1192–1306 行 -->

# 6. Story Contract 原则

Full Story 输出必须满足：

## Scene Contract

每个 scene 必须：

- sceneId
- location
- characters
- visibleAction
- shotAndSound

`characters` 是数组必填、但**允许空数组**：无人出镜的场次（空院子雨水、屋外烟囱远景、桌面道具特写、城市建立镜头、角色离开后的空镜、纯转场环境镜头）正确值就是 `[]`，不得为了通过校验硬塞没出镜的角色。放开不打开缺口——真正出镜的标准角色仍被 `visibleAction` 扫描抓住，有对白的场次仍被说话人校验抓住。唯一新增的兜底在故事级：所有场次 `characters` 全为空时抛`FULL_STORY_NO_VISIBLE_CHARACTER_SCENE`（path `fullStory.sceneScript`），单场空镜合法、整片无人不成立。

可选：`offscreenSoundSources`（字符串数组）——本场只以声音出现、明确不出镜的角色名。

`shotAndSound` 一条自由文本同时承载画面描述（可能出镜）与声音来源（不代表出镜），程序不得靠正则或关键词区分两者，因此由模型显式登记。扫描口径按字段职责分档：`visibleAction` 只认 `characters`；`shotAndSound` 认 `characters` 与 `offscreenSoundSources` 的并集。

「出镜」的判据只有一条：**这一场的画面里能不能看见这个人**，与他站得多远、是不是本场主体无关。远景里弯腰翻晒谷子的奶奶、背景中路过的行人、屋檐下不说话的老人都必须写进 `characters`。**反过来，`visibleAction` 与 `shotAndSound` 里不得出现任何不在本场画面里的角色名（2026-08-31）。** 这两个字段是可见事实字段，名字写进去就等于声称这个人在画面里，没有例外。原先契约列的三种情况（地点归属称呼、只被提到、回忆或转述）**不再是豁免**，而是必须改写成不带名字的写法：

- 画外声音不带主体：「屋外传来喊白子回家的声音」「屋外传来一个苍老女声的呼喊」。
- 道具上的名字只写可见特征：「贴着手写标签的快递盒」。
- 地点的归属称呼也不得进入 `location`：不写「李奶奶家门口」或「奶奶家的客厅」，只写通用空间名称「门口」或「客厅」；归属关系确有剧情意义时放进 `beatSheet`、`characterBible` 或 `shootingNotes`。
- **用来说明道具来历或经手人的名字同样要去掉（2026-09-12）**：不写「奶奶刚叠好的被子」，写「刚叠好的蓬松被子」。它与上面「道具上的名字」是两个形状——名字并不写在道具上，而是在交代这件东西是谁弄的——但扫描是裸子串匹配，两者没有区别。可见特征（刚叠好、蓬松、晒过的暖意）全部保留，经手人写进 `shootingNotes` 或让 `dialogue[].line` 自己说。
- **屏幕上出现的文字里的角色名同样要去掉（2026-09-06）**：片尾卡、字幕、招牌、门牌、快递单都算。不写「黑屏浮现白色文字『继续加油~ 小白子！』」，写「黑屏浮现一行白色发光文字」；卡面原话按上一条的既有路由写进 `shootingNotes`。**两个可见事实字段都适用**——把引文从 `visibleAction` 挪到 `shotAndSound` 不会通过，实测模型连续两次就是这样撞上同一条规则（2026-09-06 22:21 命中 `visibleAction`，22:26 挪走后命中 `shotAndSound`，其间它已把 `visibleAction` 改干净，说明它读懂了规则、只是没有第三个地方可去）。

**去掉的只有名字，不是可见细节**——「一个快递盒」不合格，标签是视频模型该渲染的东西。名字在 `location`、`dialogue[].line`、`beatSheet`、`characterBible`、`shootingNotes` 里都可以自由出现；扫描只覆盖 `visibleAction` 与 `shotAndSound` 两个字段，`shotAndSound` 甚至不进 Animation 阶段的场次投影，因此这条规则实际不造成信息损失。

**归属称呼放进 `location` 之后，不要再抄进 `visibleAction`。** 这是这条规则实测最常见的失败写法：`location` 写「奶奶家的客厅」，`visibleAction` 跟着写「小白子和芙芙猫在奶奶的客厅里玩」，而奶奶正在卧室睡觉、根本没出镜——抄过去就等于声称她在画面里，硬失败。正确写法是 `visibleAction` 只写「在客厅地毯上玩毛线球」。

**候选正文的措辞不属于必须逐字承接的内容，字句服从可见事实字段规则（2026-09-12）。** `fullStoryPrompt` 原先同时写着「Variant 已选用的人物、任务细节、道具、媒介、结尾方式和对白方向必须忠实承接」和「可见事实字段不得出现不在画面里的角色名」，而**对同一句话没有定义优先级**——候选的 `storyOutline[].action` 对角色名没有任何约束（校验器只在 fullStory 这一侧），所以候选完全可以合法地写出一句照抄就会硬失败的话。现在明确：承接的是候选写出的**剧情事实**，不是它的**字句**；冲突时以可见事实字段规则为准，按上面五条范式改写。**反方向同样禁止**：不得借「措辞可以改」删掉可见细节，也不得改变候选已经确定的动作、道具、地点或结果。

依据是 2026-09-12 用一份真实导出包（候选 V2《罐装阳光与太阳味》，包内 `fullStories: []`、从未展开过）做的两次基线回放：候选拍 3 原文写「把罐子放在**奶奶**刚叠好的、带着阳光味道的被子上」，两次独立调用都把它原样抄进 `sceneScript[2].visibleAction`，**都在同一场同一个名字上硬失败**（`FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING`，112 秒 / 108 秒，提示词 44,680 字符，输出 `finish=stop` 未截断——模型写完了一份完整的故事，只因为一个定语里的名字被整份丢弃）。而这一类失败**不会重试**：`createFullStory` 的 `shouldRetry` 只覆盖「没解析出对象」与 protagonist 姓名局部纠错，已解析但违反契约的候选一律 fail closed。

规模已测量：`debug/full-story-model-outputs` 里 25 份有原文的 primary 尝试中，**9 次因契约失败，全部集中在角色登记这一对**（`FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING` 6、`FULL_STORY_SCENE_CHARACTER_NOT_REGISTERED` 3）；该阶段整体 20/53 = 37.7% 失败，契约与传输大致各半。另外用今天的校验器回放当时**成功**的 17 条，有 4 条会被拒（全是 `NOT_REGISTERED`）——那是 08-31 规则变严的结果，不是回归；当时失败的 8 条今天 8/8 完整复现。**校验器逐字未改**，这次改的只是「提示词有没有自相矛盾」。`test/full-story-prompt-narrative-scope.test.js` 用源码断言锁住优先级声明与第五条范式，撤掉即失败。

**修复后同一份固定输入回放两次，2/2 通过**（104.5 / 104.7 秒，提示词 45,201 字符，各 2 次 provider 调用 = 初轮 + Beat–Scene 复核），**两次都逐字写出范式给的「刚叠好的蓬松被子」**，可见特征保留、道具与动作未变，六场可见字段零违规；对照基线 0/2。**边界要说清楚：它只消除这一个失败形状。** 同一批数据里 `beatSheet[].retainedValueFromBrief` 两次都仍把原片奖励机制写进来（「善举获得外部认可」／「善举或探索获得正向反馈」），第二次回放的 S6 还从原片重构稿逐字抄了 **9 字**「奶奶露出欣慰的笑容」（第一次最长 4 字，所以那次的干净是抖动）。原片机制经 `reusableHighValueBeats[].beat` / `mustRetain` / `samePlotDriver` / `sameBeatValue` / `creativeDistancePolicy` 漏进展开阶段这条缝**仍然开着**——候选提示词刻意屏蔽这五个字段并配了「原片实例不是本片命令」整段，而 `fullStoryPrompt` 整份下发、正文 0 次提及；那是独立改动，本次未做。

**参考片的片尾署名字幕卡是来源表达，不是必须复用的构件（2026-09-06）。** `fullStoryPrompt` 把**整份** `referenceAnalysis` 与 `sourceScriptReconstruction` `JSON.stringify` 进提示词，所以参考片《明天》的片尾卡（analysis 的 `observation`「黑屏显示文字「⋯⋯继续加油~ 咕嘎！」」、reconstruction 的 `dialogueGist`）会被模型逐字读到并照抄进本片，只换掉名字。它撞的正是同一段已有的「允许不等于必须使用」——因此本次修复是把那条抽象规则对这个具体形状写成可照抄的落笔指引，**不是新增禁令**：不要为本片补一张「黑屏白字 + 主角名」的收尾卡，用最后一场的画面收尾；`sceneScript` 凑不满 6 场时把某一拍展开成两场戏，**加一张文字卡不算一场戏**（选中候选只有 5 拍正是本次的助因）。

规模已测量：`debug/full-story-model-outputs` 现存 25 份可解析候选中，《明天》两个 run **5/5** 末场带文字卡，其余 8 个 run **0/20**——这个形状完全由「参考片有片尾卡」驱动，不是模型通病。五份带卡的故事全部 6 场、末场 `characters: []`；四份写了角色名判失败，第五份写「明天也要加油哦～」不带名字则通过扫描，即**名字是唯一触发点**。这张卡也不承接自候选：选中候选的末拍本来就是画面结尾。**这条没有确定性校验兜底**——判断一段文字属于「屏幕文字」还是「画面里的人」需要语义判断，写死词表会误伤合法写法。校验器行为逐字不变，只降低生成该形状的概率，不保证消除。

这条的价值在于**让现有校验器变正确，而不是让它变聪明**：裸子串匹配恰好就是它的判据，永远不需要语义判断。依据是 2026-08-31 取证——那三条豁免写在契约和提示词里，扫描却一条都没实现，回扫 180 份可解析历史输出，`FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING` 命中 45 条，约三分之二是模型照提示词写了合法文本反被判失败。

期间曾短暂引入过 `nonVisualMentions` 登记字段，**已删除，不得重新引入**：它连 `visibleAction` 一起豁免，破坏了「登记只豁免 `shotAndSound`」这条不对称，上线后三次真实调用全部拿它登记离场动作。`offscreenSoundSources` 保留，降级为「名字实在无法从 `shotAndSound` 去掉」时的兜底，它只豁免 `shotAndSound` 的不对称不变。

**离场不单独做机制。** `characters` 是本场的选角声明，`visibleAction` 不能演一个没选的角色，三条出路：确实露了脸就写进 `characters`；想让他不在这一场就**写离场的结果而不是离场的动作**（「木门在身后合上，晾衣绳边只剩下小白子」）；动作属于上一场就挪回上一场结尾。七次调用、三个提示词版本都没能说服模型把离场角色写进 `characters`（加「离场也算出镜」后 `prompt_tokens` 14096→14243 证明文本确实送达，同一句照样失败，模型还在 `shotAndSound` 写了「中景展示奶奶离开的背影」）。当前这一版改成承认模型意图并给出替代写法，没有把握；失败仍是响亮硬失败，**不得挂自动纠错**——校验器只证明名字出现了，正解有两个，推导不唯一。依据是 2026-08-30 的实测——同一轮连续三次 `FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING`，都是模型把远景背景人物当成不出镜（`visibleAction` 写「远处，奶奶正弯腰用木耙翻晒金黄的谷子」，`characters` 只有主角和宠物）。校验器一直拦得住，补的是提示词里缺的可执行判据。

登记只豁免 `shotAndSound`，绝不豁免 `visibleAction`：实际参与本场的人物必须写进 `visibleAction`，所以无法靠登记声源隐藏一个出镜角色。同名同时出现在两个字段时抛 `FULL_STORY_SCENE_SOUND_SOURCE_ALSO_VISIBLE`，不自动选边；登记了却未被 `shotAndSound` 引用是合法的；名称精确性与 `characters` 共用同一份判定。该字段不在局部纠错可写范围内，postpass 必须逐字冻结；`dialogue[].speaker` 仍必须逐字存在于同场 `characters`。旧 Story 缺该字段时行为不变。

`location` 只写本场实际发生的**可拍摄物理地点**，不是画风、光线或色调。`creatorProfile.vertical` 里的风格词不得流进 `location`：正确写法是「草地」，错误写法是「日系2.5D新海诚光景风格的草地」。视觉风格由下游 Animation Plan 统一设计（4.0 的 `visualDesign` 与签发的画风），在 Full Story 重复它会让每场地点看起来一模一样，反而丢掉地点本身的信息。

**同类空间必须靠归属或方位区分开**，`location` 是唯一能承载这个信息的字段。下游分镜按它设计地点（4.0 的 `visualDesign.locations[]`），判断「是不是同一个地点」的信号只有 `location` 与 `visibleAction`——后者按上面的规则不许写归属。两个不同的院子都写成「院子」，就会被当成同一个地点、共用一套地点设计，渲染成同一个地方，**且没有任何校验器会报错**。回扫 124 份历史故事，62% 的 `location` 带归属称呼，剥掉后有 2.4% 出现真实碰撞（「院子」← 小白子家院子 / 小禾家院子；「门口」← 爷爷家门口 / 奶奶家门口）。

该约束写在 `fullStoryPrompt` 硬约束里，**没有确定性校验兜底**——判断一个词属于地点还是画风需要语义判断，写死词表会误伤「日系村落」这类合法地名，而 Full Story 失败的代价很高。上游 `sourceScriptReconstruction.scenes[].location` 不受此约束影响，它本来就只写原片观察到的地点。


---

## characters 是事实来源

characters 表示：

本场实际出镜角色

不是：

- 被提及的人
- 地点名称
- 道具归属
- 回忆对象


例如：

正确：

铃木奶奶站在院子里浇花

characters:

["铃木奶奶"]


错误：

铃木奶奶家的门口

不能认为：

铃木奶奶出镜


---

# 7. 角色一致性规则

禁止：

- 自动新增未登记主要角色
- 修改 variant 中已有角色身份
- 修改 careRecipient
- 修改 protagonist


任何角色变化必须：

明确登记
明确理由
明确影响范围

---
