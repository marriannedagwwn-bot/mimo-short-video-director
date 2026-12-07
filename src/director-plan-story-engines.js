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
    rhythmBudget: eng.rhythmBudget,
    antiCopyGuard: eng.antiCopyGuard
  }));
  return `## 可选脱皮故事引擎库（已按本系列最少使用优先轮换抽出 ${compact.length} 张；请从中挑选最契合本系列角色真实性格与年龄的引擎，每条选题至多选 1 张且整批 ${count} 条互不重复）：
使用铁律（违背即废稿）：
1. **人设适配优先、严禁 OOC**：先看哪张引擎的 roleSlotTraits 天然契合本系列某 2–3 位角色的性格、年龄与说话节奏，再选该引擎！绝不为了硬凑某张引擎把冷面寡言角色写成话痨、或把幼崽写成说成人网语的大人；不贴合本系列人设的候选引擎直接跳过不用。
2. **绝对反抄袭隔离**：严禁触碰所选引擎 antiCopyGuard 里的 bannedDomains、bannedEventMechanics 与 bannedSurfaceWords！只借核心人性错位与信息差，换成完全不同的日常小场景和生活事件，中后段与收尾从本系列角色自己的软肋自然长出，绝不复刻原片尾声。
3. **如实标注 engineId 与 engineName**：使用了哪张引擎就填它的 id 和 engineName（纯治愈 slice_of_life 或自由原创可填 ""）。
${JSON.stringify(compact)}`;
}
