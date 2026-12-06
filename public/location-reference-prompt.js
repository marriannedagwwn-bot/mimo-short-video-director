// 场景参考图（空景）的即梦提示词。浏览器预览框与服务端回退路径共用这一份
// ——用户看到并可编辑的必须就是实际发送的（同 public/character-reference-prompt.js）。
//
// 起因（2026-10-25）：场景参考图原来可以从镜头视频截一帧，截到的帧里有人物和当时的道具状态，
// 不是干净的场景图。改成按分镜里的地点设计生成一张没有人的空景。

import { normalizeCharacterArtStyle } from "./character-art-style.js";

const EMPTY_SCENE_HEAD = "生成一张场景参考图：只画地点本身，画面里不要出现任何人物或动物。";
const EMPTY_SCENE_FRAMING = "构图：动画电影实景正常透视平视全景，机位置于场景内部自然取景（室内场景必须有完整天花板、四周封闭墙面与地面，严禁画成无天花板的微缩模型盒、建筑剖面图或三面舞台箱；室外场景自然延展天空与远景，不凭空添无关杂物）；画面干净清爽、光影柔和不过度写实杂乱，留出前景角色表演空间，未点名亮起的电子屏幕与灯具一律熄灭不发光，画面中不要出现多余文字、招牌字母或水印。";

// 与角色参考图的 1728x2304 同属即梦 2K 档。尺寸与 JPEG 格式在即梦上还没真跑过，
// 供应商拒绝就原样报错，不回退到别的尺寸。
export const LOCATION_IMAGE_SIZES = Object.freeze({ "16:9": "2560x1440", "9:16": "1440x2560" });
export const LOCATION_IMAGE_OUTPUT_FORMAT = "jpeg";
export const LOCATION_IMAGE_MAX_COUNT = 4;

export function locationImageSize(aspectRatio) {
  return LOCATION_IMAGE_SIZES[aspectRatio] || "";
}

function stripLocationOwnership(text, characterNames = []) {
  let cleaned = String(text || "");
  for (const name of characterNames) {
    if (!name) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleaned = cleaned.replace(new RegExp(`${escaped}的?(?:卧室|房间|家里?|客厅|书房|阳台|院子|厨房)`, "gu"), "该处");
  }
  return cleaned;
}

// 布局里写到已登记角色名的分句不写进空景提示词（场景图里不能有人）。
// 仅保留归属地名（如「刃卧室」「银狼房间」），避免误删固定陈设描写。
export function layoutWithoutCharacters(layout, characterNames = []) {
  const names = (Array.isArray(characterNames) ? characterNames : []).map((name) => String(name || "").trim()).filter(Boolean);
  const clauses = String(layout || "").split(/(?<=[。；;！？!?\n])/u);
  return clauses
    .filter((clause) => {
      const probe = stripLocationOwnership(clause, names);
      return !names.some((name) => probe.includes(name));
    })
    .join("")
    .trim()
    .replace(/[；;]$/u, "。");
}

const TEMPORAL_LIGHTING_TRANSITION = /(?:^|[，,])\s*(?:随(?:着)?[^，,。；;]*(?:转|变|暗|亮|压|降|升)|随后|之后|后来|片刻后|紧接着|推开时|打开时|被按亮|亮起后|熄灭后|直到|最后|渐暗|渐亮|转为|在[^，,。；;]*(?:结束后|定格后|后亮起|后打开|后变为))/u;

// 只取开场那个时段的光线与初始光源/设备开关状态：保留第一句里的全部静态开场描写
// （例如「开场全屋陷入柔和深暗的夜色，书桌电脑、充电掌机与右侧小夜灯均处于关闭熄灭状态、不发光」），
// 只剔除后续分句里的天气变化或时间推移（如「随乌云压来转为灰蓝」「大雨时…」）。
export function openingLighting(lighting) {
  const firstSentence = String(lighting || "").split(/[；;。\n]/u).map((part) => part.trim()).find(Boolean) || "";
  if (!firstSentence) return "";
  const parts = firstSentence.split(/[，,]/u).map((part) => part.trim()).filter(Boolean);
  const kept = [];
  for (const part of parts) {
    if (kept.length > 0 && TEMPORAL_LIGHTING_TRANSITION.test(part)) break;
    kept.push(part);
  }
  return kept.join("，").trim();
}

function propTokens(prop) {
  return String(prop?.name || "")
    .replace(/（[^）]*）|\([^)]*\)/gu, "")
    .split(/[、，,与和及的「」""''\s]+/u)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function propAppearsInLayout(prop, location) {
  const layoutText = String(location?.layout || "");
  if (!layoutText) return false;
  const tokens = propTokens(prop);
  if (tokens.some((token) => layoutText.includes(token))) return true;
  // 也允许道具名里较长复合词的末尾核心物件词命中布局（如「床头电子钟」命中「电子钟」、「高级猫罐头」命中「猫罐头」）
  return tokens.some((token) => token.length >= 4 && layoutText.includes(token.slice(-3)));
}

export function openingLocationPropStates(location = {}, props = [], characterNames = []) {
  const list = Array.isArray(props) ? props.filter((row) => row && typeof row === "object") : [];
  if (!list.length) return "";
  const names = (Array.isArray(characterNames) ? characterNames : []).map((name) => String(name || "").trim()).filter(Boolean);
  const firstScene = Array.isArray(location?.sourceSceneIds) ? String(location.sourceSceneIds[0] || "").trim() : "";
  const locName = String(location?.name || "").trim();
  const shortLocName = locName.replace(/的/gu, "");
  const lines = [];
  for (const prop of list) {
    if (!propAppearsInLayout(prop, location)) continue;
    const raw = String(prop.appearanceAndSupport || "").trim();
    if (!raw) continue;
    const sentences = raw.split(/[。；;\n]+/u).map((s) => s.trim()).filter(Boolean);
    const keptSentences = [];
    for (const sentence of sentences) {
      const probe = stripLocationOwnership(sentence, names);
      if (names.some((name) => probe.includes(name))) continue;
      if (firstScene && /\bS\d+\b/u.test(sentence) && !new RegExp(`(?<![A-Za-z0-9])${firstScene}(?![A-Za-z0-9])`, "u").test(sentence)) continue;
      const cleanParts = sentence.split(/[，,]/u).map((p) => p.trim()).filter(Boolean);
      const staticParts = [];
      for (const part of cleanParts) {
        if (staticParts.length > 0 && TEMPORAL_LIGHTING_TRANSITION.test(part)) break;
        if (/在\s*S\d+.*?(?:亮起|打开|倒空|滑落|取走|抱|夺回|插进)/u.test(part)) break;
        staticParts.push(part);
      }
      if (staticParts.length) keptSentences.push(staticParts.join("，"));
      if (keptSentences.length >= 2) break;
    }
    if (!keptSentences.length) continue;
    const joined = keptSentences.join("；");
    // 道具只属于明确提及本场地、或本场开场有状态约束（熄灭/关闭/黑屏/亮着/摆放在/码放在）的固定陈设
    const mentionsLoc = locName && (joined.includes(locName) || (shortLocName.length >= 2 && joined.includes(shortLocName))
      || String(prop.name || "").includes(locName) || (shortLocName.length >= 2 && String(prop.name || "").includes(shortLocName)));
    const hasExplicitState = /熄灭|关闭|黑屏|不发光|亮着|数字|密封|平整|摆放在|码放在|静置/u.test(joined);
    if (!mentionsLoc && !hasExplicitState) continue;
    const label = String(prop.name || "").replace(/（[^）]*）|\([^)]*\)/gu, "").trim();
    lines.push(label ? `${label}（${joined}）` : joined);
  }
  return lines.join("；");
}

// 参照另一个地点已设的场景参考图（2026-10-26）：run-7494cdb4 先给「李爷爷家院子」设了空景，再生成
// 「李爷爷家屋檐下」时只发文字，即梦重新编了一栋瓦色、墙色都不一样的房子。带上院子那张图时加这一行，
// 说明它管房屋、墙、门窗与地面的样子，取景仍按本地点的布局。不带时提示词逐字不变。
function referenceLocationLine(referenceName) {
  return `参考图：本片另一个地点「${referenceName}」的场景参考图，和这里连在一起。`
    + "画面里看得到的房屋、屋顶、墙、门窗和地面，样式、材质和颜色都照参考图画，画风和色调与参考图一致；"
    + "取景按下面的布局来，不要照抄参考图的构图。";
}

// 弹窗里「参照已设的场景图」的默认值：与目标地点 sourceSceneIds 有交集（同一场戏里出现过）的第一个，
// 按 candidates 的顺序（即 visualDesign.locations 的顺序）。纯集合运算，不按地点名字猜；没有就返回 null。
export function defaultReferenceLocation(target, candidates = []) {
  const scenes = new Set(Array.isArray(target?.sourceSceneIds) ? target.sourceSceneIds : []);
  return candidates.find((candidate) => (Array.isArray(candidate?.sourceSceneIds) ? candidate.sourceSceneIds : [])
    .some((id) => scenes.has(id))) || null;
}

/**
 * location：visualDesign.locations 里的一项；characterNames：productionStrategy.characterNames；
 * props：visualDesign.props（可选，传入后自动摘取本场固定陈设的开场开关与静置状态，不带入人物动作）；
 * referenceLocationName：随请求一起发给即梦的那张场景参考图属于哪个地点，不带图时留空。
 * 没有地点名时返回空串，调用方决定那是输入错误还是空预览。
 */
export function buildLocationReferenceImagePrompt({ location = {}, characterNames = [], props = [], artStyle = "", count = 1, referenceLocationName = "" } = {}) {
  const name = String(location?.name || "").trim();
  if (!name) return "";
  const layout = layoutWithoutCharacters(location.layout, characterNames);
  const lighting = openingLighting(location?.lighting);
  const propStates = openingLocationPropStates(location, props, characterNames);
  const style = normalizeCharacterArtStyle(artStyle);
  const total = Number(count) || 1;
  const referenceName = String(referenceLocationName || "").trim();
  return [
    EMPTY_SCENE_HEAD,
    `地点：${name}`,
    referenceName ? referenceLocationLine(referenceName) : "",
    layout ? `布局：${layout}` : "",
    propStates ? `开场陈设状态：${propStates}` : "",
    lighting ? `光线：${lighting}` : "",
    style ? `画风：${style}` : "",
    EMPTY_SCENE_FRAMING,
    total > 1 ? `本次需要输出 ${total} 张候选图，都是同一个地点、同样的布局，取景角度可以轻微变化。` : ""
  ].filter(Boolean).join("\n");
}
