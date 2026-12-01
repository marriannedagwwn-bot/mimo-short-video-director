import { loadCanvasImage } from "./canvas-panorama.js";
import { isTailDenoiseNode } from "./tail-denoise.js";

export const promptImageRoles = {
  panorama: "720° 场景全景展开图", view: "用户选定的全景取景画面",
  character: "角色参考", location: "场景参考", continuity: "上一镜尾帧", image: "参考图片"
};

export function promptImageRole(node) {
  if (node.asset?.projection === "equirectangular") return "panorama";
  if (node.asset?.projection === "perspective" || node.asset?.name === node.home + "-全景视角.png") return "view";
  if (isTailDenoiseNode(node)) return "continuity";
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

export function samePromptImages(left, right) {
  return left?.length === right.length && right.every(({url, role, name, cameraBeat}, i) =>
    url === left[i].url && role === left[i].role && name === left[i].name && JSON.stringify(cameraBeat) === JSON.stringify(left[i].cameraBeat));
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
