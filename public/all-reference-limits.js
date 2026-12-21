/**
 * 全能参考（all_reference）素材的供应商上限。
 *
 * 这些数字只在这里定义一份，消费者是 `validateAllReferenceArtifacts`
 * （src/shot-video-generator.js，成片前的权威闸门）与
 * `validateAllReferenceAssetDescriptors`（public/app.js，单镜路径的浏览器预检）。
 * 再抄一份就等于给同一条业务约束建第二套数字——上限一变必然漏改。
 * （原来还有批量生成的批前预检，已随 3.0 批量视频于 2026-10-11 删除。）
 *
 * 这里**只放数字，不放校验函数**：调用点的数据形状本来就不同（浏览器是带
 * `referenceCount` 倍数的 descriptor、生成器是解码落盘后的 artifact），强行统一形状
 * 会把改动面扩大到远超「共用同一批上限」这件事本身。
 *
 * 放在 public/ 是照搬 public/character-reference-audio.js 的既有先例：那里的常量
 * 同时被浏览器与服务端导入。
 *
 * 数值来源：Seedance 2.0 与 MiniMax H3 的全能参考接口公开限制，与本文件被提取前
 * 三处调用点里的字面量逐字一致，本次提取不改变任何一个数字。
 */

export const ALL_REFERENCE_MAX_IMAGES = 9;
export const ALL_REFERENCE_MAX_VIDEOS = 3;
export const ALL_REFERENCE_MAX_AUDIOS = 3;

// 单段参考视频/音频的时长区间。
export const ALL_REFERENCE_MEDIA_MIN_SECONDS = 2;
export const ALL_REFERENCE_MEDIA_MAX_SECONDS = 15;

// 视频、音频各自的总时长上限。0.05 的余量是留给 ffprobe 实测时长的小数尾巴，
// 不是业务上的宽容度——15.00 秒的素材不该因为解码出 15.003 被判超限。
export const ALL_REFERENCE_MEDIA_TOTAL_SECONDS = 15.05;

export const ALL_REFERENCE_MAX_VIDEO_BYTES = 50 * 1024 * 1024;
// Includes base64 expansion, prompt and other request fields.
export const ALL_REFERENCE_MAX_REQUEST_BYTES = 64 * 1024 * 1024;

// MiniMax H3 在分项上限之外还有一个混合素材总数上限；Seedance 不施加该约束。
export const MINIMAX_H3_MAX_TOTAL_ASSETS = 12;

export function resolveAllReferenceLimits(overrides = null, { maxTotal = Number.POSITIVE_INFINITY } = {}) {
  const r = overrides && typeof overrides === "object" ? overrides : null;
  const videoMaxBytes = Math.min(r?.videoMaxBytes ?? ALL_REFERENCE_MAX_VIDEO_BYTES, ALL_REFERENCE_MAX_VIDEO_BYTES);
  return {
    maxImages: r?.maxImages ?? ALL_REFERENCE_MAX_IMAGES,
    maxVideos: r?.maxVideos ?? ALL_REFERENCE_MAX_VIDEOS,
    maxAudios: r?.maxAudios ?? ALL_REFERENCE_MAX_AUDIOS,
    maxTotal: r?.maxTotal ?? maxTotal,
    videoMinSeconds: r?.videoMinSeconds ?? ALL_REFERENCE_MEDIA_MIN_SECONDS,
    videoDisplayMinSeconds: r?.videoDisplayMinSeconds ?? ALL_REFERENCE_MEDIA_MIN_SECONDS,
    videoMaxSeconds: r?.videoMaxSeconds ?? ALL_REFERENCE_MEDIA_MAX_SECONDS,
    videoDisplayMaxSeconds: r?.videoDisplayMaxSeconds ?? ALL_REFERENCE_MEDIA_MAX_SECONDS,
    videoTotalSeconds: r?.videoTotalSeconds ?? ALL_REFERENCE_MEDIA_TOTAL_SECONDS,
    videoDisplayTotalSeconds: r?.videoDisplayTotalSeconds ?? ALL_REFERENCE_MEDIA_MAX_SECONDS,
    videoMaxBytes,
    audioMinSeconds: r?.audioMinSeconds ?? ALL_REFERENCE_MEDIA_MIN_SECONDS,
    audioDisplayMinSeconds: r?.audioDisplayMinSeconds ?? ALL_REFERENCE_MEDIA_MIN_SECONDS,
    audioMaxSeconds: r?.audioMaxSeconds ?? ALL_REFERENCE_MEDIA_MAX_SECONDS,
    audioDisplayMaxSeconds: r?.audioDisplayMaxSeconds ?? ALL_REFERENCE_MEDIA_MAX_SECONDS,
    audioTotalSeconds: r?.audioTotalSeconds ?? ALL_REFERENCE_MEDIA_TOTAL_SECONDS,
    audioDisplayTotalSeconds: r?.audioDisplayTotalSeconds ?? ALL_REFERENCE_MEDIA_MAX_SECONDS,
    audioMaxBytes: r?.audioMaxBytes ?? Number.POSITIVE_INFINITY
  };
}
