export const VEO_VIDEO_MODELS = Object.freeze([
  "veo-3.1-generate-001",
  "veo-3.1-fast-generate-001",
  "veo-3.1-lite-generate-001"
]);
export const VEO_DEFAULT_MODEL = "veo-3.1-generate-001";
export const VEO_LITE_MODEL = "veo-3.1-lite-generate-001";
export const VEO_DEFAULT_LOCATION = "us-central1";
export const VEO_ALLOWED_DURATIONS = Object.freeze([4, 6, 8]);
export const VEO_REQUIRED_DURATION_FOR_REF_OR_1080P = 8;
export const VEO_MAX_REFERENCE_IMAGES = 3;
export const VEO_MAX_IMAGE_TOTAL_BYTES = 20 * 1024 * 1024;
export const VEO_IMAGE_MIME_TYPES = Object.freeze(["image/jpeg", "image/png", "image/webp"]);
export const VEO_REFERENCE_UNSUPPORTED_CODE = "VEO_REFERENCE_UNSUPPORTED";
export const VEO_CONSTRAINT_UNSUPPORTED_CODE = "VEO_CONSTRAINT_UNSUPPORTED";

function estimateDataUrlBytes(dataUrl) {
  if (typeof dataUrl !== "string") return 0;
  const match = dataUrl.trim().match(/^data:[^;,]+;base64,([A-Za-z0-9+/=\s]+)$/iu);
  if (!match) return 0;
  const payload = match[1].replace(/\s+/gu, "");
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function veoReferenceIssue(assets, { model = "", extraImageCount = 0 } = {}) {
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
      return "Google Veo 3.1 暂不支持参考音频，请取消勾选角色参考声音或移除上传音频，或改用 Seedance / MiniMax 生成这一镜。";
    }
    if (mediaType === "video" || rawMime.startsWith("video/")) {
      return "Google Veo 3.1 当前接入暂不支持参考视频，请移除参考视频，或改用 Seedance / MiniMax 生成这一镜。";
    }
    if (mediaType && mediaType !== "image") {
      return "Google Veo 3.1 参考图只支持 JPEG、PNG、WebP 格式，请转换不支持的图片后再提交。";
    }
    if (rawMime && !VEO_IMAGE_MIME_TYPES.includes(rawMime)) {
      return "Google Veo 3.1 参考图只支持 JPEG、PNG、WebP 格式，请转换不支持的图片后再提交。";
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
  if (String(model || "").trim() === VEO_LITE_MODEL && totalImages > 0) {
    return "Veo 3.1 Lite（veo-3.1-lite-generate-001）不支持参考图（referenceImages），请改选 veo-3.1-generate-001 或 veo-3.1-fast-generate-001。";
  }
  if (totalImages > VEO_MAX_REFERENCE_IMAGES) {
    return `Google Veo 3.1 最多支持 ${VEO_MAX_REFERENCE_IMAGES} 张参考图，当前共 ${totalImages} 张，请减少参考图数量（Veo 不支持 5 帧上一镜抽帧，请取消勾选「用上一镜抽帧」）。`;
  }
  if (totalBytes > VEO_MAX_IMAGE_TOTAL_BYTES) {
    return "Google Veo 3.1 参考图合计不得超过 20 MiB，请压缩图片或减少数量后再提交。";
  }
  return "";
}

export function veoDurationConstraintIssue({
  durationSeconds,
  resolution = "",
  hasReferenceImages = false
} = {}) {
  const duration = Number(durationSeconds);
  if (!Number.isInteger(duration) || !VEO_ALLOWED_DURATIONS.includes(duration)) {
    return `Google Veo 3.1 只支持 4、6 或 8 秒整数时长，当前镜头为 ${durationSeconds} 秒，不得静默改写时长。`;
  }
  if (
    (hasReferenceImages || String(resolution || "").trim() === "1080p")
    && duration !== VEO_REQUIRED_DURATION_FOR_REF_OR_1080P
  ) {
    return `Google Veo 3.1 使用参考图或 1080p 分辨率时镜头时长必须为 8 秒，当前为 ${duration} 秒，不得静默改写时长；请调整本镜时长或改用其他供应商。`;
  }
  return "";
}
