import {openCameraDialog} from "./canvas-camera-dialog.js";
import { mediaToolbarHtml, mountMediaToolbar } from "./storyboard-media-toolbar.js";
import { canvasBackground, canvasNavigationHtml, mountCanvasNavigation, dockNodeEditor } from "./storyboard-canvas-navigation.js";
import { compactCanvasCenters, mediaNodeSize } from "./storyboard-canvas-geometry.js";
import { mountCanvasGroups } from "./storyboard-canvas-groups.js";
import { createWireRenderer } from "./storyboard-canvas-wires.js";
import { bindShotPlayer, playShotPreview, shotPlayerControls } from "./storyboard-video-player.js";
// The canvas projects the signed Plan and current media in their original order.
// Editable material nodes and links belong to this revision’s canvas view.
import { shotRelatedCharacterReferences } from "./shot-reference-images.js";
import { characterReferenceAudioClips } from "./character-reference-audio.js";
import { planLocationReferences, shotLocationNames } from "./location-references.js";
import { selectedShotVideoCandidate } from "./shot-video-continuity.js";
import { mountMaterialNodes, materialNodesForShot, materialTitle } from "./storyboard-material-nodes.js";
import { mountCanvasNodeDrop } from "./storyboard-node-drop.js";
import { beatRow } from "./storyboard-render.js";
import { mountTimelineEditor } from "./timeline-editor.js";

// The history restore endpoint adopts a revision's previously selected candidate.
export function comparisonSamples(item, history) {
  const current = selectedShotVideoCandidate(item);
  const samples = candidates(item).map(v => ({ ...v, key: String(v.index), label: "样片 " + String(v.index+1).padStart(2,"0"), adopted: v.index === current?.selectedIndex }));
  const urls = new Set(samples.map(v => v.url));
  for (const version of history?.versions || []) {
    const video = version.videos.find(v => v.index === version.selectedIndex);
    if (!video?.outputUrl || urls.has(video.outputUrl)) continue;
    urls.add(video.outputUrl);
    samples.push({ key: version.revision, url: video.outputUrl, label: "历史版本 " + (version.revision.match(/r(\d+)$/)?.[1] || version.revision),
      revision: version.revision, blocked: version.restorable ? "" : version.reason || "当前无法换回" });
  }
  return samples;
}

function candidates(item) {
  if (item?.status !== "ready") return [];
  const result = item.result || {};
  const videos = result.videos?.length ? result.videos : [result];
  return videos.map((v, index) => ({ index, url: v.outputUrl || v.url })).filter(v => v.url);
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
const framingIcon = icon("M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5m5-7h8v8H8z");

function referenceTiles(plan, shot, e, overrides) {
  const refs = references(plan, shot, overrides);
  const tiles = ["角色", "场景"].map(type => {
    const group = refs.map((ref, index) => ({ ref, index })).filter(({ref}) => ref.type === type);
    const name = group.map(({ref}) => ref.name).join("、");
    const action = group.length === 1 ? `data-sc-ref="${group[0].index}"` : `data-sc-group="${type}"`;
    const thumb = group.find(({ref}) => ref.image)?.ref.image;
    return `<button type="button" class="sc-tile" ${action}${group.length ? "" : " disabled"} title="${e(name || "本镜未指定" + type)}">
      <span class="sc-tile-thumb ${type === "角色" ? "sc-people" : "sc-place"}">${thumb ? `<img alt="" src="${e(thumb)}">` : type === "角色" ? personIcon : sceneIcon}</span>
      <span class="sc-tile-copy"><small>${type}参考</small><strong>${e(name || "本镜未指定")}</strong></span></button>`;
  });
  const framing = shot.beats[0]?.framing || "查看分镜节拍";
  tiles.push(`<button type="button" class="sc-tile" data-sc-framing title="${e(framing)}">
    <span class="sc-tile-thumb sc-framing">${framingIcon}</span><span class="sc-tile-copy"><small>镜头构图</small><strong>${e(framing)}</strong></span></button>`);
  return tiles.join("");
}

const videoStatusLabels = { running: "生成中", capacity: "排队受限", error: "生成失败" };
const emptyVideoIcon = `<span class="sc-video-play-icon">${icon("M8 5l11 7-11 7z")}</span>`;

function card(shot, active, item, e) {
  const current = selectedShotVideoCandidate(item);
  const label = shotTitle(shot);
  const stateLabel = videoStatusLabels[item?.status];
  const loading = item?.status === "running";
  const cover = current
    ? clip(e(current.outputUrl) + (active ? "" : "#t=0.1"), (active ? "" : "muted ") + 'tabindex="-1" aria-hidden="true"')
    : `<span class="sc-video-placeholder" aria-hidden="true">${loading ? '<span class="sc-video-spinner"></span>' : emptyVideoIcon}</span>`;
  const title = loading ? item.message || "正在生成视频" : `${label} · ${shot.durationSeconds} 秒`;
  return `<div class="sc-node-preview"><button class="sc-shot" type="button" data-sc-shot="${e(shot.shotId)}" aria-pressed="${active}" aria-busy="${loading}"${loading ? ' aria-description="正在生成视频"' : ""} title="${e(title)}">
      <span class="sc-video-label">▷ 视频节点 · ${e(shot.shotId)}${stateLabel && !loading ? " · " + stateLabel : ""}</span>
      <span class="sc-cover">${cover}</span>
    </button>${active && current ? shotPlayerControls() : ""}</div>`;
}

function recoverButtonHtml(shotId, item, e) {
  if (item?.status !== "error") return "";
  const projectLink = item.provider === "Lovart" && /^[a-zA-Z0-9_-]{1,160}$/.test(item.remoteProjectId || "")
    ? `<a class="sc-recover-btn" href="https://www.lovart.ai/canvas?projectId=${encodeURIComponent(item.remoteProjectId)}" target="_blank" rel="noopener noreferrer">查看 Lovart 原项目 ↗</a>` : "";
  if (!item.taskId || !(item.provider === "LibTV" || projectLink)) return projectLink;
  return `<button type="button" class="sc-recover-btn" data-sc-recover="${e(shotId)}" data-task-id="${e(item.taskId)}" data-provider="${e(item.provider)}" title="从 ${e(item.provider)} 查询本次任务的结果">↻ 重新获取结果</button>${projectLink}`;
}

function errorCardDetails(shotId, item, e) {
  if (item?.status !== "error") return "";
  return `<small class="sc-task">${e(item.message || videoStatusLabels.error)}${recoverButtonHtml(shotId, item, e)}</small>`;
}

function cardDetails(shotId, item, history, e) {
  const versions = comparisonSamples(item, history);
  const current = selectedShotVideoCandidate(item);
  const status = item?.status !== "running" && videoStatusLabels[item?.status];
  return `${versions.length ? `<div class="sc-takes"><button type="button" data-sc-takes>样片 ${versions.length} 条${current ? ` · 已采用 ${current.selectedIndex + 1}` : ""} ›</button></div>` : ""}
    ${status ? `<small class="sc-task">${e(item.message || status)}${recoverButtonHtml(shotId, item, e)}</small>` : ""}`;
}

export function storyboardCanvasHtml(plan, selected, getItem, e) {
  const shots = plan.shotPlan;
  return `<section class="sc-board" aria-label="分镜画布">
    <header class="sc-head">
      <div class="sc-heading"><button class="sc-back" type="button" data-sc-back>← 返回分场</button>
        <div><h1 tabindex="-1">分镜画布</h1><p>${e(plan.title)} · ${shots.length} 镜 · ${shots.reduce((n, s) => n + s.durationSeconds, 0)} 秒</p></div></div>
      <div class="sc-actions"><button type="button" data-sc-credits aria-haspopup="dialog" aria-expanded="false"><span class="sc-account-dot" data-account-dot aria-hidden="true"></span><span data-account-label>连接账号</span><span class="sc-credit-price" data-account-balance hidden></span><i class="sc-model-caret" aria-hidden="true"></i></button><span class="sc-save-state" role="status" aria-live="polite"></span><button type="button" data-sc-retry hidden>重试保存</button><button type="button" data-sc-model>模型设置</button><button type="button" data-sc-play>▶ 连播</button></div>
    </header>
    ${canvasNavigationHtml()}
    <div class="sc-viewport" tabindex="0" aria-label="镜头画布，空白处左键拖动框选，中键拖动平移，右键单击整理，方向键切镜">
      <div class="sc-world"><svg class="sc-lines" aria-hidden="true"></svg><svg class="sc-input-lines sc-lines" aria-hidden="true"></svg><div class="sc-materials"></div>${shots.map((s,i) => `<div class="sc-column" data-sc-column="${e(s.shotId)}">${card(s,s.shotId === selected,getItem(s.shotId),e)}
        <button type="button" class="sc-port sc-in" aria-label="给 ${e(s.shotId)} 添加输入" data-input="${e(s.shotId)}"></button>
        <div data-sc-card-details>${s.shotId === selected ? "" : errorCardDetails(s.shotId, getItem(s.shotId), e)}</div></div>${i < shots.length - 1 ? `<div class="sc-link"><button type="button" data-sc-cut="${i}">看衔接</button></div>` : ""}`).join("")}</div>
      ${mediaToolbarHtml()}
      <svg class="sc-cut-trail" aria-hidden="true"><polyline></polyline></svg>
      <div class="sc-add-menu" hidden><button type="button" data-new-material="text">≡　文字节点</button><button type="button" data-new-material="image">▧　图片节点</button></div>
      <div class="sc-pick-notice" role="status" hidden>点击画布上的文字或图片以引用 <kbd>Esc</kbd></div>
      <section class="sc-material-editor" hidden aria-label="节点编辑器"></section>
    <section class="sc-inspector" aria-label="当前镜头制作">
      <div class="sc-refs">${referenceTiles(plan, shots.find(s => s.shotId === selected) || shots[0], e, [])}</div>
      <div class="sc-composer">
        <div class="sc-corner">
          <button type="button" class="sc-camera-button" data-sc-camera>AI 选机位</button>
          <button type="button" title="预览生成请求" aria-label="预览生成请求" data-sc-preview>${icon("M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z")}</button>
          <button type="button" title="展开编辑器" aria-label="展开编辑器" aria-expanded="false" data-sc-expand>${icon("M14 3h7v7m0-7-8 8M10 21H3v-7m0 7 8-8")}</button>
        </div>
        <nav class="sc-detail-tabs" aria-label="本镜详情" hidden>
          ${[["prompt","← 提示词"],["beats","分镜节拍"],["checks","验收条件"],["results","样片"]].map(([id,text]) => `<button type="button" data-sc-tab="${id}">${text}</button>`).join("")}
        </nav>
        <div class="sc-read" data-sc-read hidden></div>
        <div data-sc-editor></div>
      </div>
    </section>
    </div>
    <div class="sc-layout-preview" role="group" aria-label="整理画布" hidden>
      <span role="status">是否保留此次整理结果？</span>
      <button type="button" data-sc-revert-layout>还原</button><button type="button" data-sc-keep-layout>保留</button>
    </div>
    <section class="te-workspace" hidden aria-label="剪辑工作台"></section>
    <dialog class="sc-dialog" aria-label="分镜预览"><header><strong></strong><button type="button" data-sc-close aria-label="关闭">×</button></header><div data-sc-body></div></dialog>
    </section>`;
}

export function mountStoryboardCanvas(root, { plan, view, getItem, escape: e, select, renderResult, use, restore, getHistory, reference, getOverrides, requestPreview, materialTools, dropVideoFiles, reportVideoDropError, recoverShotVideo, timelineEditor, changed = () => {} }) {
  const find = s => root.querySelector(s);
  const viewport = find(".sc-viewport"), world = find(".sc-world"), dialog = find("dialog"), timelineHost = find(".te-workspace");
  const layoutBar = find(".sc-layout-preview");
  const shots = plan.shotPlan;
  const selected = () => shots.find(s => s.shotId === view.shotId);
  const columns = new Map([...world.querySelectorAll("[data-sc-column]")].map(el => [el.dataset.scColumn, el]));
  let material, navigation, groups, nodeDrop, mediaToolbar, timelineInstance = null;
  let previewVideo = null;
  let previewMuted = false, resumeAfterDialog = false;
  let modalShot = "", lastFocus, drag, dialogKind = "";
  function transform() {
    const portDiameter = Math.min(24, Math.max(16, 16 + 8 * (view.scale - .25) / .75));
    world.style.setProperty("--sc-port-scale", portDiameter / (24 * view.scale));
    world.style.setProperty("--sc-cut-width", (6 / view.scale) + "px");
    world.style.setProperty("--sc-label-scale", 1 / Math.max(.25, view.scale));
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    material?.dock();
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
  for (const [id, column] of columns) sizeVideo(column, selectedShotVideoCandidate(getItem(id)));
  world.addEventListener("loadedmetadata", event => {
    const column = event.target.closest(".sc-column");
    if (!column || event.target.tagName !== "VIDEO") return;
    sizeVideo(column, selectedShotVideoCandidate(getItem(column.dataset.scColumn)));
    mediaResized();
  }, true);
  function arrange() {
    for (const [id, col] of columns) {
      const offset = shotOffset(id);
      col.style.transform = offset ? `translate(${offset.x}px,${offset.y}px)` : "";
    }
    const selectedVideo = !view.materialId && !view.deselected ? view.shotId : null;
    drawSequenceWires(links.map((link,i) => {
      const a = position(shots[i].shotId), b = position(shots[i+1].shotId);
      const flowing = shots[i].shotId === selectedVideo || shots[i+1].shotId === selectedVideo;
      const x1 = a.x + a.width, y1 = a.y + a.height/2, x2 = b.x, y2 = b.y + b.height/2;
      if (shots[i+1].shotId === view.shotId) {
        const materialFloor = Math.max(0,...material.boxes(view.shotId).map(p=>p.y+p.height));
        const lane = Math.max(a.y+a.height,b.y+b.height,materialFloor)+46;
        const from = a.x+a.width*.75, to = b.x+b.width*.75;
        link.style.transform = `translate(${(from+to)/2-link.offsetLeft-link.offsetWidth/2}px,${lane-link.offsetTop-link.offsetHeight/2}px)`;
        return {key:i, flowing, className:"sc-sequence-wire", d:`M ${from} ${a.y+a.height} Q ${from} ${lane} ${from+30} ${lane} H ${to-30} Q ${to} ${lane} ${to} ${b.y+b.height}`};
      }
      const bend = Math.max(24, Math.abs(x2-x1)/2);
      link.style.transform = `translate(${(x1+x2)/2-link.offsetLeft-link.offsetWidth/2}px,${(y1+y2)/2-link.offsetTop-link.offsetHeight/2}px)`;
      return {key:i, flowing, d:`M ${x1} ${y1} C ${x1+bend} ${y1} ${x2-bend} ${y2} ${x2} ${y2}`};
    }));
    material?.layout();
  }
  const editor = find(".sc-inspector");
  function syncSelection() {
    nodeDrop?.clear();
    const videoSelected = !view.materialId && !view.deselected;
    editor.hidden = !videoSelected;
    drawColumn(view.shotId);
    navigation?.listItems();
  }
  material = mountMaterialNodes({root, plan, view, position, escape:e,
    redrawGraph:arrange, mediaResized, settingsChanged:changed,
    selectionChanged: dirty => { syncSelection(); materialTools.imageTools.refreshCredits?.(); if (dirty) changed(); },
    sourceOrigin: id => {
      const column = columns.get(id);
      return {x:column.offsetLeft, y:column.offsetTop, height:column.offsetHeight};
    },
    references:shot=>references(plan,shot,getOverrides(shot.shotId)), selectShot:select,
    layoutChanged:()=>{mediaToolbar?.dock();dockVideo();navigation?.update();groups?.draw();},
    resizeLane:(id,width)=>{columns.get(id).style.marginLeft = width+"px";}, ...materialTools});
  mediaToolbar = mountMediaToolbar({root,view,material,position,columns,popup,escape:e,
    removeSubtitles:materialTools.removeSubtitles,
    upscaleVideo:materialTools.upscaleVideo,
    adoptUpscaledVideo:materialTools.adoptUpscaledVideo,
    imageTools:materialTools.imageTools,
    focus(node) {
      const box=material.box(node);
      view.scale=Math.max(.08,Math.min(view.scale,(viewport.clientWidth-48)/box.width,Math.max(90,viewport.clientHeight*.55)/box.height));
      view.x=viewport.clientWidth/2-(box.x+box.width/2)*view.scale;
      view.y=viewport.clientHeight*.42-(box.y+box.height/2)*view.scale;
      transform();changed();
    }
  });
  nodeDrop = mountCanvasNodeDrop({
    viewport,
    getTarget() {
      if (dialog.open || view.deselected) return null;
      const mat = material.selectedTarget();
      if (mat) {
        const matLocked = material.nodeLocked(mat.node);
        return { ...mat, disabledReason: matLocked ? "关联镜头正在生成视频，暂不可拖入素材。" : (mat.busy ? "当前节点正在处理中，请稍后再试。" : "") };
      }
      if (view.shotId && columns.has(view.shotId)) {
        const running = getItem(view.shotId)?.status === "running"
          || Boolean(materialTools.shotLocked ? materialTools.shotLocked(view.shotId) : materialTools.locked?.(view.shotId));
        return {
          kind: "video", shotId: view.shotId, title: "视频节点 · " + view.shotId,
          element: columns.get(view.shotId),
          disabledReason: running ? "该镜头正在生成视频，暂不可拖入素材。" : ""
        };
      }
      return null;
    },
    onDrop(target, files) {
      if (target.kind === "image" || target.kind === "text") material.dropFile(target.node, files[0]);
      else if (target.kind === "video") dropVideoFiles?.(files);
    },
    onReject(target, message) {
      if (target.kind === "image" || target.kind === "text") material.reportError(target.node, message);
      else if (target.kind === "video") reportVideoDropError?.(message);
    }
  });
  function dockVideo() {
    if (editor.hidden) return;
    const box = position(view.shotId);
    const detail = columns.get(view.shotId).querySelector(".sc-takes,.sc-task");
    if (detail) box.height = Math.max(box.height,detail.offsetTop+detail.offsetHeight);
    dockNodeEditor(editor,box,viewport,view);
  }
  function cameraHeight() {
    return editor.hidden ? viewport.clientHeight : Math.max(viewport.clientHeight*.45,viewport.clientHeight-editor.offsetHeight-20);
  }

  function center(fit = false) {
    if (!columns.has(view.shotId) || !viewport.clientWidth) return;
    const box = position(view.shotId);
    const bottomSpace = columns.get(view.shotId).querySelector(".sc-takes,.sc-task")?.offsetHeight || 0;
    const boxes = fit ? [...[...columns.keys()].map(position), ...material.boxes(null)] : [box];
    const left = Math.min(...boxes.map(p => p.x));
    const right = Math.max(...boxes.map(p => p.x + p.width));
    const top = Math.min(...boxes.map(p => p.y));
    const bottom = Math.max(box.y + box.height + (bottomSpace ? bottomSpace + 17 : 0), ...boxes.map(p => p.y + p.height));
    const clearHeight = fit ? viewport.clientHeight : cameraHeight();
    const fitScale = Math.min((viewport.clientWidth - 48) / (right - left), Math.max(40, clearHeight - 70) / (bottom - top));
    view.scale = Math.max(.08, Math.min(fit ? 1 : .75, fitScale));
    view.x = viewport.clientWidth / 2 - (left + right) / 2 * view.scale;
    view.y = (clearHeight + 36) / 2 - (top + bottom) / 2 * view.scale;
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
  function selectedPreview() {
    if (view.deselected || view.materialId || dialog.open) return null;
    return columns.get(view.shotId)?.querySelector(".sc-cover video") || null;
  }
  function drawColumn(id) {
    const column = columns.get(id);
    if (!column) return;
    const shot = shots.find(s => s.shotId === id);
    const active = id === view.shotId && !view.deselected && !view.materialId;
    const item = getItem(id), markup = card(shot,active,item,e);
    if (column._markup !== markup) {
      column.querySelector(".sc-node-preview").outerHTML = markup;
      sizeVideo(column, selectedShotVideoCandidate(item));
      bindShotPlayer(column.querySelector(".sc-node-preview"), previewMuted, muted => { previewMuted = muted; });
      column._markup = markup;
    }
    // History and task updates must not replace a playing media element.
    const details = active ? cardDetails(id, item, getHistory(id), e) : errorCardDetails(id, item, e);
    if (column._details !== details) {
      column.querySelector("[data-sc-card-details]").innerHTML = details;
      column._details = details;
    }
    if (id === view.shotId) { setPreview(selectedPreview()); mediaToolbar?.dock(); }
  }
  function updateReferences() {
    const extras = materialTools.nodeInputs(view.shotId).images.filter(i=>i.slotType);
    const tiles = referenceTiles(plan, selected(), e, [...extras,...getOverrides(view.shotId)]);
    const row = find(".sc-refs");
    if (tiles !== row._markup) { row.innerHTML = tiles; row._markup = tiles; }
  }
  function inspector(tab = view.tab) {
    const previousTab = view.tab;
    view.tab = tab;
    if (tab !== previousTab) changed();
    const shot = selected();
    if (!shot) return;
    find(".sc-detail-tabs").hidden = tab === "prompt";
    root.querySelectorAll("[data-sc-tab]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.scTab === tab)));
    const body = find("[data-sc-read]");
    body.hidden = tab === "prompt";
    find("[data-sc-editor]").hidden = tab !== "prompt";
    if (tab === "beats") body.innerHTML = `<h4>${e(shot.sourceSceneIds.join("、"))} · ${e(shot.emotionalTarget)}</h4><p>${e(shot.storyPurpose)}</p><ol class="beat-timeline">${shot.beats.map(b => beatRow(b,e)).join("")}</ol>`;
    if (tab === "checks") body.innerHTML = `<h4>结束状态</h4><p>${e(shot.continuityOut)}</p><h4>验收条件</h4><ul>${shot.acceptanceCriteria.map(c => `<li>${e(c)}</li>`).join("")}</ul>`;
    if (tab === "results") body.innerHTML = renderResult(shot.shotId);
  }
  function showShot(id, focus = false) {
    groups?.clear();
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
    find("[data-sc-body]").replaceChildren();
    dialogKind = ""; modalShot = "";
    setPreview(selectedPreview(), false, resumeAfterDialog);
    if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  });
  function takes(pair) {
    const id = modalShot || view.shotId;
    const versions = comparisonSamples(getItem(id), getHistory(id));
    if (!versions.length) { if (dialog.open) dialog.close(); return; }
    const keys = pair?.every(k => versions.some(v => v.key === k)) ? pair : versions.slice(0,2).map(v => v.key);
    popup(id + (versions.length > 1 ? " · 并排比较" : " · 样片"), `<div class="sc-pair">${keys.map((key, side) => {
      const v = versions.find(v => v.key === key);
      const title = versions.length > 2 ? `<select aria-label="第 ${side+1} 栏样片" data-sc-side="${side}">${versions.map(o => `<option value="${e(o.key)}" ${o.key === key ? "selected" : ""} ${o.key !== key && keys.includes(o.key) ? "disabled" : ""}>${e(o.label)}</option>`).join("")}</select>` : e(v.label);
      return `<section><div class="sc-pair-head">${title}
        ${v.adopted ? "<b>已采用</b>" : `<button type="button" data-sc-adopt="${e(key)}"${v.blocked ? ` disabled title="${e(v.blocked)}"` : ""}>${v.revision ? "换回此版" : "采用此版"}</button>`}</div>${clip(e(v.url), 'muted controls data-key="' + e(key) + '"')}</section>`;
    }).join("")}</div>${keys.length > 1 ? '<footer><span>两段从同一时刻静音播放</span><button type="button" data-sc-sync>▶ 同步播放</button></footer>' : ""}`, "takes");
  }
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
    popup(trigger.textContent,`<div class="sc-presets">${presetValues.map(([label,value],i)=>`<button type="button" data-sc-insert="${i}"><strong>${e(label)}</strong><span>${e(value)}</span></button>`).join("") || "<p>这一镜暂未指定运镜。</p>"}</div>`,"presets");
  },true);
  function setTimelineOpen(open) {
    if (!timelineHost || !timelineEditor) return;
    const editBtn = find("[data-sc-edit]");
    if (open) {
      setPreview(null);
      if (!timelineInstance) {
        timelineInstance = mountTimelineEditor(timelineHost, {
          plan,
          context: timelineEditor.context,
          getAdoptedShots: timelineEditor.getAdoptedShots,
          getReviewModelInfo: timelineEditor.getReviewModelInfo,
          openModelSettings: timelineEditor.openModelSettings,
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
    } else {
      timelineInstance?.close();
      editBtn?.setAttribute("aria-pressed", "false");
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
      }
      dialog.close();lastFocus=field;
    }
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
    }
    if (d.scZoom) zoom(d.scZoom === "1" ? 1.2 : 1/1.2);
    if (d.scArrange !== undefined) previewLayout();
    if (d.scKeepLayout !== undefined) endLayoutPreview(true);
    if (d.scRevertLayout !== undefined) endLayoutPreview(false);
    if (d.scFit !== undefined) center(true);
    if (d.scZoom || d.scFit !== undefined) changed();
    if (d.scClose !== undefined) dialog.close();
    if (d.scRef !== undefined) referenceDialog(Number(d.scRef));
    if (d.scRefLocal !== undefined || d.scRefAction === "upload") {
      const fileInput = dialog.querySelector("[data-sc-file]");
      fileInput.dataset.action = d.scRefAction || "local";
      fileInput.click();
    } else if (d.scRefAction) {
      const r = currentRefs()[Number(dialog.dataset.refIndex)];
      dialog.close(); reference(r, d.scRefAction);
    }
    if (d.scTakes !== undefined) takes();
    if (d.scCut !== undefined) transition(Number(d.scCut));
    if (d.scPlay !== undefined) playSequence();
    if (d.scCutPlay !== undefined) playCut(b);
    if (d.scCamera !== undefined) openCameraDialog({shot:plan.shotPlan.find(s=>s.shotId===view.shotId),view,material,position,
      imageTools:materialTools.imageTools,root,popup,escape:e});
    if (d.scPreview !== undefined) {
      const request = requestPreview(view.shotId);
      popup(view.shotId + " · 生成请求", `<p>${e(request.settings)}</p><h4>本镜参考素材</h4><ul>${request.assets.map(name => `<li>${e(name)}</li>`).join("") || "<li>尚未选择</li>"}</ul><h4>视频提示词</h4><p class="sc-request-text">${e(request.prompt || "尚未填写")}</p>`, "request");
    }
    if (d.scSync !== undefined) {
      const vids = [...dialog.querySelectorAll("video")];
      vids.forEach(v => { v.pause(); v.muted = true; v.currentTime = 0; });
      try { await Promise.all(vids.map(v => v.play())); }
      catch { vids.forEach(v => v.pause()); if (dialog.open) dialog.querySelector("footer span").textContent = "播放失败，请检查样片文件。"; }
    }
    if (d.scAdopt !== undefined) {
      const key = d.scAdopt, id = modalShot;
      const video = b.closest("section").querySelector("video");
      const version = comparisonSamples(getItem(id), getHistory(id)).find(v => v.key === key);
      if (!version || version.url !== video.getAttribute("src")) return takes();
      b.disabled = true;
      const keys = [...dialog.querySelectorAll("video")].map(v => v.dataset.key);
      if (version.revision) await restore(id,version.revision);
      else await use(id,version.index);
      if (dialog.open && modalShot === id && dialogKind === "takes") takes(keys);
    }
  });
  root.addEventListener("change", ev => {
    if (ev.target.matches("[data-sc-file]") && ev.target.files[0]) {
      const ref = currentRefs()[Number(dialog.dataset.refIndex)];
      const action = ev.target.dataset.action || "local";
      const file = ev.target.files[0];
      dialog.close();
      reference(ref, action, file);
    }
    if (ev.target.matches("[data-sc-side]")) {
      const indices = [...dialog.querySelectorAll("select")].map(s => s.value);
      takes(indices);
    }
  });
  function moveTo(x,y) {
    view.x=viewport.clientWidth/2-x*view.scale;
    view.y=cameraHeight()/2-y*view.scale;
    transform();changed();
  }
  function entries() {
    const inputs=[...material.nodes.values()].filter(n=>!n.removed).map(n=>({id:n.id,home:n.home,kind:n.type==="text"?"文字":"图片",name:materialTitle(n),image:n.asset?.dataUrl || n.slotImage,box:material.box(n),selected:view.materialId===n.id}));
    return [...shots.map(s=>({home:s.shotId,kind:"视频",name:shotTitle(s),box:position(s.shotId),selected:view.shotId===s.shotId&&!view.deselected&&!view.materialId})),...inputs];
  }
  groups=mountCanvasGroups({root,view,entries,changed,clearSingle:()=>material.close(),
    editSingle:id=>material.nodes.has(id)?material.selectNode(material.nodes.get(id)):select(id,false)});
  navigation=mountCanvasNavigation({root,view,viewport,entries,moveTo,escape:e,useAsset:material.useAsset,
    focusNode(entry){
      groups.clear();
      if(entry.id)material.selectNode(material.nodes.get(entry.id));else select(entry.home,false);
      const b=entry.id?material.box(material.nodes.get(entry.id)):position(entry.home);
      view.scale = Math.max(.08, Math.min(Math.max(view.scale, .6), (viewport.clientWidth-48)/b.width, Math.max(100,cameraHeight()-60)/b.height));
      moveTo(b.x+b.width/2,b.y+b.height/2);
    },
    setScale:n=>{zoom(n/view.scale);changed();},zoom:n=>{zoom(n);changed();},fit:()=>{center(true);changed();},
    help:()=>popup("画布快捷键",'<dl class="sc-key-list"><dt>新建节点</dt><dd>双击空白处</dd><dt>平移</dt><dd>空格 + 拖动 / 鼠标中键</dd><dt>缩放</dt><dd>⌘ / Ctrl + 滚轮或加减号</dd><dt>适合屏幕</dt><dd>⌘ / Ctrl + 0</dd><dt>框选节点</dt><dd>空白处左键拖动；按住 Shift 可追加点选或框选</dd><dt>整理画布</dt><dd>右键单击空白处</dd><dt>成组 / 解组</dt><dd>⌘ / Ctrl + G / ⇧ G</dd><dt>编辑组内节点</dt><dd>双击节点</dd><dt>复制素材</dt><dd>⌘ / Ctrl + C、V 或 D</dd><dt>删除选中素材节点</dt><dd>Delete / Backspace</dd><dt>划断素材连线</dt><dd>Option / Alt + 右键拖动</dd><dt>取消选中</dt><dd>Esc 或单击空白处</dd></dl>',"help")
  });
  let suppressClick = false;
  const touches=new Map();
  let pinch=null;
  function touchPair() {
    const [a,b]=touches.values(), r=viewport.getBoundingClientRect();
    return {x:(a.x+b.x)/2-r.left,y:(a.y+b.y)/2-r.top,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }
  viewport.addEventListener("pointerdown",ev=>{
    if(ev.pointerType!=="touch" || ev.target.closest(".sc-media-tools,.sc-inspector,.sc-material-editor,.sc-add-menu,.sc-group-actions,.sc-port,.sc-player"))return;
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
    if (ev.target.closest(".sc-media-tools,.sc-inspector,.sc-material-editor,.sc-add-menu,.sc-group-actions,.sc-takes,.sc-task,.sc-player") || (!source && !shot && ev.target.closest("button,select") && !pan)) return;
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
  syncSelection(); material.render(); material.restore(); arrange(); inspector(); updateReferences(); updatePlayback();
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

  return {root, showShot, inspector, center, setTimelineOpen, refreshTimelineModel: () => timelineInstance?.refreshModelInfo(), dispose: () => {timelineInstance?.dispose(); setPreview(null); endLayoutPreview(false); observer.disconnect(); editorResize.disconnect(); navigation.dispose(); nodeDrop?.dispose(); material.dispose(); window.removeEventListener("keyup",spaceUp);window.removeEventListener("blur",spaceUp);}, refreshImageParameters: material.refreshParameters, refreshMaterials: material.render, refreshJobs: material.refreshJobs, imagePending:material.imagePending,
    insertShotImage(id, asset) { return material.addImages(id, [asset], position(id), 1, {connectToShot:true}); },
    syncEmptySlots(seedSlots = []) {
      const filled = material.syncEmptySlots(seedSlots);
      if (filled.length) updateReferences();
      return filled;
    },
    update(id) {
    drawColumn(id); updatePlayback();
    if (view.shotId === id) {
      updateReferences(); material.render();
      if (view.tab === "results") inspector();
    }
  }};
}
