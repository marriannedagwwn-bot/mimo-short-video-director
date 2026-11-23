export const META_VIDEO_MODEL = "meta-ai-web-video";
export const META_VIDEO_REFERENCE_LIMIT = 32 * 1024 * 1024;
export const META_VIDEO_REFERENCE_TYPES = Object.freeze([
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/avif",
  "image/heic", "image/heif", "image/tiff", "video/mp4", "video/quicktime"
]);

export function metaVideoReferenceIssue(assets) {
  if (!Array.isArray(assets) || assets.some((asset) => !asset || typeof asset !== "object")) return "参考素材必须是文件列表。";
  for (const asset of assets) {
    const mime = asset.mimeType || asset.file?.type || asset.dataUrl?.match(/^data:([^;,]+)/i)?.[1];
    if (asset.mediaType === "audio" || (mime && !META_VIDEO_REFERENCE_TYPES.includes(mime))) {
      return "Meta AI 支持参考图片和 MP4、MOV 视频。请移除音频或转换不支持的文件格式。";
    }
  }
  if (assets.reduce((total, asset) => total + Number(asset.sizeBytes || asset.file?.size || 0), 0) > META_VIDEO_REFERENCE_LIMIT) {
    return "Meta AI 本地扩展每次最多接收 32 MiB 参考素材，请缩小文件后再提交。";
  }
  return "";
}
