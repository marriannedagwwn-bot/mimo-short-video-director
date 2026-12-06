import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { ProductionStateError } from "./production-lineage.js";

const exec = promisify(execFile);

function cancelledError() {
  return new ProductionStateError("已取消视频变超清。", {
    code: "CANVAS_UPSCALE_CANCELLED",
    httpStatus: 499
  });
}

function runFfmpegWithProgress(args, { durationSeconds = 0, onPercent, signal, timeoutMs = 300000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelledError());
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    let stdoutBuf = "";
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      if (err) reject(err);
      else resolve();
    };
    const killChild = () => {
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
    };
    const onAbort = () => {
      killChild();
      finish(cancelledError());
    };
    const timer = setTimeout(() => {
      killChild();
      finish(new Error("FFmpeg 超清处理超时。"));
    }, timeoutMs);
    signal?.addEventListener?.("abort", onAbort, { once: true });

    child.stdout.on("data", chunk => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/u);
      stdoutBuf = lines.pop() || "";
      if (durationSeconds > 0 && onPercent) {
        for (const line of lines) {
          const match = /^out_time_us=(\d+)$/u.exec(line.trim());
          if (match) {
            const pct = Math.min(96, Math.max(1, Math.round((Number(match[1]) / (durationSeconds * 1_000_000)) * 95)));
            onPercent(pct);
          }
        }
      }
    });
    child.stderr.on("data", chunk => {
      if (stderr.length < 4000) stderr += chunk.toString("utf8");
    });
    child.on("error", err => finish(signal?.aborted ? cancelledError() : err));
    child.on("close", code => {
      if (signal?.aborted) return finish(cancelledError());
      if (code === 0) return finish(null);
      finish(new Error(stderr.trim() || `FFmpeg 渲染失败（退出码 ${code}）。`));
    });
  });
}

export const UPSCALE_ENGINES = Object.freeze(["local-realesrgan", "local-ffmpeg"]);

export const UPSCALE_ENGINE_LABELS = Object.freeze({
  "local-realesrgan": "本机 AI 超清（Real-ESRGAN）",
  "local-ffmpeg": "本地超清（FFmpeg）"
});

export const UPSCALE_RESOLUTIONS = Object.freeze({
  "1080p": { label: "1080P", longEdge: 1920, minBitrate: 12_000_000 },
  "2k": { label: "2K", longEdge: 2560, minBitrate: 20_000_000 },
  "4k": { label: "4K", longEdge: 3840, minBitrate: 35_000_000 }
});

export const UPSCALE_PRESETS = Object.freeze({
  anime: { label: "动漫 / 2.5D 增强" },
  detail: { label: "细节锐化增强" },
  clean: { label: "柔和降噪放大" }
});

export const REAL_ESRGAN_PRESETS = Object.freeze({
  anime: {
    model: "realesr-animevideov3",
    supportsMultiScale: true,
    label: "AnimeVideo-v3 动漫视频 AI 超清"
  },
  detail: {
    model: "realesrgan-x4plus-anime",
    supportsMultiScale: false,
    fixedScale: 4,
    label: "x4plus-anime 动漫极致线条"
  },
  clean: {
    model: "realesrgan-x4plus",
    supportsMultiScale: false,
    fixedScale: 4,
    label: "x4plus 通用 AI 超清"
  }
});

function invalid(message, code = "CANVAS_UPSCALE_PARAM_INVALID") {
  throw new ProductionStateError(message, { code, httpStatus: 400 });
}

export function normalizeUpscaleOptions(raw = {}) {
  const engine = String(raw?.engine || "local-ffmpeg").trim().toLowerCase();
  if (!UPSCALE_ENGINES.includes(engine)) {
    invalid(`暂不支持超清引擎：${raw?.engine || "(空)"}。`);
  }
  const resolution = String(raw?.resolution || "1080p").trim().toLowerCase();
  if (!Object.hasOwn(UPSCALE_RESOLUTIONS, resolution)) {
    invalid("请选择有效的超清分辨率（1080P / 2K / 4K）。");
  }
  const preset = String(raw?.preset || "anime").trim().toLowerCase();
  if (!Object.hasOwn(UPSCALE_PRESETS, preset)) {
    invalid("请选择有效的画质增强模式（动漫增强 / 细节锐化 / 柔和降噪）。");
  }
  return { engine, resolution, preset };
}

export function upscaleTargetDimensions(sourceWidth, sourceHeight, resolution) {
  const width = Number(sourceWidth);
  const height = Number(sourceHeight);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) {
    invalid("无法读取原视频尺寸。");
  }
  const spec = UPSCALE_RESOLUTIONS[resolution];
  if (!spec) invalid("请选择有效的超清分辨率（1080P / 2K / 4K）。");
  const sourceLongEdge = Math.max(width, height);
  if (spec.longEdge < sourceLongEdge) {
    invalid(
      `原视频已是 ${width} × ${height}，请选择不低于原画质的目标分辨率。`,
      "CANVAS_UPSCALE_RESOLUTION_TOO_LOW"
    );
  }
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  if (spec.longEdge === sourceLongEdge) {
    return { width: even(width), height: even(height), upscaled: false };
  }
  const scale = spec.longEdge / sourceLongEdge;
  return {
    width: width >= height ? spec.longEdge : even(width * scale),
    height: height > width ? spec.longEdge : even(height * scale),
    upscaled: true
  };
}

export function selectRealEsrganPlan(sourceWidth, sourceHeight, resolution, preset = "anime") {
  const target = upscaleTargetDimensions(sourceWidth, sourceHeight, resolution);
  const spec = REAL_ESRGAN_PRESETS[preset];
  if (!spec) invalid("请选择有效的 Real-ESRGAN 画质增强模式。");
  const sourceLong = Math.max(Number(sourceWidth), Number(sourceHeight));
  const targetLong = Math.max(target.width, target.height);
  const ratio = targetLong / sourceLong;
  const scale = spec.supportsMultiScale
    ? (ratio > 3 ? 4 : ratio > 2 ? 3 : 2)
    : spec.fixedScale;
  const weightStem = spec.supportsMultiScale ? `${spec.model}-x${scale}` : spec.model;
  return {
    ...target,
    model: spec.model,
    scale,
    weightStem,
    presetLabel: spec.label
  };
}

export async function resolveRealEsrganRuntime(env = process.env) {
  const home = os.homedir();
  const candidates = [
    String(env?.REALESRGAN_NCNN_BIN || "").trim(),
    path.join(home, ".local", "share", "mimo-director", "realesrgan-ncnn-vulkan", "realesrgan-ncnn-vulkan"),
    path.join(home, ".local", "bin", "realesrgan-ncnn-vulkan"),
    "/opt/homebrew/bin/realesrgan-ncnn-vulkan",
    "/usr/local/bin/realesrgan-ncnn-vulkan"
  ].filter(Boolean);

  for (const binaryPath of candidates) {
    try {
      await fs.access(binaryPath, fsConstants.X_OK);
    } catch {
      continue;
    }
    const modelsDir = String(env?.REALESRGAN_MODELS_DIR || "").trim()
      || path.join(path.dirname(binaryPath), "models");
    try {
      const stat = await fs.stat(modelsDir);
      if (!stat.isDirectory()) continue;
      return { available: true, binaryPath, modelsDir };
    } catch {
      continue;
    }
  }
  return {
    available: false,
    reason: "未检测到本机 realesrgan-ncnn-vulkan 可执行文件或 models 目录（可放置于 ~/.local/share/mimo-director/realesrgan-ncnn-vulkan 或设置环境变量 REALESRGAN_NCNN_BIN）。"
  };
}

export function upscaleFilter({ width, height, preset }) {
  const scale = `scale=${width}:${height}:flags=lanczos+accurate_rnd+full_chroma_int`;
  if (preset === "anime") {
    return `format=yuv420p,atadenoise=0a=0.02:0b=0.04:1a=0.02:1b=0.04:2a=0.02:2b=0.04:s=5,deband,${scale},cas=strength=0.45`;
  }
  if (preset === "detail") {
    return `format=yuv420p,atadenoise=0a=0.015:0b=0.03:1a=0.015:1b=0.03:2a=0.015:2b=0.03:s=5,${scale},cas=strength=0.6,unsharp=3:3:0.35:3:3:0.0`;
  }
  if (preset === "clean") {
    return `format=yuv420p,atadenoise=0a=0.03:0b=0.06:1a=0.03:1b=0.06:2a=0.03:2b=0.06:s=7,deband,${scale},cas=strength=0.2`;
  }
  invalid("请选择有效的画质增强模式。");
}

function displayDimensions(video) {
  const rotation = Number(video.side_data_list?.find(row => row.rotation !== undefined)?.rotation || video.tags?.rotate || 0);
  const rotated = Math.abs(rotation % 180) === 90;
  return {
    width: Number(rotated ? video.height : video.width) || 0,
    height: Number(rotated ? video.width : video.height) || 0
  };
}

function parseFrameRate(raw) {
  const text = String(raw || "").trim();
  if (!text || text === "0/0") return 0;
  const parts = text.split("/");
  const value = parts.length === 2
    ? Number(parts[0]) / Number(parts[1])
    : Number(text);
  return Number.isFinite(value) && value > 0 && value <= 240 ? value : 0;
}

export async function renderUpscaledVideo(source, rawOptions, publish, { realEsrganRuntime = null, onProgress = null, signal = null } = {}) {
  const startedAt = Date.now();
  const report = (patch) => {
    if (typeof onProgress !== "function") return;
    try { onProgress(patch); } catch { /* ignore observer errors */ }
  };
  if (signal?.aborted) throw cancelledError();
  const options = normalizeUpscaleOptions(rawOptions);
  report({ stage: "probing", stageLabel: "正在读取原视频信息…", progressPercent: 1, completedFrames: 0, totalFrames: 0 });
  const { stdout } = await exec("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", source], { timeout: 15000, signal: signal || undefined });
  const parsed = JSON.parse(stdout || "{}");
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = streams.find(s => s.codec_type === "video");
  if (!video) invalid("没有找到视频轨。");

  const sourceDims = displayDimensions(video);
  const sourceDuration = Number(parsed.format?.duration) || Number(video.duration) || 0;
  const target = upscaleTargetDimensions(sourceDims.width, sourceDims.height, options.resolution);
  const spec = UPSCALE_RESOLUTIONS[options.resolution];
  const sourceBitrate = Number(video.bit_rate) || Number(parsed.format?.bit_rate) || 0;
  const targetBitrate = Math.max(spec.minBitrate, Math.round(sourceBitrate * 1.4));

  const videoEncode = process.platform === "darwin"
    ? ["-c:v", "h264_videotoolbox", "-b:v", String(targetBitrate), "-pix_fmt", "yuv420p"]
    : ["-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p"];
  const audioStreams = streams.filter(s => s.codec_type === "audio");
  const audioEncode = audioStreams.every(s => s.codec_name === "aac")
    ? ["-c:a", "copy"]
    : ["-c:a", "aac", "-b:a", "192k"];

  let aiPlan = null;
  let aiRuntime = null;
  if (options.engine === "local-realesrgan") {
    aiRuntime = realEsrganRuntime || await resolveRealEsrganRuntime();
    if (!aiRuntime?.available) {
      throw new ProductionStateError(
        aiRuntime?.reason || "未检测到本机 Real-ESRGAN 超清引擎。",
        { code: "CANVAS_UPSCALE_ENGINE_UNAVAILABLE", httpStatus: 400 }
      );
    }
    aiPlan = selectRealEsrganPlan(sourceDims.width, sourceDims.height, options.resolution, options.preset);
    for (const ext of [".param", ".bin"]) {
      const weightFile = path.join(aiRuntime.modelsDir, `${aiPlan.weightStem}${ext}`);
      try {
        await fs.access(weightFile, fsConstants.R_OK);
      } catch {
        throw new ProductionStateError(
          `缺少 Real-ESRGAN 模型权重文件：${aiPlan.weightStem}${ext}。`,
          { code: "CANVAS_UPSCALE_MODEL_MISSING", httpStatus: 400 }
        );
      }
    }
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-upscale-"));
  try {
    const file = path.join(dir, "upscaled.mp4");
    if (options.engine === "local-realesrgan") {
      const inDir = path.join(dir, "frames-in");
      const outDir = path.join(dir, "frames-out");
      await Promise.all([fs.mkdir(inDir), fs.mkdir(outDir)]);
      report({ stage: "extracting", stageLabel: "正在拆解原视频帧序列…", progressPercent: 3, completedFrames: 0, totalFrames: 0 });
      try {
        await exec(
          "ffmpeg",
          [
            "-nostdin", "-v", "error", "-i", source,
            "-fps_mode", "passthrough", path.join(inDir, "frame_%08d.png")
          ],
          { timeout: 300000, killSignal: "SIGKILL", signal: signal || undefined }
        );
      } catch (err) {
        if (signal?.aborted) throw cancelledError();
        throw err;
      }
      const extractedFrames = (await fs.readdir(inDir)).filter(name => name.endsWith(".png"));
      if (!extractedFrames.length) {
        throw new ProductionStateError("无法从原视频提取有效帧序列。", {
          code: "CANVAS_UPSCALE_NO_FRAMES",
          httpStatus: 422
        });
      }
      const totalFrames = extractedFrames.length;
      const probedFps = parseFrameRate(video.avg_frame_rate) || parseFrameRate(video.r_frame_rate);
      const effectiveFps = probedFps
        || (sourceDuration > 0 ? totalFrames / sourceDuration : 24);
      report({
        stage: "upscaling",
        stageLabel: `AI 超清处理中 · 0 / ${totalFrames} 帧`,
        progressPercent: 5,
        completedFrames: 0,
        totalFrames
      });
      let lastReportedDone = 0;
      const pollFrames = async () => {
        try {
          const files = await fs.readdir(outDir);
          const done = files.filter(name => name.endsWith(".png")).length;
          if (done !== lastReportedDone) {
            lastReportedDone = done;
            const pct = Math.min(92, Math.max(5, Math.round(5 + (done / totalFrames) * 87)));
            report({
              stage: "upscaling",
              stageLabel: `AI 超清处理中 · ${done} / ${totalFrames} 帧`,
              progressPercent: pct,
              completedFrames: done,
              totalFrames
            });
          }
        } catch { /* ignore temp dir race */ }
      };
      const pollTimer = setInterval(() => { void pollFrames(); }, 700);
      try {
        await exec(
          aiRuntime.binaryPath,
          [
            "-i", inDir,
            "-o", outDir,
            "-m", aiRuntime.modelsDir,
            "-n", aiPlan.model,
            "-s", String(aiPlan.scale),
            "-f", "png"
          ],
          { timeout: 15 * 60000, maxBuffer: 16 * 1024 * 1024, killSignal: "SIGKILL", signal: signal || undefined }
        );
      } catch (err) {
        if (signal?.aborted) throw cancelledError();
        throw err;
      } finally {
        clearInterval(pollTimer);
      }
      report({
        stage: "encoding",
        stageLabel: `正在封装 ${spec.label} 视频与无损音轨…`,
        progressPercent: 94,
        completedFrames: totalFrames,
        totalFrames
      });
      const finalScale = `scale=${target.width}:${target.height}:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p`;
      await runFfmpegWithProgress(
        [
          "-nostdin", "-v", "error", "-progress", "pipe:1", "-nostats",
          "-framerate", String(effectiveFps),
          "-i", path.join(outDir, "frame_%08d.png"),
          "-i", source,
          "-map", "0:v:0", "-vf", finalScale, ...videoEncode,
          "-map", "1:a?", ...audioEncode,
          "-sn", "-movflags", "+faststart", file
        ],
        {
          durationSeconds: sourceDuration,
          signal,
          timeoutMs: 300000,
          onPercent: pct => {
            const mapped = Math.min(98, 94 + Math.round((pct / 100) * 4));
            report({
              stage: "encoding",
              stageLabel: `正在封装 ${spec.label} 视频与无损音轨…`,
              progressPercent: mapped,
              completedFrames: totalFrames,
              totalFrames
            });
          }
        }
      );
    } else {
      const filter = upscaleFilter({ width: target.width, height: target.height, preset: options.preset });
      report({ stage: "encoding", stageLabel: `FFmpeg 超清渲染中（${spec.label}）…`, progressPercent: 5, completedFrames: 0, totalFrames: 0 });
      await runFfmpegWithProgress(
        [
          "-nostdin", "-v", "error", "-progress", "pipe:1", "-nostats",
          "-i", source,
          "-map", "0:v:0", "-vf", filter, ...videoEncode,
          "-map", "0:a?", ...audioEncode,
          "-sn", "-movflags", "+faststart", file
        ],
        {
          durationSeconds: sourceDuration,
          signal,
          timeoutMs: 300000,
          onPercent: pct => {
            report({
              stage: "encoding",
              stageLabel: `FFmpeg 超清渲染中 · ${pct}%`,
              progressPercent: Math.max(5, pct),
              completedFrames: 0,
              totalFrames: 0
            });
          }
        }
      );
    }
    report({ stage: "finalizing", stageLabel: "正在保存超清成品…", progressPercent: 99 });
    const outProbe = await exec("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { timeout: 15000, signal: signal || undefined });
    const outParsed = JSON.parse(outProbe.stdout || "{}");
    const outVideo = (outParsed.streams || []).find(s => s.codec_type === "video");
    const stat = await fs.stat(file);
    const metadata = {
      engine: options.engine,
      engineLabel: UPSCALE_ENGINE_LABELS[options.engine] || options.engine,
      ...(aiPlan ? { model: aiPlan.model, scale: aiPlan.scale } : {}),
      resolution: options.resolution,
      resolutionLabel: spec.label,
      preset: options.preset,
      presetLabel: aiPlan ? aiPlan.presetLabel : UPSCALE_PRESETS[options.preset].label,
      sourceWidth: sourceDims.width,
      sourceHeight: sourceDims.height,
      width: Number(outVideo?.width) || target.width,
      height: Number(outVideo?.height) || target.height,
      durationSeconds: Number(outParsed.format?.duration) || Number(outVideo?.duration) || 0,
      sizeBytes: stat.size,
      elapsedMs: Date.now() - startedAt
    };
    return await publish(file, metadata);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
