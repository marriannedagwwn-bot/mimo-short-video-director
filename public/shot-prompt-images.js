import { loadCanvasImage } from "./canvas-panorama.js";
import { sampleReferenceVideoFrames } from "./canvas-reference-video.js";

export const promptImageRoles = {
  panorama: "720° 场景全景展开图", view: "用户选定的全景取景画面",
  character: "角色参考", location: "场景参考", continuity: "上一镜尾帧", image: "参考图片"
};

export function promptImageRole(node) {
  if (node.asset?.projection === "equirectangular") return "panorama";
  if (node.asset?.projection === "perspective" || node.asset?.name === node.home + "-全景视角.png") return "view";
  if (node.asset?.tailFrameSource?.shotId) return "continuity";
  return ({"角色":"character", "场景":"location"})[node.slot?.type] || "image";
}

export function connectedPromptImages(nodes, shotId) {
  const images = [];
  for (const node of nodes?.values() || []) {
    if (node.removed || node.type !== "image" || !node.targets.has(shotId)) continue;
    const url = node.asset?.dataUrl || node.slotImage;
    if (!url) continue;
    const role = promptImageRole(node);
    const baseName = String(node.slot?.name || node.asset?.name || node.label || promptImageRoles[role]).slice(0,160);
    const cameraBeat = role === "view" && node.asset?.cameraBeat?.shotId === shotId ? node.asset.cameraBeat : null;
    const name = cameraBeat && node.asset.cameraNote ? (baseName + " · " + node.asset.cameraNote).slice(0,160) : baseName;
    if (!images.some(image => image.url === url && image.role === role && image.name === name && JSON.stringify(image.cameraBeat) === JSON.stringify(cameraBeat || undefined))) images.push({url, role, name, ...(cameraBeat ? {cameraBeat} : {})});
  }
  return images;
}

export function connectedPromptVideos(nodes, shotId) {
  const videos = [];
  for (const node of nodes?.values() || []) {
    if (node.removed || node.type !== "referenceVideo" || !node.targets.has(shotId)) continue;
    const url = node.asset?.dataUrl;
    if (!url) continue;
    const name = String(node.asset?.name || node.label || "参考视频").slice(0, 160);
    const durationSeconds = Number(node.asset?.durationSeconds) || 0;
    if (!videos.some(video => video.url === url)) {
      videos.push({ url, name, durationSeconds });
    }
  }
  return videos;
}

export function connectedPromptAudios(nodes, shotId) {
  const audios = [];
  for (const node of nodes?.values() || []) {
    if (node.removed || node.type !== "referenceAudio" || !node.targets.has(shotId)) continue;
    const url = node.asset?.dataUrl;
    if (!url) continue;
    const name = String(node.asset?.name || node.label || "参考音频").slice(0, 160);
    const durationSeconds = Number(node.asset?.durationSeconds) || 0;
    const note = String(node.text || "").trim().slice(0, 240);
    const rd = node.replacesDialogue?.shotId === shotId && node.replacesDialogue.speaker && node.replacesDialogue.text
      ? { speaker: String(node.replacesDialogue.speaker), text: String(node.replacesDialogue.text) }
      : undefined;
    if (!audios.some(audio => audio.url === url)) {
      audios.push({
        url,
        name,
        durationSeconds,
        ...(note ? { note } : {}),
        ...(rd ? { replacesDialogue: rd } : {})
      });
    }
  }
  return audios;
}

export function samePromptImages(left, right) {
  return left?.length === right.length && right.every(({url, role, name, cameraBeat}, i) =>
    url === left[i].url && role === left[i].role && name === left[i].name && JSON.stringify(cameraBeat) === JSON.stringify(left[i].cameraBeat));
}

export function samePromptVideos(left, right) {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  return a.length === b.length && b.every(({ url, name, durationSeconds }, i) =>
    url === a[i].url && name === a[i].name && Number(durationSeconds || 0) === Number(a[i].durationSeconds || 0));
}

export function samePromptAudios(left, right) {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  return a.length === b.length && b.every((item, i) => {
    const prev = a[i] || {};
    return Number(item.index || 0) === Number(prev.index || 0)
      && (item.dataUrl || item.url || "") === (prev.dataUrl || prev.url || "")
      && item.name === prev.name
      && Number(item.durationSeconds || 0) === Number(prev.durationSeconds || 0)
      && String(item.note || "") === String(prev.note || "")
      && JSON.stringify(item.replacesDialogue || null) === JSON.stringify(prev.replacesDialogue || null);
  });
}

export async function preparePromptVideos(videos = []) {
  const result = [];
  if (!Array.isArray(videos) || !videos.length) return result;
  for (const video of videos) {
    const name = String(video?.name || "参考视频").slice(0, 160);
    const durationSeconds = Number(video?.durationSeconds) || 0;
    const frames = await sampleReferenceVideoFrames({ name, durationSeconds, dataUrl: video.url || video.dataUrl });
    result.push({ name, durationSeconds, frames });
  }
  return result;
}

export async function preparePromptImages(images) {
  const result = [];
  if (!images.length) return result;
  const canvas = document.createElement("canvas");
  for (const {url,role,name,cameraBeat} of images) {
    try {
      const img = await loadCanvasImage(url);
      const scale = Math.min(1, (role === "panorama" ? 2048 : 1536) / Math.max(img.width,img.height));
      canvas.width = Math.max(1,Math.round(img.width*scale));
      canvas.height = Math.max(1,Math.round(img.height*scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      result.push({role, name, ...(cameraBeat ? {cameraBeat} : {}), dataUrl:canvas.toDataURL("image/jpeg",.9)});
    } catch {
      throw Error(`写提示词时无法读取「${name}」，请检查这张参考图后重试。`);
    }
  }
  return result;
}

export async function promptImagesDigest(images) {
  if (!images.length) return "";
  const bytes = new TextEncoder().encode(JSON.stringify(images.map(({role,name,dataUrl,cameraBeat}) => cameraBeat ? [role,name,dataUrl,cameraBeat.shotId,cameraBeat.startSeconds,cameraBeat.endSeconds] : [role,name,dataUrl])));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(hash, n => n.toString(16).padStart(2,"0")).join("");
}

export async function promptReferencesDigest(images = [], videos = [], audios = []) {
  const listImages = Array.isArray(images) ? images : [];
  const listVideos = Array.isArray(videos) ? videos : [];
  const listAudios = Array.isArray(audios) ? audios : [];
  if (!listVideos.length && !listAudios.length) return promptImagesDigest(listImages);
  const payload = {
    images: listImages.map(({ role, name, dataUrl, cameraBeat }) => (
      cameraBeat ? [role, name, dataUrl, cameraBeat.shotId, cameraBeat.startSeconds, cameraBeat.endSeconds] : [role, name, dataUrl]
    )),
    videos: listVideos.map(({ name, durationSeconds, frames }) => [
      name,
      Number(durationSeconds) || 0,
      (Array.isArray(frames) ? frames : []).map(({ timestampSeconds, dataUrl }) => [Number(timestampSeconds) || 0, dataUrl])
    ]),
    ...(listAudios.length ? {
      audios: listAudios.map(({ index, name, durationSeconds, dataUrl, url, note, replacesDialogue }) => [
        Number(index) || 1,
        name,
        Number(durationSeconds) || 0,
        String(dataUrl || url || ""),
        String(note || ""),
        replacesDialogue ? [replacesDialogue.speaker, replacesDialogue.text] : null
      ])
    } : {})
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, n => n.toString(16).padStart(2, "0")).join("");
}
