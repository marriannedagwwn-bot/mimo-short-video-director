// 场景参考图（空景）的即梦提示词。浏览器预览框与服务端回退路径共用这一份
// ——用户看到并可编辑的必须就是实际发送的（同 public/character-reference-prompt.js）。
//
// 起因（2026-10-25）：场景参考图原来可以从镜头视频截一帧，截到的帧里有人物和当时的道具状态，
// 不是干净的场景图。改成按分镜里的地点设计生成一张没有人的空景。

import { normalizeCharacterArtStyle } from "./character-art-style.js";

const EMPTY_SCENE_HEAD = "生成一张场景参考图：只画地点本身，画面里不要出现任何人物或动物。";
const EMPTY_SCENE_FRAMING = "构图：电影级正常透视平视取景，机位置于场景内部自然取景，优先采用横平竖直的正面或微偏平视舞台构图与标准中焦视角，避免夸张广角畸变与尖锐大斜墙（室内场景必须有完整天花板、四周封闭墙面与地面，严禁画成无天花板的微缩模型盒、建筑剖面图或三面舞台箱；室外场景自然延展通透天空与层次远景），前景地面平整开阔、留出角色表演空间，不在画面底缘凭空切入遮挡主体的前景台面。\n质感与氛围：电影级高精致度场景美术，真实物理材质与细腻光影过渡（室内空间自然呈现深浅温润实木纹理与地板柔光反光、厚实蓬松长毛地毯与布艺织物褶皱、瓷砖与金属自然高光、通透窗景与贴合空间格调的精装软装如简约装饰画、大型真叶绿植、垂坠窗帘等，饱满温暖有生活气息；室外空间注重自然材质肌理、植被层次与通透天光空气感）；光影突出明确主光方向、明暗纵深与冷暖色温层次（日景与开灯室内突出明朗斜射阳光光斑、地板柔光反射与温暖琥珀色台灯/壁灯微光烘托；暗场及剧情明确关闭的灯具、未点名亮起的电子屏幕一律保持熄灭不发光），画面中不要出现多余文字、招牌字母或水印。";
const EXTERNAL_REF_SCENE_FRAMING = "构图与净场要求：采用正常透视的平视中近景舞台构图，避免夸张畸变，核心陈设周边与前景地面留出平整开阔的角色表演空间，不在画面底缘切入遮挡主体的前景物；画面中不要出现任何人物、动物、文字、图标或水印。";

const HYBRID_3D_BG_CUE_RE = /(?:3D|半写实|写实背景|实景背景|精装.*背景|实拍.*背景)/iu;
const ANIME_CHAR_CUE_RE = /(?:2\.5D|2D|赛璐璐|Q版|描边|日系.*动画)/iu;
const PURE_CINEMATIC_3D_SCENE_STYLE = "电影级3D精装建筑室内渲染与电影实景摄影质感（真实物理材质肌理、深浅温润实木与蓬松织物质感、明亮温暖的斜射阳光光斑与地板柔光反光、温暖琥珀色局部氛围灯光晕、自然电影级色彩层次与柔和空气感）";

// 2.5D 混合画风（2D 赛璐璐描边角色 + 3D 精装实景背景）生空景图时，绝不能把「赛璐璐」「描边」「Q版动画」
// 这些属于人物的词带进空景提示词，否则生图模型会在橱柜、瓷砖、门框上画满动漫线稿；空景只保留纯正向的电影级 3D 实景渲染风格。
export function sceneArtStyleForLocationImage(artStyle) {
  const normalized = normalizeCharacterArtStyle(artStyle);
  if (!normalized) return "";
  if (HYBRID_3D_BG_CUE_RE.test(normalized) && ANIME_CHAR_CUE_RE.test(normalized)) {
    return PURE_CINEMATIC_3D_SCENE_STYLE;
  }
  return normalized;
}

// 与角色参考图的 1728x2304 同属即梦 2K 档。尺寸与 JPEG 格式在即梦上还没真跑过，
// 供应商拒绝就原样报错，不回退到别的尺寸。
export const LOCATION_IMAGE_SIZES = Object.freeze({ "16:9": "2560x1440", "9:16": "1440x2560" });
export const LOCATION_IMAGE_OUTPUT_FORMAT = "jpeg";
export const LOCATION_IMAGE_MAX_COUNT = 4;

export function locationImageSize(aspectRatio) {
  return LOCATION_IMAGE_SIZES[aspectRatio] || "";
}

function normalizeCharacterNames(characterNames = []) {
  return (Array.isArray(characterNames) ? characterNames : [])
    .map((name) => String(name || "").trim())
    .filter(Boolean);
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

function mentionsCharacter(text, names) {
  if (!names.length) return false;
  const probe = stripLocationOwnership(text, names);
  return names.some((name) => probe.includes(name));
}

function stripCharacterParentheticals(text, names) {
  if (!names.length) return String(text || "");
  return String(text || "").replace(/（[^（）]*）|\([^()]*\)/gu, (segment) => (
    mentionsCharacter(segment, names) ? "" : segment
  ));
}

// 布局里写到已登记角色名的内容不写进空景提示词（场景图里不能有人）。
// 先剥离带角色占位/动作说明的括号注释（如「三人沙发（供银狼倒挂、星熟睡）」保留沙发本体），
// 仅保留归属地名（如「刃卧室」「银狼房间」）；句内逗号分句仅剔除含角色名的分句，避免误删固定陈设。
export function layoutWithoutCharacters(layout, characterNames = []) {
  const names = normalizeCharacterNames(characterNames);
  const withoutParens = stripCharacterParentheticals(layout, names);
  const clauses = withoutParens.split(/(?<=[。；;！？!?\n])/u);
  const kept = [];
  for (const clause of clauses) {
    if (!clause.replace(/[。；;！？!?\s]+/gu, "")) continue;
    if (!mentionsCharacter(clause, names)) {
      kept.push(clause);
      continue;
    }
    const match = /^(.*?)([。；;！？!?\n]?)$/su.exec(clause);
    const body = match ? match[1] : clause;
    const ending = match ? match[2] : "";
    const cleanParts = body
      .split(/[，,]/u)
      .map((part) => part.trim())
      .filter((part) => part && !mentionsCharacter(part, names));
    if (cleanParts.length) kept.push(`${cleanParts.join("，")}${ending}`);
  }
  return kept
    .join("")
    .trim()
    .replace(/[；;]$/u, "。");
}

const TEMPORAL_LIGHTING_TRANSITION = /(?:^|[，,])\s*(?:随(?:着)?[^，,。；;]*(?:转|变|暗|亮|压|降|升)|随后|之后|后来|片刻后|紧接着|推开时|打开时|被按亮|亮起后|熄灭后|直到|最后|渐暗|渐亮|转为|在[^，,。；;]*(?:结束后|定格后|后亮起|后打开|后变为))/u;
const STYLE_PREFACE_RE = /(?:动画|画风|电影风格|风格|2\.5D|2D|3D|宫崎骏|新海诚|手绘质感|暖色系|冷色系)/u;
const CONCRETE_LIGHTING_RE = /(?:(?<![A-Za-z0-9])S\d+(?![0-9])|开场|初始|清晨|早晨|上午|正午|午后|下午|傍晚|黄昏|夕阳|日落|深夜|凌晨|夜晚|夜间|夜色|黑夜|漆黑|昏暗|偏暗|明亮|全屋|熄灯|关灯|开灯|关闭|不发光|阳光|日光|斜阳|夕光|月色|月光|灯光|吊灯|吸顶灯|台灯|夜灯|阴天|毛毛雨|雨中|晴天|斜射|斜照|斜洒|漫射|逆光|门缝|窗外|落地窗|玻璃窗)/u;
const LEADING_SCENE_PHASE_RE = /^(?:在\s*)?S\d+(?:\s*[至到\-~—]\s*S\d+)?(?:\s*(?:开场|初始|阶段|时段|为|：|:)|[^，,。；;]{0,6}?前)?\s*/u;

function stripCharacterLightSources(part, names) {
  let cleaned = stripCharacterParentheticals(part, names);
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // 剔除并列光源中属于角色随身道具的部分（如「与银狼战术夜视仪的幽绿微光」）
    cleaned = cleaned.replace(
      new RegExp(`[、与和及][^，,、与和及]*?${escaped}[^，,、与和及]*?(?:微光|光芒|光晕|亮光|绿光|红光|蓝光|白光|黄光|灯光|屏幕光|荧光|光斑|光照|光影|投影|反光|光源|光)`, "gu"),
      ""
    );
  }
  return cleaned.replace(/^[、与和及]+/u, "").replace(/[、与和及]+$/u, "").trim();
}

// 只取开场那个时段的光线与初始光源/设备开关状态：若第一句仅为画风总起（未写具体时段或开关光态），
// 跳过导语取真正描述首场/开场光线的下一句；剔除后续时间/天气变化与角色随身光源，保留静态开场描写。
export function openingLighting(lighting, { characterNames = [], firstSceneId = "" } = {}) {
  const sentences = String(lighting || "").split(/[；;。\n]/u).map((part) => part.trim()).filter(Boolean);
  if (!sentences.length) return "";
  const names = normalizeCharacterNames(characterNames);
  const sceneId = String(firstSceneId || "").trim();

  let targetSentence = sentences[0];
  const firstHasScene = /(?<![A-Za-z0-9])S\d+(?![0-9])/u.test(sentences[0]);
  const firstIsStylePreface = !firstHasScene
    && STYLE_PREFACE_RE.test(sentences[0])
    && !CONCRETE_LIGHTING_RE.test(sentences[0]);
  if (sentences.length > 1) {
    const firstSceneRe = sceneId ? new RegExp(`^(?:在\\s*)?${sceneId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9])`, "u") : null;
    if (firstSceneRe && !firstHasScene) {
      const matched = sentences.slice(1).find((sentence) => firstSceneRe.test(sentence));
      if (matched) targetSentence = matched;
    }
    if (targetSentence === sentences[0] && firstIsStylePreface) {
      const next = sentences[1];
      if (next && !TEMPORAL_LIGHTING_TRANSITION.test(next)) targetSentence = next;
    }
  }

  const normalized = targetSentence.replace(LEADING_SCENE_PHASE_RE, "").trim() || targetSentence;
  const parts = normalized.split(/[，,]/u).map((part) => part.trim()).filter(Boolean);
  const kept = [];
  for (const part of parts) {
    if (kept.length > 0 && TEMPORAL_LIGHTING_TRANSITION.test(part)) break;
    const cleaned = names.length ? stripCharacterLightSources(part, names) : part;
    if (!cleaned || (names.length && mentionsCharacter(cleaned, names))) continue;
    kept.push(cleaned);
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

const PROP_DYNAMIC_CHANGE_RE = /(?:(?:在\s*)?S\d+[^，,。；;]{0,20}(?:亮起|打开|倒空|滑落|推碰|推开|撞开|取走|拿走|端走|抱|夺回|插进|碎裂|踩碎|拔出|丢落|滚停|消失|吃尽)|被[^，,。；;]{0,16}(?:推开|撞开|推碰|打开|拿起|端走|端放|打碎|踩碎|拔出|取走|抱起|移走|按亮|掀开|丢落)|(?:滑落至|翻倒|碎裂|踩碎|吃尽|滚停|被拔出|夹完))/u;

function locationMatchKeys(locName) {
  const raw = String(locName || "").trim();
  if (!raw) return [];
  const short = raw.replace(/的/gu, "");
  const trimmedTail = short.replace(/[旁边形前后里内外处上中下]+$/u, "");
  const trimmedHead = short.replace(/^(?:门外|屋内|室内|室外|屋外)/u, "");
  const trimmedBoth = trimmedHead.replace(/[旁边形前后里内外处上中下]+$/u, "");
  return [...new Set([raw, short, trimmedTail, trimmedHead, trimmedBoth].filter((key) => key.length >= 2))];
}

function propMentionsLocation(text, propName, locKeys) {
  if (!locKeys.length) return false;
  const body = String(text || "");
  const name = String(propName || "");
  return locKeys.some((key) => body.includes(key) || name.includes(key));
}

export function openingLocationPropStates(location = {}, props = [], characterNames = []) {
  const list = Array.isArray(props) ? props.filter((row) => row && typeof row === "object") : [];
  if (!list.length) return "";
  const names = (Array.isArray(characterNames) ? characterNames : []).map((name) => String(name || "").trim()).filter(Boolean);
  const firstScene = Array.isArray(location?.sourceSceneIds) ? String(location.sourceSceneIds[0] || "").trim() : "";
  const locKeys = locationMatchKeys(location?.name);
  const lines = [];
  for (const prop of list) {
    const inLayout = propAppearsInLayout(prop, location);
    const raw = String(prop.appearanceAndSupport || "").trim();
    if (!raw) continue;
    const sentences = raw.split(/[。；;\n]+/u).map((s) => s.trim()).filter(Boolean);
    const keptSentences = [];
    for (const sentence of sentences) {
      if (firstScene && /\bS\d+\b/u.test(sentence) && !new RegExp(`(?<![A-Za-z0-9])${firstScene}(?![A-Za-z0-9])`, "u").test(sentence)) continue;
      const cleanParts = sentence.split(/[，,]/u).map((p) => p.trim()).filter(Boolean);
      const staticParts = [];
      for (const part of cleanParts) {
        if (staticParts.length > 0 && TEMPORAL_LIGHTING_TRANSITION.test(part)) break;
        if (names.length && mentionsCharacter(part, names)) break;
        if (PROP_DYNAMIC_CHANGE_RE.test(part)) break;
        staticParts.push(part);
      }
      if (staticParts.length) keptSentences.push(staticParts.join("，"));
      if (keptSentences.length >= 2) break;
    }
    if (!keptSentences.length) continue;
    const joined = keptSentences.join("；");
    // 道具属于本场地的条件：layout 已点名，或开场静态说明明确点名了本场地（即使 layout 漏写也不丢失开场摆在场内的剧情道具）。
    const mentionsLoc = propMentionsLocation(joined, prop.name, locKeys);
    if (!inLayout && !mentionsLoc) continue;
    const hasExplicitState = /熄灭|关闭|黑屏|不发光|亮着|数字|密封|平整|摆放在|摆在|码放在|静置|平放于|稳放于|置于|位于|闭合|虚扣/u.test(joined);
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

function buildExternalReferenceLocationPrompt({ name, layout, propStates, total, referenceMode }) {
  if (referenceMode === "content") {
    return [
      "以所附参考图中的实际场景空间、建筑环境、色彩光影与渲染画风为直接场地母本，生成一张没有人物或动物的场景参考图。",
      `地点：${name}`,
      "参考画面内容与画风锁定：\n"
        + "1. 严格保持参考图原有的渲染技法与着色质感（若参考图是无黑色轮廓描边的三维手绘材质渲染风格，成图必须保持一致的无黑线三维渲染质感与体积光影，不要画成带黑色线稿的二维平面插画；若为二维赛璐璐/水彩/厚涂则严格保持原笔触），同时保留参考图原有的空间环境结构、主色调色盘、光影色温与建筑石木织物陈设风貌。\n"
        + "2. 清除参考图中原有的人物、动物及边角图标水印；在此参考图场地内部，按下方核心表演区需求自然布置所需的主体家具与走位空隙（下方文字中与参考图实际场地冲突的现代室内墙地窗景或晴天暖阳描写一律以参考图的真实环境与色调为准）。",
      layout ? `核心表演区陈设与走位需求：${layout}` : "",
      propStates ? `开场陈设状态：${propStates}` : "",
      EXTERNAL_REF_SCENE_FRAMING,
      total > 1 ? `本次需要输出 ${total} 张候选图，均严格保持与所附参考图一致的场地风貌与渲染画风，取景角度可轻微变化。` : ""
    ].filter(Boolean).join("\n");
  }
  return [
    "以所附参考图的视觉画风、渲染工艺、色彩色盘、光影色温与世界观材质美学为最高准则，生成一张没有人物或动物的场景参考图。",
    `地点：${name}`,
    "参考画风强制对齐规则（优先级高于下方布局文字中的材质与配色预设）：\n"
      + "1. 渲染工艺对齐：严格保持所附参考图的渲染技法、着色方式与边缘特征（若参考图是无黑色轮廓描边的三维手绘材质渲染画面，成图必须采用一致的无黑线三维手绘材质渲染质感、高光与体积光影，不要画成带黑色勾线描边的二维平面背景；若参考图为二维赛璐璐/水彩/厚涂，则严格保持对应线条与笔触）。\n"
      + "2. 色盘与光影氛围锁定：严格继承所附参考图的主色调、冷暖色盘、环境光色温、明暗层次与空气感，不要改成与参考图色温相悖的普通晴天暖黄光或现代室内白光。\n"
      + "3. 世界观建筑与器物材质转译：不要原样照搬参考图的旧构图，使用参考图所属美术体系的建筑结构语汇、石材/木作/织物肌理与装饰纹样来重新设计本场景。",
    layout
      ? `核心空间走位与家具摆放（仅保留表演必需的桌椅/器物数量、相对方位与行动空隙；下方文字中的常规现代室内墙面地板、地毯、挂画绿植或暖阳预设若与参考图画风色调不一致，均改用参考图同款美学体系的建筑材质、纹样与光影色调重塑）：${layout}`
      : "",
    propStates ? `开场陈设状态（外观材质按参考图画风统一）：${propStates}` : "",
    EXTERNAL_REF_SCENE_FRAMING,
    total > 1 ? `本次需要输出 ${total} 张候选图，均严格保持与所附参考图一致的渲染画风、色盘与光影氛围，取景角度可轻微变化。` : ""
  ].filter(Boolean).join("\n");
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
 * referenceLocationName：随请求一起发给即梦的那张场景参考图属于哪个地点，不带图时留空；
 * withReferenceImage / referenceMode：画布图片节点连入外部参考图时使用（"style" 参考画风 | "content" 参考画面内容）。
 * 没有地点名时返回空串，调用方决定那是输入错误还是空预览。
 */
export function buildLocationReferenceImagePrompt({
  location = {},
  characterNames = [],
  props = [],
  artStyle = "",
  count = 1,
  referenceLocationName = "",
  withReferenceImage = false,
  referenceMode = "style"
} = {}) {
  const name = String(location?.name || "").trim();
  if (!name) return "";
  const layout = layoutWithoutCharacters(location.layout, characterNames);
  const propStates = openingLocationPropStates(location, props, characterNames);
  const total = Number(count) || 1;
  const referenceName = String(referenceLocationName || "").trim();
  const hasExternalRef = !referenceName && Boolean(withReferenceImage);
  if (hasExternalRef) {
    return buildExternalReferenceLocationPrompt({
      name,
      layout,
      propStates,
      total,
      referenceMode
    });
  }
  const firstSceneId = Array.isArray(location?.sourceSceneIds) ? String(location.sourceSceneIds[0] || "").trim() : "";
  const lighting = openingLighting(location?.lighting, { characterNames, firstSceneId });
  const style = sceneArtStyleForLocationImage(artStyle);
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
