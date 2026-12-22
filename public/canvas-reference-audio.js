import { ALL_REFERENCE_MAX_VIDEO_BYTES, resolveAllReferenceLimits } from "./all-reference-limits.js";

export const ALLOWED_REFERENCE_AUDIO_MIMES = Object.freeze([
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/flac"
]);

const EXT_TO_AUDIO_MIME = Object.freeze({
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac"
});

export function canonicalReferenceAudioMime(file) {
  const raw = String(file?.type || "").split(";", 1)[0].trim().toLowerCase();
  const mapped = raw === "audio/mp3" ? "audio/mpeg"
    : (raw === "audio/m4a" || raw === "audio/x-m4a") ? "audio/mp4"
    : raw === "audio/wave" ? "audio/wav"
    : raw === "audio/x-flac" ? "audio/flac"
    : raw;
  if (mapped) return ALLOWED_REFERENCE_AUDIO_MIMES.includes(mapped) ? mapped : "";
  const extMatch = String(file?.name || "").toLowerCase().match(/\.[^.]+$/);
  return extMatch ? EXT_TO_AUDIO_MIME[extMatch[0]] || "" : "";
}

export async function inspectReferenceAudio(file, referenceLimits = null) {
  const limits = resolveAllReferenceLimits(referenceLimits);
  const mimeType = canonicalReferenceAudioMime(file);
  if (!mimeType) {
    throw new Error("请选择 MP3、WAV、M4A、OGG 或 FLAC 参考音频。");
  }
  if (limits.maxAudios === 0) {
    throw new Error("所选模型不支持参考音频，请切换模型后再添加。");
  }
  const maxBytes = Math.min(limits.audioMaxBytes, ALL_REFERENCE_MAX_VIDEO_BYTES);
  if (file.size > maxBytes) {
    throw new Error("单段参考音频不得超过 50MB。");
  }
  const audio = document.createElement("audio");
  const url = URL.createObjectURL(file);
  let timer;
  try {
    audio.preload = "metadata";
    await new Promise((resolve, reject) => {
      const fail = () => reject(new Error(`无法读取 ${file.name} 的音频时长，请使用浏览器可播放的音频文件。`));
      timer = setTimeout(fail, 12000);
      audio.onerror = fail;
      audio.onloadedmetadata = resolve;
      audio.src = url;
    });
    const durationSeconds = audio.duration;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error(`无法读取 ${file.name} 的有效音频时长。`);
    }
    if (durationSeconds < limits.audioMinSeconds || durationSeconds > limits.audioMaxSeconds) {
      throw new Error(`${file.name} 时长必须在 ${limits.audioDisplayMinSeconds}–${limits.audioDisplayMaxSeconds} 秒之间。`);
    }
    return { mimeType, durationSeconds };
  } finally {
    clearTimeout(timer);
    audio.onerror = audio.onloadedmetadata = null;
    audio.removeAttribute("src");
    audio.load?.();
    URL.revokeObjectURL(url);
  }
}

export function normalizeReferenceAudioDataUrl(rawDataUrl, mimeType) {
  const text = String(rawDataUrl || "").trim();
  const comma = text.indexOf(",");
  if (comma < 0 || comma === text.length - 1) {
    throw new Error("参考音频数据格式无效。");
  }
  const base64 = text.slice(comma + 1).trim();
  if (!/^[A-Za-z0-9+/]+=*$/u.test(base64)) {
    throw new Error("参考音频编码无效。");
  }
  const headerMatch = /^data:(audio\/[\w.+-]+);base64$/iu.exec(text.slice(0, comma));
  const targetMime = canonicalReferenceAudioMime({ type: mimeType || headerMatch?.[1] || "" });
  if (!targetMime) {
    throw new Error("参考音频仅支持 MP3、WAV、M4A、OGG 或 FLAC。");
  }
  return `data:${targetMime};base64,${base64}`;
}

export function referenceAudioBlobUrl(dataUrl) {
  const data = String(dataUrl || "");
  const comma = data.indexOf(",");
  const header = /^data:(audio\/[\w.+-]+);base64$/i.exec(data.slice(0, comma));
  if (!header || comma === data.length - 1) throw new Error("参考音频数据格式无效。");
  const encoded = data.slice(comma + 1);
  let bytes;
  if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(encoded);
  else {
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: header[1] }));
}

export function mountReferenceAudioPlayer(player, asset) {
  let url;
  const report = message => {
    const notice = player.parentElement?.querySelector("[data-ref-playback-error]");
    if (notice) notice.textContent = `无法播放 ${asset?.name || "参考音频"}：${message}`;
  };
  try {
    url = referenceAudioBlobUrl(asset?.dataUrl);
    player.onerror = () => report(player.error?.message || "浏览器无法解码这段音频。");
    player.src = url;
  } catch (error) {
    report(error.message);
  }
  return () => {
    if (!url) return;
    player.onerror = null;
    player.pause?.();
    player.removeAttribute("src");
    player.load?.();
    URL.revokeObjectURL(url);
    url = null;
  };
}
