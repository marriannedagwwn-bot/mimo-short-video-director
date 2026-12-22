// 分镜画布「当前镜头画面」参考图提示词与图片参考模式工具（浏览器预览框与服务端回退共用）。

import { normalizeCharacterArtStyle } from "./character-art-style.js";
import { shotLocationNames } from "./location-references.js";
import { openingLighting } from "./location-reference-prompt.js";
import { shotRelatedCharacterReferences } from "./shot-reference-images.js";

export const IMAGE_REFERENCE_MODES = Object.freeze(["style", "content"]);

export function normalizeImageReferenceMode(mode) {
  return mode === "content" ? "content" : "style";
}

function cleanStaticCamera(camera) {
  const raw = String(camera || "").trim();
  if (!raw) return "";
  return raw
    .replace(/(?:缓慢|轻微|匀速|快速|急促)?(?:推近|拉远|推进|后拉|横摇|左摇|右摇|上摇|下摇|跟拍|环绕|平移)[^，,。；;]*/gu, "")
    .replace(/^[，,、；;\s]+|[，,、；;\s]+$/gu, "")
    .trim();
}

export function buildCanvasShotImagePrompt({
  plan = {},
  shot = {},
  count = 1,
  withReferenceImage = false,
  referenceMode = "style"
} = {}) {
  const shotId = String(shot?.shotId || "").trim();
  const beats = Array.isArray(shot?.beats) ? shot.beats : [];
  if (!shotId || !beats.length) return "";

  const mode = normalizeImageReferenceMode(referenceMode);
  const firstBeat = beats[0] || {};
  const hasRef = Boolean(withReferenceImage);
  const styleOnly = hasRef && mode === "style";

  const headLine = !hasRef
    ? `为镜头 ${shotId} 生成一张单幅静态画面参考图。`
    : styleOnly
      ? `以所附参考图的视觉画风、渲染工艺、色彩色盘、光影色温与材质美学为最高准则，为镜头 ${shotId} 设计一张静态画面参考图。\n画风强制对齐：严格保持与参考图一致的渲染技法与着色质感（若参考图是无黑色轮廓描边的三维手绘材质渲染画面，成图必须采用一致的无黑线三维渲染质感与体积光影，不要画成带黑色勾线的二维平面线稿；若为二维/水彩/厚涂则严格保持原笔触）；主色调、环境光色温与建筑器物材质美学一律以参考图为准，不要照抄参考图中的无关人物或边角水印。`
      : `参考所附参考图中的主体造型、空间环境结构、光影色调与渲染画风（严格保持与参考图一致的三维无描边或对应笔触渲染质感，去除边角水印），按下方镜头 ${shotId} 的构图与动作生成一张静态画面参考图。`;

  const locations = Array.isArray(plan?.visualDesign?.locations) ? plan.visualDesign.locations : [];
  const locNames = shotLocationNames(plan, shot);
  const matchedLocations = locNames
    .map((name) => locations.find((loc) => loc?.name === name))
    .filter(Boolean);
  const characterNames = Array.isArray(plan?.productionStrategy?.characterNames)
    ? plan.productionStrategy.characterNames
    : [];

  const locationLines = matchedLocations.map((loc) => {
    const firstSceneId = Array.isArray(shot?.sourceSceneIds) && shot.sourceSceneIds[0]
      ? String(shot.sourceSceneIds[0])
      : Array.isArray(loc?.sourceSceneIds) ? String(loc.sourceSceneIds[0] || "") : "";
    const light = hasRef ? "" : openingLighting(loc.lighting, { characterNames, firstSceneId });
    const prefix = hasRef
      ? `场景走位与核心陈设（${loc.name}，若与参考图色调或装修材质预设冲突一律改用参考图同款美学与环境光）`
      : `场景（${loc.name}）`;
    const parts = [
      prefix,
      String(loc.layout || "").trim(),
      light ? `光线：${light}` : ""
    ].filter(Boolean);
    return parts.join("：");
  });

  const visibleRoles = shotRelatedCharacterReferences(shot, plan?.characterReferencePrompts);
  const roleLines = visibleRoles
    .map((role) => {
      const name = String(role?.characterName || "").trim();
      const appearance = String(role?.appearancePrompt || "").trim();
      if (!name) return "";
      return appearance ? `${name}（${appearance}）` : name;
    })
    .filter(Boolean);

  const framing = String(firstBeat.framing || "").trim();
  const staticCam = cleanStaticCamera(firstBeat.camera);
  const composition = [framing, staticCam].filter(Boolean).join("，");
  const action = String(firstBeat.visibleAction || shot.storyPurpose || "").trim();
  const style = normalizeCharacterArtStyle(plan?.productionStrategy?.artStyle);
  const styleLine = hasRef
    ? ""
    : (style ? `画风：${style}` : "");
  const total = Number(count) || 1;

  return [
    headLine,
    composition ? `景别与机位：${composition}` : "",
    action ? `画面主体与状态：${action}` : "",
    roleLines.length ? `在场角色外观：${roleLines.join("；")}` : "",
    ...locationLines,
    styleLine,
    "画面要求：单幅完整镜头画面，严禁画成分格漫画或多格拼图，画面中不要出现任何字幕、台词文字、时间码或水印。",
    total > 1 ? `本次需要输出 ${total} 张候选图，保持同一镜头设定与画风，构图细节可轻微变化。` : ""
  ].filter(Boolean).join("\n");
}
