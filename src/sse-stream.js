// OpenAI 兼容 Server-Sent Events 的唯一一份解析实现。
//
// 存在理由（2026-09-05 实测）：非流式长请求会在约 306 秒被上游掐断。debug 侧车里
// kimi-k3 与 qwen3.8-max-0902 各两次，耗时 306503/306696/306704/306861ms，浮动仅
// 358ms，跨两个模型——是确定性的固定超时，不是网络抖动。四次全部零字节输出。
// 而成功调用最慢 234 秒，离这条悬崖只剩 72 秒余量，所以这是传输层问题而非模型问题。
// 流式让字节持续流动，不再有长静默窗口。
//
// 本模块只做解析，不决定错误语义：流不完整时抛 SseStreamIncompleteError，
// 由调用方包装成它自己的 provider 错误。这样解析可以脱离任何 client 单测。

import { createDegenerationWatch } from "./output-degeneration.js";

// raw 用于错误诊断（进 ModelResponseError 的 detail）。SSE 原文比等价的非流式响应体
// 大一个数量级（每几个字一个数据块），全留会撑爆内存与日志，因此保留头尾、掐掉中段。
const DEFAULT_MAX_RAW_CHARS = 200_000;

export class SseStreamIncompleteError extends Error {
  constructor(message, { raw = "", partialContent = "", partialLength = 0, partialUsage = null } = {}) {
    super(message);
    this.name = "SseStreamIncompleteError";
    this.code = "MODEL_STREAM_INCOMPLETE";
    this.raw = raw;
    // 只带长度不带正文：半截内容绝不能被当成可用结果传下去，留长度是为了诊断
    // 「断在哪里」。调用方需要正文时自己从 raw 里取。
    this.partialLength = partialLength || partialContent.length;
    this.partialUsage = partialUsage;
  }
}

// 输出陷入逐字重复（src/output-degeneration.js 判定）时由读取流程主动中断。
// 与流不完整一样只带长度不带正文：半截内容绝不能被当成可用结果。
export class SseStreamDegenerateError extends Error {
  constructor(message, { stream = "content", period = 0, repeats = 0, unit = "" } = {}) {
    super(message);
    this.name = "SseStreamDegenerateError";
    this.code = "MODEL_OUTPUT_DEGENERATE";
    this.stream = stream;
    this.period = period;
    this.repeats = repeats;
    this.unit = unit;
  }
}

// Claude 客户端（Anthropic 事件格式，由 SDK 解析）也用这两份：raw 的截断规则与复读中断的消息只写一处。
export function truncateRaw(raw, maxChars = DEFAULT_MAX_RAW_CHARS) {
  if (raw.length <= maxChars) return raw;
  const half = Math.floor(maxChars / 2);
  return `${raw.slice(0, half)}\n…[中段 ${raw.length - maxChars} 字符已省略]…\n${raw.slice(-half)}`;
}

const DEGENERATION_STREAM_LABELS = { content: "正文", reasoning: "推理" };

export function degenerationError(streamName, hit, { contentLength = 0, reasoningLength = 0 } = {}) {
  return new SseStreamDegenerateError(
    `输出陷入重复：${DEGENERATION_STREAM_LABELS[streamName]}最后 2000 字里一段 ${hit.period} 字符的内容连续出现 ${hit.repeats} 次`
      + `（「${hit.unit.slice(0, 40)}」），已在收到 ${contentLength} 字正文、${reasoningLength} 字推理时中断`,
    { stream: streamName, ...hit }
  );
}

/**
 * 把一条 OpenAI 兼容的 SSE 流读成与非流式等价的结果。
 *
 * @param {ReadableStream|AsyncIterable} body  Response.body
 * @param {object} options
 * @param {number} options.maxRawChars  raw 的保留上限
 * @param {(progress:{contentLength:number,reasoningLength:number,chunks:number})=>void} options.onProgress
 *        每收到一个数据块调用一次，用于 Durable Task 心跳。异常一律吞掉——
 *        观测不得改变传输结论。
 * @param {boolean} options.detectDegeneration
 *        正文与推理各自每新增一段就查一次是否陷入逐字重复，命中即中断连接并抛
 *        SseStreamDegenerateError。默认开启；关掉只给测试用。
 * @returns {Promise<{content,reasoningContent,finishReason,id,usage,raw,chunks}>}
 */
export async function readSseCompletion(body, { maxRawChars = DEFAULT_MAX_RAW_CHARS, onProgress = null, detectDegeneration = true, decodeEvent = null } = {}) {
  if (!body) throw new TypeError("readSseCompletion 需要可读的响应体");

  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let raw = "";
  let content = "";
  let reasoningContent = "";
  let finishReason = "";
  let id = "";
  let usage = null;
  let chunks = 0;
  let sawDone = false;
  const degeneration = detectDegeneration ? createDegenerationWatch() : null;
  const checkDegeneration = (streamName, text) => {
    const hit = degeneration?.check(streamName, text);
    if (!hit) return;
    throw degenerationError(streamName, hit, { contentLength: content.length, reasoningLength: reasoningContent.length });
  };

  const notify = () => {
    if (typeof onProgress !== "function") return;
    try {
      onProgress({ contentLength: content.length, reasoningLength: reasoningContent.length, chunks });
    } catch {
      // 观测失败不得改变传输结论
    }
  };

  let nativeData = [];
  const handleLine = (line) => {
    const trimmed = line.trim();
    // SSE 注释行（心跳）与事件名行都不承载数据
    if (decodeEvent) {
      // 原生 SSE 的一个事件可以含多行 data，由空行结束。
      if (trimmed.startsWith("data:")) nativeData.push(trimmed.slice(5).trimStart());
      else if (!trimmed && nativeData.length) {
        const payload = nativeData.join("\n");
        nativeData = [];
        handlePayload(payload);
      }
      return;
    }
    if (!trimmed || trimmed.startsWith(":") || /^(event|id|retry):/u.test(trimmed)) return;
    if (!trimmed.startsWith("data:")) return;

    handlePayload(trimmed.slice(5).trim());
  };

  const handlePayload = (payload) => {
    if (!payload) return;
    if (payload === "[DONE]" && !decodeEvent) {
      sawDone = true;
      return;
    }
    // [DONE] 之后的任何内容都不再改变结果
    if (sawDone) return;

    let event;
    try {
      event = decodeEvent ? decodeEvent(payload) : JSON.parse(payload);
    } catch (error) {
      if (decodeEvent) throw error;
      // 单个数据块不是 JSON 不足以判定整流失败：跳过它，让结束判定去裁决。
      return;
    }

    chunks += 1;
    if (!id && event?.id) id = String(event.id);
    if (event?.usage && typeof event.usage === "object") usage = event.usage;

    const choice = event?.choices?.[0];
    if (!choice) return;
    const delta = choice.delta || {};
    if (typeof delta.content === "string") content += delta.content;
    // 推理内容单独收集，绝不混进正文——否则会被当成 JSON 正文送进 validator
    if (typeof delta.reasoning_content === "string") reasoningContent += delta.reasoning_content;
    if (choice.finish_reason) finishReason = String(choice.finish_reason);
    // 正常结束的那一块不再检查：结果交给校验器，这里只拦还在往外吐的死循环。
    if (!finishReason) {
      if (typeof delta.content === "string" && delta.content) checkDegeneration("content", content);
      if (typeof delta.reasoning_content === "string" && delta.reasoning_content) checkDegeneration("reasoning", reasoningContent);
    }
  };

  const consume = (text) => {
    raw += text;
    buffer += text;
    let index = buffer.indexOf("\n");
    while (index !== -1) {
      handleLine(buffer.slice(0, index));
      buffer = buffer.slice(index + 1);
      index = buffer.indexOf("\n");
    }
    notify();
  };

  // 连接在读流途中被对端切断时，undici 抛 TypeError: terminated。此前这个异常
  // 直接上抛，已经收到的内容连同它一起丢掉——一次跑了近 600 秒才断的调用，
  // 那几百秒生成的字连条日志都没留下，无从判断是刚开始就断还是快写完了。
  // 这里把已收到的部分挂到异常上再抛，不改变「流不完整必须失败」的结论。
  const attachPartial = (error) => {
    if (error && typeof error === "object") {
      error.partialRaw = truncateRaw(raw, maxRawChars);
      error.partialContentLength = content.length;
      error.partialChunks = chunks;
      error.partialUsage = usage;
    }
    return error;
  };

  const reader = typeof body.getReader === "function" ? body.getReader() : null;
  try {
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // stream: true 是必须的：一个汉字的 UTF-8 字节可能被拆到两个数据块，
        // 对每块单独 decode 会产生乱码。
        consume(decoder.decode(value, { stream: true }));
      }
    } else {
      for await (const value of body) {
        consume(decoder.decode(value, { stream: true }));
      }
    }
    consume(decoder.decode());
  } catch (error) {
    // 死循环是我们主动叫停的：关掉底层连接，别让供应商继续往外吐、继续计费。
    if (error instanceof SseStreamDegenerateError || decodeEvent) {
      if (reader) await reader.cancel(error).catch(() => {});
      else if (typeof body.return === "function") await Promise.resolve(body.return()).catch(() => {});
    }
    throw attachPartial(error);
  }
  // 流结束时最后一行可能没有换行符
  if (buffer) {
    handleLine(buffer);
    buffer = "";
  }

  if (nativeData.length) handleLine("");

  const keptRaw = truncateRaw(raw, maxRawChars);

  // 结束判定：既没有 [DONE] 也没有任何 finish_reason，就是连接在中途断了。
  // 绝不把半截内容当成成功返回——半截 JSON 会被下游报成「JSON 格式错误」，
  // 把传输问题伪装成模型输出问题。
  if (!sawDone && !finishReason) {
    throw new SseStreamIncompleteError(
      `流式响应在收到结束标志前中断（已接收 ${content.length} 字，${chunks} 个数据块）`,
      { raw: keptRaw, partialLength: content.length, partialUsage: usage }
    );
  }

  return { content, reasoningContent, finishReason, id, usage, raw: keptRaw, chunks };
}
