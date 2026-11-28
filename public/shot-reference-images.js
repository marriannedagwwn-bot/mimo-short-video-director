import { storyboardShotCharacterNames } from "./storyboard-plan.js";

// 本镜出镜角色的参考图：4.0 分镜按各 beat 的 characters 精确取，不从文字里猜。
// 这组名字直接取 storyboardShotCharacterNames，与单镜提示词必须写出的出镜角色名是同一份代码。
// 2026-10-11 起只支持 4.0 分镜，镜头没有 beats 说明不是 4.0 的镜头，明确报错。
export function shotRelatedCharacterReferences(shot = {}, characterReferences = []) {
  if (!Array.isArray(shot?.beats)) throw new TypeError("只支持 4.0 分镜的镜头（缺少 beats）。");
  const references = Array.isArray(characterReferences) ? characterReferences.filter(Boolean) : [];
  if (!references.length) return [];
  const visible = new Set(storyboardShotCharacterNames(shot));
  return references.filter(reference => visible.has(reference.characterName));
}

// 本镜出镜但尚未绑定参考图的角色名（2026-11-23）：镜头视频弹窗据此给出明确提醒，
// 避免配角未设为人物参考图时被静默跳过、导致视频模型跨镜换脸。
export function missingShotCharacterReferenceNames(shot = {}, characterReferences = []) {
  if (!Array.isArray(shot?.beats)) throw new TypeError("只支持 4.0 分镜的镜头（缺少 beats）。");
  const bound = new Set(
    (Array.isArray(characterReferences) ? characterReferences : [])
      .filter(reference => String(reference?.referenceImageDataUrl || "").trim())
      .map(reference => String(reference?.characterName || "").trim())
      .filter(Boolean)
  );
  return storyboardShotCharacterNames(shot).filter(name => !bound.has(name));
}
