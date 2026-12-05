export const GEMINI_OMNI_VIDEO_MODELS = Object.freeze(["gemini-omni-1.2-flash"]);
export const GEMINI_OMNI_DEFAULT_MODEL = "gemini-omni-1.2-flash";
export const GEMINI_OMNI_INTERACTIONS_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const GEMINI_OMNI_MAX_IMAGES = 6;
export const GEMINI_OMNI_MIN_DURATION_SECONDS = 3;
export const GEMINI_OMNI_MAX_DURATION_SECONDS = 15;
export const GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES = 20 * 1024 * 1024;
export const GEMINI_OMNI_IMAGE_MIME_TYPES = Object.freeze(["image/jpeg", "image/png", "image/webp"]);
export const GEMINI_OMNI_REFERENCE_UNSUPPORTED_CODE = "GEMINI_OMNI_REFERENCE_UNSUPPORTED";

function estimateDataUrlBytes(dataUrl) {
  if (typeof dataUrl !== "string") return 0;
  const match = dataUrl.trim().match(/^data:[^;,]+;base64,([A-Za-z0-9+/=\s]+)$/iu);
  if (!match) return 0;
  const payload = match[1].replace(/\s+/gu, "");
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function geminiOmniReferenceIssue(assets, { extraImageCount = 0 } = {}) {
  if (!Array.isArray(assets) || assets.some((asset) => !asset || typeof asset !== "object")) {
    return "参考素材必须是文件列表。";
  }
  let totalImages = 0;
  let totalBytes = 0;
  for (const asset of assets) {
    const dataUrl = typeof asset.dataUrl === "string" ? asset.dataUrl.trim() : "";
    const rawMime = String(
      asset.mimeType
      || asset.file?.type
      || dataUrl.match(/^data:([^;,]+)/iu)?.[1]
      || ""
    ).trim().toLowerCase().split(";")[0].trim();
    const mediaType = String(
      asset.mediaType
      || (rawMime.includes("/") ? rawMime.split("/", 1)[0] : "")
    ).trim().toLowerCase();

    if (mediaType === "audio" || rawMime.startsWith("audio/")) {
      return "Google Gemini Omni（AI Studio 接口）暂不支持参考音频，请取消勾选角色参考声音或移除上传音频，或改用 Seedance / MiniMax 生成这一镜。";
    }
    if (mediaType === "video" || rawMime.startsWith("video/")) {
      return "Google Gemini Omni 当前接入暂不支持参考视频，请移除参考视频（上一镜连续性请使用「把上一镜尾帧作为普通参考图」），或改用 Seedance / MiniMax 生成这一镜。";
    }
    if (mediaType && mediaType !== "image") {
      return "Google Gemini Omni 参考图只支持 JPEG、PNG、WebP 格式，请转换不支持的图片后再提交。";
    }
    if (rawMime && !GEMINI_OMNI_IMAGE_MIME_TYPES.includes(rawMime)) {
      return "Google Gemini Omni 参考图只支持 JPEG、PNG、WebP 格式，请转换不支持的图片后再提交。";
    }

    totalImages += Math.max(1, Math.round(Number(asset.referenceCount) || 1));
    const knownBytes = Number(asset.sizeBytes) > 0
      ? Number(asset.sizeBytes)
      : Number(asset.file?.size) > 0
        ? Number(asset.file.size)
        : estimateDataUrlBytes(dataUrl);
    totalBytes += knownBytes;
  }

  totalImages += Math.max(0, Math.round(Number(extraImageCount) || 0));
  if (totalImages > GEMINI_OMNI_MAX_IMAGES) {
    return `Google Gemini Omni 最多支持 ${GEMINI_OMNI_MAX_IMAGES} 张参考图，当前共 ${totalImages} 张，请减少参考图数量或取消上一镜尾帧参考。`;
  }
  if (totalBytes > GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES) {
    return "Google Gemini Omni 参考图合计不得超过 20 MiB，请压缩图片或减少数量后再提交。";
  }
  return "";
}
