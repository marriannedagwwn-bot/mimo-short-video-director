import { isTailDenoiseNode } from "./tail-denoise.js";

export function normalizeCanvasVideoParameters(raw) {
  if (!raw || typeof raw !== "object") return null;
  const next = {};
  if (typeof raw.outputAspectRatio === "string" && raw.outputAspectRatio.trim()) {
    next.outputAspectRatio = raw.outputAspectRatio.trim();
  }
  const count = Number(raw.count);
  if (Number.isInteger(count) && count >= 1 && count <= 4) {
    next.count = count;
  }
  if (raw.resolutions && typeof raw.resolutions === "object" && !Array.isArray(raw.resolutions)) {
    const resolutions = {};
    for (const [key, value] of Object.entries(raw.resolutions)) {
      if (typeof key === "string" && key && typeof value === "string") resolutions[key] = value;
    }
    if (Object.keys(resolutions).length) next.resolutions = resolutions;
  }
  return Object.keys(next).length ? next : null;
}

export function mergeCanvasVideoParameters(current, patch = {}) {
  const base = normalizeCanvasVideoParameters(current) || {};
  const next = { ...base };
  if (Object.hasOwn(patch, "outputAspectRatio")) {
    if (typeof patch.outputAspectRatio === "string" && patch.outputAspectRatio.trim()) {
      next.outputAspectRatio = patch.outputAspectRatio.trim();
    } else {
      delete next.outputAspectRatio;
    }
  }
  if (Object.hasOwn(patch, "count")) {
    const count = Number(patch.count);
    if (Number.isInteger(count) && count >= 1 && count <= 4) next.count = count;
    else delete next.count;
  }
  if (Object.hasOwn(patch, "resolutions") && patch.resolutions && typeof patch.resolutions === "object") {
    const merged = { ...(base.resolutions || {}) };
    for (const [key, value] of Object.entries(patch.resolutions)) {
      if (typeof key === "string" && key && typeof value === "string") merged[key] = value;
    }
    if (Object.keys(merged).length) next.resolutions = merged;
    else delete next.resolutions;
  }
  return normalizeCanvasVideoParameters(next);
}

// Only authored data is serialized. Plan reference images are resolved again on mount.
export function captureCanvas(view, prompts) {
  const camera = view.layoutPreview || view;
  const videoParameters = normalizeCanvasVideoParameters(view.videoParameters);
  return {schema:1, layoutVersion:2, shotId:view.shotId, deselected:view.deselected === true, materialId:view.materialId || null, tab:view.tab,
    x:camera.x, y:camera.y, scale:camera.scale, viewportWidth:view.viewportWidth, viewportHeight:view.viewportHeight,
    excludedVoicesByShot:view.excludedVoicesByShot,
    ...(videoParameters ? { videoParameters } : {}),
    offsets:[...(view.offsets || [])], groups:(view.groups || []).map(ids=>[...ids]), prompts:[...prompts],
    nodes:[...(view.nodes?.values() || [])].map(n => ({
      id:n.id, home:n.home, type:n.type, label:n.label, text:n.text, custom:n.custom,
      ...(n.removed ? {removed:true} : {}),
      choice:n.choice, asset:n.asset, imageTaskId:n.imageTaskId, imagePrompt:n.imagePrompt, imageParameters:n.imageParameters, imageCandidates:n.imageCandidates, imageHistory:n.imageHistory, imageAt:n.imageAt,
      ...(n.imageReferenceMode === "style" || n.imageReferenceMode === "content" ? {imageReferenceMode:n.imageReferenceMode} : {}),
      ...(n.type === "referenceAudio" && n.replacesDialogue?.shotId && n.replacesDialogue?.speaker && n.replacesDialogue?.text
        ? {replacesDialogue:{shotId:n.replacesDialogue.shotId, speaker:n.replacesDialogue.speaker, text:n.replacesDialogue.text}}
        : {}),
      dx:n.dx, dy:n.dy, targets:[...n.targets],
      ...(n.imageTargets?.size ? {imageTargets:[...n.imageTargets]} : {})
    }))};
}

export function restoreCanvas(view, draft, plan, prompts, seed, legacyTailUrl = () => null) {
  const shots = new Map(plan.shotPlan.map(s => [s.shotId,s]));
  const nodes = new Map();
  const defaults = new Map();
  const refs = new Map(draft.prompts.map(([,d]) => [d.shotId,d.referenceAssets || []]));
  for (const n of draft.nodes) {
    if (!shots.has(n.home)) continue;
    if (!defaults.has(n.home)) defaults.set(n.home,seed(shots.get(n.home),refs.get(n.home)));
    const original = defaults.get(n.home).find(item => item.id === n.id);
    if (!original && !n.custom) continue;
    const node = original || {id:n.id,home:n.home,type:n.type,label:n.label,custom:true};
    if (original && n.removed === true) {
      nodes.set(n.id, {...original, removed:true, targets:new Set(), imageTargets:new Set()});
      continue;
    }
    let asset = n.asset;
    if (!asset && isTailDenoiseNode(n)) {
      const dataUrl = legacyTailUrl(n.home);
      if (!dataUrl) continue;
      asset = {mediaType:"image", source:"upload", name:n.label || "尾帧.png", dataUrl};
    }
    const imageReferenceMode = n.imageReferenceMode === "style" || n.imageReferenceMode === "content"
      ? n.imageReferenceMode
      : undefined;
    const replacesDialogue = n.type === "referenceAudio"
      && n.replacesDialogue
      && shots.has(n.replacesDialogue.shotId)
      && typeof n.replacesDialogue.speaker === "string" && n.replacesDialogue.speaker.trim()
      && typeof n.replacesDialogue.text === "string" && n.replacesDialogue.text.trim()
      ? { shotId: n.replacesDialogue.shotId, speaker: n.replacesDialogue.speaker, text: n.replacesDialogue.text }
      : undefined;
    nodes.set(n.id,{...node,text:n.text,choice:n.choice,asset,imageTaskId:n.imageTaskId,imagePrompt:n.imagePrompt, imageParameters:n.imageParameters, imageCandidates:n.imageCandidates, imageHistory:n.imageHistory, imageAt:n.imageAt,
      ...(imageReferenceMode ? {imageReferenceMode} : {}),
      ...(replacesDialogue ? {replacesDialogue} : {}),
      dx:n.dx,dy:n.dy,targets:new Set(n.targets.filter(id => shots.has(id))),imageTargets:new Set()});

  }
  const incomingImageSource = new Map();
  const createsImageCycle = (sourceId, targetId) => {
    let cursor = sourceId;
    while (cursor) {
      if (cursor === targetId) return true;
      cursor = incomingImageSource.get(cursor);
    }
    return false;
  };
  for (const raw of draft.nodes) {
    if (!Array.isArray(raw?.imageTargets) || !raw.imageTargets.length) continue;
    const source = nodes.get(raw.id);
    if (!source || source.removed || source.type !== "image") continue;
    for (const targetId of raw.imageTargets) {
      const target = nodes.get(targetId);
      if (!target || target.removed || target.type !== "image" || targetId === source.id) continue;
      if (incomingImageSource.has(targetId) || createsImageCycle(source.id, targetId)) continue;
      incomingImageSource.set(targetId, source.id);
      source.imageTargets.add(targetId);
    }
  }
  view.excludedVoicesByShot = Object.fromEntries(Object.entries(draft.excludedVoicesByShot || {})
    .filter(([id, voices]) => shots.has(id) && Array.isArray(voices) && voices.every(v => typeof v === "string")));
  view.nodes = nodes;
  view.compactLayout = draft.layoutVersion === undefined;
  const known = id=>(nodes.has(id) && !nodes.get(id).removed) || shots.has(id);
  view.groups=(draft.groups || []).map(group=>group.filter(known)).filter(group=>group.length>1);
  view.offsets = new Map(draft.offsets.filter(([id]) => shots.has(id)));
  if (shots.has(draft.shotId)) {
    view.shotId = draft.shotId;
    Object.assign(view,{x:draft.x,y:draft.y,scale:draft.scale,tab:draft.tab,
      viewportWidth:draft.viewportWidth,viewportHeight:draft.viewportHeight});
    view.deselected = draft.deselected === true;
    view.materialId = !view.deselected && nodes.has(draft.materialId) && !nodes.get(draft.materialId).removed ? draft.materialId : null;
  }
  for (const [key,value] of draft.prompts) if (shots.has(value.shotId)) prompts.set(key,value);
  const restoredVideoParams = normalizeCanvasVideoParameters(draft.videoParameters);
  if (restoredVideoParams) {
    view.videoParameters = restoredVideoParams;
  } else {
    const activePrompt = [...prompts.values()].reverse().find(item => item.shotId === draft.shotId);
    const legacy = normalizeCanvasVideoParameters({
      outputAspectRatio: activePrompt?.outputAspectRatio,
      count: activePrompt?.count > 1 ? activePrompt.count : undefined,
      resolutions: activePrompt?.resolutions
    });
    if (legacy) view.videoParameters = legacy;
    else delete view.videoParameters;
  }
}

export async function canvasRequest(action, input, keepalive = false) {
  const response = await fetch("/api/production/canvas/" + action,{method:"POST",
    headers:{"content-type":"application/json"}, body:JSON.stringify(input), keepalive});
  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    const message = typeof payload.error === "string" ? payload.error : payload.error?.message;
    throw Object.assign(new Error(message || "画布请求失败。"),{status:response.status});
  }
  return payload.result;
}

// A retry reuses the same request id, including after a lost acknowledgement.
// At most one snapshot is in flight. Edits made during that write become the next snapshot.
export function canvasWriter(scope, loaded, status, request = canvasRequest) {
  const known = new Map(Object.entries(loaded.media || {}).map(([id,url]) => [url,id]));
  const unpacked = loaded.draft && JSON.parse(JSON.stringify(loaded.draft),(_,v) => v?.canvasMedia ? loaded.media[v.canvasMedia] : v);
  let version = loaded.version, pending, inflight, attempt, timer, conflict = false, rejected = false, errors = 0;
  function stage(draft) {
    pending = draft;
    if (conflict) return;
    if (rejected) { attempt = null; rejected = false; errors = 0; }
    if (!errors) status("等待保存");
    clearTimeout(timer);
    timer = setTimeout(flush,240);
  }
  const snapshotOf = draft => typeof draft === "function" ? draft() : draft;
  function prepare(snapshot) {
    const missing = new Set();
    const json = JSON.stringify(snapshot,(key,value) => {
      if (key !== "dataUrl" || typeof value !== "string" || !value.startsWith("data:")) return value;
      if (!known.has(value)) missing.add(value);
      return {canvasMedia:known.get(value)};
    });
    return {json,missing};
  }
  function flush() {
    clearTimeout(timer);
    if (inflight || conflict || (!pending && !attempt)) return inflight;
    if (!attempt) {attempt = {snapshot:snapshotOf(pending),id:crypto.randomUUID()}; pending = null;}
    status("正在保存");
    inflight = (async () => {
      let packed = prepare(attempt.snapshot);
      if (packed.missing.size) {
        for (const dataUrl of packed.missing) {
          const {key} = await request("asset",{...scope,dataUrl});
          known.set(dataUrl,key);
        }
        packed = prepare(attempt.snapshot);
      }
      const body = {...scope,version,requestId:attempt.id,draft:JSON.parse(packed.json)};
      const result = await request("save",body,new Blob([JSON.stringify(body)]).size < 60000);
      version = result.version; attempt = null; errors = 0;
      if (!pending) status("已保存");
    })().catch(error => {
      conflict = error.status === 409;
      rejected = [400,413,422].includes(error.status);
      errors++;
      status(conflict ? "版本冲突" : "保存失败",error.message);
    }).finally(() => {
      inflight = null;
      if (!attempt && pending) void flush();
      else if (attempt && !conflict && !rejected && errors < 4) timer = setTimeout(flush,1000 * 2 ** errors);
    });
    return inflight;
  }
  function finishOnUnload() {
    if (!pending || !attempt || conflict) return flush();
    // A confirmed reload can kill this document before the first acknowledgement.
    // Send the newest small snapshot as a successor of our own in-flight write.
    const packed = prepare(snapshotOf(pending));
    if (packed.missing.size) return flush();
    const body = {...scope,version,requestId:crypto.randomUUID(),afterRequest:attempt.id,draft:JSON.parse(packed.json)};
    if (new Blob([JSON.stringify(body)]).size < 60000) void request("save",body,true).catch(() => {});
  }
  return {draft:unpacked,stage,flush,finishOnUnload,get dirty(){return Boolean(pending || attempt);}};
}
