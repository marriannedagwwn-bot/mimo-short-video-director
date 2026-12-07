import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ProductionStateError } from "./production-lineage.js";
import { replaceFile } from "./atomic-file.js";
import { renderSubtitleCopy } from "./canvas-subtitles.js";
import { normalizeUpscaleOptions, renderUpscaledVideo } from "./canvas-upscale.js";
import { GeminiClient } from "./gemini-client.js";
import {
  TIMELINE_AI_ACTION_IDS,
  TIMELINE_AI_SEVERITIES,
  TIMELINE_MIN_CLIP_DURATION,
  TIMELINE_MIN_SPEED,
  TIMELINE_MAX_SPEED,
  TIMELINE_SCHEMA_VERSION,
  clamp,
  computeSafeSpeedForSegment,
  computeTimelineLayout,
  guardTrimRangeAgainstAudio,
  isLastExportFresh,
  normalizeBgm,
  normalizeClip,
  roundSec,
  timelineSignature
} from "../public/timeline-editor-model.js";

const execFileAsync = promisify(execFile);
const SEGMENT_RE = /^[a-z0-9_-][a-z0-9._-]{0,159}$/i;
const MAX_BGM_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_CLIPS = 64;
const FFMPEG_TIMEOUT_MS = 180_000;
const FFPROBE_TIMEOUT_MS = 20_000;

const AUDIO_MIME_EXT = Object.freeze({
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/wave": ".wav",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".m4a",
  "audio/ogg": ".ogg",
  "audio/webm": ".webm"
});

const VIDEO_MIME_EXT = Object.freeze({
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm"
});

const PLATFORM_LABELS = Object.freeze({
  douyin: "抖音",
  bilibili: "B站",
  xiaohongshu: "小红书"
});

function fail(message, status = 400, code = `TIMELINE_${status}`) {
  throw new ProductionStateError(message, { code, httpStatus: status });
}

async function readJsonFile(file) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function writeAtomicJson(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await replaceFile(temp, file);
}

function safeFilenameBase(value = "") {
  const cleaned = String(value || "timeline-cut")
    .trim()
    .replace(/\s+/gu, "-")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 48);
  return cleaned || "timeline-cut";
}

export async function probeMediaFile(filePath) {
  let stdout = "";
  try {
    ({ stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,width,height",
      "-of", "json",
      filePath
    ], { timeout: FFPROBE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }));
  } catch (error) {
    fail(`读取媒体时长失败（ffprobe）：${error?.message || "未知错误"}`, 500, "TIMELINE_PROBE_FAILED");
  }
  const parsed = JSON.parse(stdout || "{}");
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === "video") || null;
  const hasAudio = streams.some((s) => s.codec_type === "audio");
  const duration = roundSec(Number(parsed.format?.duration) || 0);
  return {
    duration,
    width: Number(videoStream?.width) || 0,
    height: Number(videoStream?.height) || 0,
    hasVideo: Boolean(videoStream),
    hasAudio
  };
}

export async function resolveTrustedTimelineMediaPath({ url, videoOutputRoot, videoPublicBasePath, allowedExts, subDir = "" }) {
  const normalizedUrl = String(url || "").trim();
  const basePrefix = `${String(videoPublicBasePath || "").replace(/\/$/u, "")}/${subDir ? `${subDir}/` : ""}`;
  if (
    !normalizedUrl.startsWith(basePrefix)
    || normalizedUrl.includes("?")
    || normalizedUrl.includes("#")
    || normalizedUrl.includes("\\")
  ) {
    fail("时间轴引用了不属于当前分镜目录的媒体地址。", 400, "TIMELINE_MEDIA_UNTRUSTED");
  }
  const relEncoded = normalizedUrl.slice(basePrefix.length);
  if (!relEncoded || relEncoded.includes("/")) {
    fail("时间轴媒体路径层级无效。", 400, "TIMELINE_MEDIA_UNTRUSTED");
  }
  let filename = "";
  try {
    filename = decodeURIComponent(relEncoded);
  } catch {
    fail("时间轴媒体路径编码无效。", 400, "TIMELINE_MEDIA_UNTRUSTED");
  }
  const ext = path.extname(filename).toLowerCase();
  if (
    !filename
    || filename === "."
    || filename === ".."
    || filename.includes("/")
    || filename.includes("\\")
    || !allowedExts.includes(ext)
  ) {
    fail("时间轴媒体文件名或格式不受支持。", 400, "TIMELINE_MEDIA_UNTRUSTED");
  }
  const targetDir = path.resolve(videoOutputRoot, subDir);
  const candidate = path.resolve(targetDir, filename);
  if (path.dirname(candidate) !== targetDir) {
    fail("时间轴媒体路径越界。", 400, "TIMELINE_MEDIA_UNTRUSTED");
  }
  let stat;
  try {
    stat = await fs.lstat(candidate);
  } catch {
    fail(`媒体文件不存在：${filename}`, 409, "TIMELINE_MEDIA_MISSING");
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 8) {
    fail(`媒体文件不可用：${filename}`, 409, "TIMELINE_MEDIA_INVALID");
  }
  const [realRoot, realFile] = await Promise.all([fs.realpath(targetDir), fs.realpath(candidate)]);
  if (path.dirname(realFile) !== realRoot) {
    fail("时间轴媒体真实路径越界。", 400, "TIMELINE_MEDIA_UNTRUSTED");
  }
  return realFile;
}

export async function detectAudioActivityRegions(filePath, duration = 0) {
  const safeDur = Math.max(0, roundSec(duration));
  try {
    const { stderr } = await execFileAsync("ffmpeg", [
      "-i", filePath,
      "-af", "silencedetect=n=-30dB:d=0.25",
      "-f", "null", "-"
    ], { timeout: FFPROBE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 });

    const silences = [];
    let curStart = null;
    for (const line of String(stderr || "").split(/\r?\n/)) {
      const ms = line.match(/silence_start:\s*([\d.]+)/);
      if (ms) {
        curStart = roundSec(Number(ms[1]));
        continue;
      }
      const me = line.match(/silence_end:\s*([\d.]+)/);
      if (me && curStart !== null) {
        const end = roundSec(Number(me[1]));
        if (end > curStart) silences.push({ start: curStart, end });
        curStart = null;
      }
    }
    if (curStart !== null && safeDur > curStart) {
      silences.push({ start: curStart, end: safeDur });
    }

    const activeRanges = [];
    let pos = 0;
    for (const sil of silences) {
      if (sil.start - pos > 0.08) {
        activeRanges.push({ start: roundSec(pos), end: roundSec(sil.start) });
      }
      pos = sil.end;
    }
    if (safeDur - pos > 0.08) {
      activeRanges.push({ start: roundSec(pos), end: safeDur });
    }
    return { activeRanges, silenceRanges: silences };
  } catch {
    return { activeRanges: [], silenceRanges: [] };
  }
}

export function extractShotDialogueMap(plan = null) {
  const byShot = new Map();
  for (const shot of plan?.shotPlan || []) {
    if (!shot?.shotId) continue;
    const entries = [];
    for (const beat of shot.beats || []) {
      const text = String(beat?.dialogue || beat?.spokenLine || "").trim();
      if (!text || /^(?:无|无台词|无对白|none)$/i.test(text)) continue;
      const start = Number(beat.startSeconds);
      const end = Number(beat.endSeconds);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        entries.push({ start: roundSec(start), end: roundSec(end), label: text.slice(0, 36) });
      }
    }
    if (entries.length) byShot.set(shot.shotId, entries);
  }
  return byShot;
}

export function buildTimelineReviewPrompts({
  title,
  premise,
  clips,
  platforms = ["douyin", "bilibili", "xiaohongshu"],
  hasBgm = false,
  audioActivityByClipId = new Map(),
  dialogueByShotId = new Map()
}) {
  const layout = computeTimelineLayout(clips);
  const platformNames = (platforms.length ? platforms : ["douyin", "bilibili", "xiaohongshu"])
    .map((id) => PLATFORM_LABELS[id] || id)
    .join("、");
  const mappingLines = layout.clips.map((clip, idx) => {
    const audioInfo = audioActivityByClipId.get(clip.id);
    const activeVisible = (audioInfo?.activeRanges || [])
      .filter((r) => r.end > clip.trimStart && r.start < clip.trimEnd && (r.end - r.start) >= 0.35)
      .map((r) => {
        const ts = roundSec(clip.timelineStart + Math.max(0, r.start - clip.trimStart) / clip.speed);
        const te = roundSec(clip.timelineStart + Math.max(0, Math.min(r.end, clip.trimEnd) - clip.trimStart) / clip.speed);
        return `${ts.toFixed(2)}-${te.toFixed(2)}s`;
      });
    const dialogues = (dialogueByShotId.get(clip.shotId) || [])
      .map((d) => `${d.start}-${d.end}s「${d.label}」`);
    const extras = [];
    if (activeVisible.length) extras.push(`检测到有声/人声区间：${activeVisible.join("、")}`);
    if (dialogues.length) extras.push(`分镜台词：${dialogues.join("；")}`);
    const extraText = extras.length ? `\n    ${extras.join(" | ")}` : "";
    return `- [${idx + 1}] ${clip.shotId}${clip.isHookCopy ? "（片头钩子复制段）" : ""}: 时间轴 ${clip.timelineStart.toFixed(2)}s - ${clip.timelineEnd.toFixed(2)}s（片段有效时长 ${clip.effectiveDuration.toFixed(2)}s，原片区间 ${clip.trimStart.toFixed(2)}s-${clip.trimEnd.toFixed(2)}s，倍速 ${clip.speed}x）${extraText}`;
  }).join("\n");

  const systemPrompt = [
    "你是一位资深的短视频剪辑总监与完播率诊断专家，熟悉抖音、B站、小红书三个平台的 2 秒留存、5 秒钩子、叙事节奏、音画连贯性与 AI 生成动画常见的穿帮/节奏拖沓问题。",
    "请认真完整观看并聆听整条视频（包含画面细节、人物服饰道具连贯性、镜头动作、配音台词、人物笑声/拟声叫声、静音空拍、笑点与情绪高潮），只基于你在视频中真实看到和听到的内容给出精准到时间轴秒数的剪辑标注。",
    "硬性底线（人声保护）：action 为 \"trim\"（删减/裁剪）的区间绝对禁止覆盖任何人物说话、对白、拟声叫声（如阿呜/鲸鲸）或人物笑声！trim 只能切掉纯静默空拍或无台词的环境音拖尾，并且必须在人物说话/笑声彻底结束后留出至少 0.20 秒气口缓冲；如果一个镜头节奏偏慢但里面有人在说话，必须优先使用 \"speed\"（且含对白/人声段倍速严格控制在 1.06x-1.08x，保持人声自然温柔不发尖；只有纯静音或无台词动作段才用 1.20x-1.25x）或 \"hook\"（前置高光），绝不能用 trim 切掉人声。",
    "所有时间点必须严格对齐下方提供的分镜时间轴映射表，每条标注的 timelineStart 和 timelineEnd 必须严格落在对应 shotId 所在的单个片段区间内，禁止跨片段越界，禁止臆造视频中不存在的画面或台词。",
    "只输出严格合法的 JSON，不要输出 Markdown 代码块或其他多余文字。"
  ].join("\n");

  const userPrompt = [
    `请对这条 ${layout.totalDuration.toFixed(2)} 秒的完整粗剪成片进行全片剪辑诊断，目标发布平台：${platformNames}。`,
    title ? `作品名称：《${title}》` : "",
    premise ? `剧情简介：${premise}` : "",
    `当前音轨状态：${hasBgm ? "已铺设背景音乐（BGM）" : "暂无背景音乐（纯原声/配音）"}`,
    "",
    `分镜时间轴映射与音轨检测（整条成片由以下 ${layout.clips.length} 个片段顺序拼接）：`,
    mappingLines,
    "",
    "请重点排查以下 5 类会在时间轴上直接高亮标注的问题（每条标注对应一种剪辑动作 action）：",
    '1. "trim"（红色-删减/裁剪）：仅限纯静默空拍、人物说完且笑声完全结束 0.2s 之后的无信息量拖尾；绝对禁止切到人物说话、叫声或笑声！',
    '2. "replace"（黄色-替换/重抽）：画面穿帮、人物服饰/道具突然消失或变形、动作逻辑断裂、需要回画布重抽或遮盖的片段。',
    '3. "hook"（紫色-高光前置）：全片最具反差萌/冲突张力/喜剧爆发力的 2-4 秒高光片段，适合复制放到片头 0 秒作为黄金钩子。',
    '4. "speed"（蓝色-变速提速）：节奏偏慢的片段——有人物说话/台词的镜头只能用 1.06x-1.08x 轻微提速，纯无台词动作镜头可用 1.20x-1.25x。',
    '5. "audio"（绿色-音效/BGM 节拍）：特别适合做 BGM 突然静音留白（喜剧定格）、加提示音/重音转场、或对白听感需要处理的节点。',
    "",
    "输出严格遵循以下 JSON 结构（issues 数量控制在 5-12 条最精准、最具实操价值的标注，按 timelineStart 升序排列）：",
    JSON.stringify({
      overallScore: 72,
      hook2sScore: 52,
      hook5sScore: 62,
      summary: "2-3 句全片剪辑总评",
      platformVerdict: {
        douyin: "针对抖音的一句话判断与核心建议",
        bilibili: "针对 B 站的一句话判断与核心建议",
        xiaohongshu: "针对小红书的一句话判断与核心建议"
      },
      issues: [
        {
          id: "ISS-01",
          shotId: layout.clips[0]?.shotId || "A01",
          timelineStart: 0.0,
          timelineEnd: 2.5,
          shotLocalStart: 0.0,
          shotLocalEnd: 2.5,
          action: "trim",
          severity: "high",
          category: "pacing",
          title: "≤16字简短标题",
          observation: "你在视频画面和音频里真实看到的细节证据",
          reason: "为什么影响完播率或观感",
          suggestion: "具体可执行的剪辑修改建议"
        }
      ]
    }, null, 2)
  ].filter(Boolean).join("\n");

  return { systemPrompt, userPrompt, layout };
}

export function validateAndNormalizeTimelineReview(raw, clips, meta = {}) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.issues)) {
    fail("AI 审片返回结构无效（缺少 issues 数组）。", 502, "TIMELINE_REVIEW_SCHEMA_INVALID");
  }
  const layout = computeTimelineLayout(clips);
  const validShotIds = new Set(layout.clips.map((c) => c.shotId));
  const audioActivityByClipId = meta.audioActivityByClipId instanceof Map ? meta.audioActivityByClipId : new Map();
  const dialogueByShotId = meta.dialogueByShotId instanceof Map ? meta.dialogueByShotId : new Map();
  const normalizedIssues = [];

  for (let i = 0; i < raw.issues.length; i += 1) {
    const item = raw.issues[i];
    if (!item || typeof item !== "object") continue;
    const action = String(item.action || "").trim().toLowerCase();
    if (!TIMELINE_AI_ACTION_IDS.includes(action)) continue;

    const rawStart = Number(item.timelineStart);
    const rawEnd = Number(item.timelineEnd);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd) || rawEnd <= rawStart) continue;

    // Resolve authoritative clip by shotId overlap first, falling back to timeline midpoint overlap
    const mid = (rawStart + rawEnd) / 2;
    const requestedShotId = String(item.shotId || "").trim();
    const matchedClip = (validShotIds.has(requestedShotId)
      ? layout.clips.find((c) => c.shotId === requestedShotId && rawStart < c.timelineEnd && rawEnd > c.timelineStart)
      : null)
      || layout.clips.find((c) => mid >= c.timelineStart && mid <= c.timelineEnd)
      || (validShotIds.has(requestedShotId) ? layout.clips.find((c) => c.shotId === requestedShotId) : null);

    if (!matchedClip) continue;

    // Clamp deterministically inside the matched clip's timeline bounds so one-click adopt can never cut into an adjacent clip
    let clampedStart = clamp(roundSec(rawStart), matchedClip.timelineStart, Math.max(matchedClip.timelineStart, roundSec(matchedClip.timelineEnd - TIMELINE_MIN_CLIP_DURATION)));
    let clampedEnd = clamp(roundSec(rawEnd), Math.min(matchedClip.timelineEnd, roundSec(clampedStart + TIMELINE_MIN_CLIP_DURATION)), matchedClip.timelineEnd);
    if (clampedEnd - clampedStart < 0.15) continue;

    // Derive immutable source-media coordinates [sourceStart, sourceEnd]
    let sourceStart = clamp(roundSec(matchedClip.trimStart + (clampedStart - matchedClip.timelineStart) * matchedClip.speed), matchedClip.trimStart, matchedClip.trimEnd);
    let sourceEnd = clamp(roundSec(matchedClip.trimStart + (clampedEnd - matchedClip.timelineStart) * matchedClip.speed), sourceStart, matchedClip.trimEnd);

    // Deterministic speech-safety guard for "trim" & "speed" actions
    let speechProtected = false;
    let speechGuardNote = "";
    let recommendedSpeed;
    if (action === "trim") {
      const audioInfo = audioActivityByClipId.get(matchedClip.id);
      const dialogueRanges = dialogueByShotId.get(matchedClip.shotId) || [];
      const guarded = guardTrimRangeAgainstAudio({
        sourceStart,
        sourceEnd,
        clipTrimStart: matchedClip.trimStart,
        clipTrimEnd: matchedClip.trimEnd,
        activeAudioRanges: audioInfo?.activeRanges || [],
        dialogueRanges
      });
      sourceStart = guarded.sourceStart;
      sourceEnd = guarded.sourceEnd;
      speechProtected = guarded.speechProtected;
      speechGuardNote = guarded.speechGuardNote;
      if (guarded.adjusted) {
        clampedStart = roundSec(matchedClip.timelineStart + (sourceStart - matchedClip.trimStart) / matchedClip.speed);
        clampedEnd = roundSec(matchedClip.timelineStart + (sourceEnd - matchedClip.trimStart) / matchedClip.speed);
      }
    } else if (action === "speed") {
      const audioInfo = audioActivityByClipId.get(matchedClip.id);
      const dialogueRanges = dialogueByShotId.get(matchedClip.shotId) || [];
      const textSpeedMatch = String(item.suggestion || "").match(/(1\.\d{1,2})\s*[xX倍]/);
      const safe = computeSafeSpeedForSegment({
        suggestedSpeed: textSpeedMatch ? Number(textSpeedMatch[1]) : null,
        sourceStart,
        sourceEnd,
        activeAudioRanges: audioInfo?.activeRanges || [],
        dialogueRanges
      });
      recommendedSpeed = safe.speed;
      if (safe.speechCapped) {
        speechGuardNote = "该段包含人物说话，提速已自动限制在 1.06x–1.08x 以保持人声自然。";
      }
    }

    const shotLocalStart = roundSec(clampedStart - matchedClip.timelineStart);
    const shotLocalEnd = roundSec(clampedEnd - matchedClip.timelineStart);
    const severity = TIMELINE_AI_SEVERITIES.includes(String(item.severity || "").toLowerCase())
      ? String(item.severity).toLowerCase()
      : "medium";

    normalizedIssues.push({
      id: `ISS-${String(normalizedIssues.length + 1).padStart(2, "0")}`,
      shotId: matchedClip.shotId,
      clipId: matchedClip.id,
      timelineStart: clampedStart,
      timelineEnd: clampedEnd,
      shotLocalStart,
      shotLocalEnd,
      sourceStart,
      sourceEnd,
      speechProtected,
      ...(recommendedSpeed !== undefined ? { recommendedSpeed } : {}),
      ...(speechGuardNote ? { speechGuardNote } : {}),
      action,
      severity,
      category: String(item.category || action).trim().slice(0, 32),
      title: String(item.title || "建议优化片段").trim().slice(0, 48),
      observation: String(item.observation || "").trim().slice(0, 400),
      reason: String(item.reason || "").trim().slice(0, 400),
      suggestion: String(item.suggestion || "").trim().slice(0, 400),
      status: "pending"
    });
  }

  if (!normalizedIssues.length) {
    fail("AI 审片未返回任何落在当前时间轴区间内的有效标注。", 502, "TIMELINE_REVIEW_EMPTY");
  }

  normalizedIssues.sort((a, b) => a.timelineStart - b.timelineStart || a.timelineEnd - b.timelineEnd);

  const verdicts = raw.platformVerdict && typeof raw.platformVerdict === "object" ? raw.platformVerdict : {};
  return {
    reviewedAt: new Date().toISOString(),
    timelineSignature: meta.timelineSignature || "",
    model: String(meta.model || ""),
    thinkingLevel: String(meta.thinkingLevel || ""),
    platforms: Array.isArray(meta.platforms) && meta.platforms.length ? meta.platforms : ["douyin", "bilibili", "xiaohongshu"],
    overallScore: Math.round(clamp(Number(raw.overallScore) || 70, 0, 100)),
    hook2sScore: Math.round(clamp(Number(raw.hook2sScore) || 55, 0, 100)),
    hook5sScore: Math.round(clamp(Number(raw.hook5sScore) || 60, 0, 100)),
    summary: String(raw.summary || "").trim().slice(0, 600),
    platformVerdict: {
      douyin: String(verdicts.douyin || "").trim().slice(0, 240),
      bilibili: String(verdicts.bilibili || "").trim().slice(0, 240),
      xiaohongshu: String(verdicts.xiaohongshu || "").trim().slice(0, 240)
    },
    issues: normalizedIssues
  };
}

export function buildFfmpegTimelineArgs({
  resolvedClips,
  resolvedBgm = null,
  outputPath,
  targetWidth = 1920,
  targetHeight = 1080,
  videoBitrate = "8000k",
  audioBitrate = "192k",
  videoCodec = "h264_videotoolbox"
}) {
  if (!Array.isArray(resolvedClips) || !resolvedClips.length) {
    fail("时间轴没有任何可导出的视频片段。", 400, "TIMELINE_EMPTY");
  }

  const args = ["-y"];
  const filterParts = [];
  const concatInputs = [];
  let totalDuration = 0;

  for (let i = 0; i < resolvedClips.length; i += 1) {
    const item = resolvedClips[i];
    args.push("-i", item.filePath);
    const speed = clamp(roundSec(item.speed || 1), TIMELINE_MIN_SPEED, TIMELINE_MAX_SPEED);
    const start = Math.max(0, roundSec(item.trimStart));
    const end = Math.max(roundSec(start + TIMELINE_MIN_CLIP_DURATION), roundSec(item.trimEnd));
    const effDur = roundSec((end - start) / speed);
    totalDuration = roundSec(totalDuration + effDur);

    const vLabel = `v${i}`;
    const aLabel = `a${i}`;
    const vPts = speed === 1 ? "PTS-STARTPTS" : `(PTS-STARTPTS)/${speed}`;
    filterParts.push(
      `[${i}:v]trim=start=${start}:end=${end},setpts=${vPts},fps=25,scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p[${vLabel}]`
    );

    if (item.hasAudio) {
      const vol = clamp(roundSec(item.volume ?? 1), 0, 2);
      const aFilters = [
        `atrim=start=${start}:end=${end}`,
        "asetpts=PTS-STARTPTS"
      ];
      if (speed !== 1) aFilters.push(`atempo=${speed}`);
      if (vol !== 1) aFilters.push(`volume=${vol}`);
      if (effDur >= 0.4) {
        const fadeInDur = Math.min(0.06, roundSec(effDur / 4));
        const baseFadeOut = item.isHookCopy ? 0.12 : 0.08;
        const fadeOutDur = Math.min(baseFadeOut, roundSec(effDur / 3));
        const fadeOutStart = roundSec(Math.max(0, effDur - fadeOutDur));
        aFilters.push(`afade=t=in:st=0:d=${fadeInDur}`);
        aFilters.push(`afade=t=out:st=${fadeOutStart}:d=${fadeOutDur}`);
      }
      aFilters.push("aformat=sample_rates=44100:channel_layouts=stereo");
      filterParts.push(`[${i}:a]${aFilters.join(",")}[${aLabel}]`);
    } else {
      filterParts.push(
        `anullsrc=r=44100:cl=stereo,atrim=duration=${effDur},asetpts=PTS-STARTPTS[${aLabel}]`
      );
    }
    concatInputs.push(`[${vLabel}][${aLabel}]`);
  }

  filterParts.push(
    `${concatInputs.join("")}concat=n=${resolvedClips.length}:v=1:a=1[vout][acat]`
  );

  let finalAudioLabel = "acat";
  if (resolvedBgm?.filePath) {
    const bgmInputIdx = resolvedClips.length;
    if (resolvedBgm.loop !== false) {
      args.push("-stream_loop", "-1");
    }
    args.push("-i", resolvedBgm.filePath);

    const bgmStart = Math.max(0, roundSec(resolvedBgm.trimStart || 0));
    const bgmBaseVol = clamp(roundSec(resolvedBgm.volume ?? 0.28), 0, 1.5);
    const bgmFilters = [
      `atrim=start=${bgmStart}:duration=${totalDuration}`,
      "asetpts=PTS-STARTPTS",
      "aformat=sample_rates=44100:channel_layouts=stereo"
    ];
    if (resolvedBgm.fadeIn > 0 && totalDuration >= 0.2) {
      bgmFilters.push(`afade=t=in:st=0:d=${Math.min(resolvedBgm.fadeIn, roundSec(totalDuration / 2))}`);
    }
    if (resolvedBgm.fadeOut > 0 && totalDuration >= 0.4) {
      const fadeOutDur = Math.min(resolvedBgm.fadeOut, roundSec(totalDuration / 2));
      const fadeStart = roundSec(Math.max(0, totalDuration - fadeOutDur));
      bgmFilters.push(`afade=t=out:st=${fadeStart}:d=${fadeOutDur}`);
    }

    const ducks = Array.isArray(resolvedBgm.duckRanges) ? resolvedBgm.duckRanges : [];
    if (ducks.length) {
      // Build nested if(between(t,s,e), g*base, ...) expression evaluated per frame
      let expr = String(bgmBaseVol);
      for (let d = ducks.length - 1; d >= 0; d -= 1) {
        const duck = ducks[d];
        const ds = Math.max(0, roundSec(duck.start));
        const de = Math.max(ds + 0.1, roundSec(duck.end));
        const dg = roundSec(bgmBaseVol * clamp(duck.gain ?? 0, 0, 1));
        expr = `if(between(t,${ds},${de}),${dg},${expr})`;
      }
      bgmFilters.push(`volume='${expr}':eval=frame`);
    } else {
      bgmFilters.push(`volume=${bgmBaseVol}`);
    }

    filterParts.push(`[${bgmInputIdx}:a]${bgmFilters.join(",")}[bgm]`);
    filterParts.push(`[acat][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`);
    finalAudioLabel = "aout";
  }

  args.push(
    "-filter_complex", filterParts.join(";"),
    "-map", "[vout]",
    "-map", `[${finalAudioLabel}]`,
    "-c:v", videoCodec,
    "-b:v", videoBitrate,
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", audioBitrate,
    "-movflags", "+faststart",
    outputPath
  );

  return { args, totalDuration };
}

async function runFfmpegWithCodecFallback(buildArgs) {
  const codecs = process.platform === "darwin" ? ["h264_videotoolbox", "libx264"] : ["libx264", "h264_videotoolbox"];
  let lastError = null;
  for (const codec of codecs) {
    const { args, totalDuration } = buildArgs(codec);
    try {
      await execFileAsync("ffmpeg", args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 });
      return { codec, totalDuration };
    } catch (error) {
      lastError = error;
      const stderr = String(error?.stderr || error?.message || "");
      const encoderMissing = /Unknown encoder|Encoder .* not found/i.test(stderr);
      if (!encoderMissing) break;
    }
  }
  const detail = String(lastError?.stderr || lastError?.message || "未知错误").slice(-400);
  fail(`FFmpeg 渲染失败：${detail}`, 500, "TIMELINE_FFMPEG_FAILED");
}

function validateTimelinePayload(timeline) {
  if (!timeline || typeof timeline !== "object" || timeline.schema !== TIMELINE_SCHEMA_VERSION) {
    fail("时间轴草稿格式无效。", 400, "TIMELINE_INVALID");
  }
  if (!Array.isArray(timeline.clips) || timeline.clips.length > MAX_CLIPS) {
    fail(`时间轴片段数量无效（最多 ${MAX_CLIPS} 段）。`, 400, "TIMELINE_INVALID");
  }
  const clips = timeline.clips.map((c, idx) => normalizeClip(c, idx));
  const bgm = normalizeBgm(timeline.bgm);
  const review = timeline.review && typeof timeline.review === "object" ? timeline.review : null;
  const rawLastExport = timeline.lastExport && typeof timeline.lastExport === "object" ? timeline.lastExport : null;
  const lastExport = rawLastExport && isLastExportFresh({ clips, bgm, lastExport: rawLastExport })
    ? rawLastExport
    : null;
  return {
    schema: TIMELINE_SCHEMA_VERSION,
    clips,
    bgm,
    review,
    lastExport
  };
}

export function createTimelineEditorService({
  store,
  workspaces,
  publicDir,
  getConfig,
  resolveTimelineReviewSetting,
  geminiClientFactory
}) {
  async function resolveContext(input = {}) {
    const { projectId, runId, variantId, revision } = input;
    if (![projectId, runId, variantId, revision].every((s) => typeof s === "string" && SEGMENT_RE.test(s))) {
      fail("时间轴项目标识无效。", 400, "TIMELINE_ID_INVALID");
    }
    const manifest = await store.readManifest(projectId, runId);
    const artifactId = `animationPlan:${variantId}`;
    const artifact = manifest.artifacts.find((a) => a.artifactId === artifactId && a.revision === revision);
    if (manifest.latest[artifactId] !== revision || artifact?.status !== "current") {
      fail("分镜版本已变化，请刷新页面后重试。", 409, "TIMELINE_PLAN_CHANGED");
    }
    const mediaNamespace = String(artifact.mediaNamespace || "").trim();
    const nsSegments = mediaNamespace.split("/").filter((seg) => SEGMENT_RE.test(seg));
    if (nsSegments.length !== 3) {
      fail("当前分镜尚未分配媒体目录，请先生成至少一条镜头视频。", 409, "TIMELINE_MEDIA_NAMESPACE_MISSING");
    }
    const videoOutputRoot = path.join(publicDir, "generated-videos", ...nsSegments);
    const videoPublicBasePath = `/generated-videos/${nsSegments.join("/")}`;
    const runDir = store.runDirectory(projectId, runId);
    const timelineFile = path.join(runDir, "canvas", `timeline-${variantId}.json`);
    const workDir = path.join(runDir, "media-work", "timeline");
    const workspaceId = manifest.metadata?.browserWorkspaceId || "";
    return {
      projectId,
      runId,
      variantId,
      revision,
      manifest,
      artifact,
      videoOutputRoot,
      videoPublicBasePath,
      timelineFile,
      workDir,
      workspaceId
    };
  }

  async function resolveAndProbeClips(ctx, rawClips = []) {
    if (!Array.isArray(rawClips) || !rawClips.length) {
      fail("时间轴里还没有可用的镜头视频，请先在画布生成至少 1 条镜头视频。", 409, "TIMELINE_NO_CLIPS");
    }
    if (rawClips.length > MAX_CLIPS) {
      fail(`单条时间轴最多支持 ${MAX_CLIPS} 个片段。`, 400, "TIMELINE_TOO_MANY_CLIPS");
    }
    const probeCache = new Map();
    const resolved = [];
    for (let i = 0; i < rawClips.length; i += 1) {
      const clip = normalizeClip(rawClips[i], i);
      const isUploadedAsset = clip.url.startsWith(`${ctx.videoPublicBasePath}/timeline-assets/`);
      const filePath = await resolveTrustedTimelineMediaPath({
        url: clip.url,
        videoOutputRoot: ctx.videoOutputRoot,
        videoPublicBasePath: ctx.videoPublicBasePath,
        allowedExts: [".mp4", ".mov", ".webm"],
        subDir: isUploadedAsset ? "timeline-assets" : ""
      });
      let info = probeCache.get(filePath);
      if (!info) {
        info = await probeMediaFile(filePath);
        probeCache.set(filePath, info);
      }
      const actualDuration = Math.max(TIMELINE_MIN_CLIP_DURATION, info.duration || clip.sourceDuration);
      const normalized = normalizeClip({
        ...clip,
        sourceDuration: actualDuration,
        trimStart: Math.min(clip.trimStart, Math.max(0, roundSec(actualDuration - TIMELINE_MIN_CLIP_DURATION))),
        trimEnd: Math.min(clip.trimEnd, actualDuration)
      }, i);
      resolved.push({
        ...normalized,
        filePath,
        width: info.width,
        height: info.height,
        hasAudio: info.hasAudio
      });
    }
    return resolved;
  }

  async function resolveOptionalBgm(ctx, rawBgm) {
    const bgm = normalizeBgm(rawBgm);
    if (!bgm) return null;
    const filePath = await resolveTrustedTimelineMediaPath({
      url: bgm.url,
      videoOutputRoot: ctx.videoOutputRoot,
      videoPublicBasePath: ctx.videoPublicBasePath,
      allowedExts: Object.values(AUDIO_MIME_EXT),
      subDir: "timeline-assets"
    });
    const info = await probeMediaFile(filePath);
    return {
      ...bgm,
      duration: Math.max(0.5, info.duration || bgm.duration),
      filePath
    };
  }

  function pickTargetDimensions(plan, resolvedClips, maxHeight = 1080) {
    const aspect = String(plan?.productionStrategy?.targetAspectRatio || "").trim();
    const first = resolvedClips[0] || {};
    const portrait = aspect === "9:16" || (first.height > first.width && first.width > 0);
    if (maxHeight <= 720) {
      return portrait ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
    }
    return portrait ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
  }

  async function load(input) {
    const ctx = await resolveContext(input);
    const record = await readJsonFile(ctx.timelineFile);
    return {
      ok: true,
      version: record?.version || 0,
      timeline: record?.timeline || null,
      updatedAt: record?.updatedAt || null
    };
  }

  async function save(input) {
    const ctx = await resolveContext(input);
    const timeline = validateTimelinePayload(input.timeline);
    const saveWork = () => store.withRunLock(ctx.projectId, ctx.runId, async () => {
      const existing = await readJsonFile(ctx.timelineFile);
      const version = (existing?.version || 0) + 1;
      const updatedAt = new Date().toISOString();
      await writeAtomicJson(ctx.timelineFile, {
        version,
        revision: ctx.revision,
        updatedAt,
        timeline
      });
      return { ok: true, version, updatedAt };
    });
    return ctx.workspaceId && workspaces?.keepCanvasRun
      ? workspaces.keepCanvasRun(ctx.workspaceId, { projectId: ctx.projectId, runId: ctx.runId }, saveWork)
      : saveWork();
  }

  async function probe(input) {
    const ctx = await resolveContext(input);
    const resolved = await resolveAndProbeClips(ctx, input.clips || []);
    return {
      ok: true,
      clips: resolved.map((c) => ({
        id: c.id,
        shotId: c.shotId,
        url: c.url,
        sourceDuration: c.sourceDuration,
        width: c.width,
        height: c.height,
        hasAudio: c.hasAudio
      }))
    };
  }

  async function uploadBgm(input) {
    const ctx = await resolveContext(input);
    const dataUrl = String(input.dataUrl || "").trim();
    const match = dataUrl.match(/^data:([^;,]*)?(?:;[^,]*)?;base64,([a-zA-Z0-9+/=\s]+)$/);
    if (!match) {
      fail("背景音乐格式无效，请上传 MP3、WAV、M4A 或 OGG 音频文件。", 400, "TIMELINE_BGM_INVALID");
    }
    const mimeType = String(match[1] || "").trim().toLowerCase();
    const filenameExt = path.extname(String(input.filename || "")).toLowerCase();
    const allowedAudioExts = Object.values(AUDIO_MIME_EXT);
    let ext = AUDIO_MIME_EXT[mimeType];
    if (!ext && (!mimeType || mimeType === "application/octet-stream") && allowedAudioExts.includes(filenameExt)) {
      ext = filenameExt;
    }
    if (!ext) {
      fail(`暂不支持的音频格式：${mimeType || filenameExt || "未知"}`, 400, "TIMELINE_BGM_UNSUPPORTED");
    }
    const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (buffer.length < 64 || buffer.length > MAX_BGM_BYTES) {
      fail("背景音乐文件大小超出限制（最大 25MB）。", 400, "TIMELINE_BGM_SIZE");
    }
    const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 20);
    const assetsDir = path.join(ctx.videoOutputRoot, "timeline-assets");
    const filename = `bgm-${hash}${ext}`;
    const outFile = path.join(assetsDir, filename);

    await store.withRunLock(ctx.projectId, ctx.runId, async () => {
      await fs.mkdir(assetsDir, { recursive: true });
      const temp = `${outFile}.${randomUUID()}.tmp`;
      await fs.writeFile(temp, buffer);
      await replaceFile(temp, outFile);
    });

    const info = await probeMediaFile(outFile);
    if (!info.hasAudio || info.duration < 0.5) {
      await fs.unlink(outFile).catch(() => {});
      fail("上传的音频文件无法解码或时长不足 0.5 秒。", 400, "TIMELINE_BGM_DECODE_FAILED");
    }
    const displayName = String(input.filename || `背景音乐${ext}`).trim().slice(0, 80) || `背景音乐${ext}`;
    return {
      ok: true,
      bgm: normalizeBgm({
        id: `bgm-${hash}`,
        name: displayName,
        url: `${ctx.videoPublicBasePath}/timeline-assets/${encodeURIComponent(filename)}`,
        duration: info.duration,
        trimStart: 0,
        trimEnd: info.duration,
        volume: 0.28,
        fadeIn: 0.4,
        fadeOut: 1.2,
        loop: true,
        duckRanges: []
      })
    };
  }

  async function uploadVideo(input) {
    const ctx = await resolveContext(input);
    const dataUrl = String(input.dataUrl || "").trim();
    const match = dataUrl.match(/^data:([^;,]*)?(?:;[^,]*)?;base64,([a-zA-Z0-9+/=\s]+)$/);
    if (!match) {
      fail("本地视频格式无效，请上传 MP4、MOV 或 WEBM 视频文件。", 400, "TIMELINE_VIDEO_INVALID");
    }
    const mimeType = String(match[1] || "").trim().toLowerCase();
    const filenameExt = path.extname(String(input.filename || "")).toLowerCase();
    const allowedVideoExts = Object.values(VIDEO_MIME_EXT);
    let ext = VIDEO_MIME_EXT[mimeType];
    if (!ext && (!mimeType || mimeType === "application/octet-stream") && allowedVideoExts.includes(filenameExt)) {
      ext = filenameExt;
    }
    if (!ext) {
      fail(`暂不支持的视频格式：${mimeType || filenameExt || "未知"}`, 400, "TIMELINE_VIDEO_UNSUPPORTED");
    }
    const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (buffer.length < 128 || buffer.length > MAX_VIDEO_BYTES) {
      fail("本地视频文件大小超出限制（单段最大 50MB）。", 400, "TIMELINE_VIDEO_SIZE");
    }
    const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 20);
    const assetsDir = path.join(ctx.videoOutputRoot, "timeline-assets");
    const filename = `clip-${hash}${ext}`;
    const outFile = path.join(assetsDir, filename);

    await store.withRunLock(ctx.projectId, ctx.runId, async () => {
      await fs.mkdir(assetsDir, { recursive: true });
      const temp = `${outFile}.${randomUUID()}.tmp`;
      await fs.writeFile(temp, buffer);
      await replaceFile(temp, outFile);
    });

    const info = await probeMediaFile(outFile);
    if (!info.hasVideo || info.duration < TIMELINE_MIN_CLIP_DURATION) {
      await fs.unlink(outFile).catch(() => {});
      fail("上传的视频文件无法解码或时长过短。", 400, "TIMELINE_VIDEO_DECODE_FAILED");
    }
    const displayName = String(input.filename || `本地视频${ext}`).replace(/\.[^.]+$/u, "").trim().slice(0, 24) || "本地视频";
    return {
      ok: true,
      clip: {
        shotId: `LOCAL-${hash.slice(0, 4).toUpperCase()}`,
        label: displayName,
        url: `${ctx.videoPublicBasePath}/timeline-assets/${encodeURIComponent(filename)}`,
        sourceDuration: info.duration,
        width: info.width,
        height: info.height,
        hasAudio: info.hasAudio
      }
    };
  }

  async function review(input) {
    const ctx = await resolveContext(input);
    const config = getConfig();
    const setting = resolveTimelineReviewSetting(input.modelOverrides || {});
    if (setting.provider !== "Gemini") {
      fail(`剪辑 AI 审片需要支持原生视频输入的 Gemini 模型，当前配置为 ${setting.provider}。请在模型设置中切换为 Gemini 4。`, 400, "TIMELINE_REVIEW_PROVIDER_UNSUPPORTED");
    }
    if (!config.gemini?.enabled) {
      fail("未配置 GEMINI_API_KEY，无法运行剪辑 AI 全片审片。", 409, "TIMELINE_REVIEW_GEMINI_UNCONFIGURED");
    }

    const resolvedClips = await resolveAndProbeClips(ctx, input.clips || []);
    const resolvedBgm = await resolveOptionalBgm(ctx, input.bgm || null);
    const plan = await store.readArtifactContent(ctx.manifest, ctx.artifact);

    await fs.mkdir(ctx.workDir, { recursive: true });
    const sig = timelineSignature(resolvedClips, resolvedBgm);
    const sigHash = createHash("sha256").update(sig).digest("hex").slice(0, 16);
    const previewFile = path.join(ctx.workDir, `review-${sigHash}.mp4`);

    const dims = pickTargetDimensions(plan, resolvedClips, 720);
    await runFfmpegWithCodecFallback((codec) => buildFfmpegTimelineArgs({
      resolvedClips,
      resolvedBgm,
      outputPath: previewFile,
      targetWidth: dims.width,
      targetHeight: dims.height,
      videoBitrate: "1000k",
      audioBitrate: "96k",
      videoCodec: codec
    }));

    const platforms = Array.isArray(input.platforms) && input.platforms.length
      ? input.platforms.filter((p) => Object.hasOwn(PLATFORM_LABELS, p))
      : ["douyin", "bilibili", "xiaohongshu"];

    // Detect per-clip active audio/speech ranges in parallel (~30ms/clip) so Gemini & our trim guard protect voices!
    const audioByPath = new Map();
    await Promise.all([...new Map(resolvedClips.map((c) => [c.filePath, c])).values()].map(async (c) => {
      const info = c.hasAudio
        ? await detectAudioActivityRegions(c.filePath, c.sourceDuration)
        : { activeRanges: [], silenceRanges: [] };
      audioByPath.set(c.filePath, info);
    }));
    const audioActivityByClipId = new Map(resolvedClips.map((c) => [c.id, audioByPath.get(c.filePath) || { activeRanges: [], silenceRanges: [] }]));
    const dialogueByShotId = extractShotDialogueMap(plan);

    const { systemPrompt, userPrompt } = buildTimelineReviewPrompts({
      title: plan?.title || ctx.variantId,
      premise: plan?.storyPremise || plan?.logline || "",
      clips: resolvedClips,
      platforms,
      hasBgm: Boolean(resolvedBgm),
      audioActivityByClipId,
      dialogueByShotId
    });

    const client = geminiClientFactory
      ? geminiClientFactory({ ...config.gemini, model: setting.model, thinkingLevel: setting.thinkingLevel || "", maxCompletionTokens: 32768 })
      : new GeminiClient({
        ...config.gemini,
        model: setting.model,
        thinkingLevel: setting.thinkingLevel || "",
        maxCompletionTokens: 32768
      });

    const t0 = Date.now();
    let usage = null;
    try {
      const rawJson = await client.withUploadedFile(
        { filePath: previewFile, mimeType: "video/mp4", displayName: `timeline-${ctx.variantId}-${sigHash}.mp4` },
        (readyFile) => client.generateJson({
          prompt: userPrompt,
          systemPrompt,
          video: { fileUri: readyFile.uri, mimeType: readyFile.mimeType },
          model: setting.model,
          thinkingLevel: setting.thinkingLevel || undefined,
          maxCompletionTokens: 32768,
          onCompletion: (completion) => { usage = completion?.usage || null; }
        })
      );
      const elapsedSec = roundSec((Date.now() - t0) / 1000);
      const reviewResult = validateAndNormalizeTimelineReview(rawJson, resolvedClips, {
        timelineSignature: sig,
        model: setting.model,
        thinkingLevel: setting.thinkingLevel || "",
        platforms,
        audioActivityByClipId,
        dialogueByShotId
      });

      // Persist review into saved timeline if one exists or create initial record
      await store.withRunLock(ctx.projectId, ctx.runId, async () => {
        const existing = await readJsonFile(ctx.timelineFile);
        const baseTimeline = existing?.timeline
          ? validateTimelinePayload({ ...existing.timeline, clips: resolvedClips, bgm: resolvedBgm || existing.timeline.bgm })
          : { schema: TIMELINE_SCHEMA_VERSION, clips: resolvedClips, bgm: resolvedBgm, review: null, lastExport: null };
        baseTimeline.review = reviewResult;
        await writeAtomicJson(ctx.timelineFile, {
          version: (existing?.version || 0) + 1,
          revision: ctx.revision,
          updatedAt: new Date().toISOString(),
          timeline: baseTimeline
        });
      });

      return {
        ok: true,
        review: reviewResult,
        clips: resolvedClips.map((c) => ({
          id: c.id,
          url: c.url,
          sourceDuration: c.sourceDuration,
          trimStart: c.trimStart,
          trimEnd: c.trimEnd
        })),
        usage,
        elapsedSec,
        model: setting.model,
        thinkingLevel: setting.thinkingLevel || ""
      };
    } finally {
      await fs.unlink(previewFile).catch(() => {});
    }
  }

  async function exportVideo(input) {
    const ctx = await resolveContext(input);
    const resolvedClips = await resolveAndProbeClips(ctx, input.clips || []);
    const resolvedBgm = await resolveOptionalBgm(ctx, input.bgm || null);
    const plan = await store.readArtifactContent(ctx.manifest, ctx.artifact);

    const exportsDir = path.join(ctx.videoOutputRoot, "timeline-exports");
    await fs.mkdir(exportsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const base = safeFilenameBase(plan?.title || ctx.variantId);
    const filename = `${base}-${stamp}.mp4`;
    const outFile = path.join(exportsDir, filename);

    const dims = pickTargetDimensions(plan, resolvedClips, 1080);
    const { codec } = await runFfmpegWithCodecFallback((selectedCodec) => buildFfmpegTimelineArgs({
      resolvedClips,
      resolvedBgm,
      outputPath: outFile,
      targetWidth: dims.width,
      targetHeight: dims.height,
      videoBitrate: "8000k",
      audioBitrate: "192k",
      videoCodec: selectedCodec
    }));

    const [stat, info] = await Promise.all([fs.stat(outFile), probeMediaFile(outFile)]);
    const exportRecord = {
      url: `${ctx.videoPublicBasePath}/timeline-exports/${encodeURIComponent(filename)}`,
      filename,
      durationSeconds: info.duration,
      width: info.width || dims.width,
      height: info.height || dims.height,
      sizeBytes: stat.size,
      codec,
      timelineSignature: timelineSignature(resolvedClips, resolvedBgm),
      exportedAt: new Date().toISOString()
    };

    await store.withRunLock(ctx.projectId, ctx.runId, async () => {
      const existing = await readJsonFile(ctx.timelineFile);
      const baseTimeline = existing?.timeline
        ? validateTimelinePayload({ ...existing.timeline, clips: resolvedClips, bgm: resolvedBgm })
        : validateTimelinePayload({ schema: TIMELINE_SCHEMA_VERSION, clips: resolvedClips, bgm: resolvedBgm, review: null, lastExport: null });
      const updated = { ...baseTimeline, lastExport: exportRecord };
      await writeAtomicJson(ctx.timelineFile, {
        version: (existing?.version || 0) + 1,
        revision: ctx.revision,
        updatedAt: new Date().toISOString(),
        timeline: updated
      });
    });

    return {
      ok: true,
      export: exportRecord,
      clips: resolvedClips.map((c) => ({
        id: c.id,
        url: c.url,
        sourceDuration: c.sourceDuration,
        trimStart: c.trimStart,
        trimEnd: c.trimEnd
      }))
    };
  }

  async function removeSubtitles(input) {
    const ctx = await resolveContext(input);
    const source = await resolveTrustedTimelineMediaPath({
      url:input.url, videoOutputRoot:ctx.videoOutputRoot, videoPublicBasePath:ctx.videoPublicBasePath,
      allowedExts:[".mp4",".mov",".webm"]
    });
    return renderSubtitleCopy(source, input.mode, input.region, file => store.withRunLock(ctx.projectId,ctx.runId,async () => {
      await resolveContext(input);
      const name = "subtitle-free-" + randomUUID() + ".mp4";
      const dir = path.join(ctx.videoOutputRoot,"timeline-assets");
      await fs.mkdir(dir,{recursive:true});
      const dest = path.join(dir,name);
      // The temporary encode and the Run can live on different volumes.
      try { await fs.copyFile(file,dest); }
      catch (error) { await fs.rm(dest,{force:true}); throw error; }
      return {url:ctx.videoPublicBasePath + "/timeline-assets/" + name};
    }));
  }

  const activeUpscaleJobs = new Map();

  function upscaleJobsFileFor(projectId, runId, variantId) {
    return path.join(store.runDirectory(projectId, runId), "canvas", `upscale-jobs-${variantId}.json`);
  }

  function activeUpscaleKey(projectId, runId, variantId, shotId) {
    return `${projectId}/${runId}/${variantId}/${shotId}`;
  }

  async function readPersistedUpscaleJobs(filePath) {
    try {
      const raw = JSON.parse(await fs.readFile(filePath, "utf8"));
      return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    } catch (error) {
      if (error?.code === "ENOENT") return {};
      return {};
    }
  }

  async function writePersistedUpscaleJobs(filePath, jobsMap) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(jobsMap, null, 2), "utf8");
    await replaceFile(tmp, filePath);
  }

  async function saveUpscaleJob(projectId, runId, variantId, shotId, job) {
    const filePath = upscaleJobsFileFor(projectId, runId, variantId);
    await store.withRunLock(projectId, runId, async () => {
      const all = await readPersistedUpscaleJobs(filePath);
      if (job === null) delete all[shotId];
      else all[shotId] = job;
      await writePersistedUpscaleJobs(filePath, all);
    });
  }

  async function upscaleStart(input) {
    const ctx = await resolveContext(input);
    const source = await resolveTrustedTimelineMediaPath({
      url: input.url,
      videoOutputRoot: ctx.videoOutputRoot,
      videoPublicBasePath: ctx.videoPublicBasePath,
      allowedExts: [".mp4", ".mov", ".webm"]
    });
    const options = normalizeUpscaleOptions({
      engine: input.engine,
      resolution: input.resolution,
      preset: input.preset
    });
    const shotId = typeof input.shotId === "string" && SEGMENT_RE.test(input.shotId) ? input.shotId : "shot";
    const key = activeUpscaleKey(ctx.projectId, ctx.runId, ctx.variantId, shotId);
    const existing = activeUpscaleJobs.get(key);
    if (existing && existing.job.status === "running") {
      return { job: structuredClone(existing.job), reused: true };
    }

    const prefix = `${ctx.revision}-${String(ctx.artifact.contentDigest || "").slice(0, 12)}`;
    const now = new Date().toISOString();
    const controller = new AbortController();
    const job = {
      jobId: randomUUID(),
      projectId: ctx.projectId,
      runId: ctx.runId,
      variantId: ctx.variantId,
      revision: ctx.revision,
      shotId,
      sourceUrl: String(input.url || "").split("#")[0],
      engine: options.engine,
      resolution: options.resolution,
      preset: options.preset,
      status: "running",
      stage: "queued",
      stageLabel: "正在启动超清任务…",
      progressPercent: 1,
      completedFrames: 0,
      totalFrames: 0,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      adoptedAt: null,
      result: null,
      error: ""
    };

    let lastDiskWrite = Date.now();
    await saveUpscaleJob(ctx.projectId, ctx.runId, ctx.variantId, shotId, structuredClone(job));

    const runPromise = (async () => {
      try {
        const result = await renderUpscaledVideo(source, options, (file, metadata) => store.withRunLock(ctx.projectId, ctx.runId, async () => {
          await resolveContext(input);
          const name = `${prefix}-${shotId}-upscale-${metadata.resolution}-${randomUUID()}.mp4`;
          await fs.mkdir(ctx.videoOutputRoot, { recursive: true });
          const dest = path.join(ctx.videoOutputRoot, name);
          try { await fs.copyFile(file, dest); }
          catch (error) { await fs.rm(dest, { force: true }); throw error; }
          return {
            url: `${ctx.videoPublicBasePath}/${encodeURIComponent(name)}`,
            ...metadata
          };
        }), {
          signal: controller.signal,
          onProgress: (patch) => {
            Object.assign(job, patch, { updatedAt: new Date().toISOString() });
            const nowMs = Date.now();
            if (nowMs - lastDiskWrite >= 4000) {
              lastDiskWrite = nowMs;
              void saveUpscaleJob(ctx.projectId, ctx.runId, ctx.variantId, shotId, structuredClone(job)).catch(() => {});
            }
          }
        });
        const doneAt = new Date().toISOString();
        Object.assign(job, {
          status: "completed",
          stage: "completed",
          stageLabel: "超清视频已生成",
          progressPercent: 100,
          updatedAt: doneAt,
          finishedAt: doneAt,
          result,
          error: ""
        });
        await saveUpscaleJob(ctx.projectId, ctx.runId, ctx.variantId, shotId, structuredClone(job));
      } catch (error) {
        const endAt = new Date().toISOString();
        const isCancelled = controller.signal.aborted || error?.code === "CANVAS_UPSCALE_CANCELLED";
        Object.assign(job, {
          status: isCancelled ? "cancelled" : "failed",
          stage: isCancelled ? "cancelled" : "failed",
          stageLabel: isCancelled ? "已取消超清" : "超清失败",
          updatedAt: endAt,
          finishedAt: endAt,
          error: isCancelled ? "" : String(error?.message || "视频变超清失败。")
        });
        await saveUpscaleJob(ctx.projectId, ctx.runId, ctx.variantId, shotId, structuredClone(job)).catch(() => {});
      } finally {
        if (activeUpscaleJobs.get(key)?.job.jobId === job.jobId) {
          activeUpscaleJobs.delete(key);
        }
      }
    })();

    activeUpscaleJobs.set(key, { job, controller, promise: runPromise });
    return { job: structuredClone(job), reused: false };
  }

  async function upscaleStatus(input = {}) {
    const { projectId, runId, variantId } = input;
    if (![projectId, runId, variantId].every((s) => typeof s === "string" && SEGMENT_RE.test(s))) {
      fail("时间轴项目标识无效。", 400, "TIMELINE_ID_INVALID");
    }
    const filePath = upscaleJobsFileFor(projectId, runId, variantId);
    const persisted = await readPersistedUpscaleJobs(filePath);
    let dirty = false;
    const merged = {};
    for (const [shotId, record] of Object.entries(persisted)) {
      if (!record || typeof record !== "object") continue;
      const key = activeUpscaleKey(projectId, runId, variantId, shotId);
      const live = activeUpscaleJobs.get(key);
      if (live) {
        merged[shotId] = structuredClone(live.job);
      } else if (record.status === "running") {
        // 服务重启后遗留的 running 记录自动标为 interrupted，防止前端假卡死
        const interrupted = {
          ...record,
          status: "interrupted",
          stage: "interrupted",
          stageLabel: "服务已重启，超清已中断",
          error: "服务已重启，上次超清未完成，可重新开始。",
          updatedAt: new Date().toISOString()
        };
        merged[shotId] = interrupted;
        persisted[shotId] = interrupted;
        dirty = true;
      } else {
        merged[shotId] = record;
      }
    }
    for (const [key, entry] of activeUpscaleJobs.entries()) {
      if (key.startsWith(`${projectId}/${runId}/${variantId}/`)) {
        merged[entry.job.shotId] = structuredClone(entry.job);
      }
    }
    if (dirty) {
      await store.withRunLock(projectId, runId, async () => {
        await writePersistedUpscaleJobs(filePath, persisted);
      }).catch(() => {});
    }
    const jobs = Object.values(merged).filter(Boolean);
    const shotId = typeof input.shotId === "string" && SEGMENT_RE.test(input.shotId) ? input.shotId : "";
    return {
      jobs,
      ...(shotId ? { job: merged[shotId] || null } : {})
    };
  }

  async function upscaleCancel(input = {}) {
    const { projectId, runId, variantId, shotId } = input;
    if (![projectId, runId, variantId, shotId].every((s) => typeof s === "string" && SEGMENT_RE.test(s))) {
      fail("时间轴项目标识无效。", 400, "TIMELINE_ID_INVALID");
    }
    const key = activeUpscaleKey(projectId, runId, variantId, shotId);
    const active = activeUpscaleJobs.get(key);
    if (active) {
      active.controller.abort();
      await active.promise.catch(() => {});
      return { job: structuredClone(active.job), cancelled: true };
    }
    const status = await upscaleStatus({ projectId, runId, variantId, shotId });
    return { job: status.job || null, cancelled: false };
  }

  async function upscaleDismiss(input = {}) {
    const { projectId, runId, variantId, shotId } = input;
    if (![projectId, runId, variantId, shotId].every((s) => typeof s === "string" && SEGMENT_RE.test(s))) {
      fail("时间轴项目标识无效。", 400, "TIMELINE_ID_INVALID");
    }
    const key = activeUpscaleKey(projectId, runId, variantId, shotId);
    if (activeUpscaleJobs.has(key)) {
      return { job: structuredClone(activeUpscaleJobs.get(key).job), dismissed: false };
    }
    if (input.adopted) {
      const filePath = upscaleJobsFileFor(projectId, runId, variantId);
      const persisted = await readPersistedUpscaleJobs(filePath);
      const existing = persisted[shotId];
      if (existing) {
        const updated = { ...existing, adoptedAt: new Date().toISOString() };
        await saveUpscaleJob(projectId, runId, variantId, shotId, updated);
        return { job: updated, dismissed: true };
      }
    }
    await saveUpscaleJob(projectId, runId, variantId, shotId, null);
    return { job: null, dismissed: true };
  }

  async function upscaleVideo(input) {
    const ctx = await resolveContext(input);
    const source = await resolveTrustedTimelineMediaPath({
      url: input.url,
      videoOutputRoot: ctx.videoOutputRoot,
      videoPublicBasePath: ctx.videoPublicBasePath,
      allowedExts: [".mp4", ".mov", ".webm"]
    });
    const shotTag = typeof input.shotId === "string" && SEGMENT_RE.test(input.shotId) ? input.shotId : "shot";
    const prefix = `${ctx.revision}-${String(ctx.artifact.contentDigest || "").slice(0, 12)}`;
    return renderUpscaledVideo(source, {
      engine: input.engine,
      resolution: input.resolution,
      preset: input.preset
    }, (file, metadata) => store.withRunLock(ctx.projectId, ctx.runId, async () => {
      await resolveContext(input);
      const name = `${prefix}-${shotTag}-upscale-${metadata.resolution}-${randomUUID()}.mp4`;
      await fs.mkdir(ctx.videoOutputRoot, { recursive: true });
      const dest = path.join(ctx.videoOutputRoot, name);
      // The temporary encode and the Run can live on different volumes.
      try { await fs.copyFile(file, dest); }
      catch (error) { await fs.rm(dest, { force: true }); throw error; }
      return {
        url: `${ctx.videoPublicBasePath}/${encodeURIComponent(name)}`,
        ...metadata
      };
    }));
  }

  async function request(action, input = {}) {
    if (action === "load") return load(input);
    if (action === "save") return save(input);
    if (action === "probe") return probe(input);
    if (action === "upload-bgm") return uploadBgm(input);
    if (action === "remove-subtitles") return removeSubtitles(input);
    if (action === "upscale-video") return upscaleVideo(input);
    if (action === "upscale-start") return upscaleStart(input);
    if (action === "upscale-status") return upscaleStatus(input);
    if (action === "upscale-cancel") return upscaleCancel(input);
    if (action === "upscale-dismiss") return upscaleDismiss(input);
    if (action === "upload-video") return uploadVideo(input);
    if (action === "review") return review(input);
    if (action === "export") return exportVideo(input);
    fail(`未知的时间轴接口：${action}`, 404, "TIMELINE_ROUTE_NOT_FOUND");
  }

  return {
    request, load, save, probe, uploadBgm, uploadVideo,
    upscaleVideo, upscaleStart, upscaleStatus, upscaleCancel, upscaleDismiss,
    review, exportVideo
  };
}
