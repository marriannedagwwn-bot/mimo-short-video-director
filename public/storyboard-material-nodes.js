import { mountReferencePlayer } from "./canvas-reference-video.js";
import { playShotPreview, shotPlayerControls } from "./storyboard-video-player.js";
import { openImageHistory, setNodeImage } from "./material-history.js";
import { promptImageRole } from "./shot-prompt-images.js";
import { canvasDreaminaImageParameters } from "./gemini-image-models.js";
import { canvasParameterSummary, refreshCanvasParameterMenu, showCanvasParameterMenu } from "./canvas-model-menu.js";
import { mediaNodeSize, packInputs, packPanoramaShelf } from "./storyboard-canvas-geometry.js";
import { canvasBackground } from "./storyboard-canvas-navigation.js";
import { dockNodeEditor } from "./storyboard-canvas-navigation.js";
import { createWireRenderer, materialWirePath } from "./storyboard-canvas-wires.js";
import { mountWireCut } from "./storyboard-wire-cut.js";

// Project canvas inputs. The signed storyboard remains the source for reference slots.
export function shotNodeInputs(nodes, shotId) {
  const text = [], images = [], videos = [], omitted = [];
  for (const node of nodes?.values() || []) {
    const nativeSlot = node.home === shotId && node.slot;
    if (node.removed || !node.targets.has(shotId)) {
      if (nativeSlot) omitted.push(node.slot);
      continue;
    }
    if (node.type === "text") {
      if (!(node.primary && node.home === shotId) && node.text.trim()) text.push(node.text.trim());
      continue;
    }
    if (node.type === "referenceVideo") {
      videos.push({ ...node.asset, id: node.id });
      continue;
    }
    // A slot's original image already enters its own shot through the Plan.
    const asset = node.asset || (!nativeSlot && node.slotImage ? {
      name: node.label, dataUrl: node.slotImage, source: "upload", mediaType: "image"
    } : null);
    if (asset) {
      const imageRole = promptImageRole(node);
      images.push({ ...asset, id: node.id, imageRole, cameraBeat: imageRole==="view" && asset.cameraBeat?.shotId===shotId ? asset.cameraBeat : undefined,
        ...(["character","location"].includes(imageRole) ? {subjectName: node.slot.name} : {}),
        ...(nativeSlot ? {slotType: node.slot.type, slotName: node.slot.name} : {}) });
    }
  }
  return {text, images, videos, omitted};
}

export function composedShotPrompt(base, nodes, shotId) {
  const primary = [...(nodes?.values() || [])].find(n => n.primary && n.home === shotId);
  return [(!primary || primary.targets.has(shotId)) ? base.trim() : "", ...shotNodeInputs(nodes, shotId).text].filter(Boolean).join("\n\n");
}

export function materialNodesForShot(nodes, shot, refs) {
  const home = shot.shotId;
  const seed = (key, type, label, slot) => {
    const id = JSON.stringify([home, key, slot?.name]);
    let node = nodes.get(id);
    if (!node) {
      node = {id, home, type, label, slot, text:"", targets:new Set([home])};
      nodes.set(id,node);
    }
    if (slot) {
      node.slot = slot;
      node.slotImage = slot.image || "";
    }
    return node;
  };
  const primary = seed("text","text","镜头提示词",null);
  primary.primary = true;
  return [primary, ...refs.map(ref => seed(ref.type,"image",ref.name,ref))];
}

export function beatText(shot) {
  return shot.beats.map(b => [
    b.startSeconds + "–" + b.endSeconds + " 秒", b.framing, b.camera, b.visibleAction,
    ...(b.dialogue || []).map(line => line.speaker + "：" + line.text), b.soundDesign
  ].filter(Boolean).join(" · ")).join("\n");
}

export function materialTitle(node) {
  return node.slot?.name || node.asset?.name || node.label;
}

function slotBindingKey(type, name) {
  return type && name ? JSON.stringify([type, name]) : "";
}

function cloneSlotAsset(asset, fallbackName) {
  return {
    mediaType: "image",
    source: asset.source || "upload",
    name: asset.name || fallbackName || "",
    dataUrl: asset.dataUrl,
    ...(asset.width > 0 ? { width: asset.width } : {}),
    ...(asset.height > 0 ? { height: asset.height } : {}),
    ...(asset.projection ? {projection:asset.projection} : {}),
    ...(asset.sizeBytes != null ? { sizeBytes: asset.sizeBytes } : {}),
    ...(asset.durationSeconds != null ? { durationSeconds: asset.durationSeconds } : {})
  };
}

function nodeSlotAsset(node) {
  if (node?.asset?.dataUrl) return node.asset;
  if (node?.slotImage) {
    return {
      mediaType: "image",
      source: "upload",
      name: node.slot?.override?.name || node.slot?.fileName || node.label || "",
      dataUrl: node.slotImage
    };
  }
  return null;
}

/**
 * Fill empty matching character/location slot image nodes without overwriting nodes that already have an image.
 */
export function fillEmptySlotNodes(nodes, { sourceNode = null, seedSlots = [] } = {}) {
  const available = new Map();
  if (sourceNode) {
    if (sourceNode.type === "image") {
      const key = slotBindingKey(sourceNode.slot?.type, sourceNode.slot?.name);
      const asset = nodeSlotAsset(sourceNode);
      if (key && asset) available.set(key, { asset, excludeShotId: "" });
    }
  } else {
    for (const entry of seedSlots) {
      const key = slotBindingKey(entry?.slotType, entry?.slotName);
      if (key && entry?.asset?.dataUrl && !available.has(key)) {
        available.set(key, { asset: entry.asset, excludeShotId: entry.excludeShotId || "" });
      }
    }
    for (const node of nodes?.values() || []) {
      if (node.removed || node.type !== "image") continue;
      const key = slotBindingKey(node.slot?.type, node.slot?.name);
      if (!key || available.has(key)) continue;
      const asset = nodeSlotAsset(node);
      if (asset) available.set(key, { asset, excludeShotId: "" });
    }
  }
  if (!available.size) return [];

  const filled = [];
  for (const node of nodes?.values() || []) {
    if (node.removed || node === sourceNode || node.type !== "image") continue;
    const key = slotBindingKey(node.slot?.type, node.slot?.name);
    const entry = key ? available.get(key) : null;
    if (!entry || (entry.excludeShotId && node.home === entry.excludeShotId)) continue;
    if (node.asset?.dataUrl || node.slotImage) continue;
    setNodeImage(node, cloneSlotAsset(entry.asset, node.label));
    filled.push({ nodeId: node.id, shotId: node.home, slotType: node.slot.type, slotName: node.slot.name });
  }
  return filled;
}

/**
 * Sync a replaced character/location slot image node to all other matching slot nodes,
 * overwriting existing images while skipping removed, unchanged, locked, or busy nodes.
 */
export function syncMatchingSlotNodes(nodes, sourceNode, { canUpdate = () => true } = {}) {
  if (!sourceNode || sourceNode.removed || sourceNode.type !== "image") {
    return { updated: [], skipped: [] };
  }
  const key = slotBindingKey(sourceNode.slot?.type, sourceNode.slot?.name);
  const asset = nodeSlotAsset(sourceNode);
  if (!key || !asset) return { updated: [], skipped: [] };

  const updated = [];
  const skipped = [];
  for (const node of nodes?.values() || []) {
    if (node.removed || node === sourceNode || node.type !== "image") continue;
    if (slotBindingKey(node.slot?.type, node.slot?.name) !== key) continue;
    const currentUrl = nodeSlotAsset(node)?.dataUrl || "";
    if (currentUrl === asset.dataUrl) continue;
    const entry = { nodeId: node.id, shotId: node.home, slotType: node.slot.type, slotName: node.slot.name };
    if (!canUpdate(node)) {
      skipped.push(entry);
      continue;
    }
    setNodeImage(node, cloneSlotAsset(asset, node.label));
    delete node.imageCandidates;
    updated.push({ ...entry, replaced: Boolean(currentUrl) });
  }
  return { updated, skipped };
}

export function nodeSkeleton(label) {
  return '<span class="sc-node-skeleton"><i aria-hidden="true"></i><i aria-hidden="true"></i><small>' + label + '</small></span>';
}
function materialIcon(type) {
  const path = type === "text" ? "M4 5h16M4 10h16M4 15h16M4 20h9" : "M3 4h18v16H3zM4 18l5-6 4 4 3-5 4 6M15 8h1";
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="'+path+'"/></svg>';
}

export function mountMaterialNodes({root, plan, view, position, columnBounds, sourceOrigin, references, settingsChanged, escape: e, selectShot, resizeLane, layoutChanged, redrawGraph, mediaResized, selectionChanged, bindReferencePlayback, inputsChanged, slotsAutoFilled, locked = () => false, shotLocked: isShotLocked, nodeLocked: isNodeLocked, readImage, readText, basePrompt, imageTools}) {
  const shotBounds = id => (typeof columnBounds === "function" ? columnBounds(id) : position(id));
  const nodes = view.nodes ||= new Map();
  const viewport = root.querySelector(".sc-viewport"), layer = root.querySelector(".sc-materials");
  const panel = root.querySelector(".sc-material-editor"), menu = root.querySelector(".sc-add-menu");
  const drawInputWires = createWireRenderer(root.querySelector(".sc-input-lines"));
  const active = () => nodes.get(view.materialId);
  const shot = () => plan.shotPlan.find(s => s.shotId === view.shotId);
  const shotLocked = id => Boolean(id && (typeof isShotLocked === "function" ? isShotLocked(id) : locked(id)));
  const nodeLocked = n => Boolean(n && (typeof isNodeLocked === "function" ? isNodeLocked(n) : locked(n)));
  let visible = [], connecting, newPosition, menuShot, linkNew, pickingFor, ignorePortClick, disposed = false;
  let closeHistory, inlineVideo, releaseReferencePlayer;
  let editingImageLinks = false;
  const placed = new Map(), groups = new Map(), slotCounts = new Map();
  const nodeName = n => n.type === "referenceVideo" ? "参考视频" : n.type === "text" ? "文字节点" : ({panorama:"720° 全景图",view:"全景视角",continuity:"上一镜尾帧"})[promptImageRole(n)] || "图片节点";
  const imageOf = n => n.type === "referenceVideo" ? n.asset.poster.dataUrl : n.asset?.dataUrl || n.slotImage;
  function syncReplacedSlot(n) {
    const { updated, skipped } = syncMatchingSlotNodes(nodes, n, {
      canUpdate: peer => !nodeLocked(peer) && !activity(peer)
    });
    if (updated.length || skipped.length) {
      slotsAutoFilled?.(updated, {
        sourceNode: n,
        skipped,
        replaced: updated.some(item => item.replaced)
      });
    }
  }
  for (const shot of plan.shotPlan) materialNodesForShot(nodes,shot,references(shot));
  const slots = new Map(), measuredImages = new WeakMap();
  function sizeOf(n) {
    if (n.type === "referenceVideo") return mediaNodeSize(n.asset.width, n.asset.height);
    const img = placed.get(n.id)?.querySelector("img");
    const url = imageOf(n);
    if (img?.naturalWidth) {
      const size = mediaNodeSize(img.naturalWidth, img.naturalHeight);
      measuredImages.set(n, {url, size});
      return size;
    }
    const cached = measuredImages.get(n);
    if (cached && cached.url === url) return cached.size;
    if (n.asset?.width > 0 && n.asset?.height > 0) return mediaNodeSize(n.asset.width,n.asset.height);
    if (url) return mediaNodeSize(16, 9);
    return mediaNodeSize(1, 1);
  }
  function pack() {
    for (const [id, peers] of groups) {
      const packed = packInputs(peers, sizeOf);
      slots.set(id, packed);
      resizeLane(id, packed.laneWidth);
    }
  }
  function box(n) {
    const p = sourceOrigin(n.home), slot = slots.get(n.home).boxes.get(n.id);
    const delta = view.layoutPreview?.nodes.get(n.id);
    const dx = (n.dx || 0) + (delta?.x || 0), dy = (n.dy || 0) + (delta?.y || 0);
    return {...slot, x:p.x + slot.x + dx, y:p.y + p.height / 2 + slot.y + dy};
  }
  function arrangement() {
    const shots = new Map(), shifts = new Map();
    let shiftX = 0;
    for (const [id, peers] of groups) {
      const inputs = [], panoramas = [], views = [];
      for (const n of peers) {
        const role = promptImageRole(n);
        const pendingPanorama = n.type === "image" && n.custom && !n.asset && n.label === "720° 全景图";
        if (role === "panorama" || pendingPanorama) panoramas.push(n);
        else if (role === "view") views.push(n);
        else inputs.push(n);
      }
      const startTime = n => n.asset?.cameraBeat?.startSeconds ?? Number.MAX_SAFE_INTEGER;
      views.sort((a,b) => startTime(a) - startTime(b));
      const base = slots.get(id);
      const packed = panoramas.length || views.length
        ? packPanoramaShelf(inputs, panoramas.concat(views), sizeOf, position(id)) : base;
      shiftX += packed.laneWidth - base.laneWidth;
      const offset = view.offsets.get(id);
      shots.set(id, {x:shiftX - (offset?.x || 0), y:-(offset?.y || 0)});
      for (const n of peers) {
        const before = base.boxes.get(n.id), after = packed.boxes.get(n.id);
        shifts.set(n.id, {x:shiftX + after.x - before.x - (n.dx || 0), y:after.y - before.y - (n.dy || 0)});
      }
    }
    return {shots, nodes:shifts};
  }
  let mediaFrame;
  layer.addEventListener("load", event => {
    if (event.target.tagName !== "IMG" || mediaFrame) return;
    mediaFrame = requestAnimationFrame(() => { mediaFrame = 0; pack(); mediaResized(); });
  }, true);
  function layout() {
    const lines = [];
    const sorted = visible.map(n => ({ n, b: box(n) })).sort((a, b) => (a.b.y + a.b.height / 2) - (b.b.y + b.b.height / 2));
    const targetOrder = new Map();
    for (const { n, b } of sorted) {
      const el = placed.get(n.id);
      el.style.width=b.width+"px"; el.style.height=b.height+"px";
      el.style.transform = 'translate('+b.x+'px,'+b.y+'px)';
      for (const id of n.targets) {
        const p = position(id);
        const flowing = !view.deselected && (view.materialId ? view.materialId === n.id : view.shotId === id);
        const order = targetOrder.get(id) || 0;
        targetOrder.set(id, order + 1);
        lines.push({key:JSON.stringify([n.id,id]), flowing, order, cuttable:true, className:"sc-material-line",
          d:materialWirePath(b.x+b.width,b.y+b.height/2,p.x,p.y+p.height/2)});
      }
    }
    if (connecting?.inlet) {
      const p=position(connecting.inlet);
      lines.push({key:"preview", className:"sc-wire-active", d:materialWirePath(connecting.x,connecting.y,p.x,p.y+p.height/2)});
    } else if (connecting) {
      const b = box(connecting.node);
      lines.push({key:"preview", className:"sc-wire-active", d:materialWirePath(b.x+b.width,b.y+b.height/2,connecting.x,connecting.y)});
    }
    drawInputWires(lines);
    dock();
    layoutChanged();
  }
  function dock() {
    const n = active();
    if (!n || panel.hidden) return;
    const bounds = box(n);
    if (n.type === "referenceVideo") bounds.height += 22 / view.scale;
    dockNodeEditor(panel,bounds,viewport,view);
  }
  function activity(n) {
    if (n.busy) return n.type === "text" ? "正在起草" : n.busy;
    if (n.imageTaskId && imageTools.task(n)?.active) return "正在生成图片";
    if (n.primary && basePrompt.running(n.home)) return "正在起草";
    return "";
  }
  function paintCard(n,el) {
    const url = imageOf(n), loading = activity(n);
    const slotKey = n.type === "image" ? slotBindingKey(n.slot?.type, n.slot?.name) : "";
    const replaceLabel = slotKey && (slotCounts.get(slotKey) || 0) > 1 ? "替换素材（同步同名节点）" : "替换素材";
    const replaceButton = n.type === "image" && url
      ? `<button type="button" class="sc-replace-image sc-image-swap" data-material-replace="${e(n.id)}" aria-label="${replaceLabel}"${nodeLocked(n) || loading ? " disabled" : ""}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m7 4-4 4h18M17 20l4-4H3"/></svg>
        </button><button type="button" class="sc-replace-image sc-image-clock" data-material-history="${e(n.id)}" aria-label="节点历史" aria-haspopup="dialog" aria-expanded="false">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4v5h5M3.5 9a9 9 0 1 1 .2 7M12 7v5l3.5 2.5"/></svg>
        </button>` : "";
    const viewButton = url && promptImageRole(n) === "panorama" && !loading
      ? `<button type="button" class="sc-panorama-pick" data-pick-panorama="${e(n.id)}">选取视角</button>` : "";
    const video = n.type === "referenceVideo";
    const playingCard = video && !view.deselected && view.materialId === n.id;
    const roleBadge = video ? n.asset.durationSeconds.toFixed(1) + "s" : n.slot?.type || (n.type === "text" ? "提示词" : ({ panorama: "全景", view: "视角", continuity: "衔接" })[promptImageRole(n)] || "图片");
    const markup = '<button type="button" class="sc-material-card" data-material="'+e(n.id)+'" data-mat-type="'+e(n.type)+'" aria-busy="'+Boolean(loading)+'" aria-pressed="'+(view.materialId === n.id)+'"><span class="sc-material-label"><i aria-hidden="true">'+(video?'▶':n.type === 'text'?'≡':'▧')+'</i>'+nodeName(n)+'<small>'+e(n.slot?.type || n.home)+'</small></span>'+
      (playingCard ? '<video playsinline preload="metadata" draggable="false"></video><span role="status" data-ref-playback-error></span>' :
        video ? `<img draggable="false" alt="${e(n.label)}" src="${e(url)}"><span class="sc-ref-play" aria-hidden="true">▶</span>` :
        n.type === 'image' && url ? '<img draggable="false" alt="'+e(n.label)+'" src="'+e(url)+'">' :
        n.type === 'text' && n.text ? '<span class="sc-text-excerpt">'+e(n.text)+'</span>' :
        '<span class="sc-material-placeholder" aria-hidden="true">'+materialIcon(n.type)+'</span>')+
      '<strong><span class="sc-mat-name">'+e(materialTitle(n))+'</span><em class="sc-mat-kind">'+e(roleBadge)+'</em></strong>'+(loading ? nodeSkeleton(loading) : '')+'</button>'+(playingCard ? shotPlayerControls() : '')+replaceButton+viewButton+'<button type="button" class="sc-port sc-out" data-output="'+e(n.id)+'" aria-label="连接'+e(n.label)+'到镜头" title="拖到镜头，或点选连接"></button>';
    if (el._markup !== markup) { el.innerHTML = markup; el._markup = markup; }
    el.classList.toggle("sc-selected",view.materialId === n.id);
  }
  function render() {
    const defaults = materialNodesForShot(nodes,shot(),references(shot()));
    const base = basePrompt.read(view.shotId);
    if (!defaults[0].removed && base !== undefined) defaults[0].text = base;
    groups.clear();
    slotCounts.clear();
    for (const shot of plan.shotPlan) groups.set(shot.shotId, []);
    visible = [...nodes.values()].filter(node => !node.removed);
    for (const node of visible) {
      groups.get(node.home).push(node);
      if (node.type === "image") {
        const key = slotBindingKey(node.slot?.type, node.slot?.name);
        if (key) slotCounts.set(key, (slotCounts.get(key) || 0) + 1);
      }
    }
    const keep = new Set(visible.map(n=>n.id));
    for (const [id,el] of placed) if (!keep.has(id)) {el.remove(); placed.delete(id);}
    for (const n of visible) {
      if (!placed.has(n.id)) {
        const el = document.createElement("div");
        el.className = "sc-material"; layer.append(el); placed.set(n.id,el);
      }
      paintCard(n,placed.get(n.id));
    }
    pack();
    redrawGraph();
    // Only the selected clip owns a Blob URL. Keep it across editor and link updates.
    const selected = active();
    const frame = !view.deselected && selected?.type === "referenceVideo" && !selected.removed
      ? placed.get(selected.id) : null;
    const video = frame?.querySelector("video");
    if (inlineVideo !== video) {
      releaseReferencePlayer?.();
      inlineVideo = video;
      releaseReferencePlayer = video ? mountReferencePlayer(video, selected.asset) : null;
      if (video) bindReferencePlayback(frame, video, box(selected));
    }
    const n = active(), text = panel.querySelector("[data-material-text]");
    if (n && !panel.hidden && (panel.dataset.activity !== activity(n) || panel.dataset.locked !== String(nodeLocked(n)))) editor();
    else if(n && text && text.value !== n.text) text.value=n.text;
  }
  function close(selectVideo = false) {
    const changed = Boolean(view.materialId) || Boolean(view.deselected) !== !selectVideo;
    view.materialId = null;
    view.deselected = !selectVideo;
    panel.hidden = true;
    hideMenu();
    selectionChanged(changed);
    render();
  }
  function selectNode(n,focus = false, showLinks = false) {
    if (!n) return;
    if (n.home !== view.shotId) {
      selectShot(n.home,false);
      if(n.home !== view.shotId) return;
    }
    const changed = view.materialId !== n.id || view.deselected;
    editingImageLinks = n.type === "image" && showLinks;
    view.materialId = n.id; view.deselected = false; hideMenu(); selectionChanged(changed);
    render(); editor();
    const target = focus && panel.querySelector("textarea");
    (target || viewport).focus({preventScroll:true});
  }
  function imageParameters(node,load) {
    return canvasDreaminaImageParameters(imageTools.parameters(node,load),node.imageParameters);
  }
  function imageEditor(n, disabled) {
    const choices = imageTools.choices;
    const choice = n.choice || 0;
    const subject = n.slot || choices[choice];
    const gallery = choices.map((ref,i) => ref.image
      ? `<option value="${i}">${e(ref.name)}</option>` : "").join("");
    const pickImage = !n.slot && gallery ? `<select aria-label="从分镜选图" data-material-gallery${disabled}><option value="">从分镜选图</option>${gallery}</select>` : "";
    const upload = n.custom && !imageOf(n) ? `<button type="button" data-material-upload${disabled}>＋ 上传图片</button>` : "";
    const library = imageTools.pickFromLibrary ? `<button type="button" data-material-library${disabled}>从资料库选图</button>` : "";
    const source = upload || library || pickImage ? `<div class="sc-node-actions">${upload}${library}${pickImage}</div>` : "";
    if (!subject) return source;
    const params = imageParameters(n);
    const candidates = n.imageCandidates || [];
    const subjects = choices.map((ref,i) =>
      `<option value="${i}"${i === choice ? " selected" : ""}>${e(ref.type)} · ${e(ref.name)}</option>`).join("");
    return `${source}
      ${candidates.length > 1 ? '<div class="sc-image-candidates" role="group" aria-label="候选图片">' + candidates.map((asset,i) =>
        '<button type="button" data-material-candidate="'+i+'" aria-label="采用候选图 '+(i+1)+'" aria-pressed="'+(asset.dataUrl === n.asset?.dataUrl)+'"'+disabled+'><img src="'+e(asset.dataUrl)+'" alt=""></button>').join('')+'</div>' : ''}
      <textarea aria-label="图片提示词" data-material-image-prompt placeholder="描述要生成的图片"${disabled}>${e(n.imagePrompt ?? imageTools.prompt(subject, imageOf(n), params.count))}</textarea>
      <div class="sc-node-generate"><button type="button" class="sc-model-choice" data-material-model aria-label="选择图片模型" aria-haspopup="menu" aria-expanded="false"${disabled}>${imageTools.modelButtonContent()}</button>
        <button type="button" class="sc-model-choice sc-parameter-choice" data-material-parameters aria-label="图片生成参数" aria-haspopup="dialog" aria-expanded="false"${disabled}>${canvasParameterSummary(params.summary,e)}</button>
        ${n.slot ? "" : `<select aria-label="生图对象" data-material-subject${disabled}>${subjects}</select>`}
        <span class="sc-generate-control">
          <button type="button" class="sc-node-primary" data-material-generate aria-label="生成图片" aria-describedby="materialImageCreditTip"${disabled}><span>${activity(n) || "生成"}</span><span class="sc-credit-price" hidden></span></button>
          <span class="sc-credit-tip" id="materialImageCreditTip" role="tooltip"></span>
        </span>
      </div>`;
  }
  function refreshParameters() {
    const node = active(), trigger = panel.querySelector("[data-material-parameters]");
    if (!node || !trigger) return;
    trigger.innerHTML = canvasParameterSummary(imageParameters(node).summary,e);
    refreshCanvasParameterMenu(trigger);
    imageTools.refreshCredits?.();
  }
  function openParameters(node, trigger) {
    showCanvasParameterMenu(trigger, {
      escape:e, groups:() => imageParameters(node,true).groups,
      select(key,value) {
        if (active() !== node || nodeLocked(node) || activity(node)) return;
        const params = imageParameters(node);
        node.imageParameters = { count:params.count, size:params.size, ratio:params.outputAspectRatio, model:params.model };
        if (key === "count") node.imageParameters.count = Number(value);
        if (key === "ratio") node.imageParameters.ratio = value;
        if (key === "resolution") node.imageParameters.size = value;
        if (key === "count" && node.imagePrompt == null) {
          const ref = node.slot || imageTools.choices[node.choice || 0];
          panel.querySelector("[data-material-image-prompt]").value = imageTools.prompt(ref,imageOf(node),Number(value));
        }
        refreshParameters();
        settingsChanged();
      }
    });
  }
  function editor() {
    const n = active();
    panel.hidden = !n;
    if (!n) return;
    panel.dataset.activity = activity(n);
    panel.dataset.locked = String(nodeLocked(n));
    const disabled = nodeLocked(n) || panel.dataset.activity ? " disabled" : "";
    const closeButton = '<button type="button" data-material-close aria-label="取消选中节点">×</button>';
    const image = n.type === "image";
    panel.classList.toggle("sc-image-editor", image && !editingImageLinks);
    panel.classList.toggle("sc-reference-links", n.type === "referenceVideo");
    if (image && !editingImageLinks) {
      panel.innerHTML = closeButton + imageEditor(n,disabled);
    } else {
      panel.innerHTML = n.type === "referenceVideo" ? connectionControls(n, closeButton)
        : `<header><div><small>${nodeName(n)}</small><strong>${e(materialTitle(n))}</strong></div>${closeButton}</header>${image ? "" : textEditor(n,disabled)}${connectionControls(n)}`;
      panel.querySelector("[data-material-target]").value = n.linkChoice || view.shotId;
    }
    panel.insertAdjacentHTML("beforeend", `<p role="status" data-material-status>${e(n.error || "")}</p>`);
    imageTools.refreshCredits?.();
    dock();
  }
  function connectionControls(n, closeButton = "") {
    const busy = Boolean(activity(n));
    const busyAttr = busy ? " disabled" : "";
    const targetChoice = n.linkChoice || view.shotId;
    const linkDisabled = busy || shotLocked(targetChoice) ? " disabled" : "";
    const deleteDisabled = busy || nodeLocked(n) ? " disabled" : "";
    const targets = [...n.targets].join("、");
    const flags = plan.shotPlan.map(s => `<option value="${e(s.shotId)}">${e(s.shotId)}${n.targets.has(s.shotId) ? " · 已连接" : ""}</option>`).join("");
    return `<footer><span class="sc-linked" title="${e(targets)}">${targets ? "已连 "+e(targets) : "尚未连接"}</span>
      <select data-material-target aria-label="目标镜头"${busyAttr}>${flags}</select>
      <button type="button" data-material-link${linkDisabled}>${n.targets.has(targetChoice) ? "断开" : "连接"}</button>
      <button type="button" data-material-delete aria-label="删除节点"${deleteDisabled}>删除</button>${closeButton}
    </footer>`;
  }
  function textEditor(n,disabled) {
    return `<div class="sc-node-actions">
      <button type="button" data-material-script${disabled}>取用分镜文字</button>
      <button type="button" data-sc-presets="prompt"${disabled}>预设提示词</button>
      ${n.primary ? `<button type="button" data-material-draft${disabled}>${panel.dataset.activity || "按分镜起草"}</button>` : ""}
      </div><textarea data-material-text aria-label="节点文字" placeholder="写下动作、对白或画面要求…"${disabled}>${e(n.text)}</textarea>`;
  }
  function openMenu(id, clientX, clientY, drop, linked = false) {
    if (linked && shotLocked(id)) return;
    if (id !== view.shotId) selectShot(id,false);
    if (id !== view.shotId) return;
    const r = viewport.getBoundingClientRect();
    const x=clientX-r.left, y=clientY-r.top;
    newPosition = drop ? {x:(x-view.x)/view.scale, y:(y-view.y)/view.scale} : null;
    linkNew=linked; menuShot=id; menu.hidden=false;
    menu.style.left=Math.max(6,Math.min(x,viewport.clientWidth-menu.offsetWidth-6))+"px";
    menu.style.top=Math.max(6,Math.min(y+5,viewport.clientHeight-menu.offsetHeight-6))+"px";
    root.querySelector("[data-sc-add]").setAttribute("aria-expanded","true");
    menu.querySelector("button").focus({preventScroll:true});
  }
  function stopPicking() {
    pickingFor=null;
    viewport.classList.remove("sc-picking");
    root.querySelector(".sc-pick-notice").hidden=true;
  }
  function hideMenu() {
    menu.hidden=true;
    root.querySelector("[data-sc-add]").setAttribute("aria-expanded","false");
  }
  // Adding a node can change the automatic spacing of a column. Keep existing nodes under the same world coordinates.
  function editNodeSet(mutate) {
    const previous = visible.map(n=>[n,box(n)]);
    const columns = plan.shotPlan.map(s=>[s.shotId,position(s.shotId)]);
    mutate(); render();
    for (const [n,before] of previous) {
      if (!nodes.has(n.id) || nodes.get(n.id).removed) continue;
      const after = box(n);
      n.dx=(n.dx || 0)+before.x-after.x; n.dy=(n.dy || 0)+before.y-after.y;
    }
    for (const [id,before] of columns) {
      const after=position(id);
      if (before.x===after.x && before.y===after.y) continue;
      const offset=view.offsets.get(id);
      view.offsets.set(id,{x:(offset?.x || 0)+before.x-after.x,y:(offset?.y || 0)+before.y-after.y});
    }
    redrawGraph();
  }
  function insert(n,center) {
    editNodeSet(()=>nodes.set(n.id,n));
    if(center){
      const b=box(n); n.dx=center.x-b.x-b.width/2; n.dy=center.y-b.y-b.height/2;
    }
    selectNode(n); inputsChanged("image");
    return n;
  }
  function addMedia(home, assets, anchor, columns = 1, {panoramaSource = null, replaceViews = false, connectToShot = Boolean(panoramaSource), select = false, preferLeft = false, pasted = false} = {}) {
    if (panoramaSource && !canChangeLink(panoramaSource,home)) throw Error("镜头或全景图正在处理，请稍后再使用此视角。");
    if (disposed || !assets.length) return [];
    const oldViews = replaceViews ? [...nodes.values()].filter(n => !n.removed && n.targets.has(home) && promptImageRole(n)==="view" &&
      (!n.asset?.cameraBeat || n.asset.cameraBeat.shotId !== home || assets.some(a=>a.cameraBeat.startSeconds===n.asset.cameraBeat.startSeconds))) : [];
    if (oldViews.some(n=>!canChangeLink(n,home))) throw Error("旧取景图正在处理，请稍后再采用。");
    const added = assets.map(asset => {
      const node = {id:crypto.randomUUID(), home, custom:true, targets:new Set(connectToShot ? [home] : [])};
      if (asset?.mediaType === "text") return {...node, type:"text", text:asset.text, label:asset.name};
      return {...node, type:asset?.mediaType === "video" ? "referenceVideo" : "image", text:"",
        label:asset?.name || "720° 全景图", asset, imageAt:Date.now()};
    });
    const homeBoxes = visible.filter(n => n.home === home).map(box);
    const occupied = [...visible.map(box), ...plan.shotPlan.map(s=>shotBounds(s.shotId))];
    editNodeSet(()=>{
      for (const n of oldViews) n.targets.delete(home);
      if (panoramaSource) panoramaSource.targets.add(home);
      for (const node of added) nodes.set(node.id,node);
    });
    const sizes = added.map(box);
    const cell = {width:Math.max(...sizes.map(b=>b.width)), height:Math.max(...sizes.map(b=>b.height))};
    const totalW = Math.min(columns,added.length)*(cell.width+32)-32;
    const totalH = Math.ceil(added.length/columns)*(cell.height+64)-64;
    const overlaps = (left,top,b) => left < b.x+b.width+24 && left+totalW > b.x-24 && top < b.y+b.height+48 && top+totalH > b.y-48;
    let x, y;
    if (pasted && !connectToShot) {
      x = (viewport.clientWidth / 2 - view.x) / view.scale - totalW / 2;
      y = (viewport.clientHeight / 2 - view.y) / view.scale - totalH / 2;
      for (const b of occupied.sort((a,b) => a.y-b.y)) {
        if (overlaps(x,y,b)) y = b.y + b.height + 64;
      }
    } else if (preferLeft) {
      const leftPeers = homeBoxes.filter(b => b.x + b.width <= anchor.x - 40);
      if (leftPeers.length) {
        const rightEdge = Math.max(...leftPeers.map(b => b.x + b.width));
        x = rightEdge - totalW;
        y = Math.max(...leftPeers.map(b => b.y + b.height)) + 48;
      } else {
        x = anchor.x - totalW - 120;
        y = anchor.y;
      }
      if (pasted || added[0].type === "referenceVideo") {
        // The inspector docks below the shot. Keep even the last pasted row above it.
        const spare = anchor.height - totalH;
        y = anchor.y + (pasted && spare < 0 ? spare : spare / 2);
        const left = Math.min(x, ...leftPeers.map(b => b.x - totalW - 100));
        if (!occupied.some(b => overlaps(left,y,b))) x = left;
        else for (const b of occupied.sort((a,b) => (b.y+b.height) - (a.y+a.height))) {
          if (overlaps(x,y,b)) y = b.y - totalH - 64;
        }
      } else {
        for (const b of occupied.sort((a,b)=>a.y-b.y)) {
          if (overlaps(x,y,b)) y = b.y + b.height + 48;
        }
      }
    } else {
      x = anchor.x + anchor.width + 48;
      y = anchor.y;
      if (occupied.some(b=>overlaps(x,y,b))) {
        x=anchor.x; y=anchor.y+anchor.height+64;
        for (const b of occupied.sort((a,b)=>a.y-b.y)) {
          if (overlaps(x,y,b)) y=b.y+b.height+64;
        }
      }
    }
    added.forEach((n,i)=>{
      const b=box(n);
      n.dx=x+(i%columns)*(cell.width+32)-b.x;
      n.dy=y+Math.floor(i/columns)*(cell.height+64)-b.y;
    });
    if (select) selectNode(added[0]);
    else render();
    inputsChanged("image");
    return added;
  }
  function evadeRect(rect, { padding = 48 } = {}) {
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    const padX = 24, padY = 24;
    const overlapsRect = (b, r) =>
      b.x < r.x + r.width + padX && b.x + b.width > r.x - padX &&
      b.y < r.y + r.height + padY && b.y + b.height > r.y - padY;
    const sorted = visible.map(n => ({ n, b: box(n) })).sort((a, b) => a.b.y - b.b.y);
    const blockers = [{ x: rect.x, y: rect.y, width: rect.width, height: rect.height }];
    let moved = false;
    for (const item of sorted) {
      let { x, y, width, height } = item.b;
      let shifted = false;
      for (const blocker of blockers) {
        if (overlapsRect({ x, y, width, height }, blocker)) {
          y = Math.max(y, blocker.y + blocker.height + padding);
          shifted = true;
        }
      }
      if (shifted) {
        item.n.dy = (item.n.dy || 0) + (y - item.b.y);
        blockers.push({ x, y, width, height });
        moved = true;
      }
    }
    if (moved) {
      layout();
      settingsChanged();
    }
    return moved;
  }
  function add(type) {
    if ((linkNew && shotLocked(menuShot)) || menuShot !== view.shotId) return;
    const home = view.shotId;
    const n = {id:crypto.randomUUID(),type,home,custom:true,text:"",label:type==="image"?"参考图片":"补充文字",targets:new Set(linkNew ? [home] : [])};
    insert(n,newPosition);
    if(type==="text")panel.querySelector("textarea")?.focus({preventScroll:true});
    newPosition=null;
  }
  function copyOf(n) {
    const b=box(n), ref=n.slot;
    const choice=ref ? imageTools.choices.findIndex(r=>r.type===ref.type && r.name===ref.name) : n.choice;
    const dataUrl=imageOf(n);
    return {type:n.type,text:n.text,label:materialTitle(n),choice:choice>=0?choice:undefined,
      asset:n.asset || (dataUrl ? {dataUrl,name:ref?.fileName || n.label,source:"upload",mediaType:"image"} : undefined),
      imageCandidates:n.imageCandidates, imageParameters:n.imageParameters,
      imagePrompt:n.imagePrompt,center:{x:b.x+b.width/2,y:b.y+b.height/2}};
  }
  function paste(copy) {
    const {center,...content}=copy;
    center.x+=28/view.scale; center.y+=28/view.scale;
    insert({...content,id:crypto.randomUUID(),home:view.shotId,custom:true,targets:new Set()},center);
    viewport.focus({preventScroll:true});
  }
  function duplicateAt(n) {
    if(activity(n))return null;
    const {center,...content}=copyOf(n);
    return insert({...content,id:crypto.randomUUID(),home:n.home,custom:true,targets:new Set()},center);
  }
  function remove(n) {
    if (!n || nodeLocked(n) || activity(n)) return;
    close();
    editNodeSet(() => {
      if (n.custom) nodes.delete(n.id);
      else {
        // A signed slot is seeded on every mount. Keep just its identity and the omitted input.
        const { id, home, type, label, slot, primary } = n;
        nodes.set(id, { id, home, type, label, slot, primary, text:"", targets:new Set(), removed:true });
      }
    });
    inputsChanged("image");
    viewport.focus({preventScroll:true});
  }
  function canChangeLink(n,id) {
    return n && !n.removed && !shotLocked(id) && !activity(n);
  }
  function refreshLinks() { render(); editor(); inputsChanged("image"); }
  function changeLink(n,id,connected) {
    if (!canChangeLink(n,id)) return;
    if (connected) n.targets.add(id); else n.targets.delete(id);
    refreshLinks();
  }
  const disposeCut = mountWireCut(viewport, {
    canCut: (nodeId,id) => canChangeLink(nodes.get(nodeId),id),
    disconnect(links) {
      let changed = false;
      for (const [nodeId,id] of links) {
        const node = nodes.get(nodeId);
        if (canChangeLink(node,id) && node.targets.delete(id)) changed = true;
      }
      if (changed) refreshLinks();
    }
  });
  function chooseImage(n) {
    if (!n || nodeLocked(n) || activity(n)) return;
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "image/png,image/jpeg,image/webp";
    picker.addEventListener("change", () => {
      const file = picker.files[0];
      if (file && !disposed && nodes.has(n.id) && !nodeLocked(n) && !activity(n)) {
        void replaceImage(n, () => readImage(file), "正在读取图片");
      }
    }, {once:true});
    picker.click();
  }
  async function replaceImage(n, makeAsset, label = "正在生成图片") {
    if (n.busy) return;
    n.busy = label; n.error = ""; render(); if (active() === n) editor(); inputsChanged("image");
    try {
      const asset = await makeAsset();
      if (nodes.has(n.id)) {
        n.imageCandidates = Array.isArray(asset) && asset.length > 1 ? asset : undefined;
        setNodeImage(n, Array.isArray(asset) ? asset[0] : asset);
        syncReplacedSlot(n);
      }
    } catch(err) { n.error = err.message || "图片读取失败"; }
    finally {
      n.busy = false;
      delete n.imageTaskId;
      if (!disposed) { render(); if(active() === n) editor(); }
      inputsChanged("image");
    }
  }
  async function replaceText(n, file) {
    if (!n || n.type !== "text" || n.busy || !nodes.has(n.id) || nodeLocked(n) || activity(n)) return;
    n.busy = "正在读取文本"; n.error = ""; render(); if (active() === n) editor();
    try {
      const raw = await (readText ? readText(file) : file.text());
      if (!disposed && nodes.has(n.id)) {
        n.text = String(raw ?? "").replace(/\r\n?/g, "\n");
        if (n.primary && n.home === view.shotId) basePrompt.write(n.text);
        paintCard(n, placed.get(n.id));
        inputsChanged("text");
      }
    } catch (err) { n.error = err?.message || "文本读取失败"; }
    finally {
      n.busy = false;
      if (!disposed) { render(); if (active() === n) editor(); }
    }
  }
  function refreshJobs() {
    render();
    for (const n of nodes.values()) {
      if (n.busy || (!n.imageTaskId && !(n.custom && n.type === "image" && !n.asset && !n.error))) continue;
      const job = imageTools.task(n);
      if (job?.active && !n.imageTaskId) { n.imageTaskId=job.task.taskId; settingsChanged(); }
      if (job && !job.active) void replaceImage(n, () => imageTools.result(job.task), "正在读取结果");
    }
  }
  root.addEventListener("click", ev => {
    const b = ev.target.closest("button"); if (!b) return;
    const d = b.dataset, n = active();
    if ((d.input || d.output) && ignorePortClick) return;
    if (d.scAdd !== undefined || d.input !== undefined) {
      if (!menu.hidden) hideMenu();
      else {
        const r=b.getBoundingClientRect();
        if(d.input) openMenu(d.input,r.right,r.bottom,false,true);
        else {
          const bounds=viewport.getBoundingClientRect();
          openMenu(view.shotId,bounds.left+10,r.top,true);
          newPosition={x:(viewport.clientWidth/2-view.x)/view.scale,y:(viewport.clientHeight/2-view.y)/view.scale};
        }
      }
    } else if (d.scUploadVideo !== undefined) hideMenu();
    else if (d.newMaterial) add(d.newMaterial);
    else if (d.material !== undefined || d.output !== undefined) {
      const target=nodes.get(d.material || d.output);
      if (pickingFor && target) {
        const id=pickingFor;
        stopPicking();
        changeLink(target,id,true);
        selectShot(id,false);
      } else if (d.material && inlineVideo && target === active()) {
        if (inlineVideo.paused || inlineVideo.ended) playShotPreview(inlineVideo);
        else inlineVideo.pause();
      } else selectNode(target,false,d.output !== undefined);
    }
    else if (d.materialClose !== undefined) close();
    else if (d.materialHistory !== undefined) {
      const target = nodes.get(d.materialHistory);
      const expanded = b.getAttribute("aria-expanded") === "true";
      closeHistory?.();
      if (!target || expanded) return;
      const locked = () => disposed || target.removed || nodes.get(target.id) !== target || nodeLocked(target) || !!activity(target);
      closeHistory = openImageHistory(b, target, locked, entry => {
        setNodeImage(target, entry.asset, entry.at ?? null);
        syncReplacedSlot(target);
        render();
        if (active() === target) editor();
        inputsChanged("image");
      });
    }
    else if (d.materialReplace !== undefined) {
      const target = nodes.get(d.materialReplace);
      selectNode(target);
      chooseImage(target);
    }
    else if (n && d.materialUpload !== undefined) chooseImage(n);
    else if (n && d.materialLibrary !== undefined && imageTools.pickFromLibrary && !nodeLocked(n) && !activity(n)) {
      void imageTools.pickFromLibrary(n).then((asset) => {
        if (asset && !disposed && nodes.has(n.id) && !nodeLocked(n) && !activity(n)) {
          void replaceImage(n, async () => asset, "正在读取资料图");
        }
      });
    }
    else if (n && d.materialParameters !== undefined) openParameters(n,b);
    else if (n && d.materialCandidate !== undefined && !nodeLocked(n) && !activity(n)) {
      setNodeImage(n, n.imageCandidates[Number(d.materialCandidate)]);
      syncReplacedSlot(n);
      render(); editor(); inputsChanged("image");
    }
    else if (n && d.materialModel !== undefined) imageTools.chooseModel(b);
    else if (n && d.materialLink !== undefined) {
      const id = panel.querySelector("[data-material-target]").value;
      changeLink(n,id,!n.targets.has(id));
    } else if (n && !nodeLocked(n) && !activity(n)) {
      if (d.materialDraft !== undefined) {
        n.busy=true; n.error=""; render(); editor();
        void basePrompt.draft(n.home).then(drafted => {
          if (typeof drafted === "string" && !disposed && nodes.has(n.id)) n.text = drafted;
        }).catch(err=>{n.error=err.message;}).finally(()=>{
          n.busy=false;
          if(!disposed) { render(); if(active()===n) editor(); }
        });
      }
      if (d.materialScript !== undefined) {
        const ta=panel.querySelector("[data-material-text]");
        ta.setRangeText(beatText(plan.shotPlan.find(s=>s.shotId===n.home)),ta.selectionStart,ta.selectionEnd,"end");
        ta.dispatchEvent(new Event("input",{bubbles:true})); ta.focus();
      }
      if (d.materialDelete !== undefined) remove(n);
      if (d.materialGenerate !== undefined) {
        const p = panel.querySelector("[data-material-image-prompt]").value.trim();
        if (!p) {panel.querySelector("[data-material-status]").textContent="请先填写图片提示词。";return;}
        const ref = n.slot || imageTools.choices[n.choice || 0];
        const options = imageParameters(n);
        if (options.direct && !options.supported) {
          panel.querySelector("[data-material-status]").textContent="请重新选择当前模型支持的画幅和分辨率。";
          return;
        }
        // Pass the displayed tier explicitly, including the catalogue default.
        const source = options.direct && options.size
          ? {...n,imageParameters:{...n.imageParameters,model:options.model,size:options.size}} : n;
        void replaceImage(n, () => imageTools.generate(ref, p, imageOf(n), n.asset?.name || n.label, source, taskId => {
          n.imageTaskId = taskId;
          inputsChanged("task");
        }));
      }
    }
    if (!b.closest(".sc-add-menu") && d.scAdd === undefined && d.input === undefined) hideMenu();
  });
  // The embedded production form owns bubbling clicks, so handle its canvas action on capture.
  viewport.addEventListener("click",ev=>{
    if(!ev.target.closest("[data-sc-pick]") || shotLocked(view.shotId))return;
    pickingFor=view.shotId;
    close(); viewport.classList.add("sc-picking");
    root.querySelector(".sc-pick-notice").hidden=false;
    viewport.focus({preventScroll:true});
  },true);
  panel.addEventListener("input",ev=>{
    const n=active(); if(!n || nodeLocked(n) || activity(n)) return;
    if(ev.target.matches("[data-material-text]")) {
      n.text=ev.target.value;
      if (n.primary && n.home === view.shotId) basePrompt.write(n.text);
      paintCard(n,placed.get(n.id)); inputsChanged("text");
    }
    if(ev.target.matches("[data-material-image-prompt]")) n.imagePrompt=ev.target.value;
  });
  panel.addEventListener("change",ev=>{
    const n=active(), t=ev.target; if(!n || activity(n)) return;
    if(t.matches("[data-material-target]")) {n.linkChoice=t.value; editor(); return;}
    if(nodeLocked(n)) return;
    if(t.matches("[data-material-subject]")) {n.choice=Number(t.value); n.imagePrompt=undefined; editor();}
    if(t.matches("[data-material-gallery]") && t.value!=="") {
      const nextChoice = Number(t.value);
      if (nextChoice !== (n.choice || 0)) n.imagePrompt = undefined;
      n.choice = nextChoice;
      const ref = imageTools.choices[nextChoice];
      n.imageCandidates=undefined;
      setNodeImage(n,{mediaType:"image",name:ref.name,dataUrl:ref.image,source:"upload"});
      syncReplacedSlot(n);
      render();editor();inputsChanged("image");
    }
  });
  viewport.addEventListener("pointerdown",ev=>{if(!menu.hidden && !ev.target.closest(".sc-add-menu,.sc-node-palette,[data-input]")) hideMenu();});
  root.addEventListener("keydown",ev=>{
    if(root.querySelector("dialog[open]"))return;
    const n=active();
    if(!ev.target.closest("input,select,textarea,[contenteditable=true]") && !ev.repeat){
      const key=ev.key.toLowerCase();
      if (n && (key==="backspace" || key==="delete") && !ev.metaKey && !ev.ctrlKey && !ev.altKey &&
          !ev.target.closest(".te-workspace")) { ev.preventDefault(); remove(n); return; }
      if((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey){
        if(key==="d" && n && !activity(n)){ev.preventDefault();paste(copyOf(n));return;}
      }
    }
    if(ev.key !== "Escape") return;
    if(pickingFor) stopPicking();
    else if(!menu.hidden) hideMenu();
    else if (!view.deselected) { close(); viewport.focus({preventScroll:true}); }
  });
  // Consume port gestures before the canvas pan/drag handlers. Click remains a keyboard alternative.
  viewport.addEventListener("pointerdown",ev=>{
    const port=ev.target.closest("[data-output],[data-input]");
    if(!port || ev.button!==0 || !ev.isPrimary || viewport.matches(".sc-hand,.sc-space")) return;
    const inlet=port.dataset.input, node=nodes.get(port.dataset.output);
    if((inlet && shotLocked(inlet)) || (node && activity(node))) return;
    const b=inlet ? position(inlet) : box(node);
    connecting={inlet,node,pointer:ev.pointerId,startX:ev.clientX,startY:ev.clientY,x:inlet ? b.x : b.x+b.width,y:b.y+b.height/2};
    port.setPointerCapture(ev.pointerId);
  });
  viewport.addEventListener("pointermove",ev=>{
    if(connecting?.pointer!==ev.pointerId) return;
    if(Math.hypot(ev.clientX-connecting.startX,ev.clientY-connecting.startY)>5) viewport.classList.add("sc-connecting");
    const r=viewport.getBoundingClientRect();
    connecting.x=(ev.clientX-r.left-view.x)/view.scale;
    connecting.y=(ev.clientY-r.top-view.y)/view.scale;
    layout();
  });
  viewport.addEventListener("pointerup",ev=>{
    if(connecting?.pointer!==ev.pointerId) return;
    const {node,inlet,startX,startY}=connecting;
    connecting=null;
    if(Math.hypot(ev.clientX-startX,ev.clientY-startY)>5) {
      ignorePortClick=true;
      setTimeout(()=>{ignorePortClick=false;},0);
      const target=document.elementFromPoint(ev.clientX,ev.clientY);
      const dest=target?.closest("[data-input],[data-sc-shot]");
      const src=target?.closest("[data-output],[data-material]");
      if(node && dest) changeLink(node,dest.dataset.input || dest.dataset.scShot,true);
      else if(inlet && src) changeLink(nodes.get(src.dataset.output || src.dataset.material),inlet,true);
      else if(inlet && target?.closest(".sc-viewport") && !target.closest("button,.sc-material-editor"))
        openMenu(inlet,ev.clientX,ev.clientY,true,true);
    }
    viewport.classList.remove("sc-connecting");
    layout();
  });
  viewport.addEventListener("lostpointercapture",ev=>{
    if(connecting?.pointer!==ev.pointerId)return;
    connecting=null; viewport.classList.remove("sc-connecting"); layout();
  });
  function menuAt(ev) {
    if(!ev.target.matches(canvasBackground) || viewport.matches(".sc-hand,.sc-space"))return;
    ev.preventDefault();
    openMenu(view.shotId,ev.clientX,ev.clientY,true);
  }
  viewport.addEventListener("dblclick",menuAt);
  viewport.addEventListener("contextmenu", ev => {
    if (ev.pointerType === "touch" || ev.button !== 2) menuAt(ev);
  });
  return {render,layout,dock,close,editor,evadeRect,
    copyNode() {
      const n = active();
      return n && !activity(n) ? copyOf(n) : null;
    },
    pasteNode:paste,
    addImages(...args) { return addMedia(...args)[0]; },
    addReferenceVideos(home, assets) {
      return addMedia(home, assets, position(home), 1, {connectToShot:true, preferLeft:true}).map(box);
    },
    addPasted(home, assets, connectToShot) {
      return addMedia(home, assets, position(home), Math.ceil(Math.sqrt(assets.length)),
        {connectToShot, preferLeft:connectToShot, pasted:true}).map(box);
    },
    markPanorama(n) {
      if (n.asset?.projection === "equirectangular") return;
      if (nodeLocked(n) || activity(n)) throw Error("该节点正在使用，请稍后设置全景图。");
      const asset = nodeSlotAsset(n);
      if (!asset) throw Error("请先选择全景图片。");
      n.asset = {...asset,projection:"equirectangular"};
      render(); inputsChanged("image");
    },
    replaceImage,refreshParameters,selectNode,duplicateAt,refreshJobs, box, stopPicking, active, nodes, panel, nodeLocked,
    activeLocked: () => { const n = active(); return Boolean(n && nodeLocked(n)); },
    useAsset(id){
      const source=nodes.get(id);
      if(!source || shotLocked(view.shotId))return;
      const sameSlot=source.type === "image" && visible.find(n=>n.home===view.shotId && n.type==="image" && imageOf(n)===imageOf(source));
      const node=sameSlot || source;
      if(!node.targets.has(view.shotId))changeLink(node,view.shotId,true);
      selectShot(view.shotId,false);
    },
    boxes:id=>visible.filter(n=>!id || n.home===id || n.targets.has(id)).map(box),
    imagePending:id=>[...nodes.values()].some(n=>n.type === "image" && n.targets.has(id) && activity(n)),
    continuityNodes(id) {
      return [...nodes.values()].filter(
        n => !n.removed && n.type === "image" && n.targets.has(id)
          && promptImageRole(n) === "continuity"
      );
    },
    disconnectContinuity(id) {
      let removed = 0;
      for (const n of nodes.values()) {
        if (n.removed || n.type !== "image" || !n.targets.has(id)) continue;
        if (promptImageRole(n) !== "continuity") continue;
        if (canChangeLink(n, id) && n.targets.delete(id)) removed += 1;
      }
      if (removed) refreshLinks();
      return removed;
    },
    restore(){ if(active()) selectNode(active()); }, dispose(){disposed=true;releaseReferencePlayer?.();closeHistory?.();disposeCut();cancelAnimationFrame(mediaFrame);},
    referencePlayer: () => active()?.type === "referenceVideo" ? inlineVideo : null,
    selectedTarget() {
      const n = !view.deselected && active();
      if (!n) return null;
      return { kind: n.type, node: n, title: materialTitle(n), element: placed.get(n.id) || null, busy: Boolean(activity(n)) };
    },
    dropFile(n, file) {
      if (!n || !file || disposed || !nodes.has(n.id) || nodeLocked(n) || activity(n)) return;
      if (n.type === "image") void replaceImage(n, () => readImage(file), "正在读取图片");
      else if (n.type === "text") void replaceText(n, file);
    },
    reportError(n, message) {
      if (!n || !nodes.has(n.id)) return;
      n.error = message || "";
      if (active() === n) editor();
    },
    syncEmptySlots(seedSlots = []) {
      const filled = fillEmptySlotNodes(nodes, { seedSlots });
      if (!filled.length) return [];
      render();
      inputsChanged("image");
      slotsAutoFilled?.(filled, { initial: seedSlots.length === 0 });
      return filled;
    },
    arrangement};
}
