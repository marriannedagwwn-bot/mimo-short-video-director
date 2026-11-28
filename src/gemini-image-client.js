// Google AI Studio 原生图片生成（Nano Banana / Gemini Image REST 接口）。
// API Key 只放在发往 Google 的 x-goog-api-key 请求头里，不进 URL、日志或 Task Store。
import { buildCharacterReferenceImagePrompt } from "./jimeng-client.js";
import {
  GEMINI_IMAGE_DEFAULT_MODEL,
  GEMINI_IMAGE_MODELS,
  GEMINI_IMAGE_PROVIDER,
  geminiImageAspectRatioFromSize,
  geminiImageSupportsImageSize,
  normalizeGeminiImageSize
} from "../public/gemini-image-models.js";
import {
  afterDurableProviderCall,
  beforeDurableProviderCall,
  durableProviderAbortSignal,
  durableTaskHeartbeat,
  throwIfDurableTaskAborted
} from "./durable-task-context.js";
import { recordModelUsage } from "./token-usage.js";

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const MODEL_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u;
const MAX_PARALLEL_IMAGE_CALLS = 2;
const FATAL_PROVIDER_STATUSES = new Set([400, 401, 403, 404]);

export class GeminiImageConfigError extends Error {}

export class GeminiImageProviderError extends Error {
  constructor(message, raw = "", status = 0, code = "IMAGE_PROVIDER_ERROR") {
    super(message);
    this.name = "GeminiImageProviderError";
    this.provider = GEMINI_IMAGE_PROVIDER;
    this.raw = String(raw || "").slice(0, 2000);
    this.status = Number(status) || 0;
    this.code = String(code || "IMAGE_PROVIDER_ERROR");
  }
}

export function parseImageDataUrl(dataUrl) {
  const match = /^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/=\s]+)$/iu.exec(String(dataUrl || "").trim());
  if (!match) {
    throw new GeminiImageConfigError("参考图片必须是有效的 image/* base64 data URL。");
  }
  const mimeType = match[1].toLowerCase().split(";")[0].trim();
  const data = match[2].replace(/\s+/gu, "");
  if (!data) {
    throw new GeminiImageConfigError("参考图片数据为空。");
  }
  return { mimeType, data };
}

export function detectImageDimensions(buffer, mimeType = "") {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return "";
  const lowerMime = String(mimeType || "").toLowerCase();
  if ((lowerMime === "image/png" || !lowerMime) && buffer.length >= 24
    && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    if (width > 0 && height > 0) return `${width}x${height}`;
  }
  if ((lowerMime === "image/jpeg" || lowerMime === "image/jpg" || !lowerMime)
    && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) offset += 1;
      if (offset >= buffer.length) break;
      const marker = buffer[offset];
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        continue;
      }
      if (offset + 2 > buffer.length) break;
      const segmentLength = buffer.readUInt16BE(offset);
      if (segmentLength < 2) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (offset + 7 <= buffer.length) {
          const height = buffer.readUInt16BE(offset + 3);
          const width = buffer.readUInt16BE(offset + 5);
          if (width > 0 && height > 0) return `${width}x${height}`;
        }
        break;
      }
      offset += segmentLength;
    }
  }
  if ((lowerMime === "image/webp" || !lowerMime) && buffer.length >= 30
    && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buffer.toString("ascii", 12, 16);
    if (chunk === "VP8X" && buffer.length >= 30) {
      const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
      const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
      return `${width}x${height}`;
    }
    if (chunk === "VP8 " && buffer.length >= 30) {
      const width = buffer.readUInt16LE(26) & 0x3fff;
      const height = buffer.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return `${width}x${height}`;
    }
    if (chunk === "VP8L" && buffer.length >= 25) {
      const bits = buffer.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return `${width}x${height}`;
    }
  }
  return "";
}

export function buildGeminiImageRequestBody(config = {}, input = {}) {
  const count = clampInteger(input.count, 1, config.maxImages || 6);
  const model = validateGeminiImageModel(input.model || config.model || GEMINI_IMAGE_DEFAULT_MODEL);
  const hasReferenceImage = Boolean(input.referenceImageDataUrl);
  const prompt = String(input.prompt || "").trim()
    || buildCharacterReferenceImagePrompt(input.characterReference, count, {
      withReferenceImage: hasReferenceImage,
      artStyle: input.artStyle
    });
  if (!prompt) {
    throw new GeminiImageConfigError("生成提示词为空，无法生成图片。");
  }
  const parts = [];
  if (hasReferenceImage) {
    parts.push({ inlineData: parseImageDataUrl(input.referenceImageDataUrl) });
  }
  parts.push({ text: prompt });

  const aspectRatio = geminiImageAspectRatioFromSize(input.size || config.size || "1728x2304");
  const imageSize = geminiImageSupportsImageSize(model)
    ? (normalizeGeminiImageSize(input.imageSize || config.imageSize || "2K") || "2K")
    : "";
  const imageConfig = {
    aspectRatio,
    ...(imageSize ? { imageSize } : {})
  };
  return {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig
    }
  };
}

export function extractGeminiImageFromResponse(payload = {}) {
  const candidate = Array.isArray(payload?.candidates) ? payload.candidates[0] : null;
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const imageParts = [];
  const textParts = [];
  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    if (part.inlineData?.data && /^image\//iu.test(String(part.inlineData.mimeType || ""))) {
      imageParts.push(part);
    } else if (typeof part.text === "string" && part.text.trim() && !part.thought) {
      textParts.push(part.text.trim());
    }
  }
  // Gemini 思考生图模型可能附带 thought: true 的中间图，必须优先取最终非思考图。
  const finalImagePart = imageParts.filter((part) => !part.thought).at(-1) || imageParts.at(-1) || null;
  const image = finalImagePart
    ? {
      mimeType: String(finalImagePart.inlineData.mimeType || "image/png").toLowerCase().split(";")[0].trim(),
      data: String(finalImagePart.inlineData.data || "").replace(/\s+/gu, "")
    }
    : null;
  return {
    image,
    blockReason: String(payload?.promptFeedback?.blockReason || "").trim(),
    finishReason: String(candidate?.finishReason || "").trim(),
    text: textParts.join("\n").slice(0, 400)
  };
}

export class GeminiImageClient {
  constructor(config = {}) {
    this.config = config;
  }

  get baseUrl() {
    return String(this.config.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/u, "");
  }

  async checkHealth(model = this.config.model || GEMINI_IMAGE_DEFAULT_MODEL) {
    const apiKey = String(this.config.apiKey || "").trim();
    if (!apiKey) return { reachable: false, modelAvailable: false, status: 0, modelIds: [] };
    let targetModel = GEMINI_IMAGE_DEFAULT_MODEL;
    try {
      targetModel = validateGeminiImageModel(model);
    } catch {
      return { reachable: true, modelAvailable: false, status: 400, modelIds: [...GEMINI_IMAGE_MODELS] };
    }
    try {
      const response = await fetch(`${this.baseUrl}/models/${encodeURIComponent(targetModel)}`, {
        headers: { "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(5_000),
        redirect: "error"
      });
      await response.arrayBuffer().catch(() => {});
      return {
        reachable: true,
        modelAvailable: response.ok,
        status: response.status,
        modelIds: [...GEMINI_IMAGE_MODELS]
      };
    } catch {
      return { reachable: false, modelAvailable: false, status: 0, modelIds: [] };
    }
  }

  async generateImagesStream(input = {}, onEvent = async () => {}) {
    const apiKey = String(this.config.apiKey || "").trim();
    if (!apiKey) {
      throw new GeminiImageConfigError("未配置 Google 生图服务（GEMINI_API_KEY）。请在 .env 中设置 GEMINI_API_KEY。");
    }
    const model = validateGeminiImageModel(input.model || this.config.model || GEMINI_IMAGE_DEFAULT_MODEL);
    const count = clampInteger(input.count, 1, this.config.maxImages || 6);
    const requestBody = buildGeminiImageRequestBody(this.config, { ...input, model, count });
    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
    const serializedBody = JSON.stringify(requestBody);
    const timeoutMs = Number(this.config.timeoutMs) || 180_000;

    let succeeded = 0;
    let fatalError = null;
    let lastError = null;
    const totalUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    let nextIndex = 0;
    let eventQueue = Promise.resolve();
    const enqueueEvent = (event) => {
      const task = eventQueue.then(() => onEvent(event));
      eventQueue = task.catch(() => {});
      return task;
    };

    const worker = async () => {
      while (!fatalError) {
        throwIfDurableTaskAborted();
        const index = nextIndex;
        nextIndex += 1;
        if (index >= count) return;
        try {
          const generated = await this.#generateSingleImage({
            endpoint,
            apiKey,
            model,
            serializedBody,
            timeoutMs
          });
          if (generated.usage) {
            totalUsage.promptTokens += generated.usage.promptTokens;
            totalUsage.completionTokens += generated.usage.completionTokens;
            totalUsage.totalTokens += generated.usage.totalTokens;
            recordModelUsage({ provider: GEMINI_IMAGE_PROVIDER, model, usage: generated.usage });
          }
          succeeded += 1;
          await enqueueEvent({
            type: "image_generation.partial_succeeded",
            image_index: index,
            model,
            provider: GEMINI_IMAGE_PROVIDER,
            created: Math.round(Date.now() / 1000),
            size: generated.size,
            mime_type: generated.mimeType,
            b64_json: generated.data
          });
        } catch (error) {
          throwIfDurableTaskAborted();
          lastError = error;
          if (count === 1 || FATAL_PROVIDER_STATUSES.has(Number(error?.status))) {
            fatalError = error;
            return;
          }
          await enqueueEvent({
            type: "image_generation.partial_failed",
            image_index: index,
            error: {
              code: error?.code || "IMAGE_GENERATION_FAILED",
              message: error?.message || "单张图片生成失败"
            }
          });
        }
      }
    };

    const concurrency = Math.min(MAX_PARALLEL_IMAGE_CALLS, count);
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    await eventQueue;
    if (fatalError) throw fatalError;
    if (succeeded === 0) {
      throw lastError || new GeminiImageProviderError("Google 生图结束，但没有返回可用图片。", "", 502, "IMAGE_EMPTY");
    }
    await onEvent({
      type: "image_generation.completed",
      model,
      provider: GEMINI_IMAGE_PROVIDER,
      created: Math.round(Date.now() / 1000),
      usage: totalUsage
    });
  }

  async #generateSingleImage({ endpoint, apiKey, model, serializedBody, timeoutMs }) {
    throwIfDurableTaskAborted();
    await beforeDurableProviderCall("image_provider_call", timeoutMs);
    let response;
    let payload;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: serializedBody,
        signal: durableProviderAbortSignal(timeoutMs),
        redirect: "error"
      });
      if (!response.ok) {
        const raw = await response.text().catch(() => "");
        throw new GeminiImageProviderError(
          `Google 图片生成请求失败（${response.status}）`,
          raw,
          response.status,
          "IMAGE_HTTP_ERROR"
        );
      }
      await durableTaskHeartbeat({ providerEvent: "image_response_received" });
      payload = await response.json();
    } catch (error) {
      throwIfDurableTaskAborted();
      if (error instanceof GeminiImageProviderError || error instanceof GeminiImageConfigError) {
        throw error;
      }
      if (error?.name === "AbortError" || error?.name === "TimeoutError") {
        throw new GeminiImageProviderError(`Google 图片生成请求超时（${Math.round(timeoutMs / 1000)} 秒）`, "", 504, "IMAGE_TIMEOUT");
      }
      throw new GeminiImageProviderError(`Google 图片生成请求失败：${error?.message || "网络异常"}`, "", 0, "IMAGE_NETWORK_ERROR");
    } finally {
      try {
        await afterDurableProviderCall("image_provider_response");
      } catch (afterError) {
        throwIfDurableTaskAborted();
        if (!response) throw afterError;
      }
    }

    const extracted = extractGeminiImageFromResponse(payload);
    if (!extracted.image?.data) {
      const reason = extracted.blockReason || extracted.finishReason || "";
      const summary = [
        reason ? `原因：${reason}` : "",
        extracted.text ? `模型说明：${extracted.text}` : ""
      ].filter(Boolean).join("；");
      throw new GeminiImageProviderError(
        `Google 图片生成未返回图像${summary ? `（${summary}）` : ""}`,
        JSON.stringify(payload).slice(0, 2000),
        reason ? 422 : 502,
        reason || "IMAGE_MISSING"
      );
    }
    const bytes = Buffer.from(extracted.image.data, "base64");
    const size = detectImageDimensions(bytes, extracted.image.mimeType);
    return {
      mimeType: extracted.image.mimeType,
      data: extracted.image.data,
      size,
      usage: normalizeGeminiImageUsage(payload?.usageMetadata)
    };
  }
}

function normalizeGeminiImageUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const promptTokens = Number(usage.promptTokenCount);
  const candidatesTokens = Number(usage.candidatesTokenCount);
  const thoughtsTokens = Number(usage.thoughtsTokenCount);
  const totalTokens = Number(usage.totalTokenCount);
  if (!Number.isFinite(promptTokens) && !Number.isFinite(candidatesTokens) && !Number.isFinite(totalTokens)) {
    return null;
  }
  const prompt = Number.isFinite(promptTokens) ? promptTokens : 0;
  const completion = (Number.isFinite(candidatesTokens) ? candidatesTokens : 0)
    + (Number.isFinite(thoughtsTokens) ? thoughtsTokens : 0);
  const total = Number.isFinite(totalTokens) ? totalTokens : (prompt + completion);
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: total
  };
}

function validateGeminiImageModel(model) {
  const value = String(model || "").trim();
  if (!MODEL_NAME_PATTERN.test(value)) {
    throw new GeminiImageConfigError(`Google 生图模型 ID 无效：「${model}」。`);
  }
  return value;
}

function clampInteger(value, fallback, maximum) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(maximum, Math.max(1, number));
}
