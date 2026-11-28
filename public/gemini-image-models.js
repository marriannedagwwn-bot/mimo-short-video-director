export const GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS = Object.freeze([
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9"
]);

function gcd(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const temp = y;
    y = x % y;
    x = temp;
  }
  return x || 1;
}

/**
 * 将既有的 WxH 像素尺寸（如 1728x2304、2560x1440）或比例串映射为 Gemini generateContent
 * imageConfig.aspectRatio 支持的标准比例；空值回退为角色参考图默认的 3:4。
 */
export function geminiImageAspectRatioFromSize(size = "") {
  const text = String(size || "").trim();
  if (!text) return "3:4";
  if (GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS.includes(text)) return text;
  const match = /^(\d+)\s*[xX×:]\s*(\d+)$/u.exec(text);
  if (!match) return "3:4";
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return "3:4";
  const divisor = gcd(width, height);
  const reduced = `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
  if (GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS.includes(reduced)) return reduced;
  const targetRatio = width / height;
  let closest = "3:4";
  let bestDelta = Infinity;
  for (const candidate of GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS) {
    const [cw, ch] = candidate.split(":").map(Number);
    const delta = Math.abs(targetRatio - (cw / ch));
    if (delta < bestDelta) {
      bestDelta = delta;
      closest = candidate;
    }
  }
  return closest;
}
