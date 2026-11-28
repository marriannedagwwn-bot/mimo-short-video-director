// Explicit pixel dimensions keep the requested composition when submitting Jimeng's single size field.
const imageDimensions = Object.freeze({
  "16:9": ["2560x1440", "3840x2160"],
  "9:16": ["1440x2560", "2160x3840"],
  "1:1": ["2048x2048", "3072x3072"],
  "4:3": ["2304x1728", "3456x2592"],
  "3:4": ["1728x2304", "2592x3456"]
});
export const CANVAS_IMAGE_RATIOS = Object.freeze(Object.keys(imageDimensions));
export function jimengCanvasDimensions(ratio, tier) {
  return imageDimensions[ratio]?.[["2K","3K"].indexOf(tier)] || "";
}

export function canvasImageRatioFromSize(size = "") {
  const match = /^(\d+)\s*[xX×:]\s*(\d+)$/u.exec(String(size).trim());
  if (!match || !Number(match[1]) || !Number(match[2])) return "3:4";
  const ratio = Number(match[1]) / Number(match[2]);
  const distance = value => {
    const [width, height] = value.split(":").map(Number);
    return Math.abs(width / height - ratio);
  };
  return CANVAS_IMAGE_RATIOS.reduce((closest, value) => distance(value) < distance(closest) ? value : closest);
}
