// Google AI Studio 原生 REST 协议。API Key 只放在发往 Google 的认证头里。
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import timers from "node:timers/promises";
import { SYSTEM_PROMPT } from "./prompts.js";
import { ModelResponseError, assertCompletionNotContentFiltered, assertCompletionNotTruncated,
  outputDegenerateError, parseModelJson, parseStrictModelJson, streamIdleTimeoutError } from "./mimo-client.js";
import { readSseCompletion, SseStreamDegenerateError } from "./sse-stream.js";
import { createStreamIdleTimer, resolveStreamIdleTimeoutMs } from "./stream-idle-timeout.js";
import { beforeDurableProviderCall, afterDurableProviderCall, currentDurableTaskContext, durableProviderAbortSignal,
  durableTaskHeartbeat, throwIfDurableTaskAborted } from "./durable-task-context.js";
import { recordModelUsage } from "./token-usage.js";
import {
  GEMINI_4_MODELS,
  GEMINI_DEFAULT_MODEL,
  GEMINI_MODELS,
  GEMINI_THINKING_LEVELS,
  geminiSupportedThinkingLevels,
  isGemini4Model,
  normalizeGeminiThinkingLevel
} from "../public/gemini-models.js";

const API_ORIGIN = "https://generativelanguage.googleapis.com";
const MODELS_URL = `${API_ORIGIN}/v1beta/models/`;
const FILES_UPLOAD_URL = `${API_ORIGIN}/upload/v1beta/files`;
const FILES_API_BASE_URL = `${API_ORIGIN}/v1beta/`;
const UNAVAILABLE_RETRY_DELAYS_MS = [2000, 4000, 8000];
const FILE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const FILE_REQUEST_TIMEOUT_MS = 60_000;
const FILE_CHUNK_TIMEOUT_MS = 120_000;
const FILE_DELETE_TIMEOUT_MS = 15_000;
const FILE_POLL_INTERVAL_MS = 2_000;
const FILE_ACTIVE_TIMEOUT_MS = 300_000;
const FILE_NAME_PATTERN = /^files\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/u;
const FILTERED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT"]);
export {
  GEMINI_4_MODELS,
  GEMINI_DEFAULT_MODEL,
  GEMINI_MODELS,
  GEMINI_THINKING_LEVELS,
  geminiSupportedThinkingLevels,
  normalizeGeminiThinkingLevel
};
export const GEMINI_INLINE_VIDEO_BYTES = 12 * 1024 * 1024;
export const GEMINI_FILE_API_MAX_BYTES = 2 * 1024 * 1024 * 1024;

function geminiError(message, code, raw = "", status = 0) {
  return new ModelResponseError(message, raw, status, { provider: "Gemini", code });
}

function modelUrl(model) {
  if (typeof model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(model)) {
    throw geminiError(`Gemini 型号应填写模型 ID，例如 ${GEMINI_DEFAULT_MODEL}。`, "MODEL_NAME_INVALID");
  }
  return MODELS_URL + model;
}

function mediaPart(dataUrl, type) {
  const match = /^data:((?:image|video|audio)\/[\w.+-]+);base64,([A-Za-z0-9+/]+=*)$/u.exec(dataUrl || "");
  if (!match || !match[1].startsWith(type + "/")) {
    throw geminiError("Gemini 媒体必须是对应类型的 base64 data URL。", "MODEL_MEDIA_INVALID");
  }
  return { inlineData: { mimeType: match[1], data: match[2] } };
}

function validateVideoMimeType(mimeType) {
  const normalized = String(mimeType || "").trim().toLowerCase().split(";")[0].trim();
  if (!/^video\/[\w.+-]+$/u.test(normalized)) {
    throw geminiError("Gemini 视频 MIME 类型必须是有效的 video/* 类型。", "MODEL_MEDIA_INVALID");
  }
  return normalized;
}

function validateFileName(name) {
  const value = String(name || "").trim();
  if (!FILE_NAME_PATTERN.test(value)) {
    throw geminiError("Gemini 云端文件标识无效。", "MODEL_MEDIA_INVALID");
  }
  return value;
}

function validateFileUri(uri) {
  let parsed;
  try {
    parsed = new URL(String(uri || "").trim());
  } catch {
    throw geminiError("Gemini File URI 无效。", "MODEL_MEDIA_INVALID");
  }
  if (parsed.origin !== API_ORIGIN || !parsed.pathname.startsWith("/v1beta/files/")) {
    throw geminiError("Gemini File URI 不属于 Google AI Studio Files API。", "MODEL_MEDIA_INVALID");
  }
  return parsed.href;
}

function validateUploadUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url || "").trim());
  } catch {
    throw geminiError("Gemini 文件上传地址无效。", "MODEL_MEDIA_INVALID");
  }
  if (parsed.origin !== API_ORIGIN) {
    throw geminiError("Gemini 文件上传地址不属于 Google AI Studio。", "MODEL_MEDIA_INVALID");
  }
  return parsed.href;
}

function hasVideoInput(video) {
  return Boolean(video && typeof video === "object" && (video.dataUrl || video.fileUri || video.filePath));
}

function videoPart(video) {
  if (video?.fileUri) {
    return {
      fileData: {
        mimeType: validateVideoMimeType(video.mimeType),
        fileUri: validateFileUri(video.fileUri)
      }
    };
  }
  return mediaPart(video?.dataUrl, "video");
}

function decodeGeminiEvent(line, onGrounding = null) {
  const chunk = JSON.parse(line);
  if (chunk.error) throw geminiError("Gemini 流返回错误：" + (chunk.error.message || chunk.error.status), "MODEL_HTTP_ERROR", line, Number(chunk.error.code) || 0);
  const candidate = chunk.candidates?.[0];
  if (candidate?.groundingMetadata && typeof onGrounding === "function") {
    onGrounding(candidate.groundingMetadata);
  }
  const parts = candidate?.content?.parts || [];
  const reason = candidate?.finishReason;
  let finish = "";
  if ((chunk.promptFeedback?.blockReason && chunk.promptFeedback.blockReason !== "BLOCK_REASON_UNSPECIFIED") || FILTERED.has(reason)) finish = "content_filter";
  else if (reason === "MAX_TOKENS") finish = "length";
  else if (reason === "STOP") finish = "stop";
  else if (reason && reason !== "FINISH_REASON_UNSPECIFIED") finish = reason;
  const counts = chunk.usageMetadata;
  const usage = counts && {
    prompt_tokens: counts.promptTokenCount,
    completion_tokens: counts.candidatesTokenCount === undefined && counts.thoughtsTokenCount === undefined
      ? undefined : (counts.candidatesTokenCount ?? 0) + (counts.thoughtsTokenCount ?? 0),
    ...(counts.cachedContentTokenCount > 0 ? { cached_tokens: counts.cachedContentTokenCount } : {}),
    total_tokens: counts.totalTokenCount
  };
  return { id: chunk.responseId, usage, choices: [{ finish_reason: finish, delta: {
    content: parts.filter((part) => !part.thought).map((part) => part.text || "").join(""),
    reasoning_content: parts.filter((part) => part.thought).map((part) => part.text || "").join("")
  } }] };
}

export class GeminiClient {
  constructor(config = {}) {
    const thinkingLevel = normalizeGeminiThinkingLevel(config?.thinkingLevel, {
      model: config?.model,
      strict: true
    });
    this.config = { ...config, thinkingLevel };
  }

  async checkHealth(model = this.config.model) {
    try {
      const response = await fetch(modelUrl(model), { headers: { "x-goog-api-key": this.config.apiKey },
        signal: AbortSignal.timeout(5000), redirect: "error" });
      if (!response.ok) return { reachable: false, modelAvailable: false, status: response.status };
      const info = await response.json();
      const available = info.supportedGenerationMethods?.includes("generateContent") === true;
      return { reachable: true, modelAvailable: available, modelIds: available ? [model] : [], status: response.status };
    } catch {
      return { reachable: false, modelAvailable: false, status: 0 };
    }
  }

  async generateJson(options) {
    const completion = await this.requestCompletion(options);
    if (options.onCompletion) {
      try { await options.onCompletion(completion); } catch { /* 与其它客户端一致，观测失败不改变结果。 */ }
    }
    assertCompletionNotContentFiltered(completion, "Gemini");
    assertCompletionNotTruncated(completion, "Gemini");
    return (options.strictJson ? parseStrictModelJson : parseModelJson)(completion.content, "Gemini");
  }

  async generateJsonWithMedia(options) {
    const value = await this.generateJson(options);
    options.onResolvedMediaMode?.(hasVideoInput(options.video) ? "video" : options.frames?.length ? "frames" : "text");
    return value;
  }

  async uploadFile({ filePath, mimeType, displayName = "", chunkBytes = FILE_UPLOAD_CHUNK_BYTES } = {}) {
    const targetPath = String(filePath || "").trim();
    if (!targetPath) throw geminiError("Gemini 文件上传缺少有效的本地视频路径。", "MODEL_MEDIA_INVALID");
    const normalizedMime = validateVideoMimeType(mimeType);
    const effectiveChunkBytes = Number.isInteger(chunkBytes) && chunkBytes > 0 ? chunkBytes : FILE_UPLOAD_CHUNK_BYTES;
    let handle;
    try {
      try {
        handle = await fs.open(targetPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
      } catch (error) {
        throw geminiError("无法读取待上传的视频文件：" + (error?.message || "文件不可用"), "MODEL_MEDIA_INVALID");
      }
      const before = await handle.stat();
      if (!before.isFile() || before.size <= 0) {
        throw geminiError("待上传的视频不是有效的非空文件。", "MODEL_MEDIA_INVALID");
      }
      if (before.size >= GEMINI_FILE_API_MAX_BYTES) {
        throw geminiError(`视频文件大小 ${before.size} 字节达到或超过 Gemini Files API 2GB 上限。`, "MODEL_MEDIA_TOO_LARGE");
      }
      const totalBytes = before.size;
      const safeDisplayName = String(displayName || path.basename(targetPath) || "reference-video").trim().slice(0, 200) || "reference-video";
      await beforeDurableProviderCall("gemini_file_upload_start", FILE_REQUEST_TIMEOUT_MS);
      const startResponse = await fetch(FILES_UPLOAD_URL, {
        method: "POST",
        headers: {
          "x-goog-api-key": this.config.apiKey,
          "content-type": "application/json",
          "x-goog-upload-protocol": "resumable",
          "x-goog-upload-command": "start",
          "x-goog-upload-header-content-length": String(totalBytes),
          "x-goog-upload-header-content-type": normalizedMime
        },
        body: JSON.stringify({ file: { display_name: safeDisplayName } }),
        signal: durableProviderAbortSignal(FILE_REQUEST_TIMEOUT_MS),
        redirect: "error"
      });
      if (!startResponse.ok) {
        throw geminiError("Gemini 文件上传初始化失败（" + startResponse.status + "）", "MODEL_HTTP_ERROR", await startResponse.text(), startResponse.status);
      }
      const uploadUrl = validateUploadUrl(startResponse.headers.get("x-goog-upload-url"));
      await startResponse.arrayBuffer().catch(() => {});

      const buffer = Buffer.alloc(Math.min(effectiveChunkBytes, totalBytes));
      let offset = 0;
      let uploaded = null;
      while (offset < totalBytes) {
        throwIfDurableTaskAborted();
        const chunkTarget = Math.min(buffer.length, totalBytes - offset);
        let filled = 0;
        while (filled < chunkTarget) {
          const { bytesRead } = await handle.read(buffer, filled, chunkTarget - filled, offset + filled);
          if (!bytesRead) break;
          filled += bytesRead;
        }
        if (!filled) {
          throw geminiError("上传期间本地视频文件读取提前结束。", "MODEL_MEDIA_INVALID");
        }
        const isFinal = offset + filled >= totalBytes;
        const chunk = Buffer.from(buffer.subarray(0, filled));
        await beforeDurableProviderCall("gemini_file_upload_chunk", FILE_CHUNK_TIMEOUT_MS);
        const chunkResponse = await fetch(uploadUrl, {
          method: "POST",
          headers: {
            "x-goog-api-key": this.config.apiKey,
            "x-goog-upload-offset": String(offset),
            "x-goog-upload-command": isFinal ? "upload, finalize" : "upload"
          },
          body: chunk,
          signal: durableProviderAbortSignal(FILE_CHUNK_TIMEOUT_MS),
          redirect: "error"
        });
        if (!chunkResponse.ok) {
          throw geminiError("Gemini 文件上传失败（" + chunkResponse.status + "）", "MODEL_HTTP_ERROR", await chunkResponse.text(), chunkResponse.status);
        }
        if (!isFinal) {
          await chunkResponse.arrayBuffer().catch(() => {});
          offset += filled;
          Promise.resolve(durableTaskHeartbeat({})).catch(() => {});
          continue;
        }
        const payload = await chunkResponse.json();
        const file = payload?.file || payload;
        const name = validateFileName(file?.name);
        const uri = validateFileUri(file?.uri);
        const after = await handle.stat();
        if (after.size !== totalBytes || after.mtimeMs !== before.mtimeMs) {
          await this.deleteFile(name).catch(() => {});
          throw geminiError("上传期间本地视频文件发生变化。", "MODEL_MEDIA_INVALID");
        }
        uploaded = { name, uri, ...(file.expirationTime ? { expirationTime: file.expirationTime } : {}), mimeType: String(file?.mimeType || normalizedMime), state: String(file?.state || "") };
        offset += filled;
      }
      if (!uploaded) throw geminiError("Gemini 文件上传未返回有效的文件信息。", "MODEL_MEDIA_INVALID");
      await afterDurableProviderCall("gemini_file_upload_done");
      return uploaded;
    } catch (error) {
      throwIfDurableTaskAborted();
      await afterDurableProviderCall("gemini_file_upload_error").catch(() => {});
      throw error;
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  async waitForFileActive(file, { pollIntervalMs = FILE_POLL_INTERVAL_MS, timeoutMs = FILE_ACTIVE_TIMEOUT_MS } = {}) {
    const name = validateFileName(file?.name);
    const uri = validateFileUri(file?.uri);
    const mimeType = validateVideoMimeType(file?.mimeType);
    const initialState = String(file?.state || "").toUpperCase();
    if (initialState === "ACTIVE") return { name, uri, mimeType, state: "ACTIVE" };
    if (initialState === "FAILED") {
      throw geminiError("Gemini 云端视频处理失败：" + (file?.error?.message || "FAILED"), "MODEL_MEDIA_PROCESSING_FAILED");
    }
    const deadline = Date.now() + timeoutMs;
    let consecutive503 = 0;
    for (;;) {
      if (Date.now() >= deadline) {
        throw geminiError("等待 Gemini 云端视频就绪超时。", "MODEL_MEDIA_PROCESSING_TIMEOUT");
      }
      await beforeDurableProviderCall("gemini_file_poll_wait", pollIntervalMs);
      try {
        await timers.setTimeout(pollIntervalMs, undefined, { signal: currentDurableTaskContext()?.signal });
      } finally {
        throwIfDurableTaskAborted();
      }
      Promise.resolve(durableTaskHeartbeat({})).catch(() => {});
      const response = await fetch(FILES_API_BASE_URL + name, {
        headers: { "x-goog-api-key": this.config.apiKey },
        signal: durableProviderAbortSignal(FILE_REQUEST_TIMEOUT_MS),
        redirect: "error"
      });
      if (response.status === 503 && consecutive503 < UNAVAILABLE_RETRY_DELAYS_MS.length) {
        consecutive503 += 1;
        await response.arrayBuffer().catch(() => {});
        continue;
      }
      consecutive503 = 0;
      if (!response.ok) {
        throw geminiError("查询 Gemini 云端文件状态失败（" + response.status + "）", "MODEL_HTTP_ERROR", await response.text(), response.status);
      }
      const payload = await response.json();
      const info = payload?.file || payload;
      const state = String(info?.state || "").toUpperCase();
      if (state === "ACTIVE") {
        await afterDurableProviderCall("gemini_file_active");
        return {
          name,
          uri: info?.uri ? validateFileUri(info.uri) : uri,
          mimeType: info?.mimeType ? validateVideoMimeType(info.mimeType) : mimeType,
          state: "ACTIVE"
        };
      }
      if (state === "FAILED") {
        throw geminiError("Gemini 云端视频处理失败：" + (info?.error?.message || "FAILED"), "MODEL_MEDIA_PROCESSING_FAILED", JSON.stringify(info));
      }
    }
  }

  async deleteFile(fileName) {
    const name = validateFileName(fileName);
    const response = await fetch(FILES_API_BASE_URL + name, {
      method: "DELETE",
      headers: { "x-goog-api-key": this.config.apiKey },
      signal: AbortSignal.timeout(FILE_DELETE_TIMEOUT_MS),
      redirect: "error"
    });
    if (response.status === 404 || response.ok) {
      await response.arrayBuffer().catch(() => {});
      return { deleted: true, name };
    }
    throw geminiError("删除 Gemini 云端临时文件失败（" + response.status + "）", "MODEL_HTTP_ERROR", await response.text(), response.status);
  }

  async createCachedContent({ model, systemPrompt, videos, ttlSeconds }) {
    modelUrl(model);
    const parts = videos.flatMap(video => [{ text: video.label }, videoPart(video)]);
    const response = await fetch(FILES_API_BASE_URL + "cachedContents", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(FILE_CHUNK_TIMEOUT_MS),
      headers: { "x-goog-api-key": this.config.apiKey, "content-type": "application/json" },
      body: JSON.stringify({ model: "models/" + model, systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts }], ttl: ttlSeconds + "s" })
    });
    if (!response.ok) throw geminiError("Gemini 创建视频上下文缓存失败（" + response.status + "）",
      "MODEL_HTTP_ERROR", await response.text(), response.status);
    const cache = await response.json();
    if (!/^cachedContents\/[a-zA-Z0-9_-]+$/u.test(cache.name)) throw geminiError("Gemini 缓存标识无效", "MODEL_MEDIA_INVALID");
    return { name: cache.name, expireTime: cache.expireTime };
  }

  async deleteCachedContent(name) {
    if (!/^cachedContents\/[a-zA-Z0-9_-]+$/u.test(name)) throw geminiError("Gemini 缓存标识无效", "MODEL_MEDIA_INVALID");
    const response = await fetch(FILES_API_BASE_URL + name, {
      method: "DELETE", redirect: "error", signal: AbortSignal.timeout(FILE_DELETE_TIMEOUT_MS),
      headers: { "x-goog-api-key": this.config.apiKey }
    });
    if (!response.ok && response.status !== 404) throw geminiError("Gemini 删除上下文缓存失败", "MODEL_HTTP_ERROR", await response.text(), response.status);
    await response.arrayBuffer();
  }

  async withUploadedFile(fileSpec, action) {
    const uploaded = await this.uploadFile(fileSpec);
    try {
      const ready = await this.waitForFileActive(uploaded);
      return await action(ready);
    } finally {
      await this.deleteFile(uploaded.name).catch(() => {});
    }
  }

  async requestCompletion({ prompt, frames = [], video = null, model, maxCompletionTokens, systemPrompt, thinking, thinkingLevel, cachedContent, onCacheMissing, googleSearch = false, onGrounding = null, responseMimeType = "application/json" } = {}) {
    if (thinking === "disabled") throw geminiError("Gemini 接入不支持强制关闭思考。", "MODEL_THINKING_UNSUPPORTED");
    model ||= this.config.model;
    const url = modelUrl(model) + ":streamGenerateContent?alt=sse";
    let resolvedThinkingLevel = "";
    const requestedThinkingLevel = String(thinkingLevel ?? "").trim();
    if (requestedThinkingLevel) {
      try {
        resolvedThinkingLevel = normalizeGeminiThinkingLevel(requestedThinkingLevel, { model, strict: true });
      } catch (error) {
        throw geminiError(error.message, "MODEL_THINKING_UNSUPPORTED");
      }
    } else if (this.config.thinkingLevel) {
      resolvedThinkingLevel = normalizeGeminiThinkingLevel(this.config.thinkingLevel, { model, strict: false });
    }
    if (video?.filePath) {
      return this.withUploadedFile(video, (file) =>
        this.requestCompletion({
          prompt,
          frames,
          video: { fileUri: file.uri, mimeType: file.mimeType },
          model,
          maxCompletionTokens,
          systemPrompt,
          thinking,
          thinkingLevel: resolvedThinkingLevel,
          googleSearch,
          onGrounding,
          responseMimeType
        })
      );
    }
    const requestFrames = cachedContent ? frames.filter(frame => !frame.fileUri) : frames;
    const parts = hasVideoInput(video)
      ? [videoPart(video)]
      : requestFrames.some((frame) => frame?.label)
        ? requestFrames.flatMap((frame) => {
          const rawUrl = String(frame?.dataUrl || "");
          const kind = rawUrl.startsWith("data:video/") ? "video" : rawUrl.startsWith("data:audio/") ? "audio" : "image";
          const media = frame?.fileUri ? videoPart(frame) : mediaPart(rawUrl, kind);
          return frame?.label ? [{ text: String(frame.label) }, media] : [media];
        })
        : requestFrames.map((frame) => mediaPart(frame.dataUrl, "image"));
    parts.push({ text: prompt });
    const thinkingConfig = resolvedThinkingLevel
      ? { thinkingLevel: resolvedThinkingLevel, includeThoughts: true }
      : (isGemini4Model(model) ? { includeThoughts: true } : null);
    const generationConfig = {
      ...(responseMimeType ? { responseMimeType } : {}),
      maxOutputTokens: Math.min(maxCompletionTokens || this.config.maxCompletionTokens, this.config.maxCompletionTokens),
      ...(thinkingConfig ? { thinkingConfig } : {})
    };
    const body = JSON.stringify({
      ...(cachedContent ? { cachedContent } : { systemInstruction: { parts: [{ text: systemPrompt || SYSTEM_PROMPT }] } }),
      ...(googleSearch && !cachedContent ? { tools: [{ googleSearch: {} }] } : {}),
      contents: [{ role: "user", parts }],
      generationConfig
    });
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#requestOnce(url, body, model, { onGrounding });
      } catch (error) {
        if (cachedContent && [403, 404].includes(error.status) && /cached.?content|cached resource/i.test(error.raw || "")) {
          await onCacheMissing?.();
          return this.requestCompletion({ prompt, frames, video, model, maxCompletionTokens, systemPrompt, thinking, thinkingLevel, googleSearch, onGrounding, responseMimeType });
        }
        if (!(error instanceof ModelResponseError) || error.code !== "MODEL_HTTP_ERROR" || error.status !== 503) throw error;
        if (attempt === UNAVAILABLE_RETRY_DELAYS_MS.length) {
          error.automaticRetriesExhausted = true;
          error.message += `，自动重试 ${attempt} 次后仍不可用。`;
          throw error;
        }
        const delayMs = UNAVAILABLE_RETRY_DELAYS_MS[attempt];
        await beforeDurableProviderCall("gemini_503_backoff", delayMs);
        try {
          await timers.setTimeout(delayMs, undefined, { signal: currentDurableTaskContext()?.signal });
        } finally {
          throwIfDurableTaskAborted();
        }
      }
    }
  }

  async #requestOnce(url, body, model, { onGrounding = null } = {}) {
    const timeout = resolveStreamIdleTimeoutMs(this.config);
    await beforeDurableProviderCall("model_provider_call", timeout);
    const idle = createStreamIdleTimer(timeout);
    let stream;
    const groundingQueries = new Set();
    const groundingSources = new Map();
    const collectGrounding = (meta) => {
      if (!meta || typeof meta !== "object") return;
      for (const q of meta.webSearchQueries || []) {
        const text = String(q || "").trim();
        if (text) groundingQueries.add(text);
      }
      for (const item of meta.groundingChunks || []) {
        const web = item?.web;
        const uri = String(web?.uri || "").trim();
        if (!uri || groundingSources.has(uri)) continue;
        groundingSources.set(uri, {
          title: String(web?.title || "").trim().slice(0, 180) || uri,
          uri
        });
      }
    };
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": this.config.apiKey },
        body, signal: durableProviderAbortSignal(null, idle.signal), redirect: "error" });
      idle.touch();
      if (!response.ok) throw geminiError("Gemini 请求失败（" + response.status + "）", "MODEL_HTTP_ERROR", await response.text(), response.status);
      let lastHeartbeat = 0;
      stream = await readSseCompletion(response.body, {
        decodeEvent: (line) => decodeGeminiEvent(line, collectGrounding),
        onProgress: ({ contentLength, reasoningLength }) => {
          idle.touch();
          if (Date.now() - lastHeartbeat < 10_000) return;
          lastHeartbeat = Date.now();
          Promise.resolve(durableTaskHeartbeat({ streamedChars: contentLength, reasoningChars: reasoningLength })).catch(() => {});
        }
      });
    } catch (error) {
      recordModelUsage({ provider: "Gemini", model, usage: error.partialUsage });
      throwIfDurableTaskAborted();
      await afterDurableProviderCall("model_provider_response");
      if (idle.fired) throw streamIdleTimeoutError("Gemini", idle, error);
      if (error instanceof SseStreamDegenerateError) throw outputDegenerateError("Gemini", error);
      if (error instanceof ModelResponseError) throw error;
      if (error.partialChunks !== undefined || error.code === "MODEL_STREAM_INCOMPLETE" || error instanceof SyntaxError) {
        throw geminiError("Gemini 响应流不完整：" + error.message, "MODEL_STREAM_INCOMPLETE", error.partialRaw || error.raw);
      }
      throw error;
    } finally {
      idle.clear();
    }
    recordModelUsage({ provider: "Gemini", model, usage: stream.usage });
    await afterDurableProviderCall("model_provider_response");
    if (!["stop", "length", "content_filter"].includes(stream.finishReason)) {
      throw geminiError("Gemini 未正常完成生成：" + stream.finishReason, "MODEL_RESPONSE_INCOMPLETE", stream.raw);
    }
    const grounding = groundingQueries.size || groundingSources.size
      ? { webSearchQueries: [...groundingQueries], sources: [...groundingSources.values()] }
      : null;
    if (grounding && typeof onGrounding === "function") {
      try { onGrounding(grounding); } catch { /* 观测失败不得改变结果 */ }
    }
    return {
      providerName: "Gemini",
      model,
      content: stream.content,
      finishReason: stream.finishReason,
      requestId: stream.id,
      raw: stream.raw,
      usage: stream.usage,
      ...(grounding ? { grounding } : {})
    };
  }
}
