// 22° perspective 3D particle wave oscillating along Blender's world Z / -Z axis.
// Uses a single shared rAF loop across all generating/upscaling video cards and pauses when idle or hidden.

const TILT_RAD = (22 * Math.PI) / 180;
const COS_TILT = Math.cos(TILT_RAD);
const SIN_TILT = Math.sin(TILT_RAD);

const DEFAULT_UPSCALE_ORBS = [
  "rgba(196, 126, 82, 0.78)",
  "rgba(248, 186, 114, 0.72)",
  "rgba(102, 66, 52, 0.86)",
  "rgba(216, 174, 142, 0.52)"
];

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function prefersReducedMotion() {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function boostAmbientRgb(r, g, b, minLuma = 74, satBoost = 1.38) {
  const avg = (r + g + b) / 3;
  let br = avg + (r - avg) * satBoost;
  let bg = avg + (g - avg) * satBoost;
  let bb = avg + (b - avg) * satBoost;
  const luma = 0.299 * br + 0.587 * bg + 0.114 * bb;
  if (luma < minLuma) {
    const lift = (minLuma - luma) * 0.88;
    br += lift;
    bg += lift * 0.94;
    bb += lift * 0.88;
  }
  return [
    Math.max(24, Math.min(255, Math.round(br))),
    Math.max(20, Math.min(255, Math.round(bg))),
    Math.max(20, Math.min(255, Math.round(bb)))
  ];
}

/**
 * Sample a 16x9 color grid + 4 Apple Music ambient mesh colors from a live <video> frame.
 * Falls back cleanly if the video frame is unavailable or cross-origin tainted.
 */
export function sampleVideoFramePalette(video) {
  const gw = 16;
  const gh = 9;
  if (
    !video
    || typeof document === "undefined"
    || !video.videoWidth
    || !video.videoHeight
    || Number(video.readyState) < 2
  ) {
    return {
      sampled: false,
      orbs: [...DEFAULT_UPSCALE_ORBS],
      grid: null
    };
  }
  try {
    const off = document.createElement("canvas");
    off.width = gw;
    off.height = gh;
    const ctx = off.getContext?.("2d", { willReadFrequently: true }) || off.getContext?.("2d");
    if (!ctx) return { sampled: false, orbs: [...DEFAULT_UPSCALE_ORBS], grid: null };
    ctx.drawImage(video, 0, 0, gw, gh);
    const pixels = ctx.getImageData(0, 0, gw, gh).data;
    const data = new Uint8Array(gw * gh * 3);
    for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) {
      data[j] = pixels[i];
      data[j + 1] = pixels[i + 1];
      data[j + 2] = pixels[i + 2];
    }
    const sampleRegion = (x0, y0, x1, y1, minLuma, alpha) => {
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const idx = (y * gw + x) * 3;
          sr += data[idx];
          sg += data[idx + 1];
          sb += data[idx + 2];
          count += 1;
        }
      }
      if (!count) return DEFAULT_UPSCALE_ORBS[0];
      const [r, g, b] = boostAmbientRgb(sr / count, sg / count, sb / count, minLuma, 1.42);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    };
    const orbs = [
      sampleRegion(0, 0, 8, 5, 86, 0.78),
      sampleRegion(8, 4, 16, 9, 98, 0.74),
      sampleRegion(2, 5, 11, 9, 66, 0.86),
      sampleRegion(8, 0, 16, 4, 92, 0.56)
    ];
    return { sampled: true, orbs, grid: { width: gw, height: gh, data } };
  } catch {
    return { sampled: false, orbs: [...DEFAULT_UPSCALE_ORBS], grid: null };
  }
}

function sampleGridRgb(grid, u, v) {
  const gx = Math.max(0, Math.min(grid.width - 1, Math.round(u * (grid.width - 1))));
  const gy = Math.max(0, Math.min(grid.height - 1, Math.round(v * (grid.height - 1))));
  const idx = (gy * grid.width + gx) * 3;
  return [grid.data[idx], grid.data[idx + 1], grid.data[idx + 2]];
}

export function renderParticleWaveFrame(ctx, width, height, elapsedSec, progressFraction = 0, options = {}) {
  if (!ctx || width <= 0 || height <= 0) return;
  ctx.clearRect(0, 0, width, height);

  const paletteGrid = options?.paletteGrid || null;
  const transparentBg = Boolean(options?.transparentBg || paletteGrid);

  // Subtle depth ambient behind the particle field (skipped when layered over Apple Music fluid blur)
  if (!transparentBg) {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.52,
      Math.min(width, height) * 0.04,
      width * 0.5,
      height * 0.52,
      Math.max(width, height) * 0.62
    );
    grad.addColorStop(0, "rgba(255, 173, 132, 0.07)");
    grad.addColorStop(0.55, "rgba(255, 255, 255, 0.02)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  const aspect = width / Math.max(1, height);
  const cols = aspect >= 1 ? 34 : 22;
  const rows = aspect >= 1 ? 20 : 30;
  const clampedProgress = Math.max(0, Math.min(1, Number(progressFraction) || 0));
  const zAmp = 0.25 * (1 - 0.18 * clampedProgress);
  const fov = 2.65;
  const camDist = 2.85;
  const scaleX = width * 0.56;
  const scaleY = height * 0.72;
  const cx = width * 0.5;
  const cy = height * 0.53;
  const baseRadius = Math.max(1.05, Math.min(width, height) * 0.0044);

  // Back-to-front ordering along Blender world Y (farther +Y first, nearer -Y last)
  for (let iy = rows - 1; iy >= 0; iy -= 1) {
    const ny = (iy / (rows - 1)) * 2 - 1; // -1 (front) .. +1 (back)
    for (let ix = 0; ix < cols; ix += 1) {
      const nx = (ix / (cols - 1)) * 2 - 1;
      const dist = Math.hypot(nx * 0.92, ny * 0.96);
      const edgeFade = 1 - smoothstep(0.58, 1.08, dist);
      if (edgeFade <= 0.01) continue;

      // Multi-wave Z / -Z oscillation in Blender world coordinates
      const waveA = Math.sin(nx * 3.15 + elapsedSec * 1.45) * Math.cos(ny * 2.25 - elapsedSec * 0.72);
      const waveB = Math.sin(nx * 1.95 - ny * 2.45 + elapsedSec * 1.08);
      const waveC = Math.cos(dist * 4.4 - elapsedSec * 1.85);
      const z = 0.56 * waveA + 0.30 * waveB + 0.14 * waveC; // [-1, +1] along Z / -Z
      const zWorld = z * zAmp;

      // 22° pitch perspective projection (+Z rises upward on screen)
      const camDepth = ny * COS_TILT - zWorld * SIN_TILT;
      const camUp = ny * SIN_TILT + zWorld * COS_TILT;
      const persp = fov / (camDist + camDepth);

      const sx = cx + nx * scaleX * persp;
      const sy = cy - camUp * scaleY * persp;
      if (sx < -4 || sx > width + 4 || sy < -4 || sy > height + 4) continue;

      const zNorm = Math.max(0, Math.min(1, (z + 1) * 0.5));
      const depthFade = Math.max(0.28, Math.min(1.1, persp * 0.96));
      const radius = baseRadius * (0.72 + zNorm * 0.98) * persp;
      const alpha = (0.14 + Math.pow(zNorm, 1.55) * 0.72) * edgeFade * Math.min(1, depthFade);
      if (alpha <= 0.015) continue;

      let r, g, b;
      if (paletteGrid) {
        // Sample the underlying video frame color at each particle's screen position,
        // subtly randomized per grid cell and lifted toward luminous pearlescent highlights on wave crests.
        const hash = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
        const j = (hash - Math.floor(hash) - 0.5) * 0.08;
        const u = Math.max(0, Math.min(1, sx / width + j));
        const v = Math.max(0, Math.min(1, sy / height - j));
        const [sr, sg, sb] = sampleGridRgb(paletteGrid, u, v);
        const [br, bg, bb] = boostAmbientRgb(sr, sg, sb, 148, 1.35);
        const crestLift = Math.pow(zNorm, 1.8) * 0.42;
        r = Math.round(br + (255 - br) * crestLift);
        g = Math.round(bg + (252 - bg) * crestLift);
        b = Math.round(bb + (248 - bb) * crestLift);
      } else {
        // +Z crests shift gently warm (#ffb693), -Z troughs stay cool muted slate
        const warmMix = Math.pow(zNorm, 2.2);
        r = Math.round(168 + warmMix * 87);
        g = Math.round(170 + warmMix * 16 + (1 - warmMix) * zNorm * 42);
        b = Math.round(178 - warmMix * 30 + (1 - warmMix) * zNorm * 34);
      }

      ctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function createParticleWaveManager(root) {
  const entries = new Map();
  let rafId = 0;
  let disposed = false;

  const ensureSized = (canvas, entry) => {
    const cssW = Math.max(1, Math.round(canvas.clientWidth || canvas.parentElement?.clientWidth || 620));
    const cssH = Math.max(1, Math.round(canvas.clientHeight || canvas.parentElement?.clientHeight || 348));
    const dpr = Math.min(typeof window !== "undefined" ? (window.devicePixelRatio || 1) : 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      entry.cssW = cssW;
      entry.cssH = cssH;
      entry.dpr = dpr;
    }
    return entry;
  };

  const drawOne = (canvas, entry, nowMs) => {
    const ctx = entry.ctx;
    if (!ctx) return;
    ensureSized(canvas, entry);
    ctx.setTransform(entry.dpr, 0, 0, entry.dpr, 0, 0);
    const elapsedSec = (nowMs - entry.originMs) / 1000;
    const rawPct = Number(canvas.dataset.waveProgress);
    const progress = Number.isFinite(rawPct) ? Math.max(0, Math.min(1, rawPct / 100)) : 0;
    const options = canvas.dataset.waveMode === "upscale"
      ? { paletteGrid: canvas._wavePaletteGrid || null, transparentBg: true }
      : undefined;
    renderParticleWaveFrame(ctx, entry.cssW, entry.cssH, elapsedSec, progress, options);
  };

  const stopLoop = () => {
    if (rafId && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = 0;
  };

  const tick = (nowMs) => {
    rafId = 0;
    if (disposed || !entries.size) return;
    if (typeof document !== "undefined" && document.hidden) return;
    for (const [canvas, entry] of entries) {
      if (!canvas.isConnected) {
        entries.delete(canvas);
        continue;
      }
      drawOne(canvas, entry, nowMs);
    }
    if (entries.size && !prefersReducedMotion() && typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(tick);
    }
  };

  const startLoop = () => {
    if (disposed || !entries.size) return;
    if (typeof document !== "undefined" && document.hidden) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (prefersReducedMotion()) {
      for (const [canvas, entry] of entries) drawOne(canvas, entry, now);
      return;
    }
    if (!rafId && typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(tick);
    }
  };

  const onVisibility = () => {
    if (typeof document === "undefined") return;
    if (document.hidden) stopLoop();
    else startLoop();
  };
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisibility);
  }

  function sync() {
    if (disposed || !root || typeof root.querySelectorAll !== "function") return;
    const found = new Set(root.querySelectorAll("[data-sc-wave-canvas]"));
    for (const canvas of [...entries.keys()]) {
      if (!found.has(canvas) || !canvas.isConnected) entries.delete(canvas);
    }
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    for (const canvas of found) {
      if (entries.has(canvas)) continue;
      const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
      if (!ctx) continue;
      const entry = { ctx, originMs: now, cssW: 0, cssH: 0, dpr: 1 };
      entries.set(canvas, entry);
      drawOne(canvas, entry, now);
    }
    if (entries.size) startLoop();
    else stopLoop();
  }

  function dispose() {
    disposed = true;
    stopLoop();
    entries.clear();
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
  }

  return { sync, dispose, activeCount: () => entries.size };
}
