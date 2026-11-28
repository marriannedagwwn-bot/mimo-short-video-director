import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  VEO_DEFAULT_MODEL,
  VEO_IMAGE_MIME_TYPES,
  VEO_MAX_IMAGE_TOTAL_BYTES,
  VEO_MAX_REFERENCE_IMAGES,
  VEO_VIDEO_MODELS,
  veoDurationConstraintIssue,
  veoReferenceIssue
} from "../public/veo-video.js";
import {
  canonicalShotVideoResolution,
  isShotVideoResolutionOption,
  shotVideoCodeDefaultResolution,
  shotVideoResolutionOptions
} from "../public/shot-video-resolutions.js";
import { assertWorkspaceMediaLifetime, requireWorkspaceMediaDirectory } from "../src/workspace-media-lifetime.js";
import { resolveVertexAccessToken } from "./vertex-auth.mjs";

const MAX_OUTPUT_VIDEO_BYTES = 256 * 1024 * 1024;

export function resolveVeoEndpoints(endpoint, model = VEO_DEFAULT_MODEL) {
  const raw = String(endpoint || "").trim();
  if (!raw) {
    throw new Error("未配置 VERTEX_PROJECT_ID（或 VEO_VIDEO_ENDPOINT）：请先配置 Google Cloud 项目后再使用 Veo 3.1。");
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Vertex AI Veo endpoint 地址无效：「${raw}」。`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Vertex AI Veo endpoint 协议不支持：「${parsed.protocol}」。`);
  }
  if (/:predictLongRunning$/u.test(parsed.pathname)) {
    const poll = new URL(parsed.href);
    poll.pathname = parsed.pathname.replace(/:predictLongRunning$/u, ":fetchPredictOperation");
    return { submitUrl: parsed.href, pollUrl: poll.href };
  }
  if (/\/predictLongRunning$/u.test(parsed.pathname)) {
    const poll = new URL(parsed.href);
    poll.pathname = parsed.pathname.replace(/\/predictLongRunning$/u, "/fetchPredictOperation");
    return { submitUrl: parsed.href, pollUrl: poll.href };
  }
  if (parsed.pathname.includes(":")) {
    throw new Error(`Vertex AI Veo endpoint 必须以 :predictLongRunning 结尾或指向模型资源路径，收到「${raw}」。`);
  }
  const base = parsed.href.replace(/\/+$/u, "");
  return {
    submitUrl: `${base}:predictLongRunning`,
    pollUrl: `${base}:fetchPredictOperation`
  };
}

export function buildVeoRequestBody({
  prompt,
  aspectRatio,
  durationSeconds,
  resolution,
  generateAudio = true,
  images = []
} = {}) {
  const instance = { prompt };
  if (Array.isArray(images) && images.length) {
    instance.referenceImages = images.map((image) => ({
      referenceType: "asset",
      image: {
        bytesBase64Encoded: image.base64 || image.bytesBase64Encoded,
        mimeType: image.mimeType
      }
    }));
  }
  return {
    instances: [instance],
    parameters: {
      aspectRatio,
      durationSeconds,
      resolution,
      sampleCount: 1,
      generateAudio: generateAudio !== false
    }
  };
}

export function extractVeoVideoOutput(operation = {}) {
  if (operation?.error && typeof operation.error === "object") {
    const message = String(operation.error.message || "").trim();
    const code = String(operation.error.code || operation.error.status || "").trim();
    const detail = [code, message].filter(Boolean).join(" / ");
    throw new Error(`Google Veo 3.1 生成失败${detail ? `（${detail}）` : ""} ${JSON.stringify({ error: operation.error })}`);
  }
  const resp = operation?.response && typeof operation.response === "object" ? operation.response : {};
  const videos = Array.isArray(resp.videos) ? resp.videos : [];
  for (const item of videos) {
    const base64 = typeof item?.bytesBase64Encoded === "string" ? item.bytesBase64Encoded.trim() : "";
    if (base64) {
      return {
        base64,
        mimeType: String(item?.mimeType || "video/mp4").trim()
      };
    }
  }
  if (videos.some((item) => typeof item?.gcsUri === "string" && item.gcsUri.trim())) {
    throw new Error("Google Veo 3.1 返回了 gcsUri 而未返回二进制视频（bytesBase64Encoded）；当前版本仅支持直出二进制响应，请不要配置 storageUri。");
  }
  const filteredCount = Number(resp.raiMediaFilteredCount) || 0;
  if (filteredCount > 0) {
    const reasons = Array.isArray(resp.raiMediaFilteredReasons)
      ? resp.raiMediaFilteredReasons.map((item) => String(item || "").trim()).filter(Boolean).join("；")
      : "";
    throw new Error(
      `Google Veo 3.1 内容安全策略（RAI）拦截了生成结果（raiMediaFilteredCount=${filteredCount}）${reasons ? `：${reasons}` : "。"}`
    );
  }
  throw new Error("Google Veo 3.1 未返回视频数据（response.videos 为空）。");
}

export async function executeVeoVideo(request = {}, options = {}, config = {}) {
  const startedAt = Date.now();
  const model = String(request.model || config.videoModel || config.model || "").trim();
  if (!VEO_VIDEO_MODELS.includes(model)) {
    throw new Error(`Google Veo 不支持视频模型「${model || "空"}」，只支持 ${VEO_VIDEO_MODELS.join(" / ")}。`);
  }

  const { submitUrl, pollUrl } = resolveVeoEndpoints(config.endpoint, model);

  const parameters = request.parameters || {};
  const aspectRatio = String(parameters.aspectRatio || "").trim();
  if (aspectRatio !== "16:9" && aspectRatio !== "9:16") {
    throw new Error(`Google Veo 3.1 画幅只支持 16:9 或 9:16，当前为「${aspectRatio || "空"}」。`);
  }

  const resolution = resolveVeoResolution({ model, parameters, config });
  const prompt = String(request.prompt || "").trim();
  if (!prompt) {
    throw new Error("Google Veo 3.1 视频提示词不能为空。");
  }

  const images = await loadValidatedVeoImages(request.inputArtifacts || [], model);
  const durationSeconds = Number(Object.hasOwn(parameters, "durationSeconds") ? parameters.durationSeconds : config.duration);
  const durationIssue = veoDurationConstraintIssue({
    durationSeconds,
    resolution,
    hasReferenceImages: images.length > 0
  });
  if (durationIssue) throw new Error(durationIssue);

  const { accessToken, authSource } = await resolveVertexAccessToken(config);
  const generateAudio = config.generateAudio !== false;
  const body = buildVeoRequestBody({
    prompt,
    aspectRatio,
    durationSeconds,
    resolution,
    generateAudio,
    images
  });

  const timeoutMs = positiveMs(config.timeoutMs, 120_000);
  const pollIntervalMs = nonNegativeMs(config.pollIntervalMs, 10_000);
  const pollTimeoutMs = positiveMs(config.pollTimeoutMs, 15 * 60 * 1000);
  const deadline = Date.now() + pollTimeoutMs;

  await assertWorkspaceMediaLifetime(options.lifetimeFile);
  let operation = await postVertexJson(submitUrl, body, {
    accessToken,
    timeoutMs,
    label: `提交 Veo 任务（${hostnameFor(submitUrl) || submitUrl}）`
  });
  let operationName = String(operation?.name || "").trim();
  if (!operationName) {
    throw new Error("Google Veo 3.1 提交任务后未返回 operation name。");
  }

  while (operation?.done !== true) {
    if (Date.now() >= deadline) {
      throw new Error(`Google Veo 3.1 轮询操作超时（${operationName}）。`);
    }
    if (pollIntervalMs > 0) await sleep(pollIntervalMs);
    await assertWorkspaceMediaLifetime(options.lifetimeFile);
    operation = await postVertexJson(pollUrl, { operationName }, {
      accessToken,
      timeoutMs,
      label: `轮询 Veo 状态（${hostnameFor(pollUrl) || pollUrl}）`
    });
    if (!operationName && operation?.name) operationName = String(operation.name).trim();
  }

  const output = extractVeoVideoOutput(operation);
  const videoBuffer = decodeVideoBase64(output.base64);

  await assertWorkspaceMediaLifetime(options.lifetimeFile);
  if (options.lifetimeFile) {
    await requireWorkspaceMediaDirectory(path.dirname(path.resolve(options.output)), options.lifetimeFile);
  } else {
    await fs.mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
  }
  await fs.writeFile(options.output, videoBuffer);

  return {
    provider: "generic-http-worker",
    videoProvider: "Veo",
    taskId: request.taskId,
    capability: request.capability,
    outputKey: request.outputKey,
    outputPath: options.output,
    endpoint: redactUrl(submitUrl),
    model,
    resolution,
    audioRequested: generateAudio,
    audioOutputMode: generateAudio ? "native" : "none",
    authSource,
    referenceCount: images.length,
    requestPreview: {
      method: "POST",
      endpoint: redactUrl(submitUrl),
      headers: {
        "content-type": "application/json",
        authorization: "[REDACTED]"
      },
      body: {
        instances: body.instances.map((inst) => ({
          prompt: inst.prompt,
          ...(Array.isArray(inst.referenceImages)
            ? {
                referenceImageCount: inst.referenceImages.length,
                referenceImageMimeTypes: inst.referenceImages.map((ref) => ref.image.mimeType)
              }
            : {})
        })),
        parameters: body.parameters
      }
    },
    resultKind: "base64",
    providerTaskId: operationName,
    elapsedMs: Date.now() - startedAt,
    generatedAt: new Date().toISOString()
  };
}

function resolveVeoResolution({ model, parameters, config }) {
  const options = shotVideoResolutionOptions("Veo", model);
  if (Object.hasOwn(parameters, "resolution")) {
    const requested = parameters.resolution;
    if (!isShotVideoResolutionOption("Veo", model, requested)) {
      throw new Error(`Google Veo 3.1 ${model} 分辨率只支持 ${options.join(" / ")}，收到「${String(requested)}」。`);
    }
    return requested;
  }
  const configured = String(config.resolution || "").trim();
  if (configured) {
    const canonical = canonicalShotVideoResolution("Veo", model, configured);
    if (!canonical) {
      throw new Error(`VEO_VIDEO_RESOLUTION=${configured} 不适用于 ${model}（只支持 ${options.join(" / ")}）。`);
    }
    return canonical;
  }
  return shotVideoCodeDefaultResolution("Veo", model);
}

async function loadValidatedVeoImages(inputArtifacts, model) {
  const list = Array.isArray(inputArtifacts) ? inputArtifacts : [];
  const missing = list.filter((item) => item?.missing || !item?.path);
  if (missing.length) {
    throw new Error(`Google Veo 3.1 有 ${missing.length} 项参考素材读不到文件，不能提交。`);
  }
  const precheckIssue = veoReferenceIssue(list, { model });
  if (precheckIssue) throw new Error(precheckIssue);
  if (!list.length) {
    throw new Error("Google Veo 3.1 全能参考至少需要 1 张参考图。");
  }
  if (list.length > VEO_MAX_REFERENCE_IMAGES) {
    throw new Error(`Google Veo 3.1 最多支持 ${VEO_MAX_REFERENCE_IMAGES} 张参考图，当前共 ${list.length} 张。`);
  }

  const images = [];
  let totalBytes = 0;
  for (const artifact of list) {
    const filePath = String(artifact.path || "").trim();
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile() || stat.size <= 0) {
      throw new Error(`Google Veo 3.1 参考图片不可用：${path.basename(filePath) || "未知文件"}。`);
    }
    const buffer = await fs.readFile(filePath);
    if (!buffer.length) {
      throw new Error(`Google Veo 3.1 参考图片为空：${path.basename(filePath)}。`);
    }
    const mimeType = normalizeImageMime(artifact.mimeType || mimeTypeForPath(filePath));
    if (!VEO_IMAGE_MIME_TYPES.includes(mimeType)) {
      throw new Error("Google Veo 3.1 参考图只支持 JPEG、PNG、WebP 格式，请转换不支持的图片后再提交。");
    }
    totalBytes += buffer.length;
    if (totalBytes > VEO_MAX_IMAGE_TOTAL_BYTES) {
      throw new Error("Google Veo 3.1 参考图合计不得超过 20 MiB，请压缩图片或减少数量后再提交。");
    }
    images.push({
      mimeType,
      base64: buffer.toString("base64")
    });
  }
  return images;
}

function normalizeImageMime(mimeType) {
  const normalized = String(mimeType || "").trim().toLowerCase().split(";")[0].trim();
  if (normalized === "image/jpg") return "image/jpeg";
  return normalized;
}

function mimeTypeForPath(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "";
}

async function postVertexJson(url, body, { accessToken, timeoutMs, label }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        redirect: "error"
      });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      throw new Error(`${label}失败：${error?.message || error}`, { cause: error });
    }
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}: ${text.slice(0, 1000)}`);
    }
    try {
      return JSON.parse(text || "{}");
    } catch (error) {
      throw new Error(`${label}返回了非 JSON 响应：${text.slice(0, 300)}`, { cause: error });
    }
  } finally {
    clearTimeout(timer);
  }
}

function decodeVideoBase64(rawData) {
  const text = String(rawData || "").trim();
  const payload = text.includes(",") && text.startsWith("data:") ? text.split(",", 2)[1] : text;
  const buffer = Buffer.from(payload, "base64");
  if (buffer.length < 8) {
    throw new Error(`Google Veo 3.1 返回的视频过小（${buffer.length} bytes）。`);
  }
  if (buffer.length > MAX_OUTPUT_VIDEO_BYTES) {
    throw new Error(`Google Veo 3.1 返回的视频大小超过 ${MAX_OUTPUT_VIDEO_BYTES} 字节上限。`);
  }
  return buffer;
}

function positiveMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nonNegativeMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function hostnameFor(value) {
  try {
    return new URL(String(value || "")).hostname || "";
  } catch {
    return "";
  }
}

function redactUrl(value = "") {
  const text = String(value || "");
  try {
    const url = new URL(text);
    if (url.username) url.username = "REDACTED";
    if (url.password) url.password = "REDACTED";
    if (url.search) url.search = "?REDACTED";
    return url.toString();
  } catch {
    return text.replace(/\?.*$/u, "?[REDACTED]");
  }
}
