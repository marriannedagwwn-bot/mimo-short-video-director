import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  GEMINI_OMNI_IMAGE_MIME_TYPES,
  GEMINI_OMNI_INTERACTIONS_ENDPOINT,
  GEMINI_OMNI_MAX_DURATION_SECONDS,
  GEMINI_OMNI_MAX_IMAGES,
  GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES,
  GEMINI_OMNI_MIN_DURATION_SECONDS,
  GEMINI_OMNI_VIDEO_MODELS,
  geminiOmniReferenceIssue
} from "../public/gemini-omni-video.js";
import {
  canonicalShotVideoResolution,
  isShotVideoResolutionOption,
  shotVideoCodeDefaultResolution,
  shotVideoResolutionOptions
} from "../public/shot-video-resolutions.js";
import { assertWorkspaceMediaLifetime, requireWorkspaceMediaDirectory } from "../src/workspace-media-lifetime.js";

const MAX_OUTPUT_VIDEO_BYTES = 256 * 1024 * 1024;
const MAX_DOWNLOAD_REDIRECTS = 5;
const TERMINAL_FAILURE_STATUSES = new Set(["failed", "cancelled", "canceled", "incomplete", "requires_action"]);
const ACTIVE_INTERACTION_STATUSES = new Set(["in_progress", "queued", "pending", "running"]);
const INTERACTION_ID_PATTERN = /^[A-Za-z0-9._:-]+$/u;
const FILE_RESOURCE_PATH_PATTERN = /^\/v1beta\/(files\/[A-Za-z0-9][A-Za-z0-9._-]*)$/u;

export function buildGeminiOmniRequestBody({
  model,
  prompt,
  aspectRatio,
  resolution,
  durationSeconds,
  images = []
} = {}) {
  return {
    model,
    background: true,
    input: [
      ...images.map((image) => ({
        type: "image",
        mime_type: image.mimeType || image.mime_type,
        data: image.base64 || image.data
      })),
      {
        type: "text",
        text: prompt
      }
    ],
    response_format: {
      type: "video",
      aspect_ratio: aspectRatio,
      resolution,
      duration: `${durationSeconds}s`,
      delivery: "uri"
    }
  };
}

export function extractGeminiOmniVideoOutput(payload = {}) {
  const pickVideo = (items) => {
    if (!Array.isArray(items)) return null;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (!item || typeof item !== "object" || item.type !== "video") continue;
      const uri = typeof item.uri === "string" ? item.uri.trim() : "";
      const data = typeof item.data === "string" ? item.data.trim() : "";
      if (!uri && !data) continue;
      return {
        uri,
        data,
        mimeType: String(item.mime_type || item.mimeType || "").trim()
      };
    }
    return null;
  };

  if (Array.isArray(payload?.steps)) {
    for (let index = payload.steps.length - 1; index >= 0; index -= 1) {
      const step = payload.steps[index];
      if (step?.type !== "model_output") continue;
      const found = pickVideo(step.content);
      if (found) return found;
    }
    for (let index = payload.steps.length - 1; index >= 0; index -= 1) {
      const found = pickVideo(payload.steps[index]?.content);
      if (found) return found;
    }
  }

  return pickVideo(payload?.outputs);
}

export async function executeGeminiOmniVideo(request = {}, options = {}, config = {}) {
  const startedAt = Date.now();
  const model = String(request.model || config.videoModel || config.model || "").trim();
  if (!GEMINI_OMNI_VIDEO_MODELS.includes(model)) {
    throw new Error(`Google Gemini Omni 不支持视频模型「${model || "空"}」，只支持 ${GEMINI_OMNI_VIDEO_MODELS.join(" / ")}。`);
  }

  const apiKey = String(config.apiKey || process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("未配置 GEMINI_API_KEY：Google Gemini Omni 视频生成复用 GEMINI_API_KEY，请在 .env 中配置。");
  }

  const endpoint = String(config.endpoint || GEMINI_OMNI_INTERACTIONS_ENDPOINT).trim();
  const parsedEndpoint = parseEndpointUrl(endpoint);
  const apiOrigin = parsedEndpoint.origin;

  const parameters = request.parameters || {};
  const durationSeconds = Number(Object.hasOwn(parameters, "durationSeconds") ? parameters.durationSeconds : config.duration);
  if (
    !Number.isInteger(durationSeconds)
    || durationSeconds < GEMINI_OMNI_MIN_DURATION_SECONDS
    || durationSeconds > GEMINI_OMNI_MAX_DURATION_SECONDS
  ) {
    throw new Error(
      `Google Gemini Omni 时长必须是 ${GEMINI_OMNI_MIN_DURATION_SECONDS}–${GEMINI_OMNI_MAX_DURATION_SECONDS} 秒整数，不能静默改写时长。`
    );
  }

  const aspectRatio = String(parameters.aspectRatio || "").trim();
  if (aspectRatio !== "16:9" && aspectRatio !== "9:16") {
    throw new Error(`Google Gemini Omni 画幅只支持 16:9 或 9:16，当前为「${aspectRatio || "空"}」。`);
  }

  const resolution = resolveGeminiOmniResolution({ model, parameters, config });
  const prompt = String(request.prompt || "").trim();
  if (!prompt) {
    throw new Error("Google Gemini Omni 视频提示词不能为空。");
  }

  const images = await loadValidatedInputImages(request.inputArtifacts || []);
  const body = buildGeminiOmniRequestBody({
    model,
    prompt,
    aspectRatio,
    resolution,
    durationSeconds,
    images
  });

  const timeoutMs = positiveMs(config.timeoutMs, 120_000);
  const pollIntervalMs = nonNegativeMs(config.pollIntervalMs, 5000);
  const pollTimeoutMs = positiveMs(config.pollTimeoutMs, 15 * 60 * 1000);
  const deadline = Date.now() + pollTimeoutMs;

  await assertWorkspaceMediaLifetime(options.lifetimeFile);
  let interaction = await postInteractionJson(endpoint, body, { apiKey, timeoutMs });
  let interactionId = String(interaction?.id || "").trim();
  let status = normalizeStatus(interaction?.status);
  let output = extractGeminiOmniVideoOutput(interaction);

  if (TERMINAL_FAILURE_STATUSES.has(status)) {
    throw new Error(describeInteractionFailure(interaction, status));
  }

  if (ACTIVE_INTERACTION_STATUSES.has(status) || (status !== "completed" && !output)) {
    const pollUrl = interactionPollUrl(endpoint, interactionId);
    while (true) {
      if (Date.now() >= deadline) {
        throw new Error(`Google Gemini Omni 轮询交互超时（${interactionId}，状态：${status || "未知"}）。`);
      }
      if (pollIntervalMs > 0) await sleep(pollIntervalMs);
      await assertWorkspaceMediaLifetime(options.lifetimeFile);
      interaction = await getInteractionJson(pollUrl, { apiKey, timeoutMs });
      if (!interactionId && interaction?.id) interactionId = String(interaction.id).trim();
      status = normalizeStatus(interaction?.status);
      output = extractGeminiOmniVideoOutput(interaction);
      if (TERMINAL_FAILURE_STATUSES.has(status)) {
        throw new Error(describeInteractionFailure(interaction, status));
      }
      if (status === "completed" || (!ACTIVE_INTERACTION_STATUSES.has(status) && output)) {
        break;
      }
    }
  }

  if (!output) {
    const textHint = extractInteractionTextHint(interaction);
    throw new Error(textHint
      ? `Google Gemini Omni 未返回视频内容（模型返回文本：${textHint}）。`
      : "Google Gemini Omni 未返回视频内容。");
  }

  let videoBuffer;
  let resultKind;
  if (output.uri) {
    resultKind = "url";
    const downloadUrl = await resolveOutputDownloadUrl(output.uri, {
      apiOrigin,
      apiKey,
      timeoutMs,
      pollIntervalMs,
      deadline,
      lifetimeFile: options.lifetimeFile
    });
    videoBuffer = await downloadVideoBuffer(downloadUrl, {
      apiOrigin,
      allowHttp: parsedEndpoint.protocol === "http:",
      apiKey,
      timeoutMs,
      lifetimeFile: options.lifetimeFile
    });
  } else {
    resultKind = "base64";
    videoBuffer = decodeInlineVideoBase64(output.data);
  }

  await assertWorkspaceMediaLifetime(options.lifetimeFile);
  if (options.lifetimeFile) {
    await requireWorkspaceMediaDirectory(path.dirname(path.resolve(options.output)), options.lifetimeFile);
  } else {
    await fs.mkdir(path.dirname(path.resolve(options.output)), { recursive: true });
  }
  await fs.writeFile(options.output, videoBuffer);

  return {
    provider: "generic-http-worker",
    videoProvider: "GeminiOmni",
    taskId: request.taskId,
    capability: request.capability,
    outputKey: request.outputKey,
    outputPath: options.output,
    endpoint: redactUrl(endpoint),
    model,
    resolution,
    audioRequested: true,
    audioOutputMode: "native",
    referenceCount: images.length,
    requestPreview: {
      method: "POST",
      endpoint: redactUrl(endpoint),
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": "[REDACTED]"
      },
      body: {
        model: body.model,
        background: body.background,
        response_format: body.response_format,
        prompt,
        inputImageCount: images.length,
        inputImageMimeTypes: images.map((item) => item.mimeType)
      }
    },
    resultKind,
    providerTaskId: interactionId,
    elapsedMs: Date.now() - startedAt,
    generatedAt: new Date().toISOString()
  };
}

function parseEndpointUrl(endpoint) {
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error(`Google Gemini Omni endpoint 地址无效：「${endpoint || "空"}」。`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Google Gemini Omni endpoint 协议不支持：「${parsed.protocol}」。`);
  }
  return parsed;
}

function resolveGeminiOmniResolution({ model, parameters, config }) {
  const options = shotVideoResolutionOptions("GeminiOmni", model);
  if (Object.hasOwn(parameters, "resolution")) {
    const requested = parameters.resolution;
    if (!isShotVideoResolutionOption("GeminiOmni", model, requested)) {
      throw new Error(`Google Gemini Omni ${model} 分辨率只支持 ${options.join(" / ")}，收到「${String(requested)}」。`);
    }
    return requested;
  }
  const configured = String(config.resolution || "").trim();
  if (configured) {
    const canonical = canonicalShotVideoResolution("GeminiOmni", model, configured);
    if (!canonical) {
      throw new Error(`GEMINI_OMNI_VIDEO_RESOLUTION=${configured} 不适用于 ${model}（只支持 ${options.join(" / ")}）。`);
    }
    return canonical;
  }
  return shotVideoCodeDefaultResolution("GeminiOmni", model);
}

async function loadValidatedInputImages(inputArtifacts) {
  const list = Array.isArray(inputArtifacts) ? inputArtifacts : [];
  const missing = list.filter((item) => item?.missing || !item?.path);
  if (missing.length) {
    throw new Error(`Google Gemini Omni 有 ${missing.length} 项参考素材读不到文件，不能提交。`);
  }
  const precheckIssue = geminiOmniReferenceIssue(list);
  if (precheckIssue) throw new Error(precheckIssue);
  if (!list.length) {
    throw new Error("Google Gemini Omni 全能参考至少需要 1 张参考图。");
  }
  if (list.length > GEMINI_OMNI_MAX_IMAGES) {
    throw new Error(`Google Gemini Omni 最多支持 ${GEMINI_OMNI_MAX_IMAGES} 张参考图，当前共 ${list.length} 张。`);
  }

  const images = [];
  let totalBytes = 0;
  for (const artifact of list) {
    const filePath = String(artifact.path || "").trim();
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile() || stat.size <= 0) {
      throw new Error(`Google Gemini Omni 参考图片不可用：${path.basename(filePath) || "未知文件"}。`);
    }
    const buffer = await fs.readFile(filePath);
    if (!buffer.length) {
      throw new Error(`Google Gemini Omni 参考图片为空：${path.basename(filePath)}。`);
    }
    const mimeType = normalizeImageMime(artifact.mimeType || mimeTypeForPath(filePath));
    if (!GEMINI_OMNI_IMAGE_MIME_TYPES.includes(mimeType)) {
      throw new Error("Google Gemini Omni 参考图只支持 JPEG、PNG、WebP 格式，请转换不支持的图片后再提交。");
    }
    totalBytes += buffer.length;
    if (totalBytes > GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES) {
      throw new Error("Google Gemini Omni 参考图合计不得超过 20 MiB，请压缩图片或减少数量后再提交。");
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

function interactionPollUrl(endpoint, interactionId) {
  if (
    !interactionId
    || interactionId === "."
    || interactionId === ".."
    || interactionId.includes("..")
    || !INTERACTION_ID_PATTERN.test(interactionId)
  ) {
    throw new Error(`Google Gemini Omni 返回的交互 ID 无效：「${interactionId || "空"}」。`);
  }
  const base = endpoint.replace(/\/+$/u, "");
  return `${base}/${encodeURIComponent(interactionId)}`;
}

async function postInteractionJson(url, body, { apiKey, timeoutMs }) {
  return requestInteractionJson(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify(body)
  }, { label: `提交任务（${hostnameFor(url) || url}）`, timeoutMs });
}

async function getInteractionJson(url, { apiKey, timeoutMs }) {
  return requestInteractionJson(url, {
    method: "GET",
    headers: {
      "x-goog-api-key": apiKey
    }
  }, { label: `轮询任务状态（${hostnameFor(url) || url}）`, timeoutMs });
}

async function requestInteractionJson(url, init, { label, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response;
    try {
      response = await fetch(url, { ...init, signal: controller.signal, redirect: "error" });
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

async function resolveOutputDownloadUrl(uri, { apiOrigin, apiKey, timeoutMs, pollIntervalMs, deadline, lifetimeFile }) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error(`Google Gemini Omni 返回的视频 URI 无效：「${uri}」。`);
  }
  if (parsed.origin !== apiOrigin) {
    throw new Error(`Google Gemini Omni 返回的视频 URI 不属于预期来源（${apiOrigin}）：${parsed.origin}`);
  }
  const fileMatch = FILE_RESOURCE_PATH_PATTERN.exec(parsed.pathname);
  if (fileMatch && !parsed.searchParams.has("alt")) {
    const fileName = fileMatch[1];
    const fileStatusUrl = `${apiOrigin}/v1beta/${fileName}`;
    while (true) {
      await assertWorkspaceMediaLifetime(lifetimeFile);
      const infoPayload = await getInteractionJson(fileStatusUrl, { apiKey, timeoutMs });
      const info = infoPayload?.file || infoPayload;
      const state = String(info?.state || "").trim().toUpperCase();
      if (state === "ACTIVE" || !state) break;
      if (state === "FAILED") {
        const message = info?.error?.message || "FAILED";
        throw new Error(`Google Gemini Omni 云端视频处理失败：${message}`);
      }
      if (Date.now() >= deadline) {
        throw new Error(`等待 Google Gemini Omni 云端视频就绪超时（${fileName}）。`);
      }
      if (pollIntervalMs > 0) await sleep(pollIntervalMs);
    }
    return `${apiOrigin}/v1beta/${fileName}?alt=media`;
  }
  return parsed.href;
}

async function downloadVideoBuffer(initialUrl, { apiOrigin, allowHttp, apiKey, timeoutMs, lifetimeFile }) {
  let currentUrl = initialUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop += 1) {
      await assertWorkspaceMediaLifetime(lifetimeFile);
      const parsed = parseDownloadHopUrl(currentUrl, { allowHttp });
      const headers = parsed.origin === apiOrigin ? { "x-goog-api-key": apiKey } : {};
      let response;
      try {
        response = await fetch(parsed.href, {
          method: "GET",
          headers,
          signal: controller.signal,
          redirect: "manual"
        });
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        throw new Error(`下载成片（${parsed.hostname || parsed.href}）失败：${error?.message || error}`, { cause: error });
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.arrayBuffer().catch(() => {});
        if (!location) {
          throw new Error(`下载成片重定向缺少 Location（HTTP ${response.status}）。`);
        }
        if (hop === MAX_DOWNLOAD_REDIRECTS) {
          throw new Error(`下载成片重定向超过 ${MAX_DOWNLOAD_REDIRECTS} 次。`);
        }
        currentUrl = new URL(location, parsed.href).href;
        continue;
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        throw new Error(`下载产物失败 HTTP ${response.status}: ${errText.slice(0, 1000)}`);
      }

      const contentLength = Number(response.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > MAX_OUTPUT_VIDEO_BYTES) {
        throw new Error(`Google Gemini Omni 返回的视频大小超过 ${MAX_OUTPUT_VIDEO_BYTES} 字节上限。`);
      }

      const contentType = String(response.headers.get("content-type") || "").toLowerCase();
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < 8) {
        throw new Error(`Google Gemini Omni 返回的视频文件过小（${buffer.length} bytes）。`);
      }
      if (buffer.length > MAX_OUTPUT_VIDEO_BYTES) {
        throw new Error(`Google Gemini Omni 返回的视频大小超过 ${MAX_OUTPUT_VIDEO_BYTES} 字节上限。`);
      }
      if (contentType.includes("application/json") || looksLikeJson(buffer)) {
        throw new Error(`Google Gemini Omni 下载接口返回了 JSON 而非视频文件：${buffer.toString("utf8", 0, 400)}`);
      }
      return buffer;
    }
    throw new Error("下载成片失败。");
  } finally {
    clearTimeout(timer);
  }
}

function parseDownloadHopUrl(targetUrl, { allowHttp }) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error("下载成片的地址无效。");
  }
  const allowed = parsed.protocol === "https:" || (allowHttp && parsed.protocol === "http:");
  if (!allowed) {
    throw new Error(`下载成片不允许使用协议 ${parsed.protocol}`);
  }
  return parsed;
}

function decodeInlineVideoBase64(rawData) {
  const text = String(rawData || "").trim();
  const payload = text.includes(",") && text.startsWith("data:") ? text.split(",", 2)[1] : text;
  const buffer = Buffer.from(payload, "base64");
  if (buffer.length < 8) {
    throw new Error(`Google Gemini Omni 返回的内联视频过小（${buffer.length} bytes）。`);
  }
  if (buffer.length > MAX_OUTPUT_VIDEO_BYTES) {
    throw new Error(`Google Gemini Omni 返回的视频大小超过 ${MAX_OUTPUT_VIDEO_BYTES} 字节上限。`);
  }
  return buffer;
}

function describeInteractionFailure(interaction = {}, status = "") {
  const errObj = interaction?.error && typeof interaction.error === "object" ? interaction.error : null;
  const message = String(errObj?.message || interaction?.message || "").trim();
  const code = String(errObj?.code || errObj?.status || "").trim();
  const detailParts = [code, message].filter(Boolean);
  const summary = detailParts.length ? `（供应商原文：${detailParts.join(" / ")}）` : "";
  const structured = errObj ? ` ${JSON.stringify({ error: errObj })}` : "";
  return `Google Gemini Omni 交互任务失败：${status || "failed"}${summary}${structured}`;
}

function extractInteractionTextHint(payload = {}) {
  const texts = [];
  const collect = (items) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (item?.type === "text" && typeof item.text === "string" && item.text.trim()) {
        texts.push(item.text.trim());
      }
    }
  };
  if (Array.isArray(payload?.steps)) {
    for (const step of payload.steps) {
      if (step?.type === "model_output") collect(step.content);
    }
  }
  collect(payload?.outputs);
  return texts.join(" ").slice(0, 300);
}

function normalizeStatus(value) {
  return String(value || "").trim().toLowerCase();
}

function positiveMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function nonNegativeMs(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function looksLikeJson(buffer) {
  const first = buffer.toString("utf8", 0, Math.min(buffer.length, 16)).trimStart()[0];
  return first === "{" || first === "[";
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
