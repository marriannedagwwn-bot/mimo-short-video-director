import fs from "node:fs/promises";
import path from "node:path";
import { replaceFile } from "./atomic-file.js";

export const MODEL_STAGE_DEFAULTS_FILE = "model-stage-defaults.json";
export const MODEL_STAGE_DEFAULTS_SCHEMA_VERSION = "model_stage_defaults/1.0";

function normalizeStageEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const provider = String(entry.provider || "").trim();
  const model = String(entry.model || "").trim();
  if (!provider || !model) return null;
  const thinkingLevel = provider === "Gemini" ? String(entry.thinkingLevel || "").trim().toLowerCase() : "";
  return {
    provider,
    model,
    ...(thinkingLevel ? { thinkingLevel } : {})
  };
}

/** 读取已持久化的自定义默认模型；不存在或内容无效时返回空表。 */
export async function readSavedModelStageDefaults(directory) {
  if (!directory) return { stages: {}, updatedAt: null };
  const target = path.join(directory, MODEL_STAGE_DEFAULTS_FILE);
  try {
    const raw = JSON.parse(await fs.readFile(target, "utf8"));
    const stages = {};
    for (const [stage, entry] of Object.entries(raw?.stages || {})) {
      const normalized = normalizeStageEntry(entry);
      if (normalized) stages[stage] = normalized;
    }
    return {
      stages,
      updatedAt: typeof raw?.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : null
    };
  } catch (error) {
    if (error?.code === "ENOENT") return { stages: {}, updatedAt: null };
    return { stages: {}, updatedAt: null };
  }
}

/** 原子写入自定义默认模型；若全部与 .env 一致则直接清理文件。 */
export async function writeSavedModelStageDefaults(directory, stages = {}) {
  const clean = {};
  for (const [stage, entry] of Object.entries(stages || {})) {
    const normalized = normalizeStageEntry(entry);
    if (normalized) clean[stage] = normalized;
  }
  if (!Object.keys(clean).length) {
    await clearSavedModelStageDefaults(directory);
    return { stages: {}, updatedAt: null };
  }
  await fs.mkdir(directory, { recursive: true });
  const updatedAt = new Date().toISOString();
  const target = path.join(directory, MODEL_STAGE_DEFAULTS_FILE);
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify({
    schemaVersion: MODEL_STAGE_DEFAULTS_SCHEMA_VERSION,
    updatedAt,
    stages: clean
  }, null, 2) + "\n", "utf8");
  await replaceFile(temporary, target);
  return { stages: clean, updatedAt };
}

/** 删除自定义默认模型文件，回到 .env 默认配置。 */
export async function clearSavedModelStageDefaults(directory) {
  if (!directory) return;
  const target = path.join(directory, MODEL_STAGE_DEFAULTS_FILE);
  await fs.unlink(target).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
  });
}

/** 把已保存的自定义默认模型叠到 .env 基线之上，保留各供应商 token 上限表。 */
export function mergeCustomStageDefaults(baseStageDefaults = {}, customStages = {}, {
  isProviderAvailable = () => true,
  isStageAllowed = () => true
} = {}) {
  const merged = {};
  for (const [stage, base] of Object.entries(baseStageDefaults || {})) {
    merged[stage] = { ...base };
  }
  for (const [stage, raw] of Object.entries(customStages || {})) {
    if (!Object.hasOwn(merged, stage)) continue;
    const entry = normalizeStageEntry(raw);
    if (!entry) continue;
    if (!isProviderAvailable(entry.provider) || !isStageAllowed(stage, entry)) continue;
    const base = merged[stage];
    const capByProvider = base.maxCompletionTokensByProvider || {};
    const maxCompletionTokens = capByProvider[entry.provider] ?? base.maxCompletionTokens;
    const next = {
      ...base,
      provider: entry.provider,
      model: entry.model,
      maxCompletionTokens
    };
    if (entry.provider === "Claude" && base.effort) next.effort = base.effort;
    else delete next.effort;
    if (entry.provider === "Gemini" && entry.thinkingLevel) next.thinkingLevel = entry.thinkingLevel;
    else delete next.thinkingLevel;
    merged[stage] = next;
  }
  return merged;
}

/** 仅保留与 .env 基线不同的阶段，保持磁盘文件极简。 */
export function diffStageDefaults(baseStageDefaults = {}, nextStages = {}) {
  const diff = {};
  for (const [stage, raw] of Object.entries(nextStages || {})) {
    if (!Object.hasOwn(baseStageDefaults, stage)) continue;
    const entry = normalizeStageEntry(raw);
    if (!entry) continue;
    const base = baseStageDefaults[stage] || {};
    const baseThinking = base.provider === "Gemini" ? String(base.thinkingLevel || "").trim().toLowerCase() : "";
    if (
      entry.provider !== base.provider
      || entry.model !== base.model
      || (entry.thinkingLevel || "") !== baseThinking
    ) {
      diff[stage] = entry;
    }
  }
  return diff;
}
