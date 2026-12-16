// Google AI Studio 原生生图模型清单、尺寸/比例映射与前端展示标签（前后端共用唯一来源）。

export const GEMINI_IMAGE_PROVIDER = "GeminiImage";
export const GEMINI_IMAGE_DEFAULT_MODEL = "gemini-nano-banana-2.1";
export const GEMINI_IMAGE_MODELS = Object.freeze([
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-image",
  "gemini-3-pro-image",
  "gemini-3.1-flash-lite-image",
  "gemini-2.5-flash-image"
]);

export const GEMINI_IMAGE_MODEL_LABELS = Object.freeze({
  "gemini-nano-banana-2.1": "Nano Banana 2.1",
  "gemini-3.1-flash-image": "Nano Banana 2",
  "gemini-3-pro-image": "Nano Banana Pro",
  "gemini-3.1-flash-lite-image": "Nano Banana 2 Lite",
  "gemini-2.5-flash-image": "Nano Banana"
});

export const LOCAL_FLUX_MODEL = "FLUX.2-klein-4B-6bit";
const fluxPixels = {"1:1":[1024,1024], "16:9":[1024,576], "9:16":[576,1024], "4:3":[1024,768], "3:4":[768,1024], "2:1":[1152,576]};
export function localFluxDimensions(size = "3:4") {
  if (Object.hasOwn(fluxPixels, size)) return fluxPixels[size];
  const match = /^(\d+)x(\d+)$/.exec(size);
  if (match) {
    const ratio = Number(match[1]) / Number(match[2]);
    for (const [w,h] of Object.values(fluxPixels)) if (Math.abs(w/h-ratio) < .005) return [w,h];
  }
  throw Error("不支持的本地 FLUX 画幅：" + size);
}

export const IMAGE_GENERATION_PROVIDERS = Object.freeze(["Jimeng", GEMINI_IMAGE_PROVIDER, "LibTV", "Lovart", "Dreamina", "LocalFlux"]);
export const IMAGE_GENERATION_PROVIDER_LABELS = Object.freeze({
  LocalFlux: "本地 FLUX",
  Jimeng: "即梦（Jimeng）",
  Dreamina: "即梦官网（Dreamina）",
  [GEMINI_IMAGE_PROVIDER]: "Google Nano Banana"
});
export const IMAGE_GENERATION_PROVIDER_SHORT_LABELS = Object.freeze({
  LocalFlux: "本地 FLUX",
  Jimeng: "即梦",
  Dreamina: "即梦官网",
  [GEMINI_IMAGE_PROVIDER]: "Google Nano Banana"
});

export const DREAMINA_SUPPORTED_ASPECT_RATIOS = Object.freeze([
  "21:9",
  "16:9",
  "3:2",
  "4:3",
  "1:1",
  "3:4",
  "2:3",
  "9:16"
]);

export const DREAMINA_IMAGE_SIZE_TIERS = Object.freeze(["1K", "1.5K", "2K", "4K"]);

export function canvasDreaminaImageSizes(model = "") {
  const id = String(model || "").trim();
  if (id === "3.0" || id === "3.1") return ["1K", "2K"];
  if (id === "5.0Pro") return ["1.5K", "2K", "4K"];
  return ["2K", "4K"];
}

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

export const GEMINI_IMAGE_SIZE_TIERS = Object.freeze(["512", "1K", "2K", "4K"]);

export function normalizeImageGenerationProvider(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return "";
  if (normalized === "localflux") return "LocalFlux";
  if (normalized === "lovart") return "Lovart";
  if (normalized === "libtv") return "LibTV";
  if (["dreamina", "jimengweb", "jimeng-web", "jimeng_web", "即梦官网"].includes(normalized)) return "Dreamina";
  if (normalized === "jimeng" || normalized === "即梦") return "Jimeng";
  if ([
    "geminiimage",
    "gemini-image",
    "gemini_image",
    "googleimage",
    "google-image",
    "nanobanana",
    "nano-banana"
  ].includes(normalized)) {
    return GEMINI_IMAGE_PROVIDER;
  }
  return "";
}

export function geminiImageModelLabel(model = "") {
  const key = String(model || "").trim();
  return GEMINI_IMAGE_MODEL_LABELS[key] || "";
}

export function imageGenerationProviderLabel(provider = "") {
  const normalized = normalizeImageGenerationProvider(provider) || String(provider || "").trim();
  return IMAGE_GENERATION_PROVIDER_LABELS[normalized] || normalized || "即梦（Jimeng）";
}

export function imageGenerationProviderShortLabel(provider = "") {
  const normalized = normalizeImageGenerationProvider(provider) || String(provider || "").trim();
  return IMAGE_GENERATION_PROVIDER_SHORT_LABELS[normalized] || normalized || "即梦";
}

export function normalizeGeminiImageSize(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const upper = raw.toUpperCase();
  if (GEMINI_IMAGE_SIZE_TIERS.includes(upper)) return upper;
  return "";
}

export function geminiImageSupportsImageSize(model = "") {
  return String(model || "").trim() !== "gemini-2.5-flash-image";
}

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

// Gemini Pro does not expose the lower 512 tier. The original Flash image model has no size setting.
export function canvasGeminiImageSizes(model) {
  if (!geminiImageSupportsImageSize(model)) return [];
  return model === "gemini-3-pro-image" ? GEMINI_IMAGE_SIZE_TIERS.filter(size => size !== "512") : GEMINI_IMAGE_SIZE_TIERS;
}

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
