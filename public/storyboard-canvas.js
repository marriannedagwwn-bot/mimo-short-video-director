import { mountReferencePlayer } from "./canvas-reference-video.js";
import { mountReferenceAudioPlayer } from "./canvas-reference-audio.js";
import { ALL_REFERENCE_MAX_VIDEO_BYTES } from "./all-reference-limits.js";
import { historyPanel, historyRow } from "./material-history.js";
import {openCameraDialog} from "./canvas-camera-dialog.js";
import { createParticleWaveManager } from "./canvas-particle-wave.js";
import { mediaToolbarHtml, mountMediaToolbar } from "./storyboard-media-toolbar.js";
import { canvasBackground, canvasNavigationHtml, mountCanvasNavigation, dockNodeEditor } from "./storyboard-canvas-navigation.js";
import { compactCanvasCenters, mediaNodeSize } from "./storyboard-canvas-geometry.js";
import { mountCanvasGroups } from "./storyboard-canvas-groups.js";
import { createWireRenderer, sequenceWirePath } from "./storyboard-canvas-wires.js";
import { bindShotPlayer, playShotPreview, shotPlayerControls } from "./storyboard-video-player.js";
// The canvas projects the signed Plan and current media in their original order.
// Editable material nodes and links belong to this revision’s canvas view.
import { shotRelatedCharacterReferences } from "./shot-reference-images.js";
import { characterReferenceAudioClips } from "./character-reference-audio.js";
import { planLocationReferences, shotLocationNames } from "./location-references.js";
import { selectedShotVideoCandidate } from "./shot-video-continuity.js";
import { mountMaterialNodes, materialNodesForShot, materialTitle } from "./storyboard-material-nodes.js";
import { mountCanvasNodeDrop, validateNodeDropFiles } from "./storyboard-node-drop.js";
import { mountCanvasClipboard, readPastedMaterials } from "./storyboard-clipboard.js";
import { beatRow } from "./storyboard-render.js";
import { mountTimelineEditor } from "./timeline-editor.js";

function cleanVideoUrl(url) {
  return String(url || "").split("#")[0].trim();
}

export function formatVideoBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 100 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function defaultVideoModelLabel(video, result) {
  const provider = String(video?.provider || result?.provider || "").trim();
  const model = String(video?.model || result?.model || "").trim();
  if (!provider && !model) return "";
  if (provider === "LocalUpscale") return model || "本地超清";
  if (model && provider && !model.toLowerCase().includes(provider.toLowerCase())) {
    return `${provider} · ${model}`;
  }
  return model || provider;
}

export function videoAttributeItems(video, result = null, { formatVideoModel, measured = null, includeDuration = false } = {}) {
  const items = [];
  const modelText = typeof formatVideoModel === "function"
    ? String(formatVideoModel(video, result) || "").trim()
    : defaultVideoModelLabel(video, result);
  if (modelText) items.push({ kind: "model", text: modelText });

  const w = Math.round(Number(measured?.width || video?.measuredWidth) || 0);
  const h = Math.round(Number(measured?.height || video?.measuredHeight) || 0);
  const rawRes = String(video?.resolution || result?.resolution || "").trim();
  const normRes = rawRes.replace(/^([24])k$/i, "$1K");
  let resText = "";
  if (w > 0 && h > 0) {
    const dim = `${w}×${h}`;
    const isSameDim = normRes.replace(/\s+/g, "").toLowerCase() === `${w}x${h}` || normRes.replace(/\s+/g, "") === dim;
    resText = normRes && !isSameDim ? `${normRes} · ${dim}` : dim;
  } else if (normRes) {
    resText = normRes;
  }
  if (resText) items.push({ kind: "res", text: resText });

  const bytes = Number(video?.sizeBytes) || Number(measured?.sizeBytes) || 0;
  const sizeText = formatVideoBytes(bytes);
  if (sizeText) items.push({ kind: "size", text: sizeText });

  if (includeDuration) {
    const dur = Number(measured?.duration || video?.measuredDurationSeconds) || 0;
    if (dur > 0) {
      const rounded = Math.round(dur * 10) / 10;
      items.push({ kind: "dur", text: `${rounded}s` });
    }
  }
  return items;
}

function videoAttributesHtml(items, e, url = "") {
  const clean = cleanVideoUrl(url);
  const urlAttr = clean ? ` data-sc-video-url="${e(clean)}"` : "";
  const body = items.map(it => `<span class="sc-video-attr is-${it.kind}">${e(it.text)}</span>`).join("");
  return `<span class="sc-video-attrs" data-sc-video-attrs${urlAttr}${items.length ? "" : " hidden"}>${body}</span>`;
}

// The history restore endpoint adopts a revision's previously selected candidate.
export function comparisonSamples(item, history) {
  const current = selectedShotVideoCandidate(item);
  const samples = candidates(item).map(v => ({ ...v, key: String(v.index), label: "样片 " + String(v.index+1).padStart(2,"0"), adopted: v.index === current?.selectedIndex }));
  const urls = new Set(samples.map(v => v.url));
  for (const version of history?.versions || []) {
    const video = version.videos.find(v => v.index === version.selectedIndex);
    if (!video?.outputUrl || urls.has(video.outputUrl)) continue;
    urls.add(video.outputUrl);
    samples.push({
      key: version.revision,
      url: video.outputUrl,
      label: "历史版本 " + (version.revision.match(/r(\d+)$/)?.[1] || version.revision),
      revision: version.revision,
      blocked: version.restorable ? "" : version.reason || "当前无法换回",
      provider: video.provider || "",
      model: video.model || "",
      resolution: typeof video.resolution === "string" ? video.resolution : "",
      aspectRatio: video.aspectRatio || "",
      measuredWidth: Number(video.measuredWidth) || 0,
      measuredHeight: Number(video.measuredHeight) || 0,
      measuredDurationSeconds: Number(video.measuredDurationSeconds) || 0,
      sizeBytes: Number(video.sizeBytes) || 0,
      generatedAt: video.generatedAt || version.createdAt || "",
      createdAt: version.createdAt || "",
      upscale: video.upscale || null
    });
  }
  return samples;
}

export function previousShotVideos(item, history) {
  const samples = comparisonSamples(item, history);
  const previous = samples.filter(v => !v.adopted);
  if (item?.status !== "ready" && history?.latest) {
    const latest = history.latest;
    const latestVideo = latest.videos?.find(v => v.index === latest.selectedIndex) || latest.videos?.[0];
    if (latestVideo?.outputUrl && !samples.some(v => v.url === latestVideo.outputUrl)) {
      previous.unshift({
        key: `latest:${latest.revision || "current"}`,
        url: latestVideo.outputUrl,
        label: "上一版 · 已保存",
        revision: latest.revision || "",
        isSavedCurrent: true,
        blocked: "",
        provider: latestVideo.provider || "",
        model: latestVideo.model || "",
        resolution: typeof latestVideo.resolution === "string" ? latestVideo.resolution : "",
        aspectRatio: latestVideo.aspectRatio || "",
        measuredWidth: Number(latestVideo.measuredWidth) || 0,
        measuredHeight: Number(latestVideo.measuredHeight) || 0,
        measuredDurationSeconds: Number(latestVideo.measuredDurationSeconds) || 0,
        sizeBytes: Number(latestVideo.sizeBytes) || 0,
        generatedAt: latestVideo.generatedAt || latest.createdAt || "",
        createdAt: latest.createdAt || "",
        upscale: latestVideo.upscale || null
      });
    }
  }
  return previous;
}

function candidates(item) {
  if (item?.status !== "ready") return [];
  const result = item.result || {};
  const videos = result.videos?.length ? result.videos : [result];
  return videos.map((v, index) => ({
    index,
    url: v.outputUrl || v.url,
    provider: v.provider || result.provider || "",
    model: v.model || result.model || "",
    resolution: typeof v.resolution === "string" ? v.resolution : (typeof result.resolution === "string" ? result.resolution : ""),
    aspectRatio: v.aspectRatio || result.aspectRatio || "",
    measuredWidth: Number(v.measuredWidth) || 0,
    measuredHeight: Number(v.measuredHeight) || 0,
    measuredDurationSeconds: Number(v.measuredDurationSeconds) || 0,
    sizeBytes: Number(v.sizeBytes) || 0,
    generatedAt: v.generatedAt || result.generatedAt || "",
    upscale: v.upscale || null
  })).filter(v => v.url);
}

function shotTitle(shot) {
  return shot.storyPurpose || shot.beats[0]?.visibleAction || shot.shotId;
}

function references(plan, shot, overrides = []) {
  const roles = shotRelatedCharacterReferences(shot, plan.characterReferencePrompts);
  return [...roles.map(role => {
    const planClips = characterReferenceAudioClips(role);
    const audioOverride = overrides.find(a =>
      a.mediaType === "audio"
      && (a.slotType === "角色音色" || a.audioRole === "character")
      && (a.slotName === role.characterName || a.subjectName === role.characterName)
    );
    return {
      name: role.characterName, image: role.referenceImageDataUrl, fileName: role.referenceImageName, type: "角色",
      index: plan.characterReferencePrompts.indexOf(role),
      audioLabel: audioOverride ? "本镜指定音色" : "分镜共用样音",
      audioCount: audioOverride ? 1 : planClips.length,
      audioName: audioOverride?.name || planClips[0]?.label || ""
    };
  }), ...shotLocationNames(plan, shot).map(name => {
    const location = planLocationReferences(plan).find(row => row.locationName === name);
    return {name, image:location?.referenceImageDataUrl, fileName:location?.referenceImageName, type:"场景"};
  })].map(ref => {
    const override = overrides.find(asset => asset.mediaType !== "audio" && asset.slotType === ref.type && asset.slotName === ref.name);
    return { ...ref, image: override?.dataUrl || ref.image, fileName:override?.name || ref.fileName, override };
  });
}

export function canvasDefaultNodes(plan, shot, overrides) {
  return materialNodesForShot(new Map(),shot,references(plan,shot,overrides));
}

function clip(url, attributes = "") {
  return '<video playsinline preload="metadata" ' + attributes + ' src="' + url + '"></video>';
}

function icon(path) {
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
}

const personIcon = icon("M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2");
const sceneIcon = icon("M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6 M15 8h.01");
const audioNoteIcon = icon("M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z");

function referenceTiles(plan, shot, e, overrides, { videos = [], audios = [], continuityNodes = [], warnContinuity = false, expanded = false } = {}) {
  const refs = references(plan, shot, overrides);
  const thumbs = refs.map((ref, index) => {
    const label = `${ref.type}参考 · ${ref.name}`;
    return `<button type="button" class="sc-ref-thumb ${ref.type === "角色" ? "sc-people" : "sc-place"}" data-sc-ref="${index}" title="${e(label)}" aria-label="${e(label)}">${ref.image ? `<img alt="${e(ref.name)}" src="${e(ref.image)}">` : (ref.type === "角色" ? personIcon : sceneIcon)}</button>`;
  });
  for (const node of continuityNodes) {
    const src = node?.asset?.dataUrl || node?.asset?.url || "";
    const label = warnContinuity ? "上一镜尾帧（终审建议断开）" : "上一镜尾帧（点击定位）";
    thumbs.push(`<button type="button" class="sc-ref-thumb is-continuity${warnContinuity ? " is-warned" : ""}" data-sc-select-continuity="${e(node.id)}" title="${e(label)}" aria-label="${e(label)}">${src ? `<img alt="上一镜尾帧" src="${e(src)}">` : sceneIcon}<span class="sc-ref-badge">${warnContinuity ? "!" : "尾"}</span></button>`);
  }
  videos.forEach((asset, i) => {
    const title = `视频${i + 1} · ${asset.name}`;
    const poster = asset.poster?.dataUrl;
    thumbs.push(`<button type="button" class="sc-ref-thumb sc-video-thumb" data-sc-preview-video="${i}" title="${e(title)}" aria-label="预览${e(title)}">
      ${poster ? `<img alt="" src="${e(poster)}">` : ""}<span class="sc-video-number">${i + 1}</span>
      <span class="sc-ref-play" aria-hidden="true">▶</span><span class="sc-ref-badge">${Number(asset.durationSeconds).toFixed(1)}s</span>
    </button>`);
  });
  audios.forEach((asset, i) => {
    const num = Number(asset.audioIndex) || (i + 1);
    const title = `音频${num} · ${asset.name}`;
    thumbs.push(`<button type="button" class="sc-ref-thumb is-audio sc-audio-thumb" data-sc-preview-audio="${i}" title="${e(title)}" aria-label="预览${e(title)}">
      ${audioNoteIcon}<span class="sc-video-number">♪${num}</span><span class="sc-ref-badge">${Number(asset.durationSeconds || 0).toFixed(1)}s</span>
    </button>`);
  });
  thumbs.push(`<button type="button" class="sc-ref-add" data-sc-upload-video title="上传参考视频并连接到本镜">＋ 参考视频</button>
    <button type="button" class="sc-ref-add" data-sc-upload-audio title="上传参考音频并连接到本镜">＋ 参考音频</button>
    <button type="button" class="sc-ref-add" data-nav-assets title="引用画布中的图片、音频、参考视频或已采用的成片">画布参考</button>`);
  const totalVoices = refs.reduce((sum, ref) => sum + (Number(ref.audioCount) || 0), 0);
  if (totalVoices > 0) {
    thumbs.push(`<button type="button" class="sc-ref-thumb is-audio" data-sc-pick-voice title="已绑定 ${totalVoices} 段参考音色，点击调整" aria-label="调整参考音色">${audioNoteIcon}</button>`);
  }
  thumbs.push(`<button type="button" class="sc-ref-add" data-sc-pick-voice title="从资料库添加音色">+ 音色</button>`);
  thumbs.push(`<div class="sc-refs-tools">
    <button type="button" class="sc-refs-icon-btn" data-sc-presets="prompt" title="预设提示词" aria-label="预设提示词">${icon("M4 7h16M4 12h12M4 17h8")}</button>
    <button type="button" class="sc-refs-icon-btn" data-sc-expand title="${expanded ? "收起编辑器" : "展开编辑器"}" aria-label="${expanded ? "收起编辑器" : "展开编辑器"}" aria-expanded="${expanded ? "true" : "false"}">${icon("M14 3h7v7m0-7-8 8M10 21H3v-7m0 7 8-8")}</button>
  </div>`);
  return thumbs.join("");
}

const videoStatusLabels = { running: "生成中", capacity: "排队受限", error: "生成失败" };

function formatDurationShort(seconds) {
  if (seconds < 60) return seconds + "秒";
  const rest = seconds % 60;
  return Math.floor(seconds / 60) + "分" + (rest ? String(rest).padStart(2,"0") + "秒" : "");
}

function forecastGeneratingPercent(item) {
  const elapsed = item?.elapsedSeconds;
  const forecast = item?.forecastGenerateSeconds;
  if (!Number.isSafeInteger(elapsed) || elapsed < 0 || !Number.isSafeInteger(forecast) || forecast <= 0) return "";
  return String(Math.max(0, Math.min(99, Math.round((elapsed / forecast) * 100))));
}

function runningWavePercent(item) {
  const stage = String(item?.progressStage || "generating");
  const raw = stage === "downloading" ? item?.downloadPercent
    : item?.progressSource === "provider" ? item?.progressPercent : null;
  if (typeof raw === "number" || (typeof raw === "string" && raw.trim())) {
    const value = Number(raw);
    if (Number.isFinite(value)) return String(Math.max(0, Math.min(99, Math.round(value))));
  }
  return stage === "generating" ? forecastGeneratingPercent(item) : "";
}

export function runningBadgeText(item) {
  const stage = String(item?.progressStage || "generating");
  if (stage === "queued") {
    const {queueIndex,queueLength,estimatedRemainingSeconds,forecastQueueSeconds} = item;
    const details = [];
    if (queueLength > 0 && queueIndex > 0) details.push("队列 " + queueIndex + "/" + queueLength);
    else if (queueLength > 0 && queueIndex === 0) details.push("共 " + queueLength + " 个");
    const wait = estimatedRemainingSeconds ?? forecastQueueSeconds;
    if (Number.isSafeInteger(wait) && wait >= 0) details.push("预计 " + formatDurationShort(wait));
    return details.length ? "排队中 · " + details.join(" · ") : "排队中...";
  }
  if (stage === "preparing") return "准备素材...";
  if (stage === "uploading") {
    const {uploadedReferences,totalReferences} = item;
    return totalReferences > 0
      ? "上传参考图 " + Math.min(uploadedReferences ?? 0,totalReferences) + "/" + totalReferences + "..."
      : "上传参考图中...";
  }
  if (stage === "submitting") return "提交任务中...";
  const pct = runningWavePercent(item);
  if (stage === "downloading") return pct ? "下载成片中 " + pct + "%..." : "下载成片中...";
  const completed = Number(item?.completedCandidates) || 0;
  const expected = Number(item?.expectedCount) || 1;
  const prefix = expected > 1 && completed > 0 ? "生成中 " + completed + "/" + expected : "生成中";
  if (pct) return expected > 1 && completed > 0 ? prefix + " · " + pct + "%..." : "生成中 " + pct + "%...";
  const {estimatedRemainingSeconds:remaining,elapsedSeconds:elapsed,forecastGenerateSeconds:forecast} = item ?? {};
  if (remaining > 0) {
    const spent = elapsed > 0 ? " · 已 " + formatDurationShort(elapsed) : "";
    return prefix + spent + " · 预计剩 " + formatDurationShort(remaining);
  }
  if (elapsed > 0) return prefix + " · 已耗时 " + formatDurationShort(elapsed);
  if (forecast > 0) return prefix + " · 预计约 " + formatDurationShort(forecast);
  return prefix + "...";
}

function shotEmptyExcerpt(shot) {
  const beats = Array.isArray(shot?.beats) ? shot.beats : [];
  for (const beat of beats) {
    const line = Array.isArray(beat?.dialogue) ? beat.dialogue.find(d => String(d?.text || "").trim()) : null;
    if (line) {
      const spoken = `「${String(line.text).trim()}」`;
      const action = String(beat.visibleAction || "").trim();
      return action ? `${spoken} ${action}` : spoken;
    }
  }
  return String(shot?.storyPurpose || beats[0]?.visibleAction || shot?.shotId || "").trim();
}

function shotEmptyCardHtml(shot, readiness, e) {
  const firstBeat = shot?.beats?.[0] || {};
  const metaParts = [firstBeat.framing, firstBeat.camera].map(v => String(v || "").trim()).filter(Boolean).slice(0, 2);
  metaParts.push("待生成视频");
  const excerpt = shotEmptyExcerpt(shot);
  const refs = Number(readiness?.refImageCount) || 0;
  const refSuffix = refs > 0 ? ` · ${refs} 张参考图就绪` : "";
  let readyHtml = `<span class="sc-empty-ready is-pending">点击选镜编辑提示词${refSuffix}</span>`;
  if (readiness) {
    if (readiness.reviewed) readyHtml = `<span class="sc-empty-ready is-ready">✓ 提示词已终审${refSuffix}</span>`;
    else if (readiness.hasPrompt) readyHtml = `<span class="sc-empty-ready is-ready">✓ 提示词就绪${refSuffix}</span>`;
    else readyHtml = `<span class="sc-empty-ready is-pending">待起草提示词${refSuffix}</span>`;
  }
  return `<span class="sc-video-placeholder sc-video-empty">
    <span class="sc-empty-meta">${e(metaParts.join(" · "))}</span>
    <span class="sc-empty-copy">${e(excerpt)}</span>
    ${readyHtml}
  </span>`;
}

function shotStatusKind(item) {
  if (selectedShotVideoCandidate(item)) return "ready";
  if (item?.status === "running") return "running";
  if (item?.status === "error" || item?.status === "capacity") return "error";
  return "empty";
}

function filmstripHtml(shots, selectedId, getItem, e, getThumb = null) {
  return shots.map(s => {
    const item = getItem(s.shotId);
    const kind = shotStatusKind(item);
    const current = s.shotId === selectedId;
    const thumbUrl = typeof getThumb === "function" ? getThumb(s.shotId, item) : "";
    const thumb = thumbUrl
      ? `<img alt="" src="${e(thumbUrl)}">`
      : `<em>${e(s.shotId)}</em>`;
    return `<button type="button" class="sc-strip-chip is-${kind}" data-sc-jump="${e(s.shotId)}" aria-current="${current}" title="${e(s.shotId + " · " + shotTitle(s))}"><span class="sc-strip-thumb">${thumb}</span><span class="sc-strip-id">${e(s.shotId)}</span><i class="sc-strip-dot" aria-hidden="true"></i></button>`;
  }).join("");
}

function shortShotCaption(shot) {
  const raw = String(shot?.storyPurpose || shot?.beats?.[0]?.visibleAction || "").trim();
  if (!raw) return "";
  const clipped = raw.replace(/[。！？，、；：].*$/u, "").trim() || raw;
  return clipped.length > 14 ? clipped.slice(0, 14) + "…" : clipped;
}

const warnTriangleIcon = `<svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><path d="M12 9v4m0 4h.01"/></svg>`;
const copyMiniIcon = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

function cleanErrorCardReason(item) {
  const raw = String(item?.message || "").trim();
  if (!raw) return item?.status === "capacity" ? "服务器任务队列已满，请稍后重试" : "生成失败，请调整描述或素材后重试";
  const stripped = raw.replace(/^(?:LibTV|Lovart|Dreamina|即梦(?:官网)?|Seedance|MiniMax|Veo|GeminiOmni|MetaAI)\s*生成失败\s*[·:：]\s*/iu, "").trim();
  if (!stripped || /^FAILED$/iu.test(stripped)) return "远端任务生成失败，请调整描述或素材后重试";
  return stripped;
}

function shotErrorCardHtml(item, e) {
  const isCapacity = item?.status === "capacity";
  const heading = isCapacity ? "排队受限" : "生成失败";
  const reason = cleanErrorCardReason(item);
  return `<span class="sc-video-placeholder sc-video-error">
    <span class="sc-error-icon">${warnTriangleIcon}</span>
    <strong class="sc-error-title">${e(heading)}</strong>
    <span class="sc-error-reason">${e(reason)}</span>
  </span>`;
}

function card(shot, active, item, e, readiness = null, { formatVideoModel, getMeasured, historyCount = 0 } = {}) {
  const current = selectedShotVideoCandidate(item);
  const label = shotTitle(shot);
  const shortCaption = shortShotCaption(shot);
  const stateLabel = videoStatusLabels[item?.status];
  const loading = item?.status === "running";
  const errored = !current && (item?.status === "error" || item?.status === "capacity");
  const kind = shotStatusKind(item);
  const pct = loading ? runningWavePercent(item) : "";
  const cover = current
    ? clip(e(current.outputUrl) + (active ? "" : "#t=0.1"), (active ? "" : "muted ") + 'tabindex="-1" aria-hidden="true"')
    : loading
      ? `<span class="sc-video-placeholder sc-video-loading"><canvas class="sc-wave-canvas" data-sc-wave-canvas data-wave-progress="${pct}" aria-hidden="true"></canvas><span class="sc-loading-pill" data-sc-progress-pill>${e(runningBadgeText(item))}</span></span>`
      : errored
        ? shotErrorCardHtml(item, e)
        : shotEmptyCardHtml(shot, readiness, e);
  const title = loading ? item.message || "正在生成视频" : errored ? (item.message || "生成失败") : `${label} · ${shot.durationSeconds} 秒`;
  const durationBadge = Number.isFinite(Number(shot.durationSeconds)) ? ` · ${shot.durationSeconds}s` : "";
  const displayTaskId = String(item?.remoteTaskId || item?.taskId || "").trim();
  const recoverHtml = errored ? recoverButtonHtml(shot.shotId, item, e) : "";
  const errorFootHtml = errored && (displayTaskId || recoverHtml)
    ? `<div class="sc-error-foot">${displayTaskId ? `<button type="button" class="sc-error-taskid" data-sc-copy-task-id="${e(displayTaskId)}" title="点击复制 TaskID"><span>TaskID: ${e(displayTaskId)}</span>${copyMiniIcon}</button>` : ""}${recoverHtml ? `<div class="sc-error-actions">${recoverHtml}</div>` : ""}</div>`
    : "";
  const attrsSource = current || (loading ? item : null);
  const attrsItems = attrsSource
    ? videoAttributeItems(attrsSource, item?.result || null, {
        formatVideoModel,
        measured: current?.outputUrl && typeof getMeasured === "function" ? getMeasured(cleanVideoUrl(current.outputUrl)) : null
      })
    : [];
  const attrsHtml = current
    ? videoAttributesHtml(attrsItems, e, current.outputUrl)
    : (attrsItems.length ? videoAttributesHtml(attrsItems, e) : "");
  const hudHtml = attrsHtml
    ? `<span class="sc-frame-hud"${attrsItems.length ? "" : " hidden"}>${attrsHtml}</span>`
    : "";
  const historyButton = current || historyCount > 0
    ? `<button type="button" class="sc-replace-image sc-video-clock" data-sc-video-history="${e(shot.shotId)}" aria-label="节点历史" aria-haspopup="dialog" aria-expanded="false">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4v5h5M3.5 9a9 9 0 1 1 .2 7M12 7v5l3.5 2.5"/></svg>
      </button>` : "";
  return `<div class="sc-node-preview"><button class="sc-shot" type="button" data-sc-shot="${e(shot.shotId)}" aria-pressed="${active}" aria-busy="${loading}"${loading ? ' aria-description="正在生成视频"' : ""} title="${e(title)}">
      <span class="sc-video-head">
        <span class="sc-video-label"><i class="sc-shot-dot is-${kind}" aria-hidden="true"></i><strong>${e(shot.shotId)}</strong>${shortCaption ? `<span class="sc-video-title">${e(shortCaption)}</span>` : ""}${durationBadge}${stateLabel && !loading ? " · " + stateLabel : ""}</span>
      </span>
      <span class="sc-cover">${cover}${hudHtml}</span>
    </button>${historyButton}${loading ? `<button type="button" class="sc-cancel-task" data-sc-cancel-shot="${e(shot.shotId)}">取消任务</button>` : ""}${errorFootHtml}${active && current ? shotPlayerControls() : ""}</div>`;
}

export function parseShotPromptBlocks(raw) {
  const text = String(raw || "").trim();
  if (!text) return [];
  const markerRe = /(?:^|(?<=[。！？；\n\r\s]))((?:在第\s*\d+(?:\.\d+)?\s*秒(?:的地方)?[，,、：:\s]*(?:切镜头[，,、：:\s]*)?)|(?:第\s*\d+(?:\.\d+)?\s*秒[，,、：:\s]*)|(?:收尾(?:时|画面)?[，,、：:\s]*)|(?:镜头\s*\d+[，,、：:\s]*))/gu;
  const blocks = [];
  let lastIndex = 0;
  let currentTag = "";
  let currentKind = "scene";
  let match;
  const pushSegment = (tag, kind, body) => {
    const clean = body.trim();
    if (!clean) return;
    blocks.push({ tag, kind, body: clean });
  };
  while ((match = markerRe.exec(text)) !== null) {
    const idx = match.index;
    const prefix = text.slice(lastIndex, idx);
    if (prefix.trim()) {
      pushSegment(currentTag || (blocks.length === 0 ? "环境" : "画面"), currentKind, prefix);
    }
    const token = match[1];
    const cutMatch = /在第\s*(\d+(?:\.\d+)?)\s*秒/u.exec(token);
    const secMatch = /第\s*(\d+(?:\.\d+)?)\s*秒/u.exec(token);
    const shotMatch = /镜头\s*(\d+)/u.exec(token);
    if (cutMatch) {
      currentTag = `${cutMatch[1]}s · 切镜`;
      currentKind = "cut";
    } else if (secMatch) {
      currentTag = `${secMatch[1]}s`;
      currentKind = "beat";
    } else if (/^收尾/u.test(token)) {
      currentTag = "收尾";
      currentKind = "outro";
    } else if (shotMatch) {
      currentTag = `镜头 ${shotMatch[1]}`;
      currentKind = "beat";
    }
    lastIndex = idx + token.length;
  }
  const tail = text.slice(lastIndex);
  if (tail.trim()) {
    pushSegment(currentTag || (blocks.length === 0 ? "提示词" : "画面"), currentKind, tail);
  }
  // If no timeline markers were found, split on explicit blank lines for clean readability.
  if (blocks.length <= 1 && /\n{2,}/u.test(text)) {
    return text.split(/\n{2,}/u).map((part, i) => ({
      tag: i === 0 ? "画面" : `段 ${i + 1}`,
      kind: i === 0 ? "scene" : "beat",
      body: part.trim()
    })).filter(b => b.body);
  }
  return blocks;
}

function formatPromptReaderBody(body, e) {
  // Split long beat bodies before inline audio/action sub-timestamps (e.g. "0.0至0.8秒", "3.4秒")
  const subParts = body.length > 120
    ? body.split(/(?<=[。！？；])\s*(?=\d+(?:\.\d+)?(?:[至到–—-]\d+(?:\.\d+)?)?秒)/u).filter(Boolean)
    : [body];
  return subParts.map((part, idx) => {
    let safe = e(part.trim());
    // Highlight inline timestamps gently
    safe = safe.replace(/(\d+(?:\.\d+)?(?:[至到–—-]\d+(?:\.\d+)?)?秒)/gu, '<span class="sc-inline-ts">$1</span>');
    // Highlight spoken dialogue quotes cleanly
    safe = safe.replace(/(“[^”]+”|「[^」]+」)/gu, '<mark class="sc-quote-hi">$1</mark>');
    const isCue = idx > 0 && /^\d+(?:\.\d+)?(?:[至到–—-]\d+(?:\.\d+)?)?秒/u.test(part.trim());
    return `<p class="sc-beat-p${isCue ? " is-cue" : ""}">${safe}</p>`;
  }).join("");
}

function renderPromptReaderHtml(text, e) {
  const blocks = parseShotPromptBlocks(text);
  if (!blocks.length) return "";
  return blocks.map(block => `<div class="sc-beat-card is-${block.kind}">
    <span class="sc-beat-tag">${e(block.tag)}</span>
    <div class="sc-beat-body">${formatPromptReaderBody(block.body, e)}</div>
  </div>`).join("");
}

function requestPreviewBodyHtml(request, e) {
  const req = request || {};
  const tags = Array.isArray(req.settingTags) && req.settingTags.length
    ? req.settingTags
    : String(req.settings || "").split(" · ").filter(Boolean);
  const assetItems = Array.isArray(req.assetItems)
    ? req.assetItems
    : (req.assets || []).map(line => ({ roleLabel: "素材", roleKind: "character", subjectName: String(line || ""), fileName: "", mediaType: "image", previewUrl: "", durationSeconds: 0 }));
  const promptText = String(req.prompt || "");
  const promptCount = promptText.trim().length;
  const assetCardsHtml = assetItems.length
    ? `<div class="sc-req-assets">${assetItems.map(item => {
        const thumb = item.previewUrl
          ? `<span class="sc-req-thumb"><img src="${e(item.previewUrl)}" alt=""></span>`
          : `<span class="sc-req-thumb is-${e(item.roleKind || "character")}">${item.mediaType === "audio" ? audioNoteIcon : item.roleKind === "scene" ? sceneIcon : personIcon}</span>`;
        const sub = ["audio","video"].includes(item.mediaType) && item.durationSeconds
          ? `${item.fileName ? item.fileName + " · " : ""}${Number(item.durationSeconds).toFixed(1)}s`
          : item.fileName;
        return `<div class="sc-req-asset">
          ${thumb}
          <div class="sc-req-asset-copy">
            <div class="sc-req-asset-head">
              <span class="sc-req-role is-${e(item.roleKind || "character")}">${e(item.roleLabel || "素材")}</span>
              <strong title="${e(item.subjectName)}">${e(item.subjectName)}</strong>
            </div>
            ${sub ? `<small title="${e(sub)}">${e(sub)}</small>` : ""}
          </div>
        </div>`;
      }).join("")}</div>`
    : `<p class="sc-req-empty">尚未绑定参考素材</p>`;
  const tagsHtml = tags.length
    ? `<div class="sc-req-meta">${tags.map((t, idx) => `<span class="sc-req-pill${idx === 0 ? " is-model" : ""}">${e(t)}</span>`).join("")}</div>`
    : "";
  return `<div class="sc-req-view">
    ${tagsHtml}
    <section class="sc-req-section">
      <div class="sc-req-sec-head">
        <h4>本镜参考素材</h4>
        <span class="sc-req-count">${assetItems.length} 项</span>
      </div>
      ${assetCardsHtml}
    </section>
    <section class="sc-req-section">
      <div class="sc-req-sec-head">
        <h4>视频提示词 ${promptCount ? `<span class="sc-req-count">${promptCount} 字</span>` : ""}</h4>
        ${promptText ? `<button type="button" class="sc-req-copy-btn" data-sc-copy-request-prompt>复制提示词</button>` : ""}
      </div>
      <div class="sc-req-prompt-box">
        <p class="sc-request-text">${e(promptText || "尚未填写")}</p>
      </div>
    </section>
  </div>`;
}

function recoverButtonHtml(shotId, item, e) {
  if (item?.status !== "error") return "";
  const projectLink = item.provider === "Lovart" && /^[a-zA-Z0-9_-]{1,160}$/.test(item.remoteProjectId || "")
    ? `<a class="sc-recover-btn" href="https://www.lovart.ai/canvas?projectId=${encodeURIComponent(item.remoteProjectId)}" target="_blank" rel="noopener noreferrer">查看 Lovart 原项目 ↗</a>`
    : item.provider === "Dreamina" && /^[a-zA-Z0-9._-]{1,160}$/.test(item.remoteTaskId || "")
      ? `<a class="sc-recover-btn" href="https://jimeng.jianying.com/ai-tool/home/" target="_blank" rel="noopener noreferrer">查看即梦官网 ↗</a>`
      : "";
  if (!item.taskId || !(item.provider === "LibTV" || projectLink)) return projectLink;
  const providerTitle = item.provider === "Dreamina" ? "即梦" : item.provider;
  return `<button type="button" class="sc-recover-btn" data-sc-recover="${e(shotId)}" data-task-id="${e(item.taskId)}" data-provider="${e(item.provider)}" title="从 ${e(providerTitle)} 查询本次任务的结果">↻ 重新获取结果</button>${projectLink}`;
}

function formatShortTimestamp(value) {
  const date = new Date(value || "");
  if (!value || Number.isNaN(date.getTime())) return "";
  const pad = n => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function videoHistoryEntries(item, history) {
  const current = comparisonSamples(item).filter(v=>v.adopted);
  return [...current, ...previousShotVideos(item, history)].map(v=>({
    ...v, current:!!(v.adopted || v.isSavedCurrent),
    blocked:v.blocked || (item?.status === "running" ? "当前镜头正在生成中" : ""),
    action:v.revision ? "换回此版" : "采用此版"
  }));
}

function cardDetails(shotId, item, e, active = false) {
  const current = selectedShotVideoCandidate(item);
  const status = current && item?.status !== "running" && videoStatusLabels[item?.status];
  const taskHtml = (active ? status : item?.status === "error" && current)
    ? `<small class="sc-task">${e(item.message || status || videoStatusLabels.error)}${recoverButtonHtml(shotId, item, e)}</small>`
    : "";
  return taskHtml;
}

export function storyboardCanvasHtml(plan, selected, getItem, e, { getReadiness, getHistory, formatVideoModel } = {}) {
  const shots = plan.shotPlan;
  const activeShot = shots.find(s => s.shotId === selected) || shots[0];
  const readyCount = shots.filter(s => Boolean(selectedShotVideoCandidate(getItem(s.shotId)))).length;
  const totalSeconds = shots.reduce((n, s) => n + (Number(s.durationSeconds) || 0), 0);
  const readinessFor = id => (typeof getReadiness === "function" ? getReadiness(id) : null);
  const historyFor = id => (typeof getHistory === "function" ? getHistory(id) : null);
  const metaOpts = { formatVideoModel };
  return `<section class="sc-board" aria-label="分镜画布">
    <header class="sc-head">
      <div class="sc-heading"><button class="sc-back" type="button" data-sc-back aria-label="返回分场" title="返回分场">←</button>
        <span class="sc-head-sep" aria-hidden="true"></span>
        <div><h1 tabindex="-1">${e(plan.title || "分镜画布")}</h1><p data-sc-summary>${readyCount}/${shots.length} 镜 · ${totalSeconds}s</p></div></div>
      <div class="sc-mode-switch" role="group" aria-label="工作模式">
        <button type="button" class="sc-mode-btn" data-sc-mode-canvas aria-pressed="true">画布</button>
        <button type="button" class="sc-mode-btn" data-sc-edit aria-pressed="false">剪辑</button>
      </div>
      <div class="sc-actions"><button type="button" data-sc-credits aria-haspopup="dialog" aria-expanded="false"><span class="sc-account-dot" data-account-dot aria-hidden="true"></span><span data-account-label>连接账号</span><span class="sc-credit-price" data-account-balance hidden></span><i class="sc-model-caret" aria-hidden="true"></i></button><span class="sc-save-state" role="status" aria-live="polite"></span><button type="button" data-sc-retry hidden>重试保存</button><span class="sc-head-sep" aria-hidden="true"></span><button type="button" data-sc-model title="模型设置">模型</button><button type="button" data-sc-play>▶ 连播</button></div>
    </header>
    ${canvasNavigationHtml()}
    <div class="sc-viewport" tabindex="0" aria-label="镜头画布，空白处左键拖动框选，中键拖动平移，右键单击整理，方向键切镜">
      <div class="sc-world"><svg class="sc-lines" aria-hidden="true"></svg><svg class="sc-input-lines sc-lines" aria-hidden="true"></svg><div class="sc-materials"></div>${shots.map((s,i) => `<div class="sc-column" data-sc-column="${e(s.shotId)}">${card(s,s.shotId === selected,getItem(s.shotId),e,readinessFor(s.shotId),{...metaOpts, historyCount: previousShotVideos(getItem(s.shotId), historyFor(s.shotId)).length})}
        <button type="button" class="sc-port sc-in" aria-label="给 ${e(s.shotId)} 添加输入" data-input="${e(s.shotId)}"></button>
        <div data-sc-card-details>${cardDetails(s.shotId, getItem(s.shotId), e, s.shotId === selected)}</div></div>${i < shots.length - 1 ? `<div class="sc-link"><button type="button" data-sc-cut="${i}">看衔接</button></div>` : ""}`).join("")}</div>
      ${mediaToolbarHtml()}
      <svg class="sc-cut-trail" aria-hidden="true"><polyline></polyline></svg>
      <div class="sc-add-menu" hidden><button type="button" data-new-material="text">≡　文字节点</button><button type="button" data-new-material="image">▧　图片节点</button><button type="button" data-new-material="referenceAudio">♪　音频节点</button><button type="button" data-sc-upload-video>▶　上传参考视频</button><button type="button" data-sc-upload-audio>♫　上传参考音频</button></div>
      <input type="file" hidden multiple data-sc-video-files accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm">
      <input type="file" hidden multiple data-sc-audio-files accept="audio/mpeg,audio/mp4,audio/wav,audio/x-wav,audio/ogg,audio/flac,.mp3,.m4a,.wav,.ogg,.flac">
      <div class="sc-pick-notice" role="status" hidden>点击画布上的文字、图片、音频或参考视频以引用 <kbd>Esc</kbd></div>
      <section class="sc-material-editor" hidden aria-label="节点编辑器"></section>
    <section class="sc-inspector" data-active-tab="prompt" aria-label="当前镜头制作">
      <div class="sc-refs">${referenceTiles(plan, activeShot, e, [])}</div>
      <header class="sc-inspector-head">
        <div class="sc-inspector-title" hidden>
          <strong data-sc-insp-id>${e(activeShot?.shotId || "")}</strong>
          <span data-sc-insp-title>${e(activeShot ? shotTitle(activeShot) : "")}</span>
          <small data-sc-insp-dur>${activeShot?.durationSeconds ? `${activeShot.durationSeconds}s` : ""}</small>
        </div>
        <div class="sc-capsule-left">
          <button type="button" class="sc-camera-button" data-sc-camera>AI 选机位</button>
          <div class="sc-capsule-actions" data-sc-capsule-actions></div>
        </div>
        <div class="sc-capsule-right">
          <nav class="sc-detail-tabs" aria-label="本镜详情">
            <button type="button" data-sc-tab="prompt" aria-pressed="true">提示词</button>
            <button type="button" data-sc-tab="beats" data-sc-framing aria-pressed="false">节拍</button>
            <button type="button" data-sc-tab="results" aria-pressed="false">样片<em class="sc-tab-count" data-sc-takes-count hidden></em></button>
            <button type="button" data-sc-tab="request" aria-pressed="false">请求</button>
          </nav>
          <span class="sc-capsule-sep" aria-hidden="true"></span>
          <div class="sc-corner">
            <button type="button" title="收起面板" aria-label="收起面板" data-sc-close-inspector>×</button>
          </div>
        </div>
      </header>
      <div class="sc-review-slot" data-sc-review-slot></div>
      <div class="sc-composer">
        <div class="sc-read" data-sc-read hidden></div>
        <div data-sc-editor></div>
      </div>
    </section>
    </div>
    <nav class="sc-filmstrip" aria-label="镜头快速跳转">${filmstripHtml(shots, selected, getItem, e)}</nav>
    <div class="sc-layout-preview" role="group" aria-label="整理画布" hidden>
      <span role="status">是否保留此次整理结果？</span>
      <button type="button" data-sc-revert-layout>还原</button><button type="button" data-sc-keep-layout>保留</button>
    </div>
    <section class="te-workspace" hidden aria-label="剪辑工作台"></section>
    <dialog class="sc-dialog" aria-label="分镜预览"><header><strong></strong><button type="button" data-sc-close aria-label="关闭">×</button></header><div data-sc-body></div></dialog>
    </section>`;
}

export function mountStoryboardCanvas(root, { plan, view, getItem, getReadiness, getPromptActivity, cancelShotVideo, escape: e, select, renderResult, use, restore, getHistory, formatVideoModel, reference, getOverrides, requestPreview, materialTools, dropVideoFiles, reportVideoDropError, recoverShotVideo, timelineEditor, changed = () => {} }) {
  const find = s => root.querySelector(s);
  const viewport = find(".sc-viewport"), world = find(".sc-world"), dialog = find("dialog"), timelineHost = find(".te-workspace");
  const layoutBar = find(".sc-layout-preview");
  const shots = plan.shotPlan;
  const selected = () => shots.find(s => s.shotId === view.shotId);
  const columns = new Map([...world.querySelectorAll("[data-sc-column]")].map(el => [el.dataset.scColumn, el]));
  let material, navigation, groups, nodeDrop, mediaToolbar, timelineInstance = null;
  let previewVideo = null;
  let previewMuted = false, resumeAfterDialog = false;
  let closeVideoHistory, releaseReferencePreview;
  let modalShot = "", lastFocus, drag, dialogKind = "";
  const videoMetaCache = new Map();
  const videoMetaEntries = new Map();
  function getMeasuredVideoMeta(url) {
    return videoMetaCache.get(cleanVideoUrl(url)) || null;
  }
  function refreshVideoAttrsForUrl(cleanUrl) {
    if (!cleanUrl) return;
    const measured = videoMetaCache.get(cleanUrl) || null;
    for (const el of world.querySelectorAll("[data-sc-video-attrs]")) {
      if (el.dataset.scVideoUrl !== cleanUrl) continue;
      const entry = videoMetaEntries.get(cleanUrl);
      const items = videoAttributeItems(entry?.video || {}, entry?.result || null, {
        formatVideoModel,
        measured
      });
      const body = items.map(it => `<span class="sc-video-attr is-${it.kind}">${e(it.text)}</span>`).join("");
      if (el.innerHTML !== body) el.innerHTML = body;
      el.hidden = !items.length;
      const hud = el.closest(".sc-frame-hud");
      if (hud) hud.hidden = !items.length;
    }
    mediaToolbar?.dock();
  }
  function registerVideoMeta(url, video, result) {
    const clean = cleanVideoUrl(url);
    if (!clean) return;
    videoMetaEntries.set(clean, { video, result });
    let entry = videoMetaCache.get(clean);
    if (!entry) {
      entry = { width: 0, height: 0, duration: 0, sizeBytes: 0, sizeRequested: false };
      videoMetaCache.set(clean, entry);
    }
    if (Number(video?.sizeBytes) > 0 && !entry.sizeBytes) {
      entry.sizeBytes = Number(video.sizeBytes);
      entry.sizeRequested = true;
    }
    if (!entry.sizeBytes && !entry.sizeRequested && typeof fetch === "function") {
      entry.sizeRequested = true;
      fetch(clean, { method: "HEAD" }).then(res => {
        if (!res?.ok || !root.isConnected) return;
        const len = Number(res.headers?.get?.("content-length"));
        if (Number.isFinite(len) && len > 0) {
          entry.sizeBytes = len;
          refreshVideoAttrsForUrl(clean);
        }
      }).catch(() => {});
    }
  }
  const metaOpts = { formatVideoModel, getMeasured: getMeasuredVideoMeta };
  function transform() {
    const portDiameter = Math.min(24, Math.max(16, 16 + 8 * (view.scale - .25) / .75));
    world.style.setProperty("--sc-port-scale", portDiameter / (24 * view.scale));
    world.style.setProperty("--sc-cut-width", (6 / view.scale) + "px");
    world.style.setProperty("--sc-label-scale", 1 / Math.max(.25, view.scale));
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    material?.dock();
    mediaToolbar?.dock();
    dockVideo();
    mediaToolbar?.dock();
    navigation?.update();
    find("output").textContent = Math.round(view.scale * 100) + "%";
  }
  const offsets = view.offsets ||= new Map();
  function shotOffset(id) {
    const offset = offsets.get(id), delta = view.layoutPreview?.shots.get(id);
    if (!delta) return offset;
    return {x:(offset?.x || 0) + delta.x, y:(offset?.y || 0) + delta.y};
  }
  const links = [...world.querySelectorAll(".sc-link")];
  const drawSequenceWires = createWireRenderer(find(".sc-lines"));
  function position(id) {
    const col = columns.get(id), offset = shotOffset(id);
    return { x: col.offsetLeft + (offset?.x || 0), y: col.offsetTop + (offset?.y || 0), width: col.offsetWidth, height: col.offsetHeight };
  }
  let loadedLayout;
  function restoreCompactPositions() {
    if (!loadedLayout) return;
    const {centers, arranged, anchor} = loadedLayout;
    if (arranged) {
      for (const [id, point] of centers) {
        const n = material.nodes.get(id), box = n ? material.box(n) : position(id);
        const dx = point.x * 3.5 - box.x - box.width / 2, dy = point.y * 5 - box.y - box.height / 2;
        if (n) { n.dx = (n.dx || 0) + dx; n.dy = (n.dy || 0) + dy; }
        else { const o = offsets.get(id); offsets.set(id, {x:(o?.x || 0) + dx, y:(o?.y || 0) + dy}); }
      }
    }
    if (anchor) {
      const n = material.nodes.get(anchor.id), b = n ? material.box(n) : position(anchor.id);
      view.x = anchor.x + (view.viewportWidth || viewport.clientWidth) / 2 - (b.x + b.width / 2) * view.scale;
      view.y = anchor.y + (view.viewportHeight || viewport.clientHeight) / 2 - (b.y + b.height / 2) * view.scale;
      transform();
    }
  }
  function mediaResized() {
    restoreCompactPositions();
    arrange();
  }
  const measuredVideos = new Map();
  function sizeVideo(column, candidate) {
    const video = column.querySelector(".sc-cover video");
    const declared = candidate?.aspectRatio || plan.productionStrategy?.targetAspectRatio || "16:9";
    const [w, h] = String(declared).split(":").map(Number);
    const url = candidate?.outputUrl;
    if (url && video?.videoWidth) measuredVideos.set(url, mediaNodeSize(video.videoWidth, video.videoHeight));
    const size = measuredVideos.get(url) || mediaNodeSize(w, h);
    column.style.width = size.width + "px";
    column.style.setProperty("--sc-video-height", size.height + "px");
  }
  const videoThumbCache = new Map();
  function captureVideoThumb(url, video) {
    if (!url || !video?.videoWidth || !video?.videoHeight || videoThumbCache.has(url)) return;
    try {
      const c = document.createElement("canvas");
      c.width = 56;
      c.height = 36;
      const ctx = c.getContext?.("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, 56, 36);
      videoThumbCache.set(url, c.toDataURL("image/jpeg", 0.72));
      updateFilmstrip();
    } catch { /* ignore tainted/unavailable canvas */ }
  }
  function filmstripThumbFor(shotId, item) {
    const candidate = selectedShotVideoCandidate(item);
    if (candidate?.outputUrl && videoThumbCache.has(candidate.outputUrl)) return videoThumbCache.get(candidate.outputUrl);
    if (candidate?.outputUrl) {
      const shot = shots.find(s => s.shotId === shotId);
      const refThumb = shot ? references(plan, shot, getOverrides(shotId)).find(r => r.image)?.image : "";
      if (refThumb) return refThumb;
    }
    return "";
  }
  for (const [id, column] of columns) sizeVideo(column, selectedShotVideoCandidate(getItem(id)));
  world.addEventListener("loadedmetadata", event => {
    const column = event.target.closest(".sc-column");
    if (!column || event.target.tagName !== "VIDEO") return;
    const video = event.target;
    const cleanUrl = cleanVideoUrl(video.getAttribute("src"));
    if (cleanUrl && video.videoWidth) {
      let entry = videoMetaCache.get(cleanUrl);
      if (!entry) {
        entry = { width: 0, height: 0, duration: 0, sizeBytes: 0, sizeRequested: false };
        videoMetaCache.set(cleanUrl, entry);
      }
      entry.width = video.videoWidth;
      entry.height = video.videoHeight;
      if (Number.isFinite(video.duration) && video.duration > 0) entry.duration = video.duration;
      refreshVideoAttrsForUrl(cleanUrl);
    }
    sizeVideo(column, selectedShotVideoCandidate(getItem(column.dataset.scColumn)));
    mediaResized();
  }, true);
  world.addEventListener("loadeddata", event => {
    const column = event.target.closest(".sc-column");
    if (!column || event.target.tagName !== "VIDEO") return;
    const candidate = selectedShotVideoCandidate(getItem(column.dataset.scColumn));
    if (candidate?.outputUrl) captureVideoThumb(candidate.outputUrl, event.target);
  }, true);
  function columnBottom(id) {
    const b = position(id);
    const details = columns.get(id)?.querySelector("[data-sc-card-details]");
    return b.y + b.height + (details?.offsetHeight || 0);
  }
  function columnBounds(id) {
    const b = position(id);
    return { ...b, height: Math.max(b.height, columnBottom(id) - b.y) };
  }
  function columnDetailsRect(id) {
    const col = columns.get(id);
    const details = col?.querySelector("[data-sc-card-details]");
    if (!col || !details) return null;
    const b = position(id);
    const h = details.offsetHeight;
    if (h <= 0) return null;
    return { x: b.x, y: b.y + b.height, width: b.width, height: h };
  }
  function arrange() {
    for (const [id, col] of columns) {
      const offset = shotOffset(id);
      col.style.transform = offset ? `translate(${offset.x}px,${offset.y}px)` : "";
    }
    const selectedVideo = !view.materialId && !view.deselected ? view.shotId : null;
    drawSequenceWires(links.map((link,i) => {
      const a = position(shots[i].shotId), b = position(shots[i+1].shotId);
      const isActive = shots[i].shotId === selectedVideo || shots[i+1].shotId === selectedVideo;
      const x1 = a.x + a.width, y1 = a.y + a.height/2, x2 = b.x, y2 = b.y + b.height/2;
      if (shots[i+1].shotId === view.shotId) {
        const materialFloor = Math.max(0,...material.boxes(view.shotId).map(p=>p.y+p.height));
        const lane = Math.max(columnBottom(shots[i].shotId), columnBottom(shots[i+1].shotId), materialFloor)+74;
        const from = a.x+a.width*.75, to = b.x+b.width*.75;
        link.style.transform = `translate(${(from+to)/2-link.offsetLeft-link.offsetWidth/2}px,${lane-link.offsetTop-link.offsetHeight/2}px)`;
        return {key:i, flowing:false, className:"sc-sequence-wire" + (isActive ? " is-active" : ""), d:sequenceWirePath(a, b, {from, to, lane})};
      }
      link.style.transform = `translate(${(x1+x2)/2-link.offsetLeft-link.offsetWidth/2}px,${(y1+y2)/2-link.offsetTop-link.offsetHeight/2}px)`;
      return {key:i, flowing:false, className:"sc-sequence-wire" + (isActive ? " is-active" : ""), d:sequenceWirePath(a, b)};
    }));
    material?.layout();
  }
  const particleWaves = createParticleWaveManager(root);
  const filmstrip = find(".sc-filmstrip");
  const readinessFor = id => (typeof getReadiness === "function" ? getReadiness(id) : null);
  function updateFilmstrip() {
    if (!filmstrip) return;
    const activeId = !view.deselected && !view.materialId ? view.shotId : "";
    const html = filmstripHtml(shots, activeId, getItem, e, filmstripThumbFor);
    if (filmstrip._markup !== html) {
      filmstrip.innerHTML = html;
      filmstrip._markup = html;
    }
    const summaryEl = find("[data-sc-summary]");
    if (summaryEl) {
      const readyCount = shots.filter(s => Boolean(selectedShotVideoCandidate(getItem(s.shotId)))).length;
      const totalSeconds = shots.reduce((n, s) => n + (Number(s.durationSeconds) || 0), 0);
      summaryEl.textContent = `${readyCount}/${shots.length} 镜 · ${totalSeconds}s`;
    }
    const takesBadge = find("[data-sc-takes-count]");
    if (takesBadge && view.shotId) {
      const count = comparisonSamples(getItem(view.shotId), getHistory(view.shotId)).length;
      takesBadge.textContent = count ? String(count) : "";
      takesBadge.hidden = !count;
    }
  }
  function updateInspectorHeader() {
    const shot = selected();
    if (!shot) return;
    const idEl = find("[data-sc-insp-id]");
    const titleEl = find("[data-sc-insp-title]");
    const durEl = find("[data-sc-insp-dur]");
    if (idEl) idEl.textContent = shot.shotId;
    if (titleEl) titleEl.textContent = shortShotCaption(shot) || shotTitle(shot);
    if (durEl) durEl.textContent = shot.durationSeconds ? `${shot.durationSeconds}s` : "";
    syncPromptMeta();
  }
  const REVIEW_SCAN_DIMENSIONS = [
    "参考图视觉对齐",
    "尾帧连线与空间承接",
    "台词卡点与画面文字",
    "动作连续与时长节奏",
    "角色边界与禁区",
    "纯画面可拍性"
  ];
  const DRAFT_SKELETON_HTML = `
    <div class="sc-draft-skeletons">
      <div class="sc-draft-card"><span class="sc-beat-tag">环境</span><i style="width:92%"></i><i style="width:74%"></i></div>
      <div class="sc-draft-card"><span class="sc-beat-tag">0s</span><i style="width:96%"></i><i style="width:88%"></i><i style="width:62%"></i></div>
      <div class="sc-draft-card is-cut"><span class="sc-beat-tag">切镜</span><i style="width:90%"></i><i style="width:78%"></i></div>
      <div class="sc-draft-card"><span class="sc-beat-tag">收尾</span><i style="width:82%"></i><i style="width:54%"></i></div>
    </div>
    <span class="sc-draft-shimmer"></span>`;
  const REDRAFT_VEIL_HTML = `<span class="sc-draft-shimmer"></span><span class="sc-prompt-fx-pill is-draft"><i></i>正在重新起草…</span>`;
  const REVIEW_SCAN_HTML = `<span class="sc-scan-grid"></span><span class="sc-scan-beam"></span>`;
  let promptRawEditing = false;
  let reviewScanTimer = 0;
  let reviewScanIndex = 0;
  let reviewFlashTimer = 0;
  const activityFor = id => (typeof getPromptActivity === "function" ? (getPromptActivity(id) || "idle") : "idle");

  function stopReviewScanTimer() {
    if (reviewScanTimer) { clearInterval(reviewScanTimer); reviewScanTimer = 0; }
  }
  function paintPromptStatusLine(activity) {
    const reviewEl = root.querySelector("[data-sc-review-pill]");
    if (!reviewEl) return;
    if (activity === "reviewing") {
      const dim = REVIEW_SCAN_DIMENSIONS[reviewScanIndex % REVIEW_SCAN_DIMENSIONS.length];
      reviewEl.textContent = `正在扫描 · ${dim}…`;
      reviewEl.className = "sc-prompt-review-state is-scanning";
      return;
    }
    if (activity === "drafting") {
      reviewEl.textContent = "✦ 正在按分镜起草提示词…";
      reviewEl.className = "sc-prompt-review-state is-drafting";
      return;
    }
    if (view.shotId) {
      const info = readinessFor(view.shotId);
      if (info?.reviewed) {
        reviewEl.textContent = "✓ 6 维终审通过";
        reviewEl.className = "sc-prompt-review-state is-ok";
      } else if (info?.hasPrompt) {
        reviewEl.textContent = "提示词就绪";
        reviewEl.className = "sc-prompt-review-state";
      } else {
        reviewEl.textContent = "";
        reviewEl.className = "sc-prompt-review-state";
      }
    }
  }
  function syncPromptReader() {
    const promptEl = root.querySelector("#shotVideoPromptPreview");
    const readerEl = root.querySelector("#shotVideoPromptReader");
    const viewportEl = root.querySelector("#shotVideoPromptViewport");
    const fxEl = root.querySelector("#shotVideoPromptFx");
    const toggleBtn = root.querySelector("[data-sc-toggle-prompt-edit]");
    const panelEl = root.querySelector(".shot-video-output-panel");
    if (!promptEl || !readerEl || !panelEl) return;
    const text = String(promptEl.value || "").trim();
    const activity = activityFor(view.shotId);
    if (viewportEl) viewportEl.dataset.promptActivity = activity;
    if (activity === "reviewing") {
      promptRawEditing = false;
      if (!reviewScanTimer) {
        reviewScanIndex = 0;
        reviewScanTimer = setInterval(() => {
          reviewScanIndex = (reviewScanIndex + 1) % REVIEW_SCAN_DIMENSIONS.length;
          paintPromptStatusLine("reviewing");
        }, 1500);
      }
    } else {
      stopReviewScanTimer();
    }
    if (fxEl) {
      const fxMarkup = activity === "reviewing"
        ? REVIEW_SCAN_HTML
        : activity === "drafting"
          ? (text ? REDRAFT_VEIL_HTML : DRAFT_SKELETON_HTML)
          : "";
      if (fxEl._markup !== fxMarkup) {
        fxEl.innerHTML = fxMarkup;
        fxEl._markup = fxMarkup;
      }
    }
    paintPromptStatusLine(activity);
    const busy = activity === "drafting" || activity === "reviewing";
    const editing = !busy && (promptRawEditing || !text || document.activeElement === promptEl);
    if (editing) {
      readerEl.classList.add("hidden");
      panelEl.classList.remove("is-reading-prompt");
      if (toggleBtn) {
        toggleBtn.hidden = !text;
        toggleBtn.textContent = "分段";
      }
      return;
    }
    if (text) {
      const html = renderPromptReaderHtml(text, e);
      if (readerEl._markup !== html) {
        readerEl.innerHTML = html;
        readerEl._markup = html;
      }
      readerEl.classList.remove("hidden");
    } else {
      readerEl.classList.add("hidden");
    }
    panelEl.classList.add("is-reading-prompt");
    if (toggleBtn) {
      toggleBtn.hidden = busy || !text;
      toggleBtn.textContent = "编辑";
    }
  }
  function flashPromptReviewDone() {
    const viewportEl = root.querySelector("#shotVideoPromptViewport");
    if (!viewportEl) return;
    if (reviewFlashTimer) clearTimeout(reviewFlashTimer);
    viewportEl.classList.remove("is-review-flash");
    void viewportEl.offsetWidth;
    viewportEl.classList.add("is-review-flash");
    reviewFlashTimer = setTimeout(() => {
      reviewFlashTimer = 0;
      viewportEl.classList.remove("is-review-flash");
    }, 800);
  }
  function enterPromptEdit() {
    if (activityFor(view.shotId) !== "idle") return;
    const promptEl = root.querySelector("#shotVideoPromptPreview");
    if (!promptEl) return;
    promptRawEditing = true;
    syncPromptReader();
    promptEl.focus();
  }
  function togglePromptEdit() {
    if (activityFor(view.shotId) !== "idle") return;
    if (promptRawEditing) {
      promptRawEditing = false;
      syncPromptReader();
    } else {
      enterPromptEdit();
    }
  }
  function syncPromptMeta() {
    const promptEl = root.querySelector("#shotVideoPromptPreview");
    const countEl = root.querySelector("[data-sc-char-count]");
    if (countEl) {
      const len = String(promptEl?.value || "").trim().length;
      countEl.textContent = len ? `${len} 字` : "";
    }
    syncPromptReader();
  }
  const editor = find(".sc-inspector");
  let continuityWarned = false;
  const outputPanel = root.querySelector(".shot-video-output-panel");
  const promptActionsEl = outputPanel?.querySelector(".sc-prompt-actions") || null;
  const finalReviewEl = outputPanel?.querySelector("#shotPromptFinalReviewPanel") || null;
  const capsuleActionsHost = find("[data-sc-capsule-actions]");
  const reviewSlotHost = find("[data-sc-review-slot]");
  const promptActionsAnchor = promptActionsEl?.nextSibling || null;
  const finalReviewAnchor = finalReviewEl?.nextSibling || null;
  if (promptActionsEl && capsuleActionsHost) capsuleActionsHost.append(promptActionsEl);
  if (finalReviewEl && reviewSlotHost) reviewSlotHost.append(finalReviewEl);
  function restoreDockedModalControls() {
    if (outputPanel && promptActionsEl && promptActionsEl.parentNode !== outputPanel) {
      outputPanel.insertBefore(promptActionsEl, promptActionsAnchor?.parentNode === outputPanel ? promptActionsAnchor : outputPanel.firstChild);
    }
    if (outputPanel && finalReviewEl && finalReviewEl.parentNode !== outputPanel) {
      outputPanel.insertBefore(finalReviewEl, finalReviewAnchor?.parentNode === outputPanel ? finalReviewAnchor : null);
    }
  }
  function syncSelection() {
    nodeDrop?.clear();
    const videoSelected = !view.materialId && !view.deselected;
    if (!videoSelected) closeVideoHistory?.();
    editor.hidden = !videoSelected;
    root.classList.toggle("sc-has-inspector", videoSelected);
    drawColumn(view.shotId);
    updateInspectorHeader();
    updateFilmstrip();
    dockVideo();
    navigation?.listItems();
  }
  material = mountMaterialNodes({root, plan, view, position, columnBounds, escape:e,
    redrawGraph:arrange, mediaResized, settingsChanged:changed,
    bindReferencePlayback(frame, video, box) {
      bindShotPlayer(frame, previewMuted, muted => { previewMuted = muted; });
      if (!dialog.open) setPreview(video);
      if (view.x === null || !viewport.clientWidth) return;
      // Keep the playback bar reachable even when selecting a partially visible node.
      const area = openCanvasMetrics();
      const scale = Math.max(.08, Math.min(view.scale, area.width / box.width, Math.max(80, area.height - 90) / box.height));
      const x = Math.max(area.left, Math.min(view.x + box.x * view.scale, area.left + area.width - box.width * scale));
      const y = Math.max(area.top, Math.min(view.y + box.y * view.scale, area.top + area.height - 90 - box.height * scale));
      view.x = x - box.x * scale;
      view.y = y - box.y * scale;
      view.scale = scale;
      transform();
    },
    selectionChanged: dirty => { syncSelection(); materialTools.imageTools.refreshCredits?.(); if (dirty) changed(); },
    sourceOrigin: id => {
      const column = columns.get(id);
      return {x:column.offsetLeft, y:column.offsetTop, height:column.offsetHeight};
    },
    references:shot=>references(plan,shot,getOverrides(shot.shotId)), selectShot:select,
    layoutChanged:()=>{mediaToolbar?.dock();dockVideo();mediaToolbar?.dock();navigation?.update();groups?.draw();},
    resizeLane:(id,width)=>{columns.get(id).style.marginLeft = width+"px";}, ...materialTools,
    inputsChanged: kind => {
      if (kind !== "text") updateReferences();
      materialTools.inputsChanged?.(kind);
    }});
  mediaToolbar = mountMediaToolbar({root,view,material,position,columns,popup,escape:e,
    removeSubtitles:materialTools.removeSubtitles,
    upscaleVideo:materialTools.upscaleVideo,
    startUpscaleVideo:materialTools.startUpscaleVideo,
    upscaleStatus:materialTools.upscaleStatus,
    cancelUpscaleVideo:materialTools.cancelUpscaleVideo,
    dismissUpscaleVideo:materialTools.dismissUpscaleVideo,
    adoptUpscaledVideo:materialTools.adoptUpscaledVideo,
    onWavesChanged: () => particleWaves.sync(),
    onUpscaleNotice: materialTools.onUpscaleNotice,
    imageTools:materialTools.imageTools,
    focus(node) {
      const box=material.box(node);
      view.scale=Math.max(.08,Math.min(view.scale,(viewport.clientWidth-48)/box.width,Math.max(90,viewport.clientHeight*.55)/box.height));
      view.x=viewport.clientWidth/2-(box.x+box.width/2)*view.scale;
      view.y=viewport.clientHeight*.42-(box.y+box.height/2)*view.scale;
      transform();changed();
    }
  });
  const shotBusy = id => getItem(id)?.status === "running"
    || Boolean(materialTools.shotLocked ? materialTools.shotLocked(id) : materialTools.locked?.(id));
  nodeDrop = mountCanvasNodeDrop({
    viewport,
    getTarget() {
      if (dialog.open || view.deselected) return null;
      const mat = material.selectedTarget();
      if (mat?.kind === "referenceVideo") return null;
      if (mat) {
        const matLocked = material.nodeLocked(mat.node);
        return { ...mat, disabledReason: matLocked ? "关联镜头正在生成视频，暂不可拖入素材。" : (mat.busy ? "当前节点正在处理中，请稍后再试。" : "") };
      }
      if (view.shotId && columns.has(view.shotId)) {
        return {
          kind: "video", shotId: view.shotId, title: "视频节点 · " + view.shotId,
          element: columns.get(view.shotId),
          disabledReason: shotBusy(view.shotId) ? "该镜头正在生成视频，暂不可拖入素材。" : ""
        };
      }
      return null;
    },
    onDrop(target, files) {
      if (target.kind === "image" || target.kind === "text" || target.kind === "referenceAudio") material.dropFile(target.node, files[0]);
      else if (target.kind === "video") dropVideoFiles?.(files);
    },
    onReject(target, message) {
      if (target.kind === "image" || target.kind === "text" || target.kind === "referenceAudio") material.reportError(target.node, message);
      else if (target.kind === "video") reportVideoDropError?.(message);
    }
  });
  function dockVideo() {
    if (editor.hidden || !columns.has(view.shotId) || !viewport.clientWidth) {
      editor.style.left = "";
      editor.style.top = "";
      return;
    }
    if (viewport.clientWidth <= 760) {
      editor.style.left = "";
      editor.style.top = "";
      return;
    }
    const box = position(view.shotId);
    const taskSpace = columns.get(view.shotId)?.querySelector(".sc-task")?.offsetHeight || 0;
    const dockBox = taskSpace ? { ...box, height: box.height + taskSpace + 12 } : box;
    dockNodeEditor(editor, dockBox, viewport, view, { topClearance: 84, viewportTop: 66, viewportBottom: 64 });
  }
  function openCanvasMetrics() {
    const wide = viewport.clientWidth > 760;
    const rightReserve = 16;
    const leftReserve = wide ? 64 : 16;
    const topReserve = 66;
    const bottomReserve = !editor.hidden
      ? Math.min(viewport.clientHeight * (wide ? 0.48 : 0.55), (editor.offsetHeight || 280) + 84)
      : 70;
    return {
      left: leftReserve,
      top: topReserve,
      width: Math.max(160, viewport.clientWidth - leftReserve - rightReserve),
      height: Math.max(120, viewport.clientHeight - topReserve - bottomReserve)
    };
  }
  function cameraHeight() {
    const m = openCanvasMetrics();
    return m.top * 2 + m.height;
  }

  function center(fit = false, extraBoxes = []) {
    if (!columns.has(view.shotId) || !viewport.clientWidth) return;
    const box = position(view.shotId);
    const taskSpace = columns.get(view.shotId).querySelector(".sc-task")?.offsetHeight || 0;
    const boxes = fit
      ? [...[...columns.keys()].map(id => {
          const p = position(id);
          return { ...p, height: Math.max(p.height, columnBottom(id) - p.y) };
        }), ...material.boxes(null)]
      : [box, ...extraBoxes];
    const left = Math.min(...boxes.map(p => p.x));
    const right = Math.max(...boxes.map(p => p.x + p.width));
    const top = Math.min(...boxes.map(p => p.y));
    const bottom = Math.max(box.y + box.height + (taskSpace ? taskSpace + 17 : 0), ...boxes.map(p => p.y + p.height));
    const open = fit
      ? { left: 64, top: 66, width: Math.max(160, viewport.clientWidth - 88), height: Math.max(120, viewport.clientHeight - 136) }
      : openCanvasMetrics();
    const fitScale = Math.min((open.width - 48) / Math.max(1, right - left), Math.max(40, open.height - 48) / Math.max(1, bottom - top));
    view.scale = Math.max(.08, Math.min(fit ? 1 : .78, fitScale));
    view.x = open.left + open.width / 2 - (left + right) / 2 * view.scale;
    view.y = open.top + open.height / 2 - (top + bottom) / 2 * view.scale;
    transform();
  }
  function zoom(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    const next = Math.max(0.08, Math.min(8, view.scale * factor));
    view.x = x - (x - view.x) * next / view.scale;
    view.y = y - (y - view.y) * next / view.scale;
    view.scale = next;
    transform();
  }
  function setPreview(video, replay = false, autoplay = true) {
    if (video === previewVideo && !(replay && video?.paused)) return;
    previewVideo?.pause();
    previewVideo = video;
    if (video && autoplay) playShotPreview(video);
  }
  function toggleVideoHistory(anchor,id) {
    const expanded = anchor.getAttribute("aria-expanded") === "true";
    closeVideoHistory?.();
    if (expanded) return;
    const entries = () => videoHistoryEntries(getItem(id),getHistory(id));
    const versions = entries();
    if (!versions.length) return;
    const {pop,close,show} = historyPanel(anchor,versions.length+" 版","当前视频、候选和历史版本");
    const adopt = async entry => {
      const fresh = entries().find(v=>v.key === entry.key && v.url === entry.url);
      if (!fresh || fresh.current || fresh.blocked) return;
      close();
      if (dialog.open && dialogKind === "video-history") dialog.close();
      if (fresh.revision) await restore(id,fresh.revision);
      else await use(id,fresh.index);
    };
    for (const entry of versions) {
      const {row,use:pick,expand} = historyRow();
      const url = cleanVideoUrl(entry.url);
      const thumb = document.createElement("video");
      thumb.muted = true;
      thumb.playsInline = true;
      thumb.preload = "metadata";
      thumb.src = url+"#t=0.1";
      pick.querySelector("img").replaceWith(thumb);
      const date = formatShortTimestamp(entry.generatedAt || entry.createdAt);
      const attrs = videoAttributeItems(entry,null,{formatVideoModel,includeDuration:true}).map(v=>v.text).join(" · ");
      pick.querySelector("span").textContent = date || entry.label;
      pick.title = [entry.label,attrs,entry.current ? "预览" : entry.blocked || entry.action].filter(Boolean).join(" · ");
      pick.disabled = !entry.current && !!entry.blocked;
      if (entry.current) pick.insertAdjacentHTML("beforeend","<em>当前</em>");
      const preview = () => {
        close();
        anchor.focus({preventScroll:true});
        popup(id+" · "+entry.label,`<div class="sc-history-film" data-sc-history-node="${e(entry.key)}" data-sc-history-shot="${e(id)}">
          <video playsinline src="${e(url)}"></video>${shotPlayerControls()}</div>
          <footer><span>${e([date,attrs].filter(Boolean).join(" · "))}</span>
          ${entry.current ? "当前" : entry.blocked ? e(entry.blocked) : `<button type="button" data-history-use>${entry.action}</button>`}</footer>`,"video-history");
        const frame = dialog.querySelector(".sc-history-film");
        bindShotPlayer(frame,previewMuted,muted=>{previewMuted=muted;});
        playShotPreview(frame.querySelector("video"));
        dialog.querySelector("[data-history-use]")?.addEventListener("click",()=>adopt(entry));
      };
      pick.onclick = entry.current ? preview : ()=>adopt(entry);
      expand.onclick = preview;
      pop.append(row);
    }
    closeVideoHistory = show();
  }
  function selectedPreview() {
    if (view.deselected || dialog.open) return null;
    if (view.materialId) return material?.referencePlayer() || null;
    return columns.get(view.shotId)?.querySelector(".sc-cover video") || null;
  }
  function drawColumn(id) {
    const column = columns.get(id);
    if (!column) return;
    const shot = shots.find(s => s.shotId === id);
    const active = id === view.shotId && !view.deselected && !view.materialId;
    const item = getItem(id);
    const history = getHistory(id);
    const current = selectedShotVideoCandidate(item);
    if (current?.outputUrl) registerVideoMeta(current.outputUrl, current, item.result);
    const loading = item?.status === "running" && !selectedShotVideoCandidate(item);
    const existingWave = column.querySelector("[data-sc-wave-canvas]");
    const cardMeta = { ...metaOpts, historyCount: previousShotVideos(item, history).length };
    if (loading && existingWave && !!column.querySelector("[data-sc-video-history]") === (cardMeta.historyCount > 0)) {
      // Update progress text & wave dataset in-place so the 3D particle loop never restarts on heartbeat.
      const shotBtn = column.querySelector(".sc-shot");
      if (shotBtn) {
        shotBtn.setAttribute("aria-pressed", String(active));
        shotBtn.title = item.message || "正在生成视频";
      }
      const pill = column.querySelector("[data-sc-progress-pill]");
      if (pill) pill.textContent = runningBadgeText(item);
      existingWave.dataset.waveProgress = runningWavePercent(item);
      column._markup = card(shot, active, item, e, readinessFor(id), cardMeta);
    } else {
      const markup = card(shot, active, item, e, readinessFor(id), cardMeta);
      if (column._markup !== markup) {
        if (column.querySelector('.sc-video-clock[aria-expanded="true"]')) closeVideoHistory?.();
        column.querySelector(".sc-node-preview").outerHTML = markup;
        sizeVideo(column, selectedShotVideoCandidate(item));
        bindShotPlayer(column.querySelector(".sc-node-preview"), previewMuted, muted => { previewMuted = muted; });
        mediaToolbar?.renderUpscaleBadges?.();
        column._markup = markup;
        particleWaves.sync();
      }
    }
    const details = cardDetails(id, item, e, active);
    if (column._details !== details) {
      const hadDetails = column._details !== undefined;
      column.querySelector("[data-sc-card-details]").innerHTML = details;
      column._details = details;
      if (hadDetails) {
        const detailsRect = columnDetailsRect(id);
        if (detailsRect) material?.evadeRect?.(detailsRect);
      }
      arrange();
    }
    updateFilmstrip();
    if (id === view.shotId) {
      setPreview(selectedPreview());
      mediaToolbar?.dock();
    }
  }
  let videoRefs = [], audioRefs = [], videoRefShot;
  function updateReferences() {
    const inputs = materialTools.nodeInputs(view.shotId);
    const extras = inputs.images.filter(i=>i.slotType);
    const overrides = getOverrides(view.shotId);
    const nextVideos = materialTools.referenceVideos(overrides, inputs.videos);
    const nextAudios = materialTools.referenceAudios
      ? materialTools.referenceAudios(view.shotId, overrides, inputs.audios || [])
      : (inputs.audios || []);
    if (videoRefShot === view.shotId && videoRefs.some((v, i) => v.id !== nextVideos[i]?.id)) {
      const prompt = find("#shotVideoPromptPreview")?.value || "";
      if (/@视频[1-9]/u.test(prompt)) materialTools.videoOrderChanged(view.shotId);
    }
    if (videoRefShot === view.shotId && audioRefs.some((a, i) => a.id !== nextAudios[i]?.id || a.audioIndex !== nextAudios[i]?.audioIndex)) {
      const prompt = find("#shotVideoPromptPreview")?.value || "";
      if (/(?:@音频|参考音频)[1-9]/u.test(prompt)) materialTools.audioOrderChanged?.(view.shotId);
    }
    videoRefs = nextVideos;
    audioRefs = nextAudios;
    videoRefShot = view.shotId;
    const continuityNodes = material?.continuityNodes ? material.continuityNodes(view.shotId) : [];
    const expanded = editor.classList.contains("sc-expanded");
    const tiles = referenceTiles(plan, selected(), e, [...extras,...overrides], {
      videos: videoRefs, audios: audioRefs, continuityNodes,
      warnContinuity: continuityWarned,
      expanded
    });
    const row = find(".sc-refs");
    if (tiles !== row._markup) { row.innerHTML = tiles; row._markup = tiles; }
  }
  function setContinuityWarning(warned) {
    const next = Boolean(warned);
    if (continuityWarned === next) return;
    continuityWarned = next;
    updateReferences();
  }
  function bindCopyRequestPrompt(container, promptText) {
    const copyBtn = container?.querySelector("[data-sc-copy-request-prompt]");
    if (!copyBtn) return;
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard?.writeText(promptText);
        copyBtn.textContent = "✓ 已复制";
        copyBtn.classList.add("is-copied");
        setTimeout(() => {
          if (!copyBtn.isConnected) return;
          copyBtn.textContent = "复制提示词";
          copyBtn.classList.remove("is-copied");
        }, 1500);
      } catch {}
    };
  }
  function inspector(tab = view.tab) {
    const normalized = tab === "checks" ? "beats" : tab || "prompt";
    const previousTab = view.tab;
    view.tab = normalized;
    if (normalized !== previousTab) changed();
    const shot = selected();
    if (!shot) return;
    editor.dataset.activeTab = normalized;
    updateInspectorHeader();
    root.querySelectorAll("[data-sc-tab]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.scTab === normalized)));
    const body = find("[data-sc-read]");
    body.hidden = normalized === "prompt";
    find("[data-sc-editor]").hidden = normalized !== "prompt";
    if (normalized === "beats") {
      body.innerHTML = `<h4>${e(shot.sourceSceneIds.join("、"))} · ${e(shot.emotionalTarget)}</h4><p>${e(shot.storyPurpose)}</p><ol class="beat-timeline">${shot.beats.map(b => beatRow(b,e)).join("")}</ol><h4>结束状态</h4><p>${e(shot.continuityOut)}</p><h4>验收条件</h4><ul>${shot.acceptanceCriteria.map(c => `<li>${e(c)}</li>`).join("")}</ul>`;
    }
    if (normalized === "results") body.innerHTML = renderResult(shot.shotId);
    if (normalized === "request") {
      const request = requestPreview(shot.shotId) || {};
      body.innerHTML = requestPreviewBodyHtml(request, e);
      bindCopyRequestPrompt(body, String(request.prompt || ""));
    }
  }
  function showShot(id, focus = false) {
    groups?.clear();
    closeVideoHistory?.();
    const old = view.shotId;
    view.shotId = id;
    material.close(true);
    if (old !== id) drawColumn(old);
    setPreview(selectedPreview(), true);
    material.stopPicking();
    updateReferences();
    inspector();
    material.render();
    arrange();
    if (focus) center();
    if (old !== id || focus) changed();
  }
  function popup(title, html, kind) {
    releaseReferencePreview?.();
    releaseReferencePreview = null;
    closeVideoHistory?.();
    if (!dialog.open) {
      lastFocus = document.activeElement;
      resumeAfterDialog = Boolean(previewVideo && !previewVideo.paused);
    }
    dialogKind = kind;
    modalShot = view.shotId;
    dialog.querySelector("header strong").textContent = title;
    find("[data-sc-body]").innerHTML = html;
    if (!dialog.open) dialog.showModal();
    setPreview(null);
  }
  function previewLayout() {
    if (view.layoutPreview || dialog.open) return;
    view.layoutPreview = {x:view.x,y:view.y,scale:view.scale, ...material.arrangement()};
    arrange(); center(true);
    layoutBar.hidden = false;
  }
  function endLayoutPreview(keep) {
    const preview = view.layoutPreview;
    if (!preview) return;
    if (keep) {
      // Fold only the automatic movement into the editable layout, including subsequent drags.
      for (const id of preview.shots.keys()) {
        const offset = shotOffset(id);
        if (offset.x || offset.y) offsets.set(id, offset);
        else offsets.delete(id);
      }
      for (const [id, delta] of preview.nodes) {
        const n = material.nodes.get(id);
        if (!n || n.removed) continue;
        n.dx = (n.dx || 0) + delta.x;
        n.dy = (n.dy || 0) + delta.y;
      }
    } else {
      Object.assign(view, {x:preview.x, y:preview.y, scale:preview.scale});
    }
    delete view.layoutPreview;
    if (layoutBar.contains(document.activeElement)) viewport.focus({preventScroll:true});
    layoutBar.hidden = true;
    arrange();
    transform();
    if (keep) changed();
  }
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    releaseReferencePreview?.();
    releaseReferencePreview = null;
    find("[data-sc-body]").replaceChildren();
    dialogKind = ""; modalShot = "";
    setPreview(selectedPreview(), false, resumeAfterDialog);
    if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  });
  function transition(index) {
    const a = shots[index], b = shots[index + 1];
    popup(`${a.shotId} → ${b.shotId} · 镜头衔接`, `<div class="sc-pair">${[[a, "上一镜结束", a.continuityOut], [b, "下一镜开始", b.transitionIn.description]].map(([s,label,detail],i) => {
      const v = selectedShotVideoCandidate(getItem(s.shotId));
      return `<section><div class="sc-pair-head">${e(s.shotId)} · ${label}</div>${v ? clip(e(v.outputUrl), 'controls data-cut="'+i+'"') : ""}<p>${e(detail)}</p></section>`;
    }).join("")}</div>${[a,b].every(s => selectedShotVideoCandidate(getItem(s.shotId))) ? '<footer><span>上一镜末两秒 → 下一镜前两秒</span><button type="button" data-sc-cut-play>▶ 播放衔接</button></footer>' : ""}`, "cut");
    dialog.querySelector('video[data-cut="0"]')?.addEventListener("loadedmetadata", event => {
      const v = event.currentTarget;
      if (Number.isFinite(v.duration)) v.currentTime = Math.max(0, v.duration - 2);
    }, {once:true});
  }
  async function playCut(button) {
    const [previous,next] = dialog.querySelectorAll("video");
    if (previous.readyState < 1 || next.readyState < 1) {
      dialog.querySelector("footer span").textContent = "正在读取视频，请稍后再播放。";
      return;
    }
    button.disabled = true;
    previous.currentTime = Math.max(0, previous.duration - 2);
    next.pause();
    next.currentTime = 0;
    const stopNext = () => {
      if (next.currentTime < Math.min(2,next.duration) && !next.ended) return;
      next.pause();
      next.removeEventListener("timeupdate",stopNext);
      button.disabled = false;
    };
    const failed = () => {
      button.disabled = false;
      if (button.isConnected) dialog.querySelector("footer span").textContent = "播放失败，请检查样片文件。";
    };
    previous.onended = () => {
      next.addEventListener("timeupdate",stopNext);
      next.play().catch(failed);
    };
    previous.play().catch(failed);
    previous.onpause = () => { if (!previous.ended) button.disabled = false; };
    next.onpause = () => { button.disabled = false; };
  }
  function playSequence() {
    const sequence = shots.map(s => ({ id:s.shotId, url:selectedShotVideoCandidate(getItem(s.shotId))?.outputUrl })).filter(s => s.url);
    if (!sequence.length) return;
    let i = 0;
    popup("分镜连播", '<p data-sc-now></p><video controls playsinline></video><p data-sc-error role="status"></p>', "play");
    const v = dialog.querySelector("video");
    const play = () => {
      find("[data-sc-now]").textContent = sequence[i].id + " · " + (i+1) + " / " + sequence.length;
      v.src = sequence[i].url;
      v.play().catch(() => { if (v.isConnected) find("[data-sc-error]").textContent = "请点播放键继续。"; });
    };
    v.addEventListener("ended", () => { if (++i < sequence.length) play(); });
    play();
  }
  const currentRefs = () => references(plan,selected(),[...materialTools.nodeInputs(view.shotId).images.filter(i=>i.slotType), ...getOverrides(view.shotId)]);
  function referenceDialog(index) {
    const r = currentRefs()[index];
    popup(r.type + "参考 · " + r.name, `${r.image ? `<img class="sc-ref-large" src="${e(r.image)}" alt="${e(r.name)}">` : ""}
      <p>${r.override ? e(r.override.name) + " · 仅用于 " + e(view.shotId) : r.image ? "当前使用分镜中已设定的参考图。" : "为这一镜选择参考图。"}</p>
      <footer>${r.override ? '<button type="button" data-sc-ref-action="reset">撤下本镜选图</button>' : ""}
        <button type="button" data-sc-ref-local>选择本镜用图</button><input type="file" accept="image/png,image/jpeg,image/webp" hidden data-sc-file></footer>
      ${r.type === "角色" ? `<div class="sc-ref-voice-row"><span>${e(r.audioLabel)}：${r.audioCount ? `${e(r.audioName || "已绑定")}（${r.audioCount} 段）` : "未配置"}</span><button type="button" data-sc-ref-action="library-audio">从资料库选音色</button></div>` : ""}
      <details><summary>管理共用参考图</summary><p>用于所有引用「${e(r.name)}」的镜头。</p><footer><button data-sc-ref-action="generate" type="button">生成共用图</button><button data-sc-ref-action="upload" type="button">上传共用图</button></footer></details>`, "ref");
    dialog.dataset.refIndex = String(index);
  }
  function updatePlayback() {
    find("[data-sc-play]").disabled = !shots.some(s => selectedShotVideoCandidate(getItem(s.shotId)));
  }
  // Presets come from the selected signed shot. Inserting one follows the same input path as typing.
  let presetEditor, presetValues;
  const isPresetLocked = panel => panel?.classList.contains("sc-material-editor")
    ? material.activeLocked()
    : Boolean(materialTools.shotLocked ? materialTools.shotLocked(view.shotId) : materialTools.locked?.(view.shotId));
  root.addEventListener("click",ev=>{
    const trigger=ev.target.closest("[data-sc-presets]");
    const panel=trigger?.closest(".sc-material-editor,.sc-inspector");
    if(!trigger || isPresetLocked(panel))return;
    const field=panel?.querySelector("textarea:not(:disabled)");
    if(!field)return;
    const shot=selected();
    const choices=trigger.dataset.scPresets==="camera"
      ? shot.beats.map(b=>[b.startSeconds+"–"+b.endSeconds+" 秒",[b.framing,b.camera].filter(Boolean).join(" · ")])
      : [["镜头意图",shot.storyPurpose],["画面构图",shot.beats[0]?.framing],["动作与节拍",shot.beats.map(b=>b.startSeconds+"–"+b.endSeconds+" 秒 · "+b.visibleAction).join("\n")],["结束状态",shot.continuityOut]];
    presetValues=choices.filter(([,value])=>value);
    presetEditor={field,start:field.selectionStart,end:field.selectionEnd};
    const presetTitle = trigger.textContent.trim() || trigger.getAttribute("aria-label") || trigger.title || "预设提示词";
    popup(presetTitle,`<div class="sc-presets">${presetValues.map(([label,value],i)=>`<button type="button" data-sc-insert="${i}"><strong>${e(label)}</strong><span>${e(value)}</span></button>`).join("") || "<p>这一镜暂未指定运镜。</p>"}</div>`,"presets");
  },true);
  function setTimelineOpen(open) {
    if (!timelineHost || !timelineEditor) return;
    const editBtn = find("[data-sc-edit]");
    const canvasBtn = find("[data-sc-mode-canvas]");
    if (open) {
      setPreview(null);
      if (!timelineInstance) {
        timelineInstance = mountTimelineEditor(timelineHost, {
          plan,
          context: timelineEditor.context,
          getAdoptedShots: timelineEditor.getAdoptedShots,
          jumpToCanvasShot: (shotId) => {
            setTimelineOpen(false);
            if (shotId && columns.has(shotId)) select(shotId, true);
          },
          onClose: () => setTimelineOpen(false),
          escape: e
        });
      }
      timelineInstance.open();
      editBtn?.setAttribute("aria-pressed", "true");
      canvasBtn?.setAttribute("aria-pressed", "false");
    } else {
      timelineInstance?.close();
      editBtn?.setAttribute("aria-pressed", "false");
      canvasBtn?.setAttribute("aria-pressed", "true");
    }
  }

  root.addEventListener("click", async ev => {
    if (ev.target.closest(".te-workspace")) return;
    const b = ev.target.closest("button");
    if (!b) return;

    const d = b.dataset;
    if (d.scRecover !== undefined) {
      if (!recoverShotVideo) return;
      const origText = b.textContent;
      b.disabled = true;
      b.textContent = "↻ 获取中…";
      try {
        await recoverShotVideo(d.scRecover, d.taskId, d.provider);
      } finally {
        if (b.isConnected) {
          b.disabled = false;
          b.textContent = origText;
        }
      }
      return;
    }
    if (d.scCopyTaskId !== undefined) {
      const idText = d.scCopyTaskId;
      try {
        await navigator.clipboard?.writeText(idText);
        const span = b.querySelector("span");
        if (span) {
          const orig = span.textContent;
          span.textContent = "✓ 已复制 TaskID";
          setTimeout(() => { if (span.isConnected) span.textContent = orig; }, 1400);
        }
      } catch {}
      return;
    }
    if (d.scCancelShot !== undefined) {
      if (!cancelShotVideo) return;
      const origText = b.textContent;
      b.disabled = true;
      b.textContent = "取消中…";
      try {
        await cancelShotVideo(d.scCancelShot);
      } finally {
        if (b.isConnected) {
          b.disabled = false;
          b.textContent = origText;
        }
      }
      return;
    }
    if (d.scJump !== undefined) {
      if (columns.has(d.scJump)) select(d.scJump, true);
      return;
    }
    if (d.scModeCanvas !== undefined) {
      setTimelineOpen(false);
      return;
    }
    if (d.scCloseInspector !== undefined) {
      material.close();
      return;
    }
    if (d.scUploadVideo !== undefined) {
      if (isPresetLocked(editor)) return reportVideoDropError?.("镜头正在生成，完成后可添加参考视频。");
      const input = find("[data-sc-video-files]");
      input.dataset.shotId = view.shotId;
      input.click();
      return;
    }
    if (d.scUploadAudio !== undefined) {
      if (isPresetLocked(editor)) return reportVideoDropError?.("镜头正在生成，完成后可添加参考音频。");
      const input = find("[data-sc-audio-files]");
      input.dataset.shotId = view.shotId;
      input.click();
      return;
    }
    if (d.scPreviewAudio !== undefined) {
      const index = Number(d.scPreviewAudio);
      const asset = audioRefs[index];
      if (!asset) return;
      const num = Number(asset.audioIndex) || (index + 1);
      const disabled = isPresetLocked(editor) ? " disabled" : "";
      const mentionDisabled = disabled || (activityFor(view.shotId) !== "idle" || find("#shotVideoPromptPreview").disabled ? " disabled" : "");
      const nodeBtn = asset.id && material.nodes.has(asset.id)
        ? `<button type="button" data-sc-focus-audio-node="${e(asset.id)}">定位节点</button>`
        : "";
      popup(`音频${num} · ${asset.name}`, `<audio controls preload="metadata" class="sc-ref-audio-player"></audio><p role="status" data-ref-playback-error></p>
        <footer><span>${Number(asset.durationSeconds || 0).toFixed(1)} 秒</span>
        ${nodeBtn}
        <button type="button" data-sc-unlink-audio${disabled}>移出本镜</button>
        <button type="button" data-sc-mention-audio${mentionDisabled}>插入 @音频${num}</button></footer>`, "reference-audio");
      const player = dialog.querySelector("audio");
      releaseReferencePreview = mountReferenceAudioPlayer(player, asset);
      player.dataset.assetId = asset.id;
      player.dataset.audioNumber = String(num);
      return;
    }
    if (d.scFocusAudioNode !== undefined) {
      const node = material.nodes.get(d.scFocusAudioNode);
      dialog.close();
      if (node) material.selectNode(node);
      return;
    }
    if (d.scUnlinkAudio !== undefined || d.scMentionAudio !== undefined) {
      const audioEl = dialog.querySelector("audio");
      const id = audioEl?.dataset.assetId;
      const num = Number(audioEl?.dataset.audioNumber) || 1;
      const index = audioRefs.findIndex(asset => asset.id === id);
      if (dialogKind !== "reference-audio" || modalShot !== view.shotId || index < 0 || isPresetLocked(editor)) return;
      dialog.close();
      if (d.scUnlinkAudio !== undefined) return materialTools.removeVideo(id);
      const field = find("#shotVideoPromptPreview");
      if (!field.disabled && activityFor(view.shotId) === "idle") {
        enterPromptEdit();
        field.setRangeText(`@音频${num} `, field.selectionStart, field.selectionEnd, "end");
        field.dispatchEvent(new Event("input", { bubbles: true }));
        lastFocus = field;
      }
      return;
    }
    if (d.scPreviewVideo !== undefined) {
      const index = Number(d.scPreviewVideo);
      const asset = videoRefs[index];
      if (!asset) return;
      const disabled = isPresetLocked(editor) ? " disabled" : "";
      const mentionDisabled = disabled || (activityFor(view.shotId) !== "idle" || find("#shotVideoPromptPreview").disabled ? " disabled" : "");
      popup(`视频${index + 1} · ${asset.name}`, `<video controls playsinline class="sc-ref-player"></video><p role="status" data-ref-playback-error></p>
        <footer><span>${Number(asset.durationSeconds).toFixed(1)} 秒</span>
        <button type="button" data-sc-unlink-video${disabled}>移出本镜</button>
        <button type="button" data-sc-mention-video${mentionDisabled}>插入 @视频${index + 1}</button></footer>`, "reference-video");
      const player = dialog.querySelector("video");
      releaseReferencePreview = mountReferencePlayer(player, asset);
      playShotPreview(player);
      player.dataset.assetId = asset.id;
      return;
    }
    if (d.scUnlinkVideo !== undefined || d.scMentionVideo !== undefined) {
      const id = dialog.querySelector("video")?.dataset.assetId;
      const index = videoRefs.findIndex(asset => asset.id === id);
      if (dialogKind !== "reference-video" || modalShot !== view.shotId || index < 0 || isPresetLocked(editor)) return;
      dialog.close();
      if (d.scUnlinkVideo !== undefined) return materialTools.removeVideo(id);
      const field = find("#shotVideoPromptPreview");
      if (!field.disabled && activityFor(view.shotId) === "idle") {
        enterPromptEdit();
        field.setRangeText(`@视频${index + 1} `, field.selectionStart, field.selectionEnd, "end");
        field.dispatchEvent(new Event("input", {bubbles:true}));
        lastFocus = field;
      }
      return;
    }
    if (d.scPickVoice !== undefined) {
      root.querySelector("#shotVideoLibraryAudioButton")?.click();
      return;
    }
    if (d.scInsertTailInline !== undefined) {
      root.querySelector("#shotVideoInsertTailFrame")?.click();
      return;
    }
    if (d.scTogglePromptEdit !== undefined) {
      togglePromptEdit();
      return;
    }
    if (d.scEdit !== undefined) {
      setTimelineOpen(timelineHost?.hidden !== false);
      return;
    }
    if(d.scInsert!==undefined && dialogKind==="presets"){
      const {field,start,end}=presetEditor;
      const panel=field?.closest(".sc-material-editor,.sc-inspector");
      if(field.isConnected && !field.disabled && !isPresetLocked(panel)){
        const value=presetValues[Number(d.scInsert)][1];
        field.setRangeText((start && field.value[start-1]!=="\n" ? "\n" : "")+value,start,end,"end");
        field.dispatchEvent(new Event("input",{bubbles:true}));
        if (panel?.classList.contains("sc-inspector")) {
          if (view.tab !== "prompt") inspector("prompt");
          syncPromptMeta();
        }
      }
      dialog.close();
      lastFocus = panel?.classList.contains("sc-inspector") && !promptRawEditing
        ? (root.querySelector("#shotVideoPromptReader") || viewport)
        : field;
    }
    if (d.scVideoHistory !== undefined) return toggleVideoHistory(b,d.scVideoHistory);
    if (d.scShot !== undefined) select(d.scShot, false);
    if (d.scTab) inspector(d.scTab);
    if (d.scFraming !== undefined) inspector("beats");

    if (d.scGroup) {
      const rows = currentRefs().map((ref, i) => ref.type === d.scGroup
        ? `<button class="sc-ref-option" type="button" data-sc-ref="${i}">${ref.image ? `<img alt="" src="${e(ref.image)}">` : ref.type === "角色" ? personIcon : sceneIcon}<span>${e(ref.name)}</span></button>` : "").join("");
      popup(`${view.shotId} · 选择${d.scGroup}参考`, `<div class="sc-ref-options">${rows}</div>`, "references");
    }
    if (d.scExpand !== undefined) {
      const expanded = find(".sc-inspector").classList.toggle("sc-expanded");
      b.setAttribute("aria-expanded", String(expanded));
      b.title = expanded ? "收起编辑器" : "展开编辑器";
      b.setAttribute("aria-label", b.title);
      dockVideo();
    }
    if (d.scZoom) zoom(d.scZoom === "1" ? 1.2 : 1/1.2);
    if (d.scArrange !== undefined) previewLayout();
    if (d.scKeepLayout !== undefined) endLayoutPreview(true);
    if (d.scRevertLayout !== undefined) endLayoutPreview(false);
    if (d.scFit !== undefined) center(true);
    if (d.scZoom || d.scFit !== undefined) changed();
    if (d.scClose !== undefined) dialog.close();
    if (d.scSelectContinuity !== undefined) {
      const node = material.nodes.get(d.scSelectContinuity);
      if (node) material.selectNode(node);
    }
    if (d.scRef !== undefined) referenceDialog(Number(d.scRef));
    if (d.scRefLocal !== undefined || d.scRefAction === "upload") {
      const fileInput = dialog.querySelector("[data-sc-file]");
      fileInput.dataset.action = d.scRefAction || "local";
      fileInput.click();
    } else if (d.scRefAction) {
      const r = currentRefs()[Number(dialog.dataset.refIndex)];
      dialog.close(); reference(r, d.scRefAction);
    }
    if (d.scCut !== undefined) transition(Number(d.scCut));
    if (d.scPlay !== undefined) playSequence();
    if (d.scCutPlay !== undefined) playCut(b);
    if (d.scCamera !== undefined) openCameraDialog({shot:plan.shotPlan.find(s=>s.shotId===view.shotId),view,material,position,
      imageTools:materialTools.imageTools,root,popup,escape:e});
    if (d.scPreview !== undefined) {
      const request = requestPreview(view.shotId) || {};
      popup(view.shotId + " · 生成请求", requestPreviewBodyHtml(request, e), "request");
      bindCopyRequestPrompt(dialog, String(request.prompt || ""));
    }
  });
  root.addEventListener("click", ev => {
    if (ev.target.closest("#shotVideoPromptReader")) enterPromptEdit();
  });
  root.addEventListener("keydown", ev => {
    if (ev.target.matches("#shotVideoPromptReader") && (ev.key === "Enter" || ev.key === " ")) {
      ev.preventDefault();
      enterPromptEdit();
    }
  });
  root.addEventListener("focusout", ev => {
    if (ev.target.matches("#shotVideoPromptPreview")) {
      promptRawEditing = false;
      syncPromptReader();
    }
  });
  root.addEventListener("input", ev => {
    if (ev.target.matches("#shotVideoPromptPreview")) syncPromptMeta();
  });
  root.addEventListener("change", ev => {
    if (ev.target.matches("[data-sc-audio-files]")) {
      const input = ev.target;
      const result = validateNodeDropFiles(input.files, "video");
      input.value = "";
      if (input.dataset.shotId !== view.shotId || isPresetLocked(editor)) return;
      if (!result.ok || result.files.some(file => !file.type.startsWith("audio/"))) {
        return reportVideoDropError?.("请选择 MP3、WAV、M4A、OGG 或 FLAC 参考音频。");
      }
      dropVideoFiles?.(result.files);
      return;
    }
    if (ev.target.matches("[data-sc-video-files]")) {
      const input = ev.target;
      const result = validateNodeDropFiles(input.files, "video");
      input.value = "";
      if (input.dataset.shotId !== view.shotId || isPresetLocked(editor)) return;
      if (!result.ok || result.files.some(file => !file.type.startsWith("video/"))) {
        return reportVideoDropError?.("请选择 MP4、MOV 或 WebM 参考视频。");
      }
      dropVideoFiles?.(result.files);
      return;
    }
    if (ev.target.matches("[data-sc-file]") && ev.target.files[0]) {
      const ref = currentRefs()[Number(dialog.dataset.refIndex)];
      const action = ev.target.dataset.action || "local";
      const file = ev.target.files[0];
      dialog.close();
      reference(ref, action, file);
    }
  });
  function moveTo(x,y) {
    const open = openCanvasMetrics();
    view.x = open.left + open.width / 2 - x * view.scale;
    view.y = open.top + open.height / 2 - y * view.scale;
    transform();changed();
  }
  function entries() {
    const inputs = [...material.nodes.values()].filter(n => !n.removed).map(n => ({
      id:n.id, home:n.home, kind:n.type === "text" ? "文字" : n.type === "referenceVideo" ? "视频" : n.type === "referenceAudio" ? "音频" : "图片",
      name:materialTitle(n), box:material.box(n), selected:view.materialId === n.id,
      image:n.type === "referenceVideo" ? n.asset.poster.dataUrl : n.type === "referenceAudio" ? "" : n.asset?.dataUrl || n.slotImage,
      audioUrl:n.type === "referenceAudio" ? (n.asset?.dataUrl || "") : "",
      assetKey:n.asset?.dataUrl
    }));
    return [...shots.map(s => {
      const url = selectedShotVideoCandidate(getItem(s.shotId))?.outputUrl;
      return {home:s.shotId, kind:"视频", name:shotTitle(s), box:position(s.shotId),
        videoUrl:url?.startsWith("/generated-videos/") ? url : "", videoPoster:videoThumbCache.get(url),
        selected:view.shotId===s.shotId && !view.deselected && !view.materialId};
    }), ...inputs];
  }
  async function useCanvasAsset(entry) {
    if (entry.id) return material.useAsset(entry.id);
    const target = view.shotId;
    const current = () => root.isConnected && target === view.shotId && !isPresetLocked(editor);
    if (!entry.videoUrl || !current()) return;
    try {
      // Snapshot this specific cut. Later candidate changes must not replace the reference.
      const response = await fetch(entry.videoUrl);
      if (!response.ok) throw new Error(`读取 ${entry.home} 成片失败（${response.status}）。`);
      if (Number(response.headers.get("content-length")) > ALL_REFERENCE_MAX_VIDEO_BYTES) {
        await response.body?.cancel();
        throw new Error("单段参考视频不得超过 50MB。");
      }
      const blob = await response.blob();
      if (!current()) return;
      if (selectedShotVideoCandidate(getItem(entry.home))?.outputUrl !== entry.videoUrl) {
        throw new Error("来源镜头已切换成片，请重新选择。");
      }
      const name = cleanVideoUrl(entry.videoUrl).split("?")[0].split("/").pop();
      await dropVideoFiles([new File([blob], name, {type:blob.type})]);
    } catch (error) {
      if (current()) reportVideoDropError?.(error.message);
    }
  }
  groups=mountCanvasGroups({root,view,entries,changed,clearSingle:()=>material.close(),
    editSingle:id=>material.nodes.has(id)?material.selectNode(material.nodes.get(id)):select(id,false)});
  const clipboardEnabled = () => root.isConnected && !root.closest("[hidden]") && !view.layoutPreview
    && !dialog.open && timelineHost.hidden && columns.has(view.shotId);
  const disposeClipboard = mountCanvasClipboard(root, {
    enabled:clipboardEnabled, copyNode:material.copyNode, pasteNode:material.pasteNode,
    reportError:reportVideoDropError,
    async pasteFiles(files) {
      const {shotId, materialId, deselected} = view;
      const connect = !materialId && !deselected;
      const checkTarget = () => {
        if (view.shotId !== shotId || view.materialId !== materialId || view.deselected !== deselected) {
          throw Error("粘贴时选择已改变，请在目标位置重新粘贴。");
        }
        if (connect && shotBusy(shotId)) throw Error("该镜头正在生成视频，请点画布空白处粘贴为独立节点。");
      };
      checkTarget();
      const assets = await readPastedMaterials(files, materialTools);
      if (!clipboardEnabled()) return;
      checkTarget();
      if (connect) materialTools.checkPastedReferences(shotId, assets);
      groups.clear();
      if (materialId) material.close();
      const boxes = material.addPasted(shotId, assets, connect);
      if (!boxes.length) return;
      if (connect) {
        center(false, boxes);
        changed();
      } else {
        const width = Math.max(...boxes.map(b => b.x + b.width)) - boxes[0].x;
        const height = Math.max(...boxes.map(b => b.y + b.height)) - boxes[0].y;
        const open = openCanvasMetrics();
        view.scale = Math.max(.08, Math.min(view.scale, open.width / width, open.height / height));
        moveTo(boxes[0].x + width / 2, boxes[0].y + height / 2);
      }
      viewport.focus({preventScroll:true});
    }
  });
  navigation=mountCanvasNavigation({root,view,viewport,entries,moveTo,escape:e,useAsset:useCanvasAsset,
    focusNode(entry){
      groups.clear();
      if(entry.id)material.selectNode(material.nodes.get(entry.id));else select(entry.home,false);
      const b=entry.id?material.box(material.nodes.get(entry.id)):position(entry.home);
      view.scale = Math.max(.08, Math.min(Math.max(view.scale, .6), (viewport.clientWidth-48)/b.width, Math.max(100,cameraHeight()-60)/b.height));
      moveTo(b.x+b.width/2,b.y+b.height/2);
    },
    setScale:n=>{zoom(n/view.scale);changed();},zoom:n=>{zoom(n);changed();},fit:()=>{center(true);changed();},
    help:()=>popup("画布快捷键",'<dl class="sc-key-list"><dt>新建节点</dt><dd>双击空白处</dd><dt>平移</dt><dd>空格 + 拖动 / 鼠标中键</dd><dt>缩放</dt><dd>⌘ / Ctrl + 滚轮或加减号</dd><dt>适合屏幕</dt><dd>⌘ / Ctrl + 0</dd><dt>框选节点</dt><dd>空白处左键拖动；按住 Shift 可追加点选或框选</dd><dt>整理画布</dt><dd>右键单击空白处</dd><dt>成组 / 解组</dt><dd>⌘ / Ctrl + G / ⇧ G</dd><dt>编辑组内节点</dt><dd>双击节点</dd><dt>粘贴为节点</dt><dd>⌘ / Ctrl + V 粘贴图片、视频或文字，选中镜头时自动连线</dd><dt>复制素材</dt><dd>⌘ / Ctrl + C、V 或 D</dd><dt>删除选中素材节点</dt><dd>Delete / Backspace</dd><dt>划断素材连线</dt><dd>Option / Alt + 右键拖动</dd><dt>取消选中</dt><dd>Esc 或单击空白处</dd></dl>',"help")
  });
  let suppressClick = false;
  const touches=new Map();
  let pinch=null;
  function touchPair() {
    const [a,b]=touches.values(), r=viewport.getBoundingClientRect();
    return {x:(a.x+b.x)/2-r.left,y:(a.y+b.y)/2-r.top,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }
  viewport.addEventListener("pointerdown",ev=>{
    if(ev.pointerType!=="touch" || ev.target.closest(".sc-media-tools,.sc-inspector,.sc-material-editor,.sc-add-menu,.sc-group-actions,.sc-port,.sc-player,.sc-cancel-task,.sc-error-foot,.sc-upscale-cancel,.sc-upscale-popover,.sc-upscale-badge,.sc-video-clock"))return;
    touches.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
    if(touches.size!==2)return;
    const p=touchPair();
    pinch={...p,scale:view.scale,worldX:(p.x-view.x)/view.scale,worldY:(p.y-view.y)/view.scale};
    drag=null;suppressClick=true;
    for(const id of touches.keys())viewport.setPointerCapture(id);
    ev.stopImmediatePropagation();
  },true);
  viewport.addEventListener("pointermove",ev=>{
    if(!touches.has(ev.pointerId))return;
    touches.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
    if(!pinch || touches.size<2)return;
    const p=touchPair();
    view.scale=Math.max(.08,Math.min(8,pinch.scale*p.distance/pinch.distance));
    view.x=p.x-pinch.worldX*view.scale;view.y=p.y-pinch.worldY*view.scale;
    transform();ev.stopImmediatePropagation();
  },true);
  function releaseTouch(ev) {
    if(!touches.delete(ev.pointerId) || !pinch)return;
    ev.stopImmediatePropagation();
    if(!touches.size){pinch=null;changed();}
    else if(touches.size>=2){
      const p=touchPair();
      pinch={...p,scale:view.scale,worldX:(p.x-view.x)/view.scale,worldY:(p.y-view.y)/view.scale};
    }
  }
  viewport.addEventListener("pointerup",releaseTouch,true);
  viewport.addEventListener("pointercancel",releaseTouch,true);
  root.addEventListener("click", ev => {
    if (suppressClick && ev.target.closest("[data-sc-shot],[data-material]")) {ev.stopImmediatePropagation(); suppressClick=false;}
  },true);
  viewport.addEventListener("pointerdown", ev => {
    const pan = ev.button === 1 || navigation.hand() || viewport.classList.contains("sc-space");
    if (!ev.isPrimary || drag) return;
    const background = ev.target.matches(canvasBackground);
    if (ev.button === 2 && background && !ev.altKey && ev.pointerType === "mouse") {
      drag = {pointer:ev.pointerId, arrangeClick:true, startX:ev.clientX, startY:ev.clientY};
      viewport.setPointerCapture(ev.pointerId);
      return;
    }
    if (![0,1].includes(ev.button)) return;
    const shot = ev.target.closest("[data-sc-shot]");
    const source = ev.target.closest("[data-material]");
    if (ev.target.closest(".sc-media-tools,.sc-inspector,.sc-material-editor,.sc-add-menu,.sc-group-actions,.sc-task,.sc-player,.sc-cancel-task,.sc-error-foot,.sc-upscale-cancel,.sc-upscale-popover,.sc-upscale-badge") || (!source && !shot && ev.target.closest("button,select") && !pan)) return;
    suppressClick = false;
    const id = !pan && shot?.dataset.scShot, n = !pan && source && material.nodes.get(source.dataset.material);
    const origin = n ? {x:n.dx,y:n.dy} : id ? offsets.get(id) : view;
    const marquee = background && !pan && ev.pointerType !== "touch";
    if (!background && !pan && !id && !n) return;
    if (pan || marquee) ev.preventDefault();
    if (marquee) viewport.focus({preventScroll:true});
    drag = {pointer:ev.pointerId, pan, marquee, extend:ev.shiftKey, id, n, startX:ev.clientX, startY:ev.clientY, x:origin?.x || 0, y:origin?.y || 0};
    drag.copy=Boolean(n && ev.altKey);
    if (id || n) {
      drag.members=groups.dragIds(id || n.id).map(key=>{
        const node=material.nodes.get(key), offset=offsets.get(key);
        return {key,node,x:node?.dx || offset?.x || 0,y:node?.dy || offset?.y || 0};
      });
    }
    (pan || drag.copy ? viewport : source || shot || viewport).setPointerCapture(ev.pointerId);
  });
  viewport.addEventListener("pointermove", ev => {
    if (drag?.pointer !== ev.pointerId) return;
    const dx = ev.clientX-drag.startX, dy = ev.clientY-drag.startY;
    if (!drag.moved && Math.hypot(dx,dy)<5) return;
    if(!drag.moved && drag.copy){
      const duplicate=material.duplicateAt(drag.n);
      if(!duplicate){drag=null;return;}
      drag.n=duplicate;drag.members=[];drag.x=duplicate.dx || 0;drag.y=duplicate.dy || 0;
    }
    drag.moved = true;
    if (drag.arrangeClick) return;
    if (drag.marquee) groups.previewMarquee(drag, ev);
    else if (drag.id || drag.n) {
      suppressClick = true;
      if (drag.members?.length) {
        for(const member of drag.members){
          const x=member.x+dx/view.scale, y=member.y+dy/view.scale;
          if(member.node){member.node.dx=x;member.node.dy=y;}else offsets.set(member.key,{x,y});
        }
        arrange();
      } else if (drag.n) { drag.n.dx=drag.x+dx/view.scale; drag.n.dy=drag.y+dy/view.scale; material.layout(); }
      else { offsets.set(drag.id,{x:drag.x+dx/view.scale,y:drag.y+dy/view.scale}); arrange(); }
    } else { view.x=drag.x+dx; view.y=drag.y+dy; transform(); }
  });
  viewport.addEventListener("pointerup", ev => {
    if (drag?.pointer !== ev.pointerId) return;
    const traveled = drag.moved || Math.hypot(ev.clientX-drag.startX, ev.clientY-drag.startY) >= 5;
    if (drag.arrangeClick) {
      if (!traveled && !ev.altKey) previewLayout();
      return;
    }
    if (drag.marquee && traveled) {
      material.stopPicking();
      groups.selectMarquee(drag, ev);
      return;
    }
    if (drag.id || drag.n || drag.moved || drag.pan || (drag.marquee && drag.extend)) return;
    material.stopPicking();
    groups.clear();
    closeVideoHistory?.();
    if(view.deselected)return;
    material.close();
    viewport.focus({preventScroll:true});
  });
  viewport.addEventListener("lostpointercapture", ev => {
    if (drag?.pointer !== ev.pointerId) return;
    if (drag.marquee) groups.hideMarquee();
    else if (drag.moved && !drag.arrangeClick) changed();
    drag = null;
  });
  viewport.addEventListener("contextmenu", ev => {
    if (ev.target.matches(canvasBackground) && !ev.altKey && ev.pointerType !== "touch") ev.preventDefault();
  });
  viewport.addEventListener("keydown", ev => {
    if (ev.key !== "Escape" || !drag?.marquee) return;
    ev.preventDefault(); ev.stopPropagation();
    groups.hideMarquee();
    viewport.releasePointerCapture(drag.pointer);
    drag = null;
  });
  viewport.addEventListener("wheel", ev => {
    if (ev.target.closest("select,.sc-material-editor,.sc-inspector,.sc-add-menu")) return;
    ev.preventDefault();
    const units = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? viewport.clientHeight : 1;
    if (ev.ctrlKey || ev.metaKey) {
      const r = viewport.getBoundingClientRect();
      // Keep high-resolution trackpad deltas proportional and cap a wheel notch at 5%.
      const steps = Math.max(-1, Math.min(1, -ev.deltaY * units / 48));
      zoom(1.05 ** steps, ev.clientX-r.left, ev.clientY-r.top);
    } else {
      view.x -= ev.deltaX*units*.5; view.y -= ev.deltaY*units*.5; transform();
    }
    changed();
  }, {passive:false});
  viewport.addEventListener("keydown", ev => {
    if (ev.target.closest("input,textarea,select,.sc-material-editor,.sc-inspector") || !["ArrowRight","ArrowLeft"].includes(ev.key)) return;
    ev.preventDefault();
    const next = shots[shots.indexOf(selected()) + (ev.key === "ArrowRight" ? 1 : -1)];
    if (next) select(next.shotId,true);
  });
  function spaceDown(ev) {
    if(ev.code!=="Space" || ev.metaKey || ev.ctrlKey || ev.altKey || ev.target.closest("button:focus-visible,input,select,textarea,[contenteditable=true],.te-workspace") || dialog.open || (timelineHost && !timelineHost.hidden)) return;
    ev.preventDefault();viewport.classList.add("sc-space");
  }
  const spaceUp=ev=>{if(ev.code==="Space" || ev.type==="blur")viewport.classList.remove("sc-space");};
  root.addEventListener("keydown",spaceDown);
  window.addEventListener("keyup",spaceUp);
  window.addEventListener("blur",spaceUp);
  for (const shot of shots) drawColumn(shot.shotId);
  syncSelection(); material.render(); material.restore(); arrange(); inspector(); updateReferences(); updatePlayback(); particleWaves.sync();
  if (view.compactLayout) {
    view.compactLayout = false;
    const centers = compactCanvasCenters(shots, material.nodes, offsets);
    const arranged = offsets.size > 0 || [...material.nodes.values()].some(n => n.dx || n.dy);
    let anchor, distance = Infinity;
    if (view.x !== null) {
      for (const [id, point] of centers) {
        const x = view.x + point.x * view.scale - (view.viewportWidth || viewport.clientWidth) / 2;
        const y = view.y + point.y * view.scale - (view.viewportHeight || viewport.clientHeight) / 2;
        const d = Math.hypot(x, y);
        if (d < distance) { distance = d; anchor = {id, x, y}; }
      }
    }
    loadedLayout = {centers, arranged, anchor};
    restoreCompactPositions();
    arrange();
    const finishRestore = () => { loadedLayout = null; };
    for (const event of ["pointerdown", "wheel", "keydown"]) root.addEventListener(event, finishRestore, {once:true, capture:true});
  }
  function updateViewport() {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    if (view.x !== null && view.viewportWidth > 0 && view.viewportHeight > 0) {
      view.x += (width - view.viewportWidth) / 2;
      view.y += (height - view.viewportHeight) / 2;
    }
    view.viewportWidth = width;
    view.viewportHeight = height;
    if (view.x === null) center(); else transform();
  }
  updateViewport();
  const observer = new ResizeObserver(updateViewport);
  observer.observe(viewport);
  const editorResize = new ResizeObserver(()=>{dockVideo();material.dock();});
  editorResize.observe(editor);editorResize.observe(material.panel);

  return {root, showShot, inspector, center, setTimelineOpen, syncPromptReader, flashPromptReviewDone, enterPromptEdit, togglePromptEdit, setContinuityWarning,
    hasContinuity: id => Boolean(material.continuityNodes?.(id)?.length),
    disconnectContinuity: id => {
      const count = material.disconnectContinuity ? material.disconnectContinuity(id) : 0;
      if (count) { continuityWarned = false; updateReferences(); }
      return count;
    },
    dispose: () => {disposeClipboard(); releaseReferencePreview?.(); closeVideoHistory?.(); restoreDockedModalControls(); stopReviewScanTimer(); if (reviewFlashTimer) clearTimeout(reviewFlashTimer); particleWaves.dispose(); timelineInstance?.dispose(); mediaToolbar?.dispose?.(); setPreview(null); endLayoutPreview(false); observer.disconnect(); editorResize.disconnect(); navigation.dispose(); nodeDrop?.dispose(); material.dispose(); window.removeEventListener("keyup",spaceUp);window.removeEventListener("blur",spaceUp);}, refreshImageParameters: material.refreshParameters, refreshMaterials: material.render, refreshJobs: material.refreshJobs, imagePending:material.imagePending,
    insertReferenceVideos(id, assets) {
      const boxes = material.addReferenceVideos(id, assets);
      if (id === view.shotId && boxes.length) {
        if (view.materialId || view.deselected) material.close(true);
        center(false, boxes);
        changed();
      }
    },
    insertReferenceAudios(id, assets) {
      const boxes = material.addReferenceAudios(id, assets);
      if (id === view.shotId && boxes.length) {
        if (view.materialId || view.deselected) material.close(true);
        center(false, boxes);
        changed();
      }
    },
    insertShotImage(id, asset) {
      const preferLeft = Boolean(asset?.tailFrameSource?.shotId);
      const node = material.addImages(id, [asset], position(id), 1, { connectToShot: true, preferLeft });
      if (id === view.shotId) updateReferences();
      return node;
    },
    syncEmptySlots(seedSlots = []) {
      const filled = material.syncEmptySlots(seedSlots);
      if (filled.length) updateReferences();
      return filled;
    },
    update(id) {
    drawColumn(id); updatePlayback();
    if (view.shotId === id) {
      updateReferences(); material.render(); syncPromptMeta();
      if (["results", "request"].includes(view.tab)) inspector();
    }
  }};
}
