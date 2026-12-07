// Gemini 4 模型清单、思考等级规格与规划默认阶段映射（前后端共用唯一来源）。
// 官方 API 规格（generativelanguage.googleapis.com/v1beta）：
// - 4 个型号：gemini-4-neon / gemini-4-hydrogen / gemini-4-argon / gemini-4-carbon
// - 通过 generationConfig.thinkingConfig.thinkingLevel 控制推理深度（小写字符串），
//   不得同时传旧的 thinkingBudget；Gemini 4 不支持 minimal 或关闭思考。
// - Neon / Hydrogen 支持 low / medium / high / xhigh；Argon / Carbon 支持 low / medium / high。

export const GEMINI_DEFAULT_MODEL = "gemini-4-neon";
export const GEMINI_THINKING_LEVELS = Object.freeze(["low", "medium", "high", "xhigh"]);

export const GEMINI_4_MODEL_SPECS = Object.freeze({
  "gemini-4-neon": Object.freeze({
    label: "Gemini 4 Neon",
    thinkingLevels: Object.freeze(["low", "medium", "high", "xhigh"]),
    defaultThinkingLevel: "high"
  }),
  "gemini-4-hydrogen": Object.freeze({
    label: "Gemini 4 Hydrogen",
    thinkingLevels: Object.freeze(["low", "medium", "high", "xhigh"]),
    defaultThinkingLevel: "high"
  }),
  "gemini-4-argon": Object.freeze({
    label: "Gemini 4 Argon",
    thinkingLevels: Object.freeze(["low", "medium", "high"]),
    defaultThinkingLevel: "medium"
  }),
  "gemini-4-carbon": Object.freeze({
    label: "Gemini 4 Carbon",
    thinkingLevels: Object.freeze(["low", "medium", "high"]),
    defaultThinkingLevel: "medium"
  })
});

export const GEMINI_4_MODELS = Object.freeze(Object.keys(GEMINI_4_MODEL_SPECS));
export const GEMINI_LEGACY_MODELS = Object.freeze(["gemini-3.8-flash"]);
export const GEMINI_MODELS = Object.freeze([...GEMINI_4_MODELS, ...GEMINI_LEGACY_MODELS]);

// 按用户确认的 8 环节规划配置 DEFAULT_LLM_PROVIDER=Gemini 时的各阶段默认模型与推理等级。
// 导演助手（directorAgent）要求强制关闭思考，暂不路由到 Gemini。
export const GEMINI_4_STAGE_DEFAULTS = Object.freeze({
  analysis: Object.freeze({ model: "gemini-4-neon", thinkingLevel: "high" }),
  reconstruction: Object.freeze({ model: "gemini-4-neon", thinkingLevel: "high" }),
  brief: Object.freeze({ model: "gemini-4-neon", thinkingLevel: "high" }),
  visualGuardrails: Object.freeze({ model: "gemini-4-neon", thinkingLevel: "high" }),
  characterReference: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "medium" }),
  variants: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "medium" }),
  storyCandidateReview: Object.freeze({ model: "gemini-4-neon", thinkingLevel: "high" }),
  storyCandidateRevision: Object.freeze({ model: "gemini-4-argon", thinkingLevel: "high" }),
  referenceRewrite: Object.freeze({ model: "gemini-4-argon", thinkingLevel: "high" }),
  fullStory: Object.freeze({ model: "gemini-4-argon", thinkingLevel: "high" }),
  storyQualityReview: Object.freeze({ model: "gemini-4-carbon", thinkingLevel: "high" }),
  storyQualityRepair: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "medium" }),
  oneSentenceEdit: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "low" }),
  storyPlanner: Object.freeze({ model: "gemini-4-argon", thinkingLevel: "medium" }),
  storyPlannerReview: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "medium" }),
  animationPlan: Object.freeze({ model: "gemini-4-neon", thinkingLevel: "high" }),
  storyboardEditorial: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "high" }),
  shotVideoPrompt: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "medium" }),
  shotVideoPromptReview: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "medium" }),
  timelineReview: Object.freeze({ model: "gemini-4-hydrogen", thinkingLevel: "high" })
});

const THINKING_LEVEL_LABELS = Object.freeze({
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh"
});

export function isGemini4Model(model = "") {
  return Object.hasOwn(GEMINI_4_MODEL_SPECS, String(model || "").trim());
}

export function geminiSupportedThinkingLevels(model = "") {
  const key = String(model || "").trim();
  return GEMINI_4_MODEL_SPECS[key]?.thinkingLevels || Object.freeze([]);
}

export function geminiDefaultThinkingLevel(model = "") {
  const key = String(model || "").trim();
  return GEMINI_4_MODEL_SPECS[key]?.defaultThinkingLevel || "";
}

export function geminiThinkingLevelLabel(level = "") {
  const key = String(level || "").trim().toLowerCase();
  return THINKING_LEVEL_LABELS[key] || key;
}

export function normalizeGeminiThinkingLevel(value, { model = "", strict = true } = {}) {
  const level = String(value ?? "").trim().toLowerCase();
  if (!level) return "";
  const reject = (message) => {
    if (strict) throw new Error(message);
    return "";
  };
  if (!GEMINI_THINKING_LEVELS.includes(level)) {
    return reject(`Gemini 推理等级只能是 ${GEMINI_THINKING_LEVELS.join(" / ")}，收到「${value}」。`);
  }
  const targetModel = String(model || "").trim();
  if (!targetModel) return level;
  if (isGemini4Model(targetModel)) {
    const supported = geminiSupportedThinkingLevels(targetModel);
    if (!supported.includes(level)) {
      return reject(`${targetModel} 不支持推理等级 ${level}；可选：${supported.join(" / ")}。`);
    }
    return level;
  }
  if (GEMINI_LEGACY_MODELS.includes(targetModel)) {
    return reject(`${targetModel} 不是 Gemini 4 型号，不支持 thinkingLevel（${level}）。`);
  }
  return level;
}
