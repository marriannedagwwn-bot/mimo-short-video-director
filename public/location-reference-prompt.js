// 场景参考图（空景）的即梦提示词。浏览器预览框与服务端回退路径共用这一份
// ——用户看到并可编辑的必须就是实际发送的（同 public/character-reference-prompt.js）。
//
// 起因（2026-10-25）：场景参考图原来可以从镜头视频截一帧，截到的帧里有人物和当时的道具状态，
// 不是干净的场景图。改成按分镜里的地点设计生成一张没有人的空景。

import { normalizeCharacterArtStyle } from "./character-art-style.js";

const EMPTY_SCENE_HEAD = "生成一张场景参考图：只画地点本身，画面里不要出现任何人物或动物。";
const EMPTY_SCENE_FRAMING = "构图：平视广角全景，看得清整个地点的布局和固定的房屋、门、墙和树；画面干净，不要文字和水印。";

// 与角色参考图的 1728x2304 同属即梦 2K 档。尺寸与 JPEG 格式在即梦上还没真跑过，
// 供应商拒绝就原样报错，不回退到别的尺寸。
export const LOCATION_IMAGE_SIZES = Object.freeze({ "16:9": "2560x1440", "9:16": "1440x2560" });
export const LOCATION_IMAGE_OUTPUT_FORMAT = "jpeg";
export const LOCATION_IMAGE_MAX_COUNT = 4;

export function locationImageSize(aspectRatio) {
  return LOCATION_IMAGE_SIZES[aspectRatio] || "";
}

// 布局里写到已登记角色名的分句不写进空景提示词（场景图里不能有人）。只按登记名逐字匹配、删整句，
// 不做词表判断；删多了或删少了，用户在预览框里改。
export function layoutWithoutCharacters(layout, characterNames = []) {
  const names = (Array.isArray(characterNames) ? characterNames : []).map((name) => String(name || "").trim()).filter(Boolean);
  const clauses = String(layout || "").split(/(?<=[。；;！？!?\n])/u);
  return clauses.filter((clause) => !names.some((name) => clause.includes(name))).join("").trim().replace(/[；;]$/u, "。");
}

// 只取开场那个时段的光线：分镜的 lighting 写的是「随剧情时间的物理光线」，常常一句里接着写后来的变化
// （「午后暖黄的光，随乌云压来转为灰蓝；大雨时整体偏暗，只剩湿润的反光。」）。整段写进去，即梦会把晴天、
// 乌云和积水画进同一张图（run-cf9e4c2c 第一张空景就是这样）。做法是纯切分：取第一句（到第一个「；」「。」为止），
// 再取这一句的第一个分句（到第一个「，」为止）。不按词判断哪段是变化；切掉的静态细节（如「屋檐下留柔和阴影」）
// 用户可以在预览框里补回。
export function openingLighting(lighting) {
  const firstSentence = String(lighting || "").split(/[；;。\n]/u).map((part) => part.trim()).find(Boolean) || "";
  return firstSentence.split(/[，,]/u)[0].trim();
}

/**
 * location：visualDesign.locations 里的一项；characterNames：productionStrategy.characterNames。
 * 没有地点名时返回空串，调用方决定那是输入错误还是空预览。
 */
export function buildLocationReferenceImagePrompt({ location = {}, characterNames = [], artStyle = "", count = 1 } = {}) {
  const name = String(location?.name || "").trim();
  if (!name) return "";
  const layout = layoutWithoutCharacters(location.layout, characterNames);
  const lighting = openingLighting(location?.lighting);
  const style = normalizeCharacterArtStyle(artStyle);
  const total = Number(count) || 1;
  return [
    EMPTY_SCENE_HEAD,
    `地点：${name}`,
    layout ? `布局：${layout}` : "",
    lighting ? `光线：${lighting}` : "",
    style ? `画风：${style}` : "",
    EMPTY_SCENE_FRAMING,
    total > 1 ? `本次需要输出 ${total} 张候选图，都是同一个地点、同样的布局，取景角度可以轻微变化。` : ""
  ].filter(Boolean).join("\n");
}
