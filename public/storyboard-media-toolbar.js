import { cameraModeOptions, canvasImageAsset, loadCanvasImage, mountPanoramaViewer } from "./canvas-panorama.js";
import { sampleVideoFramePalette } from "./canvas-particle-wave.js";

const UPSCALE_ENGINE = "local-realesrgan";
const UPSCALE_PREFS_KEY = "mimo.canvasUpscalePrefs.v1";

const UPSCALE_RESOLUTIONS = [
  { value: "1080p", label: "1080P", longEdge: 1920 },
  { value: "2k", label: "2K", longEdge: 2560 },
  { value: "4k", label: "4K", longEdge: 3840 }
];

const UPSCALE_MODELS = [
  { value: "anime", name: "AnimeVideo-v3", note: "动漫推荐" },
  { value: "detail", name: "x4plus-anime", note: "极致线条" },
  { value: "clean", name: "x4plus", note: "柔和写实" }
];

export function resolveUpscaleResolution(sourceWidth, sourceHeight, preferred = "2k") {
  const srcLong = Math.max(Number(sourceWidth) || 0, Number(sourceHeight) || 0);
  const validPreferred = UPSCALE_RESOLUTIONS.find(r => r.value === preferred) || UPSCALE_RESOLUTIONS[1];
  if (srcLong <= 0 || validPreferred.longEdge >= srcLong) return validPreferred.value;
  const bumped = UPSCALE_RESOLUTIONS.find(r => r.longEdge >= srcLong);
  return bumped ? bumped.value : "4k";
}

export function upscaleResolutionPreview(sourceWidth, sourceHeight, resolution) {
  const w = Number(sourceWidth) || 0;
  const h = Number(sourceHeight) || 0;
  const spec = UPSCALE_RESOLUTIONS.find(r => r.value === resolution) || UPSCALE_RESOLUTIONS[1];
  if (w < 2 || h < 2) return { label: spec.label, width: 0, height: 0, text: `目标 ${spec.label}` };
  const srcLong = Math.max(w, h);
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  const scale = spec.longEdge / srcLong;
  const tw = w >= h ? spec.longEdge : even(w * scale);
  const th = h > w ? spec.longEdge : even(h * scale);
  return { label: spec.label, width: tw, height: th, text: `${w}×${h} → ${tw}×${th}` };
}

function loadUpscalePrefs() {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(UPSCALE_PREFS_KEY) : null;
    const parsed = raw ? JSON.parse(raw) : null;
    const resolution = UPSCALE_RESOLUTIONS.some(r => r.value === parsed?.resolution) ? parsed.resolution : "2k";
    const preset = UPSCALE_MODELS.some(m => m.value === parsed?.preset) ? parsed.preset : "anime";
    return { resolution, preset };
  } catch {
    return { resolution: "2k", preset: "anime" };
  }
}

function saveUpscalePrefs(prefs) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(UPSCALE_PREFS_KEY, JSON.stringify({
        resolution: prefs.resolution,
        preset: prefs.preset
      }));
    }
  } catch { /* ignore private mode */ }
}

const icons = {
  upscale:"M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Zm3.5 3v6m0-3h4m0-3v6m3.5-6h2a2.5 2.5 0 0 1 0 5h-2v-5Z",
  subtitles:"M3 5h18v14H3z M6 14h4m3 0h4M3 2l18 20",
  frame:"M4 8V4h4m8 0h4v4m0 8v4h-4M8 20H4v-4m3-7h3l1-2h3l1 2h2v7H7z",
  download:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  panorama:"M2 6q10-5 20 0v13q-10-5-20 0z M7 5v11m10-11v11",
  view:"M3 9V5h4m10 0h4v4m0 6v4h-4M7 19H3v-4 M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  original:"M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5",
  grid:"M3 3h18v18H3z M9 3v18m6-18v18M3 9h18M3 15h18"
};
function button(action,label,mode,title=label) {
  return `<button type="button" data-media-tool="${action}" data-for="${mode}" title="${title}" aria-label="${title}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[action]}"/></svg><span>${label}</span></button>`;
}
export function mediaToolbarHtml() {
  return `<div class="sc-media-tools" role="group" aria-label="节点媒体工具" hidden>
    <span class="sc-upscale-split" data-for="video">${button("upscale","变超清","video","直接以当前 AI 超清设置开始处理（点右侧 ▾ 切换分辨率与模型）")}<button type="button" class="sc-upscale-caret" data-upscale-menu-toggle data-for="video" title="选择超清分辨率与模型" aria-label="选择超清分辨率与模型" aria-expanded="false">▾</button></span>${button("subtitles","去字幕","video")}${button("frame","抽帧","video","抽取当前帧为图片节点")}
    ${button("panorama","生成 720° 全景","image")}${button("view","按全景图取景","image")}${button("grid","宫格切分","image")}${button("original","查看原图","image")}
    ${button("download","下载","both")}<div class="sc-upscale-popover" data-upscale-popover hidden></div></div>`;
}

function download(url,name) {
  const link = document.createElement("a");
  link.href = url; link.download = name;
  link.click();
}

function currentFrame(video) {
  if (!video || video.readyState < 2 || video.seeking || !video.videoWidth) throw Error("请等画面载入，或暂停在需要的那一帧。");
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video,0,0);
  return canvas;
}

export async function lastVideoFrameAsset(url, name) {
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.crossOrigin = "anonymous";
  let timeout;
  try {
    await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(Error("读取上一镜尾帧超时，请重试。")), 30000);
      video.onerror = () => reject(Error("无法读取上一镜已采用的视频。"));
      video.onloadeddata = () => {
        video.onloadeddata = null;
        if (!Number.isFinite(video.duration) || video.duration <= 0) {
          reject(Error("上一镜视频时长无效，无法提取尾帧。"));
          return;
        }
        video.onseeked = resolve;
        video.currentTime = Math.max(0, video.duration - 0.000001);
      };
      video.src = url;
    });
    return canvasImageAsset(currentFrame(video), name);
  } finally {
    clearTimeout(timeout);
    video.onerror = video.onloadeddata = video.onseeked = null;
    video.removeAttribute("src");
    video.load();
  }
}

function selectRegion(surface,marker) {
  let region = {x:.12,y:.78,width:.76,height:.14}, start;
  function paint() {
    Object.assign(marker.style,{left:region.x*100+"%",top:region.y*100+"%",width:region.width*100+"%",height:region.height*100+"%"});
  }
  const point = ev=>{
    const r=surface.getBoundingClientRect();
    return {x:Math.max(0,Math.min(1,(ev.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(ev.clientY-r.top)/r.height))};
  };
  surface.onpointerdown = ev=>{
    if (ev.button!==0) return;
    start=point(ev); surface.setPointerCapture(ev.pointerId);
  };
  surface.onpointermove = ev=>{
    if (!start) return;
    const end=point(ev);
    region={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)};
    paint();
  };
  surface.onlostpointercapture = ()=>{start=null;};
  paint();
  return ()=>region;
}

export function mountMediaToolbar({
  root, view, material, position, columns, popup, escape: e, focus,
  removeSubtitles, upscaleVideo, startUpscaleVideo, upscaleStatus, cancelUpscaleVideo, dismissUpscaleVideo,
  adoptUpscaledVideo, onWavesChanged, onUpscaleNotice, imageTools
}) {
  const bar = root.querySelector(".sc-media-tools"), dialog = root.querySelector(".sc-dialog");
  const viewport = root.querySelector(".sc-viewport"), body = dialog.querySelector("[data-sc-body]");
  const popover = bar.querySelector("[data-upscale-popover]");
  const upscaleJobs = new Map();
  const adoptingShots = new Set();
  const paletteCache = new Map();
  const notifiedFailures = new Set();
  let upscalePrefs = loadUpscalePrefs();
  let upscalePollTimer = null;
  let popoverShotId = "";
  let disposed = false;

  function itemForShot(shotId) {
    const video = columns.get(shotId)?.querySelector(".sc-cover video");
    return video
      ? { kind: "video", video, url: video.getAttribute("src"), home: shotId, box: position(shotId), name: shotId }
      : { kind: "video", video: null, url: "", home: shotId, box: position(shotId), name: shotId };
  }

  function applyPaletteToOverlay(overlay, palette) {
    if (!overlay || !palette) return;
    const orbs = palette.orbs || [];
    for (let i = 0; i < 4; i += 1) {
      if (orbs[i]) overlay.style.setProperty(`--am-c${i + 1}`, orbs[i]);
    }
    const waveCanvas = overlay.querySelector("[data-sc-wave-canvas]");
    if (waveCanvas) waveCanvas._wavePaletteGrid = palette.grid || null;
  }

  function getOrSamplePalette(shotId, video, overlay) {
    const cached = paletteCache.get(shotId);
    if (cached?.sampled) return cached;
    const sampled = sampleVideoFramePalette(video);
    if (sampled.sampled) {
      paletteCache.set(shotId, sampled);
      return sampled;
    }
    if (video && !video._scPalettePending) {
      video._scPalettePending = true;
      const onReady = () => {
        video._scPalettePending = false;
        const fresh = sampleVideoFramePalette(video);
        if (fresh.sampled) {
          paletteCache.set(shotId, fresh);
          const liveOverlay = columns.get(shotId)?.querySelector?.("[data-upscale-overlay]");
          if (liveOverlay) applyPaletteToOverlay(liveOverlay, fresh);
        }
      };
      video.addEventListener?.("loadeddata", onReady, { once: true });
      video.addEventListener?.("seeked", onReady, { once: true });
    }
    return sampled;
  }

  function closeUpscalePopover() {
    if (!popover || popover.hidden) return;
    popover.hidden = true;
    popoverShotId = "";
    const caret = bar.querySelector("[data-upscale-menu-toggle]");
    caret?.setAttribute("aria-expanded", "false");
  }

  function syncToolbarUpscaleLabel(item) {
    const btn = bar.querySelector("[data-media-tool=upscale]");
    if (!btn) return;
    const effRes = resolveUpscaleResolution(item?.video?.videoWidth, item?.video?.videoHeight, upscalePrefs.resolution);
    const spec = UPSCALE_RESOLUTIONS.find(r => r.value === effRes) || UPSCALE_RESOLUTIONS[1];
    const model = UPSCALE_MODELS.find(m => m.value === upscalePrefs.preset) || UPSCALE_MODELS[0];
    const span = btn.querySelector("span");
    if (span) span.textContent = `变超清 · ${spec.label}`;
    btn.title = `直接以 ${spec.label} · ${model.name} 开始 AI 超清（点右侧 ▾ 修改设置）`;
  }

  function renderUpscalePopover(item) {
    if (!popover || !item || item.kind !== "video") return;
    const srcW = Number(item.video?.videoWidth) || 0;
    const srcH = Number(item.video?.videoHeight) || 0;
    const srcLong = Math.max(srcW, srcH);
    const effRes = resolveUpscaleResolution(srcW, srcH, upscalePrefs.resolution);
    const preview = upscaleResolutionPreview(srcW, srcH, effRes);
    popover.innerHTML = `<div class="sc-up-top">
      <span>${e(preview.text)}</span>
      <em>本机 AI · 0 积分</em>
    </div>
    <div class="sc-up-seg" role="radiogroup" aria-label="目标分辨率">
      ${UPSCALE_RESOLUTIONS.map(r => {
        const disabled = srcLong > 0 && r.longEdge < srcLong;
        const active = r.value === effRes;
        return `<button type="button" data-up-res="${r.value}" aria-pressed="${active}"${disabled ? ' disabled title="低于原片分辨率"' : ""}>${r.label}</button>`;
      }).join("")}
    </div>
    <div class="sc-up-models" role="radiogroup" aria-label="AI 模型">
      ${UPSCALE_MODELS.map(m => {
        const active = m.value === upscalePrefs.preset;
        return `<button type="button" class="sc-up-model" data-up-preset="${m.value}" aria-pressed="${active}"><span><strong>${e(m.name)}</strong><small>${e(m.note)}</small></span><i>✓</i></button>`;
      }).join("")}
    </div>
    <button type="button" class="sc-up-run" data-up-start="${e(item.home)}">开始超清</button>`;
  }

  function openUpscalePopover(item) {
    if (!popover || !item || item.kind !== "video") return;
    popoverShotId = item.home;
    renderUpscalePopover(item);
    popover.hidden = false;
    const caret = bar.querySelector("[data-upscale-menu-toggle]");
    caret?.setAttribute("aria-expanded", "true");
  }

  async function autoAdoptUpscaleJob(shotId, job) {
    if (!adoptUpscaledVideo || adoptingShots.has(shotId) || !job?.result?.url) return;
    adoptingShots.add(shotId);
    try {
      const applied = await adoptUpscaledVideo({
        shotId,
        outputUrl: job.result.url,
        engine: job.engine || UPSCALE_ENGINE,
        resolution: job.resolution || job.result.resolution,
        preset: job.preset || job.result.preset,
        skipConfirm: true
      });
      if (applied) {
        if (dismissUpscaleVideo) {
          try { await dismissUpscaleVideo({ shotId, adopted: true }); } catch { /* ignore */ }
        }
        const cur = upscaleJobs.get(shotId);
        if (cur) cur.adoptedAt = new Date().toISOString();
        paletteCache.delete(shotId);
      }
    } catch (error) {
      const cur = upscaleJobs.get(shotId);
      if (cur) {
        cur.status = "failed";
        cur.error = error?.message || "应用超清版本失败";
      }
      onUpscaleNotice?.({ shotId, tone: "error", message: `${shotId} 超清应用失败 · ${error?.message || "请重试"}` });
    } finally {
      adoptingShots.delete(shotId);
      renderUpscaleBadges();
      dock();
    }
  }

  function removeUpscaleOverlay(col) {
    const preview = col?.querySelector?.(".sc-node-preview");
    const cover = col?.querySelector?.(".sc-cover");
    const overlay = cover?.querySelector?.("[data-upscale-overlay]");
    const cancelBtn = preview?.querySelector?.("[data-upscale-cancel-shot]");
    let removed = false;
    if (overlay) { overlay.remove(); removed = true; }
    if (cancelBtn) cancelBtn.remove();
    preview?.classList?.remove?.("is-upscaling");
    return removed;
  }

  function renderUpscaleBadges() {
    let waveChanged = false;
    for (const [shotId, col] of columns.entries()) {
      const preview = col?.querySelector?.(".sc-node-preview");
      const cover = col?.querySelector?.(".sc-cover");
      if (!cover) continue;
      const job = upscaleJobs.get(shotId);
      const isRunning = job?.status === "running";
      const isAdopting = job?.status === "completed" && !job.adoptedAt && Boolean(job.result?.url);
      const isFailed = job?.status === "failed" || job?.status === "interrupted";

      if (isAdopting && !adoptingShots.has(shotId)) {
        void autoAdoptUpscaleJob(shotId, job);
      }

      if (isRunning || isAdopting) {
        preview?.querySelector?.("[data-upscale-badge]")?.remove();
        preview?.classList?.add?.("is-upscaling");
        const pct = isAdopting ? 99 : Math.max(1, Math.min(99, Number(job.progressPercent) || 1));
        const resLabel = String(job.resolution || "2k").toUpperCase();
        const metaText = isAdopting
          ? `${resLabel} · 正在替换成片`
          : job.totalFrames > 0
            ? `${resLabel} · ${job.completedFrames || 0} / ${job.totalFrames} 帧`
            : `${resLabel} · ${job.stage === "encoding" ? "封装音轨" : job.stage === "extracting" ? "拆帧中" : "AI 准备中"}`;
        const pillText = isAdopting ? "应用超清中..." : `超清中 ${pct}%...`;

        let overlay = cover.querySelector("[data-upscale-overlay]");
        if (!overlay) {
          overlay = document.createElement("span");
          overlay.className = "sc-upscale-overlay";
          overlay.dataset.upscaleOverlay = shotId;
          overlay.innerHTML = `<span class="sc-upscale-mesh" aria-hidden="true"><i class="sc-am-orb is-1"></i><i class="sc-am-orb is-2"></i><i class="sc-am-orb is-3"></i><i class="sc-am-orb is-4"></i></span><span class="sc-upscale-veil" aria-hidden="true"></span><canvas class="sc-wave-canvas" data-sc-wave-canvas data-wave-mode="upscale" data-wave-progress="${pct}" aria-hidden="true"></canvas><span class="sc-upscale-meta-pill" data-upscale-meta></span><span class="sc-loading-pill" data-upscale-pill></span>`;
          cover.appendChild(overlay);
          const video = cover.querySelector("video");
          applyPaletteToOverlay(overlay, getOrSamplePalette(shotId, video, overlay));
          waveChanged = true;
        }
        const waveCanvas = overlay.querySelector("[data-sc-wave-canvas]");
        if (waveCanvas) waveCanvas.dataset.waveProgress = String(pct);
        const metaEl = overlay.querySelector("[data-upscale-meta]");
        if (metaEl && metaEl.textContent !== metaText) metaEl.textContent = metaText;
        const pillEl = overlay.querySelector("[data-upscale-pill]");
        if (pillEl && pillEl.textContent !== pillText) pillEl.textContent = pillText;

        if (preview && cancelUpscaleVideo && !isAdopting) {
          if (!preview.querySelector("[data-upscale-cancel-shot]")) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "sc-cancel-task sc-upscale-cancel";
            btn.dataset.upscaleCancelShot = shotId;
            btn.textContent = "取消超清";
            preview.appendChild(btn);
          }
        } else {
          preview?.querySelector?.("[data-upscale-cancel-shot]")?.remove();
        }
        continue;
      }

      if (removeUpscaleOverlay(col)) waveChanged = true;

      const badgeHost = preview || cover;
      let badge = badgeHost.querySelector("[data-upscale-badge]");
      if (!isFailed) {
        badge?.remove();
        continue;
      }
      const failKey = `${shotId}:${job.updatedAt || job.startedAt || job.error || job.status}`;
      if (!notifiedFailures.has(failKey)) {
        notifiedFailures.add(failKey);
        onUpscaleNotice?.({
          shotId,
          tone: "error",
          message: `${shotId} 超清失败 · ${job.error || "请重试"}`
        });
      }
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "sc-upscale-badge";
        badge.dataset.upscaleBadge = shotId;
        badge.innerHTML = `<button type="button" class="sc-upscale-retry" data-upscale-retry="${e(shotId)}"><i></i><span></span></button><button type="button" class="sc-upscale-dismiss" data-upscale-dismiss="${e(shotId)}" aria-label="关闭失败提示">×</button>`;
        badgeHost.appendChild(badge);
      }
      badge.dataset.state = job.status;
      const retryBtn = badge.querySelector("[data-upscale-retry]");
      if (retryBtn) {
        const label = job.status === "interrupted" ? "超清中断 · 重试" : "超清失败 · 重试";
        retryBtn.title = job.error || "点击重新超清";
        const span = retryBtn.querySelector("span");
        if (span && span.textContent !== label) span.textContent = label;
      }
    }
    if (waveChanged) onWavesChanged?.();
  }

  function ensureUpscalePolling() {
    if (disposed || !upscaleStatus) return;
    const hasRunning = [...upscaleJobs.values()].some(job => job?.status === "running");
    if (!hasRunning) {
      if (upscalePollTimer) { clearInterval(upscalePollTimer); upscalePollTimer = null; }
      return;
    }
    if (upscalePollTimer) return;
    upscalePollTimer = setInterval(() => {
      void refreshUpscaleJobs();
    }, 900);
  }

  async function refreshUpscaleJobs() {
    if (disposed || !upscaleStatus) return;
    try {
      const data = await upscaleStatus({});
      if (disposed) return;
      upscaleJobs.clear();
      for (const job of Array.isArray(data?.jobs) ? data.jobs : []) {
        if (job?.shotId) upscaleJobs.set(job.shotId, job);
      }
      renderUpscaleBadges();
      ensureUpscalePolling();
      dock();
    } catch { /* ignore transient poll errors */ }
  }

  if (upscaleStatus) {
    void refreshUpscaleJobs();
  }
  function current() {
    if (view.deselected) return null;
    const mat = material.selectedTarget();
    if (mat) {
      const n = mat.node, url = n.asset?.dataUrl || n.slotImage;
      return mat.element && mat.kind === "image" && url && !mat.busy ? {kind:"image",node:n,url,home:n.home,box:material.box(n),name:n.asset?.name || n.slot?.fileName || n.label} : null;
    }
    const video = columns.get(view.shotId)?.querySelector(".sc-cover video");
    return video ? {kind:"video",video,url:video.getAttribute("src"),home:view.shotId,box:position(view.shotId),name:view.shotId} : null;
  }
  function overlaps(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }
  function activeEditorRect() {
    const vpRect = viewport.getBoundingClientRect ? viewport.getBoundingClientRect() : { left: 0, top: 0 };
    const panels = [root.querySelector(".sc-material-editor"), root.querySelector(".sc-inspector")];
    for (const panel of panels) {
      if (!panel || panel.hidden) continue;
      let left = parseFloat(panel.style.left);
      let top = parseFloat(panel.style.top);
      let width = panel.offsetWidth;
      let height = panel.offsetHeight;
      if ((!Number.isFinite(left) || !Number.isFinite(top)) && panel.getBoundingClientRect) {
        const r = panel.getBoundingClientRect();
        left = r.left - vpRect.left;
        top = r.top - vpRect.top;
        width = width || r.width;
        height = height || r.height;
      }
      if (!Number.isFinite(left) || !Number.isFinite(top) || !width || !height) continue;
      return { left, top, right: left + width, bottom: top + height, width, height };
    }
    return null;
  }
  function dock() {
    const item=current();
    const isUpscaling = item?.kind === "video" && upscaleJobs.get(item.home)?.status === "running";
    if (!item || isUpscaling) {
      bar.hidden = true;
      closeUpscalePopover();
      return;
    }
    const b=item.box, x=view.x+b.x*view.scale, y=view.y+b.y*view.scale;
    const nodeBottom = y + b.height * view.scale;
    bar.hidden = x+b.width*view.scale < 0 || x > viewport.clientWidth || nodeBottom < 0 || y > viewport.clientHeight;
    if (bar.hidden) {
      closeUpscalePopover();
      return;
    }
    if (popover && !popover.hidden && popoverShotId !== item.home) closeUpscalePopover();
    bar.dataset.kind=item.kind;
    if (item.kind === "video") syncToolbarUpscaleLabel(item);
    const isPanorama = item.node?.asset?.projection === "equirectangular";
    bar.querySelector("[data-media-tool=panorama]").hidden = isPanorama;
    const pick = bar.querySelector("[data-media-tool=view]");
    const label = isPanorama ? "选取视角" : "按全景图取景";
    pick.title = label; pick.setAttribute("aria-label",label); pick.querySelector("span").textContent=label;
    const barW = bar.offsetWidth, barH = bar.offsetHeight;
    const maxRight = Math.max(barW + 12, viewport.clientWidth - 12);
    const left = Math.max(66, Math.min(maxRight - barW, x + (b.width * view.scale - barW) / 2));
    const headEl = item.kind === "video" ? columns.get(item.home)?.querySelector(".sc-video-head") : null;
    const headClear = headEl ? Math.max(34, (headEl.offsetHeight || 24) + Math.round(8 * view.scale) + 12) : 34;
    let top = Math.max(62, y - headClear - barH);
    const ed = activeEditorRect();
    if (ed && overlaps({ left, top, right: left + barW, bottom: top + barH }, ed)) {
      const belowNode = nodeBottom + 10;
      const aboveEditor = ed.top - barH - 8;
      const belowEditor = ed.bottom + 8;
      const fitsBelowNode = belowNode + barH <= viewport.clientHeight - 62
        && !overlaps({ left, top: belowNode, right: left + barW, bottom: belowNode + barH }, ed);
      if (fitsBelowNode) top = belowNode;
      else if (aboveEditor >= 62) top = aboveEditor;
      else if (belowEditor + barH <= viewport.clientHeight - 62) top = belowEditor;
      else top = Math.max(62, Math.min(viewport.clientHeight - barH - 62, belowNode));
    }
    bar.style.left = left + "px";
    bar.style.top = top + "px";
  }
  function add(item,assets,cols,{focusNode = false, select = false} = {}) {
    const node=material.addImages(item.home,assets,item.box,cols,{select});
    if (node && focusNode) focus(node);
    return node;
  }
  function subtitleDialog(item) {
    const frame=currentFrame(item.video);
    popup("去字幕",`<label class="sc-media-mode">处理方式 <select data-subtitle-mode><option value="region">擦除画面字幕</option><option value="track">移除独立字幕轨</option></select></label>
      <div data-subtitle-region><p>拖动框选字幕。整段视频会用选区上下的背景填补这个位置。</p><div class="sc-caption-frame"><i></i></div></div>
      <footer><span role="status"></span><button type="button" data-subtitle-run>生成无字幕副本</button></footer>`,"subtitle");
    const surface=body.querySelector(".sc-caption-frame"),marker=surface.querySelector("i");
    surface.prepend(frame);
    const region=selectRegion(surface,marker), mode=body.querySelector("select"), go=body.querySelector("[data-subtitle-run]");
    mode.onchange=()=>{body.querySelector("[data-subtitle-region]").hidden=mode.value!=="region";};
    go.onclick=async ()=>{
      const status=body.querySelector("[role=status]");
      try {
        go.disabled=true;mode.disabled=true;status.textContent="正在处理视频…";
        const result=await removeSubtitles({url:String(item.url || "").split("#")[0],mode:mode.value,region:region()});
        if (!go.isConnected || !dialog.open) return;
        body.innerHTML=`<video controls playsinline src="${e(result.url)}"></video><footer><span>无字幕副本已生成</span><button type="button">下载视频</button></footer>`;
        body.querySelector("button").onclick=()=>download(result.url,item.home+"-无字幕.mp4");
      } catch(error) {
        status.textContent=error.message;go.disabled=false;mode.disabled=false;
      }
    };
  }
  async function runInPlaceUpscale(item, overrides = {}) {
    if (!item?.home || !item.url) return;
    const shotId = item.home;
    if (upscaleJobs.get(shotId)?.status === "running") return;
    const resolution = overrides.resolution || resolveUpscaleResolution(item.video?.videoWidth, item.video?.videoHeight, upscalePrefs.resolution);
    const preset = overrides.preset || upscalePrefs.preset || "anime";
    const cleanUrl = String(item.url || "").split("#")[0];
    closeUpscalePopover();

    // Sample video frame colors immediately while the frame is live on screen
    if (item.video) {
      const sampled = sampleVideoFramePalette(item.video);
      if (sampled.sampled) paletteCache.set(shotId, sampled);
    }

    // Show immediate optimistic Apple Music fluid overlay right on the video card
    upscaleJobs.set(shotId, {
      shotId,
      status: "running",
      engine: UPSCALE_ENGINE,
      resolution,
      preset,
      progressPercent: 1,
      stage: "extracting",
      stageLabel: "正在启动本机 AI 超清…",
      completedFrames: 0,
      totalFrames: 0,
      startedAt: new Date().toISOString()
    });
    renderUpscaleBadges();
    dock();

    try {
      if (startUpscaleVideo) {
        const res = await startUpscaleVideo({ shotId, url: cleanUrl, engine: UPSCALE_ENGINE, resolution, preset });
        if (disposed) return;
        if (res?.job) upscaleJobs.set(shotId, res.job);
        renderUpscaleBadges();
        ensureUpscalePolling();
        dock();
        return;
      }
      const result = await upscaleVideo({ shotId, url: cleanUrl, engine: UPSCALE_ENGINE, resolution, preset });
      if (disposed) return;
      upscaleJobs.set(shotId, {
        shotId,
        status: "completed",
        engine: UPSCALE_ENGINE,
        resolution,
        preset,
        result
      });
      renderUpscaleBadges();
      dock();
    } catch (error) {
      if (disposed) return;
      upscaleJobs.delete(shotId);
      renderUpscaleBadges();
      dock();
      onUpscaleNotice?.({ shotId, tone: "error", message: `${shotId} 超清启动失败 · ${error?.message || "请重试"}` });
    }
  }

  async function cancelInPlaceUpscale(shotId, buttonEl) {
    if (!shotId || !cancelUpscaleVideo) return;
    try {
      if (buttonEl) {
        buttonEl.disabled = true;
        buttonEl.textContent = "取消中…";
      }
      const res = await cancelUpscaleVideo({ shotId });
      if (res?.job && res.job.status === "running") upscaleJobs.set(shotId, res.job);
      else upscaleJobs.delete(shotId);
      renderUpscaleBadges();
      ensureUpscalePolling();
      dock();
      onUpscaleNotice?.({ shotId, tone: "ready", message: `${shotId} 已取消超清` });
    } catch (error) {
      if (buttonEl?.isConnected) {
        buttonEl.disabled = false;
        buttonEl.textContent = "取消超清";
      }
      onUpscaleNotice?.({ shotId, tone: "error", message: `${shotId} 取消超清失败 · ${error?.message || "请重试"}` });
    }
  }
  async function panoramaViewer(item) {
    popup("全景取景",`<label class="sc-media-mode">取景方式 <select data-camera-mode disabled>${cameraModeOptions}</select></label><canvas class="sc-pano-view" tabindex="0" width="960" height="540" aria-label="取景预览，可用方向键移动"></canvas>
      <p>拖动取景，滚轮缩放。用于本镜会同时连接全景图和取景画面。</p>
      <footer><span role="status"></span><button type="button" data-save-view disabled>仅保存视角</button><button type="button" data-use-view disabled>用于 ${e(item.home)}</button></footer>`,"panorama-view");
    const canvas=body.querySelector("canvas"), buttons=body.querySelectorAll("[data-save-view],[data-use-view]");
    const [w,h] = imageTools.viewAspectRatio().split(":").map(Number);
    canvas.width=Math.round(960*w/Math.max(w,h)); canvas.height=Math.round(960*h/Math.max(w,h));
    const mode=body.querySelector("[data-camera-mode]");
    let drawNow;
    try {
      const source=await imageTools.loadCameraSource(item.node,item.url);
      if (!canvas.isConnected || !dialog.open) return;
      drawNow=mountPanoramaViewer(canvas,source,mode);
      mode.disabled=false;
    } catch (error) {
      if (canvas.isConnected) body.querySelector("[role=status]").textContent=error.message;
      return;
    }
    for (const button of buttons) {
      button.disabled=false;
      button.onclick=()=>{
        try {
          if (current()?.node !== item.node || current()?.url !== item.url) throw Error("全景图已变化，请重新取景。");
          drawNow();
          const asset={...canvasImageAsset(canvas,item.home+"-全景视角.png"),projection:"perspective"};
          const use = button.hasAttribute("data-use-view");
          material.markPanorama(item.node);
          const node=material.addImages(item.home,[asset],item.box,1,{panoramaSource:use ? item.node : null,select:false});
          if (node) dialog.close();
        } catch(error) {body.querySelector("[role=status]").textContent=error.message;}
      };
    }
    canvas.focus({preventScroll:true});
  }
  async function panoramaDialog(item) {
    if (item.node.asset?.projection === "equirectangular") return panoramaViewer(item);
    const setting=imageTools.panoramaModel();
    popup("720° 全景图",`<img class="sc-pano-source" src="${e(item.url)}" alt="${e(item.name)}"><p>根据这张参考图补全四周、头顶和脚下的场景，生成一张可环视的全景图。</p>
      <footer><span role="status">${e(setting.model)} · 1 张</span><button type="button" data-pano-run>生成全景图</button></footer>`,"panorama-generate");
    const go=body.querySelector("[data-pano-run]"), status=body.querySelector("[role=status]");
    const quote=async ()=>{
      const price=await imageTools.panoramaQuote(setting);
      if (price!==null) status.textContent=`${setting.model} · 1 张 · ${price} 积分`;
    };
    go.disabled=true;
    try {await quote();go.disabled=false;} catch(error) {status.textContent=error.message;return;}
    go.onclick=async ()=>{
      go.disabled=true;
      try {
        await quote();
        if (!go.isConnected || !dialog.open || current()?.url!==item.url) return;
        dialog.close();
        const node=add(item,[null]);
        if (!node) return;
        await material.replaceImage(node,()=>imageTools.generatePanorama(item.url,node,setting),"正在生成 720° 全景图");
      } catch(error) {status.textContent=error.message;go.disabled=false;}
    };
  }
  function gridDialog(item) {
    popup("宫格切分",'<label class="sc-media-mode">宫格 <select><option value="2">2 × 2</option><option value="3">3 × 3</option></select></label><footer><span role="status">每格生成一个图片节点</span><button type="button">切分图片</button></footer>',"grid");
    const go=body.querySelector("button");
    go.onclick=async ()=>{
      try {
        go.disabled=true;
        const n=Number(body.querySelector("select").value), img=await loadCanvasImage(item.url);
        if (!go.isConnected || !dialog.open) return;
        if (Math.min(img.width,img.height)<n) throw Error("图片太小，无法按此宫格切分。");
        const assets=[];
        for(let i=0;i<n*n;i++) {
          const col=i%n,row=Math.floor(i/n),x=Math.floor(img.width*col/n),y=Math.floor(img.height*row/n);
          const cell=document.createElement("canvas");
          cell.width=Math.floor(img.width*(col+1)/n)-x; cell.height=Math.floor(img.height*(row+1)/n)-y;
          cell.getContext("2d").drawImage(img,x,y,cell.width,cell.height,0,0,cell.width,cell.height);
          assets.push(canvasImageAsset(cell,item.name.replace(/\.[^.]+$/,"")+"-"+(row+1)+"-"+(col+1)+".png"));
        }
        dialog.close();add(item,assets,n);
      } catch(error) {body.querySelector("[role=status]").textContent=error.message;go.disabled=false;}
    };
  }
  const onKeyDown = ev => {
    if (ev.key === "Escape" && popover && !popover.hidden) {
      ev.stopPropagation();
      closeUpscalePopover();
    }
  };
  root.addEventListener("keydown", onKeyDown);

  root.addEventListener("click",async ev=>{
    const cancelBtn = ev.target.closest("[data-upscale-cancel-shot]");
    if (cancelBtn) {
      ev.stopPropagation();
      await cancelInPlaceUpscale(cancelBtn.dataset.upscaleCancelShot, cancelBtn);
      return;
    }
    const retryBtn = ev.target.closest("[data-upscale-retry]");
    if (retryBtn) {
      ev.stopPropagation();
      const shotId = retryBtn.dataset.upscaleRetry;
      const prev = upscaleJobs.get(shotId);
      if (dismissUpscaleVideo) {
        try { await dismissUpscaleVideo({ shotId }); } catch { /* ignore */ }
      }
      upscaleJobs.delete(shotId);
      await runInPlaceUpscale(itemForShot(shotId), {
        resolution: prev?.resolution,
        preset: prev?.preset
      });
      return;
    }
    const dismissBtn = ev.target.closest("[data-upscale-dismiss]");
    if (dismissBtn) {
      ev.stopPropagation();
      const shotId = dismissBtn.dataset.upscaleDismiss;
      upscaleJobs.delete(shotId);
      if (dismissUpscaleVideo) {
        try { await dismissUpscaleVideo({ shotId }); } catch { /* ignore */ }
      }
      renderUpscaleBadges();
      return;
    }
    const caret = ev.target.closest("[data-upscale-menu-toggle]");
    if (caret) {
      ev.stopPropagation();
      const item = current();
      if (!item || item.kind !== "video") return;
      if (popover && !popover.hidden && popoverShotId === item.home) closeUpscalePopover();
      else openUpscalePopover(item);
      return;
    }
    const resBtn = ev.target.closest("[data-up-res]");
    if (resBtn) {
      ev.stopPropagation();
      if (resBtn.disabled) return;
      upscalePrefs = { ...upscalePrefs, resolution: resBtn.dataset.upRes };
      saveUpscalePrefs(upscalePrefs);
      const item = current();
      if (item?.kind === "video") {
        syncToolbarUpscaleLabel(item);
        renderUpscalePopover(item);
      }
      return;
    }
    const presetBtn = ev.target.closest("[data-up-preset]");
    if (presetBtn) {
      ev.stopPropagation();
      upscalePrefs = { ...upscalePrefs, preset: presetBtn.dataset.upPreset };
      saveUpscalePrefs(upscalePrefs);
      const item = current();
      if (item?.kind === "video") {
        syncToolbarUpscaleLabel(item);
        renderUpscalePopover(item);
      }
      return;
    }
    const startBtn = ev.target.closest("[data-up-start]");
    if (startBtn) {
      ev.stopPropagation();
      const shotId = startBtn.dataset.upStart;
      await runInPlaceUpscale(itemForShot(shotId));
      return;
    }
    if (popover && !popover.hidden && !ev.target.closest("[data-upscale-popover]")) {
      closeUpscalePopover();
    }
    const b=ev.target.closest("[data-media-tool],[data-player-frame],[data-pick-panorama]");
    if (!b) return;
    if (b.dataset.pickPanorama) material.selectNode(material.nodes.get(b.dataset.pickPanorama));
    const histNode = b.matches("[data-player-frame]") ? b.closest("[data-sc-history-node]") : null;
    const reference = b.matches("[data-player-frame]") && b.closest(".sc-material") ? material.selectedTarget() : null;
    const item = reference?.kind === "referenceVideo"
      ? {kind:"video", video:material.referencePlayer(), home:reference.node.home, box:material.box(reference.node)}
      : histNode
      ? (() => {
          const histVideo = histNode.querySelector("video");
          const shotId = histNode.dataset.scHistoryShot;
          return histVideo && shotId
            ? { kind: "video", video: histVideo, url: histVideo.getAttribute("src"), home: shotId, box: position(shotId), name: shotId }
            : null;
        })()
      : current();
    if (!item) return;
    const action=b.dataset.mediaTool || (b.dataset.pickPanorama ? "view" : "frame");
    try {
      if (action==="download") {
        if (item.kind==="video") download(item.url,item.name+"."+(item.url.match(/\.(mp4|mov|webm)(?:$|[?#])/i)?.[1] || "mp4"));
        else {
          const response=await fetch(item.url);
          if (!response.ok) throw Error("图片下载失败。");
          const blob=await response.blob(), url=URL.createObjectURL(blob);
          const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[blob.type] || "png";
          download(url,item.name.replace(/\.(?:png|jpe?g|webp)$/i,"")+"."+ext);
          setTimeout(()=>URL.revokeObjectURL(url),1000);
        }
      }
      if (action==="original") popup(item.name,`<img class="sc-original-image" alt="${e(item.name)}" src="${e(item.url)}">`,"original");
      if (action==="grid") gridDialog(item);
      if (action==="frame") add(item,[canvasImageAsset(currentFrame(item.video),item.home+"-"+item.video.currentTime.toFixed(2)+"s.png")]);
      if (action==="upscale") await runInPlaceUpscale(item);
      if (action==="subtitles") subtitleDialog(item);
      if (action==="view") await panoramaViewer(item);
      if (action==="panorama") await panoramaDialog(item);
    } catch(error) {if (root.isConnected) popup("媒体工具",`<p role="alert">${e(error.message)}</p>`,"media-error");}
  });
  function dispose() {
    disposed = true;
    root.removeEventListener("keydown", onKeyDown);
    if (upscalePollTimer) { clearInterval(upscalePollTimer); upscalePollTimer = null; }
  }
  return {dock, dispose, refreshUpscaleJobs, renderUpscaleBadges};
}
