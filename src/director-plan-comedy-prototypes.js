// 外部经典喜剧原型池（30 条 2 句话骨架）+ 跨班底原片调频样片 + 选题 6 进 2 盲评与「加狠一刀」。
// 定位：替代长篇圣经说教与过拟合单集大纲引擎，用真实资料库人设 + 跨班底标杆样片调语感 +
// 经典喜剧原型发散 6 条，再经盲评拉开梯度、毙四留二并补一记「加狠一刀」。

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OutputContractError } from "./validation.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TUNING_SAMPLES_PATH = path.join(__dirname, "director-plan-tuning-samples.json");

export const DIRECTOR_PLAN_TOPICS_CRITIC_MARKER = "下面是总编导对本批候选选题执行的盲评打分、优中选优与加狠一刀微调";
export const DIRECTOR_PLAN_TOPICS_CRITIC_SCHEMA_NAME = "director_plan_topics_critic";

export const CLASSIC_COMEDY_PROTOTYPES = Object.freeze([
  Object.freeze({
    id: "proto-01",
    name: "热心帮凶毁掉自家宝贝",
    seed: "闯祸者隐瞒受害者是谁找军师求助；军师以为倒霉的是对头，兴致勃勃动用浑身解数帮着销毁证据、嫁祸他人并狂损受害者，大功告成后才发现受害者就是自己。"
  }),
  Object.freeze({
    id: "proto-02",
    name: "装大方客套反被当真改造",
    seed: "A 其实极度心疼某样心头好，却为了面子装大方客套「不值钱，喜欢就拿去玩」；单纯对方 100% 当真拿去按离谱日常用途改造分享，A 拉不下脸要回来只能眼看灾难升级，最后破防抢回反而坐实更丢人的误会。"
  }),
  Object.freeze({
    id: "proto-03",
    name: "小题大做折腾半天反被随手秒杀",
    seed: "为解决一件极小的日常琐事，两人越折腾越认真、阵仗越搞越大，结果路过的第三人用一个最朴素随手的日常动作一秒解决，还顺手把两人刚才的道具拿去干普通杂活。"
  }),
  Object.freeze({
    id: "proto-04",
    name: "跨频道传话越传越离谱",
    seed: "A 随口一句日常小事，经过单纯直球的小辈或认真较真的家人听岔/断章取义传了一圈，每个人都在各自频道里一本正经配合，直到全员撞在一起瞬间真相大白。"
  }),
  Object.freeze({
    id: "proto-05",
    name: "死撑圆场撞上天真绝杀",
    seed: "A 搞砸小事或藏着私心，面对家人试探一路强装镇定硬圆，眼看就要蒙混过关松一口气，却被最无辜的幼崽或宠物一个天真动作或一句大实话当场送走。"
  }),
  Object.freeze({
    id: "proto-06",
    name: "偷偷干小事被全屋脑补成惊天危机",
    seed: "A 只是背着大家偷偷做一件很普通甚至有点暖心/害羞的小事，零碎动静和道具被家人逐级脑补成离谱灾难，等全员如临大敌冲出来抢救或拦阻时，现场社死拉满。"
  }),
  Object.freeze({
    id: "proto-07",
    name: "鸡同鸭讲的跨服高能谈判",
    seed: "A 和 B 各自以为在跟对方谈一件完全不同的事，偏偏每一句对话都严丝合缝对得上，越聊气氛越肃杀、条件越加越离谱，直到同时亮出底牌才发现根本不在一个频道。"
  }),
  Object.freeze({
    id: "proto-08",
    name: "顶级防线被最蠢习惯一秒破防",
    seed: "A 吹嘘自己给零食或宝贝设下了滴水不漏的防线机关，挑衅大家绝对破不了；结果因为一个极蠢的人性习惯漏洞，被幼崽或宠物无心间一秒秒破，还顺手抖出 A 藏得最深的小秘密。"
  }),
  Object.freeze({
    id: "proto-09",
    name: "偷懒找人代劳办出失控现场",
    seed: "A 为了偷懒或躲麻烦，临时找画风完全不搭的 B 冒充/代劳处理一件日常正经事，B 极其认真地按自己的直线脑回路办成了彻底失控的社死现场，让 A 回来有苦说不出。"
  }),
  Object.freeze({
    id: "proto-10",
    name: "自设铁律反手锁死自己",
    seed: "A 为治 B 亲手制定一条毫无商量余地的严苛家规或惩罚机制，结果 B 脑回路清奇靠字面漏洞一路绿灯绕过，反倒是 A 自己因为一个小意外触发规则，被认真较真的 C 按 A 亲口立下的铁律当场制裁。"
  }),
  Object.freeze({
    id: "proto-11",
    name: "假装听懂越圆越偏",
    seed: "A 压根没听懂对方在说什么却死要面子假装全懂，顺着只言片语疯狂点头并主动加戏执行，每次歪打正着都把误会推高一层，直到最后端出一份极其离谱的成品。"
  }),
  Object.freeze({
    id: "proto-12",
    name: "偷吃嫁祸反被同伙当场出卖",
    seed: "A 干了件小坏事，提前用微薄好处收买单纯的 B 帮忙守口如瓶或顶锅；等到大家长轻描淡写一问，B 为了证明自己很乖/很讲义气，连人带赃物把 A 卖了个底朝天。"
  }),
  Object.freeze({
    id: "proto-13",
    name: "借花献佛撞上原主现身",
    seed: "A 随手拿了家里一件以为没人要的物件去讨好/糊弄 B，还顺嘴吹嘘是自己费尽心思准备的；正得意接受夸奖时，真正的主人 C 淡定路过认领，把 A 瞬间架在火上烤。"
  }),
  Object.freeze({
    id: "proto-14",
    name: "好心补偿越补窟窿越大",
    seed: "A 不小心把一个小物件弄出微不足道的小瑕疵，怕被发现偷偷修补，结果每补一刀就毁掉一样更贵的东西，一路滚雪球把小划痕修成大型拆家现场。"
  }),
  Object.freeze({
    id: "proto-15",
    name: "盲目盲从专家教程全面翻车",
    seed: "A 迷信网上某个极其离谱的生活偏方或妙招教程，一本正经拉着 B 照单全收一步步硬演，荒诞过程越演越认真，直到最后一步彻底翻车才发现教程下面还有半句话。"
  }),
  Object.freeze({
    id: "proto-16",
    name: "临时结盟互相拖后腿",
    seed: "平时爱互呛的 A 和 B 共同闯下小祸，被迫在大家长回来前的三分钟里临时结盟遮掩；两人各怀鬼胎疯狂甩锅又被迫互相打掩护，最终以极其滑稽的同步定格姿势被当场抓包。"
  }),
  Object.freeze({
    id: "proto-17",
    name: "反向炫耀引火烧身",
    seed: "A 为了在大家面前炫耀自己某项本领/待遇多厉害，夸下海口把牛皮吹上天，结果单纯的 B 和 C 立刻满眼崇拜地把全屋最麻烦的活全塞给 A 现场表演，A 哭着也得硬着头皮演完。"
  }),
  Object.freeze({
    id: "proto-18",
    name: "一物漂流连环误认用途",
    seed: "一件普通的家常小物件在家里三个人手里转了一圈，每经一手都被按各自的脑回路认成完全不同的东西并认真加工，最后回到原点时连原主都认不出这是自己刚买的东西。"
  }),
  Object.freeze({
    id: "proto-19",
    name: "嘴硬不吃醋行动全暴露",
    seed: "A 发现自己最在意的人或宠物今天突然偏心黏着 B，嘴上冷哼表示「无所谓、乐得清静」，身体却极其诚实地一路暗中较劲抢关注，最后用一个幼稚到极点的举动彻底破功。"
  }),
  Object.freeze({
    id: "proto-20",
    name: "看破装傻反遛整蛊者",
    seed: "A 费尽心机设了个幼稚小恶作剧想看 B 出糗，没想到 B 一眼看穿却不动声色顺着演下去，把戏台越搭越大，反过来把 A 遛得团团转、自己先心虚自爆。"
  }),
  Object.freeze({
    id: "proto-21",
    name: "礼貌客套当真引发甜蜜负担",
    seed: "A 怕伤了认真热心的 B 的心，违心夸了一句某样让人头疼的黑暗成果「真不错」，结果 B 感动万分、立刻倾尽全力加倍量产并天天热情投喂，A 有苦说不出硬吞回旋镖。"
  }),
  Object.freeze({
    id: "proto-22",
    name: "失忆级乌龙找遍全屋就在自己身上",
    seed: "A 发现某件重要物件不见了，拉着全屋像审案一样逐个排查、怀疑了一圈并差点冤枉最无辜的人，折腾到最高潮才在众目睽睽下发现那件东西一直就在 A 自己身上/手里。"
  }),
  Object.freeze({
    id: "proto-23",
    name: "两极分化的极速妥协",
    seed: "A 对某件小事摆出宁死不屈、绝不妥协的肃杀架势，结果 B 精准捏住 A 唯一的微不足道小软肋轻描淡写晃了一下，A 在一秒内丝滑变脸光速叛变，反差大到旁人呆住。"
  }),
  Object.freeze({
    id: "proto-24",
    name: "认真学坏却学成暖心翻车",
    seed: "平时乖巧认真的 B 听了嘴欠的 A 瞎教的一套「如何变酷/如何敷衍/如何讲价」歪理，一板一眼地拿去实战，却因为太过真诚直球把歪理执行成了令全场哭笑不得的奇效，反把 A 整沉默了。"
  }),
  Object.freeze({
    id: "proto-25",
    name: "错拿同名/相似物引发身份错位",
    seed: "家里两个外观极像或名字相近的日常物件（或包裹）被随手拿混了，A 带着错误物件去走重要流程，一顿一本正经的操作把现场推向荒诞顶点，而原主在家里拿着另一个物件满头问号。"
  }),
  Object.freeze({
    id: "proto-26",
    name: "为了逃避小麻烦制造出更大麻烦",
    seed: "A 懒得花两分钟干一件举手之劳的小事，于是费尽九牛二虎之力想出一个绕弯捷径，结果捷径引发连锁反应，最后花了十倍力气收拾烂摊子，还得把原本那件小事再干一遍。"
  }),
  Object.freeze({
    id: "proto-27",
    name: "幼崽/宠物无心当裁判反杀大人",
    seed: "两个大人为一件鸡毛蒜皮的胜负争得面红耳赤，谁也不服谁，于是约定让最天真的幼崽或宠物来当裁判一锤定音，结果裁判用完全不在两人脑回路里的奇葩标准同时把两人都否定了。"
  }),
  Object.freeze({
    id: "proto-28",
    name: "高冷外表下的幼稚执念大暴露",
    seed: "平时最端着架子的 A 暗中迷上了一件极其幼稚的小玩意（如集贴纸、抢限定周边、拼卡通玩具），想借小辈名义悄悄入手，结果在关键一秒因为太较真暴露了真正想要的是自己。"
  }),
  Object.freeze({
    id: "proto-29",
    name: "提前庆祝半场开香槟瞬间翻车",
    seed: "A 眼看自己谋划已久的小算盘只差最后一步就大功告成，忍不住提前得意洋洋发表胜利感言顺便嘲讽旁人，结果正是在庆祝的那一秒，一个微小的物理动作让全盘成果清零。"
  }),
  Object.freeze({
    id: "proto-30",
    name: "一本正经用错安慰方式",
    seed: "家里有人因为一点小挫折闷闷不乐，不善表达的 A 决定按自己极其硬核/古怪的方式去安慰对方，结果每一步都踩在荒诞点上，把原本伤心的人硬生生看懵甚至笑出声。"
  })
]);

let cachedTuningSamples = null;

function loadTuningSamples() {
  if (cachedTuningSamples) return cachedTuningSamples;
  try {
    const raw = JSON.parse(readFileSync(TUNING_SAMPLES_PATH, "utf8"));
    if (raw && typeof raw === "object") {
      cachedTuningSamples = raw;
      return cachedTuningSamples;
    }
  } catch {
    // ignore
  }
  cachedTuningSamples = { genshin: [], hsr: [] };
  return cachedTuningSamples;
}

const GENSHIN_CAST_PATTERN = /哥伦比娅|小鸽子|月神|桑多涅|木偶|菈乌玛|爱诺|伊涅芙|菲林斯|薇斯纳|达妮卡|茜特菈莉|瑞希|女皇|愚人众/u;

/**
 * 自动选择 2 篇跨班底调频样片：
 * - 星铁班底 / 原创班底 → 用 2 篇原神原片调频（零星铁名词粘连）
 * - 原神班底 → 用 2 篇星铁原片调频（零原神名词粘连）
 */
export function selectCrossCastTuningScripts({ characterNames = [], fixedCharacter = "" } = {}) {
  const samples = loadTuningSamples();
  const joined = [...(Array.isArray(characterNames) ? characterNames : []), String(fixedCharacter || "")].join(" ");
  const isGenshinSeries = GENSHIN_CAST_PATTERN.test(joined);
  const chosen = isGenshinSeries ? (samples.hsr || []) : (samples.genshin || []);
  return chosen.slice(0, 2);
}

/**
 * 从 30 条外部经典喜剧原型池中随机抽取 count 条互不重复的原型。
 * 若传入近期用过的原型名（avoidNames），优先抽未用过的。
 */
export function pickComedyPrototypes({ count = 6, avoidNames = [], random = Math.random } = {}) {
  const n = Math.max(1, Math.min(CLASSIC_COMEDY_PROTOTYPES.length, Number(count) || 6));
  const avoidSet = new Set((Array.isArray(avoidNames) ? avoidNames : []).map((x) => String(x || "").trim()).filter(Boolean));
  const shuffle = (arr) => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  const fresh = shuffle(CLASSIC_COMEDY_PROTOTYPES.filter((item) => !avoidSet.has(item.name)));
  const used = shuffle(CLASSIC_COMEDY_PROTOTYPES.filter((item) => avoidSet.has(item.name)));
  return [...fresh, ...used].slice(0, n);
}

export function buildCrossCastTuningPromptSection(scripts = []) {
  const list = Array.isArray(scripts) ? scripts.filter((s) => s?.script) : [];
  if (!list.length) return "";
  const blocks = list.map((item, idx) => `【跨班底调频样片 ${idx + 1}：${item.title}】\n${item.script}`).join("\n\n");
  return `\n## 跨班底调频样片（只感受这两篇原片的喜剧节奏、冷热情绪温差、留白气口与尾声补刀劲儿；本批主角严格用本系列资料卡里的这一家人）\n${blocks}\n`;
}

export function buildPolishBenchmarkTuningSection(scripts = []) {
  const list = Array.isArray(scripts) ? scripts.filter((s) => s?.script) : [];
  if (!list.length) return "";
  const blocks = list.map((item, idx) => `【9.2 分跨班底标杆原片 ${idx + 1}：${item.title}】\n${item.script}`).join("\n\n");
  return `\n## 9.2 分跨班底原片演出标尺（仅对标下面原片的「80 分升 92 分」四项喜剧质感：① 破功前先稳稳立住笃定/松弛常态的势能高度差；② 对手戏绝不当通用捧哏，句句用自身独有脑回路/职业习惯降维接招；③ 核心铁证靠零长字、关掉声音也秒懂的宏观图形或物理动作对比；④ 终极暴击前留 1–2 秒以为过关/心软的假安全区错频气口。严禁借用跨班底样片的角色、道具或具体桥段）\n${blocks}\n`;
}

export function buildComedyPrototypesPromptSection(prototypes = []) {
  const list = Array.isArray(prototypes) ? prototypes.filter(Boolean) : [];
  if (!list.length) return "";
  const lines = list.map((p, idx) => `- T${idx + 1}【${p.name}】：${p.seed}`).join("\n");
  return `\n## 本批 ${list.length} 个外部经典喜剧原型（请按顺序一一对应到 T1–T${list.length}，完全长在本系列角色的真实日常里，每条挑最对味的 2–4 位角色；在 engineName 里写对应原型名，engineId 写对应原型 id）\n${lines}\n`;
}

export const DIRECTOR_PLAN_TOPICS_CRITIC_SYSTEM_PROMPT = `你是 B 站百万粉二次元家庭轻喜剧频道的毒舌总编导。
你的任务是对编剧提交的一批候选选题执行严格盲评（优中选优、保留最值得开拍的 Top 2，淘汰其余候选），并为胜出的 Top 2 各给出一记「加狠一刀（punchUp）」具体微调建议。

核心原则：
1. 按 5 个维度（每项 1–5 分，总分 25 分）打分，必须拉开明显梯度。
2. 资料库真实角色人设、非人本体/原著名梗与称呼是第一票否决线：把两三岁幼崽写得像大人、把寡言角色写成话痨、叫错家庭称呼、硬塞资料库之外的外来战斗/机甲设定，或者把二次元特色角色写成换成“张三李四”也能演的温吞三次元家务剧、或堆砌全息代码改重力/6步电磁涡轮等伪科幻复杂机关，直接扣重分淘汰。
3. 偏爱「3秒大白话秒懂起因 × 角色不可替换的本体/二游名梗夸张卡通奇观 × 干最疯的事说最朴素直白的大白话歪理/冷刀子（严禁拽成语与生硬谐音双关，严禁无脑砸游戏机水结局）」；淘汰的候选每条给一句大实话直戳死因，Top 2 每条的「加狠一刀」必须严格贴合角色口吻，不动大骨架，只微调一处道具、冷碎梗或最后 10 秒大白话补刀让它直接炸场。

安全边界：只输出一个合法 JSON 对象，不要 Markdown 代码块、开场白或结语；字符串值内部不得出现半角双引号 "，需要引用时用「」。`;

export function directorPlanTopicsCriticPrompt({
  topics = [],
  characterProfilesPrompt = "",
  draftedHistoryLines = [],
  keepCount = 2
} = {}) {
  const historyBlock = draftedHistoryLines.length
    ? `\n## 本系列已出稿集数（若高度撞题请扣分淘汰）\n${draftedHistoryLines.join("\n")}\n`
    : "";
  return `${DIRECTOR_PLAN_TOPICS_CRITIC_MARKER}。
${characterProfilesPrompt ? `\n${characterProfilesPrompt}\n` : ""}${historyBlock}
## 5 维评分标准（每项 1–5 分，总分 25 分）
1. castFidelity（资料库人设、年龄口吻与家庭称呼还原度）
2. comedySurprise（笑点密度、意外感与慢半拍碎梗质量）
3. visualPunch（Q 版画面冲击力与 90–120 秒可拍性）
4. tempContrast（冷热情绪温差与尾声补刀劲儿）
5. viralPotential（展开成完整剧本后的高完播与爆款潜力）

## 本批待审的 ${topics.length} 条候选选题（请严格选出恰好 ${keepCount} 条 KEEP_TOP2，其余全部 KILL）
${JSON.stringify(topics, null, 2)}

## 输出 JSON 结构（严格只输出一个对象，字符串内禁用半角双引号 "）
{
  "evaluations": [
    {
      "id": "T1",
      "scores": {
        "castFidelity": 5,
        "comedySurprise": 4,
        "visualPunch": 4,
        "tempContrast": 4,
        "viralPotential": 4
      },
      "totalScore": 21,
      "verdict": "KEEP_TOP2",
      "critique": "一句毒舌大实话（先核人设与称呼，再戳笑点成败）"
    }
  ],
  "topRecommendations": [
    {
      "id": "T1",
      "whyKeep": "为什么它既 100% 贴合本系列人设、又是最值得开拍的 Top ${keepCount}",
      "punchUp": "【加狠一刀】严格贴合角色口吻，微调一处细节、冷碎梗或最后 10 秒尾声让它直接炸场"
    }
  ]
}`;
}

export function directorPlanTopicsCriticRetryPrompt({ originalPrompt, details = [] }) {
  const lines = details.map((d) => `- ${d.path || "/"}：${d.reason || "未通过校验"}${d.code ? `（${d.code}）` : ""}`).join("\n");
  return `${originalPrompt}\n\n上一次的盲评没有通过校验：\n${lines}\n请严格修正后重新输出完整 JSON（字符串内部禁用半角双引号 "）。`;
}

export function directorPlanTopicsCriticModelSchema() {
  const scoreField = { type: "integer", minimum: 1, maximum: 5 };
  return {
    type: "object",
    additionalProperties: false,
    required: ["evaluations", "topRecommendations"],
    properties: {
      evaluations: {
        type: "array",
        minItems: 2,
        maxItems: 8,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "scores", "totalScore", "verdict", "critique"],
          properties: {
            id: { type: "string", minLength: 1 },
            scores: {
              type: "object",
              additionalProperties: false,
              required: ["castFidelity", "comedySurprise", "visualPunch", "tempContrast", "viralPotential"],
              properties: {
                castFidelity: scoreField,
                comedySurprise: scoreField,
                visualPunch: scoreField,
                tempContrast: scoreField,
                viralPotential: scoreField
              }
            },
            totalScore: { type: "integer", minimum: 5, maximum: 25 },
            verdict: { type: "string", enum: ["KEEP_TOP2", "KILL"] },
            critique: { type: "string", minLength: 1 }
          }
        }
      },
      topRecommendations: {
        type: "array",
        minItems: 1,
        maxItems: 3,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "whyKeep", "punchUp"],
          properties: {
            id: { type: "string", minLength: 1 },
            whyKeep: { type: "string", minLength: 1 },
            punchUp: { type: "string", minLength: 1 }
          }
        }
      }
    }
  };
}

export function ensureDirectorPlanTopicsCriticContract(candidate, { topicIds = [], keepCount = 2 } = {}) {
  const details = [];
  const push = (code, pathStr, reason) => details.push({ code, path: pathStr, reason });
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new OutputContractError("选题盲评输出必须是 JSON 对象", [{ code: "TOPICS_CRITIC_NOT_OBJECT", path: "/", reason: "必须是对象" }]);
  }
  const evals = Array.isArray(candidate.evaluations) ? candidate.evaluations : [];
  const recs = Array.isArray(candidate.topRecommendations) ? candidate.topRecommendations : [];
  const validIdSet = new Set(topicIds);
  const seenIds = new Set();
  const normalizedEvals = [];

  for (let i = 0; i < evals.length; i += 1) {
    const item = evals[i];
    const id = String(item?.id || "").trim();
    if (!validIdSet.has(id)) {
      push("TOPICS_CRITIC_UNKNOWN_ID", `/evaluations/${i}/id`, `未知选题 id：${id}`);
      continue;
    }
    if (seenIds.has(id)) {
      push("TOPICS_CRITIC_DUPLICATE_ID", `/evaluations/${i}/id`, `重复评审选题：${id}`);
      continue;
    }
    seenIds.add(id);
    const s = item?.scores || {};
    const scores = {
      castFidelity: Math.max(1, Math.min(5, Math.round(Number(s.castFidelity) || 3))),
      comedySurprise: Math.max(1, Math.min(5, Math.round(Number(s.comedySurprise) || 3))),
      visualPunch: Math.max(1, Math.min(5, Math.round(Number(s.visualPunch) || 3))),
      tempContrast: Math.max(1, Math.min(5, Math.round(Number(s.tempContrast) || 3))),
      viralPotential: Math.max(1, Math.min(5, Math.round(Number(s.viralPotential) || 3)))
    };
    const totalScore = scores.castFidelity + scores.comedySurprise + scores.visualPunch + scores.tempContrast + scores.viralPotential;
    const verdict = item?.verdict === "KEEP_TOP2" ? "KEEP_TOP2" : "KILL";
    const critique = String(item?.critique || "").trim();
    if (!critique) push("TOPICS_CRITIC_EMPTY_CRITIQUE", `/evaluations/${i}/critique`, "点评不能为空");
    normalizedEvals.push({ id, scores, totalScore, verdict, critique });
  }

  for (const id of topicIds) {
    if (!seenIds.has(id)) {
      push("TOPICS_CRITIC_MISSING_ID", "/evaluations", `缺少对选题 ${id} 的盲评`);
    }
  }

  const normalizedRecs = [];
  const recIds = new Set();
  for (let i = 0; i < recs.length; i += 1) {
    const rec = recs[i];
    const id = String(rec?.id || "").trim();
    if (!validIdSet.has(id) || recIds.has(id)) continue;
    const whyKeep = String(rec?.whyKeep || "").trim();
    const punchUp = String(rec?.punchUp || "").trim();
    if (!whyKeep || !punchUp) {
      push("TOPICS_CRITIC_EMPTY_REC", `/topRecommendations/${i}`, "Top 推荐必须写清推荐理由与加狠一刀");
      continue;
    }
    recIds.add(id);
    normalizedRecs.push({ id, whyKeep, punchUp });
  }

  const expectedKeep = Math.min(keepCount, topicIds.length);
  if (normalizedRecs.length < 1) {
    push("TOPICS_CRITIC_MISSING_TOP", "/topRecommendations", `至少需要推荐 ${expectedKeep} 条 Top 选题`);
  }
  if (details.length) {
    throw new OutputContractError("选题盲评结果未通过校验", details);
  }

  // 对齐 verdict：以 topRecommendations 为最终胜出集（最多 expectedKeep 条）
  const keepSet = new Set(normalizedRecs.slice(0, expectedKeep).map((r) => r.id));
  const alignedEvals = normalizedEvals.map((ev) => ({
    ...ev,
    verdict: keepSet.has(ev.id) ? "KEEP_TOP2" : "KILL"
  }));
  return {
    evaluations: alignedEvals,
    topRecommendations: normalizedRecs.slice(0, expectedKeep)
  };
}

/**
 * 将盲评结果挂到每条选题的 `review` 字段上，并按「Top 2 在前（高分优先）→ 淘汰项在后（高分优先）」重排。
 */
export function mergeTopicsWithCriticReview(topics = [], critic = null) {
  if (!critic || !Array.isArray(topics) || !topics.length) return topics;
  const evalMap = new Map((critic.evaluations || []).map((ev) => [ev.id, ev]));
  const recMap = new Map((critic.topRecommendations || []).map((rec) => [rec.id, rec]));
  const enriched = topics.map((topic, originalIndex) => {
    const ev = evalMap.get(topic.id);
    const rec = recMap.get(topic.id);
    if (!ev) return { ...topic, _origIdx: originalIndex };
    return {
      ...topic,
      review: {
        verdict: rec ? "KEEP_TOP2" : ev.verdict,
        totalScore: ev.totalScore,
        scores: ev.scores,
        critique: ev.critique,
        ...(rec ? { whyKeep: rec.whyKeep, punchUp: rec.punchUp } : {})
      },
      _origIdx: originalIndex
    };
  });
  enriched.sort((a, b) => {
    const aKeep = a.review?.verdict === "KEEP_TOP2" ? 0 : 1;
    const bKeep = b.review?.verdict === "KEEP_TOP2" ? 0 : 1;
    if (aKeep !== bKeep) return aKeep - bKeep;
    const scoreDiff = (b.review?.totalScore || 0) - (a.review?.totalScore || 0);
    if (scoreDiff !== 0) return scoreDiff;
    return a._origIdx - b._origIdx;
  });
  return enriched.map(({ _origIdx, ...rest }) => rest);
}
