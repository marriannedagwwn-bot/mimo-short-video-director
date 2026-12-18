// 故事规划助手（2026-11-29）：浏览器与服务端共用的状态结构、输入校验与增量合并器。
//
// 对话与策划单只存在页面内存里（不进 Task Store、Artifact、localStorage 或 sessionStorage）。
// 每轮模型只输出增量 planPatch，由本模块做确定性合并与防篡改保护：未被点名的旧决定原样保留；
// 纯点选询问卡而没有自由改口文本时，禁止模型擅自删改已有决定。
import { isValidStoryDurationSeconds } from "./story-duration.js";
import {
  STORY_ENTRY_PROFILE_FIELD_MAX_CHARS,
  STORY_SOURCE_TEXT_MAX_CHARS,
  normalizeStoryText,
  storyTextLength
} from "./story-entry.js";

export const DIRECTOR_PLAN_STATE_SCHEMA_VERSION = "story_plan_state/1.0";
export const DIRECTOR_PLAN_NARRATIVE_MODES = Object.freeze(["dramatic", "slice_of_life"]);
export const DIRECTOR_PLAN_BEAT_STATUSES = Object.freeze(["confirmed", "delegated", "proposed", "open"]);
export const DIRECTOR_PLAN_DRAFT_FORMATS = Object.freeze(["sceneScript", "prose"]);
export const DIRECTOR_PLAN_READINESS_STATUSES = Object.freeze(["gathering", "discussing", "ready_for_draft"]);
export const DIRECTOR_PLAN_CHOICE_TYPES = Object.freeze(["option", "custom", "delegate", "skip"]);
export const DIRECTOR_PLAN_DECISION_SOURCES = Object.freeze(["author", "ai_topic", "ai_turn"]);

export const DIRECTOR_PLAN_LIMITS = Object.freeze({
  freeTextChars: 1500,
  historyEntries: 10,
  historyChars: 800,
  replyChars: 1200,
  confirmed: 24,
  delegated: 12,
  openingPremises: 10,
  lockedDialogue: 12,
  openTopics: 6,
  beatPreview: 8,
  questionsMax: 3,
  optionsMin: 2,
  optionsMax: 4,
  statementChars: 300,
  topicChars: 40,
  questionChars: 240,
  headerChars: 24,
  optionLabelChars: 80,
  optionReasonChars: 160,
  revisionInstructionChars: 1800,
  titleChars: 80,
  artStyleChars: 200
});

export const DIRECTOR_PLAN_MEDIA_LIMITS = Object.freeze({
  maxImages: 6,
  maxVideos: 2,
  maxTotal: 8,
  maxVideoFrames: 6,
  maxImageDataUrlChars: 3_500_000,
  maxVideoFrameDataUrlChars: 1_200_000,
  maxVideoThumbnailDataUrlChars: 500_000,
  maxVideoInlineDataUrlChars: 12_000_000,
  maxAudioBytes: 8 * 1024 * 1024,
  maxAudioDataUrlChars: 11_500_000,
  minAudioDurationSeconds: 2,
  maxAudioDurationSeconds: 15,
  maxTotalPayloadChars: 18_000_000,
  maxNameChars: 120,
  maxLabelChars: 24
});

const IMAGE_DATA_URL_PATTERN = /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/u;
const VIDEO_DATA_URL_PATTERN = /^data:video\/[\w.+-]+;base64,[A-Za-z0-9+/]+=*$/u;

export const DIRECTOR_PLAN_TOPICS_LIMITS = Object.freeze({
  directionChars: 400,
  minCount: 2,
  maxCount: 8,
  defaultCount: 6,
  maxExcludeTitles: 24,
  titleChars: 60
});

const CREATOR_CONTEXT_KEYS = ["fixedCharacter", "vertical", "constraints", "characterArtStyle", "aspectRatio", "targetDurationSeconds"];
const PLAN_STATE_KEYS = [
  "schemaVersion", "workingTitle", "narrativeMode", "premise",
  "openingPremises", "confirmed", "delegated", "lockedDialogue", "openTopics", "beatPreview",
  "selectedEngine"
];
const TURN_INPUT_KEYS = ["creatorContext", "planState", "history", "userInput", "media", "modelOverrides"];
const DRAFT_INPUT_KEYS = ["creatorContext", "planState", "draftFormat", "existingDraft", "revisionInstruction", "media", "modelOverrides", "enableFinalReview"];
const TOPICS_INPUT_KEYS = ["creatorContext", "direction", "count", "excludeTitles", "modelOverrides", "enableTopicReview"];
const QUESTION_ANSWER_KEYS = ["questionId", "header", "question", "choiceType", "selectedOptionId", "selectedLabel", "text"];
const ASPECT_RATIOS = new Set(["", "16:9", "9:16"]);

export class DirectorPlanInputError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = "DirectorPlanInputError";
    this.code = "DIRECTOR_PLAN_INPUT_INVALID";
    this.details = Array.isArray(details) ? details : [];
  }
}

export class DirectorPlanPatchError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = "DirectorPlanPatchError";
    this.code = "DIRECTOR_PLAN_PATCH_INVALID";
    this.details = Array.isArray(details) ? details : [];
  }
}

export function createEmptyDirectorPlanState() {
  return {
    schemaVersion: DIRECTOR_PLAN_STATE_SCHEMA_VERSION,
    workingTitle: "",
    narrativeMode: "",
    premise: "",
    openingPremises: [],
    confirmed: [],
    delegated: [],
    lockedDialogue: [],
    openTopics: [],
    beatPreview: []
  };
}

export function normalizeDirectorPlanCreatorContext(value) {
  if (value === undefined || value === null) {
    return {
      fixedCharacter: "",
      vertical: "",
      constraints: "",
      characterArtStyle: "",
      aspectRatio: "",
      targetDurationSeconds: null
    };
  }
  exactKeys(value, "creatorContext", CREATOR_CONTEXT_KEYS, { optional: CREATOR_CONTEXT_KEYS });
  const aspectRatio = value.aspectRatio === undefined || value.aspectRatio === null ? "" : String(value.aspectRatio).trim();
  if (!ASPECT_RATIOS.has(aspectRatio)) {
    throw new DirectorPlanInputError("creatorContext.aspectRatio 只能是 16:9、9:16 或空字符串");
  }
  let targetDurationSeconds = null;
  if (value.targetDurationSeconds !== undefined && value.targetDurationSeconds !== null && value.targetDurationSeconds !== "") {
    const num = Number(value.targetDurationSeconds);
    if (!isValidStoryDurationSeconds(num)) {
      throw new DirectorPlanInputError("creatorContext.targetDurationSeconds 必须是合法整数秒数");
    }
    targetDurationSeconds = num;
  }
  return {
    fixedCharacter: boundedText(value.fixedCharacter, "creatorContext.fixedCharacter", STORY_ENTRY_PROFILE_FIELD_MAX_CHARS),
    vertical: boundedText(value.vertical, "creatorContext.vertical", STORY_ENTRY_PROFILE_FIELD_MAX_CHARS),
    constraints: boundedText(value.constraints, "creatorContext.constraints", STORY_ENTRY_PROFILE_FIELD_MAX_CHARS),
    characterArtStyle: boundedText(value.characterArtStyle, "creatorContext.characterArtStyle", DIRECTOR_PLAN_LIMITS.artStyleChars),
    aspectRatio,
    targetDurationSeconds
  };
}

export function normalizeDirectorPlanState(value) {
  if (value === undefined || value === null) return createEmptyDirectorPlanState();
  exactKeys(value, "planState", PLAN_STATE_KEYS, { optional: ["schemaVersion", "selectedEngine"] });
  if (value.schemaVersion !== undefined && value.schemaVersion !== DIRECTOR_PLAN_STATE_SCHEMA_VERSION) {
    throw new DirectorPlanInputError(`planState.schemaVersion 必须是 ${DIRECTOR_PLAN_STATE_SCHEMA_VERSION}`);
  }
  const narrativeMode = value.narrativeMode === undefined || value.narrativeMode === null
    ? ""
    : String(value.narrativeMode).trim();
  if (narrativeMode && !DIRECTOR_PLAN_NARRATIVE_MODES.includes(narrativeMode)) {
    throw new DirectorPlanInputError(`planState.narrativeMode 只能是 ${DIRECTOR_PLAN_NARRATIVE_MODES.join(" 或 ")}`);
  }
  const confirmed = normalizeItemArray(value.confirmed, "planState.confirmed", DIRECTOR_PLAN_LIMITS.confirmed, (item, name) => {
    exactKeys(item, name, ["id", "topic", "statement", "source"], { optional: ["source"] });
    const rawSource = item.source === undefined || item.source === null ? "" : String(item.source).trim();
    if (rawSource && !DIRECTOR_PLAN_DECISION_SOURCES.includes(rawSource)) {
      throw new DirectorPlanInputError(`${name}.source 只能是 ${DIRECTOR_PLAN_DECISION_SOURCES.join(" / ")}`);
    }
    return {
      id: boundedText(item.id, `${name}.id`, 24, { required: true }),
      topic: boundedText(item.topic, `${name}.topic`, DIRECTOR_PLAN_LIMITS.topicChars, { required: true }),
      statement: boundedText(item.statement, `${name}.statement`, DIRECTOR_PLAN_LIMITS.statementChars, { required: true }),
      ...(rawSource ? { source: rawSource } : {})
    };
  });
  assertUniqueIds(confirmed, "planState.confirmed");
  const delegated = normalizeItemArray(value.delegated, "planState.delegated", DIRECTOR_PLAN_LIMITS.delegated, (item, name) => {
    exactKeys(item, name, ["id", "topic", "scope"]);
    return {
      id: boundedText(item.id, `${name}.id`, 24, { required: true }),
      topic: boundedText(item.topic, `${name}.topic`, DIRECTOR_PLAN_LIMITS.topicChars, { required: true }),
      scope: boundedText(item.scope, `${name}.scope`, DIRECTOR_PLAN_LIMITS.statementChars, { required: true })
    };
  });
  assertUniqueIds(delegated, "planState.delegated");
  const beatPreview = normalizeItemArray(value.beatPreview, "planState.beatPreview", DIRECTOR_PLAN_LIMITS.beatPreview, (item, name) => {
    exactKeys(item, name, ["order", "label", "summary", "status", "approxSeconds"]);
    const order = Number(item.order);
    if (!Number.isInteger(order) || order < 1 || order > 32) {
      throw new DirectorPlanInputError(`${name}.order 必须是 1–32 的整数`);
    }
    const status = String(item.status || "").trim();
    if (!DIRECTOR_PLAN_BEAT_STATUSES.includes(status)) {
      throw new DirectorPlanInputError(`${name}.status 不是已知的脉络状态`);
    }
    const approxSeconds = Number(item.approxSeconds);
    if (!Number.isFinite(approxSeconds) || approxSeconds < 0 || approxSeconds > 600) {
      throw new DirectorPlanInputError(`${name}.approxSeconds 必须是 0–600 之间的数字`);
    }
    return {
      order,
      label: boundedText(item.label, `${name}.label`, DIRECTOR_PLAN_LIMITS.topicChars, { required: true }),
      summary: boundedText(item.summary, `${name}.summary`, DIRECTOR_PLAN_LIMITS.statementChars, { required: true }),
      status,
      approxSeconds: Math.round(approxSeconds)
    };
  });
  let selectedEngine = null;
  if (value.selectedEngine !== undefined && value.selectedEngine !== null) {
    exactKeys(value.selectedEngine, "planState.selectedEngine", ["id", "name", "category"], { optional: ["id", "name", "category"] });
    const engId = boundedText(value.selectedEngine.id, "planState.selectedEngine.id", 64);
    const engName = boundedText(value.selectedEngine.name, "planState.selectedEngine.name", 80);
    const engCategory = boundedText(value.selectedEngine.category, "planState.selectedEngine.category", 40);
    if (engId || engName) {
      selectedEngine = {
        id: engId,
        name: engName,
        ...(engCategory ? { category: engCategory } : {})
      };
    }
  }
  return {
    schemaVersion: DIRECTOR_PLAN_STATE_SCHEMA_VERSION,
    workingTitle: boundedText(value.workingTitle, "planState.workingTitle", DIRECTOR_PLAN_LIMITS.titleChars),
    narrativeMode,
    premise: boundedText(value.premise, "planState.premise", DIRECTOR_PLAN_LIMITS.statementChars),
    openingPremises: normalizeStringList(value.openingPremises, "planState.openingPremises", DIRECTOR_PLAN_LIMITS.openingPremises, DIRECTOR_PLAN_LIMITS.statementChars),
    confirmed,
    delegated,
    lockedDialogue: normalizeStringList(value.lockedDialogue, "planState.lockedDialogue", DIRECTOR_PLAN_LIMITS.lockedDialogue, DIRECTOR_PLAN_LIMITS.statementChars),
    openTopics: normalizeStringList(value.openTopics, "planState.openTopics", DIRECTOR_PLAN_LIMITS.openTopics, DIRECTOR_PLAN_LIMITS.topicChars),
    beatPreview,
    ...(selectedEngine ? { selectedEngine } : {})
  };
}

export function normalizeDirectorPlanTurnInput(input, originalVideos) {
  exactKeys(input, "请求", TURN_INPUT_KEYS, { optional: ["creatorContext", "planState", "history", "media", "modelOverrides"] });
  const creatorContext = normalizeDirectorPlanCreatorContext(input.creatorContext);
  const planState = normalizeDirectorPlanState(input.planState);
  const history = normalizeHistory(input.history);
  const media = normalizeDirectorPlanMedia(input.media, originalVideos);
  const userInput = normalizeUserInput(input.userInput, media);
  return {
    creatorContext,
    planState,
    history,
    userInput,
    media
  };
}

export function normalizeDirectorPlanDraftInput(input, originalVideos) {
  exactKeys(input, "请求", DRAFT_INPUT_KEYS, { optional: ["creatorContext", "draftFormat", "existingDraft", "revisionInstruction", "media", "modelOverrides", "enableFinalReview"] });
  const creatorContext = normalizeDirectorPlanCreatorContext(input.creatorContext);
  const planState = normalizeDirectorPlanState(input.planState);
  const draftFormat = input.draftFormat === undefined || input.draftFormat === null || input.draftFormat === ""
    ? "sceneScript"
    : String(input.draftFormat).trim();
  if (!DIRECTOR_PLAN_DRAFT_FORMATS.includes(draftFormat)) {
    throw new DirectorPlanInputError(`draftFormat 只能是 ${DIRECTOR_PLAN_DRAFT_FORMATS.join(" 或 ")}`);
  }
  const existingDraft = normalizeExistingDraft(input.existingDraft);
  const revisionInstruction = boundedText(input.revisionInstruction, "revisionInstruction", DIRECTOR_PLAN_LIMITS.revisionInstructionChars);
  if (revisionInstruction && !existingDraft) {
    throw new DirectorPlanInputError("提供了 revisionInstruction 时必须同时提供 existingDraft");
  }
  if (input.enableFinalReview !== undefined && typeof input.enableFinalReview !== "boolean") {
    throw new DirectorPlanInputError("enableFinalReview 必须是布尔值");
  }
  const enableFinalReview = Boolean(input.enableFinalReview);
  const media = normalizeDirectorPlanMedia(input.media, originalVideos);
  if (!planState.premise && !planState.confirmed.length && !existingDraft) {
    throw new DirectorPlanInputError("至少需要一句话想法、已确认决定或现有成稿，才能生成完整故事");
  }
  return {
    creatorContext,
    planState,
    draftFormat,
    existingDraft,
    revisionInstruction,
    enableFinalReview,
    media
  };
}

export function normalizeDirectorPlanTopicsInput(input) {
  exactKeys(input ?? {}, "请求", TOPICS_INPUT_KEYS, { optional: TOPICS_INPUT_KEYS });
  const raw = input && typeof input === "object" ? input : {};
  const creatorContext = normalizeDirectorPlanCreatorContext(raw.creatorContext);
  const direction = boundedText(raw.direction, "direction", DIRECTOR_PLAN_TOPICS_LIMITS.directionChars);
  let count = DIRECTOR_PLAN_TOPICS_LIMITS.defaultCount;
  if (raw.count !== undefined && raw.count !== null && raw.count !== "") {
    const num = Number(raw.count);
    if (!Number.isInteger(num) || num < DIRECTOR_PLAN_TOPICS_LIMITS.minCount || num > DIRECTOR_PLAN_TOPICS_LIMITS.maxCount) {
      throw new DirectorPlanInputError(`count 必须是 ${DIRECTOR_PLAN_TOPICS_LIMITS.minCount}–${DIRECTOR_PLAN_TOPICS_LIMITS.maxCount} 之间的整数`);
    }
    count = num;
  }
  const excludeTitles = cleanStringArray(
    normalizeStringList(raw.excludeTitles, "excludeTitles", DIRECTOR_PLAN_TOPICS_LIMITS.maxExcludeTitles, DIRECTOR_PLAN_LIMITS.titleChars),
    DIRECTOR_PLAN_TOPICS_LIMITS.maxExcludeTitles,
    DIRECTOR_PLAN_LIMITS.titleChars
  );
  let enableTopicReview = true;
  if (raw.enableTopicReview !== undefined && raw.enableTopicReview !== null) {
    if (typeof raw.enableTopicReview !== "boolean") {
      throw new DirectorPlanInputError("enableTopicReview 必须是布尔值");
    }
    enableTopicReview = raw.enableTopicReview;
  }
  return {
    creatorContext,
    direction,
    count,
    excludeTitles,
    enableTopicReview
  };
}

function splitConflictIntoTwoBeats(coreConflict) {
  const text = String(coreConflict || "").trim();
  const defaultEscalation = "在上一拍冲突基础上加码升级、拉满冷热温差并蓄力至结尾反转";
  if (!text) {
    return {
      setup: "误会或字面执行引发初次翻车",
      escalation: "层层加码与冷热对撞"
    };
  }
  const strongParts = text.split(/(?<=[。；;！!？?\n])/u).map((s) => s.trim()).filter(Boolean);
  const parts = strongParts.length >= 2
    ? strongParts
    : text.length >= 30
      ? text.split(/(?<=[，,])/u).map((s) => s.trim()).filter(Boolean)
      : [text];
  if (parts.length < 2) {
    return { setup: text, escalation: defaultEscalation };
  }
  const half = text.length / 2;
  let bestSplit = 1;
  let bestDist = Infinity;
  let acc = 0;
  for (let i = 0; i < parts.length - 1; i += 1) {
    acc += parts[i].length;
    const dist = Math.abs(acc - half);
    if (dist < bestDist) {
      bestDist = dist;
      bestSplit = i + 1;
    }
  }
  const setup = parts.slice(0, bestSplit).join("").trim();
  const escalation = parts.slice(bestSplit).join("").trim();
  return {
    setup: setup || text,
    escalation: escalation || defaultEscalation
  };
}

export function computeTopicTimelineRanges(estimatedSeconds = 80) {
  const total = Math.max(15, Math.min(300, Math.round(Number(estimatedSeconds) || 80)));
  const b1 = Math.max(4, Math.round(total * 0.15));
  const b2 = Math.max(6, Math.round(total * 0.29));
  const b3 = Math.max(6, Math.round(total * 0.31));
  const b4 = Math.max(5, total - b1 - b2 - b3);
  const t1 = b1;
  const t2 = t1 + b2;
  const t3 = t2 + b3;
  return {
    total,
    beats: [
      { start: 0, end: t1, duration: b1, range: `0–${t1} 秒` },
      { start: t1, end: t2, duration: b2, range: `${t1}–${t2} 秒` },
      { start: t2, end: t3, duration: b3, range: `${t2}–${t3} 秒` },
      { start: t3, end: total, duration: b4, range: `${t3}–${total} 秒` }
    ]
  };
}

export function buildPlanStateFromTopic(topic, { lockConfirmed = true } = {}) {
  if (!topic || typeof topic !== "object") {
    throw new DirectorPlanInputError("选题内容无效");
  }
  const title = truncateText(String(topic.title || "").trim(), DIRECTOR_PLAN_LIMITS.titleChars);
  const tagline = truncateText(String(topic.tagline || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const openingHook = truncateText(String(topic.openingHook || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const coreConflict = truncateText(String(topic.coreConflict || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const escalationSecond = truncateText(String(topic.escalationSecond || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const endingTwist = truncateText(String(topic.endingTwist || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const cast = Array.isArray(topic.cast)
    ? topic.cast.map((name) => String(name || "").trim()).filter(Boolean)
    : [];
  const narrativeMode = DIRECTOR_PLAN_NARRATIVE_MODES.includes(topic.narrativeMode)
    ? topic.narrativeMode
    : "dramatic";
  const timeline = computeTopicTimelineRanges(topic.estimatedSeconds || 75);
  const [r1, r2, r3, r4] = timeline.beats;
  const conflictBeats = escalationSecond
    ? { setup: coreConflict, escalation: escalationSecond }
    : splitConflictIntoTwoBeats(coreConflict);

  const visualPeakMoment = truncateText(String(topic.visualPeakMoment || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const delayedColdGag = truncateText(String(topic.delayedColdGag || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const codaPunch = truncateText(String(topic.codaPunch || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
  const punchUp = truncateText(String(topic.review?.punchUp || "").trim(), DIRECTOR_PLAN_LIMITS.statementChars);

  const confirmed = [];
  if (tagline) confirmed.push({ id: `D${confirmed.length + 1}`, topic: "核心选题", statement: tagline, source: "ai_topic" });
  if (cast.length) confirmed.push({ id: `D${confirmed.length + 1}`, topic: "出镜角色", statement: truncateText(cast.join("、"), DIRECTOR_PLAN_LIMITS.statementChars), source: "ai_topic" });
  if (lockConfirmed) {
    if (openingHook) confirmed.push({ id: `D${confirmed.length + 1}`, topic: escalationSecond ? `起手（${r1.range}）` : "前5秒钩子", statement: openingHook, source: "ai_topic" });
    if (coreConflict) confirmed.push({ id: `D${confirmed.length + 1}`, topic: escalationSecond ? `升级一（${r2.range}）` : "中段冲突升级", statement: coreConflict, source: "ai_topic" });
    if (escalationSecond) confirmed.push({ id: `D${confirmed.length + 1}`, topic: `升级二（${r3.range}）`, statement: escalationSecond, source: "ai_topic" });
    if (endingTwist) confirmed.push({ id: `D${confirmed.length + 1}`, topic: escalationSecond ? `狠收尾（${r4.range}）` : "结尾回旋镖", statement: endingTwist, source: "ai_topic" });
    if (visualPeakMoment) confirmed.push({ id: `D${confirmed.length + 1}`, topic: "Q版画面爆点", statement: visualPeakMoment, source: "ai_topic" });
    if (delayedColdGag) confirmed.push({ id: `D${confirmed.length + 1}`, topic: "慢半拍冷碎梗", statement: delayedColdGag, source: "ai_topic" });
    if (codaPunch) confirmed.push({ id: `D${confirmed.length + 1}`, topic: "尾声二次暴击", statement: codaPunch, source: "ai_topic" });
    if (punchUp) confirmed.push({ id: `D${confirmed.length + 1}`, topic: "总编导加狠一刀", statement: punchUp, source: "ai_topic" });
  }

  const state = createEmptyDirectorPlanState();
  state.workingTitle = title;
  state.narrativeMode = narrativeMode;
  state.premise = tagline || title;
  state.confirmed = confirmed;
  const engId = truncateText(String(topic.engineId || "").trim(), 64);
  const engName = truncateText(String(topic.engineName || "").trim(), 80);
  if (engId || engName) {
    state.selectedEngine = { id: engId, name: engName };
  }
  if (!lockConfirmed) {
    state.openTopics = ["中段动作与喜剧升级", "结尾落点方式"];
  }
  const beatStatus = lockConfirmed ? "confirmed" : "proposed";
  state.beatPreview = [
    { order: 1, label: lockConfirmed ? "极速立钩" : "开场立钩", summary: openingHook || tagline || "强反差开场", status: beatStatus, approxSeconds: r1.duration },
    { order: 2, label: lockConfirmed ? "错位起势" : "起势推进", summary: conflictBeats.setup, status: beatStatus, approxSeconds: r2.duration },
    { order: 3, label: "升级拉扯", summary: conflictBeats.escalation, status: escalationSecond ? beatStatus : "proposed", approxSeconds: r3.duration },
    { order: 4, label: lockConfirmed ? "回旋镖收网" : "收尾落点", summary: endingTwist || "顺着情绪自然收尾", status: beatStatus, approxSeconds: r4.duration }
  ];
  return state;
}

// 判断本轮是否允许删改旧的 confirmed 条目：
// 只要有自由输入文本，或者询问卡里包含用户手写 custom 回答，就允许作者表达反悔；
// 纯点选 option / delegate / skip 时不允许模型顺手删改非本题相关的旧决定。
export function turnAllowsModifyingExistingConfirmed(userInput) {
  if (String(userInput?.freeText || "").trim()) return true;
  return (userInput?.answers || []).some((answer) => answer.choiceType === "custom" && String(answer.text || "").trim());
}

export function inferTurnDecisionSource(userInput) {
  if (String(userInput?.freeText || "").trim()) return "author";
  const answers = Array.isArray(userInput?.answers) ? userInput.answers : [];
  if (answers.some((answer) => answer?.choiceType === "option" || answer?.choiceType === "custom")) {
    return "author";
  }
  return "ai_turn";
}

/**
 * 确定性合并每轮增量 patch 到当前 planState。
 * 不管模型写了什么，未被 updateConfirmed / removeConfirmed 点名的旧决定都原样保留。
 */
export function applyDirectorPlanPatch(planState, patch, { allowModifyExisting = true, decisionSource = "" } = {}) {
  const base = normalizeDirectorPlanState(planState);
  const next = structuredClone(base);
  const normalizedDecisionSource = DIRECTOR_PLAN_DECISION_SOURCES.includes(String(decisionSource || "").trim())
    ? String(decisionSource).trim()
    : "";
  const errors = [];
  const pushError = (code, path, reason) => errors.push({ code, path, reason });

  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new DirectorPlanPatchError("planPatch 必须是对象", [{
      code: "STORY_PLANNER_PATCH_TYPE",
      path: "/planPatch",
      reason: "planPatch 必须是对象"
    }]);
  }

  const confirmedById = new Map(next.confirmed.map((item) => [item.id, item]));
  const addedConfirmed = [];
  const updatedConfirmed = [];
  const removedConfirmed = [];
  const addedDelegated = [];

  const updateList = Array.isArray(patch.updateConfirmed) ? patch.updateConfirmed : [];
  const removeList = Array.isArray(patch.removeConfirmed) ? patch.removeConfirmed : [];
  if (!allowModifyExisting && (updateList.length || removeList.length)) {
    pushError(
      "STORY_PLANNER_UNSOLICITED_MUTATION",
      "/planPatch",
      "本轮用户只是点选询问卡，没有要求修改或撤销已有决定；不能擅自改动 updateConfirmed 或 removeConfirmed"
    );
  }

  for (let i = 0; i < updateList.length; i += 1) {
    const entry = updateList[i];
    const target = confirmedById.get(entry?.id);
    if (!target) {
      pushError("STORY_PLANNER_TARGET_MISSING", `/planPatch/updateConfirmed/${i}/id`, `找不到要修改的已确认决定 ${entry?.id || "（空）"}`);
      continue;
    }
    const reason = String(entry?.reasonFromAuthor || "").trim();
    if (!reason) {
      pushError("STORY_PLANNER_MUTATION_REASON_MISSING", `/planPatch/updateConfirmed/${i}/reasonFromAuthor`, "修改已有决定必须写明作者本轮哪句话触发了变更");
      continue;
    }
    const topic = String(entry?.topic || "").trim() || target.topic;
    const statement = String(entry?.statement || "").trim();
    if (!statement) {
      pushError("STORY_PLANNER_STATEMENT_EMPTY", `/planPatch/updateConfirmed/${i}/statement`, "修改后的决定内容不能为空");
      continue;
    }
    target.topic = truncateText(topic, DIRECTOR_PLAN_LIMITS.topicChars);
    target.statement = truncateText(statement, DIRECTOR_PLAN_LIMITS.statementChars);
    const nextSource = DIRECTOR_PLAN_DECISION_SOURCES.includes(String(entry?.source || "").trim())
      ? String(entry.source).trim()
      : normalizedDecisionSource;
    if (nextSource) target.source = nextSource;
    updatedConfirmed.push({ ...target, reasonFromAuthor: reason });
  }

  const removeIds = new Set();
  for (let i = 0; i < removeList.length; i += 1) {
    const entry = removeList[i];
    if (!confirmedById.has(entry?.id)) {
      pushError("STORY_PLANNER_TARGET_MISSING", `/planPatch/removeConfirmed/${i}/id`, `找不到要撤销的已确认决定 ${entry?.id || "（空）"}`);
      continue;
    }
    const reason = String(entry?.reasonFromAuthor || "").trim();
    if (!reason) {
      pushError("STORY_PLANNER_MUTATION_REASON_MISSING", `/planPatch/removeConfirmed/${i}/reasonFromAuthor`, "撤销已有决定必须写明作者本轮哪句话触发了撤销");
      continue;
    }
    removeIds.add(entry.id);
    removedConfirmed.push({ id: entry.id, reasonFromAuthor: reason });
  }
  if (removeIds.size) {
    next.confirmed = next.confirmed.filter((item) => !removeIds.has(item.id));
  }

  let nextDIndex = nextNumericId(next.confirmed, "D");
  const addList = Array.isArray(patch.addConfirmed) ? patch.addConfirmed : [];
  for (let i = 0; i < addList.length; i += 1) {
    const entry = addList[i];
    const topic = String(entry?.topic || "").trim();
    const statement = String(entry?.statement || "").trim();
    if (!topic || !statement) {
      pushError("STORY_PLANNER_STATEMENT_EMPTY", `/planPatch/addConfirmed/${i}`, "新增确认决定必须填写 topic 与 statement");
      continue;
    }
    const duplicate = next.confirmed.find((item) => item.topic === topic && item.statement === statement);
    if (duplicate) continue;
    const entrySource = DIRECTOR_PLAN_DECISION_SOURCES.includes(String(entry?.source || "").trim())
      ? String(entry.source).trim()
      : normalizedDecisionSource;
    const item = {
      id: `D${nextDIndex++}`,
      topic: truncateText(topic, DIRECTOR_PLAN_LIMITS.topicChars),
      statement: truncateText(statement, DIRECTOR_PLAN_LIMITS.statementChars),
      ...(entrySource ? { source: entrySource } : {})
    };
    next.confirmed.push(item);
    addedConfirmed.push(item);
  }
  if (next.confirmed.length > DIRECTOR_PLAN_LIMITS.confirmed) {
    pushError("STORY_PLANNER_LIMIT_EXCEEDED", "/planPatch/addConfirmed", `已确认决定最多 ${DIRECTOR_PLAN_LIMITS.confirmed} 条，当前 ${next.confirmed.length} 条`);
  }

  let nextGIndex = nextNumericId(next.delegated, "G");
  const addDelegated = Array.isArray(patch.addDelegated) ? patch.addDelegated : [];
  for (let i = 0; i < addDelegated.length; i += 1) {
    const entry = addDelegated[i];
    const topic = String(entry?.topic || "").trim();
    const scope = String(entry?.scope || "").trim();
    if (!topic || !scope) {
      pushError("STORY_PLANNER_DELEGATE_EMPTY", `/planPatch/addDelegated/${i}`, "新增自主授权必须填写 topic 与 scope");
      continue;
    }
    const duplicate = next.delegated.find((item) => item.topic === topic && item.scope === scope);
    if (duplicate) continue;
    const item = {
      id: `G${nextGIndex++}`,
      topic: truncateText(topic, DIRECTOR_PLAN_LIMITS.topicChars),
      scope: truncateText(scope, DIRECTOR_PLAN_LIMITS.statementChars)
    };
    next.delegated.push(item);
    addedDelegated.push(item);
  }
  if (next.delegated.length > DIRECTOR_PLAN_LIMITS.delegated) {
    pushError("STORY_PLANNER_LIMIT_EXCEEDED", "/planPatch/addDelegated", `已授权项最多 ${DIRECTOR_PLAN_LIMITS.delegated} 条，当前 ${next.delegated.length} 条`);
  }

  if (typeof patch.setWorkingTitle === "string") {
    const val = patch.setWorkingTitle.trim();
    if (val) next.workingTitle = truncateText(val, DIRECTOR_PLAN_LIMITS.titleChars);
  }
  if (typeof patch.setNarrativeMode === "string" && patch.setNarrativeMode.trim()) {
    const mode = patch.setNarrativeMode.trim();
    if (!DIRECTOR_PLAN_NARRATIVE_MODES.includes(mode)) {
      pushError("STORY_PLANNER_NARRATIVE_MODE_INVALID", "/planPatch/setNarrativeMode", `setNarrativeMode 只能是 ${DIRECTOR_PLAN_NARRATIVE_MODES.join(" 或 ")}`);
    } else {
      next.narrativeMode = mode;
    }
  }
  if (typeof patch.setPremise === "string") {
    const val = patch.setPremise.trim();
    if (val) next.premise = truncateText(val, DIRECTOR_PLAN_LIMITS.statementChars);
  }
  if (Array.isArray(patch.setOpeningPremises) && patch.setOpeningPremises.length) {
    next.openingPremises = cleanStringArray(patch.setOpeningPremises, DIRECTOR_PLAN_LIMITS.openingPremises, DIRECTOR_PLAN_LIMITS.statementChars);
  }
  if (Array.isArray(patch.setLockedDialogue) && patch.setLockedDialogue.length) {
    next.lockedDialogue = cleanStringArray(patch.setLockedDialogue, DIRECTOR_PLAN_LIMITS.lockedDialogue, DIRECTOR_PLAN_LIMITS.statementChars);
  }
  if (Array.isArray(patch.setOpenTopics)) {
    next.openTopics = cleanStringArray(patch.setOpenTopics, DIRECTOR_PLAN_LIMITS.openTopics, DIRECTOR_PLAN_LIMITS.topicChars);
  }
  if (Array.isArray(patch.setBeatPreview) && patch.setBeatPreview.length) {
    next.beatPreview = patch.setBeatPreview.slice(0, DIRECTOR_PLAN_LIMITS.beatPreview).map((beat, index) => {
      const status = DIRECTOR_PLAN_BEAT_STATUSES.includes(beat?.status) ? beat.status : "proposed";
      const approxSeconds = Number.isFinite(Number(beat?.approxSeconds))
        ? Math.max(0, Math.min(600, Math.round(Number(beat.approxSeconds))))
        : 10;
      const label = truncateText(String(beat?.label || `第 ${index + 1} 拍`).trim(), DIRECTOR_PLAN_LIMITS.topicChars);
      const summary = truncateText(String(beat?.summary || "待补充").trim(), DIRECTOR_PLAN_LIMITS.statementChars);
      return { order: index + 1, label, summary, status, approxSeconds };
    });
  }

  if (errors.length) {
    throw new DirectorPlanPatchError(
      `策划单更新失败：${errors.map((err) => err.reason).join("；")}`,
      errors
    );
  }

  return {
    state: next,
    diff: { addedConfirmed, updatedConfirmed, removedConfirmed, addedDelegated }
  };
}

export function formatDirectorPlanMarkdown(planState, draft = null) {
  const state = normalizeDirectorPlanState(planState);
  const lines = [];
  lines.push(`# ${state.workingTitle || "未命名故事策划单"}`);
  if (state.narrativeMode) {
    lines.push(`- 叙事取向：${state.narrativeMode === "slice_of_life" ? "生活片段型（slice_of_life）" : "剧情冲突型（dramatic）"}`);
  }
  if (state.premise) lines.push(`- 故事核：${state.premise}`);
  if (state.openingPremises.length) {
    lines.push("", "## 开场前当前事实");
    for (const item of state.openingPremises) lines.push(`- ${item}`);
  }
  if (state.confirmed.length) {
    lines.push("", "## 作者已确认决定");
    for (const item of state.confirmed) lines.push(`- [${item.id}] ${item.topic}：${item.statement}`);
  }
  if (state.delegated.length) {
    lines.push("", "## 已授权 AI 自主决定");
    for (const item of state.delegated) lines.push(`- [${item.id}] ${item.topic}：${item.scope}`);
  }
  if (state.lockedDialogue.length) {
    lines.push("", "## 要求保留的关键台词");
    for (const item of state.lockedDialogue) lines.push(`- 「${item}」`);
  }
  if (state.openTopics.length) {
    lines.push("", "## 尚未确定的分叉");
    for (const item of state.openTopics) lines.push(`- ${item}`);
  }
  if (state.beatPreview.length) {
    lines.push("", "## 故事脉络预览");
    for (const beat of state.beatPreview) {
      lines.push(`${beat.order}. **${beat.label}**（约 ${beat.approxSeconds} 秒 · ${beat.status}）：${beat.summary}`);
    }
  }
  if (draft?.storyText) {
    lines.push("", `## 完整故事成稿：${draft.title || state.workingTitle || "未命名"}`, "", draft.storyText);
  }
  return lines.join("\n");
}

function normalizeHistory(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new DirectorPlanInputError("history 必须是数组");
  if (value.length > DIRECTOR_PLAN_LIMITS.historyEntries) {
    throw new DirectorPlanInputError(`history 不能超过 ${DIRECTOR_PLAN_LIMITS.historyEntries} 条`);
  }
  return value.map((entry, index) => {
    const name = `history[${index}]`;
    exactKeys(entry, name, ["role", "text"]);
    if (!["user", "agent"].includes(entry.role)) {
      throw new DirectorPlanInputError(`${name}.role 只能是 user 或 agent`);
    }
    return {
      role: entry.role,
      text: boundedText(entry.text, `${name}.text`, DIRECTOR_PLAN_LIMITS.historyChars, { required: true })
    };
  });
}

export function normalizeDirectorPlanMedia(value, originalVideos) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new DirectorPlanInputError("media 必须是数组");
  if (value.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxTotal) {
    throw new DirectorPlanInputError(`参考素材总数不能超过 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxTotal} 个`);
  }
  const seenIds = new Set();
  const seenLabels = new Set();
  let imageCount = 0;
  let videoCount = 0;
  let totalChars = 0;

  const normalized = value.map((item, index) => {
    const name = `media[${index}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new DirectorPlanInputError(`${name} 必须是对象`);
    }
    const kind = String(item.kind || "").trim();
    if (!["image", "video"].includes(kind)) {
      throw new DirectorPlanInputError(`${name}.kind 只能是 image 或 video`);
    }
    if (kind === "image") {
      exactKeys(item, name, ["id", "kind", "label", "name", "dataUrl"], { optional: ["name"] });
      imageCount += 1;
      if (imageCount > DIRECTOR_PLAN_MEDIA_LIMITS.maxImages) {
        throw new DirectorPlanInputError(`参考图片最多 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxImages} 张`);
      }
      const id = boundedText(item.id, `${name}.id`, 40, { required: true });
      const label = boundedText(item.label, `${name}.label`, DIRECTOR_PLAN_MEDIA_LIMITS.maxLabelChars, { required: true });
      if (seenIds.has(id)) throw new DirectorPlanInputError(`media 存在重复编号：${id}`);
      if (seenLabels.has(label)) throw new DirectorPlanInputError(`media 存在重复标签：${label}`);
      seenIds.add(id);
      seenLabels.add(label);

      const dataUrl = String(item.dataUrl || "").trim();
      if (!IMAGE_DATA_URL_PATTERN.test(dataUrl)) {
        throw new DirectorPlanInputError(`${name}.dataUrl 必须是 jpeg/png/webp/gif 的 base64 data URL`);
      }
      if (dataUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxImageDataUrlChars) {
        throw new DirectorPlanInputError(`${label} 体积过大，请压缩后再上传`);
      }
      totalChars += dataUrl.length;
      return {
        id,
        kind: "image",
        label,
        name: boundedText(item.name, `${name}.name`, DIRECTOR_PLAN_MEDIA_LIMITS.maxNameChars),
        dataUrl
      };
    }

    exactKeys(item, name, ["id", "kind", "label", "name", "durationSeconds", "frames", "videoDataUrl", "thumbnailDataUrl"], {
      optional: ["name", "durationSeconds", "videoDataUrl", "thumbnailDataUrl"]
    });
    videoCount += 1;
    if (videoCount > DIRECTOR_PLAN_MEDIA_LIMITS.maxVideos) {
      throw new DirectorPlanInputError(`参考视频最多 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxVideos} 个`);
    }
    const id = boundedText(item.id, `${name}.id`, 40, { required: true });
    const label = boundedText(item.label, `${name}.label`, DIRECTOR_PLAN_MEDIA_LIMITS.maxLabelChars, { required: true });
    if (seenIds.has(id)) throw new DirectorPlanInputError(`media 存在重复编号：${id}`);
    if (seenLabels.has(label)) throw new DirectorPlanInputError(`media 存在重复标签：${label}`);
    seenIds.add(id);
    seenLabels.add(label);

    let durationSeconds = null;
    if (item.durationSeconds !== undefined && item.durationSeconds !== null) {
      const dur = Number(item.durationSeconds);
      if (!Number.isFinite(dur) || dur <= 0) {
        throw new DirectorPlanInputError(`${label} 的时长必须为有限正数`);
      }
      durationSeconds = Number(dur.toFixed(2));
    }

    const originalVideo = originalVideos?.get(id);
    if (originalVideo && (item.videoDataUrl || item.frames?.length)) {
      throw new DirectorPlanInputError(`${label} 的原视频附件重复提供了其他画面`);
    }
    if (!Array.isArray(item.frames) || (!originalVideo && !item.videoDataUrl && !item.frames.length) || item.frames.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoFrames) {
      throw new DirectorPlanInputError(`${label} 需要 1–${DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoFrames} 帧抽样画面`);
    }
    const frames = item.frames.map((frame, fIndex) => {
      const fName = `${name}.frames[${fIndex}]`;
      exactKeys(frame, fName, ["timestamp", "dataUrl"], { optional: ["timestamp"] });
      const ts = frame.timestamp === undefined || frame.timestamp === null ? 0 : Number(frame.timestamp);
      if (!Number.isFinite(ts) || ts < 0) {
        throw new DirectorPlanInputError(`${fName}.timestamp 必须是非负数字`);
      }
      const dataUrl = String(frame.dataUrl || "").trim();
      if (!IMAGE_DATA_URL_PATTERN.test(dataUrl)) {
        throw new DirectorPlanInputError(`${fName}.dataUrl 必须是 jpeg/png/webp/gif 的 base64 data URL`);
      }
      if (dataUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoFrameDataUrlChars) {
        throw new DirectorPlanInputError(`${label} 的第 ${fIndex + 1} 帧体积过大`);
      }
      totalChars += dataUrl.length;
      return { timestamp: Number(ts.toFixed(2)), dataUrl };
    });

    const { thumbnailDataUrl = "" } = item;
    if (thumbnailDataUrl !== "") {
      if (typeof thumbnailDataUrl !== "string" || thumbnailDataUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoThumbnailDataUrlChars
          || !IMAGE_DATA_URL_PATTERN.test(thumbnailDataUrl)) {
        throw new DirectorPlanInputError(`${label}.thumbnailDataUrl 须为 jpeg/png/webp/gif 的 base64 图片，最多 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoThumbnailDataUrlChars} 字符`);
      }
      totalChars += thumbnailDataUrl.length;
    }

    let videoDataUrl = "";
    if (item.videoDataUrl !== undefined && item.videoDataUrl !== null && item.videoDataUrl !== "") {
      videoDataUrl = String(item.videoDataUrl).trim();
      if (!VIDEO_DATA_URL_PATTERN.test(videoDataUrl)) {
        throw new DirectorPlanInputError(`${label}.videoDataUrl 必须是 video/* 的 base64 data URL`);
      }
      if (videoDataUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoInlineDataUrlChars) {
        throw new DirectorPlanInputError(`${label} 原视频内联体积过大`);
      }
      totalChars += videoDataUrl.length;
    }

    return {
      id,
      kind: "video",
      label,
      name: boundedText(item.name, `${name}.name`, DIRECTOR_PLAN_MEDIA_LIMITS.maxNameChars),
      ...(durationSeconds !== null ? { durationSeconds } : {}),
      frames,
      ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
      ...(originalVideo ? { originalVideo } : {}),
      ...(videoDataUrl ? { videoDataUrl } : {})
    };
  });

  if (totalChars > DIRECTOR_PLAN_MEDIA_LIMITS.maxTotalPayloadChars) {
    throw new DirectorPlanInputError("上传的参考素材总体积过大，请减少数量或改用更小的文件");
  }
  return normalized;
}

function normalizeUserInput(value, media) {
  const fields = ["freeText", "answers", "attachmentIds"];
  exactKeys(value, "userInput", fields, { optional: fields });
  const ids = value.attachmentIds ?? [];
  if (!Array.isArray(ids) || ids.length > media.length || new Set(ids).size !== ids.length || ids.some(id => !media.some(item => item.id === id))) {
    throw new DirectorPlanInputError("本条消息的附件编号必须对应已提供的参考素材");
  }
  const freeText = boundedText(value.freeText, "userInput.freeText", DIRECTOR_PLAN_LIMITS.freeTextChars);
  const rawAnswers = value.answers === undefined || value.answers === null ? [] : value.answers;
  if (!Array.isArray(rawAnswers)) throw new DirectorPlanInputError("userInput.answers 必须是数组");
  if (rawAnswers.length > DIRECTOR_PLAN_LIMITS.questionsMax) {
    throw new DirectorPlanInputError(`userInput.answers 最多 ${DIRECTOR_PLAN_LIMITS.questionsMax} 条`);
  }
  const answers = rawAnswers.map((entry, index) => {
    const name = `userInput.answers[${index}]`;
    exactKeys(entry, name, QUESTION_ANSWER_KEYS, { optional: ["selectedOptionId", "selectedLabel", "text"] });
    const choiceType = String(entry.choiceType || "").trim();
    if (!DIRECTOR_PLAN_CHOICE_TYPES.includes(choiceType)) {
      throw new DirectorPlanInputError(`${name}.choiceType 只能是 ${DIRECTOR_PLAN_CHOICE_TYPES.join(" / ")}`);
    }
    const normalized = {
      questionId: boundedText(entry.questionId, `${name}.questionId`, 40, { required: true }),
      header: boundedText(entry.header, `${name}.header`, DIRECTOR_PLAN_LIMITS.headerChars, { required: true }),
      question: boundedText(entry.question, `${name}.question`, DIRECTOR_PLAN_LIMITS.questionChars, { required: true }),
      choiceType,
      selectedOptionId: boundedText(entry.selectedOptionId, `${name}.selectedOptionId`, 40),
      selectedLabel: boundedText(entry.selectedLabel, `${name}.selectedLabel`, DIRECTOR_PLAN_LIMITS.optionLabelChars),
      text: boundedText(entry.text, `${name}.text`, DIRECTOR_PLAN_LIMITS.statementChars)
    };
    if (choiceType === "option" && !normalized.selectedLabel) {
      throw new DirectorPlanInputError(`${name}.selectedLabel 不能为空`);
    }
    if (choiceType === "custom" && !normalized.text) {
      throw new DirectorPlanInputError(`${name}.text 不能为空`);
    }
    return normalized;
  });
  if (!freeText && !answers.length && !media.length) {
    throw new DirectorPlanInputError("请填写你的想法、上传参考素材，或至少提交一项询问卡选择");
  }
  return { freeText, answers, ...(ids.length ? {attachmentIds: ids} : {}) };
}

function normalizeExistingDraft(value) {
  if (value === undefined || value === null) return null;
  exactKeys(value, "existingDraft", ["title", "storyText"], { optional: ["title"] });
  const storyText = normalizeStoryText(value.storyText);
  if (!storyText) throw new DirectorPlanInputError("existingDraft.storyText 不能为空");
  if (storyTextLength(storyText) > STORY_SOURCE_TEXT_MAX_CHARS) {
    throw new DirectorPlanInputError(`existingDraft.storyText 不能超过 ${STORY_SOURCE_TEXT_MAX_CHARS} 字`);
  }
  return {
    title: boundedText(value.title, "existingDraft.title", DIRECTOR_PLAN_LIMITS.titleChars),
    storyText
  };
}

function normalizeItemArray(value, name, max, mapItem) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new DirectorPlanInputError(`${name} 必须是数组`);
  if (value.length > max) throw new DirectorPlanInputError(`${name} 不能超过 ${max} 项`);
  return value.map((item, index) => mapItem(item, `${name}[${index}]`));
}

function normalizeStringList(value, name, maxItems, maxChars) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new DirectorPlanInputError(`${name} 必须是数组`);
  if (value.length > maxItems) throw new DirectorPlanInputError(`${name} 不能超过 ${maxItems} 项`);
  return value.map((item, index) => boundedText(item, `${name}[${index}]`, maxChars, { required: true }));
}

function assertUniqueIds(items, name) {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) throw new DirectorPlanInputError(`${name} 存在重复编号：${item.id}`);
    seen.add(item.id);
  }
}

function nextNumericId(items, prefix) {
  let max = 0;
  const pattern = new RegExp(`^${prefix}(\\d+)$`, "u");
  for (const item of items) {
    const match = pattern.exec(String(item?.id || ""));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

function cleanStringArray(items, maxItems, maxChars) {
  const seen = new Set();
  const result = [];
  for (const raw of items) {
    const text = truncateText(String(raw || "").trim(), maxChars);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= maxItems) break;
  }
  return result;
}

function truncateText(text, max) {
  return text.length > max ? text.slice(0, max) : text;
}

function boundedText(value, name, max, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new DirectorPlanInputError(`${name} 不能为空`);
    return "";
  }
  if (typeof value !== "string") throw new DirectorPlanInputError(`${name} 必须是字符串`);
  const text = value.trim();
  if (required && !text) throw new DirectorPlanInputError(`${name} 不能为空`);
  if (text.length > max) throw new DirectorPlanInputError(`${name} 不能超过 ${max} 字`);
  return text;
}

function exactKeys(value, name, keys, { optional = [] } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DirectorPlanInputError(`${name} 必须是对象`);
  }
  const unknown = Object.keys(value).filter((key) => !keys.includes(key));
  if (unknown.length) {
    throw new DirectorPlanInputError(`${name} 有未定义的字段：${unknown.join("、")}`);
  }
  const missing = keys.filter((key) => !optional.includes(key) && !Object.hasOwn(value, key));
  if (missing.length) {
    throw new DirectorPlanInputError(`${name} 缺少字段：${missing.join("、")}`);
  }
}
