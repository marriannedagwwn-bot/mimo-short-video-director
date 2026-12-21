import { resolveAllReferenceLimits } from "./all-reference-limits.js";

// Keep only a small still on the board. The original file is read for submission,
// never re-encoded or embedded in the HTML of each connected shot.
export async function inspectReferenceVideo(file, referenceLimits = null) {
  const limits = resolveAllReferenceLimits(referenceLimits);
  if (!["video/mp4", "video/quicktime", "video/webm"].includes(file.type)) {
    throw new Error("请选择 MP4、MOV 或 WebM 参考视频。");
  }
  if (limits.maxVideos === 0) throw new Error("所选模型不支持参考视频，请切换模型后再添加。");
  if (file.size > limits.videoMaxBytes) throw new Error("单段参考视频不得超过 50MB。");
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  let timer;
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    await new Promise((resolve, reject) => {
      const fail = () => reject(new Error(`无法读取 ${file.name} 的画面，请使用浏览器可播放的视频。`));
      timer = setTimeout(fail, 15000);
      video.onerror = fail;
      video.onloadeddata = resolve;
      video.src = url;
    });
    const { videoWidth: width, videoHeight: height, duration: durationSeconds } = video;
    if (!width || !height) throw new Error(`${file.name} 没有可读取的视频画面。`);
    if (!Number.isFinite(durationSeconds) || durationSeconds < limits.videoMinSeconds || durationSeconds > limits.videoMaxSeconds) {
      throw new Error(`${file.name} 时长必须在 ${limits.videoDisplayMinSeconds}–${limits.videoDisplayMaxSeconds} 秒之间。`);
    }
    const frame = document.createElement("canvas");
    const scale = Math.min(1, 640 / Math.max(width, height));
    frame.width = Math.max(1, Math.round(width * scale));
    frame.height = Math.max(1, Math.round(height * scale));
    frame.getContext("2d").drawImage(video, 0, 0, frame.width, frame.height);
    return {width, height, durationSeconds, poster: {dataUrl: frame.toDataURL("image/jpeg", 0.84)}};
  } finally {
    clearTimeout(timer);
    video.onerror = video.onloadeddata = null;
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

// Chrome rejects data:video/quicktime before decoding, even for playable MOVs.
// Recreate the same local Blob source used when inspecting the original File.
function referenceVideoBlobUrl(dataUrl) {
  const data = String(dataUrl || "");
  const comma = data.indexOf(",");
  const header = /^data:(video\/[\w.+-]+);base64$/i.exec(data.slice(0, comma));
  if (!header || comma === data.length - 1) throw new Error("参考视频数据格式无效。");
  const encoded = data.slice(comma + 1);
  let bytes;
  if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(encoded);
  else {
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], {type:header[1]}));
}

const sampledVideoFrameCache = new Map();
const SAMPLED_VIDEO_CACHE_LIMIT = 12;

function videoSampleTimestamps(durationSeconds, maxFrames = 4) {
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  const count = Math.max(1, Math.min(maxFrames, duration < 2.5 ? 3 : maxFrames));
  const fractions = count === 1 ? [0.1]
    : count === 2 ? [0.1, 0.85]
    : count === 3 ? [0.08, 0.5, 0.9]
    : [0.06, 0.36, 0.66, 0.92];
  const maxSeek = Math.max(0, duration - 0.05);
  const points = [];
  for (const ratio of fractions) {
    const t = Math.round(Math.min(maxSeek, Math.max(0, duration * ratio)) * 10) / 10;
    if (!points.some(prev => Math.abs(prev - t) < 0.09)) points.push(t);
  }
  return points.length ? points : [0];
}

// Extract evenly spaced JPEG keyframes from a reference video so shot prompt
// drafting and final review models can inspect what is actually in the clip.
export async function sampleReferenceVideoFrames(asset, { maxFrames = 4 } = {}) {
  const name = String(asset?.name || "参考视频");
  const dataUrl = String(asset?.dataUrl || asset?.url || "");
  if (!dataUrl) throw new Error(`写提示词时无法读取参考视频「${name}」的画面，请检查这段视频后重试。`);
  const cacheKey = `${maxFrames}:${dataUrl}`;
  if (sampledVideoFrameCache.has(cacheKey)) {
    return sampledVideoFrameCache.get(cacheKey).map(frame => ({ ...frame }));
  }
  const video = document.createElement("video");
  let url = "";
  let timer;
  try {
    url = referenceVideoBlobUrl(dataUrl);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    await new Promise((resolve, reject) => {
      const fail = () => reject(new Error(`写提示词时无法读取参考视频「${name}」的画面，请检查这段视频后重试。`));
      timer = setTimeout(fail, 15000);
      video.onerror = fail;
      video.onloadeddata = resolve;
      video.src = url;
    });
    clearTimeout(timer);
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error(`参考视频「${name}」没有可读取的视频画面。`);
    const duration = Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : Number(asset?.durationSeconds) || 0;
    const timestamps = videoSampleTimestamps(duration, maxFrames);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1280 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    const capture = (timestampSeconds) => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return { timestampSeconds, dataUrl: canvas.toDataURL("image/jpeg", 0.85) };
    };
    const frames = [];
    for (const targetTime of timestamps) {
      if (Math.abs((Number(video.currentTime) || 0) - targetTime) > 0.08) {
        await new Promise((resolve, reject) => {
          const fail = () => reject(new Error(`写提示词时无法定位参考视频「${name}」的关键帧，请检查这段视频后重试。`));
          timer = setTimeout(fail, 10000);
          video.onseeked = () => { clearTimeout(timer); video.onseeked = null; resolve(); };
          video.onerror = () => { clearTimeout(timer); video.onseeked = null; fail(); };
          try { video.currentTime = targetTime; } catch { clearTimeout(timer); video.onseeked = null; fail(); }
        });
      }
      frames.push(capture(targetTime));
    }
    if (sampledVideoFrameCache.size >= SAMPLED_VIDEO_CACHE_LIMIT) {
      const oldestKey = sampledVideoFrameCache.keys().next().value;
      sampledVideoFrameCache.delete(oldestKey);
    }
    sampledVideoFrameCache.set(cacheKey, frames);
    return frames.map(frame => ({ ...frame }));
  } catch (error) {
    if (error?.message?.includes("写提示词时无法") || error?.message?.includes("没有可读取的视频画面")) throw error;
    throw new Error(`写提示词时无法读取参考视频「${name}」的画面，请检查这段视频后重试。`);
  } finally {
    clearTimeout(timer);
    video.onerror = video.onloadeddata = video.onseeked = null;
    video.removeAttribute("src");
    video.load();
    if (url) URL.revokeObjectURL(url);
  }
}

export function mountReferencePlayer(player, asset) {
  let url;
  const report = message => {
    const notice = player.parentElement?.querySelector("[data-ref-playback-error]");
    if (notice) notice.textContent = `无法播放 ${asset.name}：${message}`;
  };
  try {
    url = referenceVideoBlobUrl(asset.dataUrl);
    player.onerror = () => report(player.error?.message || "浏览器无法解码这段视频。");
    if (asset.poster?.dataUrl) player.poster = asset.poster.dataUrl;
    player.src = url;
  } catch (error) {
    report(error.message);
  }
  return () => {
    if (!url) return;
    player.onerror = null;
    player.pause();
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(url);
    url = null;
  };
}
