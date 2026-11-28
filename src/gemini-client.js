// Google AI Studio 原生 REST 协议。API Key 只放在发往 Google 的认证头里。
import timers from "node:timers/promises";
import { SYSTEM_PROMPT } from "./prompts.js";
import { ModelResponseError, assertCompletionNotContentFiltered, assertCompletionNotTruncated,
  outputDegenerateError, parseModelJson, parseStrictModelJson, streamIdleTimeoutError } from "./mimo-client.js";
import { readSseCompletion, SseStreamDegenerateError } from "./sse-stream.js";
import { createStreamIdleTimer, resolveStreamIdleTimeoutMs } from "./stream-idle-timeout.js";
import { beforeDurableProviderCall, afterDurableProviderCall, currentDurableTaskContext, durableProviderAbortSignal,
  durableTaskHeartbeat, throwIfDurableTaskAborted } from "./durable-task-context.js";
import { recordModelUsage } from "./token-usage.js";

const MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models/";
const UNAVAILABLE_RETRY_DELAYS_MS = [2000, 4000, 8000];
const FILTERED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT"]);
export const GEMINI_DEFAULT_MODEL = "gemini-3.8-flash";
export const GEMINI_INLINE_VIDEO_BYTES = 12 * 1024 * 1024;
export const GEMINI_FILE_API_MAX_BYTES = 2 * 1024 * 1024 * 1024;

function geminiError(message, code, raw = "", status = 0) {
  return new ModelResponseError(message, raw, status, { provider: "Gemini", code });
}

function modelUrl(model) {
  if (typeof model !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(model)) {
    throw geminiError("Gemini 型号应填写模型 ID，例如 gemini-3.8-flash。", "MODEL_NAME_INVALID");
  }
  return MODELS_URL + model;
}

function mediaPart(dataUrl, type) {
  const match = /^data:((?:image|video)\/[\w.+-]+);base64,([A-Za-z0-9+/]+=*)$/u.exec(dataUrl || "");
  if (!match || !match[1].startsWith(type + "/")) {
    throw geminiError("Gemini 媒体必须是对应类型的 base64 data URL。", "MODEL_MEDIA_INVALID");
  }
  return { inlineData: { mimeType: match[1], data: match[2] } };
}

function decodeGeminiEvent(line) {
  const chunk = JSON.parse(line);
  if (chunk.error) throw geminiError("Gemini 流返回错误：" + (chunk.error.message || chunk.error.status), "MODEL_HTTP_ERROR", line, Number(chunk.error.code) || 0);
  const candidate = chunk.candidates?.[0];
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
    total_tokens: counts.totalTokenCount
  };
  return { id: chunk.responseId, usage, choices: [{ finish_reason: finish, delta: {
    content: parts.filter((part) => !part.thought).map((part) => part.text || "").join(""),
    reasoning_content: parts.filter((part) => part.thought).map((part) => part.text || "").join("")
  } }] };
}

export class GeminiClient {
  constructor(config) {
    this.config = config;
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
    options.onResolvedMediaMode?.(options.video?.dataUrl ? "video" : options.frames?.length ? "frames" : "text");
    return value;
  }

  async requestCompletion({ prompt, frames = [], video = null, model, maxCompletionTokens, systemPrompt, thinking } = {}) {
    if (thinking === "disabled") throw geminiError("Gemini 接入不支持强制关闭思考。", "MODEL_THINKING_UNSUPPORTED");
    model ||= this.config.model;
    const url = modelUrl(model) + ":streamGenerateContent?alt=sse";
    const parts = video?.dataUrl ? [mediaPart(video.dataUrl, "video")] : frames.map((frame) => mediaPart(frame.dataUrl, "image"));
    parts.push({ text: prompt });
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt || SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json",
        maxOutputTokens: Math.min(maxCompletionTokens || this.config.maxCompletionTokens, this.config.maxCompletionTokens) }
    });
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.#requestOnce(url, body, model);
      } catch (error) {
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

  async #requestOnce(url, body, model) {
    const timeout = resolveStreamIdleTimeoutMs(this.config);
    await beforeDurableProviderCall("model_provider_call", timeout);
    const idle = createStreamIdleTimer(timeout);
    let stream;
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": this.config.apiKey },
        body, signal: durableProviderAbortSignal(null, idle.signal), redirect: "error" });
      idle.touch();
      if (!response.ok) throw geminiError("Gemini 请求失败（" + response.status + "）", "MODEL_HTTP_ERROR", await response.text(), response.status);
      let lastHeartbeat = 0;
      stream = await readSseCompletion(response.body, { decodeEvent: decodeGeminiEvent, onProgress: ({ contentLength, reasoningLength }) => {
        idle.touch();
        if (Date.now() - lastHeartbeat < 10_000) return;
        lastHeartbeat = Date.now();
        Promise.resolve(durableTaskHeartbeat({ streamedChars: contentLength, reasoningChars: reasoningLength })).catch(() => {});
      } });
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
    return { providerName: "Gemini", model, content: stream.content, finishReason: stream.finishReason,
      requestId: stream.id, raw: stream.raw, usage: stream.usage };
  }
}
