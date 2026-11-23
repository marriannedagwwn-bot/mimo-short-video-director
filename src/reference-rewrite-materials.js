// 参考视频的本机素材（2026-10-24）：AI 导演第一步「去配乐与转写」用 buildSourceTranscript，
// 主题变体那一步用 buildContactSheets 切接触表给 Claude 看。设计见 docs/reference-rewrite-2026-10-24.md。
//
// 做法照 10-23 对照实验（reports/reference-rewrite-ab-2026-10-23/）：每秒 2 帧、6×4、每格 320 宽的接触表；
// 原声、人声轨、「原声减音乐」三组 whisper 转写，加人声轨与音效轨的有声区间。实验里手挑的两张关键帧
// 放大图与手截复核的那组无法自动化，去掉了。
//
// 人声轨（2026-10-24 晚）：Bandit 是按影视对白训练的，咕嘎这类尖细的叫声会被分进音效轨，偶尔进音乐轨，
// 对白轨常常是空的。所以分轨之后再用用户外置盘上的 Mel-RoFormer（SAM-Audio-Breath/retain_vocalizations.py，
// 只读调用，模型 SHA-256 由它自己核对）从「原声减对白」里把人声捞回来、与对白轨相加，B 组与人声区间都用它。
// 四支片子的对照见外层「去配乐与转写-调试对照-2026-10-24.md」：一支明显变好、三支持平；whisper 提示词不变
// （提示里写角色名会让有对白的片子整段塌掉）。配乐里有人唱歌时，歌词也会进这条人声轨。
//
// 转写（2026-10-24 夜）用 mlx-whisper 在 Apple GPU 上跑 large-v3-turbo 的 MLX 版：同样四支片子比 CPU 版
// openai-whisper 快 2–8 倍、内存峰值 3.1 GB 对 5.0 GB，有对白的片子一样准。它只有逐字贪心解码，只有叫声的
// 地方会编出几百字的重复串，所以写进转写稿时把连续重复 8 次以上的同一个字或短语压成一次加「（重复 N 次）」。
//
// 两个入口都先把页面工作区里的副本复制进 Run 的 media-work 并核对 SHA-256，与 Run 记录的不符就 409。
// 所有子进程都有超时并用 SIGKILL 收尾；执行器可注入，测试不跑真的 ffmpeg / Bandit / whisper。
// 临时目录在 Run 目录的 media-work/ 下（页面关闭时随 Run 一起清掉），用完就删；
// 每一步开始前复核页面工作区还活着（manifest 还在），不往已清理的 Run 里写东西。
import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createUniqueDirectory } from "./unique-directory.js";
import { assertWorkspaceMediaLifetime, requireWorkspaceMediaDirectory } from "./workspace-media-lifetime.js";
import {
  REFERENCE_REWRITE_MAX_VIDEO_SECONDS,
  contactSheetFps
} from "../public/reference-rewrite.js";

const defaultExec = promisify(execFileCallback);
const STEMS_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "tools", "reference-audio-stems.py");
const VOCAL_RECOVERY_SCRIPT = "retain_vocalizations.py";
const VOCAL_RECOVERY_MODEL = path.join("models", "mel-roformer-kim-vocal-2", "model.safetensors");
export const VOICE_RECOVERY = "mel-roformer-kim-vocal-2";

export const CONTACT_SHEET_COLUMNS = 6;
export const CONTACT_SHEET_ROWS = 4;
export const CONTACT_SHEET_CELL_WIDTH = 320;
const WHISPER_INITIAL_PROMPT = "以下是普通话的句子，使用简体中文。";
// 连续重复这么多次才压缩：实测真实的笑声、拟声最多五六次（「哈哈哈哈哈」「嘭嘭嘭嘭嘭」），编出来的串几十到几百次。
export const REPEAT_COLLAPSE_MIN = 8;
const REPEAT_PATTERN = new RegExp(`(\\S{1,8}?)((?:[\\s、，,。.!！?？~～…]*\\1){${REPEAT_COLLAPSE_MIN - 1},})`, "gu");
export const WHISPER_ENGINE = "mlx-whisper";

// 超时：抽帧、解音轨各 2 分钟；Bandit、人声捞回与每一次 whisper 各 10 分钟
// （51 秒的片子实测 Bandit 与 whisper 各 1 分钟左右，96 秒的片子人声捞回约 1 分钟）。
const TIMEOUTS = Object.freeze({ probe: 30_000, ffmpeg: 120_000, bandit: 600_000, vocalRecovery: 600_000, activity: 120_000, whisper: 600_000, version: 10_000 });
// 子进程跑着时每 20 秒续一次看门狗；每一步给 15 分钟的无进展窗口，比最长的子进程超时多 5 分钟。
const HEARTBEAT_INTERVAL_MS = 20_000;
export const REFERENCE_REWRITE_STEP_STALL_MS = 900_000;

export class ReferenceRewriteMaterialsError extends Error {
  constructor(message, { code = "REFERENCE_REWRITE_MATERIALS_FAILED", httpStatus = 500, cause = null } = {}) {
    super(message);
    this.name = "ReferenceRewriteMaterialsError";
    this.code = code;
    this.httpStatus = httpStatus;
    if (cause) this.cause = cause;
  }
}

/**
 * 本机工具是否齐全。只查存在与可执行，不跑模型；Bandit checkpoint 的 SHA-256 在分轨脚本里核对。
 * @returns {Promise<{available:boolean, reason:string, missing:string[]}>}
 */
export async function sourceTranscriptToolStatus(tools = {}, { exec = defaultExec } = {}) {
  const missing = [];
  for (const binary of ["ffmpeg", "ffprobe"]) {
    try {
      await exec(binary, ["-version"], { timeout: TIMEOUTS.version, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 });
    } catch {
      missing.push(`${binary}（命令行里找不到）`);
    }
  }
  if (!tools.banditDir) missing.push("REFERENCE_REWRITE_BANDIT_DIR 没有设置");
  else {
    if (!(await isFile(banditPython(tools)))) missing.push(`Bandit 的 Python 不在：${banditPython(tools)}（外置盘没挂上？）`);
    if (!(await isFile(path.join(tools.banditDir, "models", "checkpoint-multi.ckpt")))) missing.push("Bandit 的 checkpoint-multi.ckpt 不在");
  }
  if (!tools.vocalRecoveryDir) missing.push("REFERENCE_REWRITE_VOCAL_RECOVERY_DIR 没有设置");
  else {
    if (!(await isFile(vocalRecoveryPython(tools)))) missing.push(`人声捞回的 Python 不在：${vocalRecoveryPython(tools)}（外置盘没挂上？）`);
    if (!(await isFile(path.join(tools.vocalRecoveryDir, VOCAL_RECOVERY_SCRIPT)))) missing.push(`人声捞回脚本 ${VOCAL_RECOVERY_SCRIPT} 不在`);
    if (!(await isFile(path.join(tools.vocalRecoveryDir, VOCAL_RECOVERY_MODEL)))) missing.push("Mel-RoFormer 模型 model.safetensors 不在");
  }
  if (!tools.whisperBin) missing.push("REFERENCE_REWRITE_WHISPER_BIN 没有设置（要指向 mlx_whisper）");
  else if (!(await isExecutable(tools.whisperBin))) missing.push(`mlx_whisper 不在或不能执行：${tools.whisperBin}`);
  const modelDir = whisperModelDirectory(tools);
  if (!(await isFile(path.join(modelDir, "config.json"))) || !(await isFile(path.join(modelDir, "weights.safetensors")))) {
    missing.push(`whisper 模型不在：${modelDir}（要有 MLX 格式的 config.json 与 weights.safetensors，不会自动下载）`);
  }
  return {
    available: missing.length === 0,
    reason: missing.length ? `去配乐与转写用不了：${missing.join("；")}` : "",
    missing
  };
}

/**
 * AI 导演第一步：去配乐与转写。返回转写稿正文与处理参数。
 * @param {object} options
 * @param {string} options.sourcePath 页面工作区里的参考视频副本
 * @param {string} options.expectedDigest Run 元数据记的 sourceVideoDigest
 * @param {string} options.workRoot Run 目录下的 media-work
 * @param {string} options.lifetimeFile Run 的 manifest；它不在了就说明页面已关闭
 * @param {object} options.tools config.referenceRewrite
 * @param {(stepKey:string)=>Promise<void>} [options.onStep] 每步开始时调用（写进度、续看门狗）
 * @param {()=>Promise<void>} [options.heartbeat] 子进程跑着时定期调用
 */
export async function buildSourceTranscript({ tools, onStep = async () => {}, ...options }) {
  return withVerifiedSource(options, async ({ videoPath, probe, workDir, run, lifetimeFile }) => {
    if (!probe.hasAudio) {
      return { durationSeconds: probe.durationSeconds, hasAudio: false, text: NO_AUDIO_TRANSCRIPT, separator: "", whisperModel: "" };
    }
    await onStep("separate");
    await assertWorkspaceMediaLifetime(lifetimeFile);
    const audioDir = path.join(workDir, "audio");
    await fs.mkdir(audioDir);
    const originalWav = path.join(audioDir, "original.wav");
    await run("ffmpeg", ["-nostdin", "-v", "error", "-n", "-i", videoPath, "-map", "0:a:0", "-vn", "-ar", "48000", "-ac", "2", "-c:a", "pcm_f32le", originalWav], TIMEOUTS.ffmpeg);
    const stemsDir = path.join(audioDir, "stems");
    await run(banditPython(tools), ["-I", STEMS_SCRIPT, "--bandit-dir", tools.banditDir, "--input", originalWav, "--output-dir", stemsDir], TIMEOUTS.bandit);
    const intervals = JSON.parse(await fs.readFile(path.join(stemsDir, "intervals.json"), "utf8"));
    await assertWorkspaceMediaLifetime(lifetimeFile);
    const voiceWav = path.join(audioDir, "voice.wav");
    await run(vocalRecoveryPython(tools), [
      "-I", "-B", path.join(tools.vocalRecoveryDir, VOCAL_RECOVERY_SCRIPT),
      "--input", originalWav, "--speech", path.join(stemsDir, "speech.wav"), "--output", voiceWav
    ], TIMEOUTS.vocalRecovery, { env: isolatedToolEnv() });
    const voiceIntervalsFile = path.join(audioDir, "voice-intervals.json");
    await run(banditPython(tools), ["-I", STEMS_SCRIPT, "--activity-input", voiceWav, "--activity-output", voiceIntervalsFile], TIMEOUTS.activity);
    intervals.voice = JSON.parse(await fs.readFile(voiceIntervalsFile, "utf8")).spans;

    await onStep("transcribe");
    await assertWorkspaceMediaLifetime(lifetimeFile);
    const transcripts = {};
    for (const [key, file] of [["original", originalWav], ["voice", voiceWav], ["noBgm", path.join(stemsDir, "no_bgm.wav")]]) {
      const mono = path.join(audioDir, `${key}-16k.wav`);
      await run("ffmpeg", ["-nostdin", "-v", "error", "-n", "-i", file, "-ar", "16000", "-ac", "1", mono], TIMEOUTS.ffmpeg);
      transcripts[key] = await transcribe(run, tools, mono, path.join(audioDir, `whisper-${key}`));
    }
    await assertWorkspaceMediaLifetime(lifetimeFile);
    return {
      durationSeconds: probe.durationSeconds,
      hasAudio: true,
      text: formatReferenceTranscript({ transcripts, intervals, whisperModel: tools.whisperModel }),
      separator: "bandit-v2-multi",
      voiceRecovery: VOICE_RECOVERY,
      whisperEngine: WHISPER_ENGINE,
      whisperModel: tools.whisperModel
    };
  });
}

/**
 * 主题变体那一步：把整支视频按每秒 2 帧（超过 120 秒改 1 帧）拼成 6×4 的接触表，给模型看。
 * 参数与 buildSourceTranscript 相同（不需要 tools）。
 */
export async function buildContactSheets(options) {
  return withVerifiedSource(options, async ({ videoPath, probe, workDir, run, lifetimeFile }) => {
    const sheets = await makeContactSheets(run, videoPath, workDir, probe.durationSeconds, lifetimeFile);
    await assertWorkspaceMediaLifetime(lifetimeFile);
    return { durationSeconds: probe.durationSeconds, ...sheets };
  });
}

const INLINE_VIDEO_MIME_BY_EXT = Object.freeze({
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo"
});

function resolveInlineVideoMimeType(mimeType, fileName = "") {
  const normalized = String(mimeType || "").trim().toLowerCase().split(";")[0].trim();
  if (/^video\/[\w.+-]+$/u.test(normalized)) return normalized;
  const ext = path.extname(String(fileName || "")).toLowerCase();
  return INLINE_VIDEO_MIME_BY_EXT[ext] || "";
}

/**
 * 给支持原生视频的供应商（如 Gemini）准备已核对 SHA-256 的参考视频素材：
 * - ≤ inlineMaxBytes：内联读取为 base64 data URL（mode: "inline"）；
 * - > inlineMaxBytes 且 < fileUploadMaxBytes：流式核对 SHA-256 并返回可上传路径（mode: "fileUpload"），
 *   提供 workRoot 时在 Run 的 media-work 下生成隔离副本并在调用方 cleanup() 时删除；
 * - ≥ fileUploadMaxBytes 或非可识别视频 MIME：返回 { included: false, mode: "contactSheets" }，平滑退回接触表；
 * - 文件摘要与 Run 记录不符时抛 409 TASK_SOURCE_VIDEO_DIGEST_MISMATCH。
 */
export async function prepareVerifiedNativeVideo({
  sourcePath,
  expectedDigest,
  mimeType = "",
  fileName = "",
  inlineMaxBytes,
  fileUploadMaxBytes = 0,
  workRoot = "",
  lifetimeFile = ""
} = {}) {
  if (lifetimeFile) await assertWorkspaceMediaLifetime(lifetimeFile);
  const resolvedMime = resolveInlineVideoMimeType(mimeType, fileName);
  if (!resolvedMime) {
    return { included: false, mode: "contactSheets", reason: "参考视频缺少可识别的视频 MIME 类型，改用接触表。", size: 0 };
  }
  const hasInlineLimit = Number.isFinite(inlineMaxBytes) && inlineMaxBytes > 0;
  const hasUploadLimit = Number.isFinite(fileUploadMaxBytes) && fileUploadMaxBytes > 0;
  const displayName = path.basename(String(fileName || "reference-video")).trim() || "reference-video";
  let handle;
  let needsSnapshotUpload = false;
  let knownSize = 0;
  try {
    handle = await fs.open(String(sourcePath || ""), fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const before = await handle.stat();
    if (!before.isFile() || before.size < 8) throw new Error("不是有效的文件");
    knownSize = before.size;
    const withinInline = !hasInlineLimit || before.size <= inlineMaxBytes;
    if (withinInline) {
      const hash = createHash("sha256");
      const chunks = [];
      const buffer = Buffer.alloc(Math.min(before.size, 4 * 1024 * 1024));
      let position = 0;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
        if (!bytesRead) break;
        const chunk = Buffer.from(buffer.subarray(0, bytesRead));
        hash.update(chunk);
        chunks.push(chunk);
        position += bytesRead;
      }
      const after = await handle.stat();
      if (position !== after.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
        throw new Error("读取期间文件发生变化");
      }
      const digest = hash.digest("hex");
      if (digest !== String(expectedDigest || "").toLowerCase()) {
        throw new ReferenceRewriteMaterialsError("参考视频副本和这个 Run 记录的不是同一个文件，请重新上传同一支视频。", {
          code: "TASK_SOURCE_VIDEO_DIGEST_MISMATCH", httpStatus: 409
        });
      }
      if (lifetimeFile) await assertWorkspaceMediaLifetime(lifetimeFile);
      return {
        included: true,
        mode: "inline",
        mimeType: resolvedMime,
        size: after.size,
        dataUrl: `data:${resolvedMime};base64,${Buffer.concat(chunks).toString("base64")}`,
        cleanup: async () => {}
      };
    }
    if (!hasUploadLimit || before.size >= fileUploadMaxBytes) {
      return {
        included: false,
        mode: "contactSheets",
        reason: hasUploadLimit
          ? `参考视频大小 ${before.size} 字节达到或超过云端文件上传上限 ${fileUploadMaxBytes} 字节，改用接触表。`
          : `参考视频大小 ${before.size} 字节超过直传上限 ${inlineMaxBytes} 字节，改用接触表。`,
        size: before.size
      };
    }
    if (workRoot && lifetimeFile) {
      needsSnapshotUpload = true;
    } else {
      const hash = createHash("sha256");
      const buffer = Buffer.alloc(Math.min(before.size, 8 * 1024 * 1024));
      let position = 0;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
        if (!bytesRead) break;
        hash.update(buffer.subarray(0, bytesRead));
        position += bytesRead;
      }
      const after = await handle.stat();
      if (position !== after.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
        throw new Error("读取期间文件发生变化");
      }
      const digest = hash.digest("hex");
      if (digest !== String(expectedDigest || "").toLowerCase()) {
        throw new ReferenceRewriteMaterialsError("参考视频副本和这个 Run 记录的不是同一个文件，请重新上传同一支视频。", {
          code: "TASK_SOURCE_VIDEO_DIGEST_MISMATCH", httpStatus: 409
        });
      }
      if (lifetimeFile) await assertWorkspaceMediaLifetime(lifetimeFile);
      return {
        included: true,
        mode: "fileUpload",
        mimeType: resolvedMime,
        size: after.size,
        filePath: String(sourcePath),
        displayName,
        cleanup: async () => {}
      };
    }
  } catch (error) {
    if (error instanceof ReferenceRewriteMaterialsError || error?.code === "BROWSER_WORKSPACE_MEDIA_CLOSED") throw error;
    throw new ReferenceRewriteMaterialsError(`参考视频副本读不出来：${error.message || "文件不可用"}。请重新上传同一支视频。`, {
      code: "TASK_SOURCE_MEDIA_REQUIRED", httpStatus: 409, cause: error
    });
  } finally {
    await handle?.close().catch(() => {});
  }

  if (needsSnapshotUpload) {
    const workDir = await createWorkDirectory(workRoot, lifetimeFile);
    try {
      const verifiedPath = path.join(workDir, "source.bin");
      const digest = await copyWithDigest(sourcePath, verifiedPath);
      if (digest !== String(expectedDigest || "").toLowerCase()) {
        throw new ReferenceRewriteMaterialsError("参考视频副本和这个 Run 记录的不是同一个文件，请重新上传同一支视频。", {
          code: "TASK_SOURCE_VIDEO_DIGEST_MISMATCH", httpStatus: 409
        });
      }
      await assertWorkspaceMediaLifetime(lifetimeFile);
      return {
        included: true,
        mode: "fileUpload",
        mimeType: resolvedMime,
        size: knownSize,
        filePath: verifiedPath,
        displayName,
        cleanup: async () => {
          await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
      };
    } catch (error) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }
  return { included: false, mode: "contactSheets", reason: "参考视频不可用，改用接触表。", size: 0 };
}

/**
 * 给支持原生视频的供应商（如 Gemini）直接读取已核对 SHA-256 的参考视频 data URL。
 * 超出上限或非可识别视频 MIME 时返回 { included: false }，由调用方平滑退回接触表；
 * 文件摘要与 Run 记录不符时抛 409 TASK_SOURCE_VIDEO_DIGEST_MISMATCH。
 */
export async function readVerifiedInlineVideo({
  sourcePath,
  expectedDigest,
  mimeType = "",
  fileName = "",
  maxBytes,
  lifetimeFile = ""
} = {}) {
  const prepared = await prepareVerifiedNativeVideo({
    sourcePath,
    expectedDigest,
    mimeType,
    fileName,
    inlineMaxBytes: maxBytes,
    fileUploadMaxBytes: 0,
    lifetimeFile
  });
  if (!prepared.included) return { included: false, reason: prepared.reason, size: prepared.size };
  return { included: true, mimeType: prepared.mimeType, size: prepared.size, dataUrl: prepared.dataUrl };
}

// 两个入口共用：建临时目录 → 复制副本并核 SHA-256 → ffprobe 与时长上限 → 做事 → 删临时目录。
async function withVerifiedSource({ sourcePath, expectedDigest, workRoot, lifetimeFile, heartbeat = async () => {}, exec = defaultExec }, action) {
  const workDir = await createWorkDirectory(workRoot, lifetimeFile);
  const run = (file, args, timeout, extra = {}) => withHeartbeat(heartbeat, () => exec(file, args, {
    timeout, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, ...extra
  }));
  try {
    const videoPath = path.join(workDir, "source.bin");
    const digest = await copyWithDigest(sourcePath, videoPath);
    if (digest !== String(expectedDigest || "").toLowerCase()) {
      throw new ReferenceRewriteMaterialsError("参考视频副本和这个 Run 记录的不是同一个文件，请重新上传同一支视频。", {
        code: "TASK_SOURCE_VIDEO_DIGEST_MISMATCH", httpStatus: 409
      });
    }
    const probe = await probeVideo(run, videoPath);
    if (probe.durationSeconds > REFERENCE_REWRITE_MAX_VIDEO_SECONDS) {
      throw new ReferenceRewriteMaterialsError(`参考视频 ${Math.round(probe.durationSeconds)} 秒，超过 ${REFERENCE_REWRITE_MAX_VIDEO_SECONDS} 秒的上限。`, {
        code: "REFERENCE_REWRITE_VIDEO_TOO_LONG", httpStatus: 400
      });
    }
    return await action({ videoPath, probe, workDir, run, lifetimeFile });
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

const NO_AUDIO_TRANSCRIPT = "# 音频转写资料\n\n这支参考视频没有音轨，没有可转写的声音。";

/**
 * 转写稿：与实验的 materials/transcript.md 同一结构（A/B/C 三组转写＋E 组有声区间），去掉了手截复核的 D 组。
 * B 组与 E 组的人声轨是「Bandit 对白＋Mel-RoFormer 捞回的人声」（transcripts.voice、intervals.voice）。
 */
export function formatReferenceTranscript({ transcripts, intervals, whisperModel }) {
  // whisper 按词对时间时偶尔把一个汉字的 UTF-8 字节切开，解出来是替换字符「�」；它不是任何字，去掉。
  const block = (segments) => {
    const lines = (segments || []).map((segment) => `${clock(segment.start)}–${clock(segment.end)}  ${collapseRepeats(String(segment.text || "").replace(/\uFFFD/gu, "")).trim()}`)
      .filter((line) => !/\s$/u.test(line));
    return lines.length ? `\`\`\`\n${lines.join("\n")}\n\`\`\`` : "（没有识别出字）";
  };
  const spans = (list) => (list || []).map(([start, end]) => `${start.toFixed(2)}–${end.toFixed(2)}`).join("、") || "（没有）";
  return `# 音频转写资料

处理方法：原片音轨用 Bandit v2 Multi 分成对白、音乐、音效三轨；Bandit 会把尖细的叫声、笑声分进音效轨或音乐轨，所以再用 Mel-RoFormer 从对白以外的部分把人声捞回来，与对白轨合成人声轨。最后用 mlx-whisper（${whisperModel} 模型，中文）转写。whisper 只出文字和时间，**不标说话人**；同音错字和凭空编出来的句子都可能有，连续重复 ${REPEAT_COLLAPSE_MIN} 次以上的同一个字或短语只写一次并注明重复了几次。配乐里如果有人唱歌，歌词也会进人声轨。

## A. 原声直接转写（没去配乐）

${block(transcripts.original)}

## B. 人声轨转写（Bandit 对白＋捞回的叫声、笑声）

${block(transcripts.voice)}

## C. 原声减去音乐轨（人声＋音效）转写

${block(transcripts.noBgm)}

## E. 各轨有明显声音的时间段（每 ${intervals?.cellSeconds ?? 0.25} 秒一格，响度高于 ${intervals?.thresholdDb ?? -30} dB）

- 人声轨：${spans(intervals?.voice)}
- 音效轨：${spans(intervals?.sfx)}`;
}

async function createWorkDirectory(workRoot, lifetimeFile) {
  if (!workRoot || !lifetimeFile) throw new ReferenceRewriteMaterialsError("处理参考视频必须在页面工作区的 Run 里运行");
  const root = path.resolve(workRoot);
  await assertWorkspaceMediaLifetime(lifetimeFile);
  if (path.dirname(root) !== path.dirname(path.resolve(lifetimeFile))) {
    throw new ReferenceRewriteMaterialsError("临时目录必须位于当前 Run 目录内");
  }
  try {
    // 不递归：Run 目录被清掉后绝不顺手重建。
    await fs.mkdir(root, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  await requireWorkspaceMediaDirectory(root, lifetimeFile);
  return createUniqueDirectory(path.join(root, "reference-video-"));
}

// 照 snapshotTrustedPreviousVideo 的写法：O_NOFOLLOW 打开、边读边算 SHA-256、独占写出。
async function copyWithDigest(sourcePath, targetPath) {
  let handle;
  try {
    handle = await fs.open(String(sourcePath || ""), fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const before = await handle.stat();
    if (!before.isFile() || before.size < 8) throw new Error("不是有效的文件");
    const hash = createHash("sha256");
    const output = await fs.open(targetPath, "wx", 0o600);
    try {
      const buffer = Buffer.alloc(8 * 1024 * 1024);
      let position = 0;
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
        if (!bytesRead) break;
        const chunk = buffer.subarray(0, bytesRead);
        hash.update(chunk);
        await output.write(chunk);
        position += bytesRead;
      }
      const after = await handle.stat();
      if (position !== after.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error("读取期间文件发生变化");
    } finally {
      await output.close();
    }
    return hash.digest("hex");
  } catch (error) {
    if (error instanceof ReferenceRewriteMaterialsError) throw error;
    throw new ReferenceRewriteMaterialsError(`参考视频副本读不出来：${error.message || "文件不可用"}。请重新上传同一支视频。`, {
      code: "TASK_SOURCE_MEDIA_REQUIRED", httpStatus: 409, cause: error
    });
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function probeVideo(run, videoPath) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", videoPath], TIMEOUTS.probe);
  let parsed;
  try { parsed = JSON.parse(stdout); } catch { parsed = null; }
  const durationSeconds = Number(parsed?.format?.duration);
  const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
  if (!(durationSeconds > 0) || !streams.some((stream) => stream.codec_type === "video")) {
    throw new ReferenceRewriteMaterialsError("读不出参考视频的时长或画面。", { code: "REFERENCE_REWRITE_VIDEO_INVALID", httpStatus: 400 });
  }
  return { durationSeconds, hasAudio: streams.some((stream) => stream.codec_type === "audio") };
}

// 先按帧率抽出单帧、数清楚有几帧，再拼成 6×4 的接触表：最后一张不满时才能如实写「只有前 N 格有画面」。
async function makeContactSheets(run, videoPath, workDir, durationSeconds, lifetimeFile) {
  const fps = contactSheetFps(durationSeconds);
  const framesDir = path.join(workDir, "frames");
  const sheetsDir = path.join(workDir, "sheets");
  await assertWorkspaceMediaLifetime(lifetimeFile);
  await fs.mkdir(framesDir);
  await fs.mkdir(sheetsDir);
  await run("ffmpeg", ["-nostdin", "-v", "error", "-i", videoPath, "-vf", `fps=${fps},scale=${CONTACT_SHEET_CELL_WIDTH}:-2`, "-q:v", "3", path.join(framesDir, "f_%04d.jpg")], TIMEOUTS.ffmpeg);
  const frameCount = (await fs.readdir(framesDir)).filter((name) => /^f_\d{4}\.jpg$/u.test(name)).length;
  if (!frameCount) throw new ReferenceRewriteMaterialsError("没能从参考视频里抽出画面。", { code: "REFERENCE_REWRITE_VIDEO_INVALID", httpStatus: 400 });
  await run("ffmpeg", ["-nostdin", "-v", "error", "-framerate", "1", "-i", path.join(framesDir, "f_%04d.jpg"), "-vf", `tile=${CONTACT_SHEET_COLUMNS}x${CONTACT_SHEET_ROWS}`, "-q:v", "3", path.join(sheetsDir, "s_%02d.jpg")], TIMEOUTS.ffmpeg);
  const perSheet = CONTACT_SHEET_COLUMNS * CONTACT_SHEET_ROWS;
  const sheetFiles = (await fs.readdir(sheetsDir)).filter((name) => /^s_\d{2}\.jpg$/u.test(name)).sort();
  const expected = Math.ceil(frameCount / perSheet);
  if (sheetFiles.length !== expected) {
    throw new ReferenceRewriteMaterialsError(`接触表张数不对：${frameCount} 帧应拼成 ${expected} 张，实际 ${sheetFiles.length} 张。`);
  }
  const images = [];
  const sheets = [];
  for (const [index, name] of sheetFiles.entries()) {
    const bytes = await fs.readFile(path.join(sheetsDir, name));
    images.push({ dataUrl: `data:image/jpeg;base64,${bytes.toString("base64")}` });
    const first = index * perSheet;
    const cells = Math.min(perSheet, frameCount - first);
    sheets.push({ startSeconds: first / fps, endSeconds: (first + cells - 1) / fps, cells });
  }
  return { images, frameCount, layout: { fps, columns: CONTACT_SHEET_COLUMNS, rows: CONTACT_SHEET_ROWS, sheets } };
}

// mlx_whisper 的命令行：--model 给本机的 MLX 模型目录（不给仓库名，免得联网下载），子进程只拿到几个环境变量
// 并设 HF_HUB_OFFLINE；它读音频要用 ffmpeg，所以保留 PATH。
async function transcribe(run, tools, audioPath, outputDir) {
  await fs.mkdir(outputDir);
  const name = path.basename(audioPath, path.extname(audioPath));
  await run(tools.whisperBin, [
    audioPath,
    "--model", whisperModelDirectory(tools),
    "--language", "zh",
    "--condition-on-previous-text", "False",
    // 按词对时间：10-24 本机回放里不开它，人声轨那组整段时间戳往前错了十几秒，静音处还编出一串「好」；
    // 10-23 实验里人声轨与去配乐两组开着它，时间都对得上画面。
    "--word-timestamps", "True",
    "--initial-prompt", WHISPER_INITIAL_PROMPT,
    "--output-dir", outputDir,
    "--output-name", name,
    "--output-format", "json"
  ], TIMEOUTS.whisper, { env: isolatedToolEnv() });
  const file = path.join(outputDir, `${name}.json`);
  const parsed = JSON.parse(await fs.readFile(file, "utf8"));
  return (Array.isArray(parsed?.segments) ? parsed.segments : []).map((segment) => ({
    start: Number(segment.start) || 0,
    end: Number(segment.end) || 0,
    text: String(segment.text || "")
  }));
}

async function withHeartbeat(heartbeat, action) {
  const timer = setInterval(() => { Promise.resolve(heartbeat()).catch(() => {}); }, HEARTBEAT_INTERVAL_MS);
  try {
    return await action();
  } catch (error) {
    if (error instanceof ReferenceRewriteMaterialsError) throw error;
    const detail = String(error?.stderr || error?.message || "").trim().slice(-600);
    const reason = error?.killed || error?.signal === "SIGKILL" ? "超时被终止" : detail || "失败";
    throw new ReferenceRewriteMaterialsError(`本机处理参考视频时出错（${path.basename(String(error?.cmd || error?.path || "子进程").split(" ")[0])}）：${reason}`, { cause: error });
  } finally {
    clearInterval(timer);
  }
}

function banditPython(tools) {
  return path.join(tools.banditDir || "", ".venv", "bin", "python");
}

function vocalRecoveryPython(tools) {
  return path.join(tools.vocalRecoveryDir || "", ".venv", "bin", "python");
}

// 人声捞回与 mlx_whisper 子进程只拿到这几个环境变量：不把服务端的 API 密钥传给外部程序，并禁止它们联网下载模型。
function isolatedToolEnv() {
  const env = { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", PYTHONUNBUFFERED: "1" };
  for (const key of ["PATH", "HOME", "TMPDIR", "LANG"]) if (process.env[key]) env[key] = process.env[key];
  return env;
}

// MLX 模型目录：<REFERENCE_REWRITE_WHISPER_MODEL_DIR>/mlx-whisper-<模型名>，里面是 config.json 与 weights.safetensors。
function whisperModelDirectory(tools) {
  return path.join(tools.whisperModelDir || "", `mlx-whisper-${tools.whisperModel || "large-v3-turbo"}`);
}

/** 把连续重复 REPEAT_COLLAPSE_MIN 次以上的同一个字或短语（≤8 个字，中间可隔空格或标点）压成一次加「（重复 N 次）」。 */
export function collapseRepeats(text) {
  return String(text || "").replace(REPEAT_PATTERN, (match, unit, tail) => `${unit}（重复 ${tail.split(unit).length} 次）`);
}

async function isFile(file) {
  try { return (await fs.stat(file)).isFile(); } catch { return false; }
}

async function isExecutable(file) {
  try {
    await fs.access(file, fsConstants.X_OK);
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

function clock(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = (value - minutes * 60).toFixed(1).padStart(4, "0");
  return `${String(minutes).padStart(2, "0")}:${rest}`;
}

// 演示模式（没有配置任何模型）：不跑本机工具，给一张 16×16 的灰色占位图和一句说明，
// 让页面能免费走完 AI 导演的六步。
const DEMO_SHEET_DATA_URL = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACAoKCwoLDQ0NDQ0NEA8QEBAQEBAQEBAQEBISEhUVFRISEhAQEhIUFBUVFxcXFRUVFRcXGRkZHh4cHCMjJCsrM//EAEoAAQAAAAAAAAAAAAAAAAAAAAABAQAAAAAAAAAAAAAAAAAAAAAQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwAAD//Z";

function demoDuration(durationSeconds) {
  return Math.min(REFERENCE_REWRITE_MAX_VIDEO_SECONDS, Math.max(1, Number(durationSeconds) || 45));
}

export function demoSourceTranscript(durationSeconds = 45) {
  return {
    durationSeconds: demoDuration(durationSeconds),
    hasAudio: false,
    text: "# 音频转写资料\n\n（演示模式，没有做去配乐和转写。）",
    separator: "",
    whisperModel: "",
    demo: true
  };
}

export function demoContactSheets(durationSeconds = 45) {
  const seconds = demoDuration(durationSeconds);
  const fps = contactSheetFps(seconds);
  const cells = CONTACT_SHEET_COLUMNS * CONTACT_SHEET_ROWS;
  return {
    durationSeconds: seconds,
    images: [{ dataUrl: DEMO_SHEET_DATA_URL }],
    frameCount: cells,
    layout: { fps, columns: CONTACT_SHEET_COLUMNS, rows: CONTACT_SHEET_ROWS, sheets: [{ startSeconds: 0, endSeconds: (cells - 1) / fps, cells }] },
    demo: true
  };
}
