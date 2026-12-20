// 故事引擎库（跨系列通用的脱皮喜剧/戏剧核心前提）：
// 从爆款参考视频或拆解稿中彻底剥离原角色、原地点、原道具与尾声公式，
// 只保留底层「人性/关系错位 + 性格齿轮 + 信息差 + 节奏克制预算 + 反抄袭隔离护栏」。
// 无参考刷选题时按最少使用轮换抽一批候选引擎，让模型先按本系列人设与 OOC 红线筛最契合的引擎长出全新故事。

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { InputError, OutputContractError, requireObject } from "./validation.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_PATH = path.join(__dirname, "director-plan-story-engines-seed.json");

export const DIRECTOR_PLAN_ENGINE_EXTRACT_MARKER = "下面是故事引擎提炼器要从参考素材中深度脱皮蒸馏的抽象故事引擎";
export const DIRECTOR_PLAN_ENGINE_EXTRACT_SCHEMA_NAME = "director_plan_story_engine_extract";

export const STORY_ENGINE_CATEGORIES = Object.freeze([
  "信息差误会",
  "嘴硬打脸",
  "规则错位",
  "善意反噬",
  "关系博弈",
  "反差破防"
]);

export const STORY_ENGINE_LIMITS = Object.freeze({
  maxNameChars: 40,
  maxCategoryChars: 24,
  maxCoreChars: 400,
  maxSlotChars: 240,
  maxInfoGapChars: 360,
  maxRhythmFieldChars: 180,
  maxGuardItems: 18,
  maxGuardItemChars: 60,
  maxSourceTitleChars: 120,
  maxNoteChars: 400,
  maxSourceTextChars: 6000
});

let cachedSeedEngines = null;

export function loadBuiltinStoryEngineSeeds() {
  if (cachedSeedEngines) return cachedSeedEngines;
  try {
    const raw = JSON.parse(readFileSync(SEED_PATH, "utf8"));
    if (Array.isArray(raw)) {
      cachedSeedEngines = Object.freeze(raw.map((entry) => Object.freeze(normalizeStoryEngineRecord(entry, { allowSeedId: true }))));
      return cachedSeedEngines;
    }
  } catch {
    // 种子文件尚未生成或不存在时返回空数组，不阻塞启动
  }
  cachedSeedEngines = Object.freeze([]);
  return cachedSeedEngines;
}

export function resetStoryEngineSeedCacheForTest() {
  cachedSeedEngines = null;
}

function cleanText(value, field, max, optional = false) {
  if (optional && (value === undefined || value === null || value === "")) return "";
  if (typeof value !== "string") throw new InputError(`${field} 须为字符串`);
  const trimmed = value.trim();
  if (!optional && !trimmed) throw new InputError(`${field} 不能为空`);
  if (trimmed.length > max) throw new InputError(`${field} 最多 ${max} 字符`);
  return trimmed;
}

function cleanList(value, field, maxItems = STORY_ENGINE_LIMITS.maxGuardItems, maxChars = STORY_ENGINE_LIMITS.maxGuardItemChars) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InputError(`${field} 须为数组`);
  const seen = new Set();
  const out = [];
  for (const item of value) {
    const text = cleanText(item, field, maxChars, true);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeStoryEngineRecord(raw, { allowSeedId = false } = {}) {
  requireObject(raw, "故事引擎");
  const engineName = cleanText(raw.engineName ?? raw.name, "engineName", STORY_ENGINE_LIMITS.maxNameChars);
  const rawCategory = cleanText(raw.category, "category", STORY_ENGINE_LIMITS.maxCategoryChars, true);
  const category = STORY_ENGINE_CATEGORIES.includes(rawCategory) ? rawCategory : (rawCategory || "关系博弈");
  const coreHumanMisalignment = cleanText(
    raw.coreHumanMisalignment,
    "coreHumanMisalignment",
    STORY_ENGINE_LIMITS.maxCoreChars
  );
  const slots = raw.roleSlotTraits && typeof raw.roleSlotTraits === "object" ? raw.roleSlotTraits : {};
  const roleSlotTraits = {
    A: cleanText(slots.A, "roleSlotTraits.A", STORY_ENGINE_LIMITS.maxSlotChars),
    B: cleanText(slots.B, "roleSlotTraits.B", STORY_ENGINE_LIMITS.maxSlotChars),
    C: cleanText(slots.C, "roleSlotTraits.C", STORY_ENGINE_LIMITS.maxSlotChars, true) || "无"
  };
  const infoGapPattern = cleanText(raw.infoGapPattern, "infoGapPattern", STORY_ENGINE_LIMITS.maxInfoGapChars, true);
  const rhythm = raw.rhythmBudget && typeof raw.rhythmBudget === "object" ? raw.rhythmBudget : {};
  const rhythmBudget = {
    idealScenes: cleanText(rhythm.idealScenes, "rhythmBudget.idealScenes", 40, true) || "3-5场",
    maxDialogueLines: cleanText(rhythm.maxDialogueLines, "rhythmBudget.maxDialogueLines", 40, true) || "12-18句",
    pacingKey: cleanText(rhythm.pacingKey, "rhythmBudget.pacingKey", STORY_ENGINE_LIMITS.maxRhythmFieldChars, true)
  };
  const guard = raw.antiCopyGuard && typeof raw.antiCopyGuard === "object" ? raw.antiCopyGuard : {};
  const antiCopyGuard = {
    bannedDomains: cleanList(guard.bannedDomains, "antiCopyGuard.bannedDomains", 12),
    bannedEventMechanics: cleanList(guard.bannedEventMechanics, "antiCopyGuard.bannedEventMechanics", 12),
    bannedSurfaceWords: cleanList(guard.bannedSurfaceWords, "antiCopyGuard.bannedSurfaceWords", 18)
  };
  const sourceTitle = cleanText(raw.sourceTitle, "sourceTitle", STORY_ENGINE_LIMITS.maxSourceTitleChars, true);
  const id = allowSeedId ? cleanText(raw.id, "id", 80, true) : "";
  const status = raw.status === "archived" ? "archived" : "active";
  return {
    ...(id ? { id } : {}),
    engineName,
    category,
    coreHumanMisalignment,
    roleSlotTraits,
    infoGapPattern,
    rhythmBudget,
    antiCopyGuard,
    sourceTitle,
    status
  };
}

export const STORY_ENGINE_EXTRACT_SYSTEM_PROMPT = `你是顶级喜剧结构分析师，专门把爆款短视频或故事拆解「深度脱皮」，蒸馏成跨题材、跨班底、绝对防抄袭的「抽象故事引擎卡」。

深度脱皮硬纪律：
1. 只抽最底层的单点人性错位与关系力学（仅用角色A / 角色B / 角色C / 目标物X），严禁在 engineName、coreHumanMisalignment、roleSlotTraits、infoGapPattern、rhythmBudget 里出现原片的角色名、具体地点、具体道具、外貌雷同花招或尾声彩蛋公式！
2. 严禁在 antiCopyGuard 里禁止性格类型（绝不要写「禁止易怒傲娇演A」「禁止冷面演C」这类性格禁令，以免下游被迫把角色写 OOC），只禁原片的生活领域（bannedDomains）、原片特有的具体桥段与尾声套路（bannedEventMechanics）以及原片具体道具/角色名/招牌台词句式（bannedSurfaceWords）。
3. 精准写出每个角色位最适合的性格齿轮（roleSlotTraits），让任何剧组（无论亲子、闺蜜、职场、奇幻或二次元家庭）都能零 OOC 对号入座。
4. 只输出一个合法 JSON 对象，不要 Markdown 代码块、开场白或结语；字符串值内部不得出现半角双引号 "，需要引用时用「」。`;

export function directorPlanEngineExtractPrompt({ sourceTitle = "", sourceText = "", note = "", media = [] } = {}) {
  const mediaList = Array.isArray(media) ? media : [];
  const mediaDesc = mediaList.length
    ? mediaList.map((item) => {
      if (item.kind === "video") {
        const dur = item.durationSeconds ? `，时长 ${item.durationSeconds} 秒` : "";
        return `- ${item.label || "视频 1"}（参考视频${item.name ? ` · ${item.name}` : ""}${dur}）`;
      }
      return `- ${item.label || "图 1"}（参考图片${item.name ? ` · ${item.name}` : ""}）`;
    }).join("\n")
    : "（无附带视频/图片）";

  const textBlock = String(sourceText || "").trim()
    ? `\n## 文字素材 / 剧情概要\n<<<\n${String(sourceText).trim().slice(0, STORY_ENGINE_LIMITS.maxSourceTextChars)}\n>>>\n`
    : "";
  const noteBlock = String(note || "").trim()
    ? `\n## 作者重点关注说明\n<<<\n${String(note).trim().slice(0, STORY_ENGINE_LIMITS.maxNoteChars)}\n>>>\n`
    : "";

  return `${DIRECTOR_PLAN_ENGINE_EXTRACT_MARKER}。

## 参考素材
- 素材标题：${String(sourceTitle || "").trim() || "（未命名参考素材）"}
${mediaDesc}
${textBlock}${noteBlock}
## 提炼要求
1. 先彻底看懂参考素材为什么好笑、情绪错位和信息差到底在哪里。
2. 再把原片「彻底脱皮」：剥掉具体事件、原角色、原地点、原道具、外貌雷同花招和尾声彩蛋公式，只保留可跨题材迁移的底层引擎，并把原片表皮全部写进 antiCopyGuard 黑名单。
3. category 从「${STORY_ENGINE_CATEGORIES.join(" / ")}」里选最贴切的一项。

## 输出 JSON 结构（严格只输出一个对象，字符串内禁用半角双引号 "）
{
  "engineName": "4-10字纯抽象机制名（不含原片具体词）",
  "category": "信息差误会",
  "coreHumanMisalignment": "1-2句最底层的人性/关系错位核心（仅用角色A/B/C与目标物X）",
  "roleSlotTraits": {
    "A": "最适合演A的性格齿轮",
    "B": "最适合演B的性格齿轮",
    "C": "最适合演C或目标物X的作用（无则写无）"
  },
  "infoGapPattern": "核心信息差与视角结构（不含原片尾声彩蛋）",
  "rhythmBudget": {
    "idealScenes": "如 3-5场",
    "maxDialogueLines": "如 12-18句",
    "pacingKey": "最关键的节奏克制点（静音/留白/声画错位等）"
  },
  "antiCopyGuard": {
    "bannedDomains": ["原片所属生活领域，下游禁止再写"],
    "bannedEventMechanics": ["原片特有的具体桥段与尾声彩蛋套路，严禁沿用"],
    "bannedSurfaceWords": ["原片具体道具、角色名、招牌台词与标题句式黑名单"]
  }
}`;
}

export function directorPlanEngineExtractRetryPrompt({ originalPrompt, details = [] }) {
  const lines = details.map((detail) => (
    `- ${detail.path || "/"}：${detail.reason || "未通过校验"}${detail.code ? `（${detail.code}）` : ""}`
  )).join("\n");
  return `${originalPrompt}\n\n上一次提炼的故事引擎没有通过校验：\n${lines}\n请严格修正后重新输出完整 JSON（字符串内部禁用半角双引号 "）。`;
}

export function directorPlanEngineExtractModelSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "engineName",
      "category",
      "coreHumanMisalignment",
      "roleSlotTraits",
      "infoGapPattern",
      "rhythmBudget",
      "antiCopyGuard"
    ],
    properties: {
      engineName: { type: "string", minLength: 1 },
      category: { type: "string", enum: [...STORY_ENGINE_CATEGORIES] },
      coreHumanMisalignment: { type: "string", minLength: 1 },
      roleSlotTraits: {
        type: "object",
        additionalProperties: false,
        required: ["A", "B", "C"],
        properties: {
          A: { type: "string", minLength: 1 },
          B: { type: "string", minLength: 1 },
          C: { type: "string", minLength: 1 }
        }
      },
      infoGapPattern: { type: "string", minLength: 1 },
      rhythmBudget: {
        type: "object",
        additionalProperties: false,
        required: ["idealScenes", "maxDialogueLines", "pacingKey"],
        properties: {
          idealScenes: { type: "string", minLength: 1 },
          maxDialogueLines: { type: "string", minLength: 1 },
          pacingKey: { type: "string", minLength: 1 }
        }
      },
      antiCopyGuard: {
        type: "object",
        additionalProperties: false,
        required: ["bannedDomains", "bannedEventMechanics", "bannedSurfaceWords"],
        properties: {
          bannedDomains: { type: "array", maxItems: 12, items: { type: "string", minLength: 1 } },
          bannedEventMechanics: { type: "array", maxItems: 12, items: { type: "string", minLength: 1 } },
          bannedSurfaceWords: { type: "array", maxItems: 18, items: { type: "string", minLength: 1 } }
        }
      }
    }
  };
}

export function ensureDirectorPlanEngineExtractContract(candidate, { sourceTitle = "" } = {}) {
  try {
    return normalizeStoryEngineRecord({ ...candidate, sourceTitle });
  } catch (error) {
    throw new OutputContractError("提炼的故事引擎不符合格式", [
      { path: "/", code: "STORY_ENGINE_INVALID", reason: error.message }
    ]);
  }
}

export function mockDirectorPlanEngineExtract({ sourceTitle = "" } = {}) {
  const title = String(sourceTitle || "").trim();
  return normalizeStoryEngineRecord({
    engineName: "敷衍甩手反被夺爱",
    category: "关系博弈",
    coreHumanMisalignment: "负责人A为图省事敷衍安置被照料对象C，结果B无心接手给出顶配照料体验；当A发现C不见、担惊受怕找来，撞见C彻底偏心倒戈时，A瞬间从怕担责转为委屈吃醋。",
    roleSlotTraits: {
      A: "爱偷懒嘴硬但骨子里极在意专属归属感的负责人",
      B: "温和靠谱、无心竞争却顺手给出顶配体验的接手者",
      C: "单纯直白、谁给的体验好就立刻倒向谁的被照料对象"
    },
    infoGapPattern: "观众全程目睹A的敷衍与B的顶配照料，A误以为C出事直到撞见现场才情绪急转。",
    rhythmBudget: {
      idealScenes: "4-5场",
      maxDialogueLines: "12-18句",
      pacingKey: "发现失踪后的短促冷汗，紧接撞见倒戈瞬间的 2 秒静音定格。"
    },
    antiCopyGuard: {
      bannedDomains: ["原片具体场景与事件"],
      bannedEventMechanics: ["原片尾声彩蛋与外貌雷同花招"],
      bannedSurfaceWords: title ? [title.slice(0, 30)] : ["原片招牌台词"]
    },
    sourceTitle: title
  });
}

export function normalizeEngineIdealScenes(rawIdealScenes = "") {
  const text = String(rawIdealScenes || "").trim();
  const nums = [...text.matchAll(/\d+/gu)].map((m) => Number(m[0])).filter((n) => Number.isFinite(n) && n > 0);
  if (!nums.length) return "3-4场";
  const rawMin = nums[0];
  const rawMax = nums.length >= 2 ? Math.max(nums[0], nums[1]) : nums[0];
  const clampedMin = Math.max(3, Math.min(4, rawMin));
  const clampedMax = Math.max(clampedMin, Math.min(5, rawMax));
  return clampedMin === clampedMax ? `${clampedMin}场` : `${clampedMin}-${clampedMax}场`;
}

export function sanitizeEngineAvoidDomains(engine = {}, { characterNames = [] } = {}) {
  return sanitizeEngineGuardItems(engine?.antiCopyGuard?.bannedDomains, { characterNames, limit: 3 });
}

export function sanitizeEngineAvoidMechanics(engine = {}, { characterNames = [] } = {}) {
  return sanitizeEngineGuardItems(engine?.antiCopyGuard?.bannedEventMechanics, { characterNames, limit: 3 });
}

function sanitizeEngineGuardItems(rawItems, { characterNames = [], limit = 3 } = {}) {
  const list = Array.isArray(rawItems) ? rawItems : [];
  const names = [...new Set(
    (Array.isArray(characterNames) ? characterNames : [])
      .map((n) => String(n || "").trim())
      .filter(Boolean)
  )];
  const cleaned = [];
  for (const item of list) {
    const text = String(item || "").trim();
    if (!text || text.length > 28) continue;
    const touchesCharacter = names.some((name) => (
      name.length >= 2
        ? text.includes(name)
        : (text === name || text.startsWith(`${name}的`) || text.startsWith(`${name}家`) || text.endsWith(`给${name}`))
    ));
    if (touchesCharacter) continue;
    if (!cleaned.includes(text)) cleaned.push(text);
    if (cleaned.length >= limit) break;
  }
  return cleaned;
}

export function engineTouchesCast(engine = {}, { characterNames = [] } = {}) {
  const names = [...new Set(
    (Array.isArray(characterNames) ? characterNames : [])
      .map((n) => String(n || "").trim())
      .filter(Boolean)
  )];
  if (!names.length || !engine || typeof engine !== "object") return false;
  const probeTexts = [
    String(engine.sourceTitle || ""),
    ...(Array.isArray(engine?.antiCopyGuard?.bannedSurfaceWords) ? engine.antiCopyGuard.bannedSurfaceWords : []),
    ...(Array.isArray(engine?.antiCopyGuard?.bannedDomains) ? engine.antiCopyGuard.bannedDomains : [])
  ]
    .map((x) => String(x || "").trim())
    .filter(Boolean);
  if (!probeTexts.length) return false;
  return probeTexts.some((text) =>
    names.some((name) =>
      name.length >= 2
        ? text.includes(name)
        : text === name ||
          text.startsWith(`${name}的`) ||
          text.startsWith(`${name}家`) ||
          text.startsWith(`${name}宝`) ||
          text.endsWith(`给${name}`)
    )
  );
}

export function prioritizeCrossCastStoryEngines(engines = [], { characterNames = [] } = {}) {
  const list = Array.isArray(engines) ? engines.filter(Boolean) : [];
  if (list.length <= 1 || !Array.isArray(characterNames) || !characterNames.length) return list;
  const clean = [];
  const overlapping = [];
  for (const eng of list) {
    if (engineTouchesCast(eng, { characterNames })) overlapping.push(eng);
    else clean.push(eng);
  }
  return clean.length ? [...clean, ...overlapping] : list;
}

function summarizeEngineRoleDynamics(roleSlotTraits = {}) {
  if (!roleSlotTraits || typeof roleSlotTraits !== "object") return [];
  return Object.values(roleSlotTraits)
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .slice(0, 3);
}

export function buildV7StoryEnginesSection(engines = [], { count = 2, characterNames = [] } = {}) {
  const list = Array.isArray(engines) ? engines.filter(Boolean) : [];
  if (!list.length) return "";
  const cards = list.map((eng) => {
    const avoidDomains = sanitizeEngineAvoidDomains(eng, { characterNames });
    const avoidMechanics = sanitizeEngineAvoidMechanics(eng, { characterNames });
    const isCustom = eng.isSeed === false;
    const roleDynamics = isCustom ? summarizeEngineRoleDynamics(eng.roleSlotTraits) : [];
    return {
      id: String(eng.id || "").trim(),
      engineName: String(eng.engineName || eng.name || "").trim(),
      category: String(eng.category || "").trim(),
      coreHumanMisalignment: String(eng.coreHumanMisalignment || "").trim(),
      ...(roleDynamics.length ? { roleDynamics } : {}),
      ...(isCustom && eng.infoGapPattern ? { infoGapPattern: String(eng.infoGapPattern || "").trim() } : {}),
      rhythmBudget: {
        idealScenes: normalizeEngineIdealScenes(eng.rhythmBudget?.idealScenes),
        maxDialogueLines: String(eng.rhythmBudget?.maxDialogueLines || "12-16句").trim()
      },
      ...(avoidDomains.length ? { avoidOriginalDomains: avoidDomains } : {}),
      ...(avoidMechanics.length ? { avoidEventMechanics: avoidMechanics } : {})
    };
  });
  return `## 【候选故事引擎库（已按跨班底净选、最少使用与类别分散抽出 ${cards.length} 张，仅供缺火苗时按需借半句错位，绝非必选槽位）】
使用规则：
1. 自由直球构思优先（默认推荐跳过引擎，engineId 与 engineName 直接填 ""）：只要从角色资料卡的日常窘境与专属设定能直接长出「3 秒秒懂、单根真因果、活人当面交锋、冷面活人尾刀」的好故事，直接自由构思！严禁为了套引擎槽位把两三个互不相干的梗硬缝成一集，也严禁编造无常识伪逻辑强行搭桥！
2. 仅当确需借一粒人际摩擦火苗时，才可从下方挑 1 张只借半句「人际错位火苗（coreHumanMisalignment）」（一旦借用须彻底避开其 avoidOriginalDomains 与 avoidEventMechanics，严禁换同义词做同构换皮，并如实填写对应的 engineId 与 engineName）。
3. 必过「张三李四替换必死测试」且强制多元切口轮换：全片 80 秒只准打透 1 个根植本系列角色职业脑回路、关系双标软肋、反差癖好、常识盲区或（未在冷却期的）专属设定的直球切口——换成普通人“张三李四”必须当场不成立，严禁单梗连发，也严禁单集叠塞两个大设定梗！
4. 严禁回显「两重错位叠加：一是…二是…」等模板套话，直接用干脆利落的大白话写清单一欲望、活人当面推拉与结尾那句活人大白话反杀尾刀。
${JSON.stringify(cards)}`;
}

export function buildV7SelectedEngineContext(engine, { characterNames = [] } = {}) {
  if (!engine || typeof engine !== "object") return "";
  const id = String(engine.id || "").trim();
  const name = String(engine.engineName || engine.name || "").trim();
  if (!id && !name) return "";
  const avoidDomains = sanitizeEngineAvoidDomains(engine, { characterNames });
  const avoidMechanics = sanitizeEngineAvoidMechanics(engine, { characterNames });
  const roleDynamics = summarizeEngineRoleDynamics(engine.roleSlotTraits);
  const lines = [
    `## 【当前延续的故事引擎（保持核心错位与推进张力；作者本轮新意见与角色本体奇观始终优先）】`,
    `- 引擎：${name || id}${engine.category ? `（${engine.category}）` : ""}${id ? ` [${id}]` : ""}`
  ];
  if (engine.coreHumanMisalignment) lines.push(`- 核心人性错位：${engine.coreHumanMisalignment}`);
  if (engine.infoGapPattern) lines.push(`- 信息差推进：${engine.infoGapPattern}`);
  if (roleDynamics.length) lines.push(`- 角色张力分工参考：${roleDynamics.join("；")}`);
  lines.push(`- 推荐场数与台词预算：${normalizeEngineIdealScenes(engine.rhythmBudget?.idealScenes)}，对白 ${engine.rhythmBudget?.maxDialogueLines || "12-18句"}`);
  if (avoidDomains.length) lines.push(`- 避开旧题材领域：${avoidDomains.join(" / ")}`);
  if (avoidMechanics.length) lines.push(`- 避开旧事件花招：${avoidMechanics.join(" / ")}`);
  return lines.join("\n");
}

export function buildStoryEnginesTopicsSection(engines = [], count = 6) {
  const list = Array.isArray(engines) ? engines.filter(Boolean) : [];
  if (!list.length) return "";
  const compact = list.map((eng) => ({
    id: eng.id,
    engineName: eng.engineName,
    category: eng.category,
    coreHumanMisalignment: eng.coreHumanMisalignment,
    roleSlotTraits: eng.roleSlotTraits,
    infoGapPattern: eng.infoGapPattern,
    rhythmBudget: eng.rhythmBudget
  }));
  return `## 可选故事引擎库（已按最少使用优先抽出 ${compact.length} 张，供本批 ${count} 条选题按需选用）：
使用说明：
1. 优先挑选 roleSlotTraits 与本系列角色性格、年龄契合的引擎，整批 ${count} 条尽量错开选用；不契合的可以直接跳过。
2. 借用其中的人性错位与信息差来构思全新日常故事，让中后段与收尾从本系列角色自然长出。
3. 使用了哪张引擎就如实填写它的 engineId 与 engineName（未使用可填 ""）。
${JSON.stringify(compact)}`;
}
