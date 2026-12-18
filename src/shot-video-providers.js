import { directResolution } from "./dreamina-direct-models.js";
import { existsSync } from "node:fs";
import { META_VIDEO_ENDPOINT, META_VIDEO_KEY_FILE } from "./meta-video-client.js";
import { META_VIDEO_MODEL } from "../public/meta-video.js";
import {
  GEMINI_OMNI_INTERACTIONS_ENDPOINT,
  GEMINI_OMNI_MAX_DURATION_SECONDS,
  GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES,
  GEMINI_OMNI_MIN_DURATION_SECONDS,
  GEMINI_OMNI_REFERENCE_UNSUPPORTED_CODE,
  GEMINI_OMNI_VIDEO_MODELS
} from "../public/gemini-omni-video.js";
import {
  VEO_ALLOWED_DURATIONS,
  VEO_DEFAULT_LOCATION,
  VEO_DEFAULT_MODEL,
  VEO_MAX_IMAGE_TOTAL_BYTES,
  VEO_REFERENCE_UNSUPPORTED_CODE,
  VEO_VIDEO_MODELS
} from "../public/veo-video.js";
import {
  canonicalShotVideoResolution,
  isShotVideoResolutionOption,
  shotVideoCodeDefaultResolution,
  shotVideoResolutionOptions
} from "../public/shot-video-resolutions.js";
import { LOCAL_H3_MODEL_PRESETS, LOCAL_H3_VIDEO_MODELS, localH3ModelPreset } from "../public/local-h3-models.js";

export {
  GEMINI_OMNI_INTERACTIONS_ENDPOINT,
  GEMINI_OMNI_MAX_DURATION_SECONDS,
  GEMINI_OMNI_MIN_DURATION_SECONDS,
  GEMINI_OMNI_REFERENCE_UNSUPPORTED_CODE,
  GEMINI_OMNI_VIDEO_MODELS,
  VEO_ALLOWED_DURATIONS,
  VEO_DEFAULT_LOCATION,
  VEO_DEFAULT_MODEL,
  VEO_MAX_IMAGE_TOTAL_BYTES,
  VEO_REFERENCE_UNSUPPORTED_CODE,
  VEO_VIDEO_MODELS
};

export const SEEDANCE_VIDEO_MODELS = Object.freeze([
  "doubao-seedance-2-0-260128",
  "doubao-seedance-2-0-fast-260128",
  "doubao-seedance-2-0-mini-260615"
]);

export const MINIMAX_VIDEO_MODELS = Object.freeze([
  "MiniMax-H3"
]);

// 本地 H3（2026-10-25）：型号 ID 与出片档位（主模型文件、加速 LoRA、步数）的对应只有一份，
// 在 public/local-h3-models.js，页面、服务端、worker 共用。
export { LOCAL_H3_MODEL_PRESETS, LOCAL_H3_VIDEO_MODELS, localH3ModelPreset };

// 只是 MINIMAX_VIDEO_ENDPOINT 缺省时的默认值，取国内区域。MiniMax 的国内
// （api.minimaxi.com）与国际（api.minimax.io）两个区域路径与请求体完全一致，
// 但 API Key 各自只在本区域有效——用哪个区域由用户配置显式决定，不做推断。
export const MINIMAX_H3_ENDPOINT = "https://api.minimaxi.com/v2/video_generation";

// 镜头视频供应商包括云端 API、本地 ComfyUI 和用户选定的 Meta AI 标签页。
// 2026-10-11 删除的可灵与自定义 VideoHTTP 不在其中；本地 H3 不读自由格式的请求体模板，不是 VideoHTTP 的翻版。
export const SHOT_VIDEO_PROVIDERS = Object.freeze(["Seedance", "MiniMax", "LocalH3", "MetaAI", "GeminiOmni", "Veo", "LibTV", "Lovart", "Dreamina"]);
export const SHOT_VIDEO_PROVIDER_NAMES_TEXT = "Seedance、MiniMax、LocalH3（本地 H3）、Meta AI、Gemini Omni、Veo、LibTV、Lovart 或 Dreamina";
export const DREAMINA_VIDEO_MODEL_IDS = Object.freeze([
  "seedance2.0",
  "seedance2.0fast",
  "seedance2.0mini",
  "seedance2.5",
  "seedance2.0_vip",
  "seedance2.0fast_vip"
]);

// 本地 H3 出片前先调 MiniMax 托管的 Context-IR 改写提示词（与云端 H3 同一个预处理），
// 默认等它 10 分钟；ComfyUI 出片默认等 30 分钟（A100 40G 上 20 步实测 5 秒约 7 分钟、9 秒约 20 分钟，
// 每步耗时随时长近似平方增长，更长的镜头可能等不完，需要时用 LOCAL_H3_POLL_TIMEOUT_MS 调大）。
// Context-IR 这一步出错时，worker 的报错以它开头；生成器据此把错误记到 MiniMax 名下，
// 才能查 MiniMax 官方错误码表。ComfyUI 那一步的错误没有码表，原文照显示。
export const LOCAL_H3_CONTEXT_IR_ERROR_PREFIX = "Context-IR（MiniMax）";
// 本地 H3 第一版不接参考视频（ComfyUI 那边要多接视频加载与拆轨两个节点，还没在本地显卡上验证过）。
// 服务端建任务前、生成器、worker 各拦一次，报同一句话。
export const LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_CODE = "SHOT_VIDEO_LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED";
export const LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_MESSAGE = "本地 H3 第一版不支持参考视频，请去掉参考视频，或改用云端 Seedance / MiniMax 生成这一镜。";
const LOCAL_H3_CONTEXT_IR_TIMEOUT_MS = 10 * 60 * 1000;
const LOCAL_H3_POLL_TIMEOUT_MS = 30 * 60 * 1000;
const LOCAL_H3_POLL_INTERVAL_MS = 5000;

// 只剩全能参考一种模式；首尾帧（first_last_frame）随旧 2.0 分镜删除。
export const SHOT_VIDEO_GENERATION_MODES = Object.freeze([
  "all_reference"
]);

// 只认全能参考（含它原有的几种写法）；其他值（包括已删除的 first_last_frame 与空值）返回 null，
// 由调用方明确报错，不回落成任何默认模式。
export function normalizeShotVideoGenerationMode(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  if (["all_reference", "all-reference", "reference", "r2v"].includes(normalized)) return "all_reference";
  return null;
}

export function isShotVideoGenerationModeSupported(provider, mode) {
  return normalizeShotVideoGenerationMode(mode) === "all_reference"
    && SHOT_VIDEO_PROVIDERS.includes(normalizeShotVideoProvider(provider));
}

export function normalizeShotVideoProvider(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "lovart") return "Lovart";
  if (normalized === "libtv") return "LibTV";
  if (["dreamina", "jimengweb", "jimeng-web", "jimeng_web", "即梦官网"].includes(normalized)) return "Dreamina";
  if (["metaai", "meta ai"].includes(normalized)) return "MetaAI";
  if (["veo", "veo3", "veo-3", "veo-3.1", "veo3.1", "vertex-veo", "vertex_veo", "vertexveo"].includes(normalized)) return "Veo";
  if (["geminiomni", "gemini-omni", "gemini_omni", "gemini-video", "geminivideo", "google", "googlevideo", "google-video"].includes(normalized)) return "GeminiOmni";
  if (["seedance", "volcengine", "ark", "modelark"].includes(normalized)) return "Seedance";
  // 「h3」仍指云端 MiniMax H3；本地 H3 只认带 local 的写法，免得两者混成一家。
  if (["minmax", "minimax", "minimaxi", "hailuo", "hailuoai", "h3"].includes(normalized)) return "MiniMax";
  if (["localh3", "local-h3", "local_h3"].includes(normalized)) return "LocalH3";
  return "";
}

export function inferShotVideoProvider({ model = "", preset = "" } = {}) {
  const modelName = String(model || "").trim();
  const presetName = String(preset || "").trim().toLowerCase();
  if (modelName === META_VIDEO_MODEL) return "MetaAI";
  if (VEO_VIDEO_MODELS.includes(modelName) || /^veo-/iu.test(modelName) || presetName === "vertex_veo_predict") return "Veo";
  if (GEMINI_OMNI_VIDEO_MODELS.includes(modelName) || /^gemini-omni-/iu.test(modelName) || presetName === "gemini_omni_interactions") return "GeminiOmni";
  if (DREAMINA_VIDEO_MODEL_IDS.includes(modelName)) return "Dreamina";
  if (/^(?:doubao|dreamina)-seedance-/iu.test(modelName) || /(?:seedance|modelark|dreamina)/u.test(presetName)) return "Seedance";
  if (LOCAL_H3_VIDEO_MODELS.includes(modelName) || ["local_h3_comfyui", "local_h3_lightx2v"].includes(presetName)) return "LocalH3";
  if (/^minimax-h3$/iu.test(modelName) || /(?:minimax|hailuo|h3_video)/u.test(presetName)) return "MiniMax";
  return "";
}

// 自定义 VideoHTTP 的配置文件（2026-10-11 随 VideoHTTP 删除）。原来没给 Seedance / MiniMax 单独配置文件时，
// worker 会把它合并进这两家的请求（watermark、generateAudio 等），没写 SHOT_VIDEO_PROVIDER 时默认供应商
// 也会因它变成 VideoHTTP。现在不再读取；还配着就明确失败——悄悄忽略会让请求体与配置不符。
// 启动时（shotVideoDefaultSetting）与 worker 各查一次。不在消息里带路径：worker 的报错会回到页面。
export function assertNoRemovedVideoHttpConfig(env = process.env) {
  if (!clean(env.VIDEO_HTTP_CONFIG)) return;
  throw new Error("VIDEO_HTTP_CONFIG 只用于已删除的自定义 VideoHTTP 供应商，已不再读取：可灵（Kling）与自定义 VideoHTTP 已于 2026-10-11 删除。请从 .env 删掉 VIDEO_HTTP_CONFIG；Seedance / MiniMax 的配置文件请写在 SEEDANCE_VIDEO_CONFIG / MINIMAX_VIDEO_CONFIG。");
}

// 没有显式指定时：配了 Seedance 专属项就用 Seedance，否则配了 MiniMax 专属项就用 MiniMax，
// 都没配时兜底 Seedance（原来兜底可灵）。本地 H3 只在显式写了 SHOT_VIDEO_PROVIDER=LocalH3 时
// 才是默认值——它要靠 SSH 隧道，隧道不在时不该悄悄成为默认供应商。
// 显式写了 SHOT_VIDEO_PROVIDER 却不在清单里时明确失败——
// 那多半是 .env 里还留着已删除的 Kling / VideoHTTP，悄悄改用 Seedance 会让计费与产出都和配置不符。
// 服务启动时就会调到这里（server.js 的 buildModelStages），所以这两种旧配置都让启动失败，
// 与 DEFAULT_LLM_PROVIDER 指定的那家没配置时同规格。
export function shotVideoDefaultSetting(env = process.env) {
  assertNoRemovedVideoHttpConfig(env);
  const configuredProvider = clean(env.SHOT_VIDEO_PROVIDER);
  const explicitProvider = normalizeShotVideoProvider(configuredProvider);
  if (configuredProvider && !explicitProvider) {
    throw new Error(`SHOT_VIDEO_PROVIDER=${configuredProvider} 不受支持：可灵（Kling）与自定义 VideoHTTP 已于 2026-10-11 删除，请把 .env 里的 SHOT_VIDEO_PROVIDER 改成 ${SHOT_VIDEO_PROVIDER_NAMES_TEXT}。`);
  }
  const provider = explicitProvider || (hasSeedanceSpecificConfig(env)
    ? "Seedance"
    : hasMiniMaxSpecificConfig(env) ? "MiniMax" : "Seedance");
  const runtime = shotVideoRuntimeConfig(provider, env);
  return {
    provider,
    model: runtime.model
  };
}

export function resolveShotVideoSetting(input = {}, env = process.env) {
  const defaults = shotVideoDefaultSetting(env);
  const model = clean(input.model);
  const requestedProvider = normalizeShotVideoProvider(input.provider);
  const inferredProvider = inferShotVideoProvider({
    model,
    preset: input.preset
  });
  const provider = requestedProvider || inferredProvider || defaults.provider;
  const runtime = shotVideoRuntimeConfig(provider, env, model);
  return {
    provider,
    model: model || runtime.model || defaults.model
  };
}

export function shotVideoRuntimeConfig(provider, env = process.env, requestedModel = "") {
  const normalized = normalizeShotVideoProvider(provider);
  if (normalized === "Dreamina") return { provider: normalized, model: clean(requestedModel) || "seedance2.0", endpoint: "https://jimeng.jianying.com", pollTimeoutMs: 30 * 60_000 };
  if (normalized === "Lovart") return {provider:normalized, model:clean(requestedModel), endpoint:"https://lgw.lovart.ai/v1/openapi", pollTimeoutMs:1200000};
  if (normalized === "LibTV") return { provider: normalized, model: clean(requestedModel) || "star-video2-mini", endpoint: "https://api.liblib.tv/api/task/generation/create", pollTimeoutMs: 20 * 60000 };
  if (normalized === "MetaAI") {
    return { provider: normalized, model: clean(requestedModel) || META_VIDEO_MODEL, endpoint: META_VIDEO_ENDPOINT, localKeyConfigured: existsSync(META_VIDEO_KEY_FILE), pollTimeoutMs: 17 * 60000 };
  }
  if (normalized === "GeminiOmni") {
    const model = clean(requestedModel || env.GEMINI_OMNI_VIDEO_MODEL) || GEMINI_OMNI_VIDEO_MODELS[0];
    return {
      provider: "GeminiOmni",
      configPath: "",
      endpoint: clean(env.GEMINI_OMNI_VIDEO_ENDPOINT) || GEMINI_OMNI_INTERACTIONS_ENDPOINT,
      model,
      apiKey: clean(env.GEMINI_API_KEY),
      providerPreset: "gemini_omni_interactions",
      timeoutMs: String(positiveIntegerEnv(env.GEMINI_OMNI_VIDEO_TIMEOUT_MS, 120_000)),
      pollIntervalMs: String(positiveIntegerEnv(env.GEMINI_OMNI_VIDEO_POLL_INTERVAL_MS, 5000)),
      pollTimeoutMs: String(positiveIntegerEnv(env.GEMINI_OMNI_VIDEO_POLL_TIMEOUT_MS, 15 * 60 * 1000)),
      resolution: clean(env.GEMINI_OMNI_VIDEO_RESOLUTION) || shotVideoCodeDefaultResolution("GeminiOmni", model),
      maxInputDataUrlBytes: String(GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES)
    };
  }
  if (normalized === "Veo") {
    const model = clean(requestedModel || env.VEO_VIDEO_MODEL) || VEO_DEFAULT_MODEL;
    const projectId = clean(env.VERTEX_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || env.GCLOUD_PROJECT);
    const location = clean(env.VERTEX_LOCATION || env.GOOGLE_CLOUD_LOCATION) || VEO_DEFAULT_LOCATION;
    const accessToken = clean(env.VERTEX_ACCESS_TOKEN);
    const serviceAccountKeyFile = clean(env.VERTEX_SERVICE_ACCOUNT_KEY_FILE || env.GOOGLE_APPLICATION_CREDENTIALS);
    const useGcloudAuth = booleanEnv(env.VERTEX_USE_GCLOUD_AUTH, false);
    const customEndpoint = clean(env.VEO_VIDEO_ENDPOINT);
    const endpoint = customEndpoint || (projectId
      ? `https://${location}-aiplatform.googleapis.com/v1/projects/${projectId}/locations/${location}/publishers/google/models/${model}:predictLongRunning`
      : "");
    const oauthTokenUrl = clean(env.VERTEX_OAUTH_TOKEN_URL) || "https://oauth2.googleapis.com/token";
    const authConfigured = Boolean(accessToken || (serviceAccountKeyFile && existsSync(serviceAccountKeyFile)) || useGcloudAuth);
    return {
      provider: "Veo",
      configPath: "",
      endpoint,
      model,
      projectId,
      location,
      accessToken,
      serviceAccountKeyFile,
      useGcloudAuth,
      oauthTokenUrl,
      authConfigured,
      providerPreset: "vertex_veo_predict",
      generateAudio: booleanEnv(env.VEO_GENERATE_AUDIO, true),
      timeoutMs: String(positiveIntegerEnv(env.VEO_VIDEO_TIMEOUT_MS, 120_000)),
      pollIntervalMs: String(positiveIntegerEnv(env.VEO_VIDEO_POLL_INTERVAL_MS, 10_000)),
      pollTimeoutMs: String(positiveIntegerEnv(env.VEO_VIDEO_POLL_TIMEOUT_MS, 15 * 60 * 1000)),
      resolution: clean(env.VEO_VIDEO_RESOLUTION) || shotVideoCodeDefaultResolution("Veo", model),
      maxInputDataUrlBytes: String(VEO_MAX_IMAGE_TOTAL_BYTES)
    };
  }
  if (normalized === "MiniMax") {
    const model = clean(requestedModel || env.MINIMAX_VIDEO_MODEL) || MINIMAX_VIDEO_MODELS[0];
    return {
      provider: "MiniMax",
      configPath: clean(env.MINIMAX_VIDEO_CONFIG),
      endpoint: clean(env.MINIMAX_VIDEO_ENDPOINT || env.MINIMAX_BASE_URL) || MINIMAX_H3_ENDPOINT,
      model,
      apiKey: clean(env.MINIMAX_API_KEY),
      providerPreset: clean(env.MINIMAX_VIDEO_PRESET) || "minimax_h3_video_generation",
      timeoutMs: clean(env.MINIMAX_VIDEO_TIMEOUT_MS),
      pollIntervalMs: clean(env.MINIMAX_VIDEO_POLL_INTERVAL_MS),
      pollTimeoutMs: clean(env.MINIMAX_VIDEO_POLL_TIMEOUT_MS),
      pollEndpointTemplate: clean(env.MINIMAX_VIDEO_POLL_ENDPOINT_TEMPLATE),
      resolution: clean(env.MINIMAX_VIDEO_RESOLUTION) || shotVideoCodeDefaultResolution("MiniMax", model),
      duration: clean(env.MINIMAX_VIDEO_DURATION),
      ratio: clean(env.MINIMAX_VIDEO_ASPECT_RATIO),
      watermark: booleanEnv(env.MINIMAX_WATERMARK, false),
      promptMaxChars: clean(env.MINIMAX_PROMPT_MAX_CHARS) || "7000",
      maxRequestBodyBytes: clean(env.MINIMAX_MAX_REQUEST_BODY_BYTES) || String(64 * 1024 * 1024),
      maxInputDataUrlBytes: clean(env.MINIMAX_MAX_REFERENCE_BYTES) || String(50 * 1024 * 1024)
    };
  }
  if (normalized === "LocalH3") {
    const model = clean(requestedModel || env.LOCAL_H3_VIDEO_MODEL) || LOCAL_H3_VIDEO_MODELS[0];
    const contextIrTimeoutMs = positiveIntegerEnv(env.LOCAL_H3_CONTEXT_IR_TIMEOUT_MS, LOCAL_H3_CONTEXT_IR_TIMEOUT_MS);
    const comfyPollTimeoutMs = positiveIntegerEnv(env.LOCAL_H3_POLL_TIMEOUT_MS, LOCAL_H3_POLL_TIMEOUT_MS);
    return {
      provider: "LocalH3",
      // 本地 H3 没有供应商配置文件：配置只有地址与超时，工作流固定在仓库里（workers/comfyui/）。
      configPath: "",
      // ComfyUI 的地址，经 SSH 隧道通常是 http://127.0.0.1:8188。隧道由用户在项目外维持。
      endpoint: localH3ModelPreset(model)?.backend === "lightx2v"
        ? (clean(env.LOCAL_H3_LIGHTX2V_URL) || "http://127.0.0.1:8189") : clean(env.LOCAL_H3_COMFYUI_URL),
      model,
      // Context-IR 走 MiniMax 开放平台，用的是 MiniMax 的 Key 与区域地址（与云端 H3 同一个账户）。
      apiKey: clean(env.MINIMAX_API_KEY),
      contextIrEndpoint: minimaxApiOrigin(env) ? `${minimaxApiOrigin(env)}/v2/h3_context_ir` : "",
      contextIrPollTemplate: minimaxApiOrigin(env) ? `${minimaxApiOrigin(env)}/v2/query/video_generation/{taskId}` : "",
      contextIrTimeoutMs: String(contextIrTimeoutMs),
      providerPreset: localH3ModelPreset(model)?.backend === "lightx2v" ? "local_h3_lightx2v" : "local_h3_comfyui",
      pollIntervalMs: String(positiveIntegerEnv(env.LOCAL_H3_POLL_INTERVAL_MS, LOCAL_H3_POLL_INTERVAL_MS)),
      comfyPollTimeoutMs: String(comfyPollTimeoutMs),
      // 生成器按它给 Durable 看门狗排期，所以是两步之和：Context-IR + ComfyUI 出片。
      pollTimeoutMs: String(contextIrTimeoutMs + comfyPollTimeoutMs),
      resolution: shotVideoCodeDefaultResolution("LocalH3", model),
      maxInputDataUrlBytes: clean(env.MINIMAX_MAX_REFERENCE_BYTES) || String(50 * 1024 * 1024),
      maxRequestBodyBytes: clean(env.MINIMAX_MAX_REQUEST_BODY_BYTES) || String(64 * 1024 * 1024),
      promptMaxChars: clean(env.MINIMAX_PROMPT_MAX_CHARS) || "7000"
    };
  }
  if (normalized === "Seedance") {
    const model = clean(requestedModel || env.SEEDANCE_VIDEO_MODEL) || SEEDANCE_VIDEO_MODELS[0];
    return {
      provider: "Seedance",
      configPath: clean(env.SEEDANCE_VIDEO_CONFIG),
      endpoint: clean(env.SEEDANCE_VIDEO_ENDPOINT || env.SEEDANCE_BASE_URL || env.JIMENG_BASE_URL),
      model,
      apiKey: clean(env.SEEDANCE_API_KEY || env.JIMENG_API_KEY),
      providerPreset: clean(env.SEEDANCE_VIDEO_PRESET) || "modelark_content_generation",
      timeoutMs: clean(env.SEEDANCE_VIDEO_TIMEOUT_MS),
      pollIntervalMs: clean(env.SEEDANCE_VIDEO_POLL_INTERVAL_MS),
      pollTimeoutMs: clean(env.SEEDANCE_VIDEO_POLL_TIMEOUT_MS),
      resolution: clean(env.SEEDANCE_VIDEO_RESOLUTION) || shotVideoCodeDefaultResolution("Seedance", model),
      duration: clean(env.SEEDANCE_VIDEO_DURATION),
      ratio: clean(env.SEEDANCE_VIDEO_ASPECT_RATIO),
      generateAudio: booleanEnv(env.SEEDANCE_GENERATE_AUDIO, true),
      watermark: booleanEnv(env.SEEDANCE_WATERMARK, false),
      returnLastFrame: booleanEnv(env.SEEDANCE_RETURN_LAST_FRAME, false),
      serviceTier: clean(env.SEEDANCE_SERVICE_TIER),
      executionExpiresAfter: clean(env.SEEDANCE_EXECUTION_EXPIRES_AFTER),
      maxInputDataUrlBytes: clean(env.SEEDANCE_MAX_REFERENCE_BYTES) || String(50 * 1024 * 1024)
    };
  }
  throw new Error(`不支持镜头视频供应商「${clean(provider) || "空"}」：只支持 ${SHOT_VIDEO_PROVIDER_NAMES_TEXT}。`);
}

// MiniMax 开放平台的地址前缀（协议 + 主机），取自 MINIMAX_VIDEO_ENDPOINT / MINIMAX_BASE_URL，缺省国内区域。
// 本地 H3 的 Context-IR 与云端 H3 用同一个区域：Key 只在签发它的区域有效。
// 地址无效时返回空串：启动时不因它失败（云端 MiniMax 的老用户不受影响），本地 H3 生成时由 worker 明确报错。
function minimaxApiOrigin(env = process.env) {
  const configured = clean(env.MINIMAX_VIDEO_ENDPOINT || env.MINIMAX_BASE_URL) || MINIMAX_H3_ENDPOINT;
  try {
    return new URL(configured).origin;
  } catch {
    return "";
  }
}

function positiveIntegerEnv(value, fallback) {
  const text = clean(value);
  if (!text) return fallback;
  const number = Number(text);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`超时配置必须是正整数毫秒，当前为「${text}」。`);
  return number;
}

// 分辨率从哪个环境变量读（2026-10-10）。本地 H3 只有 768P 一档，没有对应的环境变量。
export const SHOT_VIDEO_RESOLUTION_ENV_NAMES = Object.freeze({
  Seedance: "SEEDANCE_VIDEO_RESOLUTION",
  MiniMax: "MINIMAX_VIDEO_RESOLUTION",
  GeminiOmni: "GEMINI_OMNI_VIDEO_RESOLUTION",
  Veo: "VEO_VIDEO_RESOLUTION"
});

// 某个视频模型在「没选分辨率」时会用哪个值、从哪来（2026-10-10）。优先级与 worker 合并配置的顺序一致：
// 供应商配置文件 > 环境变量 > 代码默认值。只知道配置文件路径、还没读到文件时报 config_file 且值留空，
// 要等生成时读到文件才知道。值对不上这个模型的清单时给出 error，不替换成别的值。
export function shotVideoConfiguredResolution(provider, model, { env = process.env, fileConfig = null, configPath = "" } = {}) {
  const normalized = normalizeShotVideoProvider(provider);
  const options = shotVideoResolutionOptions(normalized, model);
  if (!options.length) return { value: "", source: "unsupported", error: "" };
  const envName = SHOT_VIDEO_RESOLUTION_ENV_NAMES[normalized];
  let raw;
  let source;
  let origin;
  if (fileConfig && Object.hasOwn(fileConfig, "resolution")) {
    // 配置文件里写了空值，与 worker 一样按没写处理：用代码默认值。
    if (!clean(fileConfig.resolution)) return { value: shotVideoCodeDefaultResolution(normalized, model), source: "code_default", error: "" };
    raw = fileConfig.resolution;
    source = "config_file";
    origin = "供应商配置文件里的 resolution";
  } else if (!fileConfig && clean(configPath)) {
    return { value: "", source: "config_file", error: "" };
  } else if (clean(env?.[envName])) {
    raw = env[envName];
    source = "env";
    origin = envName;
  } else {
    return { value: shotVideoCodeDefaultResolution(normalized, model), source: "code_default", error: "" };
  }
  const value = canonicalShotVideoResolution(normalized, model, raw);
  if (value) return { value, source, error: "" };
  return { value: "", source, error: `${origin}=${clean(raw)} 不适用于 ${model}（只支持 ${options.join(" / ")}）` };
}

// 校验一次镜头视频请求的分辨率（2026-10-10）。请求带了 resolution 就必须逐字是这个模型清单里的写法；
// 没带就用配置值，配置值对不上这个模型时同样报错，不悄悄换成别的值。错误由调用方给的 createError 构造
// （服务端用 ProductionStateError），带上 code 与 httpStatus 400。
export function resolveShotVideoRequestResolution({
  directSpec,
  provider,
  model,
  input = {},
  env = process.env,
  fileConfig = null,
  configPath = "",
  createError = (message, details) => Object.assign(new Error(message), details)
} = {}) {
  const normalized = normalizeShotVideoProvider(provider) || clean(provider);
  const options = shotVideoResolutionOptions(normalized, model);
  const fail = (message, code) => {
    throw createError(message, { code, httpStatus: 400 });
  };
  if (normalized === "Dreamina" && directSpec) {
    try {
      const value = directResolution(directSpec,input?.resolution);
      return {value,explicit:true,source:input?.resolution === undefined ? "catalog" : "request"};
    } catch (error) { fail(error.message,"SHOT_VIDEO_RESOLUTION_INVALID"); }
  }
  if (input && Object.hasOwn(input, "resolution")) {
    const requested = input.resolution;
    if (normalized === "LibTV") {
      if (typeof requested !== "string" || !/^[0-9a-zA-Z._-]{1,20}$/u.test(requested)) fail("LibTV 分辨率无效。", "SHOT_VIDEO_RESOLUTION_INVALID");
      // 具体模型和参考模式的枚举在提交前用官方 get_model 二次核对。
      return { value: requested, explicit: true, source: "request" };
    }
    if (!options.length) {
      fail(`${clean(model) || normalized || "当前视频模型"} 没有分辨率参数，请求里不能带 resolution（收到「${String(requested)}」）。`, "SHOT_VIDEO_RESOLUTION_UNSUPPORTED");
    }
    if (!isShotVideoResolutionOption(normalized, model, requested)) {
      fail(`${clean(model) || normalized} 的分辨率只支持 ${options.join(" / ")}，本次请求为「${String(requested)}」；不会改写分辨率。`, "SHOT_VIDEO_RESOLUTION_INVALID");
    }
    return { value: requested, explicit: true, source: "request" };
  }
  const configured = shotVideoConfiguredResolution(normalized, model, { env, fileConfig, configPath });
  if (configured.error) {
    fail(`没有选分辨率，而服务端配置的默认值 ${configured.error}；请在弹窗里明确选择分辨率，或修正配置。`, "SHOT_VIDEO_RESOLUTION_DEFAULT_INVALID");
  }
  return { value: configured.value, explicit: false, source: configured.source };
}

const SHOT_VIDEO_MODELS_BY_PROVIDER = Object.freeze({
  LibTV: [],
  Lovart: [],
  Dreamina: [],
  Seedance: SEEDANCE_VIDEO_MODELS,
  MiniMax: MINIMAX_VIDEO_MODELS,
  MetaAI: [META_VIDEO_MODEL],
  LocalH3: LOCAL_H3_VIDEO_MODELS,
  GeminiOmni: GEMINI_OMNI_VIDEO_MODELS,
  Veo: VEO_VIDEO_MODELS
});

export function shotVideoProviderCatalog(env = process.env) {
  return Object.fromEntries(SHOT_VIDEO_PROVIDERS.map((provider) => {
    const runtime = shotVideoRuntimeConfig(provider, env);
    const modelIds = SHOT_VIDEO_MODELS_BY_PROVIDER[provider];
    const directConfigured = Boolean(runtime.endpoint && (runtime.apiKey || runtime.authConfigured) && runtime.model);
    const configured = Boolean(runtime.localKeyConfigured || runtime.configPath || directConfigured);
    return [provider, {
      configured,
      defaultModel: runtime.model,
      modelIds: [...modelIds],
      reachable: directConfigured,
      modelAvailable: modelIds.includes(runtime.model) || isShotVideoModelAllowed(provider, runtime.model),
      status: directConfigured ? 200 : 0,
      // 每个模型没选分辨率时用的值与来源（2026-10-10），页面据此显示默认值；配错时带 error，不替换。
      resolutionDefaults: Object.fromEntries(modelIds.map((modelId) => [modelId, shotVideoConfiguredResolution(provider, modelId, {
        env,
        configPath: shotVideoRuntimeConfig(provider, env, modelId).configPath
      })]))
    }];
  }));
}

// 各供应商实际接受的镜头时长。项目不另设偏好：Plan 的 durationSeconds 是唯一权威，
// 这里只负责回答「这个供应商能不能原样渲染这个时长」，不得钳制、补长或缩短。
// 本地 H3 与云端 H3 是同一个模型，官方开源说明同为 4–15 秒。
const SHOT_VIDEO_DURATION_SUPPORT = Object.freeze({
  MiniMax: Object.freeze({ min: 4, max: 15, integer: true }),
  Seedance: Object.freeze({ min: 4, max: 15, integer: true }),
  LocalH3: Object.freeze({ min: 4, max: 15, integer: true }),
  GeminiOmni: Object.freeze({ min: GEMINI_OMNI_MIN_DURATION_SECONDS, max: GEMINI_OMNI_MAX_DURATION_SECONDS, integer: true }),
  Veo: Object.freeze({ discrete: VEO_ALLOWED_DURATIONS })
});

/** 返回该供应商/模型的时长能力；返回 null 表示项目层面不施加约束。 */
export function shotVideoDurationSupport(provider, model = "", directSpec) {
  const normalized = normalizeShotVideoProvider(provider);
  if (normalized === "Dreamina") {
    if (directSpec) return {discrete:directSpec.allowedDurations};
    return clean(model) === "seedance2.5"
      ? Object.freeze({ min: 4, max: 30, integer: true })
      : Object.freeze({ min: 4, max: 15, integer: true });
  }
  return SHOT_VIDEO_DURATION_SUPPORT[normalized] || null;
}

/**
 * 时长不被供应商支持时明确失败。禁止拆镜、补长、缩短或静默改写——
 * 唯一正确的处理是换一个支持该时长的供应商，或回到 Full Story 改场次时长。
 */
export function assertShotVideoDurationSupported(provider, model, durationSeconds, {
  directSpec,
  path = "shot.durationSeconds",
  ErrorType = Error
} = {}) {
  const support = shotVideoDurationSupport(provider, model, directSpec);
  if (!support) return Number(durationSeconds);
  const duration = Number(durationSeconds);
  const label = `${normalizeShotVideoProvider(provider)}${clean(model) ? ` ${clean(model)}` : ""}`;
  const suffix = "，不得拆镜、补长、缩短或静默改写时长。";
  if (Array.isArray(support.discrete)) {
    if (!support.discrete.includes(duration)) {
      throw new ErrorType(`${path} 使用 ${label} 时只能是 ${support.discrete.join(" 或 ")} 秒${suffix}`);
    }
    return duration;
  }
  if (
    (support.integer && !Number.isInteger(duration))
    || !Number.isFinite(duration)
    || duration < support.min
    || duration > support.max
  ) {
    throw new ErrorType(
      `${path} 使用 ${label} 时必须是 ${support.min}–${support.max} 秒${support.integer ? "整数" : ""}${suffix}`
    );
  }
  return duration;
}

export function isShotVideoModelAllowed(provider, model, directSpec) {
  const normalized = normalizeShotVideoProvider(provider);
  const modelName = clean(model);
  // 实际模型、模式与参数在派发之前由 LibTV 的 get_model 校验。
  if (normalized === "Dreamina") return directSpec
    ? [directSpec.id,directSpec.key,...(directSpec.aliases ?? [])].includes(modelName)
    : DREAMINA_VIDEO_MODEL_IDS.includes(modelName);
  if (normalized === "Lovart") return /^generate_video_[a-z0-9_]{1,120}$/.test(modelName);
  if (normalized === "LibTV") return Boolean(modelName) && modelName.length <= 150;
  if (normalized === "MetaAI") return modelName === META_VIDEO_MODEL;
  if (normalized === "Veo") return VEO_VIDEO_MODELS.includes(modelName);
  if (normalized === "GeminiOmni") return GEMINI_OMNI_VIDEO_MODELS.includes(modelName);
  if (normalized === "Seedance") return /^doubao-seedance-2-0(?:-(?:fast|mini))?-\d{6}$/iu.test(modelName);
  if (normalized === "MiniMax") return modelName === "MiniMax-H3";
  if (normalized === "LocalH3") return LOCAL_H3_VIDEO_MODELS.includes(modelName);
  return false;
}

function hasSeedanceSpecificConfig(env = process.env) {
  return Boolean(env.SEEDANCE_VIDEO_ENDPOINT || env.SEEDANCE_BASE_URL || env.SEEDANCE_VIDEO_CONFIG || env.SEEDANCE_VIDEO_MODEL);
}

function hasMiniMaxSpecificConfig(env = process.env) {
  return Boolean(
    env.MINIMAX_API_KEY
    || env.MINIMAX_VIDEO_ENDPOINT
    || env.MINIMAX_BASE_URL
    || env.MINIMAX_VIDEO_CONFIG
    || env.MINIMAX_VIDEO_MODEL
  );
}

function booleanEnv(value, fallback) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return fallback;
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function clean(value) {
  return String(value || "").trim();
}
