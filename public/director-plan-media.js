// 故事规划助手（2026-11-30）：图片预处理与按故事规划模型选择视频输入，
// 仅保留在页面内存里，绝不写任何浏览器存储。
import { DIRECTOR_PLAN_MEDIA_LIMITS } from "./director-plan-state.js";

const IMAGE_EXT_PATTERN = /\.(?:jpe?g|png|webp|gif)$/iu;
const VIDEO_EXT_PATTERN = /\.(?:mp4|webm|mov|m4v)$/iu;
const IMAGE_MAX_DIMENSION = 1024;
const IMAGE_PNG_MAX_CHARS = 1_500_000;
const VIDEO_FRAME_MAX_DIMENSION = 720;
const VIDEO_THUMB_MAX_DIMENSION = 640;
const VIDEO_THUMB_MAX_CHARS = 450_000;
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

export async function prepareDirectorPlanMediaFile(file, { label, id } = {}, provider = "") {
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
  if (!file.size) throw new Error("视频文件为空");
  const asset = { id, kind, label, name: cleanName, originalFile: file, frames: [] };
  if (provider === "Gemini") {
    const thumb = await captureVideoThumbnail(file).catch(() => "");
    if (thumb) {
      asset.thumbnailDataUrl = thumb;
      asset.previewUrl = thumb;
    }
  } else {
    await sampleDirectorPlanVideo(asset);
    const rep = asset.frames[Math.min(1, asset.frames.length - 1)]?.dataUrl || asset.frames[0]?.dataUrl || "";
    if (rep && rep.length <= VIDEO_THUMB_MAX_CHARS) {
      asset.thumbnailDataUrl = rep;
    } else {
      const thumb = await captureVideoThumbnail(file).catch(() => "");
      if (thumb) asset.thumbnailDataUrl = thumb;
    }
  }
  return asset;
}

export async function captureVideoThumbnail(file) {
  if (typeof document === "undefined" || !file || !file.size) return "";
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await onceMediaEvent(video, "loadedmetadata", 10_000, "无法读取视频元数据");
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const timestamp = duration > 0
      ? Math.min(Math.max(0, duration * 0.2), Math.max(0, duration - 0.05), 2.0)
      : 0;
    if (timestamp > 0) {
      video.currentTime = timestamp;
      await onceMediaEvent(video, "seeked", 8_000, "读取视频缩略图失败");
    } else if (video.readyState < 2) {
      await onceMediaEvent(video, "loadeddata", 8_000, "读取视频首帧失败");
    }
    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 360;
    const scale = Math.min(1, VIDEO_THUMB_MAX_DIMENSION / Math.max(srcW, srcH));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    let dataUrl = canvas.toDataURL("image/jpeg", 0.75);
    if (dataUrl.length > VIDEO_THUMB_MAX_CHARS) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.58);
    }
    return dataUrl.length <= VIDEO_THUMB_MAX_CHARS ? dataUrl : "";
  } catch {
    return "";
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function sampleDirectorPlanVideo(asset) {
  const video = await prepareVideoAsset(asset.originalFile, asset.label);
  Object.assign(asset, video, { previewUrl: video.frames[0].dataUrl });
}

const videosEndpoint = "/api/director-agent/plan/videos";

export function createDirectorPlanVideoSession(send = (...args) => fetch(...args)) {
  let sessionId;
  const entries = new Map();
  function release(headers) {
    void send(videosEndpoint, { method: "DELETE", headers, keepalive: true }).catch(() => {});
  }
  return {
    get id() { return sessionId; },
    async register(asset, file, item, modelOverrides) {
      sessionId ||= crypto.randomUUID();
      let entry = entries.get(asset);
      if (!entry) {
        entry = { ref: crypto.randomUUID(), ready: null };
        entries.set(asset, entry);
      }
      if (!entry.ready) {
        const form = new FormData();
        form.append("request", JSON.stringify({ modelOverrides, media: [item] }));
        form.append(item.id, file, asset.originalFile.name);
        entry.ready = send(videosEndpoint, { method: "POST", body: form, headers: {
          "x-director-plan-media": "original", "x-director-plan-session": sessionId, "x-director-plan-video": entry.ref
        } }).then(async response => {
          if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(data.error || `上传原视频失败（${response.status}）`);
          }
        }).catch(error => { entry.ready = null; throw error; });
      }
      await entry.ready;
      return entry.ref;
    },
    forget(refs) {
      for (const entry of entries.values()) if (refs.includes(entry.ref)) entry.ready = null;
    },
    remove(asset) {
      const entry = entries.get(asset);
      if (entry) release({ "x-director-plan-session": sessionId, "x-director-plan-video": entry.ref });
      entries.delete(asset);
    },
    reset() {
      if (sessionId) release({ "x-director-plan-session": sessionId });
      entries.clear();
      sessionId = null;
    }
  };
}

export async function directorPlanRequestOptions(body, provider, findAsset, session) {
  const originals = [];
  const media = [];
  for (const item of body.media || []) {
    const asset = item.kind === "video" && findAsset(item.id);
    if (!asset?.originalFile) {
      media.push(item);
      continue;
    }
    if (provider === "Gemini") {
      const file = asset.originalFile;
      const ext = file.name.split(".").pop().toLowerCase();
      const mime = file.type.startsWith("video/") ? file.type
        : ({ mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm" })[ext];
      if (!mime) throw new Error(`无法识别 ${file.name} 的视频格式`);
      const video = file.type === mime ? file : file.slice(0, file.size, mime);
      const info = { ...item, frames: [] };
      if (session) info.videoRef = await session.register(asset, video, info, body.modelOverrides);
      else originals.push({ id: item.id, file: video, name: file.name });
      media.push(info);
    } else {
      if (!asset.frames.length) await sampleDirectorPlanVideo(asset);
      media.push({ ...item, durationSeconds: asset.durationSeconds, frames: asset.frames });
    }
  }
  const json = JSON.stringify(body.media ? { ...body, media } : body);
  if (!originals.length) {
    const headers = { "content-type": "application/json" };
    if (media.some(item => item.videoRef)) headers["x-director-plan-session"] = session.id;
    return { headers, body: json };
  }
  const form = new FormData();
  form.append("request", json);
  for (const original of originals) form.append(original.id, original.file, original.name);
  return { headers: { "x-director-plan-media": "original" }, body: form };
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

  return { durationSeconds, frames };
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
