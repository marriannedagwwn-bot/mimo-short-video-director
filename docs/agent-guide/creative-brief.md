# 创意简报与原片解读

2026-12-03 归档。原文中的「当前」指记录时的版本。现行专题文档见[索引](README.md)。

<!-- 原 AGENTS.md 第 425–522 行 -->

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
与 `storyEngine` 平级（不放进 `storyEngine`——那会污染它的事件结构模型）。

起因：我们提炼的是「参考视频叙事的过程」，不是观众实际看到的东西。「一个小辈帮助长辈」是事件；
观众看到的是「一个可爱的孩子发挥自己的天性、用自己的方式帮身边的人」。量化证据：候选提示词
26,873 字里 108 条否定式约束、55 次「必须」、**0 次邀请模型用自己的判断、1 次提到「好看」**；
两轮真实回放的 `turningMechanism`（3.7-max 与 3.8-max-0902）质感不同但**都停在事件层与关系层**。
`storyEngine` 五个键本身就是完整的事件结构模型，在里面加力度只会拿到更精确的事件描述，换模型也不解决。

**它是一个操作，不是一句定义**：`{recastAs, collapses, survives}`——先把主角换成一个性格完全不同的
角色（`recastAs` 必须写具体性格），再逐场问「换了这个角色还成立吗」，不成立的进 `collapses`
（只有这个角色才给得了的东西），照样成立的进 `survives`（谁来做都一样）。依据是
`turningMechanism` 加定义后实测 3/3 照抄措辞框架；本仓库成功的改动全是结构性的，失败的全是措辞性的。
举例**一律用反例**（品质词、谁都能做、含糊其辞），不给正例——反例不会被抄成内容。

**两侧同时必填是全部要点**：只填 `collapses` 模型可以把所有东西塞进去，要求同时列 `survives`
它就必须做区分。与 `transformationProof` 拆两个槽位同一个招式。

`validateRecastTest` 挂在 `ensureOutputContract` 的 `creativeBrief` 分支。五条闸门全是类型、非空与
集合比较、零语义：恰好三个键、`recastAs` 非空、两侧各至少 1 条非空、**两侧归一化后不得有交集**
（核心闸门）、同侧不得重复。归一化复用 `normalizeStoryReviewEcho`。
**闸门抓不到 `collapses` 里写品质词而不是具体动作**——没有确定性兜底。

**只在生成路径生效**（与 `storyEngine` 同型，旧简报照常加载）。**候选阶段只拿到 `collapses`**：
送它是要候选迁移同一性质的东西，不是复现原片那些动作；`survives` 留在简报侧，送下去只会变成
又一份可照抄的事件清单。
