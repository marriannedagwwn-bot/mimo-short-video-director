import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { ProductionStateError } from "./production-lineage.js";

const exec = promisify(execFile);

export const UPSCALE_ENGINES = Object.freeze(["local-ffmpeg"]);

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

export async function renderUpscaledVideo(source, rawOptions, publish) {
  const options = normalizeUpscaleOptions(rawOptions);
  const { stdout } = await exec("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", source], { timeout: 15000 });
  const parsed = JSON.parse(stdout || "{}");
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = streams.find(s => s.codec_type === "video");
  if (!video) invalid("没有找到视频轨。");

  const sourceDims = displayDimensions(video);
  const target = upscaleTargetDimensions(sourceDims.width, sourceDims.height, options.resolution);
  const filter = upscaleFilter({ width: target.width, height: target.height, preset: options.preset });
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

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-upscale-"));
  try {
    const file = path.join(dir, "upscaled.mp4");
    await exec(
      "ffmpeg",
      [
        "-nostdin", "-v", "error", "-i", source,
        "-map", "0:v:0", "-vf", filter, ...videoEncode,
        "-map", "0:a?", ...audioEncode,
        "-sn", "-movflags", "+faststart", file
      ],
      { timeout: 300000, killSignal: "SIGKILL" }
    );
    const outProbe = await exec("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { timeout: 15000 });
    const outParsed = JSON.parse(outProbe.stdout || "{}");
    const outVideo = (outParsed.streams || []).find(s => s.codec_type === "video");
    const stat = await fs.stat(file);
    const metadata = {
      engine: options.engine,
      resolution: options.resolution,
      resolutionLabel: spec.label,
      preset: options.preset,
      presetLabel: UPSCALE_PRESETS[options.preset].label,
      sourceWidth: sourceDims.width,
      sourceHeight: sourceDims.height,
      width: Number(outVideo?.width) || target.width,
      height: Number(outVideo?.height) || target.height,
      durationSeconds: Number(outParsed.format?.duration) || Number(outVideo?.duration) || 0,
      sizeBytes: stat.size
    };
    return await publish(file, metadata);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
