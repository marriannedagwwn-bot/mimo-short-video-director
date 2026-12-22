// 角色参考图提示词。浏览器预览框与服务端回退路径共用这一份，避免两处模板漂移
// ——用户看到的必须就是实际发送的。
//
// 字段顺序按 docs/video-prompt-guide.md 模板 1：
//   [时间与光线]，[主体身份与外观]，[主体姿态与表情]。[场景与前后景动态]。
//   [风格与色调]。[景别]，[取景范围]，[机位角度]。
//
// 画风来自 4.0 分镜里服务端签发的 productionStrategy.artStyle
// （public/character-art-style.js），在「风格与色调」那一格写成「画风：……」；为空就省略。
// 第一行随有没有上传参考图变化：没上传时不能说「参考我上传的这张图片」。

import { normalizeCharacterArtStyle } from "./character-art-style.js";

const REFERENCE_SHEET_POSE = "人物站立，全身入镜，姿态自然，表情中性平和。";
const REFERENCE_SHEET_BACKGROUND = "画面只保留人物主体，干净浅色背景；不要出现其他人物、道具、场景细节或任何与角色无关的背景杂物。";
const REFERENCE_SHEET_FRAMING = "全身景别，头顶到脚完整入镜，正面平视，人物居中，适合作为后续动画的角色参考图。";

/**
 * Builds the prompt sent to the image model for a character reference sheet.
 * Returns an empty string when the character has no usable appearance text —
 * callers decide whether that is an input error or just an empty preview.
 */
export function buildCharacterReferenceImagePrompt({
  characterReference = {},
  count = 1,
  // 不传时按「已上传参考图」处理，与改动前逐字相同；调用方都应显式传入。
  withReferenceImage = true,
  referenceMode = "content",
  artStyle = ""
} = {}) {
  const appearance = String(
    characterReference?.appearancePrompt
    || characterReference?.identity
    || characterReference?.characterName
    || ""
  ).trim();
  if (!appearance) return "";

  const style = normalizeCharacterArtStyle(artStyle);
  const total = Number(count) || 1;
  const styleOnly = Boolean(withReferenceImage) && referenceMode === "style";
  const headLine = !withReferenceImage
    ? "生成一张角色参考图。"
    : styleOnly
      ? "以所附参考图的视觉画风、渲染工艺、色彩质感与线条/光影处理为最高准则，生成一张角色参考图（严格保持参考图的三维无描边手绘材质渲染、厚涂、水彩或二维赛璐璐等具体渲染技法，不要照抄参考图中的原有角色或背景物件，角色身份与服装特征按下方外观设定绘制，画面不带文字或水印）。"
      : "参考我上传的这张图片，生成一张角色参考图。";
  const styleLine = styleOnly
    ? "画风强制对齐：严格保持与所附参考图完全一致的渲染技法、着色层次、边缘线条处理与色彩饱和度质感。"
    : (style ? `画风：${style}` : "");

  return [
    headLine,
    `角色外观：${appearance}`,
    REFERENCE_SHEET_POSE,
    REFERENCE_SHEET_BACKGROUND,
    styleLine,
    REFERENCE_SHEET_FRAMING,
    total > 1
      ? `本次需要输出 ${total} 张候选图，每张都保持同一个角色设定，但姿态和细节可以轻微变化。`
      : ""
  ].filter(Boolean).join("\n");
}
