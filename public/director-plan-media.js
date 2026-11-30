// 故事规划助手（2026-11-30）：图片与视频上传前端预处理（缩放、视频抽帧与小视频内联），
// 仅保留在页面内存里，绝不写任何浏览器存储。
import { DIRECTOR_PLAN_MEDIA_LIMITS } from "./director-plan-state.js";

const IMAGE_EXT_PATTERN = /\.(?:jpe?g|png|webp|gif)$/iu;
const VIDEO_EXT_PATTERN = /\.(?:mp4|webm|mov|m4v)$/iu;
const IMAGE_MAX_DIMENSION = 1024;
const IMAGE_PNG_MAX_CHARS = 1_500_000;
const VIDEO_FRAME_MAX_DIMENSION = 720;
const VIDEO_INLINE_MAX_FILE_BYTES = 8 * 1024 * 1024;
const GIF_INLINE_MAX_FILE_BYTES = 2 * 1024 * 1024;

export function classifyDirectorPlanMediaFile(file) {
  if (!file) return "";
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "");
  const inferType = !type || type === "application/octet-stream";
  if (type === "image/jpeg" || type === "image/png" || type === "image/webp" || type === "image/gif" || (inferType && IMAGE_EXT_PATTERN.test(name))) {
    return "image";
  }
  if (type.startsWith("video/") || (inferType && VIDEO_EXT_PATTERN.test(name))) {
    return "video";
  }
  return "";
}

export async function prepareDirectorPlanMediaFile(file, { label, id } = {}) {
  const kind = classifyDirectorPlanMediaFile(file);
  if (!kind) {
    throw new Error(`不支持的文件格式：${file?.name || "未知文件"}（仅支持 JPG/PNG/WebP/GIF 图片与 MP4/WebM/MOV 视频）`);
  }
  const cleanName = String(file?.name || "").trim().slice(0, DIRECTOR_PLAN_MEDIA_LIMITS.maxNameChars);
  if (kind === "image") {
    const dataUrl = await prepareImageDataUrl(file);
    return {
      id,
      kind: "image",
      label,
      name: cleanName,
      dataUrl,
      previewUrl: dataUrl,
      size: Number(file.size) || 0
    };
  }
  const video = await prepareVideoAsset(file, label);
  return {
    id,
    kind: "video",
    label,
    name: cleanName,
    durationSeconds: video.durationSeconds,
    frames: video.frames,
    ...(video.videoDataUrl ? { videoDataUrl: video.videoDataUrl } : {}),
    previewUrl: video.frames[0]?.dataUrl || "",
    size: Number(file.size) || 0
  };
}

async function prepareImageDataUrl(file) {
  const mime = String(file.type || "").toLowerCase();
  const isGif = mime === "image/gif" || /\.gif$/iu.test(String(file.name || ""));
  if (isGif && (Number(file.size) || 0) <= GIF_INLINE_MAX_FILE_BYTES) {
    const raw = await readFileAsDataUrl(file);
    if (raw.startsWith("data:image/gif;base64,") && raw.length <= DIRECTOR_PLAN_MEDIA_LIMITS.maxImageDataUrlChars) return raw;
  }

  const image = await loadImageElement(file);
  const srcWidth = image.naturalWidth || image.width || 1;
  const srcHeight = image.naturalHeight || image.height || 1;
  const scale = Math.min(1, IMAGE_MAX_DIMENSION / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const isPng = mime === "image/png" || /\.png$/iu.test(String(file.name || ""));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: isPng });
  if (!isPng) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(image, 0, 0, width, height);

  if (isPng) {
    const pngUrl = canvas.toDataURL("image/png");
    if (pngUrl.length <= IMAGE_PNG_MAX_CHARS) return pngUrl;
  }

  const jpgCanvas = isPng ? document.createElement("canvas") : canvas;
  if (isPng) {
    jpgCanvas.width = width;
    jpgCanvas.height = height;
    const jctx = jpgCanvas.getContext("2d", { alpha: false });
    jctx.fillStyle = "#ffffff";
    jctx.fillRect(0, 0, width, height);
    jctx.drawImage(canvas, 0, 0);
  }
  const jpegUrl = jpgCanvas.toDataURL("image/jpeg", 0.84);
  if (jpegUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxImageDataUrlChars) {
    throw new Error(`图片「${file.name || "未命名"}」压缩后仍过大，请换小一点的图片`);
  }
  return jpegUrl;
}

async function prepareVideoAsset(file, label) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  let durationSeconds;
  const frames = [];
  try {
    await onceMediaEvent(video, "loadedmetadata", 20_000, "浏览器无法解码该视频");
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("未识别到有效视频时长");
    }
    if (duration > DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoDurationSeconds) {
      throw new Error(`${label || "视频"} 时长 ${Math.round(duration)} 秒，超过 ${DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoDurationSeconds} 秒上限`);
    }
    durationSeconds = Number(duration.toFixed(2));
    const count = Math.max(4, Math.min(DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoFrames, Math.ceil(duration / 4)));
    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const scale = Math.min(1, VIDEO_FRAME_MAX_DIMENSION / Math.max(srcW, srcH));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    const ctx = canvas.getContext("2d", { alpha: false });

    for (let index = 0; index < count; index += 1) {
      const ratio = count === 1 ? 0.5 : 0.03 + (0.94 * index / (count - 1));
      const timestamp = Math.min(Math.max(0, duration - 0.02), Math.max(0, duration * ratio));
      video.currentTime = timestamp;
      await onceMediaEvent(video, "seeked", 12_000, "读取视频关键帧失败");
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frameUrl = canvas.toDataURL("image/jpeg", 0.72);
      if (frameUrl.length > DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoFrameDataUrlChars) {
        throw new Error(`${label || "视频"} 抽帧画面体积过大`);
      }
      frames.push({ timestamp: Number(timestamp.toFixed(2)), dataUrl: frameUrl });
    }
  } finally {
    URL.revokeObjectURL(url);
  }

  let videoDataUrl = "";
  if ((Number(file.size) || 0) > 0 && file.size <= VIDEO_INLINE_MAX_FILE_BYTES) {
    try {
      const candidate = await readFileAsDataUrl(file);
      if (
        /^data:video\/[\w.+-]+;base64,[A-Za-z0-9+/]+=*$/u.test(candidate)
        && candidate.length <= DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoInlineDataUrlChars
      ) {
        videoDataUrl = candidate;
      }
    } catch {
      // 小视频转 dataUrl 失败时自动退回已抽取的关键帧，不阻断上传。
    }
  }

  return { durationSeconds, frames, videoDataUrl };
}

function loadImageElement(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`无法解析图片：${file?.name || "未知文件"}`));
    };
    img.src = url;
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result || "")), { once: true });
    reader.addEventListener("error", () => reject(new Error("无法读取文件")), { once: true });
    reader.readAsDataURL(file);
  });
}

function onceMediaEvent(target, event, timeoutMs, errorText) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`${event} 超时`));
    }, timeoutMs);
    const onEvent = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error(errorText)); };
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(event, onEvent);
      target.removeEventListener("error", onError);
    };
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}
