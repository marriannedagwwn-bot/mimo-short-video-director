import {
  TIMELINE_AI_ACTIONS,
  TIMELINE_MIN_CLIP_DURATION,
  TIMELINE_PLATFORMS,
  addBgmDuckRange,
  appendShotClip,
  applyAiIssueToTimeline,
  applyAllSafeAiIssues,
  applyCanvasShotSync,
  bgmGainAtTime,
  buildInitialTimeline,
  clamp,
  cloneTimeline,
  computeBgmPlaybackTime,
  computeTimelineLayout,
  deleteClip,
  detectCanvasShotUpdates,
  duplicateSegmentToFront,
  findClipAtTimelineTime,
  formatShortSec,
  formatTimecode,
  invalidateStaleLastExport,
  isLastExportFresh,
  moveClip,
  projectIssuesOntoClips,
  removeBgmDuckRange,
  resolveIssueLiveRange,
  roundSec,
  setAiIssueStatus,
  setClipSpeed,
  setClipVolume,
  splitClipAtTimelineTime,
  timelineSignature,
  trimClip
} from "./timeline-editor-model.js";

const COLOR_CLASS = {
  red: "te-color-red",
  yellow: "te-color-yellow",
  purple: "te-color-purple",
  blue: "te-color-blue",
  green: "te-color-green"
};

const SEVERITY_LABELS = { high: "高优先", medium: "中优先", low: "微调" };
const SPEED_PRESETS = [0.75, 1.0, 1.06, 1.08, 1.15, 1.25, 1.5];
const MAX_HISTORY = 30;

// Browser-side filmstrip thumbnail cache (url -> array of dataUrl frames)
const filmstripCache = new Map();
const filmstripPending = new Map();
const filmstripQueue = [];
const MAX_FILMSTRIP_CONCURRENCY = 2;
let filmstripActiveCount = 0;

function runFilmstripExtraction(url, count) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    if (/^https?:\/\//i.test(url) && typeof location !== "undefined" && !url.startsWith(location.origin)) {
      video.crossOrigin = "anonymous";
    }
    const frames = [];
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.onerror = null;
      video.onloadedmetadata = null;
      video.removeAttribute("src");
      video.load();
      if (frames.length) filmstripCache.set(url, frames);
      filmstripPending.delete(url);
      resolve(frames);
    };
    const timer = setTimeout(finish, 15000);
    video.onerror = () => { clearTimeout(timer); finish(); };
    video.onloadedmetadata = async () => {
      const dur = Number(video.duration);
      if (!Number.isFinite(dur) || dur <= 0) { clearTimeout(timer); return finish(); }
      const canvas = document.createElement("canvas");
      const h = 72;
      const w = Math.max(48, Math.round(h * ((video.videoWidth || 16) / (video.videoHeight || 9))));
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) { clearTimeout(timer); return finish(); }
      for (let i = 0; i < count; i += 1) {
        const target = Math.min(Math.max(0.05, (dur * (i + 0.5)) / count), Math.max(0.05, dur - 0.08));
        await new Promise((r) => {
          const onSeek = () => { video.removeEventListener("seeked", onSeek); r(); };
          video.addEventListener("seeked", onSeek, { once: true });
          try { video.currentTime = target; } catch { r(); }
          setTimeout(r, 1800);
        });
        try {
          ctx.drawImage(video, 0, 0, w, h);
          frames.push(canvas.toDataURL("image/jpeg", 0.55));
        } catch {
          // ignore tainted frame errors
        }
      }
      clearTimeout(timer);
      finish();
    };
    video.src = url;
  });
}

function drainFilmstripQueue() {
  while (filmstripActiveCount < MAX_FILMSTRIP_CONCURRENCY && filmstripQueue.length) {
    const job = filmstripQueue.shift();
    filmstripActiveCount += 1;
    runFilmstripExtraction(job.url, job.count)
      .then(job.resolve)
      .finally(() => {
        filmstripActiveCount -= 1;
        drainFilmstripQueue();
      });
  }
}

function extractFilmstripFrames(url, count = 5) {
  if (!url || typeof document === "undefined") return Promise.resolve([]);
  if (filmstripCache.has(url)) return Promise.resolve(filmstripCache.get(url));
  if (filmstripPending.has(url)) return filmstripPending.get(url);

  const promise = new Promise((resolve) => {
    filmstripQueue.push({ url, count, resolve });
    drainFilmstripQueue();
  });

  filmstripPending.set(url, promise);
  return promise;
}

const waveformCache = new Map();
async function decodeAudioPeaks(url, buckets = 140) {
  if (!url || typeof AudioContext === "undefined") return [];
  if (waveformCache.has(url)) return waveformCache.get(url);
  try {
    const resp = await fetch(url);
    const buf = await resp.arrayBuffer();
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ac = new Ctx();
    const audioBuf = await ac.decodeAudioData(buf);
    await ac.close().catch(() => {});
    const data = audioBuf.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / buckets));
    const peaks = [];
    for (let i = 0; i < buckets; i += 1) {
      let max = 0;
      const start = i * step;
      const end = Math.min(data.length, start + step);
      for (let j = start; j < end; j += 1) {
        const v = Math.abs(data[j]);
        if (v > max) max = v;
      }
      peaks.push(max);
    }
    waveformCache.set(url, peaks);
    return peaks;
  } catch {
    return [];
  }
}

async function timelineApi(action, payload) {
  const response = await fetch(`/api/production/canvas/timeline/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || data.message || `请求失败（${response.status}）`);
  }
  return data.result ?? data;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取本地音频文件失败。"));
    reader.readAsDataURL(file);
  });
}

export function mountTimelineEditor(container, {
  plan,
  context,
  getAdoptedShots,
  getReviewModelInfo,
  openModelSettings,
  jumpToCanvasShot,
  onClose,
  escape: e
}) {
  let timeline = buildInitialTimeline(getAdoptedShots());
  let undoStack = [];
  let redoStack = [];
  let leftTab = "media"; // "media" | "ai"
  let issueFilter = "all";
  let selectedPlatforms = ["douyin", "bilibili", "xiaohongshu"];
  let selectedClipId = timeline.clips[0]?.id || "";
  let selectedIssueId = "";
  let selectedTrack = "video"; // "video" | "bgm" | "issue"
  let playhead = 0;
  let playing = false;
  let muted = false;
  let pxPerSec = 26;
  let reviewBusy = false;
  let reviewElapsed = 0;
  let reviewTimer = 0;
  let exportBusy = false;
  let saveState = "已就绪";
  let saveTimer = 0;
  let dirtyForSave = false;
  let hasLocalMutation = false;
  let hasLoadedSavedTimeline = false;
  let toast = null; // { tone: "info"|"ok"|"error", text }
  let pendingSyncUpdates = [];
  let syncDismissedKey = "";
  let rafId = 0;
  let lastTickMs = 0;
  let activeClipUrl = "";
  let activeClipId = "";
  let pendingVideoSeek = null;
  let pendingBgmSeek = null;
  let draggingClipIdx = -1;
  let isTrimDragging = false;
  let suppressNextClipClick = false;
  let pendingInspectorUndo = null;
  let activeDragCleanup = null;
  let lastMediaRenderKey = "";
  const probedDurationCache = new Map();
  let disposed = false;

  // Build static outer shell once so video/audio elements persist smoothly across re-renders
  container.innerHTML = `
    <header class="te-topbar">
      <div class="te-topbar-left">
        <span class="te-title-pill">✂ 剪辑 <small data-te-meta></small></span>
        <span class="te-save-badge" data-te-save>已就绪</span>
      </div>
      <div class="te-topbar-mid">
        <button type="button" class="te-btn te-btn-ghost" data-te-undo title="撤销 (⌘Z)">↶ 撤销</button>
        <button type="button" class="te-btn te-btn-ghost" data-te-redo title="重做 (⇧⌘Z)">↷ 重做</button>
        <button type="button" class="te-btn" data-te-split title="在当前播放头分割 (B)">✂ 分割</button>
        <button type="button" class="te-btn te-btn-ghost" data-te-reset-clips title="还原为未裁剪的画布原顺序（可撤销）">↺ 恢复原片</button>
      </div>
      <div class="te-topbar-right">
        <button type="button" class="te-model-chip" data-te-model title="切换 AI 审片模型"><span class="te-model-dot"></span><span data-te-model-label></span></button>
        <button type="button" class="te-btn te-btn-ai" data-te-run-review>✦ AI 全片审片</button>
        <a class="te-export-link" data-te-download hidden download>↓ 下载成片</a>
        <button type="button" class="te-btn te-btn-primary" data-te-export>导出 1080p MP4</button>
        <button type="button" class="te-btn" data-te-close>← 返回画布</button>
      </div>
    </header>
    <div class="te-banner-slot" data-te-banners></div>
    <div class="te-upper">
      <section class="te-pane te-left" aria-label="素材与 AI 审片">
        <div class="te-pane-tabs" role="tablist">
          <button type="button" role="tab" data-te-left-tab="media" aria-selected="true">素材</button>
          <button type="button" role="tab" data-te-left-tab="ai" aria-selected="false">AI 审片 <span class="te-badge-count" data-te-issue-count hidden>0</span></button>
        </div>
        <div class="te-pane-body" data-te-left-body></div>
      </section>
      <section class="te-pane te-player-pane" aria-label="播放器">
        <div class="te-player-head">
          <span data-te-player-clip>未选择片段</span>
          <span data-te-player-dims></span>
        </div>
        <div class="te-stage">
          <video class="te-video" playsinline preload="auto"></video>
          <audio class="te-bgm-audio" preload="auto"></audio>
          <div class="te-stage-empty" data-te-empty hidden>画布里还没有已采用的镜头视频。<br>请先在分镜画布生成并采用至少 1 条镜头视频。</div>
          <button type="button" class="te-stage-callout" data-te-callout hidden></button>
        </div>
        <div class="te-transport">
          <div class="te-transport-controls">
            <button type="button" class="te-btn te-btn-ghost" data-te-jump-start title="回到片头">⏮</button>
            <button type="button" class="te-btn te-btn-ghost" data-te-step="-0.5" title="后退 0.5 秒">-0.5s</button>
            <button type="button" class="te-play-btn" data-te-play title="播放 / 暂停 (Space)">▶</button>
            <button type="button" class="te-btn te-btn-ghost" data-te-step="0.5" title="前进 0.5 秒">+0.5s</button>
          </div>
          <div class="te-timecode" data-te-timecode>00:00.00 <span>/ 00:00.00</span></div>
          <div class="te-transport-controls">
            <button type="button" class="te-btn te-btn-ghost" data-te-mute title="静音 / 取消静音">🔊</button>
          </div>
        </div>
      </section>
      <section class="te-pane te-right" aria-label="属性与建议详情">
        <div class="te-inspector-head" data-te-inspector-head>属性检查器</div>
        <div class="te-pane-body" data-te-inspector-body></div>
      </section>
    </div>
    <section class="te-timeline" aria-label="多轨时间轴">
      <div class="te-track-bar">
        <div class="te-topbar-left">
          <button type="button" class="te-btn" data-te-split>✂ 分割</button>
          <button type="button" class="te-btn te-btn-danger" data-te-delete-clip>删除片段</button>
        </div>
        <div class="te-legend" aria-label="AI 标注颜色图例">
          <span class="te-legend-item"><i class="te-legend-dot" style="background:#ff5d67"></i>删减</span>
          <span class="te-legend-item"><i class="te-legend-dot" style="background:#f6c445"></i>替换/重抽</span>
          <span class="te-legend-item"><i class="te-legend-dot" style="background:#b37cff"></i>高光前置</span>
          <span class="te-legend-item"><i class="te-legend-dot" style="background:#5aa9ff"></i>变速提速</span>
          <span class="te-legend-item"><i class="te-legend-dot" style="background:#45d48a"></i>音效留白</span>
        </div>
        <div class="te-zoom-group">
          <span>缩放</span>
          <input type="range" class="te-range" data-te-zoom min="10" max="80" step="2" value="26" style="width:96px">
          <button type="button" class="te-btn te-btn-ghost" data-te-fit-zoom>适应</button>
        </div>
      </div>
      <div class="te-tracks-wrap">
        <div class="te-track-headers">
          <div class="te-th-ruler">时间轴</div>
          <div class="te-th-row te-th-video">V1 视频<small data-te-vcount>0 段</small></div>
          <div class="te-th-row te-th-audio">A1 音乐<small data-te-acount>未添加</small></div>
        </div>
        <div class="te-tracks-scroll" data-te-scroll>
          <div class="te-tracks-canvas" data-te-canvas></div>
        </div>
      </div>
    </section>
    <input type="file" accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/ogg,audio/webm,.mp3,.wav,.m4a,.ogg" data-te-bgm-input hidden>
    <input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" data-te-video-input hidden>
  `;

  const $ = (sel) => container.querySelector(sel);
  const videoEl = $(".te-video");
  const bgmEl = $(".te-bgm-audio");
  const bgmInput = $("[data-te-bgm-input]");
  const videoInput = $("[data-te-video-input]");
  const tracksScroll = $("[data-te-scroll]");
  const tracksCanvas = $("[data-te-canvas]");

  function basePayload() {
    const ctx = context();
    return {
      projectId: ctx.projectId,
      runId: ctx.runId,
      variantId: ctx.variantId,
      revision: ctx.revision
    };
  }

  function showToast(text, tone = "info") {
    toast = text ? { text, tone } : null;
    renderBanners();
  }

  function pushMutation(nextTimeline, { save = true } = {}) {
    hasLocalMutation = true;
    pendingInspectorUndo = null;
    undoStack.push(cloneTimeline(timeline));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
    timeline = invalidateStaleLastExport(timeline, nextTimeline);
    const layout = computeTimelineLayout(timeline.clips);
    playhead = clamp(playhead, 0, layout.totalDuration);
    if (selectedClipId && !timeline.clips.some((c) => c.id === selectedClipId)) {
      selectedClipId = timeline.clips[0]?.id || "";
    }
    renderAll();
    syncMediaToPlayhead(true);
    if (save) scheduleSave();
  }

  function applyLiveInspectorMutation(nextTimeline, { previewTime = null } = {}) {
    if (!pendingInspectorUndo) {
      pendingInspectorUndo = cloneTimeline(timeline);
    }
    hasLocalMutation = true;
    timeline = invalidateStaleLastExport(timeline, nextTimeline);
    const layout = computeTimelineLayout(timeline.clips);
    if (previewTime !== null && Number.isFinite(previewTime)) {
      playhead = clamp(previewTime, 0, layout.totalDuration);
    } else {
      playhead = clamp(playhead, 0, layout.totalDuration);
    }
    updateTopbar();
    renderTimelineTracks();
    updatePlayheadUi();
    syncMediaToPlayhead(true);
  }

  function commitLiveInspectorMutation() {
    if (!pendingInspectorUndo) return;
    const prevSig = JSON.stringify(pendingInspectorUndo);
    const curSig = JSON.stringify(timeline);
    const snapshot = pendingInspectorUndo;
    pendingInspectorUndo = null;
    if (prevSig !== curSig) {
      undoStack.push(snapshot);
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack = [];
      scheduleSave();
    }
    renderAll();
  }

  function undo() {
    if (!undoStack.length) return;
    hasLocalMutation = true;
    pendingInspectorUndo = null;
    redoStack.push(cloneTimeline(timeline));
    timeline = undoStack.pop();
    const layout = computeTimelineLayout(timeline.clips);
    playhead = clamp(playhead, 0, layout.totalDuration);
    if (selectedClipId && !timeline.clips.some((c) => c.id === selectedClipId)) {
      selectedClipId = timeline.clips[0]?.id || "";
    }
    renderAll();
    syncMediaToPlayhead(true);
    scheduleSave();
  }

  function redo() {
    if (!redoStack.length) return;
    hasLocalMutation = true;
    pendingInspectorUndo = null;
    undoStack.push(cloneTimeline(timeline));
    timeline = redoStack.pop();
    const layout = computeTimelineLayout(timeline.clips);
    playhead = clamp(playhead, 0, layout.totalDuration);
    if (selectedClipId && !timeline.clips.some((c) => c.id === selectedClipId)) {
      selectedClipId = timeline.clips[0]?.id || "";
    }
    renderAll();
    syncMediaToPlayhead(true);
    scheduleSave();
  }

  async function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!dirtyForSave || disposed) return;
    dirtyForSave = false;
    const snapshot = cloneTimeline(timeline);
    try {
      await timelineApi("save", { ...basePayload(), timeline: snapshot });
      if (disposed) return;
      if (!dirtyForSave) {
        saveState = "已保存";
        updateTopbar();
      }
    } catch (err) {
      if (disposed) return;
      dirtyForSave = true;
      saveState = "保存失败";
      updateTopbar();
      showToast(`保存时间轴失败：${err.message}`, "error");
    }
  }

  function scheduleSave() {
    dirtyForSave = true;
    saveState = "保存中…";
    updateTopbar();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { void saveNow(); }, 550);
  }

  function applyProbedDurations(probedClips = [], { saveIfChanged = true } = {}) {
    if (!Array.isArray(probedClips) || !probedClips.length) return false;
    const byId = new Map();
    const byUrl = new Map();
    for (const item of probedClips) {
      if (!item) continue;
      if (item.url && Number.isFinite(Number(item.sourceDuration)) && Number(item.sourceDuration) > 0) {
        probedDurationCache.set(item.url, Number(item.sourceDuration));
        byUrl.set(item.url, item);
      }
      if (item.id) byId.set(item.id, item);
    }
    const prevTimeline = timeline;
    let changed = false;
    const updatedClips = timeline.clips.map((c) => {
      const match = byId.get(c.id) || byUrl.get(c.url);
      const realDur = Number(match?.sourceDuration);
      if (!Number.isFinite(realDur) || realDur <= 0) return c;
      const nextTrimStart = match?.trimStart !== undefined
        ? clamp(roundSec(match.trimStart), 0, Math.max(0, roundSec(realDur - TIMELINE_MIN_CLIP_DURATION)))
        : clamp(c.trimStart, 0, Math.max(0, roundSec(realDur - TIMELINE_MIN_CLIP_DURATION)));
      const wasFull = Math.abs(c.trimEnd - c.sourceDuration) < 0.15;
      const nextTrimEnd = match?.trimEnd !== undefined
        ? clamp(roundSec(match.trimEnd), Math.min(realDur, roundSec(nextTrimStart + TIMELINE_MIN_CLIP_DURATION)), realDur)
        : (wasFull ? realDur : clamp(c.trimEnd, Math.min(realDur, roundSec(nextTrimStart + TIMELINE_MIN_CLIP_DURATION)), realDur));
      if (
        Math.abs(realDur - c.sourceDuration) < 0.05
        && Math.abs(nextTrimStart - c.trimStart) < 0.02
        && Math.abs(nextTrimEnd - c.trimEnd) < 0.02
      ) {
        return c;
      }
      changed = true;
      return {
        ...c,
        sourceDuration: realDur,
        trimStart: nextTrimStart,
        trimEnd: nextTrimEnd
      };
    });
    if (changed) {
      timeline = invalidateStaleLastExport(prevTimeline, { ...timeline, clips: updatedClips });
      const layout = computeTimelineLayout(timeline.clips);
      playhead = clamp(playhead, 0, layout.totalDuration);
      if (saveIfChanged) scheduleSave();
    }
    return changed;
  }

  async function probeAndRefreshDurations({ force = false } = {}) {
    if (disposed || !timeline.clips.length) return;
    const needProbe = force
      ? timeline.clips
      : timeline.clips.filter((c) => c.url && !probedDurationCache.has(c.url));
    if (!needProbe.length) {
      const cachedList = timeline.clips
        .filter((c) => probedDurationCache.has(c.url))
        .map((c) => ({ id: c.id, url: c.url, sourceDuration: probedDurationCache.get(c.url) }));
      if (applyProbedDurations(cachedList)) {
        renderAll();
        syncMediaToPlayhead(true);
      }
      return;
    }
    try {
      const probed = await timelineApi("probe", { ...basePayload(), clips: needProbe });
      if (disposed) return;
      if (probed?.clips?.length && applyProbedDurations(probed.clips)) {
        renderAll();
        syncMediaToPlayhead(true);
      }
    } catch (err) {
      if (disposed) return;
      showToast(`读取部分片段真实时长失败：${err.message}`, "error");
    }
  }

  function checkCanvasSync() {
    if (!timeline.clips.length) {
      pendingSyncUpdates = [];
      renderBanners();
      return;
    }
    const latest = getAdoptedShots();
    const updates = detectCanvasShotUpdates(timeline.clips, latest);
    const key = updates.map((u) => `${u.shotId}:${u.newUrl}`).join("|");
    pendingSyncUpdates = key && key === syncDismissedKey ? [] : updates;
    renderBanners();
  }

  function renderBanners() {
    const slot = $("[data-te-banners]");
    if (!slot) return;
    const parts = [];
    if (pendingSyncUpdates.length) {
      const names = pendingSyncUpdates.map((u) => `${u.shotId}${u.isNewShot ? "（新增）" : ""}`).join("、");
      parts.push(`<div class="te-sync-banner" role="status">
        <span>画布中有更新的采用样片：<strong>${e(names)}</strong>。为保护你的手工裁剪，默认未自动覆盖。</span>
        <span class="te-sync-banner-actions">
          <button type="button" class="te-btn te-btn-accent" data-te-sync-apply>同步替换</button>
          <button type="button" class="te-btn te-btn-ghost" data-te-sync-dismiss>暂不替换</button>
        </span>
      </div>`);
    }
    if (toast) {
      const cls = toast.tone === "error" ? "is-error" : toast.tone === "ok" ? "is-ok" : "";
      parts.push(`<div class="te-toast-bar ${cls}" role="status">
        <span>${e(toast.text)}</span>
        <button type="button" class="te-btn te-btn-ghost" data-te-dismiss-toast style="height:22px;padding:0 6px;">×</button>
      </div>`);
    }
    slot.innerHTML = parts.join("");
  }

  function updateTopbar() {
    const layout = computeTimelineLayout(timeline.clips);
    $("[data-te-meta]").textContent = `${plan.title || ""} · ${layout.clips.length} 段 · ${formatTimecode(layout.totalDuration)}`;
    $("[data-te-save]").textContent = saveState;
    $("[data-te-undo]").disabled = !undoStack.length;
    $("[data-te-redo]").disabled = !redoStack.length;
    container.querySelectorAll("[data-te-split]").forEach((btn) => { btn.disabled = !layout.clips.length; });
    container.querySelectorAll("[data-te-delete-clip]").forEach((btn) => { btn.disabled = !layout.clips.length || !selectedClipId; });
    $("[data-te-export]").disabled = exportBusy || !layout.clips.length;
    $("[data-te-export]").textContent = exportBusy ? "正在导出 1080p…" : "导出 1080p MP4";
    container.querySelectorAll("[data-te-run-review]").forEach((reviewBtn) => {
      reviewBtn.disabled = reviewBusy || !layout.clips.length;
      if (reviewBtn.closest(".te-topbar")) {
        reviewBtn.textContent = reviewBusy ? `AI 审片中 (${reviewElapsed}s)…` : "✦ AI 全片审片";
      } else {
        reviewBtn.textContent = reviewBusy
          ? (timeline.review ? `分析中 (${reviewElapsed}s)…` : `正在观看全片分析 (${reviewElapsed}s)…`)
          : (timeline.review ? "↻ 重新审片" : "✦ 开始 AI 全片审片");
      }
    });

    const modelInfo = getReviewModelInfo();
    $("[data-te-model-label]").textContent = modelInfo.label || "Gemini 4 Hydrogen · High";

    const dl = $("[data-te-download]");
    if (isLastExportFresh(timeline)) {
      dl.hidden = false;
      dl.href = timeline.lastExport.url;
      dl.download = timeline.lastExport.filename || "timeline-export.mp4";
      dl.title = `上次导出：${timeline.lastExport.filename}（${formatShortSec(timeline.lastExport.durationSeconds)}）`;
    } else {
      dl.hidden = true;
      dl.removeAttribute("href");
    }

    const issueBadge = $("[data-te-issue-count]");
    const pendingCount = (timeline.review?.issues || []).filter((i) => i.status !== "ignored").length;
    issueBadge.hidden = !pendingCount;
    issueBadge.textContent = String(pendingCount);
  }

  function renderLeftPane() {
    container.querySelectorAll("[data-te-left-tab]").forEach((btn) => {
      btn.setAttribute("aria-selected", String(btn.dataset.teLeftTab === leftTab));
    });
    const body = $("[data-te-left-body]");
    if (leftTab === "media") {
      const adopted = getAdoptedShots();
      const onTimeline = new Set(timeline.clips.map((c) => c.shotId));
      const bgmSummary = timeline.bgm
        ? `${timeline.bgm.id}:${timeline.bgm.name}:${timeline.bgm.duration}:${timeline.bgm.volume}:${timeline.bgm.duckRanges.length}`
        : "none";
      const mediaKey = `${adopted.map((s) => `${s.shotId}:${s.url}:${probedDurationCache.get(s.url) || s.durationSeconds || ""}:${onTimeline.has(s.shotId)}:${filmstripCache.has(s.url) ? 1 : 0}`).join("|")}#${bgmSummary}`;
      if (mediaKey === lastMediaRenderKey && body.querySelector(".te-media-grid")) {
        return;
      }
      lastMediaRenderKey = mediaKey;

      const cardsHtml = plan.shotPlan.map((shot) => {
        const found = adopted.find((s) => s.shotId === shot.shotId);
        const dur = (found && probedDurationCache.get(found.url)) || found?.durationSeconds || shot.durationSeconds || 5;
        const cachedThumb = found ? (filmstripCache.get(found.url)?.[0] || "") : "";
        return `<div class="te-media-card ${found ? "" : "is-missing"}">
          <div class="te-media-thumb" ${found ? `data-te-jump-shot="${e(shot.shotId)}" data-te-media-thumb-url="${e(found.url)}"` : ""}>
            ${found
              ? (cachedThumb
                ? `<img src="${cachedThumb}" alt="${e(shot.shotId)}">`
                : `<video src="${e(found.url)}#t=0.1" muted playsinline preload="metadata"></video>`)
              : `<div style="display:grid;place-items:center;height:100%;font-size:11px;color:#7e878b;">未生成</div>`}
            <span class="te-media-dur">${formatShortSec(dur)}</span>
          </div>
          <div class="te-media-foot">
            <strong>${e(shot.shotId)}</strong>
            ${found
              ? `<button type="button" data-te-append-shot="${e(shot.shotId)}">${onTimeline.has(shot.shotId) ? "+ 再加段" : "+ 加入"}</button>`
              : `<button type="button" data-te-goto-canvas="${e(shot.shotId)}">去画布</button>`}
          </div>
        </div>`;
      }).join("");

      const bgmHtml = timeline.bgm
        ? `<div class="te-bgm-box">
            <div class="te-bgm-loaded">
              <div class="te-bgm-meta">
                <strong title="${e(timeline.bgm.name)}">🎵 ${e(timeline.bgm.name)}</strong>
                <small>${formatShortSec(timeline.bgm.duration)} · 音量 ${Math.round(timeline.bgm.volume * 100)}% · ${timeline.bgm.duckRanges.length} 处静音留白</small>
              </div>
              <button type="button" class="te-btn" data-te-select-bgm style="height:26px;padding:0 8px;">调音</button>
            </div>
            <div class="te-action-row">
              <button type="button" class="te-btn" data-te-upload-bgm>更换音乐</button>
              <button type="button" class="te-btn te-btn-danger" data-te-remove-bgm>移除 BGM</button>
            </div>
          </div>`
        : `<div class="te-bgm-box">
            <div style="font-size:12px;color:var(--te-muted);">支持上传本地 MP3 / WAV / M4A 作为全局 BGM，导出时自动混音并支持 AI 喜剧定格静音留白。</div>
            <button type="button" class="te-btn" data-te-upload-bgm>+ 上传本地 BGM</button>
          </div>`;

      body.innerHTML = `
        <div class="te-section-head"><span>画布已采用镜头 (${adopted.length}/${plan.shotPlan.length})</span><button type="button" class="te-btn" data-te-upload-video style="height:24px;padding:0 8px;font-size:11px;">+ 导入本地视频</button></div>
        <div class="te-media-grid">${cardsHtml}</div>
        <div class="te-section-head"><span>背景音乐 (BGM)</span></div>
        ${bgmHtml}
      `;
      return;
    }

    // AI Review tab
    lastMediaRenderKey = "";
    const rev = timeline.review;
    const currentSig = timelineSignature(timeline.clips, timeline.bgm);
    const isStale = rev && rev.timelineSignature && rev.timelineSignature !== currentSig;
    const platformHtml = TIMELINE_PLATFORMS.map((p) => {
      const on = selectedPlatforms.includes(p.id);
      return `<button type="button" class="te-chip-toggle" data-te-platform="${p.id}" aria-pressed="${on}">${e(p.label)}</button>`;
    }).join("");

    if (!rev) {
      body.innerHTML = `
        <div class="te-section-head"><span>目标发布平台</span></div>
        <div class="te-platform-row">${platformHtml}</div>
        <button type="button" class="te-btn te-btn-ai" data-te-run-review style="width:100%;height:34px;margin-bottom:10px;" ${reviewBusy ? "disabled" : ""}>
          ${reviewBusy ? `正在观看全片分析 (${reviewElapsed}s)…` : "✦ 开始 AI 全片审片"}
        </button>
        <div class="te-review-summary">
          AI 会按当前时间轴把成片拼成预览视频，完整观看音画并按 <strong>抖音 / B 站 / 小红书</strong> 留存标准在时间轴上用 5 种颜色标注可优化片段：
          <br>• <span style="color:#ff6670">红色</span> 删减拖尾 / 冷场
          <br>• <span style="color:#f7c948">黄色</span> 穿帮替换 / 回画布重抽
          <br>• <span style="color:#be8eff">紫色</span> 高光前置做 2 秒钩子
          <br>• <span style="color:#6ab3ff">蓝色</span> 轻度提速压缩节奏
          <br>• <span style="color:#52df96">绿色</span> BGM 静音留白 / 喜剧定格
        </div>
      `;
      return;
    }

    const filtered = (rev.issues || []).filter((item) => issueFilter === "all" || item.action === issueFilter);
    const filterButtons = [
      ["all", `全部 (${rev.issues.length})`],
      ...Object.values(TIMELINE_AI_ACTIONS).map((a) => [
        a.id,
        `${a.shortLabel} (${rev.issues.filter((i) => i.action === a.id).length})`
      ])
    ].map(([id, label]) => `<button type="button" class="te-filter-btn" data-te-filter="${id}" aria-pressed="${issueFilter === id}">${e(label)}</button>`).join("");

    const verdictLines = TIMELINE_PLATFORMS
      .filter((p) => rev.platformVerdict?.[p.id])
      .map((p) => `<div style="margin-top:4px;"><strong>${e(p.label)}：</strong>${e(rev.platformVerdict[p.id])}</div>`)
      .join("");

    const listHtml = filtered.length
      ? filtered.map((issue) => {
        const meta = TIMELINE_AI_ACTIONS[issue.action] || TIMELINE_AI_ACTIONS.trim;
        const colorCls = COLOR_CLASS[meta.colorName] || "te-color-red";
        const sel = selectedTrack === "issue" && selectedIssueId === issue.id;
        const statusCls = issue.status === "applied" ? "is-applied" : issue.status === "ignored" ? "is-ignored" : "";
        const live = resolveIssueLiveRange(timeline.clips, issue);
        const startDisp = live ? live.timelineStart : issue.timelineStart;
        const endDisp = live ? live.timelineEnd : issue.timelineEnd;
        const guardTag = issue.speechProtected
          ? `<span class="te-issue-status" style="color:#ffd98a">⚠ 含人声已防误切</span>`
          : issue.speechGuardNote
            ? `<span class="te-issue-status" style="color:#7de6b0">🛡 已自动避开人声</span>`
            : "";
        return `<button type="button" class="te-issue-card ${colorCls} ${sel ? "is-selected" : ""} ${statusCls}" data-te-select-issue="${e(issue.id)}">
          <div class="te-issue-top">
            <span class="te-action-pill">${e(meta.shortLabel)}</span>
            <span class="te-issue-time">${e(issue.shotId)} · ${formatShortSec(startDisp)}–${formatShortSec(endDisp)}</span>
          </div>
          <div class="te-issue-title">${e(issue.title)}</div>
          ${issue.status === "applied" ? `<span class="te-issue-status">✓ 已应用到时间轴</span>` : issue.status === "ignored" ? `<span class="te-issue-status" style="color:var(--te-muted)">已忽略</span>` : guardTag}
        </button>`;
      }).join("")
      : `<div class="te-review-summary">当前筛选条件下没有标注。</div>`;

    const safePendingCount = (rev.issues || []).filter(
      (i) => i.status === "pending" && i.action !== "replace" && !i.speechProtected && !(i.action === "audio" && !timeline.bgm)
    ).length;

    body.innerHTML = `
      <div class="te-section-head"><span>目标发布平台</span><small>${e(rev.model || "")}</small></div>
      <div class="te-platform-row">${platformHtml}</div>
      <div class="te-action-row" style="gap:6px;">
        <button type="button" class="te-btn te-btn-ai" data-te-run-review style="flex:1;height:32px;" ${reviewBusy ? "disabled" : ""}>
          ${reviewBusy ? `分析中 (${reviewElapsed}s)…` : "↻ 重新审片"}
        </button>
        <button type="button" class="te-btn te-btn-primary" data-te-apply-all-safe style="flex:1;height:32px;" ${safePendingCount ? "" : "disabled"} title="按不可变原片坐标批量采纳所有安全裁剪、人声温和提速与高光前置（跳过重抽与锁定人声项，支持 ⌘Z 撤销）">
          ✦ 一键采纳安全项 (${safePendingCount})
        </button>
      </div>
      <div class="te-score-grid">
        <div class="te-score-card"><small>综合</small><strong>${rev.overallScore}</strong></div>
        <div class="te-score-card"><small>2s 钩子</small><strong>${rev.hook2sScore}</strong></div>
        <div class="te-score-card"><small>5s 留存</small><strong>${rev.hook5sScore}</strong></div>
      </div>
      ${isStale ? `<div class="te-stale-note">时间轴已在审片后修改，部分标注位置可能偏移；完成后可重新审片复核。</div>` : ""}
      <div class="te-review-summary">${e(rev.summary)}${verdictLines}</div>
      <div class="te-filter-row">${filterButtons}</div>
      <div class="te-issue-list">${listHtml}</div>
    `;
  }

  function renderInspector() {
    const head = $("[data-te-inspector-head]");
    const body = $("[data-te-inspector-body]");
    const layout = computeTimelineLayout(timeline.clips);

    if (selectedTrack === "issue" && selectedIssueId && timeline.review?.issues) {
      const issue = timeline.review.issues.find((i) => i.id === selectedIssueId);
      if (issue) {
        const meta = TIMELINE_AI_ACTIONS[issue.action] || TIMELINE_AI_ACTIONS.trim;
        const colorCls = COLOR_CLASS[meta.colorName] || "te-color-red";
        const live = resolveIssueLiveRange(timeline.clips, issue);
        const startDisp = live ? live.timelineStart : issue.timelineStart;
        const endDisp = live ? live.timelineEnd : issue.timelineEnd;
        const ctaText = issue.speechProtected
          ? "⚠ 含人物人声 · 请试听后手动微调"
          : issue.action === "replace"
            ? `回画布重抽 ${issue.shotId}`
            : issue.action === "speed"
              ? `一键应用 ${issue.recommendedSpeed || 1.22}x 提速`
              : meta.ctaLabel;
        const speechBanner = issue.speechGuardNote
          ? `<div class="te-detail-box" style="border-color:${issue.speechProtected ? "rgba(246,196,69,0.55)" : "rgba(69,212,138,0.45)"};background:${issue.speechProtected ? "rgba(246,196,69,0.12)" : "rgba(69,212,138,0.1)"};">
              <h4 style="color:${issue.speechProtected ? "#ffd98a" : "#7de6b0"};">${issue.speechProtected ? "⚠ 人声保护已拦截自动裁剪" : "🛡 人声保护已自动微调区间"}</h4>
              <p>${e(issue.speechGuardNote)}</p>
            </div>`
          : "";
        head.innerHTML = `<span>AI 剪辑建议 · ${e(issue.id)}</span><button type="button" class="te-btn te-btn-ghost" data-te-back-clip style="height:24px;padding:0 6px;">片段属性</button>`;
        body.innerHTML = `
          <div class="${colorCls}">
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
              <span class="te-action-pill" style="font-size:11px;padding:2px 8px;">${e(meta.label)}</span>
              <span class="te-save-badge">${e(SEVERITY_LABELS[issue.severity] || issue.severity)}</span>
              <span class="te-issue-time" style="margin-left:auto;">${e(issue.shotId)} · ${formatShortSec(startDisp)}–${formatShortSec(endDisp)}</span>
            </div>
            <h3 style="margin:0 0 10px;font-size:14px;line-height:1.4;">${e(issue.title)}</h3>
            ${speechBanner}
            <div class="te-detail-box"><h4>画面 / 声音证据</h4><p>${e(issue.observation || "—")}</p></div>
            <div class="te-detail-box"><h4>为什么影响完播率</h4><p>${e(issue.reason || "—")}</p></div>
            <div class="te-detail-box"><h4>可执行建议</h4><p>${e(issue.suggestion || "—")}</p></div>
            <div class="te-action-stack">
              <button type="button" class="te-btn ${issue.action === "replace" ? "te-btn-accent" : "te-btn-primary"}" data-te-apply-issue="${e(issue.id)}" style="height:34px;" ${(issue.status === "applied" && issue.action !== "replace") || issue.speechProtected ? "disabled" : ""}>
                ${issue.status === "applied" && issue.action !== "replace" ? "✓ 已应用" : e(ctaText)}
              </button>
              <div class="te-action-row">
                <button type="button" class="te-btn" data-te-preview-issue="${e(issue.id)}" style="flex:1;">▶ 试看该段</button>
                <button type="button" class="te-btn te-btn-ghost" data-te-toggle-ignore="${e(issue.id)}" style="flex:1;">
                  ${issue.status === "ignored" ? "恢复标注" : "忽略此条"}
                </button>
              </div>
            </div>
          </div>
        `;
        return;
      }
    }

    if (selectedTrack === "bgm" && timeline.bgm) {
      const bgm = timeline.bgm;
      head.innerHTML = `<span>A1 背景音乐属性</span>`;
      const ducksHtml = bgm.duckRanges.length
        ? bgm.duckRanges.map((d) => `<div class="te-duck-item">
            <span>🔇 ${formatShortSec(d.start)}–${formatShortSec(d.end)} · ${e(d.label)}</span>
            <button type="button" class="te-btn te-btn-ghost" data-te-del-duck="${e(d.id)}" style="height:22px;padding:0 5px;">×</button>
          </div>`).join("")
        : `<div style="font-size:11px;color:var(--te-muted);margin-bottom:8px;">暂无静音留白点。可点击下方按钮或采纳 AI 绿色标注一键添加。</div>`;

      body.innerHTML = `
        <div class="te-detail-box"><h4>当前音乐</h4><p>🎵 ${e(bgm.name)}（${formatShortSec(bgm.duration)}）</p></div>
        <div class="te-field">
          <label><span>音量</span><strong data-te-bgm-vol-readout>${Math.round(bgm.volume * 100)}%</strong></label>
          <input type="range" class="te-range" data-te-bgm-vol min="0" max="1" step="0.02" value="${bgm.volume}">
        </div>
        <div class="te-field">
          <label><span>淡入 / 淡出（秒）</span></label>
          <div class="te-field-row">
            <input type="number" class="te-input-num" data-te-bgm-fadein min="0" max="5" step="0.1" value="${bgm.fadeIn}">
            <span style="color:var(--te-muted);">淡入</span>
            <input type="number" class="te-input-num" data-te-bgm-fadeout min="0" max="8" step="0.1" value="${bgm.fadeOut}">
            <span style="color:var(--te-muted);">淡出</span>
          </div>
        </div>
        <div class="te-field">
          <label style="justify-content:flex-start;gap:8px;cursor:pointer;">
            <input type="checkbox" data-te-bgm-loop ${bgm.loop ? "checked" : ""}>
            <span>音乐短于成片时自动循环</span>
          </label>
        </div>
        <div class="te-section-head"><span>静音留白点 (Ducking)</span></div>
        ${ducksHtml}
        <div class="te-action-stack">
          <button type="button" class="te-btn" data-te-add-duck-here>+ 在播放头 (${formatShortSec(playhead)}) 加 2s 静音留白</button>
          <button type="button" class="te-btn te-btn-danger" data-te-remove-bgm>移除 BGM</button>
        </div>
      `;
      return;
    }

    const clip = layout.clips.find((c) => c.id === selectedClipId) || layout.clips[0];
    if (!clip) {
      head.innerHTML = `<span>属性检查器</span>`;
      body.innerHTML = `<div class="te-review-summary">点击时间轴上的视频片段、BGM 音轨或 AI 彩色标注即可查看和调整属性。</div>`;
      return;
    }
    selectedClipId = clip.id;
    head.innerHTML = `<span>片段属性 · ${e(clip.label)}</span><small data-te-insp-dur style="color:var(--te-muted);">${formatShortSec(clip.effectiveDuration)}</small>`;
    const speedButtons = SPEED_PRESETS.map((sp) => (
      `<button type="button" data-te-speed="${sp}" aria-pressed="${Math.abs(clip.speed - sp) < 0.01}">${sp}x</button>`
    )).join("");

    body.innerHTML = `
      <div class="te-detail-box">
        <h4>时间轴位置</h4>
        <p data-te-insp-pos>${formatTimecode(clip.timelineStart)} → ${formatTimecode(clip.timelineEnd)}（原片总长 ${formatShortSec(clip.sourceDuration)}）</p>
      </div>
      <div class="te-field">
        <label><span>裁剪起点（秒）</span><button type="button" class="te-btn te-btn-ghost" data-te-trim-here="start" style="height:20px;padding:0 6px;font-size:10px;">设为播放头</button></label>
        <div class="te-field-row">
          <input type="range" class="te-range" data-te-trim-start min="0" max="${Math.max(0, roundSec(clip.trimEnd - TIMELINE_MIN_CLIP_DURATION))}" step="0.05" value="${clip.trimStart}">
          <input type="number" class="te-input-num" data-te-trim-start-num min="0" max="${clip.sourceDuration}" step="0.05" value="${clip.trimStart}">
        </div>
      </div>
      <div class="te-field">
        <label><span>裁剪终点（秒）</span><button type="button" class="te-btn te-btn-ghost" data-te-trim-here="end" style="height:20px;padding:0 6px;font-size:10px;">设为播放头</button></label>
        <div class="te-field-row">
          <input type="range" class="te-range" data-te-trim-end min="${Math.min(clip.sourceDuration, roundSec(clip.trimStart + TIMELINE_MIN_CLIP_DURATION))}" max="${clip.sourceDuration}" step="0.05" value="${clip.trimEnd}">
          <input type="number" class="te-input-num" data-te-trim-end-num min="0" max="${clip.sourceDuration}" step="0.05" value="${clip.trimEnd}">
        </div>
      </div>
      <div class="te-field">
        <label><span>播放倍速</span><strong>${clip.speed}x</strong></label>
        <div class="te-speed-pills">${speedButtons}</div>
      </div>
      <div class="te-field">
        <label><span>原声音量</span><strong data-te-clip-vol-readout>${Math.round(clip.volume * 100)}%</strong></label>
        <input type="range" class="te-range" data-te-clip-vol min="0" max="1.5" step="0.05" value="${clip.volume}">
      </div>
      <div class="te-action-stack">
        <div class="te-action-row">
          <button type="button" class="te-btn" data-te-move="-1" style="flex:1;" ${clip.index === 0 ? "disabled" : ""}>← 前移</button>
          <button type="button" class="te-btn" data-te-move="1" style="flex:1;" ${clip.index === layout.clips.length - 1 ? "disabled" : ""}>后移 →</button>
        </div>
        <button type="button" class="te-btn" data-te-dup-front>✦ 复制前 3s 到片头作钩子</button>
        <button type="button" class="te-btn" data-te-goto-canvas="${e(clip.shotId)}">回到画布查看 ${e(clip.shotId)}</button>
        <button type="button" class="te-btn te-btn-danger" data-te-delete-clip>删除当前片段</button>
      </div>
    `;
  }

  function patchFilmstripUrl(url, frames) {
    if (disposed || !frames?.length) return;
    const stripMarkup = frames.map((src) => `<img src="${src}" alt="">`).join("");
    tracksCanvas.querySelectorAll("[data-te-strip-url]").forEach((el) => {
      if (el.dataset.teStripUrl === url) {
        el.innerHTML = stripMarkup;
      }
    });
    const firstFrame = frames[0];
    if (firstFrame) {
      container.querySelectorAll("[data-te-media-thumb-url]").forEach((thumb) => {
        if (thumb.dataset.teMediaThumbUrl === url) {
          const vid = thumb.querySelector("video");
          if (vid) {
            const img = document.createElement("img");
            img.src = firstFrame;
            img.alt = "";
            vid.replaceWith(img);
          }
        }
      });
    }
  }

  function renderTimelineTracks() {
    const layout = computeTimelineLayout(timeline.clips);
    $("[data-te-vcount]").textContent = `${layout.clips.length} 段`;
    $("[data-te-acount]").textContent = timeline.bgm ? `${formatShortSec(timeline.bgm.duration)}` : "未添加";
    const emptyEl = $("[data-te-empty]");
    emptyEl.hidden = layout.clips.length > 0;
    if (!layout.clips.length) {
      emptyEl.innerHTML = getAdoptedShots().length
        ? "当前时间轴为空。<br>请从左侧「素材」区点击「+ 加入」，或点击顶部「↺ 恢复原片」。"
        : "画布里还没有已采用的镜头视频。<br>请先在分镜画布生成并采用至少 1 条镜头视频。";
    }
    videoEl.hidden = layout.clips.length === 0;

    const totalWidth = Math.max(tracksScroll.clientWidth || 720, Math.ceil(layout.totalDuration * pxPerSec) + 140);
    tracksCanvas.style.width = `${totalWidth}px`;

    // Ruler ticks
    const step = pxPerSec >= 48 ? 1 : pxPerSec >= 24 ? 2 : 5;
    const tickCount = Math.ceil((totalWidth / pxPerSec) / step);
    const ticks = [];
    for (let s = 0; s <= tickCount * step; s += step) {
      ticks.push(`<div class="te-ruler-tick" style="left:${Math.round(s * pxPerSec)}px">${s}s</div>`);
    }

    // Project AI issues onto clips
    const issuesByClip = projectIssuesOntoClips(timeline.clips, timeline.review?.issues || []);

    const clipsHtml = layout.clips.map((clip, idx) => {
      const leftPx = Math.round(clip.timelineStart * pxPerSec);
      const rightPx = Math.round(clip.timelineEnd * pxPerSec);
      const widthPx = Math.max(6, rightPx - leftPx - 2);
      const frames = filmstripCache.get(clip.url) || [];
      const stripHtml = frames.length
        ? `<div class="te-clip-strip" data-te-strip-url="${e(clip.url)}">${frames.map((src) => `<img src="${src}" alt="">`).join("")}</div>`
        : `<div class="te-clip-strip" data-te-strip-url="${e(clip.url)}"></div>`;
      const bands = (issuesByClip.get(clip.id) || []).map((b) => {
        const meta = TIMELINE_AI_ACTIONS[b.issue.action] || TIMELINE_AI_ACTIONS.trim;
        const colorCls = COLOR_CLASS[b.colorName] || "te-color-red";
        const sel = selectedTrack === "issue" && selectedIssueId === b.issue.id;
        return `<div class="te-ai-band ${colorCls} ${sel ? "is-selected" : ""} ${b.issue.status === "applied" ? "is-applied" : ""}"
          data-te-band-issue="${e(b.issue.id)}"
          style="left:${b.leftPct}%;width:${b.widthPct}%;"
          title="${e(meta.shortLabel)}：${e(b.issue.title)} (${formatShortSec(b.overlapStart)}–${formatShortSec(b.overlapEnd)})">
          <span class="te-ai-band-tag">${e(meta.shortLabel)}</span>
        </div>`;
      }).join("");

      const selected = selectedTrack === "video" && selectedClipId === clip.id;
      return `<div class="te-clip ${selected ? "is-selected" : ""} ${clip.isHookCopy ? "is-hook-copy" : ""}"
        data-te-clip-id="${e(clip.id)}" data-te-clip-idx="${idx}" draggable="${isTrimDragging ? "false" : "true"}"
        style="left:${leftPx}px;width:${widthPx}px">
        ${stripHtml}
        <span class="te-clip-label">${e(clip.label)} <small>${formatShortSec(clip.effectiveDuration)}${clip.speed !== 1 ? ` · ${clip.speed}x` : ""}</small></span>
        ${bands}
        <div class="te-trim-handle left" draggable="false" data-te-trim-drag="left" data-te-trim-clip="${e(clip.id)}" title="拖动调整起点"></div>
        <div class="te-trim-handle right" draggable="false" data-te-trim-drag="right" data-te-trim-clip="${e(clip.id)}" title="拖动调整终点"></div>
      </div>`;
    }).join("");

    // BGM Lane
    let bgmLaneHtml = `<button type="button" class="te-bgm-empty" data-te-upload-bgm>+ 上传本地背景音乐（MP3 / WAV / M4A），支持喜剧定格静音留白</button>`;
    if (timeline.bgm && layout.totalDuration > 0) {
      const bgmWidth = Math.max(80, Math.round(layout.totalDuration * pxPerSec));
      const ducksHtml = (timeline.bgm.duckRanges || []).map((d) => {
        const leftPx = Math.round(clamp(d.start, 0, layout.totalDuration) * pxPerSec);
        const wPx = Math.max(6, Math.round((clamp(d.end, 0, layout.totalDuration) - clamp(d.start, 0, layout.totalDuration)) * pxPerSec));
        return `<div class="te-bgm-duck" style="left:${leftPx}px;width:${wPx}px;" title="静音留白：${e(d.label)}"></div>`;
      }).join("");
      bgmLaneHtml = `<div class="te-bgm-clip ${selectedTrack === "bgm" ? "is-selected" : ""}" data-te-select-bgm style="width:${bgmWidth}px">
        <canvas class="te-bgm-wave" data-te-bgm-wave width="${bgmWidth}" height="44"></canvas>
        <span class="te-bgm-title">🎵 ${e(timeline.bgm.name)} · ${Math.round(timeline.bgm.volume * 100)}%</span>
        ${ducksHtml}
      </div>`;
    }

    const playheadLeft = Math.round(playhead * pxPerSec);
    tracksCanvas.innerHTML = `
      <div class="te-ruler" data-te-ruler>${ticks.join("")}</div>
      <div class="te-lane te-lane-video" data-te-video-lane>${clipsHtml}</div>
      <div class="te-lane te-lane-audio">${bgmLaneHtml}</div>
      <div class="te-playhead" data-te-playhead style="left:${playheadLeft}px">
        <div class="te-playhead-head" data-te-playhead-drag></div>
      </div>
    `;

    // Kick off queued async filmstrip extraction for any uncached clip URLs (patches DOM in place, never rebuilds mid-drag)
    const uniqueUrls = [...new Set(layout.clips.map((c) => c.url).filter(Boolean))];
    for (const url of uniqueUrls) {
      if (!filmstripCache.has(url)) {
        extractFilmstripFrames(url, 5).then((frames) => {
          patchFilmstripUrl(url, frames);
        });
      }
    }

    // Draw decoded BGM waveform if present
    if (timeline.bgm?.url) {
      const waveCanvas = tracksCanvas.querySelector("[data-te-bgm-wave]");
      if (waveCanvas) {
        decodeAudioPeaks(timeline.bgm.url, Math.min(240, Math.max(60, Math.round(waveCanvas.width / 4)))).then((peaks) => {
          if (disposed || !peaks.length || !waveCanvas.isConnected) return;
          const ctx = waveCanvas.getContext("2d");
          if (!ctx) return;
          ctx.clearRect(0, 0, waveCanvas.width, waveCanvas.height);
          ctx.fillStyle = "rgba(92, 232, 217, 0.72)";
          const barW = waveCanvas.width / peaks.length;
          for (let i = 0; i < peaks.length; i += 1) {
            const h = Math.max(2, peaks[i] * (waveCanvas.height - 8));
            ctx.fillRect(i * barW, (waveCanvas.height - h) / 2, Math.max(1, barW - 1), h);
          }
        });
      }
    }
  }

  function updatePlayheadUi() {
    const layout = computeTimelineLayout(timeline.clips);
    const playheadPx = Math.round(playhead * pxPerSec);
    const ph = tracksCanvas.querySelector("[data-te-playhead]");
    if (ph) ph.style.left = `${playheadPx}px`;
    $("[data-te-timecode]").innerHTML = `${formatTimecode(playhead)} <span>/ ${formatTimecode(layout.totalDuration)}</span>`;

    const addDuckBtn = $("[data-te-add-duck-here]");
    if (addDuckBtn) {
      addDuckBtn.textContent = `+ 在播放头 (${formatShortSec(playhead)}) 加 2s 静音留白`;
    }

    if (playing && tracksScroll.clientWidth > 120) {
      const viewLeft = tracksScroll.scrollLeft;
      const viewRight = viewLeft + tracksScroll.clientWidth;
      if (playheadPx > viewRight - 40) {
        tracksScroll.scrollLeft = Math.max(0, playheadPx - Math.round(tracksScroll.clientWidth * 0.25));
      } else if (playheadPx < viewLeft) {
        tracksScroll.scrollLeft = Math.max(0, playheadPx - 40);
      }
    }

    const hit = findClipAtTimelineTime(timeline.clips, playhead);
    $("[data-te-player-clip]").textContent = hit
      ? `当前片段：${hit.clip.label}（${formatShortSec(hit.clip.effectiveDuration)} · ${hit.clip.speed}x）`
      : "暂无片段";

    // Active AI issue callout over player (uses LIVE resolved coordinates after any earlier edits)
    const callout = $("[data-te-callout]");
    const activeIssue = (timeline.review?.issues || []).find((i) => {
      if (i.status === "ignored") return false;
      const live = resolveIssueLiveRange(timeline.clips, i);
      if (!live || live.outOfVisibleTrim) return false;
      return playhead >= live.timelineStart && playhead <= live.timelineEnd;
    });
    if (activeIssue) {
      const meta = TIMELINE_AI_ACTIONS[activeIssue.action] || TIMELINE_AI_ACTIONS.trim;
      callout.hidden = false;
      callout.className = `te-stage-callout ${COLOR_CLASS[meta.colorName] || "te-color-red"}`;
      callout.dataset.teSelectIssue = activeIssue.id;
      callout.innerHTML = `<span class="te-action-pill">${e(meta.shortLabel)}</span><span>${e(activeIssue.title)}</span>`;
    } else {
      callout.hidden = true;
    }
  }

  function syncMediaToPlayhead(forceSeek = false) {
    const layout = computeTimelineLayout(timeline.clips);
    const hit = findClipAtTimelineTime(timeline.clips, playhead);
    updatePlayheadUi();
    if (!hit) {
      if (playing) stopPlayback();
      else {
        videoEl.pause();
        bgmEl.pause();
      }
      if (activeClipUrl) {
        activeClipUrl = "";
        activeClipId = "";
        pendingVideoSeek = null;
        videoEl.removeAttribute("src");
        videoEl.load();
      }
      $("[data-te-player-dims]").textContent = "";
      return;
    }
    const { clip, sourceTime } = hit;
    const switchedClip = activeClipId !== clip.id;
    activeClipId = clip.id;

    if (activeClipUrl !== clip.url) {
      activeClipUrl = clip.url;
      pendingVideoSeek = sourceTime;
      videoEl.src = clip.url;
      videoEl.load();
      forceSeek = true;
    } else if (switchedClip && Math.abs((videoEl.currentTime || 0) - sourceTime) > 0.15) {
      forceSeek = true;
    }

    videoEl.playbackRate = clip.speed;
    videoEl.muted = muted || clip.volume <= 0;
    videoEl.volume = clamp(clip.volume, 0, 1);

    const drift = Math.abs((videoEl.currentTime || 0) - sourceTime);
    const driftThreshold = playing ? 0.35 : 0.08;
    if (forceSeek || (!videoEl.seeking && drift > driftThreshold)) {
      if (videoEl.readyState >= 1) {
        pendingVideoSeek = null;
        if (!videoEl.seeking || drift > 0.15) {
          try { videoEl.currentTime = sourceTime; } catch { /* wait for metadata */ }
        }
      } else {
        pendingVideoSeek = sourceTime;
      }
    }
    if (playing && videoEl.paused && videoEl.readyState >= 2 && !videoEl.error) {
      videoEl.play().catch(() => {});
    }

    // Sync BGM
    if (timeline.bgm?.url) {
      if (bgmEl.dataset.src !== timeline.bgm.url) {
        bgmEl.dataset.src = timeline.bgm.url;
        bgmEl.src = timeline.bgm.url;
        bgmEl.loop = timeline.bgm.loop !== false;
        bgmEl.load();
      }
      bgmEl.loop = timeline.bgm.loop !== false;
      bgmEl.muted = muted;
      const bgmState = computeBgmPlaybackTime(timeline.bgm, playhead);
      if (bgmState.ended) {
        bgmEl.pause();
      } else {
        const gain = bgmGainAtTime(timeline.bgm, playhead, layout.totalDuration);
        bgmEl.volume = clamp(gain, 0, 1);
        const bgmDrift = Math.abs((bgmEl.currentTime || 0) - bgmState.time);
        if (forceSeek || (!bgmEl.seeking && bgmDrift > 0.35)) {
          if (bgmEl.readyState >= 1) {
            pendingBgmSeek = null;
            try { bgmEl.currentTime = bgmState.time; } catch { /* ignore */ }
          } else {
            pendingBgmSeek = bgmState.time;
          }
        }
        if (playing && bgmEl.paused && bgmEl.readyState >= 2) bgmEl.play().catch(() => {});
      }
    } else {
      bgmEl.pause();
    }
  }

  function startPlayback() {
    const layout = computeTimelineLayout(timeline.clips);
    if (!layout.clips.length) return;
    if (playhead >= layout.totalDuration - 0.05) playhead = 0;
    playing = true;
    $("[data-te-play]").textContent = "⏸";
    lastTickMs = performance.now();
    syncMediaToPlayhead(true);
    const step = (now) => {
      if (!playing || disposed) return;
      const dt = Math.min(0.1, Math.max(0, (now - lastTickMs) / 1000));
      lastTickMs = now;
      const curLayout = computeTimelineLayout(timeline.clips);
      if (!curLayout.clips.length) {
        stopPlayback();
        return;
      }
      // Wait cleanly while switching clips / buffering instead of racing playhead ahead and thrashing seeks
      if (!videoEl.error && (videoEl.readyState < 2 || videoEl.seeking)) {
        syncMediaToPlayhead(false);
        rafId = requestAnimationFrame(step);
        return;
      }
      playhead = Math.min(curLayout.totalDuration, playhead + dt);
      if (playhead >= curLayout.totalDuration) {
        playhead = curLayout.totalDuration;
        stopPlayback();
        syncMediaToPlayhead(true);
        return;
      }
      syncMediaToPlayhead(false);
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  function stopPlayback() {
    playing = false;
    cancelAnimationFrame(rafId);
    videoEl.pause();
    bgmEl.pause();
    $("[data-te-play]").textContent = "▶";
  }

  function seekTo(seconds) {
    const layout = computeTimelineLayout(timeline.clips);
    playhead = clamp(roundSec(seconds), 0, layout.totalDuration);
    syncMediaToPlayhead(true);
  }

  function renderAll() {
    updateTopbar();
    renderBanners();
    renderLeftPane();
    renderInspector();
    renderTimelineTracks();
    updatePlayheadUi();
  }

  // Run real Gemini AI review
  async function triggerAiReview() {
    if (reviewBusy || !timeline.clips.length) return;
    stopPlayback();
    reviewBusy = true;
    reviewElapsed = 0;
    leftTab = "ai";
    showToast("正在拼接当前时间轴并交由 Gemini 4 全片审片（约 30–100 秒）…", "info");
    renderAll();
    clearInterval(reviewTimer);
    reviewTimer = setInterval(() => {
      reviewElapsed += 1;
      updateTopbar();
    }, 1000);
    try {
      const modelInfo = getReviewModelInfo();
      const res = await timelineApi("review", {
        ...basePayload(),
        clips: timeline.clips,
        bgm: timeline.bgm,
        platforms: selectedPlatforms,
        modelOverrides: modelInfo.overrides || {}
      });
      if (disposed) return;
      if (res.clips?.length) applyProbedDurations(res.clips, { saveIfChanged: false });
      timeline = { ...cloneTimeline(timeline), review: res.review };
      const firstIssue = res.review?.issues?.[0];
      if (firstIssue) {
        selectedIssueId = firstIssue.id;
        selectedTrack = "issue";
        seekTo(firstIssue.timelineStart);
      }
      saveState = "已保存";
      dirtyForSave = false;
      showToast(`AI 审片完成（${res.model} · ${res.elapsedSec}s），共标出 ${res.review?.issues?.length || 0} 处可优化时间段。`, "ok");
    } catch (err) {
      if (disposed) return;
      showToast(`AI 审片失败：${err.message}`, "error");
    } finally {
      clearInterval(reviewTimer);
      reviewBusy = false;
      if (!disposed) renderAll();
    }
  }

  async function triggerExport() {
    if (exportBusy || !timeline.clips.length) return;
    stopPlayback();
    exportBusy = true;
    showToast("正在通过 FFmpeg 渲染 1080p MP4 成片…", "info");
    updateTopbar();
    try {
      const res = await timelineApi("export", {
        ...basePayload(),
        clips: timeline.clips,
        bgm: timeline.bgm
      });
      if (disposed) return;
      if (res.clips?.length) applyProbedDurations(res.clips, { saveIfChanged: false });
      timeline = { ...cloneTimeline(timeline), lastExport: res.export };
      saveState = "已保存";
      dirtyForSave = false;
      showToast(`导出完成：${res.export.filename}（${formatShortSec(res.export.durationSeconds)} · ${(res.export.sizeBytes / 1024 / 1024).toFixed(1)} MB）`, "ok");
    } catch (err) {
      if (disposed) return;
      showToast(`导出失败：${err.message}`, "error");
    } finally {
      exportBusy = false;
      if (!disposed) renderAll();
    }
  }

  // Event delegation
  container.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("button,[data-te-band-issue],[data-te-clip-id],[data-te-select-bgm],[data-te-jump-shot]");
    if (!btn) return;
    const d = btn.dataset;

    if ("teClose" in d) { stopPlayback(); onClose?.(); return; }
    if ("teUndo" in d) return undo();
    if ("teRedo" in d) return redo();
    if ("teResetClips" in d) {
      stopPlayback();
      const fresh = buildInitialTimeline(getAdoptedShots());
      // Preserve probed source durations where URLs match, keep BGM & reset review issue applied flags to pending
      const durMap = new Map(timeline.clips.map((c) => [c.url, c.sourceDuration]));
      fresh.clips = fresh.clips.map((c) => {
        const dSec = durMap.get(c.url);
        return dSec ? { ...c, sourceDuration: dSec, trimStart: 0, trimEnd: dSec } : c;
      });
      fresh.bgm = timeline.bgm ? cloneTimeline(timeline).bgm : null;
      if (timeline.review) {
        fresh.review = structuredClone(timeline.review);
        fresh.review.issues = (fresh.review.issues || []).map((iss) => ({ ...iss, status: "pending" }));
      }
      fresh.lastExport = null;
      selectedClipId = fresh.clips[0]?.id || "";
      selectedTrack = "video";
      playhead = 0;
      pushMutation(fresh);
      void probeAndRefreshDurations();
      showToast("已恢复为画布未裁剪原片顺序（可随时 ⌘Z 撤销）。", "ok");
      return;
    }
    if ("teModel" in d) return openModelSettings?.();
    if ("teRunReview" in d) return void triggerAiReview();
    if ("teExport" in d) return void triggerExport();
    if ("teDismissToast" in d) return showToast("");

    if ("teSyncApply" in d) {
      const ids = pendingSyncUpdates.map((u) => u.shotId);
      pendingSyncUpdates = [];
      pushMutation(applyCanvasShotSync(timeline, ids, getAdoptedShots()));
      void probeAndRefreshDurations();
      showToast(`已同步替换 ${ids.join("、")} 的最新采用样片。`, "ok");
      return;
    }
    if ("teSyncDismiss" in d) {
      syncDismissedKey = pendingSyncUpdates.map((u) => `${u.shotId}:${u.newUrl}`).join("|");
      pendingSyncUpdates = [];
      renderBanners();
      return;
    }

    if ("teLeftTab" in d) { leftTab = d.teLeftTab; renderLeftPane(); return; }
    if ("tePlatform" in d) {
      const id = d.tePlatform;
      if (selectedPlatforms.includes(id)) {
        if (selectedPlatforms.length > 1) selectedPlatforms = selectedPlatforms.filter((p) => p !== id);
      } else {
        selectedPlatforms = [...selectedPlatforms, id];
      }
      renderLeftPane();
      return;
    }
    if ("teFilter" in d) { issueFilter = d.teFilter; renderLeftPane(); return; }

    if ("tePlay" in d) { playing ? stopPlayback() : startPlayback(); return; }
    if ("teJumpStart" in d) { seekTo(0); return; }
    if ("teStep" in d) { seekTo(playhead + Number(d.teStep)); return; }
    if ("teMute" in d) {
      muted = !muted;
      btn.textContent = muted ? "🔇" : "🔊";
      syncMediaToPlayhead(false);
      return;
    }

    if ("teSplit" in d) {
      const res = splitClipAtTimelineTime(timeline, playhead);
      if (!res.split) return showToast("当前播放头太靠近片段起止边缘，无法分割。", "info");
      selectedClipId = res.newClipId;
      selectedTrack = "video";
      pushMutation(res.timeline);
      showToast(`已在 ${formatShortSec(playhead)} 处分割片段。`, "ok");
      return;
    }

    if ("teDeleteClip" in d) {
      if (!timeline.clips.length || !selectedClipId) return;
      const idx = timeline.clips.findIndex((c) => c.id === selectedClipId);
      const next = deleteClip(timeline, selectedClipId);
      selectedClipId = next.clips[Math.min(Math.max(0, idx), next.clips.length - 1)]?.id || "";
      pushMutation(next);
      return;
    }

    if ("teAppendShot" in d) {
      const shot = getAdoptedShots().find((s) => s.shotId === d.teAppendShot);
      if (!shot) return;
      const knownDur = probedDurationCache.get(shot.url);
      const { timeline: next, createdClipId } = appendShotClip(timeline, knownDur ? { ...shot, durationSeconds: knownDur } : shot);
      selectedClipId = createdClipId;
      selectedTrack = "video";
      pushMutation(next);
      void probeAndRefreshDurations();
      showToast(`已将 ${shot.shotId} 加入时间轴末尾。`, "ok");
      return;
    }

    if ("teJumpShot" in d) {
      const layout = computeTimelineLayout(timeline.clips);
      const target = layout.clips.find((c) => c.shotId === d.teJumpShot);
      if (target) {
        selectedClipId = target.id;
        selectedTrack = "video";
        seekTo(target.timelineStart);
        renderInspector();
        renderTimelineTracks();
      }
      return;
    }

    if ("teGotoCanvas" in d) {
      stopPlayback();
      jumpToCanvasShot?.(d.teGotoCanvas);
      return;
    }

    if ("teUploadBgm" in d) {
      bgmInput.value = "";
      bgmInput.click();
      return;
    }

    if ("teUploadVideo" in d) {
      videoInput.value = "";
      videoInput.click();
      return;
    }

    if ("teApplyAllSafe" in d) {
      stopPlayback();
      const res = applyAllSafeAiIssues(timeline);
      if (!res.appliedCount) {
        return showToast("当前没有可一键应用的安全建议（穿帮重抽或含人声锁定项需手动处理）。", "info");
      }
      pushMutation(res.timeline);
      showToast(`已一键采纳 ${res.appliedCount} 条安全优化${res.skippedCount ? `（跳过 ${res.skippedCount} 条需重抽/人声保护项）` : ""}，可随时 ⌘Z 撤销。`, "ok");
      return;
    }

    if ("teRemoveBgm" in d) {
      const next = cloneTimeline(timeline);
      next.bgm = null;
      if (selectedTrack === "bgm") selectedTrack = "video";
      bgmEl.pause();
      bgmEl.removeAttribute("src");
      delete bgmEl.dataset.src;
      pushMutation(next);
      showToast("已移除背景音乐。", "info");
      return;
    }

    if ("teSelectBgm" in d) {
      selectedTrack = "bgm";
      renderInspector();
      renderTimelineTracks();
      return;
    }

    if ("teAddDuckHere" in d) {
      const res = addBgmDuckRange(timeline, { start: playhead, end: playhead + 2.0, gain: 0, label: "手动静音留白" });
      if (!res.added) return showToast(res.reason, "info");
      pushMutation(res.timeline);
      showToast(`已在 ${formatShortSec(playhead)} 添加 2 秒静音留白点。`, "ok");
      return;
    }

    if ("teDelDuck" in d) {
      pushMutation(removeBgmDuckRange(timeline, d.teDelDuck));
      return;
    }

    if ("teBandIssue" in d || "teSelectIssue" in d) {
      const id = d.teBandIssue || d.teSelectIssue;
      const issue = (timeline.review?.issues || []).find((i) => i.id === id);
      if (!issue) return;
      selectedIssueId = issue.id;
      selectedTrack = "issue";
      leftTab = "ai";
      const live = resolveIssueLiveRange(timeline.clips, issue);
      seekTo(live ? live.timelineStart : issue.timelineStart);
      renderLeftPane();
      renderInspector();
      renderTimelineTracks();
      return;
    }

    if ("teBackClip" in d) {
      selectedTrack = "video";
      renderInspector();
      renderTimelineTracks();
      return;
    }

    if ("tePreviewIssue" in d) {
      const issue = (timeline.review?.issues || []).find((i) => i.id === d.tePreviewIssue);
      if (!issue) return;
      const live = resolveIssueLiveRange(timeline.clips, issue);
      seekTo(live ? live.timelineStart : issue.timelineStart);
      startPlayback();
      return;
    }

    if ("teToggleIgnore" in d) {
      const issue = (timeline.review?.issues || []).find((i) => i.id === d.teToggleIgnore);
      if (!issue) return;
      const nextStatus = issue.status === "ignored" ? "pending" : "ignored";
      pushMutation(setAiIssueStatus(timeline, issue.id, nextStatus));
      return;
    }

    if ("teApplyIssue" in d) {
      const outcome = applyAiIssueToTimeline(timeline, d.teApplyIssue);
      if (outcome.jumpToShotId) {
        stopPlayback();
        showToast(outcome.message, "info");
        jumpToCanvasShot?.(outcome.jumpToShotId);
        return;
      }
      if (!outcome.applied) return showToast(outcome.message, "error");
      if (outcome.selectedClipId) selectedClipId = outcome.selectedClipId;
      pushMutation(outcome.timeline);
      showToast(outcome.message, "ok");
      return;
    }

    if ("teSpeed" in d) {
      pushMutation(setClipSpeed(timeline, selectedClipId, Number(d.teSpeed)));
      return;
    }

    if ("teMove" in d) {
      const idx = timeline.clips.findIndex((c) => c.id === selectedClipId);
      if (idx < 0) return;
      pushMutation(moveClip(timeline, idx, idx + Number(d.teMove)));
      return;
    }

    if ("teDupFront" in d) {
      const res = duplicateSegmentToFront(timeline, selectedClipId, { localStart: 0, localEnd: 3.0 });
      if (!res.createdClipId) return;
      selectedClipId = res.createdClipId;
      selectedTrack = "video";
      pushMutation(res.timeline);
      seekTo(0);
      showToast("已复制前 3 秒到片头 0 秒处。", "ok");
      return;
    }

    if ("teTrimHere" in d) {
      const hit = findClipAtTimelineTime(timeline.clips, playhead);
      if (!hit || hit.clip.id !== selectedClipId) return showToast("请先将播放头移动到当前选中片段内。", "info");
      if (d.teTrimHere === "start") {
        playhead = hit.clip.timelineStart;
        pushMutation(trimClip(timeline, selectedClipId, { trimStart: hit.sourceTime }));
      } else {
        pushMutation(trimClip(timeline, selectedClipId, { trimEnd: hit.sourceTime }));
      }
      return;
    }

    if ("teFitZoom" in d) {
      const layout = computeTimelineLayout(timeline.clips);
      if (layout.totalDuration > 0 && tracksScroll.clientWidth > 120) {
        pxPerSec = clamp(Math.floor((tracksScroll.clientWidth - 60) / layout.totalDuration), 10, 80);
        $("[data-te-zoom]").value = String(pxPerSec);
        renderTimelineTracks();
      }
      return;
    }

    if ("teClipId" in d) {
      if (suppressNextClipClick) {
        suppressNextClipClick = false;
        return;
      }
      selectedClipId = d.teClipId;
      selectedTrack = "video";
      renderInspector();
      renderTimelineTracks();
    }
  });

  function syncInspectorClipReadouts() {
    const layout = computeTimelineLayout(timeline.clips);
    const clip = layout.clips.find((c) => c.id === selectedClipId);
    if (!clip) return;
    const durEl = $("[data-te-insp-dur]");
    if (durEl) durEl.textContent = formatShortSec(clip.effectiveDuration);
    const posEl = $("[data-te-insp-pos]");
    if (posEl) posEl.textContent = `${formatTimecode(clip.timelineStart)} → ${formatTimecode(clip.timelineEnd)}（原片总长 ${formatShortSec(clip.sourceDuration)}）`;
    const startRange = $("[data-te-trim-start]");
    const startNum = $("[data-te-trim-start-num]");
    const endRange = $("[data-te-trim-end]");
    const endNum = $("[data-te-trim-end-num]");
    if (startRange) {
      startRange.max = String(Math.max(0, roundSec(clip.trimEnd - TIMELINE_MIN_CLIP_DURATION)));
      if (document.activeElement !== startRange) startRange.value = String(clip.trimStart);
    }
    if (startNum && document.activeElement !== startNum) startNum.value = String(clip.trimStart);
    if (endRange) {
      endRange.min = String(Math.min(clip.sourceDuration, roundSec(clip.trimStart + TIMELINE_MIN_CLIP_DURATION)));
      if (document.activeElement !== endRange) endRange.value = String(clip.trimEnd);
    }
    if (endNum && document.activeElement !== endNum) endNum.value = String(clip.trimEnd);
    const volReadout = $("[data-te-clip-vol-readout]");
    if (volReadout) volReadout.textContent = `${Math.round(clip.volume * 100)}%`;
  }

  // Inspector live preview (input) — NEVER destroys focused slider/number inputs mid-edit!
  container.addEventListener("input", (ev) => {
    const el = ev.target;
    const d = el.dataset;
    if ("teZoom" in d) {
      pxPerSec = Number(el.value) || 26;
      renderTimelineTracks();
      return;
    }
    if ("teTrimStart" in d) {
      const val = Number(el.value);
      if (!Number.isFinite(val)) return;
      const next = trimClip(timeline, selectedClipId, { trimStart: val });
      const nextClip = computeTimelineLayout(next.clips).clips.find((c) => c.id === selectedClipId);
      applyLiveInspectorMutation(next, { previewTime: nextClip ? nextClip.timelineStart : null });
      syncInspectorClipReadouts();
      return;
    }
    if ("teTrimEnd" in d) {
      const val = Number(el.value);
      if (!Number.isFinite(val)) return;
      const next = trimClip(timeline, selectedClipId, { trimEnd: val });
      const nextClip = computeTimelineLayout(next.clips).clips.find((c) => c.id === selectedClipId);
      applyLiveInspectorMutation(next, { previewTime: nextClip ? Math.max(nextClip.timelineStart, nextClip.timelineEnd - 0.05) : null });
      syncInspectorClipReadouts();
      return;
    }
    if ("teClipVol" in d) {
      const val = Number(el.value);
      if (!Number.isFinite(val)) return;
      applyLiveInspectorMutation(setClipVolume(timeline, selectedClipId, val));
      syncInspectorClipReadouts();
      return;
    }
    if ("teBgmVol" in d && timeline.bgm) {
      const val = Number(el.value);
      if (!Number.isFinite(val)) return;
      const next = cloneTimeline(timeline);
      next.bgm.volume = clamp(roundSec(val), 0, 1.5);
      applyLiveInspectorMutation(next);
      const readout = $("[data-te-bgm-vol-readout]");
      if (readout) readout.textContent = `${Math.round(next.bgm.volume * 100)}%`;
    }
  });

  // Inspector commit (change) — commits number fields, checkboxes, and range slider releases cleanly
  container.addEventListener("change", (ev) => {
    const el = ev.target;
    const d = el.dataset;
    if ("teTrimStart" in d || "teTrimEnd" in d || "teClipVol" in d || "teBgmVol" in d) {
      commitLiveInspectorMutation();
      return;
    }
    if ("teTrimStartNum" in d) {
      const val = Number(el.value);
      if (!el.value.trim() || !Number.isFinite(val)) return renderInspector();
      const next = trimClip(timeline, selectedClipId, { trimStart: val });
      const nextClip = computeTimelineLayout(next.clips).clips.find((c) => c.id === selectedClipId);
      if (nextClip) playhead = nextClip.timelineStart;
      pushMutation(next);
      return;
    }
    if ("teTrimEndNum" in d) {
      const val = Number(el.value);
      if (!el.value.trim() || !Number.isFinite(val)) return renderInspector();
      const next = trimClip(timeline, selectedClipId, { trimEnd: val });
      const nextClip = computeTimelineLayout(next.clips).clips.find((c) => c.id === selectedClipId);
      if (nextClip) playhead = Math.max(nextClip.timelineStart, nextClip.timelineEnd - 0.05);
      pushMutation(next);
      return;
    }
    if ("teBgmFadein" in d && timeline.bgm) {
      const val = Number(el.value);
      if (!el.value.trim() || !Number.isFinite(val)) return renderInspector();
      const next = cloneTimeline(timeline);
      next.bgm.fadeIn = clamp(roundSec(val), 0, 5);
      pushMutation(next);
      return;
    }
    if ("teBgmFadeout" in d && timeline.bgm) {
      const val = Number(el.value);
      if (!el.value.trim() || !Number.isFinite(val)) return renderInspector();
      const next = cloneTimeline(timeline);
      next.bgm.fadeOut = clamp(roundSec(val), 0, 8);
      pushMutation(next);
      return;
    }
    if ("teBgmLoop" in d && timeline.bgm) {
      const next = cloneTimeline(timeline);
      next.bgm.loop = Boolean(el.checked);
      pushMutation(next);
    }
  });

  // BGM upload
  bgmInput.addEventListener("change", async () => {
    const file = bgmInput.files?.[0];
    if (!file) return;
    showToast(`正在上传背景音乐 ${file.name}…`, "info");
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await timelineApi("upload-bgm", { ...basePayload(), filename: file.name, dataUrl });
      if (disposed) return;
      const next = cloneTimeline(timeline);
      next.bgm = res.bgm;
      selectedTrack = "bgm";
      pushMutation(next);
      showToast(`已添加背景音乐：${res.bgm.name}（${formatShortSec(res.bgm.duration)}）。`, "ok");
    } catch (err) {
      if (disposed) return;
      showToast(`上传 BGM 失败：${err.message}`, "error");
    }
  });

  // Local video upload into timeline
  videoInput.addEventListener("change", async () => {
    const file = videoInput.files?.[0];
    if (!file) return;
    showToast(`正在上传并探测本地视频 ${file.name}…`, "info");
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await timelineApi("upload-video", { ...basePayload(), filename: file.name, dataUrl });
      if (disposed) return;
      const { timeline: next, createdClipId } = appendShotClip(timeline, {
        shotId: res.clip.shotId,
        url: res.clip.url,
        durationSeconds: res.clip.sourceDuration
      });
      const added = next.clips.find((c) => c.id === createdClipId);
      if (added) added.label = res.clip.label || res.clip.shotId;
      selectedClipId = createdClipId;
      selectedTrack = "video";
      pushMutation(next);
      showToast(`已导入本地视频「${res.clip.label}」（${formatShortSec(res.clip.sourceDuration)}），可拖放调整在时间轴的位置。`, "ok");
    } catch (err) {
      if (disposed) return;
      showToast(`导入视频失败：${err.message}`, "error");
    }
  });

  // Prevent native HTML5 dragstart on parent clip when grabbing a trim handle
  tracksCanvas.addEventListener("mousedown", (ev) => {
    const trimHandle = ev.target.closest("[data-te-trim-drag]");
    if (!trimHandle) return;
    ev.preventDefault();
    ev.stopPropagation();
    const clipEl = trimHandle.closest("[data-te-clip-id]");
    if (clipEl) clipEl.draggable = false;
  });

  // Ruler scrubbing & Playhead dragging & Trim-handle dragging
  tracksCanvas.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    const trimHandle = ev.target.closest("[data-te-trim-drag]");
    if (trimHandle) {
      ev.preventDefault();
      ev.stopPropagation();
      activeDragCleanup?.();
      const side = trimHandle.dataset.teTrimDrag;
      const clipId = trimHandle.dataset.teTrimClip;
      const clip = timeline.clips.find((c) => c.id === clipId);
      if (!clip) return;
      stopPlayback();
      isTrimDragging = true;
      selectedClipId = clipId;
      selectedTrack = "video";
      const clipEl = trimHandle.closest("[data-te-clip-id]");
      if (clipEl) clipEl.draggable = false;

      const startX = ev.clientX;
      const origStart = clip.trimStart;
      const origEnd = clip.trimEnd;
      const speed = clip.speed;
      const beforeSnapshot = cloneTimeline(timeline);
      let didMove = false;
      let didChange = false;

      const onMove = (me) => {
        if (Math.abs(me.clientX - startX) >= 2) didMove = true;
        const dtSource = ((me.clientX - startX) / pxPerSec) * speed;
        const next = side === "left"
          ? trimClip(timeline, clipId, { trimStart: origStart + dtSource })
          : trimClip(timeline, clipId, { trimEnd: origEnd + dtSource });
        const nextClip = next.clips.find((c) => c.id === clipId);
        if (nextClip && (nextClip.trimStart !== origStart || nextClip.trimEnd !== origEnd)) {
          didChange = true;
        }
        timeline = invalidateStaleLastExport(timeline, next);
        const layout = computeTimelineLayout(timeline.clips);
        const layoutClip = layout.clips.find((c) => c.id === clipId);
        if (layoutClip) {
          playhead = clamp(
            side === "left" ? layoutClip.timelineStart : Math.max(layoutClip.timelineStart, layoutClip.timelineEnd - 0.05),
            0,
            layout.totalDuration
          );
        } else {
          playhead = clamp(playhead, 0, layout.totalDuration);
        }
        renderTimelineTracks();
        renderInspector();
        updateTopbar();
        syncMediaToPlayhead(true);
      };
      const finishDrag = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finishDrag);
        window.removeEventListener("pointercancel", finishDrag);
        activeDragCleanup = null;
        isTrimDragging = false;
        if (didMove) {
          suppressNextClipClick = true;
          setTimeout(() => { suppressNextClipClick = false; }, 0);
        }
        if (didChange) {
          hasLocalMutation = true;
          undoStack.push(beforeSnapshot);
          if (undoStack.length > MAX_HISTORY) undoStack.shift();
          redoStack = [];
          scheduleSave();
        }
        renderAll();
        syncMediaToPlayhead(true);
      };
      activeDragCleanup = finishDrag;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finishDrag);
      window.addEventListener("pointercancel", finishDrag);
      return;
    }

    if (ev.target.closest("[data-te-ruler]") || ev.target.closest("[data-te-playhead-drag]")) {
      ev.preventDefault();
      activeDragCleanup?.();
      const updateFromClientX = (clientX) => {
        const rect = tracksCanvas.getBoundingClientRect();
        const x = Math.max(0, clientX - rect.left);
        seekTo(x / pxPerSec);
      };
      updateFromClientX(ev.clientX);
      const onMove = (me) => updateFromClientX(me.clientX);
      const finishScrub = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finishScrub);
        window.removeEventListener("pointercancel", finishScrub);
        activeDragCleanup = null;
      };
      activeDragCleanup = finishScrub;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finishScrub);
      window.addEventListener("pointercancel", finishScrub);
    }
  });

  // Drag-and-drop clip reorder
  tracksCanvas.addEventListener("dragstart", (ev) => {
    if (isTrimDragging || ev.target.closest("[data-te-trim-drag]")) {
      ev.preventDefault();
      return;
    }
    const clipEl = ev.target.closest("[data-te-clip-idx]");
    if (!clipEl) return;
    draggingClipIdx = Number(clipEl.dataset.teClipIdx);
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", String(draggingClipIdx));
  });
  tracksCanvas.addEventListener("dragover", (ev) => {
    const clipEl = ev.target.closest("[data-te-clip-idx]");
    if (!clipEl || draggingClipIdx < 0) return;
    ev.preventDefault();
    clipEl.classList.add("is-drag-over");
  });
  tracksCanvas.addEventListener("dragleave", (ev) => {
    ev.target.closest("[data-te-clip-idx]")?.classList.remove("is-drag-over");
  });
  tracksCanvas.addEventListener("dragend", () => {
    draggingClipIdx = -1;
    tracksCanvas.querySelectorAll(".is-drag-over").forEach((el) => el.classList.remove("is-drag-over"));
  });
  tracksCanvas.addEventListener("drop", (ev) => {
    const clipEl = ev.target.closest("[data-te-clip-idx]");
    tracksCanvas.querySelectorAll(".is-drag-over").forEach((el) => el.classList.remove("is-drag-over"));
    if (!clipEl || draggingClipIdx < 0) return;
    ev.preventDefault();
    const toIdx = Number(clipEl.dataset.teClipIdx);
    const fromIdx = draggingClipIdx;
    draggingClipIdx = -1;
    if (fromIdx !== toIdx) pushMutation(moveClip(timeline, fromIdx, toIdx));
  });

  // Keyboard shortcuts when editor is visible
  const onKeyDown = (ev) => {
    if (container.hidden || ev.target.closest("input,textarea,select")) return;
    if (ev.code === "Space") {
      ev.preventDefault();
      playing ? stopPlayback() : startPlayback();
    } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      ev.shiftKey ? redo() : undo();
    } else if (ev.key.toLowerCase() === "b" && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      ev.preventDefault();
      const res = splitClipAtTimelineTime(timeline, playhead);
      if (res.split) {
        selectedClipId = res.newClipId;
        selectedTrack = "video";
        pushMutation(res.timeline);
        showToast(`已在 ${formatShortSec(playhead)} 处分割片段。`, "ok");
      } else {
        showToast("当前播放头太靠近片段起止边缘，无法分割。", "info");
      }
    } else if ((ev.key === "Delete" || ev.key === "Backspace") && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (selectedTrack === "video" && selectedClipId && timeline.clips.length) {
        ev.preventDefault();
        const idx = timeline.clips.findIndex((c) => c.id === selectedClipId);
        const next = deleteClip(timeline, selectedClipId);
        selectedClipId = next.clips[Math.min(Math.max(0, idx), next.clips.length - 1)]?.id || "";
        pushMutation(next);
      }
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      seekTo(playhead - (ev.shiftKey ? 0.1 : 0.5));
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      seekTo(playhead + (ev.shiftKey ? 0.1 : 0.5));
    }
  };
  window.addEventListener("keydown", onKeyDown);

  const onPageHide = () => {
    if (dirtyForSave && !disposed) {
      void saveNow();
    }
  };
  window.addEventListener("pagehide", onPageHide);

  videoEl.addEventListener("loadedmetadata", () => {
    if (videoEl.videoWidth) {
      $("[data-te-player-dims]").textContent = `${videoEl.videoWidth}×${videoEl.videoHeight}`;
    }
    if (pendingVideoSeek !== null) {
      const target = pendingVideoSeek;
      pendingVideoSeek = null;
      try { videoEl.currentTime = target; } catch { /* ignore */ }
    }
    syncMediaToPlayhead(false);
  });

  videoEl.addEventListener("canplay", () => {
    if (playing && videoEl.paused && !videoEl.error) {
      videoEl.play().catch(() => {});
    }
  });

  videoEl.addEventListener("error", () => {
    if (playing) stopPlayback();
    if (!disposed && activeClipUrl) {
      showToast("当前片段视频无法加载或解码，请检查画布样片是否仍存在。", "error");
    }
  });

  bgmEl.addEventListener("loadedmetadata", () => {
    if (pendingBgmSeek !== null) {
      const target = pendingBgmSeek;
      pendingBgmSeek = null;
      try { bgmEl.currentTime = target; } catch { /* ignore */ }
    }
    if (playing && bgmEl.paused && timeline.bgm?.url) {
      const bgmState = computeBgmPlaybackTime(timeline.bgm, playhead);
      if (!bgmState.ended) bgmEl.play().catch(() => {});
    }
  });

  // Initial load from server + probe real clip durations
  async function initialize() {
    renderAll();
    try {
      const loaded = await timelineApi("load", basePayload());
      if (disposed) return;
      if (!hasLocalMutation) {
        if (loaded?.timeline && Array.isArray(loaded.timeline.clips)) {
          hasLoadedSavedTimeline = true;
          timeline = cloneTimeline(loaded.timeline);
          selectedClipId = timeline.clips[0]?.id || "";
          saveState = "已加载";
        } else {
          timeline = buildInitialTimeline(getAdoptedShots());
          selectedClipId = timeline.clips[0]?.id || "";
        }
      }
      await probeAndRefreshDurations();
      if (disposed) return;
      checkCanvasSync();
      renderAll();
      syncMediaToPlayhead(true);
    } catch (err) {
      if (disposed) return;
      showToast(`加载时间轴失败：${err.message}`, "error");
    }
  }

  void initialize();

  return {
    open() {
      container.hidden = false;
      if (!timeline.clips.length && !hasLoadedSavedTimeline && !hasLocalMutation) {
        const adopted = getAdoptedShots();
        if (adopted.length) {
          timeline = buildInitialTimeline(adopted);
          selectedClipId = timeline.clips[0]?.id || "";
          void probeAndRefreshDurations();
        }
      }
      checkCanvasSync();
      renderAll();
      syncMediaToPlayhead(true);
    },
    close() {
      activeDragCleanup?.();
      commitLiveInspectorMutation();
      stopPlayback();
      if (dirtyForSave) void saveNow();
      container.hidden = true;
    },
    refreshModelInfo() {
      updateTopbar();
    },
    dispose() {
      disposed = true;
      activeDragCleanup?.();
      stopPlayback();
      clearTimeout(saveTimer);
      clearInterval(reviewTimer);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pagehide", onPageHide);
    }
  };
}
