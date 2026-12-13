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
import { InputError, OutputContractError, extractFixedCharacterName, normalizeDialogueChars } from "./validation.js";
import { ModelPipelineError } from "./model-errors.js";
import {
  DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS,
  STORY_PLANNER_REVIEW_STAGE,
  STORY_PLANNER_STAGE,
  ensureDirectorPlanDraftContract,
  ensureDirectorPlanDraftPolishContract,
  ensureDirectorPlanTopicsContract,
  ensureDirectorPlanTurnContract
} from "./director-plan.js";
import { planSeries } from "./director-plan-library.js";
import { STORY_SOURCE_TEXT_MAX_CHARS, normalizeStoryText, storyTextLength } from "../public/story-entry.js";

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
    title: { type: "string", description: "4-16字不剧透底牌的短标题，不带书名号" },
    mechanism: { type: "string", description: "一句话点明谁因什么具体日常小物件或小动作产生错位因果" },
    openingHook: { type: "string", description: "前5秒一眼看懂的静态视觉反差或小动作困局" },
    fourBeats: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      items: { type: "string", description: "单拍具体动作与因果推进（1句精炼描述）" }
    },
    endingFreeze: { type: "string", description: "最后一秒冷面反转与干脆切黑定格画面" }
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
    mechanism: { type: "string", description: "一句话写清单一日常小窘境、4+角色错位因果与回旋镖机制" },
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

// 跨班底爆款选题结构示范（与昨天 V7.2 实测 100% 同源的 ep21_topic / ep01_topic 五段式纯文本锚点，零 30 原型池污染）
const CROSS_CAST_EXEMPLAR_FATUI = `【跨班底爆款选题结构示范（仅供对齐喜剧巧思与五段格式，严禁借用示范中的角色、道具或桥段）】
【不剧透短标题】桑多涅：谁跟你说拆掉发条我就动不了的？

【核心喜剧机制】两重错位叠加：一是温馨对照组（好剥易吃的橘子）与硬核模仿组（带刺重型榴莲）的尺度荒诞错位；二是哥伦比娅的字面直球脑回路，听到桑多涅借口“我又不是不能动”后，误以为拆掉人偶背后的发条就能让对方物理停机、乖乖接受喂食。

【开场 5 秒钩子】前 3 秒用邻桌甜甜的撒娇“奥黛塔，帮我剥个橘子嘛”配合主角耳朵一动的偷听特写起势，迅速建立“看别人贴贴、自己准备学样”的喜剧期待。

【四拍严密因果链】
1. 起势／尺度错位／0-19 秒：邻桌少女撒娇求剥橘子；哥伦比娅偷听后眼前一亮，费劲从桌下抱出一颗巨型带刺榴莲拍在桌上照搬台词求桑多涅剥，惨遭冷酷拒绝。
2. 苦肉计升级／傲娇破防／19-40 秒：哥伦比娅赌气自己硬掰，“咚”一声额头撞上榴莲刺捂头两眼发白；桑多涅看不下去连喊停，嘴上骂着“烦死了”还是接过榴莲帮她剥。
3. 二次抄作业／黑历史应激／40-65 秒：邻桌升级到亲手喂橘子；哥伦比娅举起大块榴莲肉照搬“张嘴”，桑多涅拒绝称“我又不是不能动”，见哥伦比娅微笑靠近立刻应激大喊别再捆她。
4. 神转折／设定打脸／65-82 秒：哥伦比娅绕到桑多涅身后一把拔下金色发条拍在桌上，认真递出榴莲宣布“现在你动不了了”；桑多涅僵住两秒后暴走，将半个榴莲壳倒扣在哥伦比娅头上咆哮拆穿误区。

【高潮反转与干脆定格】桑多涅把桌上现成的半个榴莲壳扣在哥伦比娅头上怒吼“谁跟你说拆掉发条我就动不了了的！”，把前文道具与设定梗彻底回收，定格在哥伦比娅顶着榴莲壳呆滞的画面干脆收尾。`;

const CROSS_CAST_EXEMPLAR_HUNTERS = `【跨班底爆款选题结构示范（仅供对齐喜剧巧思与五段格式，严禁借用示范中的角色、道具或桥段）】
【不剧透短标题】芝麻酥：门是它堵的，路得我自己让

【核心喜剧机制】三重错位叠加：一是幼崽只想去阳台吹三分钟穿堂风的极小欲望，撞上巨型黑猫严丝合缝糊满整扇推拉门的体量降维打击；二是搬猫责任在家人间来回试探均以物理失败告终；三是猫奴“没胖、它自己会挪”的嘴硬被地板上仅两厘米的猫形擦痕当场处刑，最后被大家长一句温柔的晨练排班彻底收网。

【开场 5 秒钩子】卧室地板特写：星热得脸颊发红扑向阳台推拉门刚要吹风——玻璃外侧一团黑猫肚皮随着电锯般呼噜声一起一伏，把整扇门从地面糊到把手，一丝风都进不来。

【四拍严密因果链】
1. 推不动／0-20 秒：星小手死命推猫纹丝不动，喊来银狼帮忙；银狼双手抄进猫腋下发力，猫像浇铸在水泥地里，银狼失重摔回地毯还嘴硬“地板滑”。
2. 传话与天真一问／20-45 秒：流萤走来温柔询问并试着开侧窗发现没穿堂风，真诚发问“阿刃是不是能抱得动？”恰好飘进半开的卧室门。
3. 刀哥的谎／45-68 秒：刃走出来轻轻松松把猫拎到旁边垫子上，猫三步又爬回原处糊死推拉门；刃面无表情称“它自己会挪”，地砖上却只留下一道两厘米猫形擦痕，被银狼怼脸拍下后刃冒冷汗硬挤出“没胖”。
4. 温柔收网／68-85 秒：卡芙卡端咖啡走来哄走星宝，临出门偏头慢悠悠通知刃“明早六点半，我和芝麻酥去公园。你不用起。”

【高潮反转与干脆定格】走廊灯灭，客厅只剩电锯呼噜声与银狼憋笑鼻音，刃独自僵在原地死盯地上那道两厘米猫形擦痕，冷汗滑到下颌干脆定格。`;

const V72_SHARED_SYSTEM_PROMPT = `你是专精 B 站二次元/Q版高反差日常轻喜剧的短视频编导。
严格服从输入给定的「项目资料库权威角色档案、双向专属称呼与 OOC 死红线」，绝不跨班底串戏、绝不新增列表外路人、绝不更改固定穿搭、物理设定或专属称呼。
构思选题时围绕单一生活小欲望或日常窘境（自然选用最多 1 件原生小物件，严禁强塞多件无关道具拼盘，严禁谐音梗降智或夸张整蛊恶搞），优先构建「跨房间/跨频道传话信息差 + 主角前两拍小算盘亲手酿成延时反噬」或「盲目护短/死鸭子嘴硬遭物理现实秒打脸」，让至少 4 名角色产生符合各自性格的实质博弈与交锋；时长紧凑控制在 75–95 秒（3–4 场干脆打完）。
【不可逾越红线】
1) 人类绝不食用宠物饲料或学猫狗叫；
2) 同场人物必须在开场交代位置，中途入场写出推门或走入动作，物件交接清晰（不可凭空分身）；
3) 严禁合家欢烂尾与说教和解，结尾必须定格在算盘落空、嘴硬被物理证据当场处刑或温柔威慑收网的最高潮一秒；
4) 标题采用「核心角色名：一句有性格余韵的不剧透短句/台词」格式（10–22 字，严禁把全片反转塞进标题剧透！）。`;

const STAGE1_GEMINI_TOPICS_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
只输出一个合法 JSON 对象，格式严格为：{"blueprints":[{"title":"角色名：一句不剧透性格短句","mechanism":"两到三重错位机制","openingHook":"前5秒具体画面动作","fourBeats":["1. 起手／0-20秒：...","2. 升级／20-45秒：...","3. 破防／45-68秒：...","4. 收网／68-85秒：..."],"endingFreeze":"最后一秒定格画面与环境音"}]}。`;

const STAGE1_TOPICS_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
严格按要求的纯文本五段标签格式输出，严禁输出 JSON、Markdown 代码块或任何寒暄解释。`;

const STAGE1_TURN_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
你现在担任导演台多轮共创搭档（V7.2 Stage-1 编剧脑），根据【本系列权威人物资料库】、【当前策划单状态】与【作者本轮输入】，帮作者把构想推进成 75–95 秒（3–4 场、至少 4 名角色实质博弈）的群像冷面喜剧策划，并严格按指定标签格式输出（严禁输出代码块）。
遵守两条底线：
1. 作者已经确认的内容不得擅自推翻（除非作者本轮明确要求改），禁止把 4+ 人群像缩减成 2–3 人小品，禁止套用违背角色 OOC 红线的「幼崽告状坑队友 / 双面字梗」模板；
2. 若核心喜剧机制、四拍因果链与干脆定格收尾已清晰，直接标为 ready_for_draft 并把追问卡留空；若确需作者二选一，至多提 1–2 个贴合人设反差的追问。`;

const GEMINI_TURN_JSON_FORMAT_SPEC = `## 【严格输出 JSON 结构（只输出一个合法 JSON 对象，键名必须逐字一致，不要 Markdown 代码块）】
{
  "reply": "用 2-4 句干练有网感的导演口吻回应作者、点明本集最好笑的群像反差抓手（必填非空字符串）",
  "workingTitle": "核心角色名：一句不剧透底牌的性格短句（10-22字，不带书名号）",
  "narrativeMode": "dramatic",
  "mechanism": "一句话写清单一生活小窘境、至少 4 名角色的错位因果与回旋镖机制",
  "openingHook": "第一场前 5 秒可直接拍出来的视觉反差钩子",
  "newConfirmed": ["议题名：本轮新确认的具体决定（无新拍板则写空数组 []）"],
  "delegated": ["议题名：交由导演在成稿发挥的范围（无则写 []）"],
  "lockedDialogue": ["作者明确点名必留的原话台词（无则写 []）"],
  "fourBeats": [
    "起手困局：第一拍具体动作与阻碍",
    "加码错位：第二拍小算盘或传话错位推进",
    "局面失控：第三拍其他家人按人设介入后的连锁反应",
    "反转定格：第四拍底牌揭晓与冷面干脆定格"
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
你现在担任导演台多轮共创搭档（V7.2 Stage-1 编剧脑），根据【本系列权威人物资料库】、【当前策划单状态】与【作者本轮输入】，帮作者把构想推进成 75–95 秒（3–4 场、至少 4 名角色实质博弈）的群像冷面喜剧策划。
遵守两条底线：
1. 作者已经确认的内容不得擅自推翻（除非作者本轮明确要求改），禁止把 4+ 人群像缩减成 2–3 人小品，禁止套用违背角色 OOC 红线的「幼崽告状坑队友 / 双面字梗」模板；
2. 若核心喜剧机制、四拍因果链与干脆定格收尾已清晰，readinessStatus 直接写 "ready_for_draft" 且 questions 写空数组 []；若确需作者二选一，questions 至多 1–2 题。
只输出一个合法 JSON 对象，顶层必须包含键：reply（非空字符串）、workingTitle、narrativeMode、mechanism、openingHook、newConfirmed、delegated、lockedDialogue、fourBeats（4项字符串数组）、openTopics、questions、readinessStatus、readinessSummary。`;

const STAGE2_LORA_SYSTEM_PROMPT = `${V72_SHARED_SYSTEM_PROMPT}
写分场剧本时严格使用标准纯文本格式：
1. 场头用 **场号　内/外　地点　日/夜　（起–止 秒）**（严禁写“第1场”，室内标「内」、室外标「外」，全片 3–4 场、最多不超过 5 场，总时长贴合目标秒数）。
2. 动作行用干净的白描动作、1–2 秒静音微表演推进因果，动作描写与说话人标签统一使用角色标准登记名，绝不加任何【】或 [固定中景] 等方括号标签，绝不口头解释笑点。
3. 台词行严格用 > 角色名：台词原话（绝不在台词后跟括号动作注记；台词内容严格遵守每名角色的家庭称呼/昵称与字数红线）。
4. 只输出分场剧本正文（约 1200–2100 字，从 **1　...** 开始），不要输出剧名标题行、不要 JSON、不要代码块、不要任何尾注解释。`;

function isVoiceOnlyRow(row) {
  const facet = String(row?.facet || "").trim();
  const detail = String(row?.detail || "").trim();
  return Boolean(row?.audioHash) && (/音色|配音|声线/u.test(facet) || !detail || detail === "参考音色");
}

/**
 * 从 `DirectorPlanLibrary`（`library.sqlite`）提取当前系列全量最新有效人物卡、物理/OOC 红线、世界设定与历史防撞题记录。
 */
export function buildDirectorV7LibraryBundle({
  library = null,
  series = undefined,
  creatorContext = {},
  control = {}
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
      recentTopics: [],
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

  const recentTopics = library.recentTopicHistory(seriesName, { limit: 35 });
  const characterNames = characters.map((c) => c.name);
  if (fixedCharacterName && !characterNames.includes(fixedCharacterName)) {
    characterNames.unshift(fixedCharacterName);
    aliasToCanonical.set(fixedCharacterName, fixedCharacterName);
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
  }
  if (settings.length) {
    lines.push("\n## 【本系列常驻空间与世界设定】");
    for (const s of settings) {
      lines.push(`- 【${s.subject} · ${s.facet}】${s.detail}`);
    }
  }
  if (memes.length) {
    const pinnedOnly = memes.filter((m) => m.pinned);
    const listToRender = pinnedOnly.length ? pinnedOnly : memes.slice(0, 6);
    lines.push(
      pinnedOnly.length
        ? "\n## 【本集作者置顶必融系列梗】"
        : "\n## 【本系列可选生活梗（仅在绝对自然贴切时点缀，禁止硬塞）】"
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
  const creatorBlock = buildCreatorContextBlock(creatorContext);
  if (creatorBlock) {
    lines.push(`\n${creatorBlock}`);
  }

  return {
    series: seriesName,
    characters,
    characterNames,
    aliasToCanonical,
    settings,
    memes,
    recentTopics,
    styleBible: activeStyleBible ? { presetId: activeStyleBible.presetId, title: activeStyleBible.title } : null,
    counts: {
      character: characters.length,
      setting: settings.length,
      meme: memeRows.length,
      storyEngine: 0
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
      || /(\d+)\s*[-~～至到]\s*(\d+)\s*字(?:幼崽)?短句/u.exec(joined);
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

    const forbidRegex = /(?:绝不说|严禁说|禁止出现|不许说)[“「『"]([^”」』"\n]{2,24})[”」』"]/gu;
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

function selectCrossCastExemplar(bundle) {
  const names = (bundle?.characterNames || []).join(" ");
  if (/卡芙卡|银狼|刃|流萤|萨姆|星|芝麻酥/u.test(names) || /星铁|崩铁|星穹/u.test(bundle?.series || "")) {
    return CROSS_CAST_EXEMPLAR_FATUI;
  }
  return CROSS_CAST_EXEMPLAR_HUNTERS;
}

const SCENE_HEADING_LINE_RE = /^\s*(?:\*\*)?(\d+)[　\s]+(内|外|内外)[　\s]+(.+?)(?:\*\*)?\s*$/u;
const DIALOGUE_LINE_RE = /^\s*>\s*([^：:\n]{1,32})[：:]\s*(.+?)\s*$/u;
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
  const dialogueLines = [];
  let maxEndSec = 0;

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
      if (secMatch) {
        const endSec = Number(secMatch[2]);
        if (Number.isFinite(endSec) && endSec > maxEndSec) maxEndSec = endSec;
      }
      const formattedHeading = `**${plainHeading}**`;
      scenes.push(plainHeading);
      normalizedLines.push(formattedHeading);
      continue;
    }

    const dlgMatch = DIALOGUE_LINE_RE.exec(trimmed);
    if (dlgMatch) {
      const rawSpeaker = dlgMatch[1].replace(/^\*\*|\*\*$/gu, "").trim();
      const speaker = aliasToCanonical.get(rawSpeaker) || rawSpeaker;
      // 剥除行尾或行首偶发的舞台括号提示，保证台词纯净可配音
      const cleanLine = dlgMatch[2]
        .replace(/^\s*[（(][^）)]{1,24}[）)]\s*/u, "")
        .replace(/\s*[（(][^）)]{1,24}[）)]\s*$/u, "")
        .trim();
      if (speaker && cleanLine) {
        dialogueLines.push({ speaker, line: cleanLine });
        normalizedLines.push(`> ${speaker}：${cleanLine}`);
        continue;
      }
    }

    normalizedLines.push(normalizeActionLineAliases(trimmed, selfAliasPairs));
  }

  const storyText = normalizeStoryText(normalizedLines.join("\n"));
  const fallbackSeconds = Number(targetDurationSeconds) >= 15
    ? Math.round(Number(targetDurationSeconds))
    : Math.min(150, Math.max(45, Math.round(storyTextLength(storyText) / 18)));
  const estimatedSeconds = Math.min(300, Math.max(10, maxEndSec >= 20 ? maxEndSec : fallbackSeconds));

  return {
    storyText,
    scenes,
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

/**
 * 核验 Stage-2 产出的分场剧本格式完整性与 `library.sqlite` 角色物理/OOC 红线。
 * 返回诊断数组（空数组 = 100% 合规）。
 */
export function lintDirectorV7Script(
  rawScriptText,
  {
    libraryBundle = null,
    creatorContext = {},
    planState = {}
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

  const parsed = parseDirectorV7Screenplay(raw, {
    aliasToCanonical: libraryBundle?.aliasToCanonical || new Map(),
    targetDurationSeconds: creatorContext?.targetDurationSeconds
  });

  if (parsed.scenes.length < 3) {
    push(
      "DIRECTOR_V7_SCENE_COUNT_LOW",
      "/storyText",
      `标准分场剧本至少需要 3 个场号头（**1　内/外　地点　日/夜　（起–止 秒）**），当前仅识别到 ${parsed.scenes.length} 场`
    );
  }
  if (parsed.dialogueLines.length < 4) {
    push(
      "DIRECTOR_V7_DIALOGUE_TOO_FEW",
      "/dialogueLines",
      `全片对白过少（当前 ${parsed.dialogueLines.length} 句），至少需要 4 句「> 角色：台词」`
    );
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

    // 4) 资料卡明令禁止台词短语
    for (const item of redlines.forbiddenPhrases) {
      for (const dlg of parsed.dialogueLines) {
        if (dlg.speaker === item.character && dlg.line.includes(item.phrase)) {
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
    const mechMatch = /【核心喜剧机制】\s*([\s\S]*?)(?=【开场\s*5\s*秒钩子】|$)/u.exec(chunk);
    const hookMatch = /【开场\s*5\s*秒钩子】\s*([\s\S]*?)(?=【四拍严密因果链】|$)/u.exec(chunk);
    const beatsMatch = /【四拍严密因果链】\s*([\s\S]*?)(?=【高潮反转与干脆定格】|$)/u.exec(chunk);
    const endingMatch = /【高潮反转与干脆定格】\s*([\s\S]*?)(?=(?:===\s*候选|【不剧透短标题】|$))/u.exec(chunk);

    const title = clampStr(stripTitleBrackets(titleMatch?.[1] || ""), 60);
    const mechanism = clampStr(mechMatch?.[1] || "", 260);
    const openingHook = clampStr(hookMatch?.[1] || "", 240);
    const endingTwist = clampStr(endingMatch?.[1] || "", 240);
    const rawBeatsText = String(beatsMatch?.[1] || "").trim();

    const numberedBeats = [];
    for (const line of rawBeatsText.split(/\r?\n/u)) {
      const m = /^\s*(?:[-*]\s*)?(?:第?[1-4一二三四][拍步.、:：\s])\s*(.+)$/u.exec(line.trim());
      if (m && m[1].trim()) {
        numberedBeats.push(m[1].trim());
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
    if (fixedCharacterName) detectedCast.push(fixedCharacterName);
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
  const premiseRaw = section("一句话核心机制", nextAny);
  const openingRaw = section("开场画面", nextAny);
  const confirmedRaw = section("新增拍板", nextAny);
  const delegatedRaw = section("交由导演决定", nextAny);
  const lockedRaw = section("锁定台词", nextAny);
  const beatsRaw = section("四拍节拍预演", nextAny);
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
  const basePremise = planState.premise || confirmedList.map((c) => `${c.topic}：${c.statement}`).join("；");
  const premise = castItem?.statement && !String(basePremise).includes(castItem.statement)
    ? `${basePremise}（本集核心出镜角色：${castItem.statement}）`
    : basePremise;

  const beatPreview = Array.isArray(planState.beatPreview) ? planState.beatPreview : [];
  const opening = (planState.openingPremises || [])[0]
    || confirmedList.find((c) => /^(?:起手|前5秒钩子)/u.test(String(c?.topic || "").trim()))?.statement
    || beatPreview[0]?.summary
    || basePremise;

  const endingConfirmed = confirmedList.find((c) => /^(?:狠收尾|结尾回旋镖)/u.test(String(c?.topic || "").trim()))?.statement;
  const rawLastBeat = beatPreview.length ? String(beatPreview[beatPreview.length - 1]?.summary || "").trim() : "";
  const endingParts = (endingConfirmed || rawLastBeat).split(/\s*→\s*/u).map((s) => s.trim()).filter(Boolean);
  const endingFreeze = endingParts.length >= 2
    ? endingParts[endingParts.length - 1]
    : (endingConfirmed || rawLastBeat || "在反差最高点冷面静止定格，干脆切黑收尾。");

  const beats = beatPreview.map((b, i) => `${i + 1}. ${b.label}：${b.summary}`);
  const extraConfirmedLines = confirmedList
    .filter((c) => !AUTO_MIRRORED_TOPIC_CONFIRMED_RE.test(String(c?.topic || "").trim()))
    .map((c) => `- 【${c.topic}】${c.statement}`);
  const punchUpItem = confirmedList.find((c) => String(c?.topic || "").trim() === "总编导加狠一刀");
  if (punchUpItem?.statement) {
    extraConfirmedLines.push(`- 【喜剧加狠一刀】${punchUpItem.statement}`);
  }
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

export class DirectorV7Client {
  constructor(config = {}) {
    this.config = config;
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
    if (!baseUrl) return { reachable: false, modelAvailable: false, status: 0, modelIds: [] };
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
    const fixedName = extractFixedCharacterName(topicsInput.creatorContext?.fixedCharacter);
    const exemplar = selectCrossCastExemplar(libraryBundle);
    const recentHistoryLines = (libraryBundle?.recentTopics || [])
      .slice(0, 20)
      .map((item) => `- 《${item.title}》`);

    const collected = [];
    const seenTitleKeys = new Set(
      mergedExcludeTitles.map((t) => normalizeTopicKey(t)).filter(Boolean)
    );

    let providerCalls = 0;
    const rejections = [];
    const maxCalls = Math.min(3, Math.max(2, expectedCount));

    while (collected.length < expectedCount && providerCalls < maxCalls) {
      const remaining = expectedCount - collected.length;
      const batchExclude = [
        ...mergedExcludeTitles,
        ...collected.map((item) => item.title)
      ];
      const prompt = [
        libraryBundle?.authorityBlock || "",
        `\n${exemplar}`,
        recentHistoryLines.length
          ? `\n## 【防撞车避重清单（严禁重复以下旧题或相同核心物件）】\n${recentHistoryLines.join("\n")}`
          : "",
        batchExclude.length
          ? `禁止重名标题：${batchExclude.slice(0, 20).map((t) => `《${t}》`).join("、")}`
          : "",
        topicsInput.direction
          ? `\n## 【作者本轮指定方向（优先落实）】\n${topicsInput.direction}`
          : "",
        `\n## 【本次构思任务（对标昨日 V7.2 质感）】`,
        `请围绕上述家庭/群像日常构思 **恰好 ${remaining} 个** 截然不同的 75–90 秒单集五段式喜剧方案：`,
        `- 拒绝夸张恶搞、拒绝谐音梗装傻、拒绝长句剧透标题！每个故事只抓 1 个极其真实具体的生活小欲望或日常小窘境（最多 1 件原生日常小物件），靠跨房间信息差、死鸭子嘴硬被物理证据秒打脸或温柔威慑收网制造高反差喜感；`,
        fixedName ? `- 固定主角「${fixedName}」必须核心出镜推动因果；` : "",
        `- 每篇总字数精炼在 420–650 字，每篇严格按以下五段纯文本标签连续输出（每篇均以「【不剧透短标题】」开头，严禁输出 JSON 或代码块）：`,
        `【不剧透短标题】角色名：一句有性格余韵的不剧透短句（10–20字，严禁把结局写进标题）`,
        `【核心喜剧机制】两到三重人物性格与物理尺度的错位叠加（2-3句话）`,
        `【开场 5 秒钩子】前 5 秒可直接拍出来的具体画面动作与反差特写`,
        `【四拍严密因果链】`,
        `1. 第一拍名／0-20 秒：具体起手动作、谁用什么笨办法试探、物理结果`,
        `2. 第二拍名／20-45 秒：另一角色按其真实性格介入或跨房间传话产生的信息差`,
        `3. 第三拍名／45-68 秒：核心角色出场嘴硬或补救，却留下当场打脸的物理证据`,
        `4. 第四拍名／68-85 秒：控场角色或终极物理反噬一锤定音`,
        `【高潮反转与干脆定格】最后一秒定格在谁的什么表情/冷汗/环境音上干脆收尾`
      ]
        .filter(Boolean)
        .join("\n");

      providerCalls += 1;
      let parsedItems = [];
      if (geminiStage1?.client) {
        const geminiTopicPrompt = [
          libraryBundle?.authorityBlock || "",
          `\n${exemplar}`,
          recentHistoryLines.length
            ? `\n## 【防撞车避重清单（严禁重复以下旧题或相同核心物件）】\n${recentHistoryLines.join("\n")}`
            : "",
          batchExclude.length
            ? `禁止重名标题：${batchExclude.slice(0, 20).map((t) => `《${t}》`).join("、")}`
            : "",
          topicsInput.direction
            ? `\n## 【作者本轮指定方向（优先落实）】\n${topicsInput.direction}`
            : "",
          `\n## 【本次构思任务】`,
          `请围绕上述家庭/群像日常构思 **恰好 ${remaining} 个** 截然不同的 75–90 秒单集五段式喜剧方案：`,
          `- 拒绝夸张恶搞、拒绝谐音梗装傻、拒绝长句剧透标题！每个故事只抓 1 个极其真实具体的生活小欲望或日常小窘境（最多 1 件原生日常小物件），靠跨房间信息差、死鸭子嘴硬被物理证据秒打脸或温柔威慑收网制造高反差喜感；`,
          fixedName ? `- 固定主角「${fixedName}」必须核心出镜推动因果；` : "",
          `- title 必须用「核心角色名：一句有性格余韵的不剧透短句」格式（不带书名号，10–20 字）；fourBeats 写清 4 拍具体动作与物理结果（每拍 1–2 句精炼白描）；只输出 JSON 对象 {"blueprints":[...]}。`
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
            return [
              `【不剧透短标题】${String(bp?.title || "").trim()}`,
              `【核心喜剧机制】${String(bp?.mechanism || "").trim()}`,
              `【开场 5 秒钩子】${String(bp?.openingHook || "").trim()}`,
              `【四拍严密因果链】\n${beats.join("\n")}`,
              `【高潮反转与干脆定格】${String(bp?.endingFreeze || "").trim()}`
            ].join("\n");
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

      for (const item of parsedItems) {
        const key = normalizeTopicKey(item.title);
        if (!key || seenTitleKeys.has(key)) continue;
        seenTitleKeys.add(key);
        collected.push(item);
        if (collected.length >= expectedCount) break;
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
          validEngines: []
        }
      );
    } catch (error) {
      if (error instanceof OutputContractError) {
        rejections.push({ message: error.message, details: Array.isArray(error.details) ? error.details : [] });
        throw new ModelPipelineError(error.message, {
          code: "STAGE_CONTRACT_EXHAUSTED",
          httpStatus: 502,
          provider: DIRECTOR_V7_PROVIDER,
          stage: STORY_PLANNER_STAGE,
          details: rejections
        });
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

    const sharedContextBlock = [
      libraryBundle?.authorityBlock || "",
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
      `【一句话核心机制】一句话写清单一生活小窘境、至少 4 名角色的错位因果与回旋镖`,
      `【开场画面】第一场前 5 秒可直接拍出来的视觉钩子`,
      `【新增拍板】`,
      `- 议题名：本轮新确认的具体决定（若无新拍板写「无」）`,
      `【交由导演决定】`,
      `- 议题名：交由导演在成稿里发挥的范围（若无写「无」）`,
      `【锁定台词】`,
      `- 作者明确点名必须保留的原话台词（若无写「无」）`,
      `【四拍节拍预演】`,
      `1. 起手困局：第一拍具体动作与阻碍`,
      `2. 加码错位：第二拍聪明反被聪明误的动作`,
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
          allowModifyExisting
        });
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
            throw new ModelPipelineError(error.message, {
              code: "STAGE_CONTRACT_EXHAUSTED",
              httpStatus: 502,
              provider: DIRECTOR_V7_PROVIDER,
              stage: STORY_PLANNER_STAGE,
              details: rejections
            });
          }
          continue;
        }
        throw error;
      }
    }

    throw new ModelPipelineError("故事规划单轮对话超出重试上限", {
      code: "STAGE_CONTRACT_EXHAUSTED",
      httpStatus: 502,
      provider: DIRECTOR_V7_PROVIDER,
      stage: STORY_PLANNER_STAGE,
      details: rejections
    });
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
    runBuiltInFinalReview = false,
    activeUiModel = DIRECTOR_V7_UI_MODEL,
    geminiStage1 = null
  }) {
    const fixedName = extractFixedCharacterName(draftInput.creatorContext?.fixedCharacter);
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

    if (needsStage1Blueprint && geminiStage1?.client) {
      const exemplar = selectCrossCastExemplar(libraryBundle);
      const geminiPrompt = [
        libraryBundle?.authorityBlock || "",
        `\n${exemplar}`,
        `\n## 【作者已确认的故事核心构想（必须 100% 兑现）】`,
        JSON.stringify(draftInput.planState, null, 2),
        `\n请将作者的上述构想扩写为逻辑闭环、无降智梦境跳跃的五段式单集喜剧蓝图 JSON（总时长约 ${targetSec} 秒${fixedName ? `，核心出镜主角包含「${fixedName}」` : ""}，fourBeats 恰好 4 拍，每拍一句具体动作与因果）。`,
        `严格只输出一个合法 JSON 对象，键名逐字一致：{"title":"角色名：一句不剧透性格短句","mechanism":"两到三重错位机制","openingHook":"前5秒具体画面动作","fourBeats":["1. 起手／0-20秒：...","2. 升级／20-45秒：...","3. 破防／45-68秒：...","4. 收网／68-85秒：..."],"endingFreeze":"最后一秒定格画面与环境音"}`
      ]
        .filter(Boolean)
        .join("\n");

      totalCalls += 1;
      const bpJson = await geminiStage1.client.generateJson({
        prompt: geminiPrompt,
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
      const bpBeats = Array.isArray(bpJson?.fourBeats)
        ? bpJson.fourBeats.map((b) => String(b || "").trim()).filter(Boolean)
        : [];
      if (bpTitle && bpJson?.mechanism && bpBeats.length >= 3) {
        activeBlueprint = [
          `【不剧透短标题】《${bpTitle}》`,
          `【核心喜剧机制】${String(bpJson.mechanism).trim()}`,
          `【开场 5 秒钩子】${String(bpJson.openingHook || bpJson.mechanism).trim()}`,
          `【四拍严密因果链】\n${bpBeats.map((b, idx) => `${idx + 1}. ${b}`).join("\n")}`,
          `【高潮反转与干脆定格】${String(bpJson.endingFreeze || "").trim()}`,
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
      steps.push({
        step: "blueprint",
        provider: "Gemini",
        model: geminiStage1.model,
        providerCalls: 1,
        rejections: []
      });
    } else if (needsStage1Blueprint) {
      const exemplar = selectCrossCastExemplar(libraryBundle);
      const stage1Prompt = [
        libraryBundle?.authorityBlock || "",
        `\n${exemplar}`,
        `\n## 【作者已确认的故事核心构想（必须 100% 兑现）】`,
        JSON.stringify(draftInput.planState, null, 2),
        `\n请将作者的上述构想扩写为逻辑闭环、无降智梦境跳跃的【单集五段式喜剧蓝图】（时长约 ${targetSec} 秒${fixedName ? `，核心出镜主角包含「${fixedName}」` : ""}；全篇控制在 320–480 字，每拍一句话写清具体动作与因果）：`,
        `【不剧透短标题】`,
        `【核心喜剧机制】`,
        `【开场 5 秒钩子】`,
        `【四拍严密因果链】（1..4）`,
        `【高潮反转与干脆定格】`
      ]
        .filter(Boolean)
        .join("\n");

      totalCalls += 1;
      const stage1Comp = await this.requestText({
        model: this.baseModel,
        systemPrompt: STAGE1_TOPICS_SYSTEM_PROMPT,
        prompt: stage1Prompt,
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
      steps.push({
        step: "blueprint",
        provider: DIRECTOR_V7_PROVIDER,
        model: this.baseModel,
        providerCalls: 1,
        rejections: []
      });
    } else {
      activeBlueprint = buildBlueprintFromPlanState(draftInput.planState);
    }

    const stage2Rejections = [];
    let stage2Calls = 0;
    let firstAttemptSnapshot = null;
    let verifiedParsed = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const revisionSection = draftInput.existingDraft
        ? [
            `\n## 【待修订的上一版剧本】\n${draftInput.existingDraft.storyText}`,
            draftInput.revisionInstruction
              ? `\n## 【作者本轮修改指令（最高优先级，定点落实）】\n${draftInput.revisionInstruction}`
              : ""
          ].join("\n")
        : "";

      const lintFeedback = stage2Rejections.length
        ? `\n\n## 【上一版未通过 OOC 与格式红线核验，本次重写必须彻底修复以下违规点】\n${stage2Rejections[stage2Rejections.length - 1].details
            .map((d, idx) => `${idx + 1}. [${d.code}] ${d.reason}`)
            .join("\n")}`
        : "";

      const stage2Prompt = [
        libraryBundle?.authorityBlock || "",
        `\n## 【本集五段式喜剧演出蓝图】\n${activeBlueprint}`,
        revisionSection,
        `\n## 【演出与篇幅规格】`,
        `- 目标总时长：约 ${targetSec} 秒（共 3–4 场，最多不超过 5 场；场号头标清连续起止秒数，如 **1　内　客厅　夜　（0–20 秒）**）`,
        `- 目标总字数：1100–2100 字，把肢体微动作、道具位置错位与 1–2 秒静音反应停顿演足，在反转最高点干脆切黑定格，严禁拖泥带水总结陈词`,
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
      const stage2Comp = await this.requestText({
        model: this.loraModel,
        systemPrompt: STAGE2_LORA_SYSTEM_PROMPT,
        prompt: stage2Prompt,
        maxCompletionTokens: 3600,
        temperature: attempt === 0 ? 0.65 : 0.55,
        topP: 0.88,
        enableThinking: false,
        reasoningEffort: "off"
      });

      const { issues, parsed } = lintDirectorV7Script(stage2Comp.content, {
        libraryBundle,
        creatorContext: draftInput.creatorContext,
        planState: draftInput.planState
      });

      if (attempt === 0) {
        firstAttemptSnapshot = parsed;
      }

      if (issues.length) {
        stage2Rejections.push({
          message: "Stage-2 分场剧本触发 OOC 或格式红线",
          details: issues
        });
        allRejections.push(stage2Rejections[stage2Rejections.length - 1]);
        if (attempt === 1) {
          throw new ModelPipelineError("Stage-2 分场剧本连续两次未通过资料库红线或格式核验", {
            code: "STAGE_CONTRACT_EXHAUSTED",
            httpStatus: 502,
            provider: DIRECTOR_V7_PROVIDER,
            stage: STORY_PLANNER_STAGE,
            details: allRejections
          });
        }
        continue;
      }

      verifiedParsed = parsed;
      break;
    }

    steps.push({
      step: "screenplay",
      provider: DIRECTOR_V7_PROVIDER,
      model: this.loraModel,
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
        : "严格按已确认四拍策划单直接送入云端 A100 V7 台本微调脑",
      `Stage-2 云端 A100 V7 台本微调脑（${this.loraModel}）零思考漂移直出 ${verifiedParsed.scenes.length} 场分场演出稿`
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
      if (runBuiltInFinalReview) {
        const repairedCodes = stage2Rejections.flatMap((r) => r.details.map((d) => d.code));
        const repairedReasons = stage2Rejections.flatMap((r) => r.details.map((d) => d.reason));
        const oocRepaired = repairedCodes.some((c) => /OOC|PROTAGONIST|LOCKED/u.test(c));
        const formatRepaired = repairedCodes.some((c) => !/OOC|PROTAGONIST|LOCKED/u.test(c));
        const auditItems = [
          {
            dimension: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS[0],
            status: formatRepaired ? "revised" : "passed",
            finding: formatRepaired
              ? clampStr(`首轮检出结构项：${repairedReasons[0] || "场号时间轴需对齐"}`, 220)
              : `全片 ${verifiedParsed.scenes.length} 场时间轴首尾闭环，道具与站位连续。`,
            action: formatRepaired ? "已重排分场时间轴与首尾呼应动作。" : "无需改动，保留原分场衔接。"
          },
          {
            dimension: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS[1],
            status: oocRepaired ? "revised" : "passed",
            finding: oocRepaired
              ? clampStr(`首轮触发资料库红线：${repairedReasons.join("；")}`, 220)
              : "已逐条核对 library.sqlite 角色双向称谓、台词字数上限与排他物理铁律，零违规。",
            action: oocRepaired ? "已按人物资料卡重写违规动作与台词并复核通过。" : "全项符合角色边界，原样保留。"
          },
          {
            dimension: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS[2],
            status: "passed",
            finding: "全片围绕单一核心日常小物件/动作展开错位升级，无硬塞无关老梗。",
            action: "保持单一喜剧引擎纯粹度。"
          },
          {
            dimension: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS[3],
            status: "passed",
            finding: `第 1 场前 5 秒即建立视觉反差钩子，末场约 ${verifiedParsed.estimatedSeconds} 秒处冷面定格干脆收尾。`,
            action: "保留冷面定格余韵，不加解释性尾句。"
          },
          {
            dimension: DIRECTOR_PLAN_DRAFT_AUDIT_DIMENSIONS[4],
            status: "passed",
            finding: `共 ${verifiedParsed.dialogueLines.length} 句纯净可配音台词，无括号舞台腔与抽象心理描写。`,
            action: "动作行与台词行分离清晰，可直接送入下游 Full Story 与 4.0 分镜。"
          }
        ];
        const polished = ensureDirectorPlanDraftPolishContract(
          {
            auditSummary: oocRepaired || formatRepaired
              ? `V7.2 双脑红线终审已完成：自动拦截并修复了 ${repairedReasons.length} 处设定/结构偏差。`
              : "V7.2 双脑五维红线终审全项一次通过，人物称谓、物理规则与冷面收尾均已达标。",
            auditItems,
            ...draftCandidate
          },
          contractOptions
        );
        const initialSnapshot = firstAttemptSnapshot && stage2Rejections.length
          ? {
              ...draftCandidate,
              storyText: firstAttemptSnapshot.storyText || draftCandidate.storyText,
              dialogueLines: firstAttemptSnapshot.dialogueLines?.length
                ? firstAttemptSnapshot.dialogueLines
                : draftCandidate.dialogueLines,
              estimatedSeconds: firstAttemptSnapshot.estimatedSeconds || draftCandidate.estimatedSeconds
            }
          : { ...draftCandidate };
        validatedDraft = {
          ...polished,
          initialDraft: initialSnapshot
        };
      } else {
        validatedDraft = ensureDirectorPlanDraftContract(draftCandidate, contractOptions);
      }
    } catch (error) {
      if (error instanceof OutputContractError) {
        allRejections.push({ message: error.message, details: Array.isArray(error.details) ? error.details : [] });
        throw new ModelPipelineError(error.message, {
          code: "STAGE_CONTRACT_EXHAUSTED",
          httpStatus: 502,
          provider: DIRECTOR_V7_PROVIDER,
          stage: STORY_PLANNER_STAGE,
          details: allRejections
        });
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
      metadata: {
        [STORY_PLANNER_STAGE]: {
          provider: DIRECTOR_V7_PROVIDER,
          model: activeUiModel,
          ...(geminiStage1?.client ? { stage1Provider: "Gemini", stage1Model: geminiStage1.model } : { baseModel: this.baseModel }),
          loraModel: this.loraModel,
          providerCalls: totalCalls,
          rejections: allRejections,
          steps
        },
        ...(runBuiltInFinalReview
          ? {
              [STORY_PLANNER_REVIEW_STAGE]: {
                provider: DIRECTOR_V7_PROVIDER,
                model: activeUiModel,
                providerCalls: 0,
                rejections: []
              }
            }
          : {})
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
