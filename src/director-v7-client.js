/**
 * Qwen4-35B-A3B V7.2 双脑导演微调服务客户端（DirectorV7）
 * =======================================================
 * 架构：
 *   - Stage-1 喜剧编剧脑（`qwen4-director-v7-base`：原生未合并 Qwen4-35B-A3B，
 *     `enable_thinking: true, reasoning_effort: "low"`）：负责物理常识严密的喜剧选题、
 *     多轮共创节拍拆解与五段式单集喜剧蓝图；
 *   - Stage-2 演出台本脑（`qwen4-director-v7-lora`：V7 Split-Mode checkpoint-epoch4 BF16 LoRA，
 *     `enable_thinking: false, reasoning_effort: "off"`）：零 `<think>` 状态漂移，直出 B 站冷面反差感
 *     分场演出剧本（`**场号　内/外　地点　时间　（起–止 秒）**` + 直观动作行 + `> 角色：台词`）。
 *
 * 事实来源与护栏：
 *   - 直接读取 `DirectorPlanLibrary`（`library.sqlite`）当前最新修订版（`MAX(seq)` 且未删除）的
 *     全量人物卡（双向称谓、幼崽/短句字数上限、物理铁律、OOC 红线）、世界设定、风格圣经与 `topic_history`；
 *   - 纯文本标签输出在本地确定性解析后，统一过未经任何放宽的
 *     `ensureDirectorPlanTopicsContract` / `ensureDirectorPlanTurnContract` /
 *     `ensureDirectorPlanDraftContract` / `ensureDirectorPlanDraftPolishContract`；
 *   - 成稿额外过 `lintDirectorV7Script` 校验 `library.sqlite` 动态提取的物理与 OOC 红线，
 *     违规触发最多 1 次带精确诊断的重写（总调用 <= 2 次），仍失败则显式抛 `ModelPipelineError`，绝不静默放行。
 */

import {
  ModelResponseError,
  assertCompletionNotContentFiltered,
  assertCompletionNotTruncated,
  outputDegenerateError,
  parseModelJson,
  parseStrictModelJson,
  streamIdleTimeoutError
} from "./mimo-client.js";
import { recordModelUsage } from "./token-usage.js";
import {
  afterDurableProviderCall,
  beforeDurableProviderCall,
  durableProviderAbortSignal,
  durableTaskHeartbeat,
  throwIfDurableTaskAborted
} from "./durable-task-context.js";
import { SseStreamDegenerateError, SseStreamIncompleteError, readSseCompletion } from "./sse-stream.js";
import { createStreamIdleTimer, resolveStreamIdleTimeoutMs } from "./stream-idle-timeout.js";
import { defaultLocalV7Lifecycle } from "./local-v7-lifecycle.js";
import { InputError, OutputContractError, extractFixedCharacterName, normalizeDialogueChars } from "./validation.js";
import { ModelPipelineError } from "./model-errors.js";
import {
  STORY_PLANNER_STAGE,
  ensureDirectorPlanDraftContract,
  ensureDirectorPlanTopicsContract,
  ensureDirectorPlanTurnContract
} from "./director-plan.js";
import { planSeries } from "./director-plan-library.js";
import {
  buildV7SelectedEngineContext,
  buildV7StoryEnginesSection,
  prioritizeCrossCastStoryEngines
} from "./director-plan-story-engines.js";
import { inferTurnDecisionSource } from "../public/director-plan-state.js";
import { STORY_SOURCE_TEXT_MAX_CHARS, normalizeStoryText, storyTextLength } from "../public/story-entry.js";
import {
  findPlagiarizedCorpusDialogue,
  normalizeCorpusDialogueKey
} from "./director-v7-corpus-fingerprints.js";

export const DIRECTOR_V7_PROVIDER = "DirectorV7";
export const DIRECTOR_V7_HYBRID_MODEL = "qwen4-director-v7-gemini4-hybrid";
export const DIRECTOR_V7_UI_MODEL = "qwen4-director-v7-dual-brain";
export const DIRECTOR_V7_DEFAULT_BASE_MODEL = "qwen4-director-v7-base";
export const DIRECTOR_V7_DEFAULT_LORA_MODEL = "qwen4-director-v7-lora";

const GEMINI_STAGE1_BLUEPRINT_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: ["title", "mechanism", "openingHook", "fourBeats", "endingFreeze"],
  properties: {
    engineId: { type: "string", description: "选用的故事引擎 ID（未选用可留空字符串）" },
    engineName: { type: "string", description: "选用的故事引擎名称（未选用可留空字符串）" },
    title: { type: "string", description: "4-16字不剧透底牌的短标题，不带书名号" },
    mechanism: { type: "string", description: "一句话点明人物欲望、误判逻辑与错位因果（禁用『两重/三重错位叠加』套话）" },
    openingHook: { type: "string", description: "前5秒一眼看懂的静态视觉反差或小动作困局" },
    fourBeats: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      items: { type: "string", description: "单拍具体动作与因果推进（1句精炼描述）" }
    },
    endingFreeze: { type: "string", description: "最后一秒带不可逆代价或旧话/旧物回扣的冷面硬收尾与定格画面" }
  }
});

const GEMINI_STAGE1_TURN_SCHEMA = Object.freeze({
  type: "object",
  additionalProperties: false,
  required: [
    "reply",
    "workingTitle",
    "narrativeMode",
    "mechanism",
    "openingHook",
    "newConfirmed",
    "delegated",
    "lockedDialogue",
    "fourBeats",
    "openTopics",
    "questions",
    "readinessStatus"
  ],
  properties: {
    reply: { type: "string", description: "2-4句干练导演口吻回应作者，点明本集最好笑的反差抓手" },
    workingTitle: { type: "string", description: "角色名：一句不剧透性格短句（10-22字，不带书名号）" },
    narrativeMode: { type: "string", enum: ["dramatic", "slice_of_life"] },
    mechanism: {
      type: "string",
      description: "一句话写清单一日常小窘境、2–4名角色的性格错位因果与喜剧胜负反差（不预设固定输家）"
    },
    openingHook: { type: "string", description: "第一场前5秒可直接拍出来的视觉反差钩子" },
    newConfirmed: {
      type: "array",
      items: { type: "string", description: "议题名：本轮新确认的具体决定" }
    },
    delegated: {
      type: "array",
      items: { type: "string", description: "议题名：交由导演发挥的范围" }
    },
    lockedDialogue: {
      type: "array",
      items: { type: "string", description: "作者点名必留的原话台词（无则空数组）" }
    },
    fourBeats: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      items: { type: "string", description: "第1..4拍：标签：具体动作、人物交锋与因果推进" }
    },
    openTopics: {
      type: "array",
      items: { type: "string", description: "尚待确认的议题（已可开写则空数组）" }
    },
    questions: {
      type: "array",
      maxItems: 2,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["header", "question", "optionA", "reasonA", "optionB", "reasonB"],
        properties: {
          header: { type: "string", description: "4-10字短表头" },
          question: { type: "string", description: "需作者拍板的具体问题" },
          optionA: { type: "string", description: "推荐方案A" },
          reasonA: { type: "string", description: "方案A更好笑的原因" },
          optionB: { type: "string", description: "备选方案B" },
          reasonB: { type: "string", description: "方案B对应的喜剧效果" }
        }
      }
    },
    readinessStatus: { type: "string", enum: ["ready_for_draft", "discussing", "gathering"] },
    readinessSummary: { type: "string", description: "一句话就绪总结" }
  }
});

const V72_STAGE2_SFT_BASE_PROMPT = `你是专精 B 站二次元/Q版高反差日常轻喜剧的短视频编导。
严格服从输入给定的「项目资料库权威角色档案、双向专属称呼与 OOC 死红线」，绝不跨班底串戏、绝不新增列表外路人、绝不更改固定穿搭、物理设定或专属称呼。
围绕蓝图给出的生活小欲望或日常窘境，按戏核聚焦 2–4 名角色展开符合各自性格的实质博弈与交锋（每场参与因果的功能道具不超过 2 件、全片不超过 3–4 件，每件道具都推动笑点或改变状态，严禁强塞无关道具拼盘与降智恶搞）；时长紧凑控制在 75–95 秒（3–4 场，最多不超过 5 场干脆打完）。
【不可逾越红线】
1) 人类绝不食用宠物饲料或学猫狗叫；
2) 同场人物、宠物与核心道具的相对站位、进出场与物件交接必须清晰可拍（按动作需要锚定在桌边、门侧、沙发旁等具体家具参照物上，严禁把静止蹲坐的宠物或配角模糊挂在跑动角色的“脚边/身旁”，物件不可凭空分身；严禁强塞与核心因果无关的平行科普闲聊支线，平行切场 A→B→A 期间留在原房间的角色绝不可无离场与返场动作就瞬移到另一房间搭话）；
3) 画面动作须直观极简、一拍即懂（严禁堆砌跨桌勾椅腿撞对称斜坡这类高折损复杂几何机关）；静音停顿只作 1–2 秒冷面气口标点，严禁连续 18 秒以上无实质台词逻辑推进、纯靠「唔/呃/啊/嘿咻」等语气词硬撑动作戏（每 12–15 秒须有一句反常识短台词推进人物关系或错位认知）；
4) 严禁合家欢烂尾、说教和解与无代价软收尾（严禁「老实掏钱买单 + 比耶道谢」或「纯 O_O 卖萌定格」完事，严禁滥用「全身石化 / 全身变灰石化 / 变成石像」套路）；删掉表情与静音后，结尾仍须留下由前文人物行为引发的不可逆新结果（代价落地、利益/权力反转、强盗逻辑闭环、规则反噬或冷面语义扣题），并定格在贴合道具与性格的具体肢体微动作上；
5) 标题采用「核心角色名：一句有性格余韵的不剧透短句/台词」格式（10–22 字，必须 100% 锚定正文中真实出现的台词或核心处境，严禁起正文中压根没发生、没说过的悬空标题；同时严守「藏半手留钩子」——优先截取第 1 场立规矩/立 Flag 的前提金句或引人好奇的错位半句发问，严禁把第 2–4 场钻规则空子的解法解释句或全片反转底牌直接塞进标题提前泄底！）；
6) 人物资料卡与设定中括号列举的过往具体桥段或示例台词均为已拍过的历史旧集样本，仅供理解人物性格底色，严禁直接照搬原句，也严禁换个道具做同构换皮（如把旧例里的椅子换成地毯/坐垫继续演同一套路）！`;

const V72_SHARED_SYSTEM_PROMPT = `你是专精 B 站百万播放二次元「魔丸缺德脑洞 × 冷面反差」群像喜剧的王牌短视频编导（绝不写温吞平淡的三次元幼儿园哄娃做家务轻喜剧！）。
严格服从输入给定的「项目资料库权威角色档案、双向专属称呼与 OOC 死红线」，绝不跨班底串戏、绝不新增列表外路人、绝不更改固定穿搭、物理设定或专属称呼。
围绕单一生活小算盘或日常窘境，以【喜剧欲望因果链 · 生猛卡通缺德直球行动 + 一本正经胡说八道的冷面反杀】驱动故事：3 秒秒懂的朴素歪心眼 → 撞上对手独有的非人设定/职业脑回路/极度较真性格 → 荒诞局面按单根真因果一路捅破天 → 极具性格杀伤力的缺德回旋镖与活人大白话冷刀子一锤定音（删掉任一场若不影响下一场就必须删；拒绝脱离人设的低俗恶搞或谐音梗降智，更拒绝退化成“小孩偷吃被妈妈温柔罚刷碗/拖地”的无聊三次元家务教育片！）。
按戏核弹性聚焦 2–4 名角色产生符合各自性格的实质交锋（双人高密度拉扯或 3–4 人错位博弈均可，严禁为凑人数硬塞排队走过场的工具人配角；若作者已指定多角色出镜则完整保留）；严守【极简单一主道具原则】——能用 1 件绝不用 2 件（全片核心功能道具不超过 2 件，每件必须过「删除测试」：删掉当场断掉核心笑点），一切视觉误会必须直接从这 1 件主道具或角色/宠物自身的天然体态遮挡里直给长出（如门缝伸出黑猫尾巴、巨猫肚皮底下伸出一只小手），绝对禁止为了圆标题或凑“道具回扣”硬让角色临时抓发圈、贴纸、绳子等多余小挂件往人或宠物身上套！喜剧胜负与吃瘪靶心须在班底角色间自然轮换（严禁默认把同一名傲娇/吐槽役写成集集单向吃瘪的唯一沙包）；时长紧凑控制在 75–95 秒（3–4 场，最多不超过 5 场干脆打完）。
【不可逾越红线】
1) 人类绝不食用宠物饲料或学猫狗叫；
2) 空间关系只在制造遮挡、偷听、传话或动作误会时简写（如桌边、门侧、沙发后），不在创意阶段机械罗列每场家具方位与几步远清单；同时保持进出场与物件交接清晰，严禁把静止蹲坐的宠物或配角模糊挂在跑动角色的“脚边/身旁”，严禁塞入与核心因果无关的平行科普闲聊支线，平行切场 A→B→A 期间留在原房间的角色绝不可无离场与返场动作就瞬移到另一房间搭话；
3) 【AI 视频零折损可拍性铁律 · 禁精密机械杂技 & 0 秒直入对峙结果态 & 按题型控底牌】第 1 场第 0 秒严禁拍单人吭哧吭哧塞垃圾、搬东西、藏道具等超过 3 秒的无词准备杂活——第 0 秒画面一亮必须是「荒诞结果态已经摆好 ＋ 对手已在场或推门当面发问」，前 3–5 秒直接开口炸第一句反常识短台词或自爆！按喜剧题型分流控制信息：明牌处境戏（如单线程错频截胡、字面卡 Bug、苦劳对比、看破装傻反遛、AB 抄作业翻车）第 1 场直接亮明核心目标或禁令载体词，绝不强行改造成猜谜反转剧；唯独本集核心包袱就是「揭晓暗藏物 / 暗箱真凶 / 隔壁未知闯祸」的戏，才严守【观众视角藏底牌】——第 1 场只拍表面反常较劲与含糊阻拦，严禁提前拍出空缺容器或直接喊出点破暗藏底牌的剧透词，把底牌留到揭底场同秒撞破！全程严禁设计依赖多部件精密机械物理联动或杂技走位的笑点（严禁写：踩脚踏垃圾桶小金属踏板弹盖、2 头身小短腿跳坐窄圆桶顶悬空蹬腿挡踏板、桌腿底下垫小盒子抬起半寸砸扁、标签朝里塞进桶靠震动旋转 180 度弹出、跨桌勾椅腿撞斜坡、抛接卡扣连杆等 AI 视频必糊必穿帮的复杂物理机关）！笑点必须 100% 建立在 AI 视频一拍一个准的「静态荒诞姿态/直接亮出醒目大道具或大字铁证 ＋ 背后灵/一明一暗同框站位 ＋ 睁眼说瞎话的冷面台词反差（每 8–12 秒一记包袱）」上；护盖/护盒防打开写双手死死向下压紧盖面（禁写松手乱拍），摇头否认与 O_O 变眼等夸张反应放在角色闭嘴听话或刚说完话停顿的那 1 秒（避开张嘴说台词对口型锁脸，严禁写「小脑袋摇成残影 / 左右摇晃 / 晃脑」）；按需在头顶留白处浮现白色云朵/虚线联想气泡展示迷你 Q 版动作画面（不画枯燥等式公式）；静音只作 1–2 秒冷面气口，严禁连续 15 秒以上无实质台词推进；
4) 严禁合家欢烂尾、说教和解、家务管教罚做家务与无代价软收尾（严禁「微笑递刷碗海绵/拖把罚去刷盘子洗碗拖地写检讨」这类平淡三次元家务教育收尾，严禁「老实掏钱买单 + 比耶道谢」或「纯 O_O 卖萌 + 鸟鸣完事」，严禁只靠物理摔跤/拔不动配哑巴瞪眼收尾，严禁既无中段假希望二次破灭、结尾又只停在「长辈/同伴默默替人兜底吃口无痛小亏 + 单句嘴硬就平安混过关」的伪冷面温情软收尾，严禁滥用「全身石化 / 全身变灰石化 / 变灰石化 / 变成石像」，也严禁每篇结尾都套同一种「吃瘪者编瞎话找补 → 旁人当真顺杆爬」单一公式）；删掉最后表情与静音定格后，高潮落点必须贴合本集题型在多元杀招间灵活匹配（7 种路线按题型轮换，严禁跨集绑死单一套路：①零解释客观画面铁证暴击——直接亮出无需台词解释的荒诞客观铁证画面或前后同构构图，配 1–2 秒完全静音留白 + 2–5 字极简冷问/点名切黑；②假警报刚松口气立下 Flag，下一秒真正的克星已无声站在身后一刀切黑；③字面歪解建议/卡规则干出超规格荒诞画面；④单线程本能动作一秒截胡严肃谈判；⑤极致苦劳折腾被零成本随手秒杀；⑥中段假希望被客观铁证二次踩碎后的死猪不怕开水烫冷面闭环；⑦违心嘴硬找补被在场旁人按字面当真顺杆爬反噬或反扣回挑衅者）！且严守【尾刀单点死磕铁律】——全片最后一句收尾台词只准瞄准 1 个靶子一刀捅穿，绝对禁止在最后一句台词里用逗号/句号硬拼两个不同话题去“一箭双雕”同时回两件事或两个人！
5) 标题采用「核心角色名：一句有性格余韵的不剧透短句/台词」格式（10–22 字，必须 100% 锚定正文中真实出现的台词或核心处境，严禁起正文中压根没发生、没说过的悬空标题；同时严守「藏半手留钩子」——优先截取第 1 场立规矩/立 Flag 的前提原话或断章取义惹人好奇的错位半句问话，绝对禁止把第 2–4 场钻空子破局的推理答案句或中后段反转包袱直接搬上标题提前泄底！）；
6) 人物资料卡与设定中括号列举的过往具体桥段或示例台词均为已拍过的历史旧集样本，仅供理解人物性格底色，严禁直接照搬原句，也严禁换个道具做同构换皮（如把旧例里的椅子换成地毯/坐垫继续演同一套路）！
7) 台词与嘴硬找补必须像真人脱口而出的日常大白话短句，且严守「寡言/呆萌角色去逻辑解说化」：角色傲娇嘴硬、急眼挽尊或心虚找补时只能蹦 2–10 字真人口语反问或气话（如「不要，自己弄！」「看什么看！」「手滑不行吗！」「烦死了闭嘴！」），严禁编造「高频率肌肉热身」「战术性撤退」「保持头脑清醒的秘诀」「物理降温测试」等 AI 伪科学术语、四字书面造词或小品腔大道理；凡资料卡标为惜字如金、冷面寡言、天然呆单线程或幼崽短句的角色，严禁替观众说出「（如果/一旦）…就不算/就不是…了」「因为…所以是…」这类把规则漏洞因果讲透的解释句（哪怕省略了连词，也不准替观众做规则解说）——只能蹦 1–5 字冷面结果断语/拒绝词（如「不行。」「会变多。」「是一个。」「不疼。」）或配头顶白色云朵/虚线联想小动作气泡，把因果留给画面处境或嘴快搭档接话点破（原本健谈/毒舌/温柔控场的角色保持自然语感；偶用名字自称的活泼角色须自然混用第一人称「我」，禁连续三四句每句都机械复读自己名字开头）！越是荒诞疯魔的卡通场面，角色嘴里越要说最朴素直白的活人大白话歪理或冷实话（如「她手抖。拧十档。」「他既然这么喜欢壶，那我就送他一个更大的！」），严禁拽四字成语、公文谐音双关（如「实现一户一壶」）或古装反派狠话！
8) 纯剧内叙事，严禁回显提示词标签或破次元元词汇！输出的所有字段（含核心喜剧机制与四拍动作）严禁出现「【骨架A/B/C/D/E…】」「（原生小物件）」「（官方日常细节）」「因官方设定/因官方怕…」「两重错位叠加：一是…二是…」等提示词套话，直接写成角色自身的生活欲望与具体动作！
9) 禁用细碎嘴屑/面部粉渍当视觉铁证（防 2D/2.5D 动画视频渲染成流口水白沫或假胡子）：严禁把「嘴屑 / 碎屑 / 嘴角沾满奶粉或白胡子 / 嘴边奶油渍或酱汁渍 / 脸颊饭粒」设计为偷吃证据或特写细节！凡需表现偷吃、闯祸或抓现行铁证，一律改用轮廓干净鲜明的实体大道具与肢体状态（如空罐倒在爪边、爪子按着空包装或小勺、脑袋卡进空罐口、空盘被舔得反光、怀里揣着空盒等）！
10) 必守「单根直球真因果 + 活人坑活人当面交锋 + 多元切口轮换」三铁律：
   - 单根直球真因果（零多梗缝合、零无常识伪逻辑）：全片 80 秒只准围绕 1 条三岁小孩 3 秒能听懂的真因果从头推到底！严禁为了凑热闹把两三个不相关的梗硬缝进同一集，严禁编造毫无日常常识与原著依据的伪逻辑强行搭桥（如拔下没插电的数据线贴手腕吸平板妖毒、蓝色全息代码改物理重力/黑洞、焊喷气涡轮、缠铜线电磁吸引等）！
   - 活人坑活人当面交锋（零死物独角戏、零设备弹窗当说话人）：核心戏剧冲突必须是 2–4 名已建卡活人角色在场当面的推拉、设局、甩锅、字面较真或抓现行！严禁让角色独自在房间对着平板/手机/机器自言自语演超过 15 秒独角戏，严禁把平板提示、手机弹窗、系统语音播报、电子音写成台词说话人！
   - 张三李四替换必死测试与五大生活维度轮换（拒绝扎堆餐厨偷吃零嘴）：核心笑点必须死死长在该角色独有的职业本能、关系双标软肋、日常反差癖好、常识盲区或（近期未在冷却期的）专属设定上——换成普通人“张三李四”必须当场不成立，严禁把角色资料卡当成每集必凑齐的积木拼盘，更严禁集集困在「餐厨偷吃藏甜食防抓包」单一舒适区；须在①生活指令/作息规矩的自相矛盾与自证预言、②圈层行话与字面日常语境的跨服鸡同鸭讲、③单一非食物现代日常器物的离谱错用与朴素降维、④委托代办/传话接力/借势立威的回旋镖失控、⑤玄关/阳台/书房/户外公共角落的顺手乌龙五大生活维度间大幅轮换，且按题型善用「假警报松气立 Flag → 秒撞真苦主」「荒诞结果开场 → 极简闪回掀底」「假希望二次破灭」等高爆喜剧结构；
11) 严禁把「压碎/摔烂游戏机、掌机、电脑主机、显卡盒、显示器或键鼠手柄外设（含垫桌脚压扁）」当成万能水结局，未指定时严禁反复拿同一游戏宅角色破财当包袱！
12) 中段反顺拐与物理受阻二次硬磕铁律（严禁「闯祸撒谎 → 叫人来查 → 开门直接掀底抓包 → 没收惩罚」一条直线按正常人常理顺拐到底，也严禁遇到物理阻碍「试 1 下失败就立刻停手嘴说弄不动」干瘪过场！）：凡角色撞上物理阻碍（弄不开、搬不动、够不着、弄不碎、按不住），必须在现有主道具与肢体范围内演足「本能第一下受阻 → 不信邪换角度/全身使劲笨拙硬磕第二下更荒诞受挫 → 冷面短断语或搭档超规格接招」的两拍肉体喜剧递进（不加多余小挂件、不搞精密机械连杆）；第 2 拍或第 3 拍必须设计至少 1 记超出观众预料的「脑回路脱线神转折」或「二次物理折返」——例如：①面不改色说出字面无法反驳却完全违背常理的冷面神诡辩或荒诞优先级（如明抢不算偷、把明显晕厥夸成睡眠质量真好、人丢了只清点猫和零食说没少、为洗脱小错理直气壮自爆十倍大罪、心虚溜走瞎扯完全不合逻辑的借口）；②铺垫得像要走心或放大招的假严肃气氛，0.5 秒荒诞破功；③费劲救到一半手滑二次重砸或认真帮倒忙把局面彻底焊死！同时严守「隐情把柄明拍铁律」：凡是让某角色吃哑巴亏咽下辩解、不敢指认共犯（如私藏违禁零食怕自爆），必须在台词里用半句话把家规禁令或把柄明明白白点出来，绝对禁止只留在编剧脑补里让观众看不懂她为什么不辩解！`;

const STAGE1_GEMINI_TOPICS_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
只输出一个合法 JSON 对象，格式严格为：{"blueprints":[{"engineId":"选用的引擎id（未选用填空串）","engineName":"选用的引擎名称（未选用填空串）","title":"角色名：一句不剧透性格短句","mechanism":"一句大白话点明人物欲望、误判逻辑与不可逆因果（禁写『两重/三重错位叠加』套话）","openingHook":"前5秒具体画面动作与第一句反常识短台词","fourBeats":["1. 起手／0-20秒：...","2. 升级与假转机／20-45秒：...","3. 不可逆破防／45-68秒：...","4. 代价回扣／68-85秒：..."],"endingFreeze":"最后一秒带不可逆代价或旧话/旧物回扣的冷面定格画面与环境音"}]}。`;

const STAGE1_TOPICS_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
严格按要求的纯文本五段标签格式输出，严禁输出 JSON、Markdown 代码块或任何寒暄解释。`;

const STAGE1_TURN_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
你现在担任导演台多轮共创搭档（V7.2 Stage-1 编剧脑），根据【本系列权威人物资料库】、【当前策划单状态】与【作者本轮输入】，帮作者把构想推进成 75–95 秒（3–4 场、2–4 名角色实质交锋）的高反差日常喜剧策划，并严格按指定标签格式输出（严禁输出代码块）。
遵守三条底线：
1. 作者已经确认的内容不得擅自推翻（除非作者本轮明确要求改），禁止擅自删减作者已确认的出镜角色，禁止套用违背角色 OOC 红线的「幼崽告状坑队友 / 双面字梗」模板；
2. 若作者开场未指定谁吃瘪，须按开场闯祸方与各角色盲区自然推演胜负（允许聪明毒舌角色设小局精准拿捏高冷长辈的常识/护短死穴赢下一局、幼崽藏拙自爆或双人互坑，严禁条件反射把吐槽役/傲娇役定为单向吃瘪输家）；当提供 A/B 两个走向选项时，两项须区分不同喜剧胜负手或破功对象，严禁两个选项都让同一人换姿势吃瘪；
3. 若核心喜剧机制、四拍因果链与干脆定格收尾已清晰，直接标为 ready_for_draft 并把追问卡留空；若确需作者二选一，至多提 1–2 个贴合人设反差的追问。`;

const GEMINI_TURN_JSON_FORMAT_SPEC = `## 【严格输出 JSON 结构（只输出一个合法 JSON 对象，键名必须逐字一致，不要 Markdown 代码块）】
{
  "reply": "用 2-4 句干练有网感的导演口吻回应作者、点明本集最好笑的角色反差抓手（必填非空字符串）",
  "workingTitle": "核心角色名：一句不剧透底牌的性格短句（10-22字，不带书名号）",
  "narrativeMode": "dramatic",
  "mechanism": "一句话写清单一生活小窘境、2–4 名角色的性格错位因果与喜剧胜负反差",
  "openingHook": "第一场前 5 秒可直接拍出来的视觉反差钩子",
  "newConfirmed": ["议题名：本轮新确认的具体决定（无新拍板则写空数组 []）"],
  "delegated": ["议题名：交由导演在成稿发挥的范围（无则写 []）"],
  "lockedDialogue": ["作者明确点名必留的原话台词（无则写 []）"],
  "fourBeats": [
    "起手困局：第一拍具体动作与阻碍",
    "加码错位：第二拍试探设局、字面较真或跨频道传话推进",
    "局面失控：第三拍对手或家人按人设接招后的连锁反应",
    "反转定格：第四拍底牌揭晓与干脆定格"
  ],
  "openTopics": [],
  "questions": [
    {
      "header": "4-10字短表头",
      "question": "确需作者二选一的具体问题（若四拍已清晰可直接开写，questions 必须写空数组 []）",
      "optionA": "推荐方案内容",
      "reasonA": "为什么这样更好笑",
      "optionB": "备选方案内容",
      "reasonB": "对应的喜剧效果"
    }
  ],
  "readinessStatus": "ready_for_draft",
  "readinessSummary": "一句话就绪总结（无追问卡时 readinessStatus 写 ready_for_draft，有追问卡时写 discussing）"
}`;

const STAGE1_GEMINI_TURN_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
你现在担任导演台多轮共创搭档（V7.2 Stage-1 编剧脑），根据【本系列权威人物资料库】、【当前策划单状态】与【作者本轮输入】，帮作者把构想推进成 75–95 秒（3–4 场、2–4 名角色实质交锋）的高反差日常喜剧策划。
遵守三条底线：
1. 作者已经确认的内容不得擅自推翻（除非作者本轮明确要求改），禁止擅自删减作者已确认的出镜角色，禁止套用违背角色 OOC 红线的「幼崽告状坑队友 / 双面字梗」模板；
2. 若作者开场未指定谁吃瘪，须按开场闯祸方与各角色盲区自然推演胜负（允许聪明毒舌角色设小局精准拿捏高冷长辈的常识/护短死穴赢下一局、幼崽藏拙自爆或双人互坑，严禁条件反射把吐槽役/傲娇役定为单向吃瘪输家）；当提供 A/B 两个走向选项时，两项须区分不同喜剧胜负手或破功对象，严禁两个选项都让同一人换姿势吃瘪；
3. 若核心喜剧机制、四拍因果链与干脆定格收尾已清晰，readinessStatus 直接写 "ready_for_draft" 且 questions 写空数组 []；若确需作者二选一，questions 至多 1–2 题。
只输出一个合法 JSON 对象，顶层必须包含键：reply（非空字符串）、workingTitle、narrativeMode、mechanism、openingHook、newConfirmed、delegated、lockedDialogue、fourBeats（4项字符串数组）、openTopics、questions、readinessStatus、readinessSummary。`;

const STAGE2_LORA_SYSTEM_PROMPT = `${V72_STAGE2_SFT_BASE_PROMPT}
写分场剧本时严格使用标准纯文本格式：
1. 场头用 **场号　内/外　地点　日/夜　（起–止 秒）**（严禁写“第1场”，室内标「内」、室外标「外」，全片 3–4 场、最多不超过 5 场，总时长贴合目标秒数）。
2. 动作行用干净直观的白描动作、1–2 秒静音微表演推进因果，动作描写与说话人标签统一使用角色标准登记名，绝不加任何【】或 [固定中景] 等方括号标签，绝不口头解释笑点；若当前拍次角色自然产生荒诞联想、误判脑补、心虚想象或灵光一现，按需直接用自然动作句写出其头顶留白处浮现一只白色云朵/虚线联想气泡（气泡内展示直观迷你 Q 版动作画面，不用方括号标签，也不画抽象等式公式）；按动作需要交代在场人物、地面宠物与核心道具相对桌、椅、沙发、玄关门等家具的清晰相对位置与坐立蹲卧初态（严禁把静止宠物模糊挂在跑动角色的“脚边/身旁”，严禁堆砌跨桌勾椅腿撞对称斜坡等复杂几何机关）；严禁写「嘴屑 / 嘴角白奶粉胡子 / 嘴边奶油渍或酱汁碎屑」等细碎面部污渍（防动画视频画成流口水白沫），偷吃或闯祸铁证一律用干净实体大道具状态表现。
3. 台词行严格用 > 角色名：台词原话（绝不在台词后跟括号动作注记；台词内容严格遵守每名角色的家庭称呼/昵称与字数红线，干最荒诞的事说最朴素直白的活人大白话歪理或冷实话，严禁拽四字成语与生硬谐音双关；每 12–15 秒须有一句实质短台词推进喜剧认知，严禁连续 18 秒以上纯靠「唔/呃/啊/嘿咻」硬撑动作戏；若蓝图已设定明确禁令或约定，第 1 场相关台词须把约定载体词与禁令意思一起说清楚，严禁缩句弄丢前提；严禁跨集复读历史样片专属旧台词）。
4. 只输出分场剧本正文（约 1200–2100 字，从 **1　...** 开始，禁止写「全身石化 / 全身变灰石化」），不要输出剧名标题行、不要 JSON、不要代码块、不要任何尾注解释。`;

const STAGE2_GEMINI_DEADPAN_SYSTEM_PROMPT = `你是专精 B 站百万播放二次元魔丸群像喜剧的顶级分场编剧。请将给定蓝图展开为可直接拍摄的 75–95 秒完整分场剧本（严格 3–4 场，最多不超过 5 场）。
严格服从输入给定的「项目资料库权威角色档案、双向专属称呼与 OOC 死红线」，绝不跨班底串戏、绝不新增列表外路人、绝不更改固定穿搭、物理设定或专属称呼。

【五条冷面喜剧硬标准】
1. **0 秒直入结果态 + 按题型控底牌（观众视角藏底牌仅限暗藏揭底戏）+ 极简冷面分镜白描 + AI 视频零折损画面 + 零凑数小挂件（严禁精密物理杂技）**：第 1 场第 0 秒禁止拍单人独自塞藏东西/干杂活的 10 秒前戏，必须直接从「荒诞结果态已摆在眼前 ＋ 两人当面开口发问/自爆」切入，前 5 秒直接响包袱！明牌处境戏（单线程错频、字面卡 Bug、苦劳对比、看破反遛、AB 抄作业）第 1 场直接亮明核心目标或禁令载体词；唯独靠「暗藏物品 / 暗箱真凶 / 隔壁未知闯祸」抖包袱的戏，第 1 场才执行【观众视角藏底牌】——只拍表面反常较劲与含糊阻拦，严禁提前拍出空缺容器或直接喊出点破暗藏物的剧透词，留到揭底场同秒撞破！严禁设计多部件精密机械物理机关（禁写踩小脚踏板联动弹盖、跳坐窄圆桶顶悬空蹬腿挡踏板、桶内震动旋转 180 度弹出标签等 AI 视频必糊必穿帮动作），全程只靠 1–2 件一眼看清的醒目大道具（如直接扣头上、抱怀里、摆桌上或从背后掏出）、背后灵同框站位与 1–2 句极简冷面动作出戏；绝对禁止临时抓发圈、贴纸、绳子等多余小挂件凑误会，严禁堆砌贴纸式腻歪形容词，严禁写「全身石化 / 全身变灰石化」，严禁写嘴角碎屑/奶粉胡子。
2. **活人当面高密度交锋 + 中段脱线暴击（反顺拐）+ 物理受阻必演二次笨拙硬磕**：全程必须是 2–4 名已建卡活人角色的当面推拉、甩锅、设局或字面较真，每 8–12 秒就有一句推进认知错位或打脸的反常识短台词（严禁连续 15 秒以上演无词搬运过程或对着平板自言自语）；凡遇物理受阻（弄不开、推不动、够不着、弄不碎、按不住），绝对禁止「试 1 下失败就立刻停手用台词汇报不行」，必须就地演足 3–5 秒「本能第一下受阻 → 不信邪换姿势/全身发力笨拙硬磕第二下更狼狈失败 → 冷面短断语或搭档超规格加码」的两拍肢体递进（零多余道具、零精密连杆）；中段（第 2–3 场）必须把角色不在同一频道的「冷面神诡辩 / 荒诞优先级 / 自爆大罪洗小罪 / 假严肃 0.5 秒破功 / 二次物理折返」演透，严禁写成全员讲常理的平顺直线抓包剧！绝对禁止把平板提示、手机弹窗、系统语音、电子音、旁白写成「> 说话人：台词」！
3. **纯天然活人大白话冷刀子 + 寡言/呆萌角色去逻辑解说化 + 多元高能落点（破无痛兜底混关）+ 留白克制与客观铁证冷绝杀 + 尾刀单点死磕（严禁双话题拼句）**：每句台词 2–14 字，越疯魔荒诞的场面越说最朴素直白的活人大白话歪理或冷实话（严禁编造「高频率XX热身」「战术性撤退」「保持清醒的秘诀」等 AI 书面造词，严禁拽四字成语与生硬谐音双关）；凡资料卡标为惜字如金、冷面寡言、天然呆单线程或幼崽短句的角色，严禁替观众说出「（如果/一旦）…就不是/就不算…了」「因为…所以是…」这类把规则漏洞因果讲透的解释句（哪怕上游蓝图节拍摘要里草拟过这类解释句，只要不在锁定必留原话台词内，成稿一律削成 1–5 字冷面结果词/拒绝断语如「不行。」「会变多。」「是一个。」「不疼。」或配头顶白色云朵/虚线迷你动作气泡，让画面处境或嘴快搭档点破逻辑；原本健谈/毒舌/温柔控场的角色正常说话；活泼角色禁连续三四句每句机械复读自己名字代替「我」）；按本集题型匹配多元收尾杀招（强烈支持零解释客观画面铁证暴击——直接切出无需台词解释的荒诞实物/屏幕图标状态同框 + 1–2 秒完全静音留白 + 2–5 字极简冷问/点名切黑，或假警报松气立 Flag 秒撞真苦主、字面歪解超规格画面、单线程本能截胡、苦劳遭零成本降维秒杀、假希望二次破灭后的死硬闭环、嘴硬招来顺杆爬反噬），拒绝每集结尾都靠长句编借口解释包袱，严禁既无中段假希望二次破灭、结尾又只停在「默默替人背锅吃口无痛小亏 + 单句嘴硬就平安混过关」的温吞软收尾！全片最后一句收尾尾刀只准瞄准 1 个靶子一刀捅穿，绝对禁止在最后一句台词里用逗号/句号硬拼两个不同话题去“一箭双雕”同时回两件事或两个人！
4. **清晰空间站位、零瞬移与动作物理常识**：按动作需要简明锚定人物、宠物与核心道具相对桌、椅、沙发、玄关门等家具的位置（严禁把静止宠物模糊挂在跑动角色的“脚边/身旁”）；角色怕桶盖/抽屉/盒子/房门被打开而护藏时，手部必须是双手死死向下压平按紧或俯身压住盖面（严禁写成反常识的“松手把盖子拍得啪啪响”）；角色摇头否认必须以角色名作主语写“脖颈竖直、脸庞沿水平方向左右快速转头摇头”（严禁以“小脑袋/脑袋”作主语写“小脑袋摇成残影 / 狂摇 / 左右摇晃 / 晃脑袋”，防下游扩写成歪脖子钟摆晃脑与脸侧白烟线）；放手头水杯/小物件时就近放在自己身侧桌台上，绝不隔着中间另一人的脸横向跨身放物；平行切场 A→B→A 期间留在原房间的角色绝不可无离场与返场动作就跨房间瞬移搭话；若第 1 场涉及蓝图明确禁令或约定，叮嘱台词须把约定载体词与禁令意思一起说清楚。
5. **严格标准格式**：
   - 场头严格格式：**1　内　客厅　日　（0–22 秒）**（严禁写“第1场”，室内标「内」、室外标「外」，时间轴连续）。
   - 台词行严格格式：> 标准登记名：台词原话（冒号前必须用资料库标准登记名，绝不在台词后跟括号动作注记；台词内容严格使用资料卡规定的家庭称呼/昵称与短句字数上限）。
   - 只输出纯净分场剧本正文（约 900–1700 字，直接从 **1　...** 开始），严禁输出剧名标题、JSON、Markdown 代码块、思考标签或任何尾注解释！`;

const INANIMATE_OR_SYSTEM_SPEAKER_RE =
  /(?:提示|系统|弹窗|屏幕|平板|手机|电脑|主机|掌机|电视|机器|广播|播报|电子音|提示音|音效|环境音|旁白|画外音|字幕|闹钟|音响|喇叭)/u;

const PSEUDO_LOGIC_STITCHING_TOPIC_RE =
  /(?:拔.{0,10}(?:充电线|数据线).{0,16}(?:吸|导|排|引).{0,8}(?:毒|邪|妖)|全息键盘|以太编辑.{0,8}(?:重力|参数)|重力参数|像素暗格|焊.{0,6}涡轮|电磁牵引)/u;

const BLAND_CHORE_PUNISHMENT_ENDING_RE =
  /(?:刷碗海绵|洗碗海绵|洗碗布|百洁布|(?:递|塞给).{0,8}(?:抹布|拖把|扫把)|(?:去|罚|乖乖).{0,10}(?:刷碗|洗碗|刷盘子|洗盘子|把.{0,4}(?:碗|盘子|锅|地板).{0,4}(?:刷|洗|拖|擦)干净|拖地|擦地板|扫地|写检讨|抄作业|面壁))/u;

const MOUTH_CRUMB_STAIN_RE =
  /(?:(?:嘴角|嘴边|唇边|脸颊).{0,6}(?:沾着|粘着|挂着|残留|留着)?.{0,6}(?:蛋糕屑|饼干屑|面包屑|点心屑|碎屑|残渣|奶粉胡子|白沫|奶油渍|酱汁渍)|沾着(?:蛋糕屑|饼干屑|面包屑|碎屑)的.{0,4}脸|奶粉胡子)/u;

function isLocalQuantLoopbackUrl(baseUrl, env = process.env) {
  const raw = String(baseUrl || "").trim();
  if (!raw) return true;
  try {
    const parsed = new URL(raw);
    const host = String(parsed.hostname || "").trim().toLowerCase();
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
    if (!isLoopback) return false;
    const expectedPort = Number(env.LOCAL_V7_PORT || 8081);
    const actualPort = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    return Number.isInteger(actualPort) && actualPort === expectedPort;
  } catch {
    return false;
  }
}

function isVoiceOnlyRow(row) {
  const facet = String(row?.facet || "").trim();
  const detail = String(row?.detail || "").trim();
  return Boolean(row?.audioHash) && (/音色|配音|声线/u.test(facet) || !detail || detail === "参考音色");
}

/**
 * 从 `DirectorPlanLibrary`（`library.sqlite`）提取当前系列全量最新有效人物卡、物理/OOC 红线、世界设定与历史防撞题记录。
 */
function pickCategoryDiverseEngines(pool = [], limit = 6) {
  const list = Array.isArray(pool) ? pool.filter(Boolean) : [];
  if (list.length <= limit) return list;
  const picked = [];
  const usedIds = new Set();
  const seenCategories = new Set();
  for (const eng of list) {
    const cat = String(eng.category || "").trim();
    if (cat && seenCategories.has(cat)) continue;
    picked.push(eng);
    usedIds.add(eng.id);
    if (cat) seenCategories.add(cat);
    if (picked.length >= limit) return picked;
  }
  for (const eng of list) {
    if (usedIds.has(eng.id)) continue;
    picked.push(eng);
    usedIds.add(eng.id);
    if (picked.length >= limit) break;
  }
  return picked;
}

export function buildDirectorV7LibraryBundle({
  library = null,
  series = undefined,
  creatorContext = {},
  control = {},
  topicCount = 2,
  authorizedText = ""
} = {}) {
  const fixedCharacterRaw = String(creatorContext?.fixedCharacter || "").trim();
  const fixedCharacterName = extractFixedCharacterName(fixedCharacterRaw);
  if (!library || series === undefined) {
    return {
      series: "",
      characters: [],
      characterNames: fixedCharacterName ? [fixedCharacterName] : [],
      aliasToCanonical: new Map(fixedCharacterName ? [[fixedCharacterName, fixedCharacterName]] : []),
      settings: [],
      memes: [],
      storyEngines: [],
      storyEnginesById: new Map(),
      recentTopics: [],
      crossSeriesDrafts: [],
      ignoredCrossSeriesFixedCharacter: "",
      styleBible: null,
      counts: null,
      refs: [],
      memeCandidates: [],
      redlines: { speechMaxChars: new Map(), exclusiveCarriers: [], noFatShamingSubjects: [], forbiddenPhrases: [] },
      authorityBlock: buildCreatorContextBlock(creatorContext)
    };
  }

  const seriesName = planSeries(series);
  const activeRows = library.current(seriesName).filter((row) => !row.deleted);
  const charRows = activeRows.filter((row) => row.kind === "character" && !isVoiceOnlyRow(row));
  const settingRows = activeRows.filter((row) => row.kind === "setting");
  const memeRows = control.disableMemes
    ? []
    : activeRows.filter((row) => row.kind === "meme" && (row.meme?.status || "active") === "active");

  const bySubject = new Map();
  for (const row of charRows) {
    if (!bySubject.has(row.subject)) bySubject.set(row.subject, []);
    bySubject.get(row.subject).push(row);
  }

  const facetOrder = (row) => {
    const f = String(row.facet || "");
    if (/OOC|红线|人设/u.test(f)) return 0;
    if (/性格|家庭|定位/u.test(f)) return 1;
    if (/称谓|称呼|关系/u.test(f)) return 2;
    if (/默认形象|外观|外貌/u.test(f)) return 3;
    return row.alwaysInclude ? 4 : 5;
  };

  const aliasToCanonical = new Map();
  const characters = [];
  const refs = [];

  for (const [name, rows] of bySubject.entries()) {
    const sorted = [...rows].sort((a, b) => facetOrder(a) - facetOrder(b) || b.seq - a.seq);
    const aliases = [...new Set(sorted.flatMap((r) => r.aliases || []).map((a) => String(a || "").trim()).filter(Boolean))];
    const terms = [...new Set(sorted.flatMap((r) => r.terms || []).map((t) => String(t || "").trim()).filter(Boolean))];
    aliasToCanonical.set(name, name);
    for (const alias of aliases) {
      if (!aliasToCanonical.has(alias)) aliasToCanonical.set(alias, name);
    }
    const facets = sorted.map((r) => ({
      id: r.id,
      facet: r.facet,
      detail: String(r.detail || "").trim(),
      alwaysInclude: Boolean(r.alwaysInclude)
    }));
    characters.push({ name, aliases, terms, facets });
    for (const r of sorted) {
      refs.push({
        id: r.id,
        series: seriesName,
        kind: "character",
        subject: r.subject,
        facet: r.facet,
        detail: r.detail,
        source: r.source || "",
        imageName: r.imageName || "",
        imageSent: false,
        ...(r.alwaysInclude ? { alwaysInclude: true } : {})
      });
    }
  }

  const settings = [...settingRows]
    .sort((a, b) => (b.alwaysInclude ? 1 : 0) - (a.alwaysInclude ? 1 : 0) || b.seq - a.seq)
    .map((r) => {
      refs.push({
        id: r.id,
        series: seriesName,
        kind: "setting",
        subject: r.subject,
        facet: r.facet,
        detail: r.detail,
        source: r.source || "",
        imageName: r.imageName || "",
        imageSent: false,
        ...(r.alwaysInclude ? { alwaysInclude: true } : {})
      });
      return { id: r.id, subject: r.subject, facet: r.facet, detail: String(r.detail || "").trim() };
    });

  const pinnedSet = new Set(control.pinnedMemeIds || []);
  const memes = [...memeRows]
    .sort((a, b) => Number(pinnedSet.has(b.id)) - Number(pinnedSet.has(a.id)) || b.seq - a.seq)
    .slice(0, 12)
    .map((r) => ({
      id: r.id,
      subject: r.subject,
      pinned: pinnedSet.has(r.id),
      scene: r.meme?.scene || "",
      pattern: r.meme?.pattern || "",
      detail: String(r.detail || "").trim()
    }));

  const savedBible = control.disableStyleBible ? null : library.getStyleBible(seriesName);
  const activeStyleBible = savedBible?.enabled && savedBible?.content
    ? { presetId: savedBible.presetId || "", title: savedBible.title, content: String(savedBible.content).trim() }
    : null;

  const recentTopics = library.recentTopicHistory(seriesName, { limit: 40 });
  const crossSeriesDrafts = typeof library.crossSeriesDraftHistory === "function"
    ? library.crossSeriesDraftHistory(seriesName, { limit: 12 })
    : [];
  const characterNames = characters.map((c) => c.name);
  const isStaleCrossSeriesFixed = Boolean(
    fixedCharacterName
    && characters.length > 0
    && !characterNames.includes(fixedCharacterName)
    && !aliasToCanonical.has(fixedCharacterName)
    && typeof library.isCharacterExclusiveToOtherSeries === "function"
    && library.isCharacterExclusiveToOtherSeries(fixedCharacterName, seriesName)
    && !String(authorizedText || "").includes(fixedCharacterName)
  );
  const effectiveFixedCharacterName = isStaleCrossSeriesFixed ? "" : fixedCharacterName;
  const effectiveCreatorContext = isStaleCrossSeriesFixed
    ? { ...creatorContext, fixedCharacter: "" }
    : creatorContext;
  if (effectiveFixedCharacterName && !characterNames.includes(effectiveFixedCharacterName)) {
    characterNames.unshift(effectiveFixedCharacterName);
    aliasToCanonical.set(effectiveFixedCharacterName, effectiveFixedCharacterName);
  }

  const redlines = extractLibraryRedlines(characters);

  const lines = [];
  if (characters.length) {
    lines.push(`## 【本系列权威人物资料库（系列：${seriesName} · 最高事实基准，严禁违背）】`);
    for (const ch of characters) {
      const aliasNote = ch.aliases.length ? `（别名/昵称：${ch.aliases.join("、")}）` : "";
      lines.push(`### ${ch.name}${aliasNote}`);
      for (const f of ch.facets) {
        lines.push(`- 【${f.facet}】${f.detail}`);
      }
    }
    if (characters.some((ch) => ch.aliases.length > 0)) {
      lines.push(
        `> 登记名与称谓对齐纪律：剧本动作行与台词冒号前的说话人统一写角色标准登记名（${characters.map((ch) => `「${ch.name}」`).join("、")}），以便下游拆场、角色参考图与参考音色 100% 自动绑定；角色开口说出的台词内容里则严格使用资料卡规定的家庭称呼/昵称（如二舅、小姨、星宝、妈妈、阿狼等）。`
      );
    }
    lines.push(
      `> 反应多样化与原创情境纪律：上方资料卡用于锚定人物性格底色、称谓与 OOC 边界；构思新集时必须切入全新的日常情境与物件，收尾必须写出贴合本集道具的差异化物理微动作，严禁套用僵化陈旧的石化定格套路！`
    );
  }
  if (settings.length) {
    lines.push("\n## 【本系列常驻空间与世界设定】");
    for (const s of settings) {
      lines.push(`- 【${s.subject} · ${s.facet}】${s.detail}`);
    }
  }
  if (memes.length) {
    const pinnedOnly = memes.filter((m) => m.pinned);
    const listToRender = pinnedOnly.length ? pinnedOnly : memes.slice(0, 3);
    lines.push(
      pinnedOnly.length
        ? "\n## 【本集作者置顶必融系列梗】"
        : "\n## 【本系列可选生活梗（非必选项：与本集唯一单根主线无关时一律忽略，严禁为凑梗硬缝进主线）】"
    );
    for (const m of listToRender) {
      lines.push(`- 「${m.subject}」${m.scene ? `（适用场景：${m.scene}）` : ""}：${m.detail}`);
    }
  }
  // 仅当用户配置了非默认预设的自定义风格圣经时才附加定位摘要；
  // 默认 comedy-contrast-45ep 预设的前 900 字含有「65–257 秒、2–10 个分场」及跨 IP 旧例，与 V7.2「75–95 秒、3–4 场」冲突，
  // 其分镜/单镜导向已通过 draft.styleBible 交给下游 styleBiblePromptInput 自动提取。
  if (activeStyleBible && activeStyleBible.presetId !== "comedy-contrast-45ep") {
    lines.push(`\n## 【系列自定义风格圣经：${activeStyleBible.title}】\n${activeStyleBible.content.slice(0, 700)}`);
  }
  const creatorBlock = buildCreatorContextBlock(effectiveCreatorContext);
  if (creatorBlock) {
    lines.push(`\n${creatorBlock}`);
  }

  const allActiveEngines = !control.disableStoryEngines && typeof library.storyEngines === "function"
    ? library.storyEngines(seriesName, { includeArchived: false })
    : [];
  const storyEnginesById = new Map(
    allActiveEngines
      .filter((eng) => eng && eng.id)
      .map((eng) => [String(eng.id).trim(), eng])
  );
  const engineSampleLimit = Math.min(6, Math.max(4, (Number(topicCount) || 2) + 3));
  const castProbeNames = [
    ...characterNames,
    ...characters.flatMap((ch) => [...(ch.aliases || []), ...(ch.terms || [])])
  ];
  const rawSelectedEngines = !control.disableStoryEngines && typeof library.selectStoryEnginesForTopics === "function"
    ? library.selectStoryEnginesForTopics(seriesName, {
        count: Math.max(2, Number(topicCount) || 2),
        characterNames: castProbeNames
      })
    : allActiveEngines;
  const prioritizedEngines = prioritizeCrossCastStoryEngines(rawSelectedEngines, {
    characterNames: castProbeNames
  });
  const storyEngines = pickCategoryDiverseEngines(prioritizedEngines, engineSampleLimit);

  return {
    series: seriesName,
    characters,
    characterNames,
    aliasToCanonical,
    settings,
    memes,
    storyEngines,
    storyEnginesById,
    recentTopics,
    crossSeriesDrafts,
    ignoredCrossSeriesFixedCharacter: isStaleCrossSeriesFixed ? fixedCharacterName : "",
    styleBible: activeStyleBible
      ? { presetId: activeStyleBible.presetId, title: activeStyleBible.title, content: activeStyleBible.content }
      : null,
    counts: {
      character: characters.length,
      setting: settings.length,
      meme: memeRows.length,
      storyEngine: storyEngines.length
    },
    refs,
    memeCandidates: [],
    redlines,
    authorityBlock: lines.join("\n")
  };
}

function buildCreatorContextBlock(creatorContext = {}) {
  const parts = [];
  if (creatorContext.fixedCharacter) parts.push(`- 右侧固定主角设定：${creatorContext.fixedCharacter}`);
  if (creatorContext.vertical) parts.push(`- 账号垂直赛道：${creatorContext.vertical}`);
  if (creatorContext.constraints) parts.push(`- 附加创作约束：${creatorContext.constraints}`);
  if (creatorContext.targetDurationSeconds) {
    parts.push(`- 目标成片时长：约 ${creatorContext.targetDurationSeconds} 秒`);
  }
  return parts.length ? `## 【作者右侧创作宇宙约束（优先遵守）】\n${parts.join("\n")}` : "";
}

/**
 * 构建专供 Stage-2 分场台本脑（`Qwen4-35B V7 LoRA` / 本机 `Qwen3-14B`）的精简权威资料块：
 * - 与 `01-prepare-distill-bundle.mjs` 训练分布严格对齐：只注入本集蓝图/策划单/旧稿中实际涉及的角色档案
 *   （匹配数 < 2 时无损回退全量角色），避免把无关阵营的 7–8 名角色与未置顶可选梗一并塞入导致输入飙至 7300+ token、
 *   挤压本机 `llama-server` 输出窗口并诱发跨阵营串戏；
 * - 保留本集作者显式置顶的必融梗（`pinned: true`），略去仅供 Stage-1 发散选题的未置顶可选梗；
 * - 下游 `lintDirectorV7Script` 仍使用全量 `libraryBundle` 校验全部角色红线与未授权路人。
 */
export function buildStage2ScopedAuthorityBlock(
  libraryBundle,
  { activeBlueprint = "", workingTitle = "", draftInput = {}, fixedName = "" } = {}
) {
  if (!libraryBundle || !Array.isArray(libraryBundle.characters) || !libraryBundle.characters.length) {
    return libraryBundle?.authorityBlock || "";
  }

  const referenceCorpus = [
    workingTitle,
    fixedName,
    activeBlueprint,
    draftInput?.creatorContext?.fixedCharacter,
    draftInput?.creatorContext?.constraints,
    draftInput?.revisionInstruction,
    draftInput?.existingDraft?.title,
    draftInput?.existingDraft?.storyText,
    JSON.stringify(draftInput?.planState || {})
  ]
    .filter(Boolean)
    .join("\n");

  const matchedCharacters = libraryBundle.characters.filter((ch) =>
    [ch.name, ...(ch.aliases || [])].some((token) => token && referenceCorpus.includes(token))
  );
  const scopedCharacters = matchedCharacters.length >= 2 ? matchedCharacters : libraryBundle.characters;

  const lines = [];
  lines.push(`## 【本系列权威人物资料库（系列：${libraryBundle.series} · 最高事实基准，严禁违背）】`);
  for (const ch of scopedCharacters) {
    const aliasNote = ch.aliases?.length ? `（别名/昵称：${ch.aliases.join("、")}）` : "";
    lines.push(`### ${ch.name}${aliasNote}`);
    const rawFacets = Array.isArray(ch.facets) ? ch.facets : [];
    // Stage-1 已将角色切口落实进四拍蓝图；Stage-2 本地 14B 仅保留人设红线、性格称谓与外观，对齐 6144 训练窗口
    const stage2Facets = rawFacets.length > 1
      ? rawFacets.filter((f) => f.facet !== "人设本体与魔丸喜剧抓手" && f.facet !== "多元喜剧切口轮换库")
      : rawFacets;
    for (const f of (stage2Facets.length ? stage2Facets : rawFacets)) {
      lines.push(`- 【${f.facet}】${f.detail}`);
    }
  }
  if (scopedCharacters.some((ch) => ch.aliases?.length > 0)) {
    lines.push(
      `> 登记名与称谓对齐纪律：剧本动作行与台词冒号前的说话人统一写角色标准登记名（${scopedCharacters.map((ch) => `「${ch.name}」`).join("、")}），以便下游拆场、角色参考图与参考音色 100% 自动绑定；角色开口说出的台词内容里则严格使用资料卡规定的家庭称呼/昵称（如二舅、小姨、星宝、妈妈、阿狼等）。`
    );
  }
  lines.push(
    `> 反应多样化与原创情境纪律：上方资料卡用于锚定人物性格底色、称谓与 OOC 边界；构思新集时必须切入全新的日常情境与物件，收尾必须写出贴合本集道具的差异化物理微动作，严禁套用僵化陈旧的石化定格套路！`
  );

  if (Array.isArray(libraryBundle.settings) && libraryBundle.settings.length) {
    const scopedTokens = scopedCharacters.flatMap((ch) => [ch.name, ...(ch.aliases || [])]).filter(Boolean);
    const matchedSettings = matchedCharacters.length >= 2
      ? libraryBundle.settings.filter((s) =>
          scopedTokens.some((tok) => `${s.subject} ${s.detail}`.includes(tok))
        )
      : [];
    const effectiveSettings = matchedSettings.length ? matchedSettings : libraryBundle.settings;
    lines.push("\n## 【本系列常驻空间与世界设定】");
    for (const s of effectiveSettings) {
      lines.push(`- 【${s.subject} · ${s.facet}】${s.detail}`);
    }
  }

  const pinnedMemes = (libraryBundle.memes || []).filter((m) => m.pinned);
  if (pinnedMemes.length) {
    lines.push("\n## 【本集作者置顶必融系列梗】");
    for (const m of pinnedMemes) {
      lines.push(`- 「${m.subject}」${m.scene ? `（适用场景：${m.scene}）` : ""}：${m.detail}`);
    }
  }

  const activeStyleBible = libraryBundle.styleBible;
  if (activeStyleBible?.content && activeStyleBible.presetId !== "comedy-contrast-45ep") {
    lines.push(`\n## 【系列自定义风格圣经：${activeStyleBible.title}】\n${String(activeStyleBible.content).slice(0, 700)}`);
  }

  const creatorBlock = buildCreatorContextBlock(draftInput?.creatorContext || {});
  if (creatorBlock) {
    lines.push(`\n${creatorBlock}`);
  }

  return lines.join("\n");
}

/**
 * 从 `library.sqlite` 人物卡文本动态提炼可机器核验的硬红线（台词字数上限、唯独某人抱得动、坚称没胖禁承重梗、禁用口头禅）。
 */
export function extractLibraryRedlines(characters = []) {
  const speechMaxChars = new Map();
  const exclusiveCarriers = [];
  const noFatShamingSubjects = [];
  const forbiddenPhrases = [];

  for (const ch of characters) {
    const joined = ch.facets.map((f) => f.detail).join("\n");

    const lenMatch =
      /(?:台词控制在|说话控制在|只说|不超过)\s*(?:\d+\s*[-~～至到]\s*)?(\d+)\s*字(?:以内)?[^\n。；]{0,12}(?:幼崽|短句)/u.exec(joined)
      || /(\d+)\s*[-~～至到]\s*(\d+)\s*字(?:幼崽|直白|极简|奶音)?短句/u.exec(joined);
    if (lenMatch) {
      const upper = Number(lenMatch[2] || lenMatch[1]);
      if (Number.isFinite(upper) && upper >= 3 && upper <= 25) {
        // 允许单句微幅呼吸（如「妈妈，门堵住了，芝麻酥不让！」），硬拦截超长成人分析句
        speechMaxChars.set(ch.name, Math.max(upper + 8, Math.round(upper * 1.8)));
      }
    }

    if (/坚称(?:自己|猫|芝麻酥)?(?:没胖|不胖)|不是\s*200\s*斤|绝不承认胖/u.test(joined)) {
      noFatShamingSubjects.push(ch.name);
    }

    const carryMatch = /别人抱不动[，,、\s]*(?:唯独|只有)(?:在)?([^\s，,。；;！!（）()“”"'面前]+)(?:面前)?(?:抱得动|乖巧轻盈)/u.exec(joined);
    if (carryMatch) {
      exclusiveCarriers.push({
        subject: ch.name,
        allowedCarrier: carryMatch[1].trim()
      });
    }

    const forbidRegex = /(?:绝不说|严禁说|禁止出现|不许说)[“「『"]([^”」』"\n]{1,24})[”」』"]/gu;
    let m;
    while ((m = forbidRegex.exec(joined)) !== null) {
      const phrase = m[1].trim();
      if (phrase) forbiddenPhrases.push({ character: ch.name, phrase });
    }
  }

  return {
    speechMaxChars,
    exclusiveCarriers,
    noFatShamingSubjects,
    forbiddenPhrases
  };
}

function resolveCanonicalTopicLead(title, libraryBundle) {
  const rawLead = String(title || "").split(/[：:]/u)[0].trim();
  if (!rawLead) return "";
  const map = libraryBundle?.aliasToCanonical;
  if (map instanceof Map && map.has(rawLead)) {
    return map.get(rawLead);
  }
  return rawLead;
}

function directionExplicitlyMentionsCharacter(dirText, canonicalName, libraryBundle) {
  if (!dirText || !canonicalName) return false;
  const charEntry = (libraryBundle?.characters || []).find((c) => c.name === canonicalName);
  const tokens = [canonicalName, ...(charEntry?.aliases || [])].filter(Boolean);
  return tokens.some((tok) => dirText.includes(tok));
}

function detectConsecutiveRecentTopicLead(recentTopics = [], libraryBundle = null) {
  if (!Array.isArray(recentTopics) || recentTopics.length < 2) return "";
  const lead0 = resolveCanonicalTopicLead(recentTopics[0]?.title, libraryBundle);
  const lead1 = resolveCanonicalTopicLead(recentTopics[1]?.title, libraryBundle);
  if (!lead0 || lead0 !== lead1) return "";
  const castNames = libraryBundle?.characterNames || [];
  if (castNames.length >= 3 && !castNames.includes(lead0)) return "";
  return lead0;
}

const SCENE_HEADING_LINE_RE = /^\s*(?:\*\*)?(\d+)[　\s]+(内|外|内外)[　\s]+(.+?)(?:\*\*)?\s*$/u;
const DIALOGUE_LINE_RE = /^\s*[>＞]\s*([^：:\n]{1,32})[：:]\s*(.+?)\s*$/u;
const BARE_REGISTERED_DIALOGUE_RE = /^(?:\*\*|[-•]\s*)?([^：:*\s]{1,20})(?:\*\*)?[：:]\s*(.+?)\s*$/u;
const QUOTED_SPAN_SPLIT_RE = /(「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*")/gu;

function buildNarrativeSelfAliasPairs(aliasToCanonical) {
  const pairs = [];
  if (!(aliasToCanonical instanceof Map)) return pairs;
  for (const [alias, canonical] of aliasToCanonical.entries()) {
    const a = String(alias || "").trim();
    const c = String(canonical || "").trim();
    if (!a || !c || a === c || a.length < 2) continue;
    // 仅替换带角色本名核心字的旁白自称别名（如「星宝」「小星」→「星」），绝不碰「二舅」「小姨」「妈妈」等关系词
    if (a.includes(c) && /^(?:小|阿)?[\p{Script=Han}A-Za-z0-9]+(?:宝|酱)?$/u.test(a) && !/姐|哥|叔|舅|姨|妈|爸|爷|奶/u.test(a)) {
      pairs.push([a, c]);
    }
  }
  return pairs.sort((x, y) => y[0].length - x[0].length);
}

function normalizeActionLineAliases(line, selfAliasPairs) {
  if (!selfAliasPairs.length) return line;
  return String(line)
    .split(QUOTED_SPAN_SPLIT_RE)
    .map((segment, idx) => {
      // 奇数下标是引号内的嵌入字词/台词引用，原字不动
      if (idx % 2 === 1) return segment;
      let out = segment;
      for (const [alias, canonical] of selfAliasPairs) {
        if (out.includes(alias)) out = out.replaceAll(alias, canonical);
      }
      return out;
    })
    .join("");
}

export function parseDirectorV7Screenplay(rawText, { aliasToCanonical = new Map(), targetDurationSeconds = 0 } = {}) {
  const selfAliasPairs = buildNarrativeSelfAliasPairs(aliasToCanonical);
  let cleaned = String(rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/giu, "")
    .replace(/^```(?:markdown|text|md)?\s*/iu, "")
    .replace(/\s*```\s*$/iu, "")
    .trim();

  // 若模型在第一场前多吐了一行《标题》，剥离到第一个标准场号头（若存在场号头）
  const lines = cleaned.split(/\r?\n/u);
  const firstSceneIdx = lines.findIndex((line) => SCENE_HEADING_LINE_RE.test(line));
  if (firstSceneIdx > 0 && firstSceneIdx <= 3) {
    cleaned = lines.slice(firstSceneIdx).join("\n").trim();
  }

  const normalizedLines = [];
  const scenes = [];
  const sceneBlocks = [];
  const dialogueLines = [];
  let maxEndSec = 0;
  let currentBlock = null;

  for (const rawLine of cleaned.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (normalizedLines.length && normalizedLines[normalizedLines.length - 1] !== "") {
        normalizedLines.push("");
      }
      continue;
    }
    const headingMatch = SCENE_HEADING_LINE_RE.exec(trimmed);
    if (headingMatch) {
      const plainHeading = trimmed.replace(/^\*\*|\*\*$/gu, "").trim();
      const secMatch = /[（(]\s*(\d+)\s*[-–—~～至]\s*(\d+)\s*秒\s*[）)]/u.exec(plainHeading);
      let startSec = NaN;
      let endSec = NaN;
      if (secMatch) {
        startSec = Number(secMatch[1]);
        endSec = Number(secMatch[2]);
        if (Number.isFinite(endSec) && endSec > maxEndSec) maxEndSec = endSec;
      }
      const tailTokens = headingMatch[3]
        .replace(/[（(][^）)]*[）)]/gu, "")
        .trim()
        .split(/[　\s]+/u)
        .filter(Boolean);
      const location = tailTokens[0] || "";
      const timeOfDay = tailTokens[1] || "";
      const formattedHeading = `**${plainHeading}**`;
      scenes.push(plainHeading);
      currentBlock = {
        sceneNumber: Number(headingMatch[1]) || scenes.length,
        intExt: headingMatch[2] || "",
        location,
        timeOfDay,
        startSec,
        endSec,
        heading: plainHeading,
        actionLines: [],
        dialogueLines: []
      };
      sceneBlocks.push(currentBlock);
      normalizedLines.push(formattedHeading);
      continue;
    }

    let dlgMatch = DIALOGUE_LINE_RE.exec(trimmed);
    let isBareRegisteredDialogue = false;
    if (!dlgMatch && aliasToCanonical.size > 0) {
      const bareMatch = BARE_REGISTERED_DIALOGUE_RE.exec(trimmed);
      if (bareMatch && aliasToCanonical.has(bareMatch[1].trim())) {
        dlgMatch = bareMatch;
        isBareRegisteredDialogue = true;
      }
    }
    if (dlgMatch) {
      const rawSpeaker = dlgMatch[1].replace(/^\*\*|\*\*$/gu, "").trim();
      const speaker = aliasToCanonical.get(rawSpeaker) || rawSpeaker;
      // 剥除行尾或行首偶发的舞台括号提示，保证台词纯净可配音
      let cleanLine = dlgMatch[2]
        .replace(/^\s*[（(][^）)]{1,24}[）)]\s*/u, "")
        .replace(/\s*[（(][^）)]{1,24}[）)]\s*$/u, "")
        .trim();
      if (isBareRegisteredDialogue) {
        const unwrapped = /^(?:「([^」]+)」|『([^』]+)』|“([^”]+)”|"([^"]+)")$/u.exec(cleanLine);
        if (unwrapped) {
          cleanLine = (unwrapped[1] || unwrapped[2] || unwrapped[3] || unwrapped[4] || cleanLine).trim();
        }
      }
      if (speaker && cleanLine) {
        const dlgEntry = { speaker, line: cleanLine };
        dialogueLines.push(dlgEntry);
        if (currentBlock) currentBlock.dialogueLines.push(dlgEntry);
        normalizedLines.push(`> ${speaker}：${cleanLine}`);
        continue;
      }
    }

    const normalizedAction = normalizeActionLineAliases(trimmed, selfAliasPairs);
    if (currentBlock) currentBlock.actionLines.push(normalizedAction);
    normalizedLines.push(normalizedAction);
  }

  const storyText = normalizeStoryText(normalizedLines.join("\n"));
  const fallbackSeconds = Number(targetDurationSeconds) >= 15
    ? Math.round(Number(targetDurationSeconds))
    : Math.min(150, Math.max(45, Math.round(storyTextLength(storyText) / 18)));
  const estimatedSeconds = Math.min(300, Math.max(10, maxEndSec >= 20 ? maxEndSec : fallbackSeconds));

  return {
    storyText,
    scenes,
    sceneBlocks,
    dialogueLines,
    estimatedSeconds
  };
}

export function renderScreenplayAsProse(storyText) {
  const blocks = [];
  for (const line of String(storyText || "").split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (SCENE_HEADING_LINE_RE.test(trimmed)) continue;
    const dlg = DIALOGUE_LINE_RE.exec(trimmed);
    if (dlg) {
      blocks.push(`${dlg[1].trim()}说：「${dlg[2].trim()}」`);
    } else {
      blocks.push(trimmed);
    }
  }
  return normalizeStoryText(blocks.join("\n\n"));
}

const FULL_BODY_PETRIFICATION_CLICHE_RE = /(?:全身(?:瞬间)?(?:变灰|灰白)?石化|变灰石化|灰白石化|化作(?:灰白)?石像|变成(?:灰白)?石像)/u;
const LEAVE_CARRIER_PROHIBITION_TROPE_RE = /(?:不准|不许|不能|禁止|严禁|不离)[^。；\n]{0,10}(?:离开|下|迈出|踏出|跨出|走出|离)(?:这张|这把|这块|这片|这个|这间|这条|脚下)?[\p{Script=Han}]{1,6}/u;
const CARRY_BOUNDARY_OBJECT_TROPE_RE = /(?:绑在|贴在|粘在|顶在|扣住|抱住|剪成|裁开|带着|搬着|背着|搬椅|带椅|带毯|连人带)/u;

export const HIGH_SALIENCE_COMEDY_MOTIFS = Object.freeze([
  Object.freeze({
    id: "abundance_revival",
    label: "丰饶不死/自愈复活冒绿光绿花",
    pattern: /(?:丰饶|不死(?:之身|体质|被动)|自愈(?:绿光|绿花|被动|复活|试毒)|冒(?:出)?(?:小)?绿花|复活绿(?:花|光))/u
  }),
  Object.freeze({
    id: "clockwork_windup",
    label: "拧后背发条/发条超速暴走",
    pattern: /(?:拧(?:满|动|两圈|紧|到底)?[^。，\n]{0,6}发条|后背[^。，\n]{0,6}发条|发条[^。，\n]{0,8}(?:暴走|狂奔|弹射|停转|满弦|拧到底))/u
  }),
  Object.freeze({
    id: "spirit_whisper",
    label: "言灵「听我说」强制吐真话",
    pattern: /(?:言灵|听我说[，,：:、])/u
  }),
  Object.freeze({
    id: "trashcan_rummage",
    label: "翻垃圾桶/钻废纸箱寻宝",
    pattern: /(?:翻(?:开|出)?[^。，\n]{0,6}(?:垃圾桶|废纸箱|快递大?纸箱)|钻[^。，\n]{0,6}(?:垃圾桶|废纸箱|快递大?纸箱)|垃圾桶[^。，\n]{0,8}(?:金色传说|寻宝|本能))/u
  }),
  Object.freeze({
    id: "gacha_pity_pull",
    label: "抽卡歪小保底/氪648玄学",
    pattern: /(?:小保底|大保底|十连(?:抽|全歪)?|氪(?:金|一单)?\s*648|6480|抽卡(?:连歪|必歪|玄学|出金))/u
  }),
  Object.freeze({
    id: "archaic_slash_literal",
    label: "把砍一刀/清体力当真剑除魔砍设备",
    pattern: /(?:砍一刀|清体力[^。\n]{0,45}(?:除魔|暗杀|真砍|劈|平板|手机))/u
  }),
  Object.freeze({
    id: "antler_snag_rack",
    label: "巨型鹿角卡门框或当挂架",
    pattern: /鹿角[^。，\n]{0,10}(?:卡住|卡门|挂满|衣架|晾衣|挂架)/u
  }),
  Object.freeze({
    id: "oven_defrost",
    label: "塞进烤炉/烤箱解冻烘烤",
    pattern: /(?:塞进|推进|放进)[^。，\n]{0,8}(?:面包)?烤(?:炉|箱)[^。\n]{0,12}(?:解冻|烤焦|刷黄油)/u
  }),
  Object.freeze({
    id: "totem_projection",
    label: "黑曜石图腾阵误投屏真心话",
    pattern: /(?:图腾(?:大)?阵|黑曜石(?:大阵|柱)|占卜阵)[^。\n]{0,18}(?:投屏|发光大字|乱码|真心话)/u
  }),
  Object.freeze({
    id: "maid_switch_dial",
    label: "偷拨机械女仆背后模式旋钮/开关",
    pattern: /(?:螺丝刀|偷拨|偷拧)[^。\n]{0,14}(?:模式旋钮|背后开关|定时开关|检修盖)/u
  }),
  Object.freeze({
    id: "weight_scale_crush",
    label: "体重秤/电子秤称重压裂爆表",
    pattern: /(?:电子秤|体重秤|台秤)[^。\n]{0,14}(?:裂|爆表|碎|弹簧|超重)/u
  }),
  Object.freeze({
    id: "steam_eyemask_cat",
    label: "发热/蒸汽眼罩粘猫毛",
    pattern: /(?:发热眼罩|蒸汽眼罩)/u
  }),
  Object.freeze({
    id: "face_id_pillow",
    label: "防沉迷人脸识别刷脸乌龙",
    pattern: /(?:人脸识别|未成年防沉迷)[^。\n]{0,16}(?:刷脸|抱枕)/u
  })
]);

export function detectActiveMotifCooldowns({
  recentTopics = [],
  collectedTopics = [],
  direction = "",
  recentWindow = 8
} = {}) {
  const dirText = String(direction || "");
  const recentSlice = (Array.isArray(recentTopics) ? recentTopics : []).slice(0, Math.max(1, recentWindow));
  const batchSlice = Array.isArray(collectedTopics) ? collectedTopics : [];
  const active = [];
  for (const motif of HIGH_SALIENCE_COMEDY_MOTIFS) {
    if (dirText && motif.pattern.test(dirText)) continue;
    let sourceTitle = "";
    let fromSameBatch = false;
    for (const item of batchSlice) {
      const probe = `${item?.title || ""} ${item?.tagline || ""} ${item?.openingHook || ""} ${item?.coreConflict || ""} ${item?.escalationSecond || ""} ${item?.endingTwist || ""}`;
      if (motif.pattern.test(probe)) {
        sourceTitle = item?.title || "同批候选";
        fromSameBatch = true;
        break;
      }
    }
    if (!sourceTitle) {
      for (const item of recentSlice) {
        const probe = `${item?.title || ""} ${item?.tagline || ""}`;
        if (motif.pattern.test(probe)) {
          sourceTitle = item?.title || "近期旧集";
          break;
        }
      }
    }
    if (sourceTitle) {
      active.push({ ...motif, sourceTitle, fromSameBatch });
    }
  }
  return active;
}

const SNACK_HOARDING_CLUSTER_RE =
  /(?:瑞士卷|蛋糕|曲奇|饼干|冰棍|冰淇淋|甜筒|雪媚娘|布丁|果冻|巧克力|糖果|棒棒糖|甜点|点心|甜食|冰品|零食|零嘴)[\s\S]{0,45}(?:偷吃|偷拿|偷藏|独吞|独占|私藏|藏在|藏进|塞进|躲在|扣光|没收|禁甜|不准吃)|(?:偷吃|偷拿|偷藏|独吞|独占|私藏|禁甜|不准吃)[\s\S]{0,32}(?:瑞士卷|蛋糕|曲奇|饼干|冰棍|冰淇淋|甜筒|雪媚娘|布丁|果冻|巧克力|糖果|棒棒糖|甜点|点心|甜食|冰品|零食|零嘴)/u;
const AUTHOR_FOOD_DIRECTION_RE =
  /(?:吃|喝|甜|蛋糕|饼干|曲奇|冰|糖|零食|点心|果|茶|奶|餐|厨|烤|煮|饭|菜|汤)/u;

export function detectSnackClusterSaturation({
  recentTopics = [],
  collectedTopics = [],
  direction = "",
  recentWindow = 6
} = {}) {
  const dirText = String(direction || "").trim();
  if (dirText && AUTHOR_FOOD_DIRECTION_RE.test(dirText)) {
    return { recentSaturated: false, batchHasSnack: false, recentTitles: [], batchTitle: "" };
  }
  const recentTitles = [];
  for (const item of (Array.isArray(recentTopics) ? recentTopics : []).slice(0, Math.max(1, recentWindow))) {
    const probe = `${item?.title || ""} ${item?.tagline || ""}`;
    if (SNACK_HOARDING_CLUSTER_RE.test(probe)) {
      recentTitles.push(item?.title || "近期旧集");
    }
  }
  let batchTitle = "";
  for (const item of Array.isArray(collectedTopics) ? collectedTopics : []) {
    const probe = `${item?.title || ""} ${item?.tagline || ""} ${item?.openingHook || ""} ${item?.coreConflict || ""}`;
    if (SNACK_HOARDING_CLUSTER_RE.test(probe)) {
      batchTitle = item?.title || "同批候选";
      break;
    }
  }
  return {
    recentSaturated: recentTitles.length >= 2,
    batchHasSnack: Boolean(batchTitle),
    recentTitles,
    batchTitle
  };
}

export function buildRecentMotifCooldownPrompt({ recentTopics = [], direction = "", recentWindow = 8 } = {}) {
  const active = detectActiveMotifCooldowns({ recentTopics, direction, recentWindow });
  const snackState = detectSnackClusterSaturation({ recentTopics, direction, recentWindow: 6 });
  const sections = [];
  if (active.length) {
    const items = active.map((m) => `「${m.label}」（近期《${m.sourceTitle}》已用）`).join("、");
    sections.push(
      `## 【近期特征梗自动冷却锁（最高避重红线：以下梗最近 ${recentWindow} 条内刚用过，本轮严禁再次出现，连作配菜过场也不行！）】\n- 冷却停用清单：${items}\n- 请直接切换到各角色资料卡里完全不同的其他喜剧切口（如职业脑回路、日常护短双标、带娃家务错位、私密小癖好防抓包、数码/机械盲区等）构思全新故事！`
    );
  }
  if (snackState.recentSaturated) {
    sections.push(
      `## 【近期「偷吃/私藏甜食零嘴」母题饱和熔断锁（强制切换非零食生活赛道！）】\n- 近期已连续多条（${snackState.recentTitles.slice(0, 3).map((t) => `《${t}》`).join("、")}）围绕「偷吃/独吞甜食冰品防抓包」展开，该母题已严重饱和！\n- 本轮所有选题一律严禁再以偷吃、私藏或争夺任何甜食、饼干、冰品、零嘴作为核心冲突！请彻底跳出餐厨零食，直接切入「生活指令/作息规矩悖论」「圈层行话与日常语境跨服鸡同鸭讲」「单一非食物现代器物的离谱错用」「委托代办/传话接力回旋镖」或「玄关/阳台/书房/户外顺手乌龙」构思全新故事！`
    );
  }
  return sections.join("\n\n");
}

export function lintDirectorV7ConceptRedlines({
  text = "",
  endingText = "",
  title = "",
  authorizedText = "",
  recentTopics = [],
  collectedTopics = [],
  recentWindow = 8,
  path = "/topics",
  subjectLabel = "选题"
} = {}) {
  const issues = [];
  const fullText = `${title || ""} ${text || ""} ${endingText || ""}`.trim();
  const dirText = String(authorizedText || "");
  const titleTag = title ? `《${title}》` : "";
  const push = (code, reason) => issues.push({ code, path, reason });

  const activeCooldownMotifs = detectActiveMotifCooldowns({
    recentTopics,
    collectedTopics,
    direction: dirText,
    recentWindow
  });
  for (const cd of activeCooldownMotifs) {
    if (cd.pattern.test(fullText)) {
      push(
        "DIRECTOR_V7_TOPIC_MOTIF_COOLDOWN",
        cd.fromSameBatch
          ? `同批次另一条候选《${cd.sourceTitle}》已使用特征梗「${cd.label}」，${subjectLabel}${titleTag}严禁重复使用该梗，须切换到角色其他喜剧切口`
          : `特征梗「${cd.label}」在近期《${cd.sourceTitle}》中刚使用过、当前处于 ${recentWindow} 集防腻冷却期；${subjectLabel}${titleTag}严禁再次使用（连顺带提及也不行），请切换到该角色的其他日常反差切口`
      );
    }
  }
  const matchedSalientMotifs = HIGH_SALIENCE_COMEDY_MOTIFS.filter(
    (m) => m.pattern.test(fullText) && !(dirText && m.pattern.test(dirText))
  );
  if (matchedSalientMotifs.length >= 2) {
    push(
      "DIRECTOR_V7_TOPIC_DOUBLE_GIMMICK_STUFFING",
      `${subjectLabel}${titleTag}在单集 80 秒内同时叠塞了「${matchedSalientMotifs[0].label}」与「${matchedSalientMotifs[1].label}」两个重型特征梗，违反单核递进原则；请只保留 1 个核心切口打透，彻底删掉硬塞的第二个梗`
    );
  }

  if (
    /(?:^|[\s\n，。；、！？：:「『“">（(])(?:平板提示|手机提示|系统提示|游戏提示|电子音|系统播报|弹窗提示)[：:]/u.test(fullText)
    && !/(?:平板提示|手机提示|系统提示|电子音)/u.test(dirText)
  ) {
    push(
      "DIRECTOR_V7_TOPIC_INANIMATE_SPEAKER",
      `${subjectLabel}${titleTag}把平板/手机/系统提示音写成了对话角色；戏剧交锋必须发生在活人角色之间，严禁对着设备弹窗演独角戏`
    );
  }
  if (PSEUDO_LOGIC_STITCHING_TOPIC_RE.test(fullText) && !PSEUDO_LOGIC_STITCHING_TOPIC_RE.test(dirText)) {
    push(
      "DIRECTOR_V7_TOPIC_PSEUDO_LOGIC_STITCHING",
      `${subjectLabel}${titleTag}编造了缺乏日常常识与原著依据的伪科学/伪物理搭桥机关（如拔数据线贴手腕吸毒、全息代码改重力、焊涡轮/电磁牵引）；请改为三岁小孩 3 秒能懂的朴素直球真因果`
    );
  }
  const endingProbe = String(endingText || "");
  if (endingProbe && BLAND_CHORE_PUNISHMENT_ENDING_RE.test(endingProbe) && !BLAND_CHORE_PUNISHMENT_ENDING_RE.test(dirText)) {
    push(
      "DIRECTOR_V7_TOPIC_BLAND_CHORE_ENDING",
      `${subjectLabel}${titleTag}收尾落入了「递海绵/抹布罚去刷碗刷盘子拖地」这类平淡三次元家务管教套路，缺乏魔丸二次元喜剧杀伤力；请改为顺着荒唐借口加倍当真反坑、倒打一耙冷面嫌弃或将计就计把苦果全塞回始作俑者怀里的生猛回旋镖`
    );
  }

  const snackProbe = `${title || ""} ${text || ""}`.trim();
  if (SNACK_HOARDING_CLUSTER_RE.test(snackProbe)) {
    const snackState = detectSnackClusterSaturation({
      recentTopics,
      collectedTopics,
      direction: dirText,
      recentWindow: 6
    });
    if (snackState.batchHasSnack) {
      push(
        "DIRECTOR_V7_TOPIC_SNACK_CLUSTER_COOLDOWN",
        `同批次另一条候选《${snackState.batchTitle}》已使用「偷吃/私藏甜食零嘴」母题，${subjectLabel}${titleTag}严禁再次扎堆餐厨零食，须切换到作息悖论、行话跨服误解、非食物器物错用或玄关户外日常乌龙`
      );
    } else if (snackState.recentSaturated) {
      push(
        "DIRECTOR_V7_TOPIC_SNACK_CLUSTER_COOLDOWN",
        `近期已连续多条（${snackState.recentTitles.slice(0, 2).map((t) => `《${t}》`).join("、")}）使用「偷吃/私藏甜食零嘴」母题，当前处于防同质化熔断期；${subjectLabel}${titleTag}严禁再写偷吃藏零嘴，请切换到非食物日常器物错用、生活指令悖论、行话跨服误解或玄关阳台事故`
      );
    }
  }

  return issues;
}

function hasLeaveCarrierLoopholeTrope(text) {
  const s = String(text || "");
  return LEAVE_CARRIER_PROHIBITION_TROPE_RE.test(s) && CARRY_BOUNDARY_OBJECT_TROPE_RE.test(s);
}

function extractIllustrativeCardQuotes(libraryBundle, creatorContext = {}) {
  const quotes = new Set();
  const sources = [
    ...(libraryBundle?.characters || []).flatMap((ch) => (ch.facets || []).map((f) => f.detail)),
    String(creatorContext?.fixedCharacter || "")
  ];
  const quoteRe = /[「『“"]([^」』”"\n]{6,22})[」』”"]/gu;
  for (const src of sources) {
    quoteRe.lastIndex = 0;
    let m;
    while ((m = quoteRe.exec(String(src || ""))) !== null) {
      const q = m[1].replace(/[….\s]+/gu, "").trim();
      if (q.length >= 6) {
        quotes.add(normalizeCorpusDialogueKey(q));
      }
    }
  }
  return quotes;
}

/**
 * 核验 Stage-1 新生成的候选选题是否触发：
 * 1) 「全身石化 / 全身变灰石化」高频审美疲劳收尾套路，或同一批次连续多条均以「石化」收尾；
 * 2) 与近期历史选题（`recentTopics` 标题+机制摘要）或人物卡历史旧例发生「禁止离开某载体→带着载体移动」等同构换皮撞车；
 * 3) 直接把人物卡中的示例台词原句（>=6字，如「桑多涅，你出来一下」）照抄进新选题包袱。
 * 若作者在 `direction` 中显式点名要求该设定，则尊重作者意图放行。
 */
export function lintDirectorV7TopicCandidate(
  candidate,
  {
    recentTopics = [],
    collectedTopics = [],
    libraryBundle = null,
    creatorContext = {},
    direction = ""
  } = {}
) {
  const issues = [];
  const push = (code, reason) => issues.push({ code, path: "/topics", reason });
  const dirText = String(direction || "");
  const dirNorm = normalizeCorpusDialogueKey(dirText);

  const fullText = [
    candidate?.title,
    candidate?.tagline,
    candidate?.openingHook,
    candidate?.coreConflict,
    candidate?.escalationSecond,
    candidate?.endingTwist,
    candidate?.rawBlueprint
  ]
    .filter(Boolean)
    .join("\n");

  // 1) 零容忍拦截「全身石化 / 全身变灰石化」老套路，且同批次最多允许 1 条普通「石化」反应
  if (FULL_BODY_PETRIFICATION_CLICHE_RE.test(fullText) && !FULL_BODY_PETRIFICATION_CLICHE_RE.test(dirText)) {
    push(
      "DIRECTOR_V7_TOPIC_PETRIFICATION_CLICHE",
      `选题《${candidate?.title || ""}》使用了高频陈旧套路「全身石化/变灰石化」；请改用贴合当下道具与角色性格的鲜活物理微动作定格（如手悬半空、默默关门、收走道具、勺子滑落等）`
    );
  } else if (
    /石化/u.test(String(candidate?.endingTwist || ""))
    && !/石化/u.test(dirText)
    && collectedTopics.some((prev) => /石化/u.test(String(prev?.endingTwist || "")))
  ) {
    push(
      "DIRECTOR_V7_TOPIC_DUPLICATE_PETRIFICATION_ENDING",
      `同批次已有其他选题使用「石化」反应收尾，选题《${candidate?.title || ""}》不得再次重复「石化」定格，须换用截然不同的喜剧收尾动作`
    );
  }

  // 2) 拦截「不准离开脚下/身下某物 → 把该物绑身上/带着移动」同构换皮（椅子换圆地毯/坐垫等）
  const crossSeriesDrafts = Array.isArray(libraryBundle?.crossSeriesDrafts) ? libraryBundle.crossSeriesDrafts : [];
  const effectiveCreatorContext = libraryBundle?.ignoredCrossSeriesFixedCharacter
    ? { ...creatorContext, fixedCharacter: "" }
    : creatorContext;
  const priorHistoryTexts = [
    ...recentTopics.map((t) => `${t?.title || ""} ${t?.tagline || ""}`),
    ...crossSeriesDrafts.map((t) => `${t?.title || ""} ${t?.tagline || ""}`),
    ...collectedTopics.map((t) => `${t?.title || ""} ${t?.tagline || ""} ${t?.openingHook || ""} ${t?.endingTwist || ""}`),
    ...(libraryBundle?.characters || []).flatMap((ch) => (ch.facets || []).map((f) => f.detail)),
    String(effectiveCreatorContext?.fixedCharacter || "")
  ];
  if (
    hasLeaveCarrierLoopholeTrope(fullText)
    && !hasLeaveCarrierLoopholeTrope(dirText)
    && priorHistoryTexts.some((txt) => hasLeaveCarrierLoopholeTrope(txt))
  ) {
    push(
      "DIRECTOR_V7_TOPIC_MECHANISM_CLONE",
      `选题《${candidate?.title || ""}》复刻了已拍旧例的「禁止离开某载体（椅子/地毯/垫子）→带着载体移动钻字面漏洞」同构换皮套路；请彻底换一个全新的日常冲突切口`
    );
  }

  // 2b/2c) 拦截近期 8 条内已用过的「高辨识度特征梗/奇观技能」连发、单集双大梗、死物说话人、伪逻辑缝合与家务软收尾
  for (const issue of lintDirectorV7ConceptRedlines({
    text: fullText,
    endingText: `${candidate?.endingTwist || ""}`,
    title: candidate?.title || "",
    authorizedText: dirText,
    recentTopics,
    collectedTopics,
    path: "/topics",
    subjectLabel: "选题"
  })) {
    issues.push(issue);
  }

  // 3) 拦截与近期选题核心机制高重合（同一主角 + 核心机制 4-gram 重合率过高）
  const candLead = String(candidate?.title || "").split(/[：:]/u)[0].trim();
  const candMechNorm = normalizeCorpusDialogueKey(`${candidate?.tagline || ""} ${candidate?.coreConflict || ""}`);
  if (candMechNorm.length >= 20) {
    const candGrams = new Set();
    for (let i = 0; i <= candMechNorm.length - 4; i += 1) {
      candGrams.add(candMechNorm.slice(i, i + 4));
    }
    for (const prev of [...recentTopics.slice(0, 16), ...crossSeriesDrafts.slice(0, 12), ...collectedTopics]) {
      const prevLead = String(prev?.title || "").split(/[：:]/u)[0].trim();
      const prevNorm = normalizeCorpusDialogueKey(prev?.tagline || "");
      if (prevNorm.length < 16) continue;
      let hitCount = 0;
      let totalPrevGrams = 0;
      for (let i = 0; i <= prevNorm.length - 4; i += 1) {
        totalPrevGrams += 1;
        if (candGrams.has(prevNorm.slice(i, i + 4))) hitCount += 1;
      }
      const overlapRatio = totalPrevGrams > 0 ? hitCount / totalPrevGrams : 0;
      const threshold = candLead && prevLead && candLead === prevLead ? 0.28 : 0.38;
      if (overlapRatio >= threshold) {
        const seriesPrefix = prev?.series ? `跨系列已出稿《${prev.title || ""}》（${prev.series}）` : `近期已出选题《${prev?.title || ""}》`;
        push(
          "DIRECTOR_V7_TOPIC_MECHANISM_CLONE",
          `选题《${candidate?.title || ""}》的核心机制与${seriesPrefix}高度雷同（重合度 ${(overlapRatio * 100).toFixed(0)}%），请更换完全不同的生活物件与错位因果`
        );
        break;
      }
    }
  }

  // 4) 拦截直接照抄人物资料卡中的历史单集示例台词（>=6字，如「桑多涅，你出来一下」）作收尾包袱
  const cardQuotes = extractIllustrativeCardQuotes(libraryBundle, effectiveCreatorContext);
  if (cardQuotes.size > 0) {
    const candQuotesRe = /[「『“"]([^」』”"\n]{6,24})[」』”"]/gu;
    let qm;
    while ((qm = candQuotesRe.exec(fullText)) !== null) {
      const qNorm = normalizeCorpusDialogueKey(qm[1]);
      if (qNorm.length >= 6 && cardQuotes.has(qNorm) && !(dirNorm && dirNorm.includes(qNorm))) {
        push(
          "DIRECTOR_V7_TOPIC_CARD_QUOTE_REPLAY",
          `选题《${candidate?.title || ""}》直接照抄了人物资料卡里的往期旧集示例台词「${qm[1]}」；请结合本集全新情境构思原创收尾互动`
        );
        break;
      }
    }
  }

  // 4b) 拦截给短句/幼崽角色塞入超过资料库单句字数红线的引述长台词或禁用词（防下游 Stage-2 照搬死锁）
  const quoteRedlineIssues = findBlueprintQuoteRedlineIssues(fullText, {
    libraryBundle,
    authorizedText: dirText,
    subjectLabel: `选题《${candidate?.title || ""}》`
  });
  for (const qIssue of quoteRedlineIssues) {
    push(qIssue.code, qIssue.reason);
  }

  // 5) 未锁定固定主角且作者未在方向里点名该角色时，禁止同批次标题主角扎堆同一人、禁止连续三集连庄同一标题主角
  const fixedLead = extractFixedCharacterName(effectiveCreatorContext?.fixedCharacter);
  const castNames = libraryBundle?.characterNames || [];
  const candCanonicalLead = resolveCanonicalTopicLead(candidate?.title, libraryBundle);
  if (
    !fixedLead
    && castNames.length >= 3
    && candCanonicalLead
    && !directionExplicitlyMentionsCharacter(dirText, candCanonicalLead, libraryBundle)
  ) {
    if (
      collectedTopics.length < castNames.length
      && collectedTopics.some((prev) => resolveCanonicalTopicLead(prev?.title, libraryBundle) === candCanonicalLead)
    ) {
      push(
        "DIRECTOR_V7_TOPIC_DUPLICATE_BATCH_LEAD",
        `同批次未锁定固定主角时，已有候选以「${candCanonicalLead}」为标题主视角，选题《${candidate?.title || ""}》须切换班底其他角色担任核心视角/喜剧靶心`
      );
    }
    const streakLead = detectConsecutiveRecentTopicLead(recentTopics, libraryBundle);
    if (streakLead && streakLead === candCanonicalLead) {
      push(
        "DIRECTOR_V7_TOPIC_CONSECUTIVE_LEAD_STREAK",
        `近期已连续两集以「${candCanonicalLead}」为标题主视角，未锁定固定主角时选题《${candidate?.title || ""}》须轮换班底其他角色主导喜剧冲突（允许「${candCanonicalLead}」作为配角正常互动或反杀）`
      );
    }
  }

  return issues;
}

const BLUEPRINT_QUOTED_CLAUSE_RE = /[『「“"]([^』」”"\n]{3,42})[』」”"]/gu;
const PROHIBITION_CARRIER_RE = /(?:绝对)?(?:不准|不许|禁止|严禁|不能)\s*(?:擅自|随便|偷偷)?(?:离开|下|走出|迈出|跨出|踏出|出|碰|动|吃|打开|掀开|拆掉|拆|摘掉|摘|拿走|拿)(?:这张|这把|这个|这间|这扇|这条|这块|这盘|这只|这台|这碗)?([\p{Script=Han}]{1,6})/u;
const PHYSICAL_CARRIER_HEAD_SUFFIX_RE = /[椅门窗床桌房屋线圈盒箱柜瓶杯盘碗灯袋笼垫毯梯]$/u;
const SCENE_EXIT_ACTION_RE = /(?:走出|跑出|冲出|迈出|跨出|踱出|溜出|钻出|翻出|追出|退了?出|离开|转身出|转身离开|朝门外|走向门外|往外走|奔向门口|跑向门口|冲向门口|走向门口|走到门口|推门出去|走向画面右侧|走向画面左侧|(?:转身)?(?:去|回|回到|走去|跑去|冲去|走回|跑回|溜回|退回|端去|搬去|追去|前往|奔向|走向|跑向|冲向)(?:厨房|客厅|走廊|卧室|餐厅|书房|茶室|工坊|庭院|阳台|玄关|门外|屋外|房间|隔壁))/u;
const SCENE_REENTER_ACTION_RE = /(?:走进|跑进|冲进|迈进|跨进|踏进|踱进|溜进|钻进|翻进|推门|推开房门|回到|跑回|溜回|翻回|跨入|走回|钻回|退回|踏入|步入)/u;
const NON_PHYSICAL_SPACE_RE = /(?:幻想|内心|脑海|回忆|梦境|小剧场|虚空|星海)/u;
const FLASHBACK_OPENING_CUE_RE = /(?:回忆|分钟前|小时前|昨天|刚才|闪回)/u;
const OFFSCREEN_VOICE_PREFIX_RE = /(?:门内|门外|门后|窗外|隔壁|屋里|屋外|楼上|楼下|电话(?:里|那头)?|听筒(?:里|那头)?|对讲机|语音|广播|画外|(?:厨房|客厅|走廊|卧室|餐厅|书房|茶室|工坊|庭院|阳台|玄关)(?:门内|门外|里|外|那边|方向))\s*[^。！？\n]{0,14}(?:传来|飘来|响起|传出)/u;

const BLUEPRINT_SPEECH_CUE_TAIL_RE = /(?:[：:]|(?:说|道|问|答|喊|叫|嚷|吼|骂|催|劝|哄|骗|宣布|开口|回怼|拆台|找补|嘀咕|嘟囔|补充|汇报|告状|反问|追问|轻笑|冷笑|笑道|嘴硬|死撑|吐槽|感叹|提醒|叮嘱|警告|回扣|接话|应道|低语|呢喃|咆哮|怒吼)[^，。；\n]{0,8})$/u;
const BLUEPRINT_PREPOSITION_HEAD_RE = /^(?:对(?:着)?|冲(?:着)?|朝(?:着)?|向|跟|替|给|把|被|将|在|当着|哄(?:着|骗)?|骗|拦住|指着|猛指|盯着|看着|望着|瞥向|转向|拍拍|拽住|拉住|按住|扶住)/u;
const BLUEPRINT_TRANSITIVE_BEFORE_CHAR_RE = /(?:拉开|推开|撞见|看见|瞥见|望见|盯住|按住|抓住|抱起|拎起|扛起|举起|端走|抢走|拿走|接过|递给|塞给|推向|指向|看向|望向|转向|绕开|挡住|拦住|哄得|逼得|吓得|惹得|逗得)/u;

function countEffectiveSpeechChars(line) {
  return String(line || "").replace(/[\s，。！？、…—~～「」『』“”"':：；;·.!?]/gu, "").length;
}

function inferBlueprintQuoteSpeaker(prefix, libraryBundle) {
  if (!libraryBundle?.aliasToCanonical?.size) return null;
  const cleanedPrefix = String(prefix || "")
    .replace(/^\s*(?:\d+[.、]\s*)?[^：:\n]{1,18}／\d+\s*[-–—~～]\s*\d+\s*秒[：:]\s*/u, "")
    .trim();
  if (!cleanedPrefix || !BLUEPRINT_SPEECH_CUE_TAIL_RE.test(cleanedPrefix)) return null;

  const aliasPairs = [...libraryBundle.aliasToCanonical.entries()]
    .filter(([alias, canonical]) => Boolean(alias && canonical))
    .sort((a, b) => b[0].length - a[0].length);

  for (const [alias, canonical] of aliasPairs) {
    const esc = escapeRegExp(alias);
    if (new RegExp(`(?:^|[，、\\s])${esc}\\s*[：:]$`, "u").test(cleanedPrefix)) {
      return canonical;
    }
  }

  const subClauses = cleanedPrefix.split(/[，,]/u).map((s) => s.trim()).filter(Boolean);
  for (let i = subClauses.length - 1; i >= 0; i -= 1) {
    const sub = subClauses[i];
    for (const [alias, canonical] of aliasPairs) {
      const esc = escapeRegExp(alias);
      if (new RegExp(`(?:传来|响起|飘来)[^，]{0,8}${esc}`, "u").test(sub)) {
        return canonical;
      }
    }
    if (BLUEPRINT_PREPOSITION_HEAD_RE.test(sub)) continue;

    const claimedIndices = new Set();
    let earliest = null;
    let earliestIdx = Infinity;
    for (const [alias, canonical] of aliasPairs) {
      const idx = sub.indexOf(alias);
      if (idx < 0 || claimedIndices.has(idx)) continue;
      claimedIndices.add(idx);
      const before = sub.slice(0, idx);
      const after = sub.slice(idx + alias.length);
      if (/^(?:身后|面前|脚边|手边|怀里|头顶|旁边|身边|脸上|手里|碗里|盘里)/u.test(after)) continue;
      if (/^的(?!(?:声音|嗓音|奶音|话音|回扣))/u.test(after)) continue;
      if (BLUEPRINT_TRANSITIVE_BEFORE_CHAR_RE.test(before)) continue;
      if (/(?:对(?:着)?|冲(?:着)?|朝(?:着)?|向|跟|替|给|把|将|在|当着)[^，]{0,12}$/u.test(before)) continue;
      if (idx < earliestIdx) {
        earliestIdx = idx;
        earliest = canonical;
      }
    }
    if (earliest) return earliest;
  }
  return null;
}

function findBlueprintQuoteRedlineIssues(
  text,
  {
    libraryBundle = null,
    authorizedText = "",
    path = "/topics",
    subjectLabel = "策划蓝图"
  } = {}
) {
  const redlines = libraryBundle?.redlines;
  if (!redlines || (!redlines.speechMaxChars?.size && !redlines.forbiddenPhrases?.length)) {
    return [];
  }
  const str = String(text || "");
  if (!str) return [];
  const authNorm = normalizeCorpusDialogueKey(authorizedText);
  const issues = [];
  const quoteRe = /[「『“"]([^」』”"\n]{2,})[」』”"]/gu;
  let m;
  while ((m = quoteRe.exec(str)) !== null) {
    const quote = m[1].trim();
    if (!quote) continue;
    const qNorm = normalizeCorpusDialogueKey(quote);
    if (qNorm && authNorm && authNorm.includes(qNorm)) continue;
    const before = str.slice(0, m.index);
    const cutIdx = Math.max(
      before.lastIndexOf("。"),
      before.lastIndexOf("！"),
      before.lastIndexOf("？"),
      before.lastIndexOf("；"),
      before.lastIndexOf("\n"),
      before.lastIndexOf("→"),
      before.lastIndexOf("」"),
      before.lastIndexOf("』"),
      before.lastIndexOf("”")
    );
    const prefix = before.slice(cutIdx + 1);
    const speaker = inferBlueprintQuoteSpeaker(prefix, libraryBundle);
    if (!speaker) continue;

    const maxAllowed = redlines.speechMaxChars?.get(speaker);
    if (maxAllowed) {
      const effectiveChars = countEffectiveSpeechChars(quote);
      if (effectiveChars > maxAllowed) {
        issues.push({
          code: "DIRECTOR_V7_TOPIC_SPEECH_LENGTH_OOC",
          path,
          reason: `${subjectLabel}给短句角色「${speaker}」塞入了超长单句台词（上限 ${maxAllowed} 个有效字，当前 ${effectiveChars} 字）：「${quote}」；请缩为不超过 ${maxAllowed} 字的极简短句或拆成两句短台词`
        });
      }
    }

    for (const item of redlines.forbiddenPhrases || []) {
      if (item.character === speaker && quote.includes(item.phrase)) {
        issues.push({
          code: "DIRECTOR_V7_TOPIC_FORBIDDEN_PHRASE_OOC",
          path,
          reason: `${subjectLabel}让角色「${speaker}」说了资料卡明令禁止的词句：「${item.phrase}」`
        });
      }
    }
  }

  return issues;
}

function splitRunOnSpeechClause(clause, safeMax) {
  const clean = String(clause || "").trim();
  if (!clean || countEffectiveSpeechChars(clean) <= safeMax) {
    return clean ? [clean] : [];
  }
  const pieces = [];
  let rest = clean;
  while (countEffectiveSpeechChars(rest) > safeMax) {
    const minEff = Math.max(3, Math.floor(safeMax * 0.45));
    let eff = 0;
    let fallbackCut = -1;
    let bestCut = -1;
    let bestScore = -1;
    for (let i = 0; i < rest.length; i += 1) {
      if (!/[\s，。！？、…—~～「」『』“”"':：；;·.!?]/u.test(rest[i])) {
        eff += 1;
      }
      if (eff === safeMax && fallbackCut < 0) {
        fallbackCut = i + 1;
      }
      if (eff < minEff || eff > safeMax) continue;
      const ch = rest[i];
      const nextTwo = rest.slice(i + 1, i + 3);
      let score = 0;
      if (/[的了着过呢呀啊吧嘛]/u.test(ch)) score = 3;
      else if (/^(?:那个|那台|那只|那盒|这个|这台|结果|然后|还在|正在|踩在|蹲在|趴在|放在)/u.test(nextTwo)) score = 2;
      if (score > 0 && score >= bestScore) {
        bestScore = score;
        bestCut = i + 1;
      }
    }
    const cutAt = bestCut > 0 ? bestCut : (fallbackCut > 0 ? fallbackCut : Math.min(rest.length, safeMax));
    const head = rest.slice(0, cutAt).replace(/^[，,；;、\s]+/u, "").trim();
    if (head) pieces.push(head);
    rest = rest.slice(cutAt).replace(/^[，,；;、\s]+/u, "").trim();
    if (!rest) break;
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function splitOverlongSpeechIntoShortChunks(quote, maxAllowed) {
  const safeMax = Math.max(6, maxAllowed - 3);
  const terminalMatch = /([！？!?…~～]+)$/u.exec(String(quote || "").trim());
  const finalPunct = terminalMatch ? terminalMatch[1] : "。";

  const rawTokens = String(quote || "")
    .trim()
    .split(/([，,；;、。！？!?…—~～]+)/u)
    .filter(Boolean);

  const atomic = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i];
    if (/^[，,；;、。！？!?…—~～]+$/u.test(tok)) {
      if (atomic.length) atomic[atomic.length - 1].punct = tok;
      continue;
    }
    const subParts = splitRunOnSpeechClause(tok, safeMax);
    for (const part of subParts) {
      atomic.push({ text: part, punct: "" });
    }
  }

  const merged = [];
  for (const seg of atomic) {
    if (!seg.text) continue;
    const segEff = countEffectiveSpeechChars(seg.text);
    if (!segEff) continue;
    const prev = merged[merged.length - 1];
    if (
      prev
      && !/[。！？!?]/u.test(prev.punct)
      && countEffectiveSpeechChars(prev.text) + segEff <= safeMax
    ) {
      const joiner = prev.punct && /^[，,、]/u.test(prev.punct) ? "，" : "";
      prev.text = `${prev.text}${joiner}${seg.text}`;
      prev.punct = seg.punct;
    } else {
      merged.push({ ...seg });
    }
  }

  if (merged.length <= 1) {
    return merged.map((item) => `${item.text}${/[。！？!?…~～]$/u.test(item.text) ? "" : finalPunct}`);
  }

  return merged.map((item, idx) => {
    const isLast = idx === merged.length - 1;
    let endPunct = "。";
    if (isLast) {
      endPunct = finalPunct;
    } else if (/[！？!?]/u.test(item.punct)) {
      endPunct = item.punct[0];
    }
    const cleanBody = item.text.replace(/[，,；;、。！？!?…—~～]+$/u, "");
    return `${cleanBody}${endPunct}`;
  });
}

function formatStage2LintRetryReason(detail, libraryBundle = null) {
  if (!detail) return "";
  if (detail.code === "DIRECTOR_V7_DIALOGUE_TOO_FEW") {
    return `${detail.reason}；严禁把角色台词混写在动作叙述句的引号里或漏掉行首「> 」，必须把角色说的每一句话单独另起一行写成「> 标准角色名：台词原话」！`;
  }
  if (detail.code !== "DIRECTOR_V7_SPEECH_LENGTH_OOC") {
    return detail.reason || "";
  }
  const m = /^角色「([^」]+)」违反短句人设红线（上限\s*(\d+)\s*个有效字，当前\s*(\d+)\s*字）：「([\s\S]+)」$/u.exec(
    String(detail.reason || "")
  );
  if (!m) return detail.reason;
  const [, speaker, maxStr, curStr, offendingLine] = m;
  const maxAllowed = Number(maxStr) || libraryBundle?.redlines?.speechMaxChars?.get(speaker) || 18;
  const chunks = splitOverlongSpeechIntoShortChunks(offendingLine, maxAllowed);
  if (chunks.length < 2) return detail.reason;
  return `角色「${speaker}」存在超出 ${maxAllowed} 字短句红线的长句台词（当前 ${curStr} 字）；严禁再次合并成单行输出，必须拆成 ${chunks.length} 行独立的短句台词并在中间穿插动作，例如拆为：${chunks.map((c) => `「> ${speaker}：${c}」`).join(" → 穿插动作 → ")}`;
}

function dequoteOverlongBlueprintDraftLines(
  blueprintText,
  { libraryBundle = null, lockedDialogue = [] } = {}
) {
  const redlines = libraryBundle?.redlines;
  if (!redlines?.speechMaxChars?.size) return String(blueprintText || "");
  const str = String(blueprintText || "");
  if (!str) return str;
  const lockedNorm = (Array.isArray(lockedDialogue) ? lockedDialogue : [])
    .map((line) => normalizeCorpusDialogueKey(line))
    .filter(Boolean)
    .join(" ");

  const quoteRe = /[「『“"]([^」』”"\n]{4,})[」』”"]/gu;
  const bridges = ["停顿半秒，分句接着说：", "又补上一句：", "再接上一句："];
  let result = "";
  let lastIndex = 0;
  let m;
  while ((m = quoteRe.exec(str)) !== null) {
    const quote = m[1].trim();
    const qNorm = normalizeCorpusDialogueKey(quote);
    if (qNorm && lockedNorm && lockedNorm.includes(qNorm)) continue;
    const before = str.slice(0, m.index);
    const cutIdx = Math.max(
      before.lastIndexOf("。"),
      before.lastIndexOf("！"),
      before.lastIndexOf("？"),
      before.lastIndexOf("；"),
      before.lastIndexOf("\n"),
      before.lastIndexOf("→"),
      before.lastIndexOf("」"),
      before.lastIndexOf("』"),
      before.lastIndexOf("”")
    );
    const prefix = before.slice(cutIdx + 1);
    const speaker = inferBlueprintQuoteSpeaker(prefix, libraryBundle);
    const maxAllowed = speaker ? redlines.speechMaxChars.get(speaker) : 0;
    if (!maxAllowed) continue;
    const effectiveChars = countEffectiveSpeechChars(quote);
    if (effectiveChars <= maxAllowed) continue;

    const chunks = splitOverlongSpeechIntoShortChunks(quote, maxAllowed);
    if (chunks.length < 2) continue;
    result += str.slice(lastIndex, m.index);
    result += chunks
      .map((chunk, idx) => (idx === 0 ? `「${chunk}」` : `${bridges[(idx - 1) % bridges.length]}「${chunk}」`))
      .join("");
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex === 0) return str;
  return result + str.slice(lastIndex);
}

const PROHIBITION_DIALOGUE_CUE_RE = /(?:不准|不许|别|禁止|严禁|不能|不让|不要|乖乖|待在|留在|守在|坐好|坐稳|老实|盯着|看住|只许|只能|寸步不离|一步不离)/u;

function firstSceneStatesProhibitionForAnchor(dialogueLines = [], coreAnchor = "") {
  if (!coreAnchor) return true;
  for (const item of dialogueLines) {
    const line = String(item?.line || "");
    if (!line.includes(coreAnchor)) continue;
    const clauses = line.split(/[。！？!?\n]+/u).filter(Boolean);
    if (clauses.some((clause) => clause.includes(coreAnchor) && PROHIBITION_DIALOGUE_CUE_RE.test(clause))) {
      return true;
    }
  }
  return false;
}
function extractBlueprintProhibitionAnchors(blueprintSourceText) {
  const text = String(blueprintSourceText || "");
  if (!text) return [];
  const seen = new Set();
  const anchors = [];
  BLUEPRINT_QUOTED_CLAUSE_RE.lastIndex = 0;
  let qm;
  while ((qm = BLUEPRINT_QUOTED_CLAUSE_RE.exec(text)) !== null) {
    const clause = qm[1].trim();
    const pm = PROHIBITION_CARRIER_RE.exec(clause);
    if (!pm) continue;
    const noun = pm[1].replace(/[了的哦啊呀呢吧嘛]+$/u, "").trim();
    if (!noun) continue;
    const strippedDiminutive = noun.length >= 2 ? noun.replace(/[子儿]$/u, "") : noun;
    const coreAnchor = strippedDiminutive.length >= 2 && PHYSICAL_CARRIER_HEAD_SUFFIX_RE.test(strippedDiminutive)
      ? strippedDiminutive.slice(-1)
      : strippedDiminutive;
    if (!coreAnchor || seen.has(coreAnchor)) continue;
    seen.add(coreAnchor);
    anchors.push({ clause, noun, coreAnchor });
  }
  return anchors;
}

function areDisjointPhysicalLocations(locA, locB) {
  const a = String(locA || "").trim();
  const b = String(locB || "").trim();
  if (!a || !b || a === b) return false;
  if (a.includes(b) || b.includes(a)) return false;
  const venueA = a.split(/[·/・]/u)[0].trim();
  const venueB = b.split(/[·/・]/u)[0].trim();
  if (venueA.length >= 2 && venueA === venueB) return false;
  if (a.length >= 3 && b.length >= 3 && a.slice(0, 3) === b.slice(0, 3)) return false;
  return true;
}

function isCharacterOnlyOffscreenVoiceInScene(actionWithoutBubbles, name) {
  const escaped = escapeRegExp(name);
  const mentionRe = new RegExp(`${escaped}(?!的)`, "u");
  const clauses = String(actionWithoutBubbles || "")
    .split(/[。！？\n]+/u)
    .map((s) => s.trim())
    .filter((s) => s && mentionRe.test(s));
  if (!clauses.length) return false;
  const offscreenClauseRe = new RegExp(
    `(?:${OFFSCREEN_VOICE_PREFIX_RE.source}[^。！？\\n]{0,16}${escaped}|${escaped}[^。！？\\n]{0,10}的?(?:画外音|电话音))`,
    "u"
  );
  return clauses.every((clause) => offscreenClauseRe.test(clause));
}

function sentenceMovesToLocation(sentence, targetLocation) {
  const s = String(sentence || "").trim();
  if (!s) return false;
  const loc = String(targetLocation || "").trim();
  const baseLoc = loc.split(/[·/・]/u)[0].replace(/(?:旁|前|边|里|内|区|角)$/u, "").trim();
  const locTokens = [...new Set([loc, baseLoc].filter((t) => t.length >= 2))].map(escapeRegExp);
  const locGroup = locTokens.length
    ? `(?:${locTokens.join("|")}|门口|门边|玄关)`
    : "(?:门口|门边|玄关)";
  const targetedMoveRe = new RegExp(
    `(?:冲到|跑到|走到|追到|赶到|来到|奔到|退到|溜到|挪到|转身回|走回|跑回|冲回|回到|去|前往|奔向|走向|跑向|冲向)[^，。！？\\n]{0,8}${locGroup}`,
    "u"
  );
  return targetedMoveRe.test(s);
}

function collectPresentCharactersInScene(sceneBlock, candidateNames) {
  const actionWithoutBubbles = (sceneBlock.actionLines || [])
    .join("\n")
    .replace(/【(?:幻想|脑补|回忆|滤镜)[^】]*】[\s\S]*?(?=【切回|$)/gu, "")
    .replace(/气泡[：:][^\n。！？]+/gu, "");
  const present = new Set();
  for (const dlg of sceneBlock.dialogueLines || []) {
    if (
      candidateNames.includes(dlg.speaker)
      && !isCharacterOnlyOffscreenVoiceInScene(actionWithoutBubbles, dlg.speaker)
    ) {
      present.add(dlg.speaker);
    }
  }
  for (const name of candidateNames) {
    if (!name || present.has(name)) continue;
    const re = new RegExp(`${escapeRegExp(name)}(?!的)`, "u");
    if (re.test(actionWithoutBubbles) && !isCharacterOnlyOffscreenVoiceInScene(actionWithoutBubbles, name)) {
      present.add(name);
    }
  }
  return present;
}

/**
 * 核验 Stage-2 产出的分场剧本格式完整性与 `library.sqlite` 角色物理/OOC 红线。
 * 返回诊断数组（空数组 = 100% 合规）。
 */
export function lintDirectorV7Script(
  rawScriptText,
  {
    libraryBundle = null,
    creatorContext = {},
    planState = {},
    blueprintText = "",
    title = "",
    excludeCorpusEpisodeId = ""
  } = {}
) {
  const issues = [];
  const push = (code, path, reason) => issues.push({ code, path, reason });
  const raw = String(rawScriptText || "");

  if (/<think>|<\/think>/iu.test(raw)) {
    push("DIRECTOR_V7_THINK_TAG_LEAK", "/storyText", "剧本正文中残留了 <think> 思考标签");
  }
  if (/```/u.test(raw)) {
    push("DIRECTOR_V7_CODE_FENCE_LEAK", "/storyText", "剧本正文中包含 Markdown 代码块围栏");
  }
  if (/【(?:不剧透短标题|核心喜剧机制|开场\s*5\s*秒钩子|四拍严密因果链|高潮反转与干脆定格)】/u.test(raw)) {
    push("DIRECTOR_V7_BLUEPRINT_HEADER_LEAK", "/storyText", "剧本正文中混入了五段式大纲标签，未展开为纯演出剧本");
  }
  const upstreamAllowsFullPetrification = FULL_BODY_PETRIFICATION_CLICHE_RE.test(
    [planState?.premise, ...(planState?.lockedDialogue || []), blueprintText].filter(Boolean).join(" ")
  );
  if (!upstreamAllowsFullPetrification && FULL_BODY_PETRIFICATION_CLICHE_RE.test(raw)) {
    push(
      "DIRECTOR_V7_PETRIFICATION_CLICHE_OOC",
      "/storyText",
      "剧本正文使用了陈旧套路「全身石化 / 全身变灰石化」；请改为贴合角色与道具的具体微动作定格（如手悬停半空、勺子滑落、默默把门关回等）"
    );
  }
  const upstreamAllowsMouthCrumb = MOUTH_CRUMB_STAIN_RE.test(
    [planState?.premise, ...(planState?.lockedDialogue || []), creatorContext?.constraints].filter(Boolean).join(" ")
  );
  if (!upstreamAllowsMouthCrumb && MOUTH_CRUMB_STAIN_RE.test(raw)) {
    push(
      "DIRECTOR_V7_MOUTH_CRUMB_STAIN_OOC",
      "/storyText",
      "剧本正文写了「嘴角蛋糕屑/饼干屑/奶粉胡子/嘴边奶油酱渍」等细碎面部污渍（易导致动画视频渲染成流口水白沫或假胡子）；请删去嘴角碎屑/污渍描写，一律改用空盘、空纸托、空罐、小勺等干净实体大道具当铁证"
    );
  }

  const parsed = parseDirectorV7Screenplay(raw, {
    aliasToCanonical: libraryBundle?.aliasToCanonical || new Map(),
    targetDurationSeconds: creatorContext?.targetDurationSeconds
  });

  const cleanTitle = stripTitleBrackets(title || "");
  const titleSpeakerMatch = /^([^：:\s]{1,16})[：:](.+)$/u.exec(cleanTitle);
  if (titleSpeakerMatch && (libraryBundle?.characterNames?.length || 0) > 0) {
    const rawTitleLead = titleSpeakerMatch[1].trim();
    const canonicalTitleLead = libraryBundle?.aliasToCanonical?.get(rawTitleLead) || rawTitleLead;
    const isKnownSeriesCharacter = (libraryBundle?.characterNames || []).includes(canonicalTitleLead);
    const authorLockedSameTitle =
      stripTitleBrackets(planState?.workingTitle || "") === cleanTitle
      && (planState?.confirmed || []).some((c) => (!c?.source || c.source === "author") && String(c?.statement || "").includes(cleanTitle));
    if (isKnownSeriesCharacter && !authorLockedSameTitle) {
      const leadSpoke = parsed.dialogueLines.some((d) => d.speaker === canonicalTitleLead);
      const leadInText = parsed.storyText.includes(canonicalTitleLead) || parsed.storyText.includes(rawTitleLead);
      if (!leadSpoke && !leadInText) {
        push(
          "DIRECTOR_V7_DANGLING_TITLE_CHARACTER",
          "/title",
          `标题《${cleanTitle}》以角色「${canonicalTitleLead}」挂名，但正文中该角色全程未出场也未开口（悬空标题）；请改用正文中实际出场并发声的核心角色及真实包袱命名`
        );
      }
    }
  }

  if (parsed.scenes.length < 3) {
    push(
      "DIRECTOR_V7_SCENE_COUNT_LOW",
      "/storyText",
      `标准分场剧本至少需要 3 个场号头（**1　内/外　地点　日/夜　（起–止 秒）**），当前仅识别到 ${parsed.scenes.length} 场`
    );
  } else if (parsed.scenes.length > 5) {
    push(
      "DIRECTOR_V7_SCENE_COUNT_HIGH",
      "/storyText",
      `标准分场剧本最多不超过 5 场（推荐 3–4 场紧凑打完），当前拆成了 ${parsed.scenes.length} 场，存在碎切与平行支线注水；请合并冗余过场戏并控制在 3–5 场内`
    );
  }
  if (parsed.dialogueLines.length < 4) {
    push(
      "DIRECTOR_V7_DIALOGUE_TOO_FEW",
      "/dialogueLines",
      `全片对白过少（当前 ${parsed.dialogueLines.length} 句），至少需要 4 句「> 角色：台词」`
    );
  }

  // 死物设备/系统弹窗/未建卡路人充当台词说话人拦截（回放 plan-397a5a9344f74883：`> 平板提示：助力成功！`）
  const registeredSpeakerSet = new Set(libraryBundle?.characterNames || []);
  if (libraryBundle?.aliasToCanonical instanceof Map) {
    for (const [alias, canonical] of libraryBundle.aliasToCanonical.entries()) {
      if (alias) registeredSpeakerSet.add(alias);
      if (canonical) registeredSpeakerSet.add(canonical);
    }
  }
  const fixedSpeakerName = extractFixedCharacterName(creatorContext?.fixedCharacter);
  if (fixedSpeakerName) registeredSpeakerSet.add(fixedSpeakerName);
  for (const locked of planState?.lockedDialogue || []) {
    const spMatch = /^\s*([^：:\s]{1,16})[：:]/u.exec(String(locked || "").trim());
    if (spMatch?.[1]) registeredSpeakerSet.add(spMatch[1].trim());
  }
  const hasRegisteredCast = (libraryBundle?.characters?.length || 0) > 0;
  const reportedBadSpeakers = new Set();
  for (const dlg of parsed.dialogueLines) {
    const sp = String(dlg.speaker || "").trim();
    if (!sp || registeredSpeakerSet.has(sp) || reportedBadSpeakers.has(sp)) continue;
    if (INANIMATE_OR_SYSTEM_SPEAKER_RE.test(sp)) {
      reportedBadSpeakers.add(sp);
      push(
        "DIRECTOR_V7_INANIMATE_SPEAKER_OOC",
        "/dialogueLines",
        `台词行「> ${sp}：${dlg.line}」把死物设备、系统弹窗或旁白「${sp}」写成了开口说话人，破坏下游角色参考图与配音绑定；设备画面或提示音只能写进动作白描，台词行仅限已建卡活人角色（${[...(libraryBundle?.characterNames || [])].join("、") || "在场角色"}）开口`
      );
    } else if (hasRegisteredCast) {
      reportedBadSpeakers.add(sp);
      push(
        "DIRECTOR_V7_UNREGISTERED_SPEAKER_OOC",
        "/dialogueLines",
        `台词行「> ${sp}：${dlg.line}」出现了资料库未建卡角色「${sp}」开口说话；仅允许已建卡标准角色名（${(libraryBundle?.characterNames || []).join("、")}）作为台词说话人`
      );
    }
  }

  const charLen = storyTextLength(parsed.storyText);
  if (charLen < 450) {
    push("DIRECTOR_V7_STORY_TOO_SHORT", "/storyText", `剧本正文过短（当前 ${charLen} 字，需 >= 450 字把四拍细节演透）`);
  } else if (charLen > STORY_SOURCE_TEXT_MAX_CHARS) {
    push("DIRECTOR_V7_STORY_TOO_LONG", "/storyText", `剧本正文超过 ${STORY_SOURCE_TEXT_MAX_CHARS} 字上限（当前 ${charLen} 字）`);
  }

  const fixedName = extractFixedCharacterName(creatorContext?.fixedCharacter);
  if (fixedName && !parsed.storyText.includes(fixedName)) {
    push("DIRECTOR_PLAN_PROTAGONIST_MISSING", "/storyText", `剧本正文中未出现固定主角「${fixedName}」`);
  }

  const normalizedStory = normalizeDialogueChars(parsed.storyText);
  for (const locked of planState?.lockedDialogue || []) {
    const cleanLocked = normalizeDialogueChars(String(locked || "").trim());
    if (cleanLocked && !normalizedStory.includes(cleanLocked)) {
      push("DIRECTOR_PLAN_LOCKED_DIALOGUE_MISSING", "/storyText", `剧本缺少作者锁定保留的关键台词：「${locked}」`);
    }
  }

  // 蓝图字面规矩物理锚点召回检查：若上游蓝图/策划单明确规定了带物理载体的字面禁令（如『奶油定型前绝对不准离开这张椅子』），
  // 且该载体在剧本动作中确实作为道具出现，则第 1 场立规矩台词必须把该载体词说出口，严禁缩句丢失前提锚点。
  const hasUpstreamPlanContext = Boolean(
    blueprintText
      || planState?.premise
      || (Array.isArray(planState?.confirmed) && planState.confirmed.length)
      || (Array.isArray(planState?.beatPreview) && planState.beatPreview.length)
  );
  const effectiveBlueprintSource = [
    blueprintText,
    hasUpstreamPlanContext ? buildBlueprintFromPlanState(planState) : ""
  ]
    .filter(Boolean)
    .join("\n");

  if (parsed.sceneBlocks.length >= 1 && effectiveBlueprintSource) {
    const ruleAnchors = extractBlueprintProhibitionAnchors(effectiveBlueprintSource);
    if (ruleAnchors.length) {
      const allActionText = parsed.sceneBlocks.flatMap((b) => b.actionLines).join("\n");
      const firstSceneDialogueLines = parsed.sceneBlocks[0].dialogueLines || [];
      for (const anchor of ruleAnchors) {
        if (allActionText.includes(anchor.coreAnchor) && !firstSceneStatesProhibitionForAnchor(firstSceneDialogueLines, anchor.coreAnchor)) {
          push(
            "DIRECTOR_V7_BLUEPRINT_RULE_ANCHOR_MISSING",
            "/dialogueLines",
            `蓝图核心字面禁令「${anchor.clause}」的物理载体「${anchor.noun}」未在第 1 场立规矩台词中明确下达禁令/约定，导致后续卡字面漏洞缺乏前提锚点；请在第 1 场角色叮嘱台词同一句中同时说出禁令与「${anchor.noun}」`
          );
        }
      }
    }
  }

  // 平行切场（LocA → LocB → LocA）角色无离场/返场动作瞬移穿帮拦截
  if (parsed.sceneBlocks.length >= 3) {
    const candidateCastNames = [
      ...new Set([
        ...(libraryBundle?.characterNames || []),
        ...parsed.dialogueLines.map((d) => d.speaker).filter(Boolean)
      ])
    ];
    for (let i = 0; i <= parsed.sceneBlocks.length - 3; i += 1) {
      const sa = parsed.sceneBlocks[i];
      const sb = parsed.sceneBlocks[i + 1];
      const sc = parsed.sceneBlocks[i + 2];
      if (sa.location !== sc.location || !areDisjointPhysicalLocations(sa.location, sb.location)) {
        continue;
      }
      const saActionTail = sa.actionLines.join(" ").slice(-80);
      const sbActionHead = sb.actionLines.join(" ").slice(0, 80);
      if (
        NON_PHYSICAL_SPACE_RE.test(sb.location)
        || NON_PHYSICAL_SPACE_RE.test(sb.heading || "")
        || FLASHBACK_OPENING_CUE_RE.test(sb.heading || "")
        || FLASHBACK_OPENING_CUE_RE.test(sbActionHead)
        || FLASHBACK_OPENING_CUE_RE.test(saActionTail)
      ) {
        continue;
      }
      if (
        (Number.isFinite(sa.endSec) && Number.isFinite(sb.startSec) && sb.startSec > sa.endSec + 2)
        || (Number.isFinite(sb.endSec) && Number.isFinite(sc.startSec) && sc.startSec > sb.endSec + 2)
      ) {
        continue;
      }
      const presentA = collectPresentCharactersInScene(sa, candidateCastNames);
      const presentB = collectPresentCharactersInScene(sb, candidateCastNames);
      const presentC = collectPresentCharactersInScene(sc, candidateCastNames);
      const stationaryCompanions = [...presentA].filter((c) => presentC.has(c) && !presentB.has(c));
      if (!stationaryCompanions.length) continue;

      for (const ch of presentA) {
        if (!presentB.has(ch) || !presentC.has(ch)) continue;
        const saSentences = sa.actionLines.join("。").split(/[。！？\n]+/u).filter((s) => s.includes(ch));
        const sbSentences = sb.actionLines.join("。").split(/[。！？\n]+/u).filter((s) => s.includes(ch));
        const scOpeningSentences = sc.actionLines.join("。").split(/[。！？\n]+/u).filter((s) => s.includes(ch)).slice(0, 2);
        const exitedA = saSentences.some((s) => SCENE_EXIT_ACTION_RE.test(s) || sentenceMovesToLocation(s, sb.location));
        const returnedFromB = sbSentences.some((s) => sentenceMovesToLocation(s, sc.location));
        const reenteredC = scOpeningSentences.some((s) => SCENE_REENTER_ACTION_RE.test(s) || sentenceMovesToLocation(s, sc.location));
        if (!exitedA && !returnedFromB && !reenteredC) {
          push(
            "DIRECTOR_V7_SPATIAL_TELEPORT_CONTINUITY",
            "/storyText",
            `角色「${ch}」在第 ${sa.sceneNumber} 场（${sa.location}）→ 第 ${sb.sceneNumber} 场（${sb.location}）→ 第 ${sc.sceneNumber} 场（${sc.location}）平行切场期间无离场与返场动作却跨房间瞬移串场（同期「${stationaryCompanions[0]}」仍留在${sa.location}）；请删去「${ch}」在${sb.location}的冗余搭话或补齐进出房门动线`
          );
        }
      }
    }
  }

  // 训练集高辨识度原话台词跨集背诵拦截（排除作者 lockedDialogue 与上游蓝图显式引用的词句）
  const authorizedNormalizedText = [
    ...(planState?.lockedDialogue || []),
    effectiveBlueprintSource
  ]
    .map((item) => normalizeCorpusDialogueKey(item))
    .filter(Boolean)
    .join(" ");
  for (const dlg of parsed.dialogueLines) {
    const hit = findPlagiarizedCorpusDialogue(dlg.line, {
      authorizedNormalizedText,
      excludeEpisodeId: excludeCorpusEpisodeId
    });
    if (hit) {
      push(
        "DIRECTOR_V7_CORPUS_DIALOGUE_PLAGIARISM",
        "/dialogueLines",
        `角色「${dlg.speaker}」的台词「${dlg.line}」跨集照搬了历史训练样片（${hit.episodeId}）的专属旧台词，与本集空间情境脱节；请紧扣本集当下场景与物件重写原创台词`
      );
    }
  }

  const redlines = libraryBundle?.redlines;
  if (redlines) {
    // 1) 幼崽/短句角色台词字数上限检查
    for (const dlg of parsed.dialogueLines) {
      const maxAllowed = redlines.speechMaxChars.get(dlg.speaker);
      if (maxAllowed) {
        const effectiveChars = dlg.line.replace(/[\s，。！？、…—~～「」『』“”"':：；;·.!?]/gu, "").length;
        if (effectiveChars > maxAllowed) {
          push(
            "DIRECTOR_V7_SPEECH_LENGTH_OOC",
            "/dialogueLines",
            `角色「${dlg.speaker}」违反短句人设红线（上限 ${maxAllowed} 个有效字，当前 ${effectiveChars} 字）：「${dlg.line}」`
          );
        }
      }
    }

    // 2) 「坚称猫不胖 / 不是 200 斤」红线检查：
    // 若该条写在本人的卡上（如芝麻酥明确写「不是200斤」），拦截低俗200斤沙发承重坍塌梗；
    // 若写在护短猫奴（如刃「坚称芝麻酥不胖」）卡上，拦截该角色亲口在台词中承认猫太胖或压塌家具。
    if (redlines.noFatShamingSubjects.length) {
      for (const subj of redlines.noFatShamingSubjects) {
        const charObj = (libraryBundle?.characters || []).find((c) => c.name === subj);
        const cardText = charObj ? charObj.facets.map((f) => f.detail).join("\n") : "";
        if (/不是\s*200\s*斤/u.test(cardText) && parsed.storyText.includes(subj)) {
          if (/(?:200\s*斤|两百斤|二百斤)[^。\n]{0,18}(?:承重不够|沙发塌|压塌)/u.test(parsed.storyText)) {
            push(
              "DIRECTOR_V7_WEIGHT_GIMMICK_OOC",
              "/storyText",
              `违反「${subj}」资料库设定红线：严禁写 200 斤重物压塌沙发/承重不够的庸俗体型梗`
            );
          }
        }
        for (const dlg of parsed.dialogueLines) {
          if (dlg.speaker === subj && /(?:沙发承重不够|坐塌|太胖了|确实胖)/u.test(dlg.line)) {
            push(
              "DIRECTOR_V7_WEIGHT_GIMMICK_OOC",
              "/dialogueLines",
              `角色「${subj}」违反嘴硬护短红线，绝不能亲口承认太胖或坐塌家具：「${dlg.line}」`
            );
          }
        }
      }
    }

    // 3) 「别人抱不动，唯独 X 抱得动」排他物理铁律检查
    const allNames = libraryBundle?.characterNames || [];
    for (const rule of redlines.exclusiveCarriers) {
      if (!parsed.storyText.includes(rule.subject)) continue;
      for (const actor of allNames) {
        if (actor === rule.allowedCarrier || actor === rule.subject) continue;
        const escapedActor = escapeRegExp(actor);
        const escapedSubject = escapeRegExp(rule.subject);
        const illegalLiftRe = new RegExp(
          `${escapedActor}[^。！？\\n]{0,16}(?:一把抱起|抱起|单手拎起|抱在怀里走|轻松抱住|举起)[^。！？\\n]{0,12}${escapedSubject}`,
          "u"
        );
        const actionLinesOnly = parsed.storyText
          .split(/\r?\n/u)
          .filter((l) => !DIALOGUE_LINE_RE.test(l) && !/抱不动|没抱动|纹丝不动|没挪动/u.test(l))
          .join("\n");
        if (illegalLiftRe.test(actionLinesOnly)) {
          push(
            "DIRECTOR_V7_EXCLUSIVE_CARRY_OOC",
            "/storyText",
            `违反物理设定红线：「${rule.subject}」别人抱不动、唯独「${rule.allowedCarrier}」抱得动，正文中出现了「${actor}」直接抱起/拎起「${rule.subject}」`
          );
        }
      }
    }

    // 4) 资料卡明令禁止台词短语（单字称呼如「妈」按独立称呼边界匹配，多字短语按子串匹配）
    for (const item of redlines.forbiddenPhrases) {
      const singleCharBoundaryRe = item.phrase.length === 1
        ? new RegExp(`(?:^|[，。！？、…~～\\s「『“"])${escapeRegExp(item.phrase)}(?:[，。！？、…~～\\s」』”"]|$)`, "u")
        : null;
      for (const dlg of parsed.dialogueLines) {
        const hit = singleCharBoundaryRe ? singleCharBoundaryRe.test(dlg.line) : dlg.line.includes(item.phrase);
        if (dlg.speaker === item.character && hit) {
          push(
            "DIRECTOR_V7_FORBIDDEN_PHRASE_OOC",
            "/dialogueLines",
            `角色「${item.character}」说了资料卡明令禁止的词句：「${item.phrase}」`
          );
        }
      }
    }
  }

  return { issues, parsed };
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function clampStr(text, maxLen) {
  const s = String(text || "").replace(/\s+/gu, " ").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
}

function stripTitleBrackets(raw) {
  return String(raw || "")
    .replace(/^[\s《「『【"']+|[》」』】"'\s]+$/gu, "")
    .replace(/^(?:标题|剧名|短标题)[：:]\s*/u, "")
    .trim();
}

const STAGE1_SKELETON_TAG_RE =
  /(?:【\s*骨架\s*[A-Ea-e1-5][^】\n]{0,36}】|\[\s*骨架\s*[A-Ea-e1-5][^\]\n]{0,36}\]|[（(]\s*骨架\s*[A-Ea-e1-5][^）)\n]{0,36}[）)]|^\s*骨架\s*[A-Ea-e1-5]\s*[·.、:：—\-]\s*[\p{Script=Han}/]{2,20}(?:型)?\s*[：:｜|]?\s*)/gu;
const STAGE1_PROMPT_RUBRIC_PAREN_RE =
  /[（(]\s*(?:单一|唯一|核心|1件|一件)?(?:原生(?:日常)?小?物件|官方日常细节|官方设定|五种轮换喜剧骨架[^）)\n]*)\s*[）)]/gu;

export function stripStage1PromptMetaTags(raw) {
  return String(raw || "")
    .replace(STAGE1_SKELETON_TAG_RE, "")
    .replace(STAGE1_PROMPT_RUBRIC_PAREN_RE, "")
    .replace(/[ \t]{2,}/gu, " ")
    .trim();
}

/**
 * 解析 Stage-1 五段式单集蓝图块（支持单篇或 `=== 候选 N ===` 批量多篇）。
 */
export function parseStage1Blueprints(rawText, { characterNames = [], fixedCharacterName = "", targetDurationSeconds = 0 } = {}) {
  const cleaned = String(rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/giu, "")
    .replace(/```[a-z]*\n?/giu, "")
    .trim();
  if (!cleaned) return [];

  const chunks = cleaned.includes("【不剧透短标题】")
    ? cleaned
        .split(/(?=【不剧透短标题】)/gu)
        .map((part) => part.trim())
        .filter((part) => part.startsWith("【不剧透短标题】"))
    : [cleaned];

  const results = [];
  for (const chunk of chunks) {
    const titleMatch = /【不剧透短标题】\s*([^\n]+)/u.exec(chunk);
    const engineMatch = /【选用引擎】\s*([^\n]+)/u.exec(chunk);
    const mechMatch = /【核心喜剧机制】\s*([\s\S]*?)(?=【开场\s*5\s*秒钩子】|$)/u.exec(chunk);
    const hookMatch = /【开场\s*5\s*秒钩子】\s*([\s\S]*?)(?=【四拍严密因果链】|$)/u.exec(chunk);
    const beatsMatch = /【四拍严密因果链】\s*([\s\S]*?)(?=【高潮反转与干脆定格】|$)/u.exec(chunk);
    const endingMatch = /【高潮反转与干脆定格】\s*([\s\S]*?)(?=(?:【选用引擎】|===\s*候选|【不剧透短标题】|$))/u.exec(chunk);

    const rawEngineLine = String(engineMatch?.[1] || "").trim();
    let engineId = "";
    let engineName = "";
    if (rawEngineLine && !/^(?:无|空|未使用|none)$/iu.test(rawEngineLine)) {
      const engParts = rawEngineLine.split(/[|｜]/u).map((s) => s.trim()).filter(Boolean);
      if (engParts.length >= 2) {
        engineId = clampStr(engParts[0], 64);
        engineName = clampStr(engParts[1], 80);
      } else if (/^[a-z0-9_-]{3,64}$/iu.test(engParts[0] || "")) {
        engineId = engParts[0];
      } else if (engParts[0]) {
        engineName = clampStr(engParts[0], 80);
      }
    }

    const title = clampStr(stripTitleBrackets(titleMatch?.[1] || ""), 60);
    const mechanism = clampStr(stripStage1PromptMetaTags(mechMatch?.[1] || ""), 260);
    const openingHook = clampStr(stripStage1PromptMetaTags(hookMatch?.[1] || ""), 240);
    const endingTwist = clampStr(stripStage1PromptMetaTags(endingMatch?.[1] || ""), 240);
    const rawBeatsText = String(beatsMatch?.[1] || "").trim();

    const numberedBeats = [];
    for (const line of rawBeatsText.split(/\r?\n/u)) {
      const m = /^\s*(?:[-*]\s*)?(?:第?[1-4一二三四][拍步.、:：\s])\s*(.+)$/u.exec(line.trim());
      if (m && m[1].trim()) {
        const cleanBeat = stripStage1PromptMetaTags(m[1]);
        if (cleanBeat) numberedBeats.push(cleanBeat);
      }
    }

    if (!title || !mechanism || !openingHook || !endingTwist || numberedBeats.length < 2) {
      continue;
    }

    const beat1 = numberedBeats[0] || mechanism;
    const beat2 = numberedBeats[1] || mechanism;
    const beat3 = numberedBeats[2] || "";
    const beat4 = numberedBeats[3] || "";

    const combinedText = `${title}\n${mechanism}\n${openingHook}\n${rawBeatsText}\n${endingTwist}`;
    const detectedCast = [];
    if (
      fixedCharacterName
      && (!characterNames.length || characterNames.includes(fixedCharacterName) || combinedText.includes(fixedCharacterName))
    ) {
      detectedCast.push(fixedCharacterName);
    }
    for (const name of characterNames) {
      if (name && !detectedCast.includes(name) && combinedText.includes(name)) {
        detectedCast.push(name);
      }
    }
    if (!detectedCast.length && characterNames.length) {
      detectedCast.push(...characterNames.slice(0, Math.min(3, characterNames.length)));
    }
    if (!detectedCast.length) {
      detectedCast.push("主角");
    }

    const hasFourCleanBeats = numberedBeats.length >= 4;
    const resolvedOpeningHook = hasFourCleanBeats && beat1 && !openingHook.includes(beat1.slice(0, 10))
      ? clampStr(`${openingHook} ${beat1}`, 236)
      : openingHook;
    const coreConflict = hasFourCleanBeats
      ? clampStr(beat2, 258)
      : clampStr([beat1, beat2].filter(Boolean).join(" → "), 258);
    const escalationSecond = hasFourCleanBeats
      ? clampStr(beat3, 258)
      : clampStr([beat3, beat4].filter(Boolean).join(" → ") || beat2, 258);
    const resolvedEndingTwist = hasFourCleanBeats && beat4 && !endingTwist.includes(beat4.slice(0, 10))
      ? clampStr(`${beat4} → ${endingTwist}`, 236)
      : endingTwist;
    const estimatedSeconds = Math.min(
      300,
      Math.max(30, Number(targetDurationSeconds) >= 15 ? Math.round(Number(targetDurationSeconds)) : 80)
    );

    results.push({
      title,
      tagline: clampStr(mechanism, 140),
      openingHook: resolvedOpeningHook,
      coreConflict,
      escalationSecond,
      endingTwist: resolvedEndingTwist,
      cast: detectedCast.slice(0, 6),
      estimatedSeconds,
      narrativeMode: "dramatic",
      ...(engineId ? { engineId } : {}),
      ...(engineName ? { engineName } : {}),
      rawBlueprint: [
        `【不剧透短标题】《${title}》`,
        `【核心喜剧机制】${mechanism}`,
        `【开场 5 秒钩子】${openingHook}`,
        `【四拍严密因果链】\n${numberedBeats.map((b, idx) => `${idx + 1}. ${b}`).join("\n")}`,
        `【高潮反转与干脆定格】${endingTwist}`
      ].join("\n"),
      beats: numberedBeats.slice(0, 6)
    });
  }
  return results;
}

/**
 * 解析 Stage-1 单轮对话共创输出为 `director-plan-turn-strict` 候选对象。
 */
export function parseStage1TurnOutput(rawText, { turn, allowModifyExisting = true } = {}) {
  const cleaned = String(rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/giu, "")
    .replace(/```[a-z]*\n?/giu, "")
    .trim();

  const section = (tag, nextTagsPattern) => {
    const re = new RegExp(`【${tag}】\\s*([\\s\\S]*?)(?=${nextTagsPattern}|$)`, "u");
    return (re.exec(cleaned)?.[1] || "").trim();
  };
  const nextAny = "【(?:导演回复|拟定标题|叙事模式|一句话核心机制|开场画面|新增拍板|交由导演决定|锁定台词|四拍节拍预演|待确认议题|追问卡|就绪状态)】";

  const replyRaw = section("导演回复", nextAny);
  if (!replyRaw) {
    throw new OutputContractError("双脑编剧对话输出缺少【导演回复】段落", [
      { code: "DIRECTOR_V7_TURN_MISSING_REPLY", path: "/reply", reason: "未找到【导演回复】标签段" }
    ]);
  }

  const workingTitleRaw = stripTitleBrackets(section("拟定标题", nextAny));
  const modeRaw = section("叙事模式", nextAny).toLowerCase();
  const narrativeMode = modeRaw.includes("slice_of_life") || modeRaw.includes("日常切片")
    ? "slice_of_life"
    : modeRaw.includes("dramatic") || modeRaw.includes("戏剧") || modeRaw.includes("喜剧")
      ? "dramatic"
      : "";
  const premiseRaw = stripStage1PromptMetaTags(section("一句话核心机制", nextAny));
  const openingRaw = stripStage1PromptMetaTags(section("开场画面", nextAny));
  const confirmedRaw = section("新增拍板", nextAny);
  const delegatedRaw = section("交由导演决定", nextAny);
  const lockedRaw = section("锁定台词", nextAny);
  const beatsRaw = stripStage1PromptMetaTags(section("四拍节拍预演", nextAny));
  const openTopicsRaw = section("待确认议题", nextAny);
  const questionsRaw = section("追问卡", nextAny);
  const readinessRaw = section("就绪状态", nextAny);

  const prevState = turn?.planState || {};
  const existingTopics = new Set((prevState.confirmed || []).map((item) => String(item.topic || "").trim()));

  const addConfirmed = [];
  for (const line of confirmedRaw.split(/\r?\n/u)) {
    const trimmed = line.replace(/^\s*[-*\d.、]+\s*/u, "").trim();
    if (!trimmed || /^(?:无|暂无|空)$/u.test(trimmed)) continue;
    const sep = trimmed.indexOf("：");
    const colon = sep >= 0 ? sep : trimmed.indexOf(":");
    let topic = colon > 0 ? trimmed.slice(0, colon).trim() : "本轮拍板";
    const statement = colon > 0 ? trimmed.slice(colon + 1).trim() : trimmed;
    if (!statement) continue;
    topic = clampStr(topic, 36);
    if (!allowModifyExisting && existingTopics.has(topic)) {
      topic = clampStr(`${topic}补充`, 38);
    }
    addConfirmed.push({ topic, statement: clampStr(statement, 280) });
  }

  // 若作者回答了上一轮询问卡，确保答案落入拍板或交由导演决定
  for (const ans of turn?.userInput?.answers || []) {
    if (ans.choiceType === "delegate") {
      addConfirmed.length; // keep delegated below
    } else {
      const chosenText = clampStr(ans.text || ans.selectedLabel || "", 260);
      const ansTopic = clampStr(ans.header || "作者拍板", 36);
      if (chosenText && !addConfirmed.some((c) => c.topic === ansTopic)) {
        if (allowModifyExisting || !existingTopics.has(ansTopic)) {
          addConfirmed.push({ topic: ansTopic, statement: chosenText });
        }
      }
    }
  }

  const addDelegated = [];
  for (const line of delegatedRaw.split(/\r?\n/u)) {
    const trimmed = line.replace(/^\s*[-*\d.、]+\s*/u, "").trim();
    if (!trimmed || /^(?:无|暂无|空)$/u.test(trimmed)) continue;
    const sep = trimmed.indexOf("：");
    const colon = sep >= 0 ? sep : trimmed.indexOf(":");
    const topic = clampStr(colon > 0 ? trimmed.slice(0, colon).trim() : "细节设计", 36);
    const scope = clampStr(colon > 0 ? trimmed.slice(colon + 1).trim() : trimmed, 260);
    if (topic && scope) addDelegated.push({ topic, scope });
  }
  for (const ans of turn?.userInput?.answers || []) {
    if (ans.choiceType === "delegate") {
      const dTopic = clampStr(ans.header || "导演代拍", 36);
      if (!addDelegated.some((d) => d.topic === dTopic)) {
        addDelegated.push({ topic: dTopic, scope: clampStr(ans.question || "由双脑导演按人物人设补全最佳喜剧方案", 260) });
      }
    }
  }

  const openingLines = openingRaw
    .split(/\r?\n/u)
    .map((l) => l.replace(/^\s*[-*\d.、]+\s*/u, "").trim())
    .filter((l) => l && !/^(?:无|暂无|保持不变)$/u.test(l))
    .slice(0, 6)
    .map((l) => clampStr(l, 280));

  const lockedLines = lockedRaw
    .split(/\r?\n/u)
    .map((l) => l.replace(/^\s*[-*\d.、]+\s*/u, "").trim())
    .filter((l) => l && !/^(?:无|暂无|保持不变)$/u.test(l))
    .slice(0, 10)
    .map((l) => clampStr(l, 280));

  const beatPreview = [];
  const totalSec = Number(turn?.creatorContext?.targetDurationSeconds) >= 20
    ? Math.round(Number(turn.creatorContext.targetDurationSeconds))
    : 75;
  const rawBeatLines = beatsRaw
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l && !/^(?:无|暂无|保持不变)$/u.test(l));
  rawBeatLines.slice(0, 6).forEach((line, idx, arr) => {
    const stripped = line.replace(/^\s*(?:[-*]\s*)?(?:第?[1-8一二三四五六七八][拍步幕.、:：\s])\s*/u, "").trim();
    if (!stripped) return;
    const sep = stripped.indexOf("：");
    const colon = sep >= 0 ? sep : stripped.indexOf(":");
    const label = clampStr(colon > 0 && colon <= 18 ? stripped.slice(0, colon).trim() : `第 ${idx + 1} 拍`, 36);
    const summary = clampStr(colon > 0 && colon <= 18 ? stripped.slice(colon + 1).trim() : stripped, 280);
    beatPreview.push({
      order: idx + 1,
      label,
      summary,
      status: "proposed",
      approxSeconds: Math.max(8, Math.round(totalSec / Math.max(1, arr.length)))
    });
  });

  const openTopics = openTopicsRaw
    .split(/[\r\n、，,；;]+/u)
    .map((s) => s.replace(/^\s*[-*\d.、]+\s*/u, "").trim())
    .filter((s) => s && !/^(?:无|暂无|空)$/u.test(s))
    .slice(0, 4)
    .map((s) => clampStr(s, 36));

  const questions = parseTurnQuestions(questionsRaw);

  let status = "ready_for_draft";
  if (/gathering/iu.test(readinessRaw)) status = "gathering";
  else if (/discussing/iu.test(readinessRaw) || questions.length > 0) status = questions.length ? "discussing" : "ready_for_draft";
  const readinessSummaryMatch = /[|｜:：]\s*(.+)$/u.exec(readinessRaw.split(/\r?\n/u)[0] || "");
  const readinessSummary = clampStr(
    readinessSummaryMatch?.[1]
      || (status === "ready_for_draft"
        ? "核心喜剧机制与四拍因果链已就绪，可一键调用 V7 台本脑生成完整分场剧本。"
        : "已整理当前核心构想，确认上方细节或直接点生成完整故事即可开写。"),
    220
  );

  const safeSetWorkingTitle =
    !prevState.workingTitle || allowModifyExisting
      ? clampStr(workingTitleRaw || prevState.workingTitle || "", 80)
      : prevState.workingTitle;
  const safeSetPremise =
    !prevState.premise || allowModifyExisting
      ? clampStr(premiseRaw || prevState.premise || "", 290)
      : prevState.premise;
  const safeSetNarrativeMode =
    !prevState.narrativeMode || allowModifyExisting
      ? (narrativeMode || prevState.narrativeMode || "dramatic")
      : prevState.narrativeMode;

  return {
    reply: clampStr(replyRaw, 1150),
    planPatch: {
      addConfirmed,
      updateConfirmed: [],
      removeConfirmed: [],
      addDelegated,
      setWorkingTitle: safeSetWorkingTitle,
      setNarrativeMode: safeSetNarrativeMode,
      setPremise: safeSetPremise,
      setOpeningPremises: openingLines.length && (!prevState.openingPremises?.length || allowModifyExisting)
        ? openingLines
        : (prevState.openingPremises || []),
      setLockedDialogue: lockedLines.length && (!prevState.lockedDialogue?.length || allowModifyExisting)
        ? lockedLines
        : (prevState.lockedDialogue || []),
      setOpenTopics: openTopics,
      setBeatPreview: beatPreview.length ? beatPreview : (prevState.beatPreview || [])
    },
    questions,
    readiness: {
      status,
      summary: readinessSummary,
      missingTopics: status === "ready_for_draft" ? [] : openTopics.slice(0, 4)
    }
  };
}

function parseTurnQuestions(questionsRaw) {
  const raw = String(questionsRaw || "").trim();
  if (!raw || /^(?:无|暂无|空|none)$/iu.test(raw)) return [];
  const blocks = raw.split(/(?=^\s*Q\d+[：:|｜])/gmu).map((b) => b.trim()).filter(Boolean);
  const questions = [];
  for (let qIdx = 0; qIdx < Math.min(2, blocks.length); qIdx += 1) {
    const lines = blocks[qIdx].split(/\r?\n/u).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const headLine = lines[0].replace(/^Q\d+[：:|｜]\s*/iu, "").trim();
    const parts = headLine.split(/[|｜]/u).map((p) => p.trim()).filter(Boolean);
    const header = clampStr(parts.length >= 2 ? parts[0] : `关键抉择 ${qIdx + 1}`, 22);
    const questionText = clampStr(parts.length >= 2 ? parts.slice(1).join(" · ") : headLine, 220);
    const options = [];
    const seenLabels = new Set();
    for (const optLine of lines.slice(1)) {
      const m = /^(?:[-*]\s*)?([A-D1-4])[.、:：)\s]+(.+)$/iu.exec(optLine);
      if (!m) continue;
      let body = m[2].trim();
      const recommended = /\[推荐\]|（推荐）|\(推荐\)/u.test(body) && options.every((o) => !o.recommended);
      body = body.replace(/\[推荐\]|（推荐）|\(推荐\)/gu, "").trim();
      const optParts = body.split(/[|｜—]/u).map((p) => p.trim()).filter(Boolean);
      const label = clampStr(optParts[0] || "", 76);
      const reason = clampStr(optParts[1] || "贴合人物冷面反差与四拍升级节奏", 150);
      if (!label || seenLabels.has(label)) continue;
      seenLabels.add(label);
      options.push({
        id: `opt_${qIdx + 1}_${options.length + 1}`,
        label,
        reason,
        recommended
      });
      if (options.length >= 3) break;
    }
    if (questionText && options.length >= 2) {
      if (!options.some((o) => o.recommended)) options[0].recommended = true;
      questions.push({
        id: `q_v7_${qIdx + 1}`,
        header,
        question: questionText,
        allowDelegate: true,
        options
      });
    }
  }
  return questions;
}

const AUTO_MIRRORED_TOPIC_CONFIRMED_RE = /^(?:核心选题|出镜角色|起手(?:[（(].*[）)])?|前5秒钩子|升级一(?:[（(].*[）)])?|中段冲突升级|升级二(?:[（(].*[）)])?|狠收尾(?:[（(].*[）)])?|结尾回旋镖|Q版画面爆点|慢半拍冷碎梗|尾声二次暴击|总编导加狠一刀)$/u;

function buildBlueprintFromPlanState(planState = {}) {
  const title = stripTitleBrackets(planState.workingTitle || "") || "未命名单集";
  const confirmedList = Array.isArray(planState.confirmed) ? planState.confirmed : [];
  const castItem = confirmedList.find((c) => String(c?.topic || "").trim() === "出镜角色");
  const basePremise = stripStage1PromptMetaTags(
    planState.premise || confirmedList.map((c) => `${c.topic}：${c.statement}`).join("；")
  );
  const premise = castItem?.statement && !String(basePremise).includes(castItem.statement)
    ? `${basePremise}（本集核心出镜角色：${castItem.statement}）`
    : basePremise;

  const beatPreview = Array.isArray(planState.beatPreview) ? planState.beatPreview : [];
  const opening = stripStage1PromptMetaTags(
    (planState.openingPremises || [])[0]
      || confirmedList.find((c) => /^(?:起手|前5秒钩子)/u.test(String(c?.topic || "").trim()))?.statement
      || beatPreview[0]?.summary
      || basePremise
  );

  const endingConfirmed = confirmedList.find((c) => /^(?:狠收尾|结尾回旋镖)/u.test(String(c?.topic || "").trim()))?.statement;
  const rawLastBeat = beatPreview.length ? String(beatPreview[beatPreview.length - 1]?.summary || "").trim() : "";
  const endingParts = stripStage1PromptMetaTags(endingConfirmed || rawLastBeat)
    .split(/\s*→\s*/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const endingFreeze = endingParts.length >= 2
    ? endingParts[endingParts.length - 1]
    : (stripStage1PromptMetaTags(endingConfirmed || rawLastBeat) || "在反差最高点冷面静止定格，干脆切黑收尾。");

  const beats = beatPreview.map((b, i) => `${i + 1}. ${b.label}：${stripStage1PromptMetaTags(b.summary)}`);
  const extraConfirmedLines = confirmedList
    .filter((c) => !AUTO_MIRRORED_TOPIC_CONFIRMED_RE.test(String(c?.topic || "").trim()))
    .map((c) => `- 【${c.topic}】${c.statement}`);
  const delegatedLines = (planState.delegated || []).map((d) => `- 【导演自主发挥 · ${d.topic}】${d.scope}`);
  const lockedLines = (planState.lockedDialogue || []).map((l) => `- 「${l}」（必须一字不改写入角色台词）`);

  return [
    `【不剧透短标题】《${title}》`,
    `【核心喜剧机制】${premise}`,
    `【开场 5 秒钩子】${opening}`,
    beats.length ? `【四拍严密因果链】\n${beats.join("\n")}` : "",
    `【高潮反转与干脆定格】${endingFreeze}`,
    extraConfirmedLines.length ? `【作者已拍板硬约束（必须全部兑现）】\n${extraConfirmedLines.join("\n")}` : "",
    delegatedLines.length ? `【交由导演补全的细节】\n${delegatedLines.join("\n")}` : "",
    lockedLines.length ? `【锁定必留原话台词】\n${lockedLines.join("\n")}` : ""
  ]
    .filter(Boolean)
    .join("\n\n");
}

function selectPreferredCharacterBrief(ch) {
  const facets = Array.isArray(ch?.facets) ? ch.facets : [];
  const appearanceFacet = facets.find((f) => /默认形象|外观|外貌|穿搭/u.test(String(f?.facet || "")));
  const personaFacet = facets.find((f) => /性格|家庭|定位/u.test(String(f?.facet || "")));
  const parts = [appearanceFacet?.detail, personaFacet?.detail]
    .map((s) => String(s || "").trim())
    .filter(Boolean);
  if (parts.length) return parts.join("；");
  return facets[0]?.detail || "系列常驻核心角色";
}

function inferSuggestedFixedCharacter(storyText, libraryBundle, { workingTitle = "", dialogueLines = [] } = {}) {
  const chars = libraryBundle?.characters || [];
  const aliasMap = libraryBundle?.aliasToCanonical || new Map();

  // 1) 优先取《角色名：……》短标题点名的核心主角
  const titlePrefixMatch = /^([^：:《》「」\s]{1,16})[：:]/u.exec(stripTitleBrackets(workingTitle));
  if (titlePrefixMatch) {
    const rawLead = titlePrefixMatch[1].trim();
    const canonicalLead = aliasMap.get(rawLead) || rawLead;
    const matched = chars.find((ch) => ch.name === canonicalLead);
    if (matched && storyText.includes(matched.name)) {
      return clampStr(`${matched.name}，${selectPreferredCharacterBrief(matched)}`, 380);
    }
  }

  // 2) 其次取本集对白句数最多的常驻角色
  if (Array.isArray(dialogueLines) && dialogueLines.length && chars.length) {
    const counts = new Map();
    for (const d of dialogueLines) {
      const sp = aliasMap.get(d?.speaker) || d?.speaker;
      if (sp) counts.set(sp, (counts.get(sp) || 0) + 1);
    }
    let topChar = null;
    let topCount = 0;
    for (const ch of chars) {
      const cnt = counts.get(ch.name) || 0;
      if (cnt > topCount && storyText.includes(ch.name)) {
        topCount = cnt;
        topChar = ch;
      }
    }
    if (topChar) {
      return clampStr(`${topChar.name}，${selectPreferredCharacterBrief(topChar)}`, 380);
    }
  }

  // 3) 兜底取剧本正文中最早登场的常驻角色（按正文出现位置而非 SQLite 插入顺序）
  let earliestChar = null;
  let earliestIdx = Infinity;
  for (const ch of chars) {
    const idx = storyText.indexOf(ch.name);
    if (idx >= 0 && idx < earliestIdx) {
      earliestIdx = idx;
      earliestChar = ch;
    }
  }
  if (earliestChar) {
    return clampStr(`${earliestChar.name}，${selectPreferredCharacterBrief(earliestChar)}`, 380);
  }

  const m = DIALOGUE_LINE_RE.exec(
    storyText
      .split(/\r?\n/u)
      .find((l) => DIALOGUE_LINE_RE.test(l)) || ""
  );
  const fallbackSpeaker = m?.[1]?.trim() || "主角";
  return `${fallbackSpeaker}，本集核心出镜角色`;
}

function flattenRejectionDiagnostics(rejections = []) {
  return (Array.isArray(rejections) ? rejections : []).flatMap((rejection, index) =>
    (Array.isArray(rejection?.details) ? rejection.details : []).map((detail) => ({
      ...detail,
      attempt: index + 1
    }))
  );
}

function createV7ContractExhaustedError(baseMessage, rejections = []) {
  const diagnostics = flattenRejectionDiagnostics(rejections);
  const lastRejection = Array.isArray(rejections) && rejections.length
    ? rejections[rejections.length - 1]
    : null;
  const lastReasons = (Array.isArray(lastRejection?.details) ? lastRejection.details : [])
    .map((d) => String(d?.reason || d?.message || "").trim())
    .filter(Boolean);
  const uniqueReasons = [...new Set(lastReasons)].slice(0, 3);
  const summary = uniqueReasons.join("；");
  const fullMessage = summary && !String(baseMessage || "").includes(uniqueReasons[0])
    ? `${baseMessage}（最后一次未过检原因：${summary}）`
    : baseMessage;
  return new ModelPipelineError(fullMessage, {
    category: "output-contract",
    origin: "model",
    code: "STAGE_CONTRACT_EXHAUSTED",
    httpStatus: 502,
    diagnostics
  });
}

export class DirectorV7Client {
  constructor(config = {}) {
    this.config = config;
    this.localLifecycle = config.localLifecycle || defaultLocalV7Lifecycle;
  }

  get baseModel() {
    return this.config.baseModel || DIRECTOR_V7_DEFAULT_BASE_MODEL;
  }

  get loraModel() {
    return this.config.loraModel || DIRECTOR_V7_DEFAULT_LORA_MODEL;
  }

  async generateJson({
    prompt,
    systemPrompt = null,
    maxCompletionTokens = 4096,
    strictJson = false,
    onCompletion = null
  } = {}) {
    const completion = await this.requestText({
      model: this.baseModel,
      systemPrompt,
      prompt,
      maxCompletionTokens: Math.min(8192, Math.max(1024, Number(maxCompletionTokens) || 4096)),
      temperature: 0.4,
      topP: 0.9,
      enableThinking: true,
      reasoningEffort: "low",
      minThink: 80,
      maxThink: 1000
    });
    if (typeof onCompletion === "function") {
      try {
        await onCompletion(completion);
      } catch {
        // 观测回调异常不影响主路径
      }
    }
    return strictJson ? parseStrictModelJson(completion.content) : parseModelJson(completion.content);
  }

  async checkHealth() {
    const baseUrl = String(this.config.baseUrl || "").trim().replace(/\/$/u, "");
    if (!baseUrl) {
      if (this.config.geminiCloudEnabled) {
        return {
          reachable: true,
          modelAvailable: true,
          status: 200,
          cloudOnly: true,
          modelIds: [DIRECTOR_V7_HYBRID_MODEL]
        };
      }
      return { reachable: false, modelAvailable: false, status: 0, modelIds: [] };
    }
    const endpoint = `${baseUrl}/models`;
    try {
      const response = await fetch(endpoint, {
        headers: this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {},
        signal: AbortSignal.timeout(5_000)
      });
      if (!response.ok) return { reachable: false, modelAvailable: false, status: response.status, modelIds: [] };
      const body = await response.json();
      const remoteIds = Array.isArray(body?.data) ? body.data.map((item) => item?.id).filter(Boolean) : [];
      const hasLora =
        remoteIds.length === 0
        || remoteIds.includes(DIRECTOR_V7_HYBRID_MODEL)
        || remoteIds.includes(DIRECTOR_V7_UI_MODEL)
        || remoteIds.includes(this.loraModel);
      const supportsPureA100Base =
        remoteIds.length === 0
        || remoteIds.includes(DIRECTOR_V7_UI_MODEL)
        || remoteIds.includes(this.baseModel);
      return {
        reachable: true,
        modelAvailable: hasLora,
        status: response.status,
        modelIds: supportsPureA100Base
          ? [DIRECTOR_V7_HYBRID_MODEL, DIRECTOR_V7_UI_MODEL]
          : [DIRECTOR_V7_HYBRID_MODEL]
      };
    } catch {
      if (this.localLifecycle?.canAutoManage?.(baseUrl)) {
        return {
          reachable: true,
          modelAvailable: true,
          status: 200,
          onDemand: true,
          running: false,
          modelIds: [DIRECTOR_V7_HYBRID_MODEL]
        };
      }
      if (this.config.geminiCloudEnabled && isLocalQuantLoopbackUrl(baseUrl)) {
        return {
          reachable: true,
          modelAvailable: true,
          status: 200,
          cloudOnly: true,
          modelIds: [DIRECTOR_V7_HYBRID_MODEL]
        };
      }
      return { reachable: false, modelAvailable: false, status: 0, modelIds: [] };
    }
  }

  async requestText({
    model,
    systemPrompt,
    prompt,
    maxCompletionTokens = 2800,
    temperature = 0.7,
    topP = 0.9,
    enableThinking = false,
    reasoningEffort = "off",
    minThink = 0,
    maxThink = 0,
    prefillAfterThink = ""
  }) {
    const baseUrl = String(this.config.baseUrl || "").trim().replace(/\/$/u, "");
    if (!baseUrl) {
      throw new InputError("未配置 DIRECTOR_V7_BASE_URL，无法连接 Qwen4 V7.2 双脑导演推理服务。");
    }
    const endpoint = `${baseUrl}/chat/completions`;
    const body = {
      model,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        { role: "user", content: prompt }
      ],
      max_tokens: maxCompletionTokens,
      temperature,
      top_p: topP,
      chat_template_kwargs: {
        enable_thinking: Boolean(enableThinking),
        reasoning_effort: enableThinking ? (reasoningEffort || "low") : "off",
        ...(enableThinking && minThink > 0 ? { min_think: minThink } : {}),
        ...(enableThinking && maxThink > 0 ? { max_think: maxThink } : {}),
        ...(prefillAfterThink ? { prefill_after_think: prefillAfterThink } : {})
      }
    };

    const idle = createStreamIdleTimer(resolveStreamIdleTimeoutMs(this.config));
    await beforeDurableProviderCall("model_provider_call");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {})
        },
        body: JSON.stringify(body),
        signal: durableProviderAbortSignal(null, idle.signal)
      }).catch((error) => {
        throwIfDurableTaskAborted();
        if (idle.fired) throw streamIdleTimeoutError(DIRECTOR_V7_PROVIDER, idle, error);
        throw new ModelResponseError(
          `连接 DirectorV7 双脑推理服务失败：${error.message}`,
          "",
          0,
          { provider: DIRECTOR_V7_PROVIDER, code: "MODEL_NETWORK_ERROR" }
        );
      });
      idle.touch();
      const headerRequestId = response.headers.get("x-request-id") || response.headers.get("request-id") || "";
      if (!response.ok) {
        const errorBody = await response.text().catch((error) => {
          throwIfDurableTaskAborted();
          throw error;
        });
        await afterDurableProviderCall("model_provider_response");
        throw new ModelResponseError(
          `DirectorV7 请求失败（${response.status}）`,
          errorBody,
          response.status,
          { provider: DIRECTOR_V7_PROVIDER, code: "MODEL_HTTP_ERROR", requestId: headerRequestId }
        );
      }

      let lastHeartbeatAt = 0;
      const onProgress = ({ contentLength, reasoningLength }) => {
        idle.touch();
        const now = Date.now();
        if (now - lastHeartbeatAt < 10_000) return;
        lastHeartbeatAt = now;
        Promise.resolve(
          durableTaskHeartbeat({ streamedChars: contentLength, reasoningChars: reasoningLength })
        ).catch(() => {});
      };

      let stream;
      try {
        stream = await readSseCompletion(response.body, { onProgress });
      } catch (error) {
        recordModelUsage({ provider: DIRECTOR_V7_PROVIDER, model, usage: error?.partialUsage });
        throwIfDurableTaskAborted();
        await afterDurableProviderCall("model_provider_response");
        if (idle.fired) throw streamIdleTimeoutError(DIRECTOR_V7_PROVIDER, idle, error, headerRequestId);
        if (error instanceof SseStreamDegenerateError) {
          throw outputDegenerateError(DIRECTOR_V7_PROVIDER, error, headerRequestId);
        }
        if (error instanceof SseStreamIncompleteError || (typeof error?.partialChunks === "number" && error.partialChunks > 0)) {
          throw new ModelResponseError(
            `DirectorV7 流式传输中断：${error.message}`,
            String(error?.partialRaw || ""),
            0,
            { provider: DIRECTOR_V7_PROVIDER, code: "MODEL_STREAM_ABORTED", requestId: headerRequestId }
          );
        }
        throw error;
      }

      recordModelUsage({ provider: DIRECTOR_V7_PROVIDER, model, usage: stream.usage });
      await afterDurableProviderCall("model_provider_response");
      const completion = {
        content: stream.content,
        reasoningContent: stream.reasoningContent,
        finishReason: stream.finishReason,
        usage: stream.usage,
        raw: stream.raw,
        requestId: stream.id || headerRequestId
      };
      assertCompletionNotContentFiltered(completion, DIRECTOR_V7_PROVIDER, { requestId: completion.requestId });
      assertCompletionNotTruncated(completion, DIRECTOR_V7_PROVIDER, {
        maxCompletionTokens,
        requestId: completion.requestId
      });
      return completion;
    } finally {
      idle.clear();
    }
  }

  /**
   * 选题构思（与昨天 V7.2 实测 100% 同源的精简五段式纯文本蓝图流）：
   *   - 混合极速模式（传了 `geminiStage1`）：由云端 `Gemini 4` 直接流式输出 2 篇五段式纯文本蓝图（剔除旧流程 1.5 万字调频长剧本、30 条闹剧原型与 15 字段重型 JSON Schema，约 15-22 秒直出）；
   *   - 纯 A100 模式（未传 `geminiStage1`）：由 `qwen4-director-v7-base` 流式输出五段式纯文本蓝图。
   */
  async createTopics({ topicsInput, libraryBundle, mergedExcludeTitles = [], geminiStage1 = null }) {
    const expectedCount = topicsInput.count;
    const fixedName = libraryBundle?.ignoredCrossSeriesFixedCharacter
      ? ""
      : extractFixedCharacterName(topicsInput.creatorContext?.fixedCharacter);
    const availableEngines = Array.isArray(libraryBundle?.storyEngines) ? libraryBundle.storyEngines : [];
    const hasStoryEngines = availableEngines.length > 0;
    const recentHistoryLines = (libraryBundle?.recentTopics || [])
      .slice(0, 24)
      .map((item) =>
        item.tagline
          ? `- 《${item.title}》｜已用核心机制（严禁同构换皮）：${clampStr(item.tagline, 120)}`
          : `- 《${item.title}》`
      );
    const crossSeriesHistoryLines = (libraryBundle?.crossSeriesDrafts || [])
      .slice(0, 10)
      .map((item) =>
        `- [${item.series || "跨系列"}已出稿·严禁换人名照搬同一套字面漏洞或桥段] 《${item.title}》：${clampStr(item.tagline || "", 110)}`
      );

    const collected = [];
    const seenTitleKeys = new Set(
      mergedExcludeTitles.map((t) => normalizeTopicKey(t)).filter(Boolean)
    );

    let providerCalls = 0;
    const rejections = [];
    const maxCalls = Math.min(4, Math.max(3, expectedCount + 1));

    while (collected.length < expectedCount && providerCalls < maxCalls) {
      const remaining = expectedCount - collected.length;
      const batchExclude = [
        ...mergedExcludeTitles,
        ...collected.map((item) => item.title)
      ];
      const enginesSection = hasStoryEngines
        ? buildV7StoryEnginesSection(availableEngines, {
            count: remaining,
            characterNames: libraryBundle?.characterNames || []
          })
        : "";
      const topicRetryFeedback = rejections.length
        ? `\n## 【上一轮候选因撞梗或老套路被退回，本轮必须彻底规避以下问题】\n${rejections[rejections.length - 1].details
            .map((d, idx) => `${idx + 1}. [${d.code}] ${d.reason}`)
            .join("\n")}`
        : "";
      const streakLead =
        !fixedName
        && !directionExplicitlyMentionsCharacter(
          String(topicsInput.direction || ""),
          detectConsecutiveRecentTopicLead(libraryBundle?.recentTopics || [], libraryBundle),
          libraryBundle
        )
          ? detectConsecutiveRecentTopicLead(libraryBundle?.recentTopics || [], libraryBundle)
          : "";
      const motifCooldownBlock = buildRecentMotifCooldownPrompt({
        recentTopics: libraryBundle?.recentTopics || [],
        direction: topicsInput.direction || "",
        recentWindow: 8
      });
      const antiRepeatRules = [
        `- 严禁同构换皮与单一套路连发：不仅标题和物件不能撞车，更严禁连续套用【防撞车避重清单】里已经用滥的旧机制——例如严禁再反复写「在茶室藏丑/偷偷干好事 → 被撞破死鸭子嘴硬编借口 → 门外有人偷听误会效仿」这一套老公式！`,
        hasStoryEngines
          ? `- 同批次强制「多维差异化」且优先单根直球自由构思：本批 ${remaining} 个选题优先直接从角色资料卡的多元切口长出单根直球真因果（默认推荐 engineId 留空 ""，严禁为套【候选故事引擎库】把两三个互不相干的梗硬缝成拼盘；仅在确需借一粒人际错位火苗时才按需借半句），做到「场景地点不同（跳出茶室，善用工坊、花房、雪地庭院、书房、餐厅、走廊、卧室等）、喜剧发动机不同、人物组合不同、标题句式不同（严禁批批都写『吵死了/谁稀罕/才不是/没XX，是YY』同一种傲娇否定句式）」！`
          : `- 同批次强制「多维差异化」：本批 ${remaining} 个选题必须采用截然不同的单根直球喜剧欲望因果与升级机制，做到「场景地点不同、喜剧发动机不同、人物组合不同、标题句式不同」！`,
        `- 吃瘪靶心与喜剧胜负手强制轮换：同批次 ${remaining} 个选题（以及对照【防撞车避重清单】近期记录）严禁让同一名傲娇/吐槽役角色集集当唯一沙包吃瘪，未指定固定主角时同批次每个选题的标题主角必须各不相同！灵活轮换不同角色的破功点与高光位（高冷长辈犯现代常识盲区或护短被打脸、幼崽/天然呆贪吃藏拙自爆、聪明毒舌役设局精准拿捏对手赢麻、双人幼稚较劲等）！`,
        streakLead
          ? `- 近期主角防连庄硬约束：最近已连续两集以「${streakLead}」作为标题主视角，本轮未锁定固定主角，严禁再以「${streakLead}：…」作为标题主角或唯一吃瘪沙包，必须切换班底其他角色担任标题主视角（允许「${streakLead}」作为配角正常互动或设局反杀）！`
          : "",
        `- 必过「3 秒秒懂 + 张三李四替换必死测试」且强制轮换多元切口：每条起因必须是普通人 3 秒听懂的活人小算盘或日常窘境，单集只死磕 1 个直球切口（严禁在一集里叠塞两个大设定梗）！把角色名换成“张三李四”必须当场不成立，但绝不准盯着同一个生理/技能奇观梗反复薅——必须在各角色资料卡的多元切口（职业病脑回路、护短双标、粗线条带娃家务、私密小癖好防抓包、数码/机械常识盲区、低频偶发生理/技能乌龙）之间大幅轮换；严禁全息键盘改重力/黑洞、焊喷气涡轮、电磁牵引等超过 2 步的伪科幻复杂机关，严禁拿压碎/摔烂游戏机充当万能水结局！`,
        `- 充分榨干人物资料卡的日常癖好与好恶细节：优先从资料库里每个角色近期未拍过的切口、小癖好、饮食雷点、常识盲区、彼此专属反差切入立意，正文中直接写成角色的自然习惯，严禁回显提示词元标签或「两重/三重错位叠加」模板套话；若未指定固定主角，主动轮换不同角色搭档出镜！`,
        `- 严守「喜剧题型与结构多样化 + 极简主道具直给 + 中段脱线神转折 + 多元绝杀冷收口」四条爆笑韵律：①整批候选主动在五大生活维度（生活指令/作息规矩悖论、圈层行话与字面日常语境跨服鸡同鸭讲、单一非食物现代器物离谱错用与朴素降维、委托代办/传话接力回旋镖、玄关/阳台/书房/户外顺手乌龙）与高级喜剧结构（假警报松气立 Flag 秒撞真苦主、荒诞结果开场接极简闪回掀底、假希望二次破灭、看破装傻反遛）之间大幅轮换，拒绝集集困在“餐厨偷吃藏零嘴被抓包”或“同房间一条直线顺拐盘问”；仅当某条确实走暗藏物品/未知真凶揭底时，openingHook 与第 1 拍才隐藏赃物底牌延迟揭晓；②全片核心功能道具能用 1 件绝不用 2 件，严禁为了圆标题硬抓发圈、贴纸等凑数小挂件往角色/宠物身上套；③拒绝「撒谎→叫人→开门直接掀底→没收」一条直线顺拐讲常理，第 2 或第 3 拍必须有一记超出常理预料的脱线神诡辩、荒诞优先级、单线程截胡、假严肃 0.5 秒破功或假希望二次破灭；④结尾绝对禁止「递海绵罚刷碗/拖地」家务收尾、「纯物理摔跤配 O_O」以及既无中段假希望破灭又只靠「替人吃口小亏单句嘴硬混过去」的温吞软收尾，同批候选的收尾方式必须不同（拒绝两篇都在结尾编借口被顺杆爬，强烈鼓励其中至少 1 条采用「零解释客观画面铁证暴击 + 1.5 秒静音留白 + 2–5 字极简冷问/点名切黑」），最后一句收尾台词只准瞄准 1 个靶子单点一刀捅穿（严禁一句话硬拼两件事去同时回两个人）！`,
        `- 禁用 AI 书面小品腔造词、寡言角色禁做规则解说、标题藏半手留钩子：台词必须是真人脱口而出的 2–10 字日常大白话短句（如「不要，自己弄！」「看什么看！」「手滑不行吗！」「烦死了闭嘴！」），严禁编造「高频率XX热身」「战术性XX」「保持XX的秘诀」「物理XX测试」等 AI 伪科学术语；惜字如金/冷面/天然呆单线程角色只蹦 1–5 字结果断语而不替观众讲推理句；物理受阻必须演两拍不信邪笨拙硬磕而非试一下就嘴说放弃；标题锚定第 1 拍前提规矩/Flag 或惹人好奇的错位半句问话，严禁把中后段钻空子解法句或结局反转写进标题提前泄底；动作须直观极简、每 12–15 秒有一句反常识短台词支点，禁止连续 18 秒以上靠语气词硬撑！`
      ]
        .filter(Boolean)
        .join("\n");
      const prompt = [
        libraryBundle?.authorityBlock || "",
        enginesSection ? `\n${enginesSection}` : "",
        recentHistoryLines.length
          ? `\n## 【防撞车避重清单（严禁重复以下旧题、核心物件或同构机制换皮）】\n${recentHistoryLines.join("\n")}`
          : "",
        crossSeriesHistoryLines.length
          ? `\n## 【跨系列已出稿机制避重（严禁换个人名照搬同一套字面漏洞或桥段）】\n${crossSeriesHistoryLines.join("\n")}`
          : "",
        motifCooldownBlock ? `\n${motifCooldownBlock}` : "",
        batchExclude.length
          ? `禁止重名标题：${batchExclude.slice(0, 40).map((t) => `《${t}》`).join("、")}`
          : "",
        topicsInput.direction
          ? `\n## 【作者本轮指定方向（优先落实）】\n${topicsInput.direction}`
          : "",
        topicRetryFeedback,
        `\n## 【本次构思任务】`,
        `请围绕上述家庭/群像日常构思 **恰好 ${remaining} 个** 截然不同的 75–90 秒单集喜剧方案：`,
        `- 拒绝脱离人设的低俗恶搞、拒绝谐音梗装傻、拒绝长句剧透标题！每个故事抓 1 个极其真实具体的生活小欲望或日常窘境，按「欲望/执念 → 阻力与误判 → 假转机与不可逆升级 → 代价落地与旧话/旧物回扣」展开；`,
        antiRepeatRules,
        fixedName ? `- 固定主角「${fixedName}」必须核心出镜推动因果；` : "",
        `- 每篇总字数精炼在 420–650 字，每篇严格按以下纯文本标签连续输出（每篇均以「【不剧透短标题】」开头，严禁输出 JSON 或代码块）：`,
        `【不剧透短标题】角色名：一句有性格余韵的不剧透短句（10–20字，严禁把结局写进标题）`,
        hasStoryEngines ? `【选用引擎】引擎id | 引擎名称（未选用写「无」）` : "",
        `【核心喜剧机制】一句大白话写清人物欲望、误判逻辑与不可逆因果（2-3句话，禁用『两重/三重错位叠加』套话）`,
        `【开场 5 秒钩子】前 5 秒可直接拍出来的具体画面动作与第一句反常识短台词`,
        `【四拍严密因果链】`,
        `1. 第一拍名／0-20 秒：具体起手欲望与阻碍、埋下可回收道具/规矩伏笔`,
        `2. 第二拍名／20-45 秒：另一角色按真实性格介入或试探，制造一次看似快得逞的假转机`,
        `3. 第三拍名／45-68 秒：局势不可逆升级，角色按自身逻辑加码反噬或暴露盲区`,
        `4. 第四拍名／68-85 秒：前文道具/原话精准回扣，代价落地或利益反转一锤定音`,
        `【高潮反转与干脆定格】删掉表情后仍成立的不可逆新结果 + 具体肢体微动作/物件状态/环境音定格（严禁软收尾与全身石化）`
      ]
        .filter(Boolean)
        .join("\n");

      providerCalls += 1;
      let parsedItems = [];
      if (geminiStage1?.client) {
        const geminiTopicPrompt = [
          libraryBundle?.authorityBlock || "",
          enginesSection ? `\n${enginesSection}` : "",
          recentHistoryLines.length
            ? `\n## 【防撞车避重清单（严禁重复以下旧题、核心物件或同构机制换皮）】\n${recentHistoryLines.join("\n")}`
            : "",
          crossSeriesHistoryLines.length
            ? `\n## 【跨系列已出稿机制避重（严禁换个人名照搬同一套字面漏洞或桥段）】\n${crossSeriesHistoryLines.join("\n")}`
            : "",
          motifCooldownBlock ? `\n${motifCooldownBlock}` : "",
          batchExclude.length
            ? `禁止重名标题：${batchExclude.slice(0, 40).map((t) => `《${t}》`).join("、")}`
            : "",
          topicsInput.direction
            ? `\n## 【作者本轮指定方向（优先落实）】\n${topicsInput.direction}`
            : "",
          topicRetryFeedback,
          `\n## 【本次构思任务】`,
          `请围绕上述家庭/群像日常构思 **恰好 ${remaining} 个** 截然不同的 75–90 秒单集喜剧方案：`,
          `- 拒绝脱离人设的低俗恶搞、拒绝谐音梗装傻、拒绝长句剧透标题！每个故事抓 1 个极其真实具体的生活小欲望、指令悖论或跨频道认知错位，按「起手反差前提 → 阻力与跨服误判 → 假警报/假转机与不可逆升级 → 客观铁证暴击或旧话回旋镖一锤定音」展开；`,
          antiRepeatRules,
          fixedName ? `- 固定主角「${fixedName}」必须核心出镜推动因果；` : "",
          `- 每条对象包含 ${hasStoryEngines ? "engineId（默认推荐留空 \"\" 自由直球构思）、engineName（未选用留空 \"\"）、" : ""}title（核心角色名：不剧透短句，不带书名号，10–20 字）、mechanism（一句大白话写清唯一单根欲望与活人错位真因果，禁缝合多梗、禁写『两重/三重错位叠加』套话）、openingHook（前 5 秒直观画面动作与首句短台词）、fourBeats（4 拍活人当面交锋与因果推进，每拍 1–2 句精炼白描）、endingFreeze（零解释客观画面铁证暴击配 1.5 秒静音与 2–5 字极简冷问/点名切黑，或单点死磕的大白话回旋镖尾刀 + 干脆肢体定格，同批收尾方式须不同，严禁纯物理摔跤配 O_O、老实买单比耶或全身石化）；只输出 JSON 对象 {"blueprints":[...]}。`
        ]
          .filter(Boolean)
          .join("\n");

        const jsonRes = await geminiStage1.client.generateJson({
          prompt: geminiTopicPrompt,
          systemPrompt: STAGE1_GEMINI_TOPICS_SYSTEM_PROMPT,
          model: geminiStage1.model,
          maxCompletionTokens: Math.min(4096, 800 + remaining * 850),
          ...(geminiStage1.thinkingLevel ? { thinkingLevel: geminiStage1.thinkingLevel } : {})
        });
        const rawList = Array.isArray(jsonRes?.blueprints) ? jsonRes.blueprints : [];
        const synthesizedText = rawList
          .map((bp) => {
            const beats = Array.isArray(bp?.fourBeats)
              ? bp.fourBeats.map((b, idx) => (/^\s*\d+[.、]/u.test(String(b)) ? String(b).trim() : `${idx + 1}. ${String(b).trim()}`))
              : [];
            const bpEngineId = String(bp?.engineId || "").trim();
            const bpEngineName = String(bp?.engineName || "").trim();
            return [
              `【不剧透短标题】${String(bp?.title || "").trim()}`,
              bpEngineId || bpEngineName ? `【选用引擎】${bpEngineId} | ${bpEngineName}` : "",
              `【核心喜剧机制】${String(bp?.mechanism || "").trim()}`,
              `【开场 5 秒钩子】${String(bp?.openingHook || "").trim()}`,
              `【四拍严密因果链】\n${beats.join("\n")}`,
              `【高潮反转与干脆定格】${String(bp?.endingFreeze || "").trim()}`
            ]
              .filter(Boolean)
              .join("\n");
          })
          .join("\n\n");
        parsedItems = parseStage1Blueprints(synthesizedText, {
          characterNames: libraryBundle?.characterNames || [],
          fixedCharacterName: fixedName,
          targetDurationSeconds: topicsInput.creatorContext?.targetDurationSeconds
        });
      } else {
        const completion = await this.requestText({
          model: this.baseModel,
          systemPrompt: STAGE1_TOPICS_SYSTEM_PROMPT,
          prompt,
          maxCompletionTokens: Math.min(3600, 600 + remaining * 600),
          temperature: 0.72,
          topP: 0.88,
          enableThinking: true,
          reasoningEffort: "low",
          minThink: 140,
          maxThink: 750,
          prefillAfterThink: "【不剧透短标题】"
        });
        parsedItems = parseStage1Blueprints(completion.content, {
          characterNames: libraryBundle?.characterNames || [],
          fixedCharacterName: fixedName,
          targetDurationSeconds: topicsInput.creatorContext?.targetDurationSeconds
        });
      }

      if (!parsedItems.length) {
        rejections.push({
          message: "Stage-1 未输出可解析的五段式喜剧蓝图",
          details: [{ code: "DIRECTOR_V7_BLUEPRINT_PARSE_FAILED", path: "/topics", reason: "缺少五段式蓝图标签" }]
        });
        continue;
      }

      const batchLintIssues = [];
      for (const item of parsedItems) {
        const key = normalizeTopicKey(item.title);
        if (!key || seenTitleKeys.has(key)) continue;
        const topicIssues = lintDirectorV7TopicCandidate(item, {
          recentTopics: libraryBundle?.recentTopics || [],
          collectedTopics: collected,
          libraryBundle,
          creatorContext: topicsInput.creatorContext,
          direction: topicsInput.direction
        });
        if (topicIssues.length > 0) {
          batchLintIssues.push(...topicIssues);
          continue;
        }
        seenTitleKeys.add(key);
        collected.push(item);
        if (collected.length >= expectedCount) break;
      }
      if (collected.length < expectedCount && batchLintIssues.length > 0) {
        rejections.push({
          message: "Stage-1 候选选题触发同构换皮撞梗或全身石化陈旧套路，已退回重想",
          details: batchLintIssues
        });
      }
    }

    let validated;
    try {
      validated = ensureDirectorPlanTopicsContract(
        {
          topics: collected.map(({ rawBlueprint: _raw, beats: _beats, ...topic }, idx) => ({
            id: `T${idx + 1}`,
            ...topic
          }))
        },
        {
          excludeTitles: mergedExcludeTitles,
          expectedCount,
          validEngines: availableEngines
        }
      );
    } catch (error) {
      if (error instanceof OutputContractError) {
        rejections.push({ message: error.message, details: Array.isArray(error.details) ? error.details : [] });
        throw createV7ContractExhaustedError(error.message, rejections);
      }
      throw error;
    }

    return {
      data: validated,
      metadata: {
        [STORY_PLANNER_STAGE]: {
          provider: geminiStage1?.client ? "Gemini" : DIRECTOR_V7_PROVIDER,
          model: geminiStage1?.client ? geminiStage1.model : DIRECTOR_V7_UI_MODEL,
          ...(geminiStage1?.client ? { hybridMode: DIRECTOR_V7_HYBRID_MODEL } : { baseModel: this.baseModel }),
          providerCalls,
          rejections
        }
      }
    };
  }

  /**
   * 单轮对话共创：调用 Stage-1（混合模式下为云端 Gemini 4，纯双脑下为原生未合并 Qwen4-35B-A3B）
   * 按 V7.2 群像冷面喜剧规则把作者意见对齐为四拍策划单与 0-2 张询问卡。
   */
  async createTurn({ turn, libraryBundle, allowModifyExisting = true, geminiStage1 = null }) {
    const historyLines = (turn.history || [])
      .slice(-8)
      .map((h) => `${h.role === "author" ? "作者" : "导演"}：${h.text}`);
    const answerLines = (turn.userInput?.answers || []).map((a) =>
      a.choiceType === "delegate"
        ? `- [${a.header}] 作者选择「交给导演决定」（原问题：${a.question}）`
        : `- [${a.header}] 作者拍板：「${a.text || a.selectedLabel}」`
    );

    const selectedEngMeta = turn.planState?.selectedEngine || null;
    const resolvedSelectedEngine = selectedEngMeta?.id && libraryBundle?.storyEnginesById?.get(selectedEngMeta.id)
      ? libraryBundle.storyEnginesById.get(selectedEngMeta.id)
      : selectedEngMeta;
    const turnEngineSection = resolvedSelectedEngine
      ? buildV7SelectedEngineContext(resolvedSelectedEngine, { characterNames: libraryBundle?.characterNames || [] })
      : (Array.isArray(libraryBundle?.storyEngines) && libraryBundle.storyEngines.length > 0 && !turn.planState?.premise
          ? buildV7StoryEnginesSection(libraryBundle.storyEngines.slice(0, 3), {
              count: 1,
              characterNames: libraryBundle?.characterNames || []
            })
          : "");

    const turnAuthorizedContext = [
      turn.userInput?.freeText || "",
      ...(turn.userInput?.answers || []).map((a) => a.text || a.selectedLabel || ""),
      turn.planState?.workingTitle || "",
      turn.planState?.premise || "",
      ...(turn.planState?.openingPremises || []),
      ...(turn.planState?.confirmed || []).map((c) => c?.statement || ""),
      ...(turn.planState?.beatPreview || []).map((b) => b?.summary || ""),
      ...(turn.planState?.lockedDialogue || []),
      turn.creatorContext?.constraints || ""
    ]
      .filter(Boolean)
      .join("\n");
    const turnMotifCooldownBlock = buildRecentMotifCooldownPrompt({
      recentTopics: libraryBundle?.recentTopics || [],
      direction: turnAuthorizedContext,
      recentWindow: 8
    });

    const sharedContextBlock = [
      libraryBundle?.authorityBlock || "",
      turnEngineSection ? `\n${turnEngineSection}` : "",
      turnMotifCooldownBlock ? `\n${turnMotifCooldownBlock}` : "",
      `\n## 【当前策划单状态】\n${JSON.stringify(turn.planState, null, 2)}`,
      historyLines.length ? `\n## 【近期对话记录】\n${historyLines.join("\n")}` : "",
      `\n## 【作者本轮输入】`,
      turn.userInput?.freeText ? `作者留言：${turn.userInput.freeText}` : "",
      answerLines.length ? `询问卡答复：\n${answerLines.join("\n")}` : "",
      !allowModifyExisting
        ? "\n注意：作者本轮未要求推翻既有已确认条目，请在保留已有决定的前提下增量补充。"
        : "\n注意：作者本轮允许调整既有设定，请按作者最新意见同步更新标题、核心机制与四拍节拍。"
    ]
      .filter(Boolean)
      .join("\n");

    const basePrompt = [
      sharedContextBlock,
      `\n## 【严格输出格式（纯文本标签，缺一不可，不要代码块）】`,
      `【导演回复】用 2-4 句干练有网感的导演口吻回应作者、点明本集最好笑的反差抓手`,
      `【拟定标题】《角色名：一句不剧透底牌的短标题》`,
      `【叙事模式】dramatic 或 slice_of_life`,
      `【一句话核心机制】一句话写清单一生活小窘境、2–4 名角色的性格错位因果与喜剧胜负反差`,
      `【开场画面】第一场前 5 秒可直接拍出来的视觉钩子`,
      `【新增拍板】`,
      `- 议题名：本轮新确认的具体决定（若无新拍板写「无」）`,
      `【交由导演决定】`,
      `- 议题名：交由导演在成稿里发挥的范围（若无写「无」）`,
      `【锁定台词】`,
      `- 作者明确点名必须保留的原话台词（若无写「无」）`,
      `【四拍节拍预演】`,
      `1. 起手困局：第一拍具体动作与阻碍`,
      `2. 加码错位：第二拍试探设局、字面较真或帮倒忙推进`,
      `3. 局面失控：第三拍家人按人设介入后的连锁反应`,
      `4. 反转定格：第四拍底牌揭晓与冷面干脆定格`,
      `【待确认议题】若已可开写填「无」，否则列 1-2 个待定小点`,
      `【追问卡】若四拍已清晰可直接开写，必须只写「无」；若确需作者二选一，最多写 1-2 题，格式：`,
      `Q1：短表头 | 具体问题？`,
      `A. 选项内容 | 为什么这样更好笑 [推荐]`,
      `B. 另一选项内容 | 对应的喜剧效果`,
      `【就绪状态】ready_for_draft | 一句话总结（若仍有追问卡则写 discussing | 一句话总结）`
    ].join("\n");

    let providerCalls = 0;
    const rejections = [];

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const retryNote = rejections.length
        ? `\n\n【上次输出格式未过检，请立即修正】：${JSON.stringify(rejections[rejections.length - 1].details)}`
        : "";
      providerCalls += 1;

      let rawTaggedContent = "";
      if (geminiStage1?.client) {
        const geminiRetryNote = rejections.length
          ? `\n\n【上次 JSON 未通过校验，请立即修正（顶层必须包含非空字符串 "reply"、"workingTitle"、"mechanism"、"openingHook" 及 4 项数组 "fourBeats"）】：${JSON.stringify(rejections[rejections.length - 1].details)}`
          : "";
        const turnJson = await geminiStage1.client.generateJson({
          prompt: `${sharedContextBlock}\n\n${GEMINI_TURN_JSON_FORMAT_SPEC}${geminiRetryNote}`,
          systemPrompt: STAGE1_GEMINI_TURN_SYSTEM_PROMPT,
          model: geminiStage1.model,
          maxCompletionTokens: 3200,
          ...(geminiStage1.thinkingLevel ? { thinkingLevel: geminiStage1.thinkingLevel } : {}),
          responseSchema: {
            name: "director_v7_stage1_turn",
            schema: GEMINI_STAGE1_TURN_SCHEMA
          }
        });
        const listOrNone = (arr) =>
          Array.isArray(arr) && arr.map((x) => String(x || "").trim()).filter(Boolean).length
            ? arr.map((x) => `- ${String(x || "").trim()}`).join("\n")
            : "无";
        const beatsLines = Array.isArray(turnJson?.fourBeats)
          ? turnJson.fourBeats.map((b, idx) => {
              const s = String(b || "").trim().replace(/^\d+[.、\s]+/u, "");
              return `${idx + 1}. ${s}`;
            })
          : [];
        const qBlocks = Array.isArray(turnJson?.questions) && turnJson.questions.length
          ? turnJson.questions
              .slice(0, 2)
              .map((q, idx) => [
                `Q${idx + 1}：${String(q?.header || `关键抉择${idx + 1}`).trim()} | ${String(q?.question || "").trim()}`,
                `A. ${String(q?.optionA || "").trim()} | ${String(q?.reasonA || "贴合人设反差").trim()} [推荐]`,
                `B. ${String(q?.optionB || "").trim()} | ${String(q?.reasonB || "备选喜剧走向").trim()}`
              ].join("\n"))
              .join("\n")
          : "无";
        const rStatus = qBlocks !== "无" && turnJson?.readinessStatus === "ready_for_draft"
          ? "discussing"
          : (turnJson?.readinessStatus || "ready_for_draft");
        rawTaggedContent = [
          `【导演回复】${String(turnJson?.reply || "").trim()}`,
          `【拟定标题】${String(turnJson?.workingTitle || "").trim()}`,
          `【叙事模式】${turnJson?.narrativeMode || "dramatic"}`,
          `【一句话核心机制】${String(turnJson?.mechanism || "").trim()}`,
          `【开场画面】${String(turnJson?.openingHook || "").trim()}`,
          `【新增拍板】\n${listOrNone(turnJson?.newConfirmed)}`,
          `【交由导演决定】\n${listOrNone(turnJson?.delegated)}`,
          `【锁定台词】\n${listOrNone(turnJson?.lockedDialogue)}`,
          `【四拍节拍预演】\n${beatsLines.length ? beatsLines.join("\n") : "无"}`,
          `【待确认议题】\n${listOrNone(turnJson?.openTopics)}`,
          `【追问卡】\n${qBlocks}`,
          `【就绪状态】${rStatus} | ${String(turnJson?.readinessSummary || "").trim()}`
        ].join("\n");
      } else {
        const completion = await this.requestText({
          model: this.baseModel,
          systemPrompt: STAGE1_TURN_SYSTEM_PROMPT,
          prompt: basePrompt + retryNote,
          maxCompletionTokens: 1800,
          temperature: 0.68,
          topP: 0.9,
          enableThinking: true,
          reasoningEffort: "low",
          minThink: 120,
          maxThink: 650,
          prefillAfterThink: "【导演回复】"
        });
        rawTaggedContent = completion.content;
      }

      try {
        const candidate = parseStage1TurnOutput(rawTaggedContent, { turn, allowModifyExisting });
        const validated = ensureDirectorPlanTurnContract(candidate, {
          planState: turn.planState,
          allowModifyExisting,
          decisionSource: inferTurnDecisionSource(turn.userInput)
        });
        const turnAuthorizedQuotes = [
          turn.userInput?.freeText || "",
          ...(turn.userInput?.answers || []).map((a) => a.text || a.selectedLabel || ""),
          ...(turn.planState?.lockedDialogue || [])
        ].filter(Boolean).join("\n");
        const turnDraftText = [
          candidate.planPatch?.setPremise || "",
          ...(candidate.planPatch?.setOpeningPremises || []),
          ...(candidate.planPatch?.addConfirmed || []).map((c) => c.statement || ""),
          ...(candidate.planPatch?.setBeatPreview || []).map((b) => b.summary || "")
        ].filter(Boolean).join("\n");
        const turnQuoteIssues = findBlueprintQuoteRedlineIssues(turnDraftText, {
          libraryBundle,
          authorizedText: turnAuthorizedQuotes,
          path: "/planPatch/setBeatPreview",
          subjectLabel: "本轮共创策划单"
        });
        if (turnQuoteIssues.length > 0) {
          throw new OutputContractError("共创策划单包含违反短句角色字数或禁用词红线的引述台词", turnQuoteIssues);
        }
        const turnBeatList = candidate.planPatch?.setBeatPreview || [];
        const turnEndingSummary = turnBeatList.length ? (turnBeatList[turnBeatList.length - 1]?.summary || "") : "";
        const turnConceptIssues = lintDirectorV7ConceptRedlines({
          text: turnDraftText,
          endingText: turnEndingSummary,
          title: candidate.planPatch?.setWorkingTitle || turn.planState?.workingTitle || "",
          authorizedText: turnAuthorizedContext,
          recentTopics: libraryBundle?.recentTopics || [],
          path: "/planPatch/setBeatPreview",
          subjectLabel: "本轮共创策划单"
        });
        if (turnConceptIssues.length > 0) {
          throw new OutputContractError("共创策划单触发近期特征梗冷却或喜剧红线", turnConceptIssues);
        }
        return {
          data: validated,
          metadata: {
            [STORY_PLANNER_STAGE]: {
              provider: geminiStage1?.client ? "Gemini" : DIRECTOR_V7_PROVIDER,
              model: geminiStage1?.client ? geminiStage1.model : DIRECTOR_V7_UI_MODEL,
              ...(geminiStage1?.client ? { hybridMode: DIRECTOR_V7_HYBRID_MODEL } : { baseModel: this.baseModel }),
              providerCalls,
              rejections
            }
          }
        };
      } catch (error) {
        if (error instanceof OutputContractError) {
          rejections.push({ message: error.message, details: Array.isArray(error.details) ? error.details : [] });
          if (attempt === 1) {
            throw createV7ContractExhaustedError(error.message, rejections);
          }
          continue;
        }
        throw error;
      }
    }

    throw createV7ContractExhaustedError("故事规划单轮对话超出重试上限", rejections);
  }

  /**
   * 完整故事成稿生成与修订（V7.2 双脑协同）：
   *   1. 若当前 `planState` 仅有散句想法、尚未拆出 >=3 拍因果链且无 `existingDraft`，
   *      自动先调 Stage-1（`qwen4-director-v7-base`）补齐五段式严密因果蓝图；
   *   2. 再调 Stage-2（`qwen4-director-v7-lora`，`enable_thinking: false, reasoning_effort: "off"`）
   *      写出标准分场演出剧本，并过 `lintDirectorV7Script` 核验 `library.sqlite` OOC/物理红线（最多 2 次调用）。
   */
  async createDraft({
    draftInput,
    libraryBundle,
    activeUiModel = DIRECTOR_V7_UI_MODEL,
    geminiStage1 = null
  }) {
    const fixedName = libraryBundle?.ignoredCrossSeriesFixedCharacter
      ? ""
      : extractFixedCharacterName(draftInput.creatorContext?.fixedCharacter);
    const targetSec = Number(draftInput.creatorContext?.targetDurationSeconds) >= 15
      ? Math.round(Number(draftInput.creatorContext.targetDurationSeconds))
      : 80;

    const steps = [];
    let totalCalls = 0;
    const allRejections = [];

    let activeBlueprint = "";
    let workingTitle = stripTitleBrackets(draftInput.planState?.workingTitle || "");

    const needsStage1Blueprint =
      !draftInput.existingDraft
      && (draftInput.planState?.beatPreview || []).length < 3;

    const draftSelectedEngMeta = draftInput.planState?.selectedEngine || null;
    const draftResolvedEngine = draftSelectedEngMeta?.id && libraryBundle?.storyEnginesById?.get(draftSelectedEngMeta.id)
      ? libraryBundle.storyEnginesById.get(draftSelectedEngMeta.id)
      : draftSelectedEngMeta;
    const draftEngineSection = draftResolvedEngine
      ? buildV7SelectedEngineContext(draftResolvedEngine, { characterNames: libraryBundle?.characterNames || [] })
      : "";

    const draftAuthorizedContext = [
      draftInput.planState?.workingTitle || "",
      draftInput.planState?.premise || "",
      ...(draftInput.planState?.openingPremises || []),
      ...(draftInput.planState?.confirmed || []).map((c) => c?.statement || ""),
      ...(draftInput.planState?.beatPreview || []).map((b) => b?.summary || ""),
      ...(draftInput.planState?.lockedDialogue || []),
      draftInput.creatorContext?.constraints || ""
    ]
      .filter(Boolean)
      .join("\n");
    const draftMotifCooldownBlock = needsStage1Blueprint
      ? buildRecentMotifCooldownPrompt({
          recentTopics: libraryBundle?.recentTopics || [],
          direction: draftAuthorizedContext,
          recentWindow: 8
        })
      : "";

    if (needsStage1Blueprint && geminiStage1?.client) {
      const geminiBasePrompt = [
        libraryBundle?.authorityBlock || "",
        draftEngineSection ? `\n${draftEngineSection}` : "",
        draftMotifCooldownBlock ? `\n${draftMotifCooldownBlock}` : "",
        `\n## 【作者已确认的故事核心构想（必须 100% 兑现）】`,
        JSON.stringify(draftInput.planState, null, 2),
        `\n请将作者的上述构想扩写为逻辑闭环、无降智梦境跳跃的五段式单集喜剧蓝图 JSON（总时长约 ${targetSec} 秒${fixedName ? `，核心出镜主角包含「${fixedName}」` : ""}，fourBeats 恰好 4 拍，每拍一句具体动作与因果，结尾必须带不可逆代价或旧话/旧物回扣）。`,
        `严格只输出一个合法 JSON 对象，键名逐字一致：{"title":"角色名：一句不剧透性格短句","mechanism":"一句大白话点明欲望、误判与错位因果","openingHook":"前5秒具体画面动作与首句短台词","fourBeats":["1. 起手／0-20秒：...","2. 升级与假转机／20-45秒：...","3. 不可逆破防／45-68秒：...","4. 代价回扣／68-85秒：..."],"endingFreeze":"最后一秒带不可逆代价或回扣的冷面定格画面与环境音"}`
      ]
        .filter(Boolean)
        .join("\n");

      const blueprintRejections = [];
      let blueprintCalls = 0;
      for (let bpAttempt = 0; bpAttempt < 2; bpAttempt += 1) {
        const bpRetryNote = blueprintRejections.length
          ? `\n\n【上一轮蓝图触发冷却或红线被驳回，必须立即更换切口并修正】：${blueprintRejections[blueprintRejections.length - 1].details.map((d) => d.reason).join("；")}`
          : "";
        blueprintCalls += 1;
        totalCalls += 1;
        const bpJson = await geminiStage1.client.generateJson({
          prompt: geminiBasePrompt + bpRetryNote,
          systemPrompt: `${V72_SHARED_SYSTEM_PROMPT}\n只输出一个合法 JSON 对象，顶层键严格为 title、mechanism、openingHook、fourBeats（4项字符串数组）、endingFreeze。`,
          model: geminiStage1.model,
          maxCompletionTokens: 4096,
          ...(geminiStage1.thinkingLevel ? { thinkingLevel: geminiStage1.thinkingLevel } : {}),
          responseSchema: {
            name: "director_v7_stage1_blueprint",
            schema: GEMINI_STAGE1_BLUEPRINT_SCHEMA
          }
        });

        const bpTitle = clampStr(stripTitleBrackets(bpJson?.title || workingTitle || "群像日常新篇"), 60);
        const bpMechanism = stripStage1PromptMetaTags(bpJson?.mechanism || "");
        const bpOpening = stripStage1PromptMetaTags(bpJson?.openingHook || bpMechanism);
        const bpEnding = stripStage1PromptMetaTags(bpJson?.endingFreeze || "");
        const bpBeats = Array.isArray(bpJson?.fourBeats)
          ? bpJson.fourBeats.map((b) => stripStage1PromptMetaTags(b)).filter(Boolean)
          : [];
        const bpProbeText = [bpMechanism, bpOpening, ...bpBeats].join("\n");
        const bpIssues = [
          ...lintDirectorV7ConceptRedlines({
            text: bpProbeText,
            endingText: `${bpBeats[bpBeats.length - 1] || ""} ${bpEnding}`.trim(),
            title: bpTitle,
            authorizedText: draftAuthorizedContext,
            recentTopics: libraryBundle?.recentTopics || [],
            path: "/blueprint",
            subjectLabel: "Stage-1 蓝图"
          }),
          ...findBlueprintQuoteRedlineIssues(`${bpProbeText}\n${bpEnding}`, {
            libraryBundle,
            authorizedText: draftAuthorizedContext,
            path: "/blueprint",
            subjectLabel: "Stage-1 蓝图"
          })
        ];
        if (bpIssues.length > 0) {
          blueprintRejections.push({ message: "Stage-1 蓝图触发冷却或喜剧红线", details: bpIssues });
          allRejections.push(blueprintRejections[blueprintRejections.length - 1]);
          if (bpAttempt === 1) {
            throw createV7ContractExhaustedError("Stage-1 蓝图连续两次触发近期特征梗冷却或喜剧红线", allRejections);
          }
          continue;
        }
        if (bpTitle && bpMechanism && bpBeats.length >= 3) {
          activeBlueprint = [
            `【不剧透短标题】《${bpTitle}》`,
            `【核心喜剧机制】${bpMechanism}`,
            `【开场 5 秒钩子】${bpOpening}`,
            `【四拍严密因果链】\n${bpBeats.map((b, idx) => `${idx + 1}. ${b}`).join("\n")}`,
            `【高潮反转与干脆定格】${bpEnding}`,
            (draftInput.planState?.lockedDialogue || []).length
              ? `【锁定必留原话台词】\n${draftInput.planState.lockedDialogue.map((l) => `- 「${l}」`).join("\n")}`
              : ""
          ]
            .filter(Boolean)
            .join("\n\n");
          if (!workingTitle) workingTitle = bpTitle;
        } else {
          activeBlueprint = buildBlueprintFromPlanState(draftInput.planState);
        }
        break;
      }
      steps.push({
        step: "blueprint",
        provider: "Gemini",
        model: geminiStage1.model,
        providerCalls: blueprintCalls,
        rejections: blueprintRejections
      });
    } else if (needsStage1Blueprint) {
      const stage1BasePrompt = [
        libraryBundle?.authorityBlock || "",
        draftEngineSection ? `\n${draftEngineSection}` : "",
        draftMotifCooldownBlock ? `\n${draftMotifCooldownBlock}` : "",
        `\n## 【作者已确认的故事核心构想（必须 100% 兑现）】`,
        JSON.stringify(draftInput.planState, null, 2),
        `\n请将作者的上述构想扩写为逻辑闭环、无降智梦境跳跃的【单集五段式喜剧蓝图】（时长约 ${targetSec} 秒${fixedName ? `，核心出镜主角包含「${fixedName}」` : ""}；全篇控制在 320–480 字，每拍一句话写清具体动作与因果，结尾必须带不可逆代价或旧话/旧物回扣）：`,
        `【不剧透短标题】`,
        `【核心喜剧机制】`,
        `【开场 5 秒钩子】`,
        `【四拍严密因果链】（1..4）`,
        `【高潮反转与干脆定格】`
      ]
        .filter(Boolean)
        .join("\n");

      const blueprintRejections = [];
      let blueprintCalls = 0;
      for (let bpAttempt = 0; bpAttempt < 2; bpAttempt += 1) {
        const bpRetryNote = blueprintRejections.length
          ? `\n\n【上一轮蓝图触发冷却或红线被驳回，必须立即更换切口并修正】：${blueprintRejections[blueprintRejections.length - 1].details.map((d) => d.reason).join("；")}`
          : "";
        blueprintCalls += 1;
        totalCalls += 1;
        const stage1Comp = await this.requestText({
          model: this.baseModel,
          systemPrompt: STAGE1_TOPICS_SYSTEM_PROMPT,
          prompt: stage1BasePrompt + bpRetryNote,
          maxCompletionTokens: 1100,
          temperature: 0.68,
          topP: 0.9,
          enableThinking: true,
          reasoningEffort: "low",
          minThink: 140,
          maxThink: 700,
          prefillAfterThink: "【不剧透短标题】"
        });
        const parsedBp = parseStage1Blueprints(stage1Comp.content, {
          characterNames: libraryBundle?.characterNames || [],
          fixedCharacterName: fixedName,
          targetDurationSeconds: targetSec
        })[0];

        if (parsedBp) {
          const bpIssues = [
            ...lintDirectorV7ConceptRedlines({
              text: `${parsedBp.tagline || ""} ${parsedBp.openingHook || ""} ${parsedBp.coreConflict || ""} ${parsedBp.escalationSecond || ""}`,
              endingText: parsedBp.endingTwist || "",
              title: parsedBp.title || "",
              authorizedText: draftAuthorizedContext,
              recentTopics: libraryBundle?.recentTopics || [],
              path: "/blueprint",
              subjectLabel: "Stage-1 蓝图"
            }),
            ...findBlueprintQuoteRedlineIssues(parsedBp.rawBlueprint || "", {
              libraryBundle,
              authorizedText: draftAuthorizedContext,
              path: "/blueprint",
              subjectLabel: "Stage-1 蓝图"
            })
          ];
          if (bpIssues.length > 0) {
            blueprintRejections.push({ message: "Stage-1 蓝图触发冷却或喜剧红线", details: bpIssues });
            allRejections.push(blueprintRejections[blueprintRejections.length - 1]);
            if (bpAttempt === 1) {
              throw createV7ContractExhaustedError("Stage-1 蓝图连续两次触发近期特征梗冷却或喜剧红线", allRejections);
            }
            continue;
          }
          activeBlueprint = [
            parsedBp.rawBlueprint,
            (draftInput.planState?.lockedDialogue || []).length
              ? `【锁定必留原话台词】\n${draftInput.planState.lockedDialogue.map((l) => `- 「${l}」`).join("\n")}`
              : ""
          ]
            .filter(Boolean)
            .join("\n\n");
          if (!workingTitle) workingTitle = parsedBp.title;
        } else {
          activeBlueprint = buildBlueprintFromPlanState(draftInput.planState);
        }
        break;
      }
      steps.push({
        step: "blueprint",
        provider: DIRECTOR_V7_PROVIDER,
        model: this.baseModel,
        providerCalls: blueprintCalls,
        rejections: blueprintRejections
      });
    } else {
      activeBlueprint = buildBlueprintFromPlanState(draftInput.planState);
    }

    const stage2Rejections = [];
    let stage2Calls = 0;
    let firstAttemptSnapshot = null;
    let verifiedParsed = null;

    const maxStage2Attempts = 3;
    const useGeminiDirectStage2 = Boolean(geminiStage1?.client) && (
      this.config.stage2Backend === "gemini"
      || (
        this.config.stage2Backend !== "lora"
        && (
          !String(this.config.baseUrl || "").trim()
          || Boolean(this.localLifecycle?.canAutoManage?.(this.config.baseUrl))
          || isLocalQuantLoopbackUrl(this.config.baseUrl)
        )
      )
    );
    const stage2GeminiModel = useGeminiDirectStage2
      ? (geminiStage1.reviewModel || geminiStage1.model)
      : "";
    const stage2GeminiThinkingLevel = useGeminiDirectStage2
      ? (geminiStage1.reviewThinkingLevel || geminiStage1.thinkingLevel || "")
      : "";

    const executeStage2Loop = async () => {
    for (let attempt = 0; attempt < maxStage2Attempts; attempt += 1) {
      const revisionSection = draftInput.existingDraft
        ? [
            `\n## 【待修订的上一版剧本】\n${draftInput.existingDraft.storyText}`,
            draftInput.revisionInstruction
              ? `\n## 【作者本轮修改指令（最高优先级，定点落实并演成完整小拍）】\n${draftInput.revisionInstruction}\n（未涉及场次保持不动；作者点名新增或改动的这一拍严禁只做干巴巴字面插句，须顺势补齐前置触发小动作、贴合人设的近景微表情或轻量视觉氛围，再自然落到该句台词。）`
              : ""
          ].join("\n")
        : "";

      const lintFeedback = stage2Rejections.length
        ? `\n\n## 【上一版未通过 OOC 与格式红线核验，本次重写必须彻底修复以下违规点】\n${stage2Rejections[stage2Rejections.length - 1].details
            .map((d, idx) => `${idx + 1}. [${d.code}] ${formatStage2LintRetryReason(d, libraryBundle)}`)
            .join("\n")}`
        : "";

      const wordRangeSpec = targetSec < 65
        ? `${Math.max(650, Math.round(targetSec * 14))}–${Math.max(1200, Math.round(targetSec * 24))} 字`
        : (useGeminiDirectStage2 ? "950–1750 字" : "1100–2100 字");
      const stage2AuthorityBlock = buildStage2ScopedAuthorityBlock(libraryBundle, {
        activeBlueprint,
        workingTitle,
        draftInput,
        fixedName
      });
      const stage2BlueprintForPrompt = dequoteOverlongBlueprintDraftLines(activeBlueprint, {
        libraryBundle,
        lockedDialogue: draftInput.planState?.lockedDialogue || []
      });
      const stage2Prompt = [
        stage2AuthorityBlock,
        `\n## 【本集五段式喜剧演出蓝图】\n${stage2BlueprintForPrompt}`,
        revisionSection,
        `\n## 【演出与篇幅规格】`,
        `- 目标总时长：约 ${targetSec} 秒（共 3–4 场，最多不超过 5 场；场号头标清连续起止秒数，如 **1　内　客厅　夜　（0–20 秒）**）`,
        useGeminiDirectStage2
          ? `- 目标总字数：${wordRangeSpec}，每段动作行只用 1–2 句极简冷面分镜白描把夸张卡通画面写透（零腻歪贴纸形容词堆砌、零全身石化），最后一拍按蓝图题型打出「零解释客观画面铁证暴击 + 1–2 秒静音留白 + 2–6 字极简冷问/点名切黑」或「单点死磕的大白话回旋镖尾刀台词」，干脆切黑定格`
          : `- 目标总字数：${wordRangeSpec}，把肢体微动作、道具位置错位与 1–2 秒静音反应停顿演足，在反转最高点干脆切黑定格，严禁拖泥带水总结陈词`,
        `- 空间与节奏纪律：按动作需要交代在场角色、宠物与核心道具相对家具的清晰位置（严禁把静止宠物挂在跑动角色的“脚边”），动作须直观极简且每 12–15 秒有一句实质短台词推进（严禁连续 18 秒以上靠「唔/呃/啊」硬撑独角哑剧）；全程严禁写嘴角碎屑/白奶粉胡子/奶油酱渍等细碎嘴边污渍（改用空罐、小勺、包装盒等干净实体道具状态当铁证）`,
        `- 台词行硬格式（必守）：严禁把角色说话只写在动作叙述句引号里或漏写「> 」，每一句角色开口台词必须单独成行并严格写成「> 标准角色名：台词原话」（全片须有 6–16 行「> 角色名：台词」，绝对禁止把平板提示/手机弹窗/系统语音/旁白写成台词说话人！）`,
        fixedName ? `- 固定主角「${fixedName}」必须在场并按其人设称谓说话行动` : "",
        (draftInput.planState?.lockedDialogue || []).length
          ? `- 必须在对应角色台词行中原样包含以下锁定台词：${draftInput.planState.lockedDialogue.map((l) => `「${l}」`).join("、")}`
          : "",
        lintFeedback,
        `\n请直接从第一场场号头（**1　...**）开始输出完整分场剧本：`
      ]
        .filter(Boolean)
        .join("\n");

      stage2Calls += 1;
      totalCalls += 1;
      let stage2RawContent = "";
      if (useGeminiDirectStage2) {
        if (typeof geminiStage1.client.requestCompletion === "function") {
          const geminiComp = await geminiStage1.client.requestCompletion({
            prompt: stage2Prompt,
            systemPrompt: STAGE2_GEMINI_DEADPAN_SYSTEM_PROMPT,
            model: stage2GeminiModel,
            maxCompletionTokens: 8192,
            ...(stage2GeminiThinkingLevel ? { thinkingLevel: stage2GeminiThinkingLevel } : {}),
            responseMimeType: "text/plain"
          });
          assertCompletionNotContentFiltered(geminiComp, "Gemini");
          assertCompletionNotTruncated(geminiComp, "Gemini");
          stage2RawContent = String(geminiComp?.content || "").trim();
        } else {
          const geminiJson = await geminiStage1.client.generateJson({
            prompt: `${stage2Prompt}\n\n请只输出 JSON 对象：{"screenplay":"完整分场剧本纯文本"}`,
            systemPrompt: `${STAGE2_GEMINI_DEADPAN_SYSTEM_PROMPT}\n只输出一个合法 JSON 对象：{"screenplay":"完整分场剧本纯文本"}。`,
            model: stage2GeminiModel,
            maxCompletionTokens: 8192,
            ...(stage2GeminiThinkingLevel ? { thinkingLevel: stage2GeminiThinkingLevel } : {})
          });
          stage2RawContent = String(geminiJson?.screenplay || "").trim();
        }
      } else {
        const stage2Comp = await this.requestText({
          model: this.loraModel,
          systemPrompt: STAGE2_LORA_SYSTEM_PROMPT,
          prompt: stage2Prompt,
          maxCompletionTokens: 3600,
          temperature: attempt === 0 ? 0.65 : (attempt === 1 ? 0.55 : 0.45),
          topP: 0.88,
          enableThinking: false,
          reasoningEffort: "off"
        });
        stage2RawContent = stage2Comp.content;
      }

      const { issues, parsed } = lintDirectorV7Script(stage2RawContent, {
        libraryBundle,
        creatorContext: draftInput.creatorContext,
        planState: draftInput.planState,
        blueprintText: activeBlueprint,
        title: workingTitle
      });

      if (attempt === 0) {
        firstAttemptSnapshot = parsed;
      }

      if (issues.length) {
        const preview = String(stage2RawContent || "").replace(/\s+/gu, " ").slice(0, 180);
        console.warn(
          `[DirectorV7 Stage-2] attempt=${attempt + 1}/${maxStage2Attempts} rejected (${issues.map((i) => i.code).join(",")}): ${preview}`
        );
        stage2Rejections.push({
          message: "Stage-2 分场剧本触发 OOC 或格式红线",
          details: issues
        });
        allRejections.push(stage2Rejections[stage2Rejections.length - 1]);
        if (attempt === maxStage2Attempts - 1) {
          throw createV7ContractExhaustedError("Stage-2 分场剧本连续三次未通过资料库红线或格式核验", allRejections);
        }
        continue;
      }

      verifiedParsed = parsed;
      break;
    }
    };

    if (useGeminiDirectStage2) {
      await executeStage2Loop();
    } else {
      await this.localLifecycle.withLocalServer(
        this.config.baseUrl,
        { loraModel: this.loraModel },
        executeStage2Loop
      );
    }

    steps.push({
      step: "screenplay",
      provider: useGeminiDirectStage2 ? "Gemini" : DIRECTOR_V7_PROVIDER,
      model: useGeminiDirectStage2 ? stage2GeminiModel : this.loraModel,
      providerCalls: stage2Calls,
      rejections: stage2Rejections
    });

    const finalStoryText = draftInput.draftFormat === "prose"
      ? renderScreenplayAsProse(verifiedParsed.storyText)
      : verifiedParsed.storyText;

    const finalTitle = clampStr(
      workingTitle
        || stripTitleBrackets(draftInput.existingDraft?.title || "")
        || clampStr(draftInput.planState?.premise || "群像日常新篇", 24),
      80
    );
    const suggestedFixedCharacter = draftInput.creatorContext?.fixedCharacter
      ? ""
      : inferSuggestedFixedCharacter(finalStoryText, libraryBundle, {
          workingTitle: finalTitle,
          dialogueLines: verifiedParsed.dialogueLines
        });
    const suggestedVertical = draftInput.creatorContext?.vertical
      ? ""
      : (libraryBundle?.series ? `${libraryBundle.series}二次元群像冷面喜剧短片` : "二次元群像日常冷面喜剧短片");

    const aiFilledDetails = [
      needsStage1Blueprint
        ? (geminiStage1?.client
            ? `Stage-1 云端 Gemini 4 旗舰编剧脑（${geminiStage1.model}）按系列人物卡极速补齐四拍物理因果链`
            : `Stage-1 原生编剧脑（${this.baseModel}）按系列人物卡补齐四拍物理因果链`)
        : (useGeminiDirectStage2
            ? `严格按已确认四拍策划单直接送入云端 Gemini 4 冷面台本脑（${stage2GeminiModel}）`
            : "严格按已确认四拍策划单直接送入云端 A100 V7 台本微调脑"),
      useGeminiDirectStage2
        ? `Stage-2 云端 Gemini 4 冷面台本脑（${stage2GeminiModel}）极简白描直出 ${verifiedParsed.scenes.length} 场分场演出稿`
        : `Stage-2 云端 A100 V7 台本微调脑（${this.loraModel}）零思考漂移直出 ${verifiedParsed.scenes.length} 场分场演出稿`
    ];
    const notes = [
      `全片共 ${verifiedParsed.scenes.length} 场、${verifiedParsed.dialogueLines.length} 句对白，预估时长约 ${verifiedParsed.estimatedSeconds} 秒。`,
      stage2Rejections.length
        ? `首轮草稿检出 ${stage2Rejections[0].details.length} 项资料库红线偏差，已在第 2 轮自动重写清零。`
        : "首轮直出即通过资料库称谓、字数与物理 OOC 红线全项核验。"
    ];

    const draftCandidate = {
      title: finalTitle,
      storyText: finalStoryText,
      estimatedSeconds: verifiedParsed.estimatedSeconds,
      suggestedFixedCharacter,
      suggestedVertical,
      dialogueLines: verifiedParsed.dialogueLines,
      aiFilledDetails,
      notes
    };

    const contractOptions = {
      creatorContext: draftInput.creatorContext,
      planState: draftInput.planState
    };

    let validatedDraft;
    try {
      validatedDraft = ensureDirectorPlanDraftContract(draftCandidate, contractOptions);
    } catch (error) {
      if (error instanceof OutputContractError) {
        allRejections.push({ message: error.message, details: Array.isArray(error.details) ? error.details : [] });
        throw createV7ContractExhaustedError(error.message, allRejections);
      }
      throw error;
    }

    if (libraryBundle?.series) {
      validatedDraft = {
        ...validatedDraft,
        libraryRefs: libraryBundle.refs,
        memeCandidateCount: libraryBundle.memes.length,
        ...(libraryBundle.styleBible ? { styleBible: libraryBundle.styleBible } : {})
      };
    }

    return {
      draft: validatedDraft,
      initialDraftForPolish: draftCandidate,
      blueprintText: activeBlueprint,
      metadata: {
        [STORY_PLANNER_STAGE]: {
          provider: DIRECTOR_V7_PROVIDER,
          model: activeUiModel,
          ...(geminiStage1?.client ? { stage1Provider: "Gemini", stage1Model: geminiStage1.model } : { baseModel: this.baseModel }),
          ...(useGeminiDirectStage2
            ? { stage2Provider: "Gemini", stage2Model: stage2GeminiModel }
            : { loraModel: this.loraModel }),
          providerCalls: totalCalls,
          rejections: allRejections,
          steps
        }
      }
    };
  }
}

function normalizeTopicKey(title) {
  return String(title || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}
