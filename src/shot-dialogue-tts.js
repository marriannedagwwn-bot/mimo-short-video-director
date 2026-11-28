import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  ALL_REFERENCE_MEDIA_MAX_SECONDS,
  ALL_REFERENCE_MEDIA_MIN_SECONDS
} from "../public/all-reference-limits.js";
import { characterReferenceAudioClips } from "../public/character-reference-audio.js";

const execFileAsync = promisify(execFile);

export const TTS_PROVIDERS = Object.freeze(["MiniMax", "MiMo", "LocalTTS"]);

export const MINIMAX_TTS_DEFAULT_MODEL = "speech-2.8-hd";
export const MINIMAX_TTS_MODELS = Object.freeze([
  "speech-2.8-hd",
  "speech-2.8-turbo",
  "speech-02-hd",
  "speech-02-turbo"
]);
export const MINIMAX_TTS_VOICES = Object.freeze([
  { id: "female-shaonv", label: "少女音色（female-shaonv）" },
  { id: "female-yujie", label: "温柔御姐（female-yujie）" },
  { id: "female-tianmei", label: "甜美活泼（female-tianmei）" },
  { id: "female-chengshu", label: "成熟女声（female-chengshu）" },
  { id: "male-qn-qingse", label: "青涩青年男（male-qn-qingse）" },
  { id: "male-qn-jingying", label: "沉稳精英男（male-qn-jingying）" },
  { id: "male-qn-daxuesheng", label: "阳光大学生男（male-qn-daxuesheng）" },
  { id: "male-qn-badao", label: "低沉男声（male-qn-badao）" },
  { id: "audiobook_female_1", label: "旁白女声（audiobook_female_1）" },
  { id: "audiobook_male_1", label: "旁白男声（audiobook_male_1）" },
  { id: "English_expressive_narrator", label: "English Narrator" }
]);
export const MINIMAX_TTS_EMOTIONS = Object.freeze([
  "happy", "sad", "angry", "fearful", "disgusted", "surprised", "calm", "fluent", "whisper"
]);
const MINIMAX_VOICE_CLONE_MIN_SECONDS = 10;
const MINIMAX_VOICE_CLONE_MAX_SECONDS = 300;

export const MIMO_TTS_DEFAULT_MODEL = "mimo-v2.5-tts";
export const MIMO_TTS_VOICE_CLONE_MODEL = "mimo-v2.5-tts-voiceclone";
export const MIMO_TTS_MODELS = Object.freeze([
  "mimo-v2.5-tts",
  "mimo-v2.5-tts-voiceclone"
]);
export const MIMO_TTS_VOICES = Object.freeze([
  { id: "茉莉", label: "茉莉（温柔女声）" },
  { id: "冰糖", label: "冰糖（清脆萌系）" },
  { id: "苏打", label: "苏打（明快青年）" },
  { id: "白桦", label: "白桦（沉稳男声）" },
  { id: "Mia", label: "Mia（English Female）" },
  { id: "Chloe", label: "Chloe（English Bright）" },
  { id: "Milo", label: "Milo（English Male）" },
  { id: "Dean", label: "Dean（English Deep）" }
]);

const DEFAULT_HTTP_TIMEOUT_MS = 120_000;
const MIN_PADDED_SEGMENT_SECONDS = ALL_REFERENCE_MEDIA_MIN_SECONDS + 0.1;

const DELIVERY_EMOTION_RULES = Object.freeze([
  ["whisper", /轻声|低声|小声|耳语|悄悄|喃喃|窃窃|气音|whisper|hush/iu],
  ["angry", /愤怒|生气|怒吼|大怒|斥责|咬牙|暴怒|发火|喝斥|angry|furious/iu],
  ["sad", /悲伤|伤心|难过|委屈|哽咽|哭腔|低落|失落|哀伤|叹息|沮丧|sad|sorrow|cry/iu],
  ["fearful", /害怕|恐惧|呼痛|慌乱|慌张|紧张|颤抖|发抖|惊恐|吓|怕|fear|scared|panic/iu],
  ["surprised", /惊讶|惊叫|惊呼|吃惊|震惊|诧异|意外|惊奇|surprised|shocked/iu],
  ["disgusted", /厌恶|嫌弃|恶心|鄙夷|不屑|disgust/iu],
  ["happy", /豪爽|热情|赞许|犒赏|开心|高兴|欢欣|雀跃|兴奋|喜悦|笑|欢呼|爽朗|嘴馋|期待|欣慰|活泼|甜美|奶气|happy|cheerful|joy|excited|warm|bright/iu],
  ["calm", /平静|沉稳|冷静|柔和|从容|温和|安稳|淡定|认真|专注|坚定|关切|探询|calm|gentle|steady/iu]
]);

export function inferMiniMaxEmotionFromDelivery(deliveryText = "") {
  const text = clean(deliveryText);
  if (!text) return "";
  for (const [emotion, pattern] of DELIVERY_EMOTION_RULES) {
    if (pattern.test(text)) return emotion;
  }
  return "";
}

export function formatMiMoStyledText(text = "", styleTag = "") {
  const spoken = String(text ?? "");
  const cleanedTag = clean(styleTag).replace(/[<>]+/gu, "").replace(/[\r\n]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 120);
  if (!cleanedTag || /^\s*<style>/iu.test(spoken)) return spoken;
  return `<style>${cleanedTag}</style>${spoken}`;
}

function fallbackMoodFromTiming(timing = "") {
  const value = clean(timing);
  if (!value || /\d|秒|时说出|片段内/u.test(value)) return "";
  return value;
}

function parseClockTokenSeconds(token = "") {
  const match = String(token || "").trim().match(/^(\d{1,2}):(\d{1,2}(?:\.\d{1,3})?)$/u);
  if (!match) return Number.NaN;
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) return Number.NaN;
  return Math.round((minutes * 60 + seconds) * 1000) / 1000;
}

export function parseDialogueTimingCue(timing = "", { beatStartSeconds = 0, beatEndSeconds = 0 } = {}) {
  const raw = clean(timing);
  const baseStart = Number.isFinite(Number(beatStartSeconds)) && Number(beatStartSeconds) >= 0 ? Number(beatStartSeconds) : 0;
  const baseEnd = Number.isFinite(Number(beatEndSeconds)) && Number(beatEndSeconds) >= baseStart ? Number(beatEndSeconds) : 0;
  if (!raw || raw === "片段内") {
    return { startSeconds: baseStart, endSeconds: baseEnd, actionCue: "", hasExplicitTime: false };
  }

  let matchedText = "";
  let parsedStart = Number.NaN;
  let parsedEnd = baseEnd;

  // 1) 秒数区间：04-08秒 / 08~10s / 4.5–6.5秒（「秒」是非 ASCII 字符，后面常跟全角逗号，不能用 \b）
  const rangeSecMatch = raw.match(/(?:^|[\s，,；;])(\d{1,2}(?:\.\d{1,2})?)\s*[-~～—–]\s*(\d{1,2}(?:\.\d{1,2})?)\s*(?:秒|s(?![A-Za-z0-9_]))(?!(?:后|以后|之后))/iu);
  // 2) 分:秒 区间：00:04-00:08 / 00:08.000-00:10.000
  const rangeClockMatch = !rangeSecMatch
    ? raw.match(/(?:^|[\s，,；;])(\d{1,2}:\d{1,2}(?:\.\d{1,3})?)\s*[-~～—–]\s*(\d{1,2}:\d{1,2}(?:\.\d{1,3})?)/u)
    : null;
  // 3) 分:秒 单点：00:08.500 / At 00:04.000
  const singleClockMatch = (!rangeSecMatch && !rangeClockMatch)
    ? raw.match(/(?:^|[\s，,；;@]|at\s+)(\d{1,2}:\d{1,2}(?:\.\d{1,3})?)/iu)
    : null;
  // 4) 单点绝对秒数：第10秒 / 10秒 / 10.5s / at 10s（排除「3秒后」「过2秒」这类相对时长）
  const singleSecMatch = (!rangeSecMatch && !rangeClockMatch && !singleClockMatch)
    ? raw.match(/(?:^|[\s，,；;])(?:第\s*|at\s+)?(\d{1,2}(?:\.\d{1,2})?)\s*(?:秒|s(?![A-Za-z0-9_]))(?!(?:后|以后|之后))/iu)
    : null;

  if (rangeSecMatch && !/(?:过|再过|停留|约)\s*$/u.test(raw.slice(0, rangeSecMatch.index))) {
    matchedText = rangeSecMatch[0];
    parsedStart = Number(rangeSecMatch[1]);
    parsedEnd = Number(rangeSecMatch[2]);
  } else if (rangeClockMatch) {
    matchedText = rangeClockMatch[0];
    parsedStart = parseClockTokenSeconds(rangeClockMatch[1]);
    parsedEnd = parseClockTokenSeconds(rangeClockMatch[2]);
  } else if (singleClockMatch) {
    matchedText = singleClockMatch[0];
    parsedStart = parseClockTokenSeconds(singleClockMatch[1]);
  } else if (singleSecMatch && !/(?:过|再过|停留|约)\s*$/u.test(raw.slice(0, singleSecMatch.index))) {
    matchedText = singleSecMatch[0];
    parsedStart = Number(singleSecMatch[1]);
  }

  const inMediaBounds = Number.isFinite(parsedStart) && parsedStart >= 0 && parsedStart <= ALL_REFERENCE_MEDIA_MAX_SECONDS;
  const inBeatBounds = baseEnd <= baseStart
    || (parsedStart >= Math.max(0, baseStart - 0.5) && parsedStart <= baseEnd);
  const validStart = inMediaBounds && inBeatBounds;

  const remainder = (matchedText && validStart ? raw.replace(matchedText, " ") : raw)
    .replace(/^[，,、：:;；\s—–-]+|[，,、：:;；\s—–-]+$/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  const actionCue = remainder === "片段内" ? "" : remainder;

  if (!validStart) {
    return { startSeconds: baseStart, endSeconds: baseEnd, actionCue, hasExplicitTime: false };
  }
  const resolvedStart = Math.round(parsedStart * 1000) / 1000;
  const resolvedEnd = Number.isFinite(parsedEnd) && parsedEnd >= resolvedStart
    ? Math.round(parsedEnd * 1000) / 1000
    : baseEnd;
  return {
    startSeconds: resolvedStart,
    endSeconds: resolvedEnd,
    actionCue,
    hasExplicitTime: true
  };
}

export class ShotDialogueTtsError extends Error {
  constructor(message, { code = "SHOT_DIALOGUE_TTS_ERROR", httpStatus = 400, details = [], cause = undefined } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "ShotDialogueTtsError";
    this.code = code;
    this.httpStatus = httpStatus;
    this.details = Array.isArray(details) ? details : [];
  }
}

function clean(value = "") {
  return String(value ?? "").trim();
}

function miniMaxOrigin(env = process.env) {
  const candidates = [
    clean(env.MINIMAX_TTS_ENDPOINT),
    clean(env.MINIMAX_BASE_URL),
    clean(env.MINIMAX_VIDEO_ENDPOINT),
    "https://api.minimaxi.com"
  ];
  for (const item of candidates) {
    if (!item) continue;
    try {
      return new URL(item).origin;
    } catch {
      continue;
    }
  }
  return "https://api.minimaxi.com";
}

function miniMaxTtsEndpoint(env = process.env) {
  const explicit = clean(env.MINIMAX_TTS_ENDPOINT);
  if (explicit) return explicit;
  return `${miniMaxOrigin(env)}/v1/t2a_v2`;
}

function mimoChatCompletionsEndpoint(env = process.env) {
  const base = clean(env.MIMO_BASE_URL) || "https://api.xiaomimimo.com/v1";
  const trimmed = base.replace(/\/+$/u, "");
  return trimmed.endsWith("/chat/completions") ? trimmed : `${trimmed}/chat/completions`;
}

export function normalizeTtsProvider(value = "") {
  const key = clean(value).toLowerCase();
  if (["minimax", "minimaxi", "h3", "speech"].includes(key)) return "MiniMax";
  if (["mimo", "xiaomi", "xiaomimimo"].includes(key)) return "MiMo";
  if (["local", "localtts", "local-tts", "local_tts"].includes(key)) return "LocalTTS";
  return "";
}

export function ttsProviderCatalog(env = process.env) {
  const miniMaxKey = clean(env.MINIMAX_API_KEY);
  const mimoKey = clean(env.MIMO_API_KEY);
  const localUrl = clean(env.LOCAL_TTS_URL);
  const localCommand = clean(env.LOCAL_TTS_COMMAND);
  return {
    MiniMax: {
      provider: "MiniMax",
      label: "MiniMax Speech（去电音云端合成）",
      configured: Boolean(miniMaxKey),
      endpoint: miniMaxTtsEndpoint(env),
      defaultModel: clean(env.MINIMAX_TTS_MODEL) || MINIMAX_TTS_DEFAULT_MODEL,
      models: [...MINIMAX_TTS_MODELS],
      voices: [...MINIMAX_TTS_VOICES],
      defaultVoice: clean(env.MINIMAX_TTS_VOICE) || MINIMAX_TTS_VOICES[0].id,
      voiceCloneSupported: true,
      voiceCloneMinSeconds: MINIMAX_VOICE_CLONE_MIN_SECONDS,
      reason: miniMaxKey ? "" : "未配置 MINIMAX_API_KEY"
    },
    MiMo: {
      provider: "MiMo",
      label: "MiMo TTS（支持短样音即时克隆）",
      configured: Boolean(mimoKey),
      endpoint: mimoChatCompletionsEndpoint(env),
      defaultModel: clean(env.MIMO_TTS_MODEL) || MIMO_TTS_DEFAULT_MODEL,
      models: [...MIMO_TTS_MODELS],
      voices: [...MIMO_TTS_VOICES],
      defaultVoice: clean(env.MIMO_TTS_VOICE) || MIMO_TTS_VOICES[0].id,
      voiceCloneSupported: true,
      voiceCloneMinSeconds: 1,
      reason: mimoKey ? "" : "未配置 MIMO_API_KEY"
    },
    LocalTTS: {
      provider: "LocalTTS",
      label: "本地 TTS（自定义 HTTP / CLI）",
      configured: Boolean(localUrl || localCommand),
      endpoint: localUrl || (localCommand ? "local-command" : ""),
      defaultModel: clean(env.LOCAL_TTS_MODEL) || "local-tts",
      models: [clean(env.LOCAL_TTS_MODEL) || "local-tts"],
      voices: [{ id: clean(env.LOCAL_TTS_VOICE) || "default", label: clean(env.LOCAL_TTS_VOICE) || "默认音色" }],
      defaultVoice: clean(env.LOCAL_TTS_VOICE) || "default",
      voiceCloneSupported: true,
      voiceCloneMinSeconds: 1,
      reason: (localUrl || localCommand) ? "" : "未配置 LOCAL_TTS_URL 或 LOCAL_TTS_COMMAND"
    }
  };
}

function parseAudioDataUrl(dataUrl) {
  const match = String(dataUrl || "").trim().match(/^data:(audio\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/iu);
  if (!match) return null;
  const mimeType = match[1].toLowerCase();
  const buffer = Buffer.from(match[2].replace(/\s+/gu, ""), "base64");
  if (!buffer.length) return null;
  const ext = mimeType.includes("wav") ? "wav"
    : mimeType.includes("mpeg") || mimeType.includes("mp3") ? "mp3"
      : mimeType.includes("m4a") || mimeType.includes("mp4") ? "m4a"
        : mimeType.includes("ogg") ? "ogg"
          : "bin";
  return { mimeType, buffer, ext };
}

function normalizeSpeed(value, fallback = 1.0) {
  if (value === undefined || value === null || value === "") return fallback;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0.5 || num > 2.0) {
    throw new ShotDialogueTtsError(`语速必须在 0.5–2.0 之间，当前为「${String(value)}」。`, {
      code: "TTS_SPEED_INVALID",
      httpStatus: 400
    });
  }
  return Math.round(num * 100) / 100;
}

export function splitCommandArgs(commandText) {
  const tokens = [];
  let current = "";
  let quote = "";
  let escaped = false;
  for (const ch of String(commandText || "").trim()) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = "";
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/u.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (escaped || quote) {
    throw new ShotDialogueTtsError("LOCAL_TTS_COMMAND 引号或转义不闭合。", { code: "LOCAL_TTS_COMMAND_INVALID", httpStatus: 500 });
  }
  if (current) tokens.push(current);
  return tokens;
}

export async function probeAudioDurationSeconds(buffer, { ext = "wav", execFileImpl = execFileAsync } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new ShotDialogueTtsError("音频数据为空，无法探测时长。", { code: "TTS_AUDIO_EMPTY", httpStatus: 502 });
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tts-probe-"));
  const filePath = path.join(tmpDir, `sample.${ext}`);
  try {
    await fs.writeFile(filePath, buffer);
    const { stdout } = await execFileImpl("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,duration",
      "-of", "json",
      filePath
    ], {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      killSignal: "SIGKILL"
    });
    const parsed = JSON.parse(String(stdout || "{}"));
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
    const audioStream = streams.find((s) => s?.codec_type === "audio");
    const duration = Number(audioStream?.duration) || Number(parsed.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new ShotDialogueTtsError("ffprobe 未能读出有效音频时长。", { code: "TTS_AUDIO_PROBE_INVALID", httpStatus: 502 });
    }
    return Math.round(duration * 1000) / 1000;
  } catch (error) {
    if (error instanceof ShotDialogueTtsError) throw error;
    throw new ShotDialogueTtsError(`音频 ffprobe 探测失败：${error?.message || error}`, {
      code: "TTS_AUDIO_PROBE_FAILED",
      httpStatus: 502,
      cause: error
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function normalizeWavBuffer(buffer, { ext = "bin", padToSeconds = 0, execFileImpl = execFileAsync } = {}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tts-norm-"));
  const inPath = path.join(tmpDir, `in.${ext}`);
  const outPath = path.join(tmpDir, "out.wav");
  try {
    await fs.writeFile(inPath, buffer);
    const args = [
      "-y", "-v", "error",
      "-i", inPath,
      ...(padToSeconds > 0 ? ["-af", `apad=whole_dur=${padToSeconds}`] : []),
      "-ar", "32000",
      "-ac", "1",
      "-c:a", "pcm_s16le",
      outPath
    ];
    await execFileImpl("ffmpeg", args, {
      timeout: 60_000,
      maxBuffer: 2 * 1024 * 1024,
      killSignal: "SIGKILL"
    });
    return await fs.readFile(outPath);
  } catch (error) {
    throw new ShotDialogueTtsError(`ffmpeg 规范化语音 WAV 失败：${error?.message || error}`, {
      code: "TTS_FFMPEG_FAILED",
      httpStatus: 502,
      cause: error
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function assembleDialogueTimelineWav(segments, { targetDurationSeconds = MIN_PADDED_SEGMENT_SECONDS, execFileImpl = execFileAsync } = {}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "tts-mix-"));
  const outPath = path.join(tmpDir, "timeline.wav");
  try {
    const inputs = [];
    const filters = [];
    const mixInputs = [];
    for (const [index, segment] of segments.entries()) {
      const segPath = path.join(tmpDir, `seg-${index}.${segment.ext || "wav"}`);
      await fs.writeFile(segPath, segment.buffer);
      inputs.push("-i", segPath);
      const delayMs = Math.max(0, Math.round(Number(segment.actualStartSeconds || 0) * 1000));
      const padLabel = `a${index}`;
      const chain = delayMs > 0
        ? `[${index}:a]aresample=32000,aformat=sample_fmts=s16:channel_layouts=mono,adelay=${delayMs}:all=1[${padLabel}]`
        : `[${index}:a]aresample=32000,aformat=sample_fmts=s16:channel_layouts=mono[${padLabel}]`;
      filters.push(chain);
      mixInputs.push(`[${padLabel}]`);
    }
    const maxEndSeconds = Math.max(...segments.map((s) => Number(s.actualEndSeconds || 0)), 0);
    const desiredDuration = Math.max(MIN_PADDED_SEGMENT_SECONDS, Number(targetDurationSeconds) || 0);
    const minPad = maxEndSeconds < desiredDuration ? `,apad=whole_dur=${desiredDuration}` : "";
    const filterComplex = segments.length === 1
      ? `${filters[0]};[a0]anull${minPad}[out]`
      : `${filters.join(";")};${mixInputs.join("")}amix=inputs=${segments.length}:duration=longest:normalize=0${minPad}[out]`;
    await execFileImpl("ffmpeg", [
      "-y", "-v", "error",
      ...inputs,
      "-filter_complex", filterComplex,
      "-map", "[out]",
      "-ar", "32000",
      "-ac", "1",
      "-c:a", "pcm_s16le",
      outPath
    ], {
      timeout: 60_000,
      maxBuffer: 2 * 1024 * 1024,
      killSignal: "SIGKILL"
    });
    return await fs.readFile(outPath);
  } catch (error) {
    throw new ShotDialogueTtsError(`ffmpeg 合成对白时间轴失败：${error?.message || error}`, {
      code: "TTS_TIMELINE_ASSEMBLE_FAILED",
      httpStatus: 502,
      cause: error
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function fetchJsonWithTimeout(fetchImpl, url, init, label) {
  let response;
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS) });
  } catch (error) {
    throw new ShotDialogueTtsError(`${label}网络请求失败：${error?.message || error}`, {
      code: "TTS_TRANSPORT_FAILED",
      httpStatus: 502,
      cause: error
    });
  }
  const raw = await response.text();
  let parsed = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const err = new ShotDialogueTtsError(`${label}失败（HTTP ${response.status}）：${(parsed?.base_resp?.status_msg || parsed?.error?.message || raw).slice(0, 600)}`, {
      code: "TTS_PROVIDER_HTTP_ERROR",
      httpStatus: response.status >= 400 && response.status < 500 ? response.status : 502
    });
    err.providerStatusCode = Number(parsed?.base_resp?.status_code) || 0;
    throw err;
  }
  if (!parsed || typeof parsed !== "object") {
    throw new ShotDialogueTtsError(`${label}返回了非 JSON 响应。`, { code: "TTS_RESPONSE_INVALID", httpStatus: 502 });
  }
  return parsed;
}

const miniMaxClonedVoiceCache = new Map();

export function clearMiniMaxClonedVoiceCache() {
  miniMaxClonedVoiceCache.clear();
}

function miniMaxVoiceCloneCacheKey(origin, apiKey, audioDigest) {
  const keyDigest = createHash("sha256").update(String(apiKey || "")).digest("hex").slice(0, 12);
  return `${origin}|${keyDigest}|${audioDigest}`;
}

async function cloneMiniMaxVoice({
  origin, apiKey, model, referenceAudioDataUrl, sampleDurationSeconds, fetchImpl, execFileImpl, bypassCache = false
}) {
  const parsedAudio = parseAudioDataUrl(referenceAudioDataUrl);
  if (!parsedAudio) {
    throw new ShotDialogueTtsError("角色样音不是有效的 audio data URL，无法执行 MiniMax 音色克隆。", {
      code: "TTS_VOICE_CLONE_AUDIO_INVALID",
      httpStatus: 400
    });
  }
  const duration = Number(sampleDurationSeconds) || await probeAudioDurationSeconds(parsedAudio.buffer, {
    ext: parsedAudio.ext,
    execFileImpl
  });
  if (duration < MINIMAX_VOICE_CLONE_MIN_SECONDS || duration > MINIMAX_VOICE_CLONE_MAX_SECONDS) {
    throw new ShotDialogueTtsError(
      `MiniMax 音色克隆要求参考样音时长在 ${MINIMAX_VOICE_CLONE_MIN_SECONDS}–${MINIMAX_VOICE_CLONE_MAX_SECONDS} 秒之间（当前 ${duration.toFixed(2)} 秒）；短样音请切换为「MiMo TTS」（支持短样音直接克隆），或取消勾选自动克隆改用预设音色。`,
      { code: "TTS_VOICE_CLONE_SAMPLE_DURATION_INVALID", httpStatus: 400 }
    );
  }
  const audioDigest = createHash("sha256").update(parsedAudio.buffer).digest("hex").slice(0, 16);
  const cacheKey = miniMaxVoiceCloneCacheKey(origin, apiKey, audioDigest);
  const customVoiceId = `mimo_vc_${audioDigest}`;
  if (!bypassCache && miniMaxClonedVoiceCache.has(cacheKey)) {
    return { voiceId: miniMaxClonedVoiceCache.get(cacheKey), cacheKey, fromCache: true };
  }

  const form = new FormData();
  form.append("purpose", "voice_clone");
  form.append("file", new Blob([parsedAudio.buffer], { type: parsedAudio.mimeType }), `voice-sample.${parsedAudio.ext}`);
  const uploaded = await fetchJsonWithTimeout(fetchImpl, `${origin}/v1/files/upload`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}` },
    body: form
  }, "MiniMax 上传音色克隆样音");
  const fileId = uploaded?.file?.file_id;
  if (!fileId) {
    throw new ShotDialogueTtsError("MiniMax 上传音色克隆样音未返回 file.file_id。", { code: "TTS_VOICE_CLONE_UPLOAD_FAILED", httpStatus: 502 });
  }
  let cloned;
  try {
    cloned = await fetchJsonWithTimeout(fetchImpl, `${origin}/v1/voice_clone`, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ file_id: fileId, voice_id: customVoiceId, model })
    }, "MiniMax 创建克隆音色");
  } catch (error) {
    // 2039 = voice clone voice id duplicate：同账号已用同一份内容哈希注册过该音色 ID，直接复用。
    if (Number(error?.providerStatusCode) === 2039) {
      miniMaxClonedVoiceCache.set(cacheKey, customVoiceId);
      return { voiceId: customVoiceId, cacheKey, fromCache: false };
    }
    throw error;
  }
  const statusCode = Number(cloned?.base_resp?.status_code);
  if (cloned?.base_resp && statusCode !== 0 && statusCode !== 2039) {
    throw new ShotDialogueTtsError(
      `MiniMax 创建克隆音色失败（${cloned.base_resp.status_code}）：${cloned.base_resp.status_msg || ""}`,
      { code: "TTS_VOICE_CLONE_FAILED", httpStatus: 502 }
    );
  }
  miniMaxClonedVoiceCache.set(cacheKey, customVoiceId);
  return { voiceId: customVoiceId, cacheKey, fromCache: false };
}

async function synthesizeMiniMax({
  text, model, voice, speed, emotion, stylePrompt = "", delivery = "", referenceAudioDataUrl, sampleDurationSeconds, useVoiceClone, env, fetchImpl, execFileImpl
}) {
  const apiKey = clean(env.MINIMAX_API_KEY);
  if (!apiKey) throw new ShotDialogueTtsError("未配置 MINIMAX_API_KEY，无法调用 MiniMax Speech。", { code: "TTS_AUTH_MISSING", httpStatus: 400 });
  const chosenModel = clean(model) || clean(env.MINIMAX_TTS_MODEL) || MINIMAX_TTS_DEFAULT_MODEL;
  if (!MINIMAX_TTS_MODELS.includes(chosenModel)) {
    throw new ShotDialogueTtsError(`不支持的 MiniMax Speech 模型「${chosenModel}」，仅支持 ${MINIMAX_TTS_MODELS.join(" / ")}。`, {
      code: "TTS_MODEL_UNSUPPORTED",
      httpStatus: 400
    });
  }
  const origin = miniMaxOrigin(env);
  let voiceId = clean(voice) || clean(env.MINIMAX_TTS_VOICE) || MINIMAX_TTS_VOICES[0].id;
  let clonedVoiceUsed = false;
  let cloneInfo = null;
  if (useVoiceClone && referenceAudioDataUrl) {
    cloneInfo = await cloneMiniMaxVoice({
      origin, apiKey, model: chosenModel, referenceAudioDataUrl, sampleDurationSeconds, fetchImpl, execFileImpl
    });
    voiceId = cloneInfo.voiceId;
    clonedVoiceUsed = true;
  }
  const normalizedEmotion = clean(emotion).toLowerCase();
  if (normalizedEmotion && !MINIMAX_TTS_EMOTIONS.includes(normalizedEmotion)) {
    throw new ShotDialogueTtsError(`不支持的 MiniMax Speech 情绪「${emotion}」，可选 ${MINIMAX_TTS_EMOTIONS.join(" / ")}。`, {
      code: "TTS_EMOTION_UNSUPPORTED",
      httpStatus: 400
    });
  }
  const inferredEmotion = normalizedEmotion ? "" : inferMiniMaxEmotionFromDelivery(clean(delivery) || clean(stylePrompt));
  const effectiveEmotion = normalizedEmotion || inferredEmotion;
  const endpoint = miniMaxTtsEndpoint(env);
  const requestT2a = (activeVoiceId) => fetchJsonWithTimeout(fetchImpl, endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: chosenModel,
      text,
      stream: false,
      output_format: "hex",
      voice_setting: {
        voice_id: activeVoiceId,
        speed,
        vol: 1.0,
        pitch: 0,
        ...(effectiveEmotion ? { emotion: effectiveEmotion } : {})
      },
      audio_setting: {
        sample_rate: 32000,
        bitrate: 128000,
        format: "wav",
        channel: 1
      }
    })
  }, "MiniMax Speech 语音合成");

  let data = await requestT2a(voiceId);
  if (data?.base_resp && Number(data.base_resp.status_code) !== 0 && cloneInfo?.fromCache) {
    miniMaxClonedVoiceCache.delete(cloneInfo.cacheKey);
    cloneInfo = await cloneMiniMaxVoice({
      origin, apiKey, model: chosenModel, referenceAudioDataUrl, sampleDurationSeconds, fetchImpl, execFileImpl, bypassCache: true
    });
    voiceId = cloneInfo.voiceId;
    data = await requestT2a(voiceId);
  }
  if (data?.base_resp && Number(data.base_resp.status_code) !== 0) {
    throw new ShotDialogueTtsError(
      `MiniMax Speech 合成失败（${data.base_resp.status_code}）：${data.base_resp.status_msg || ""}`,
      { code: "TTS_PROVIDER_ERROR", httpStatus: 502 }
    );
  }
  const rawAudio = clean(data?.data?.audio);
  if (!rawAudio) {
    throw new ShotDialogueTtsError("MiniMax Speech 响应中没有返回 data.audio。", { code: "TTS_AUDIO_MISSING", httpStatus: 502 });
  }
  let buffer;
  if (/^https?:\/\//iu.test(rawAudio)) {
    const audioRes = await fetchImpl(rawAudio, { signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS) });
    if (!audioRes.ok) throw new ShotDialogueTtsError(`下载 MiniMax Speech 音频失败 HTTP ${audioRes.status}`, { code: "TTS_AUDIO_DOWNLOAD_FAILED", httpStatus: 502 });
    buffer = Buffer.from(await audioRes.arrayBuffer());
  } else if (/^data:audio\//iu.test(rawAudio)) {
    const parsed = parseAudioDataUrl(rawAudio);
    if (!parsed) throw new ShotDialogueTtsError("MiniMax Speech 返回的 audio data URL 无效。", { code: "TTS_AUDIO_INVALID", httpStatus: 502 });
    buffer = parsed.buffer;
  } else if (/^[0-9a-f]+$/iu.test(rawAudio) && rawAudio.length % 2 === 0) {
    buffer = Buffer.from(rawAudio, "hex");
  } else {
    buffer = Buffer.from(rawAudio, "base64");
  }
  if (!buffer.length) throw new ShotDialogueTtsError("MiniMax Speech 解码后音频为空。", { code: "TTS_AUDIO_EMPTY", httpStatus: 502 });
  return {
    provider: "MiniMax",
    model: chosenModel,
    voiceId,
    emotion: effectiveEmotion,
    clonedVoiceUsed,
    buffer,
    ext: "wav",
    mimeType: "audio/wav"
  };
}

async function synthesizeMiMo({
  text, model, voice, speed, emotion, stylePrompt, delivery = "", actionCue = "", speaker = "", characterPersona = "", referenceAudioDataUrl, useVoiceClone, env, fetchImpl
}) {
  const apiKey = clean(env.MIMO_API_KEY);
  if (!apiKey) throw new ShotDialogueTtsError("未配置 MIMO_API_KEY，无法调用 MiMo TTS。", { code: "TTS_AUTH_MISSING", httpStatus: 400 });
  const cloneActive = Boolean(useVoiceClone && referenceAudioDataUrl);
  const chosenModel = cloneActive
    ? MIMO_TTS_VOICE_CLONE_MODEL
    : (clean(model) || clean(env.MIMO_TTS_MODEL) || MIMO_TTS_DEFAULT_MODEL);
  if (!MIMO_TTS_MODELS.includes(chosenModel)) {
    throw new ShotDialogueTtsError(`不支持的 MiMo TTS 模型「${chosenModel}」，仅支持 ${MIMO_TTS_MODELS.join(" / ")}。`, {
      code: "TTS_MODEL_UNSUPPORTED",
      httpStatus: 400
    });
  }
  if (cloneActive && !parseAudioDataUrl(referenceAudioDataUrl)) {
    throw new ShotDialogueTtsError("角色样音不是有效的 audio data URL，无法传入 MiMo 音色克隆。", {
      code: "TTS_VOICE_CLONE_AUDIO_INVALID",
      httpStatus: 400
    });
  }
  const effectiveDelivery = clean(delivery) || clean(stylePrompt);
  const styledText = formatMiMoStyledText(text, effectiveDelivery);
  const roleDesc = clean(speaker)
    ? `角色「${clean(speaker)}」${clean(characterPersona) ? `（${clean(characterPersona)}）` : ""}`
    : "";
  const cleanedActionCue = clean(actionCue);
  const actionCueLine = cleanedActionCue && !effectiveDelivery.includes(cleanedActionCue)
    ? `说话情境：${cleanedActionCue}`
    : "";
  const styleParts = [
    roleDesc,
    effectiveDelivery ? `请严格用以下语气与情绪演绎：${effectiveDelivery}` : "",
    actionCueLine,
    clean(emotion) ? `情绪：${clean(emotion)}` : "",
    speed !== 1.0 ? `语速约 ${speed} 倍` : ""
  ].filter(Boolean);
  const userInstruction = styleParts.join("；") || (cloneActive ? "" : "自然清晰地朗读台词，咬字干净流畅。");
  const voiceValue = cloneActive
    ? referenceAudioDataUrl
    : (clean(voice) || clean(env.MIMO_TTS_VOICE) || MIMO_TTS_VOICES[0].id);

  const body = {
    model: chosenModel,
    messages: [
      { role: "user", content: userInstruction },
      { role: "assistant", content: styledText }
    ],
    audio: {
      format: "wav",
      voice: voiceValue
    }
  };
  const data = await fetchJsonWithTimeout(fetchImpl, mimoChatCompletionsEndpoint(env), {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify(body)
  }, "MiMo TTS 语音合成");
  const encoded = clean(data?.choices?.[0]?.message?.audio?.data);
  if (!encoded) {
    throw new ShotDialogueTtsError("MiMo TTS 响应中未包含 choices[0].message.audio.data。", {
      code: "TTS_AUDIO_MISSING",
      httpStatus: 502
    });
  }
  const buffer = Buffer.from(encoded, "base64");
  if (!buffer.length) throw new ShotDialogueTtsError("MiMo TTS 解码后音频为空。", { code: "TTS_AUDIO_EMPTY", httpStatus: 502 });
  return {
    provider: "MiMo",
    model: chosenModel,
    voiceId: cloneActive ? "voice_clone_sample" : voiceValue,
    emotion: clean(emotion),
    styleTag: effectiveDelivery,
    clonedVoiceUsed: cloneActive,
    buffer,
    ext: "wav",
    mimeType: "audio/wav"
  };
}

async function synthesizeLocalTts({
  text, model, voice, speed, emotion, stylePrompt, delivery = "", actionCue = "", speaker = "", characterPersona = "", referenceAudioDataUrl, useVoiceClone, env, fetchImpl, execFileImpl
}) {
  const localUrl = clean(env.LOCAL_TTS_URL);
  const localCommand = clean(env.LOCAL_TTS_COMMAND);
  if (!localUrl && !localCommand) {
    throw new ShotDialogueTtsError("未配置本地 TTS：请在 .env 中设置 LOCAL_TTS_URL 或 LOCAL_TTS_COMMAND。", {
      code: "TTS_AUTH_MISSING",
      httpStatus: 400
    });
  }
  const effectiveDelivery = clean(delivery) || clean(stylePrompt);
  const payload = {
    model: clean(model) || clean(env.LOCAL_TTS_MODEL) || "local-tts",
    text,
    voice: clean(voice) || clean(env.LOCAL_TTS_VOICE) || "default",
    speed,
    emotion: clean(emotion),
    delivery: effectiveDelivery,
    stylePrompt: effectiveDelivery,
    ...(clean(actionCue) ? { actionCue: clean(actionCue) } : {}),
    ...(clean(speaker) ? { speaker: clean(speaker) } : {}),
    ...(clean(characterPersona) ? { characterPersona: clean(characterPersona) } : {}),
    format: "wav",
    ...(useVoiceClone && referenceAudioDataUrl ? { referenceAudioDataUrl } : {})
  };
  if (localUrl) {
    let response;
    try {
      const headers = { "content-type": "application/json" };
      const apiKey = clean(env.LOCAL_TTS_API_KEY);
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      response = await fetchImpl(localUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(DEFAULT_HTTP_TIMEOUT_MS)
      });
    } catch (error) {
      throw new ShotDialogueTtsError(`本地 TTS HTTP 请求失败：${error?.message || error}`, {
        code: "TTS_TRANSPORT_FAILED",
        httpStatus: 502,
        cause: error
      });
    }
    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    const rawBuffer = Buffer.from(await response.arrayBuffer());
    if (!response.ok) {
      throw new ShotDialogueTtsError(`本地 TTS 返回 HTTP ${response.status}：${rawBuffer.toString("utf8").slice(0, 500)}`, {
        code: "TTS_PROVIDER_HTTP_ERROR",
        httpStatus: response.status >= 400 && response.status < 500 ? response.status : 502
      });
    }
    if (contentType.includes("json")) {
      const json = JSON.parse(rawBuffer.toString("utf8") || "{}");
      const b64 = clean(json.audioBase64 || json.audio_base64 || json?.data?.audio);
      if (!b64) throw new ShotDialogueTtsError("本地 TTS JSON 响应未返回音频字段。", { code: "TTS_AUDIO_MISSING", httpStatus: 502 });
      const parsed = /^data:audio\//iu.test(b64) ? parseAudioDataUrl(b64) : { buffer: Buffer.from(b64, "base64"), ext: "wav", mimeType: "audio/wav" };
      if (!parsed?.buffer?.length) throw new ShotDialogueTtsError("本地 TTS 返回音频为空。", { code: "TTS_AUDIO_EMPTY", httpStatus: 502 });
      return {
        provider: "LocalTTS",
        model: payload.model,
        voiceId: payload.voice,
        clonedVoiceUsed: Boolean(useVoiceClone && referenceAudioDataUrl),
        buffer: parsed.buffer,
        ext: parsed.ext,
        mimeType: parsed.mimeType
      };
    }
    if (!rawBuffer.length) throw new ShotDialogueTtsError("本地 TTS 返回音频为空。", { code: "TTS_AUDIO_EMPTY", httpStatus: 502 });
    const ext = contentType.includes("mp3") || contentType.includes("mpeg") ? "mp3" : "wav";
    return {
      provider: "LocalTTS",
      model: payload.model,
      voiceId: payload.voice,
      clonedVoiceUsed: Boolean(useVoiceClone && referenceAudioDataUrl),
      buffer: rawBuffer,
      ext,
      mimeType: ext === "mp3" ? "audio/mp3" : "audio/wav"
    };
  }

  const tokens = splitCommandArgs(localCommand);
  if (!tokens.length) throw new ShotDialogueTtsError("LOCAL_TTS_COMMAND 为空。", { code: "LOCAL_TTS_COMMAND_INVALID", httpStatus: 500 });
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "local-tts-cmd-"));
  const inputJson = path.join(tmpDir, "input.json");
  const outputWav = path.join(tmpDir, "output.wav");
  try {
    await fs.writeFile(inputJson, JSON.stringify(payload, null, 2));
    const [bin, ...rawArgs] = tokens;
    let usedPlaceholder = false;
    const args = rawArgs.map((arg) => {
      if (arg.includes("{inputJson}") || arg.includes("{outputWav}")) usedPlaceholder = true;
      return arg.replaceAll("{inputJson}", inputJson).replaceAll("{outputWav}", outputWav);
    });
    if (!usedPlaceholder) args.push("--input", inputJson, "--output", outputWav);
    await execFileImpl(bin, args, { timeout: DEFAULT_HTTP_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024, killSignal: "SIGKILL" });
    const buffer = await fs.readFile(outputWav);
    if (!buffer.length) throw new ShotDialogueTtsError("LOCAL_TTS_COMMAND 未写入有效音频文件。", { code: "TTS_AUDIO_EMPTY", httpStatus: 502 });
    return {
      provider: "LocalTTS",
      model: payload.model,
      voiceId: payload.voice,
      clonedVoiceUsed: Boolean(useVoiceClone && referenceAudioDataUrl),
      buffer,
      ext: "wav",
      mimeType: "audio/wav"
    };
  } catch (error) {
    if (error instanceof ShotDialogueTtsError) throw error;
    throw new ShotDialogueTtsError(`LOCAL_TTS_COMMAND 执行失败：${error?.message || error}`, {
      code: "TTS_LOCAL_COMMAND_FAILED",
      httpStatus: 502,
      cause: error
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function synthesizeSpeechSegment({
  provider = "MiniMax",
  model = "",
  text = "",
  voice = "",
  emotion = "",
  speed = 1.0,
  stylePrompt = "",
  delivery = "",
  actionCue = "",
  speaker = "",
  characterPersona = "",
  referenceAudioDataUrl = "",
  sampleDurationSeconds = 0,
  useVoiceClone = false,
  env = process.env,
  fetchImpl = globalThis.fetch,
  execFileImpl = execFileAsync
} = {}) {
  const normalizedProvider = normalizeTtsProvider(provider || "MiniMax");
  if (!normalizedProvider) {
    throw new ShotDialogueTtsError(`不支持的 TTS 供应商「${provider}」，仅支持 ${TTS_PROVIDERS.join(" / ")}。`, {
      code: "TTS_PROVIDER_UNSUPPORTED",
      httpStatus: 400
    });
  }
  const spokenText = clean(text);
  if (!spokenText) {
    throw new ShotDialogueTtsError("要合成的对白文本不能为空。", { code: "TTS_TEXT_EMPTY", httpStatus: 400 });
  }
  const validatedSpeed = normalizeSpeed(speed, 1.0);
  if (normalizedProvider === "MiniMax") {
    return synthesizeMiniMax({
      text: spokenText, model, voice, speed: validatedSpeed, emotion, stylePrompt, delivery,
      referenceAudioDataUrl, sampleDurationSeconds, useVoiceClone, env, fetchImpl, execFileImpl
    });
  }
  if (normalizedProvider === "MiMo") {
    return synthesizeMiMo({
      text: spokenText, model, voice, speed: validatedSpeed, emotion, stylePrompt, delivery, actionCue, speaker, characterPersona,
      referenceAudioDataUrl, useVoiceClone, env, fetchImpl
    });
  }
  return synthesizeLocalTts({
    text: spokenText, model, voice, speed: validatedSpeed, emotion, stylePrompt, delivery, actionCue, speaker, characterPersona,
    referenceAudioDataUrl, useVoiceClone, env, fetchImpl, execFileImpl
  });
}

function buildStoryDialoguePool(fullStory = null) {
  const pool = [];
  const scenes = Array.isArray(fullStory?.sceneScript) ? fullStory.sceneScript : [];
  for (const scene of scenes) {
    const sceneId = clean(scene?.sceneId);
    const entries = Array.isArray(scene?.dialogue) ? scene.dialogue : [];
    for (const item of entries) {
      const line = clean(item?.line ?? item?.text);
      const deliveryOrSubtext = clean(item?.deliveryOrSubtext ?? item?.delivery);
      if (!line) continue;
      pool.push({
        sceneId,
        speaker: clean(item?.speaker),
        line,
        deliveryOrSubtext,
        used: false
      });
    }
  }
  return pool;
}

function matchStoryDelivery(pool, { speaker, text, sceneIds }) {
  if (!pool.length) return "";
  const idSet = new Set((sceneIds || []).map((id) => clean(id)).filter(Boolean));
  const candidates = [
    (e) => !e.used && idSet.has(e.sceneId) && e.speaker === speaker && e.line === text,
    (e) => !e.used && idSet.has(e.sceneId) && e.line === text,
    (e) => !e.used && e.speaker === speaker && e.line === text,
    (e) => !e.used && e.line === text,
    (e) => idSet.has(e.sceneId) && e.speaker === speaker && e.line === text,
    (e) => e.speaker === speaker && e.line === text,
    (e) => e.line === text
  ];
  for (const predicate of candidates) {
    const found = pool.find(predicate);
    if (found) {
      found.used = true;
      return found.deliveryOrSubtext;
    }
  }
  return "";
}

export function extractShotDialogueLines(shot = {}, { fullStory = null } = {}) {
  const beats = Array.isArray(shot?.beats) ? shot.beats : [];
  const shotSceneIds = Array.isArray(shot?.sourceSceneIds) ? shot.sourceSceneIds : [];
  const storyPool = buildStoryDialoguePool(fullStory);
  const rows = [];
  for (const [beatIndex, beat] of beats.entries()) {
    const startSeconds = Number(beat?.startSeconds) || 0;
    const endSeconds = Number(beat?.endSeconds) || 0;
    const beatSceneIds = Array.isArray(beat?.sourceSceneIds) && beat.sourceSceneIds.length
      ? beat.sourceSceneIds
      : shotSceneIds;
    const dialogue = Array.isArray(beat?.dialogue) ? beat.dialogue : [];
    for (const line of dialogue) {
      const text = clean(line?.text);
      if (!text) continue;
      const speaker = clean(line?.speaker);
      const timing = clean(line?.timing);
      const timingCue = parseDialogueTimingCue(timing, {
        beatStartSeconds: startSeconds,
        beatEndSeconds: endSeconds
      });
      const delivery = clean(line?.deliveryOrSubtext || line?.delivery)
        || matchStoryDelivery(storyPool, { speaker, text, sceneIds: beatSceneIds });
      rows.push({
        index: rows.length,
        beatIndex,
        startSeconds: timingCue.startSeconds,
        endSeconds: timingCue.endSeconds,
        beatStartSeconds: startSeconds,
        beatEndSeconds: endSeconds,
        hasExplicitTime: timingCue.hasExplicitTime,
        actionCue: timingCue.actionCue,
        sourceSceneIds: beatSceneIds,
        speaker,
        text,
        delivery,
        source: clean(line?.source) || "onscreen",
        timing,
        soundDesign: clean(beat?.soundDesign)
      });
    }
  }
  return rows;
}

function characterPersonaMap(characterReferences = []) {
  const map = new Map();
  for (const ref of Array.isArray(characterReferences) ? characterReferences : []) {
    const name = clean(ref?.characterName);
    if (!name) continue;
    const summary = [clean(ref?.storyRole), clean(ref?.identity)].filter(Boolean).join("，").slice(0, 60);
    if (summary) map.set(name, summary);
  }
  return map;
}

function chooseDefaultTtsProvider(env = process.env, { preferVoiceClone = false } = {}) {
  const catalog = ttsProviderCatalog(env);
  if (preferVoiceClone && catalog.MiMo.configured) return "MiMo";
  if (catalog.MiniMax.configured) return "MiniMax";
  if (catalog.MiMo.configured) return "MiMo";
  if (catalog.LocalTTS.configured) return "LocalTTS";
  return "MiniMax";
}

function characterReferenceClipMap(characterReferences = []) {
  const map = new Map();
  for (const ref of Array.isArray(characterReferences) ? characterReferences : []) {
    const name = clean(ref?.characterName);
    if (!name) continue;
    const clips = characterReferenceAudioClips(ref);
    if (clips.length) map.set(name, clips[0]);
  }
  return map;
}

export async function synthesizeShotDialogueAudio({
  shot = {},
  fullStory = null,
  characterReferences = [],
  provider = "",
  model = "",
  voice = "",
  voiceBySpeaker = {},
  speed = 1.0,
  emotion = "",
  stylePrompt = "",
  useCharacterVoiceClone = true,
  linesOverride = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  execFileImpl = execFileAsync,
  audioProbe = null,
  audioAssembler = null
} = {}) {
  const baseLines = extractShotDialogueLines(shot, { fullStory });
  if (!baseLines.length) {
    throw new ShotDialogueTtsError("当前镜头分镜中没有对白，无需合成对白驱动音频。", {
      code: "SHOT_DIALOGUE_EMPTY",
      httpStatus: 400
    });
  }
  let lines = baseLines;
  if (Array.isArray(linesOverride) && linesOverride.length) {
    if (linesOverride.length > baseLines.length) {
      throw new ShotDialogueTtsError(`对白覆盖条数（${linesOverride.length}）超过分镜原句数（${baseLines.length}）。`, {
        code: "SHOT_DIALOGUE_OVERRIDE_MISMATCH",
        httpStatus: 400
      });
    }
    lines = baseLines.map((row, index) => {
      const override = linesOverride[index];
      if (!override || typeof override !== "object") return row;
      const overrideDelivery = clean(override.delivery ?? override.deliveryOrSubtext ?? override.stylePrompt);
      return {
        ...row,
        ...(clean(override.text) ? { text: clean(override.text) } : {}),
        ...(clean(override.voice) ? { voice: clean(override.voice) } : {}),
        ...(clean(override.emotion) ? { emotion: clean(override.emotion) } : {}),
        ...(override.speed !== undefined ? { speed: override.speed } : {}),
        ...(overrideDelivery ? { delivery: overrideDelivery, stylePrompt: overrideDelivery } : {})
      };
    });
  }

  const clipMap = characterReferenceClipMap(characterReferences);
  const personaMap = characterPersonaMap(characterReferences);
  const anyCloneClipAvailable = Boolean(useCharacterVoiceClone) && lines.some((line) => clipMap.has(line.speaker));
  const resolvedProvider = clean(provider)
    ? normalizeTtsProvider(provider)
    : chooseDefaultTtsProvider(env, { preferVoiceClone: anyCloneClipAvailable });
  if (!resolvedProvider) {
    throw new ShotDialogueTtsError(`不支持的 TTS 供应商「${provider}」。`, { code: "TTS_PROVIDER_UNSUPPORTED", httpStatus: 400 });
  }

  const probe = audioProbe || ((buffer, opts) => probeAudioDurationSeconds(buffer, { ...opts, execFileImpl }));
  const segments = [];
  for (const line of lines) {
    const clip = useCharacterVoiceClone ? clipMap.get(line.speaker) : null;
    const speakerVoice = line.voice || clean(voiceBySpeaker?.[line.speaker]) || clean(voice);
    const effectiveDelivery = clean(line.delivery)
      || clean(line.stylePrompt)
      || clean(stylePrompt)
      || fallbackMoodFromTiming(line.timing);
    const synthesized = await synthesizeSpeechSegment({
      provider: resolvedProvider,
      model,
      text: line.text,
      voice: speakerVoice,
      emotion: line.emotion || emotion,
      speed: line.speed !== undefined ? line.speed : speed,
      stylePrompt: effectiveDelivery,
      delivery: effectiveDelivery,
      actionCue: line.actionCue || "",
      speaker: line.speaker,
      characterPersona: personaMap.get(line.speaker) || "",
      referenceAudioDataUrl: clip?.dataUrl || "",
      sampleDurationSeconds: Number(clip?.durationSeconds) || 0,
      useVoiceClone: Boolean(clip),
      env,
      fetchImpl,
      execFileImpl
    });
    const rawDuration = await probe(synthesized.buffer, { ext: synthesized.ext || "wav" });
    segments.push({
      ...line,
      ...synthesized,
      effectiveDelivery,
      rawDurationSeconds: rawDuration
    });
  }

  const shotDuration = Number(shot?.durationSeconds) || ALL_REFERENCE_MEDIA_MAX_SECONDS;
  const maxAllowedDuration = Math.min(ALL_REFERENCE_MEDIA_MAX_SECONDS, Math.max(shotDuration, 4));
  const totalSpeechSeconds = segments.reduce((sum, item) => sum + item.rawDurationSeconds, 0);
  const gapSeconds = 0.12 * Math.max(0, segments.length - 1);
  if (totalSpeechSeconds + gapSeconds > ALL_REFERENCE_MEDIA_MAX_SECONDS) {
    throw new ShotDialogueTtsError(
      `合成的对白总时长 ${(totalSpeechSeconds + gapSeconds).toFixed(2)} 秒超过全能参考音频 ${ALL_REFERENCE_MEDIA_MAX_SECONDS} 秒上限，请调快语速或精简对白（绝不静默截断）。`,
      { code: "SHOT_DIALOGUE_AUDIO_TOO_LONG", httpStatus: 400 }
    );
  }

  // 按 beat.startSeconds 对齐并防止相邻句重叠；若尾端会超出可用窗口则自动向前紧凑（不截断任何一个字）。
  const warnings = [];
  let cursor = 0;
  for (let index = 0; index < segments.length; index += 1) {
    const seg = segments[index];
    const remainingSpeechAfter = segments.slice(index).reduce((s, item) => s + item.rawDurationSeconds, 0)
      + 0.12 * Math.max(0, segments.length - 1 - index);
    const desired = Math.max(cursor, seg.startSeconds);
    const latestAllowedStart = Math.max(cursor, ALL_REFERENCE_MEDIA_MAX_SECONDS - remainingSpeechAfter);
    const actualStartSeconds = Math.min(desired, latestAllowedStart);
    if (desired > maxAllowedDuration && actualStartSeconds < desired) {
      warnings.push(`第 ${index + 1} 句对白按总长窗位微调起始时间至 ${actualStartSeconds.toFixed(2)} 秒以完整保留全部音节。`);
    }
    seg.actualStartSeconds = Math.round(actualStartSeconds * 1000) / 1000;
    seg.actualEndSeconds = Math.round((seg.actualStartSeconds + seg.rawDurationSeconds) * 1000) / 1000;
    cursor = seg.actualEndSeconds + 0.12;
  }

  const explicitShotDuration = Number(shot?.durationSeconds);
  const padTargetDuration = (
    Number.isFinite(explicitShotDuration)
    && explicitShotDuration >= ALL_REFERENCE_MEDIA_MIN_SECONDS
    && explicitShotDuration <= ALL_REFERENCE_MEDIA_MAX_SECONDS
  )
    ? Math.max(MIN_PADDED_SEGMENT_SECONDS, explicitShotDuration)
    : MIN_PADDED_SEGMENT_SECONDS;

  let finalBuffer;
  let paddedSilenceSeconds = 0;
  if (typeof audioAssembler === "function") {
    finalBuffer = await audioAssembler(segments);
  } else if (segments.length === 1 && segments[0].actualStartSeconds <= 0.05) {
    const targetPad = segments[0].rawDurationSeconds < padTargetDuration ? padTargetDuration : 0;
    paddedSilenceSeconds = targetPad > 0
      ? Math.round((targetPad - segments[0].rawDurationSeconds) * 1000) / 1000
      : 0;
    finalBuffer = await normalizeWavBuffer(segments[0].buffer, { ext: segments[0].ext, padToSeconds: targetPad, execFileImpl });
  } else {
    finalBuffer = await assembleDialogueTimelineWav(segments, { targetDurationSeconds: padTargetDuration, execFileImpl });
    const totalPlaced = segments[segments.length - 1].actualEndSeconds;
    if (totalPlaced < padTargetDuration) {
      paddedSilenceSeconds = Math.round((padTargetDuration - totalPlaced) * 1000) / 1000;
    }
  }

  const finalDuration = await probe(finalBuffer, { ext: "wav" });
  if (finalDuration < ALL_REFERENCE_MEDIA_MIN_SECONDS || finalDuration > ALL_REFERENCE_MEDIA_MAX_SECONDS) {
    throw new ShotDialogueTtsError(
      `合成后的对白驱动音频时长为 ${finalDuration.toFixed(2)} 秒，超出全能参考 ${ALL_REFERENCE_MEDIA_MIN_SECONDS}–${ALL_REFERENCE_MEDIA_MAX_SECONDS} 秒范围（拒绝截断）。`,
      { code: "SHOT_DIALOGUE_AUDIO_DURATION_OUT_OF_RANGE", httpStatus: 400 }
    );
  }
  if (finalDuration > shotDuration + 0.25) {
    warnings.push(`合成对白总长 ${finalDuration.toFixed(2)} 秒略长于当前分镜计划时长 ${shotDuration} 秒，可在弹窗调快语速或注意节奏。`);
  }

  return {
    id: `dialogue-drive-${randomUUID().slice(0, 8)}`,
    mediaType: "audio",
    source: "dialogue_drive_audio",
    name: `本镜对白驱动音频（${resolvedProvider} · ${finalDuration.toFixed(2)}秒）`,
    mimeType: "audio/wav",
    dataUrl: `data:audio/wav;base64,${finalBuffer.toString("base64")}`,
    sizeBytes: finalBuffer.length,
    durationSeconds: finalDuration,
    provider: resolvedProvider,
    model: segments[0].model,
    paddedSilenceSeconds,
    segments: segments.map((seg) => ({
      index: seg.index,
      speaker: seg.speaker,
      text: seg.text,
      timing: seg.timing || "",
      actionCue: seg.actionCue || "",
      delivery: seg.effectiveDelivery || "",
      voiceId: seg.voiceId,
      emotion: seg.emotion || "",
      clonedVoiceUsed: seg.clonedVoiceUsed,
      startSeconds: seg.actualStartSeconds,
      endSeconds: seg.actualEndSeconds,
      durationSeconds: seg.rawDurationSeconds
    })),
    warnings
  };
}
