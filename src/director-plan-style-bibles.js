// 系列风格圣经（Layer A）预设与字符预算常量。
// 由 45 支参考喜剧提炼的跨班底通用喜剧语法（盲评 9.10 分基准）：
// 不绑定特定剧组或角色剧透，任何原创角色或系列班底都能直接迁移套用。

import { normalizeStyleBibleAttachment } from "../public/story-entry.js";
export { normalizeStyleBibleAttachment, STYLE_BIBLE_ID_MAX_CHARS, STYLE_BIBLE_TITLE_MAX_CHARS, STYLE_BIBLE_CONTENT_MAX_CHARS } from "../public/story-entry.js";

export const STYLE_BIBLE_TOPICS_MAX_CHARS = 4200;

const COMEDY_CONTRAST_45EP_CONTENT = `【核心气质与定位】
把自带高冷、神秘、较真或包袱人设的角色，放进买菜、看娃、称体重、取快递、泡茶、开店等鸡毛蒜皮的日常微场景中。靠「冷热情绪温差 + 信息差/字面逻辑错位 + 道具闭环回旋镖」，在 45–120 秒内打出高密度反差笑料（轻巧 2 回合 45–60 秒干脆打完，3 拍强递进 70–100 秒），轻快荒诞、甜酸交织。

【一、新班底迁移原则】
1. 先找每个角色最反差的「体面外壳」与「护短/幼稚/嘴硬/执念内核」。
2. 自动匹配三个喜剧齿轮，拉开情绪温差：
   - 位置 A（冷面较真 / 傲娇易燃 / 双标护短）：用极度严肃的态度对待荒诞小事，只对唯一软肋毫无底线地双标，或嘴硬立规矩却秒速被现实打脸。
   - 位置 B（天然呆直球 / 字面规则执行者 / 嘴欠军师）：严格执行字面漏洞（不许出门就翻窗、不许离座就搬椅跑）、诚实传话把小事滚大，或在最得意立 Flag 时精准吃到自己的回旋镖。
   - 位置 C（冷静控场权威 / 正常对照组 / 催化宠物或道具）：少说话、稳住气场，用一句轻描淡写或温和压迫给闹剧定调；需要对比时安排正常组当标尺衬托主角组抄作业翻车。
3. 从当前角色的职业、居住环境、日常痛点提取「原生道具」（例如法杖拿来捅地漏、精密仪器当秤、茶杯/咖啡杯/账本/贴纸作伏笔）。

【二、前 5 秒黄金立钩】
开场第 1 镜直接给高反差视觉奇观或反常识矛盾（五选一）：
1. 倒叙高潮切片：前 4–8 秒直接抛最混乱荒诞的结果画面，再切回「不久前」拉起解谜欲。
2. 冷面干蠢事视觉直击：高冷角色面不改色地做离谱动作（如严肃对着爆表设备微笑）。
3. 反常识台词开门见山：首句即炸场，或当众暴露羞耻细节直接社死。
4. 声画错位冷热对撞：画外高分贝崩溃质问，画面切给肇事者一脸无辜专注吃喝特写。
5. 极速立 Flag 秒打脸：刚信誓旦旦保证，下一秒动作立刻反向翻车。

【三、四拍喜剧节奏与升级力学】
- 第 1 拍【极速立钩 · 按题型控底牌】：0 秒直接抛出反常识动作、悖论规则或荒诞困局。明牌博弈、字面卡 Bug、单线程错频、苦劳对比、看破反遛与日常切片直接亮明目标或规矩；唯独靠「暗藏物品 / 暗箱真凶 / 隔壁未知闯祸」抖包袱的戏才实行【观众视角藏底牌】（首场只拍表面反常拉扯，不提前拍出空缺容器或喊破底牌词）。
- 第 2 拍【错位起势 · 物理受阻必演二次硬磕】：建立一条看似正经的规矩、谈判筹码或努力方向，马上用脑回路错频、信息差或字面执行制造首次翻车；凡遇物理阻碍（弄不开、搬不动、够不着、弄不碎、盖不住），严禁「试 1 下失败就立刻停手嘴说不行」，必须演足 3–5 秒「本能试第一下受阻 → 不信邪换角度或借手边既有姿态笨拙硬磕第二下更狼狈失败 → 冷面短断语或搭档超规格加码」的两拍动作递进（零多余凑数道具）。
- 第 3 拍【阶梯加码 / 假安全区蓄力】：按「三的法则」前两次建立预期、第三次破格反噬；善用多米诺连锁（上一个烂摊子直接撞上下一颗雷）、二次物理折返（刚解围又复原/假希望被铁证踩碎）和 2–6 秒「虚线框夸张脑补小剧场」放大落差。
- 第 4 拍【多元高能收口与干脆定格】：按本集喜剧类型自然收网（切忌全集套同一模板）——可走「字面歪解干出超规格荒诞画面」「单线程本能一秒截胡严肃气氛」「千辛万苦被零成本随手秒杀」「假希望二次破灭后的死猪不怕开水烫冷面复读」「违心嘴硬被旁人当真顺杆爬加码」或「借力把烂摊子反扣回挑衅者」；仅拦截既无中段假希望破灭、结尾又只是无痛替人兜底混过关的温吞软收口，在最高潮处留 1–2 秒静音/颜艺或单点冷刀干脆切黑。

【四、对白与画面表现】
1. 对白极短、口语化、高功能性：善用空白圆圈眼、星星眼、蚊香眼、额头青筋、汗滴、头顶问号气泡或道具数字变动来讲清信息。
2. 善用「1–2 秒静音气口」与「慢半拍刹车」（先一本正经答应或骂完，顿一拍才反应过来「诶？不对！」）。傲娇与心虚可用短促结巴；人设标为惜字如金、冷面寡言或天然呆单线程的角色严守「去规则解说化」——绝不替观众说出「如果/一旦…就不算/就不是…」的完整推理句，只蹦 1–5 字冷面结果词/拒绝词（如「不行。」「会变多。」「不疼。」）或配头顶迷你小动作联想气泡，把逻辑留给画面处境或嘴快搭档点破（原本健谈/毒舌/温柔控场的角色正常说话，偶用名字自称的活泼角色避免连续每句机械复读第三人称名字代替「我」）。
3. 情绪描写写在上方动作行，台词行只留人物原话。
4. 单句精炼（约 15 字内），把解释交给动作和反应；标题锚定第 1 场立规矩/立 Flag 原话或引人好奇的错位半句问话，严禁把第 2–4 场钻空子解法或反转底牌句直接搬上标题泄底。
5. 用一眼能认出的夸张轮廓、大小或道具外形反差传递笑点；核心揭底铁证严禁依赖书页长句手写批注、纸条信件或屏幕小字（超过 4–6 字必糊），一律转化为卷边起毛+醒目红圈/火柴人涂鸦、空容器或肢体对比等静音也秒懂的宏观视觉铁证。

【五、标准分场剧本格式】
- 场头严格使用：**1　内/外　地点　日/夜　（0–16 秒）**
- 动作描写使用简洁现在时视觉短句，按镜头与喜剧气口分段，标清关键道具位置、文字与表情变化。
- 台词严格使用：> 角色：台词原话`;

export const BUILTIN_STYLE_BIBLE_PRESETS = Object.freeze([
  Object.freeze({
    id: "comedy-contrast-45ep",
    title: "45 集高反差轻喜剧圣经（盲评 9.1 分）",
    summary: "从 45 支实片提炼的通用喜剧语法：前 5 秒强反差钩子、冷热温差、道具回旋镖，跨角色班底通用。",
    content: COMEDY_CONTRAST_45EP_CONTENT
  })
]);

export function findStyleBiblePreset(id) {
  const key = String(id || "").trim();
  if (!key) return null;
  return BUILTIN_STYLE_BIBLE_PRESETS.find((item) => item.id === key) || null;
}

export function isComedyStyleBible(styleBible) {
  if (!styleBible || typeof styleBible !== "object" || styleBible.enabled === false) return false;
  const comedy = findStyleBiblePreset("comedy-contrast-45ep");
  if (
    styleBible.presetId === comedy.id
    || styleBible.title === comedy.title
    || (typeof styleBible.storyboardGuide === "string" && styleBible.storyboardGuide.includes("【原剧本最高权威"))
    || (typeof styleBible.shotPromptGuide === "string" && styleBible.shotPromptGuide.includes("按本镜已定节拍极简直译"))
  ) {
    return true;
  }
  if (typeof styleBible.storyboardGuide === "string" || typeof styleBible.shotPromptGuide === "string") {
    return false;
  }
  const attachment = normalizeStyleBibleAttachment(styleBible);
  if (!attachment) return false;
  return (
    attachment.presetId === comedy.id
    || attachment.title === comedy.title
    || Boolean(attachment.content?.includes("【一、新班底迁移原则】"))
    || Boolean(attachment.content?.includes("【一、新班底迁移铁律（严禁照搬无关老梗）】"))
  );
}

const comedyStoryboardGuide = "【原剧本最高权威·横版舞台直拍铁律】上游剧本已定好喜剧节奏与动作，分镜只做忠实干脆的镜头转译，严禁擅自加戏、拆碎动作或堆砌腻歪形容词冲淡原味！开场前 3–5 秒直接拍原剧本的可见动作与对话立钩（禁空景慢热，禁进场先拍脚/衣摆）。全片主打干净端正平视的横版舞台同轴固定机位（1–5 人同场横向一字或围桌正面敞开面向观众互不遮挡，禁真人浅景深虚化过肩前景挡脸，禁连续 3 镜单人站桩切大头），95% 锁死固定机位靠 0 秒硬切换景别（仅极少数连续压迫时快速推近）；双人/多人同框舞台景默认取膝盖或小腿以上的大比例亲密中近景（让 Q 版角色占画框高度 55%–70%，严禁拉成大豪宅 10% 小蚂蚁远景），并保持约 6:4 的「大比例舞台中近景 ⇄ 同轴胸上近景/贴脸大头」交替呼吸（近景与特写占全片 35%–45%，逢心虚自爆、呛咳、微笑发问、咽话憋屈即 0 秒同轴切胸上近景放大五官，禁连续 15 秒以上不切近景）。【防双道具分身与直拍关键点】①visualDesign.locations 空景 layout 只画固定墙门窗与不动的大件背景桌柜沙发，严禁把会被开合、移动、塞入或手持的可变互动道具（垃圾桶、礼盒、台秤、空桶、茶杯等）写进空景 layout（防空景图与视频双道具分身穿帮）！揭底数字、木牌、标签、空盒等铁证 0 秒切画框正中 60%–75% 大特写（停 1.5–2 秒无人声，刷手机/平板优先从设备背面拍角色脸部反应，避免依赖包装小字）；看清铁证或撞枪口瞬间当场 0 秒切 1.5–2 秒占画框高度 75%–85% 的正面贴脸大头颜艺（震惊变大纯白空心圆圈眼 O_O 或豆豆眼，全员破功拍冷面主角同步变 O_O；原剧本有头顶虚线脑补气泡则原样保留，全屏脑补在顶点 0 秒硬切回现实）。②背后灵抓包与潜行偷窥/背地掏道具优先单镜同框交代；摔落用省帧跳切，秒撤退直接 0 秒切空椅子。③Q版防崩坏与口型错峰：短促动作在同框中近景一镜拍完（禁拆起中落或切无头双腿升天框，光脚角色禁编拖鞋）；心虚护盖写双手手掌全程死死向下压平紧贴盖面；张嘴说台词时保持头部稳定，把摇头否认（脖颈竖直稳立、脸庞与下巴沿水平方向依次向左转再向右转快速摇头三次，禁写左右摇晃或残影）与 O_O 变眼放在说前或说完闭嘴的 1–1.5 秒反应拍里；短手放物绕开他人正脸。④开心萌点按需保留柔和粉红小花/星光，保留「嘿咻嘿咻」「嗯～」等萌系人声，严禁给呆愣、惊呆、冒符号或冷场强配任何非物理的虚拟卡通/喜剧/综艺贴片音效。大反转后留 0.8–1.5 秒静音定格，结尾包袱压在最后 1 条 6–10 秒片段内干脆切黑。对白逐字保留原话（目标单句 ≤15 字、每 10 秒 ≤22 字），道具按实况写正向状态（如通体透明、瓶内无液体的空玻璃瓶，或封膜平整），用鲜明轮廓和大小反差传递笑点。";
const comedyShotGuide = "按本镜已定节拍极简直译：只写画面真正可见的核心站位、干脆动作、五官几何表情与逐字台词，绝不堆砌冗余风声、碎吸气或腻歪修饰！慌乱者骤然加速再急停，冷面者慢半拍平声接话；保持人物占画框高度 55%–70% 的大比例端正舞台中近景（禁拍成空旷大房间小蚂蚁远景）或 0 秒硬切 75%–85% 贴脸大头特写（无虚化过肩遮挡、无温吞慢推；证物特写居中占 60%–75%，手机平板从背面拍脸防屏幕乱码）。抖包袱前留 0.5 秒停顿，严守对口型与颜艺/摇头错峰（开口说台词时头部保持稳定朝向，把快速水平摇头、变 O_O 空白圆圈眼/纯黑豆豆眼/蚊香眼、滑大汗滴或头顶虚线脑补气泡放在说前或刚说完闭嘴的 1–1.5 秒反应拍里；严禁用肉眼看不清的『瞳孔骤缩』代替卡通变形眼，破防绝不演成慢悠悠闭眼轻叹，全员破功拍冷面主角同步写明大纯白空心圆圈眼）；开心拍原样落实柔和粉红小花、暖金星光或弯眼晃脚，保留轻快嘿咻嘿咻、嗯～等萌系人声，严禁写入任何非物理的虚拟卡通/喜剧/综艺贴片音效。Q版防崩坏：护盖防打开写双手手掌全程死死向下压平紧贴盖面；摇头否认写脖颈竖直稳立、脸庞与下巴沿水平方向依次向左转再向右转快速摇头三次（严禁写左右摇晃或残影）；短手放物绕开他人正脸，光脚角色保持光脚。按道具实况正向写明，如通体透明、瓶内无液体的空玻璃瓶（completely transparent empty glass bottle with no liquid inside），或封膜平整。宫崎骏／新海诚式暖光只管照明，别演成忧郁慢走。保持分镜台词、切点与总时长。";

// Preserve the author's cue wording. Long custom bibles may put their camera notes after pages of backstory.
function customDirectingExcerpt(content) {
  if (content.length <= 1200) return content;
  const paragraphs = content.split(/\n\s*\n/u);
  const cues = [];
  for (const paragraph of paragraphs) {
    const cue = paragraph.search(/节奏|镜头|画面|表演|运镜|切镜|视觉|停顿|pacing|camera|visual|timing/iu);
    if (cue < 0) continue;
    const start = Math.max(paragraph.lastIndexOf("\n", cue) + 1, paragraph.lastIndexOf("。", cue) + 1, cue - 100);
    cues.push(paragraph.slice(start));
  }
  return (cues.length ? cues.join("\n\n") : content).slice(0, 1200).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
}

export function buildStyleBibleDirectingGuide(styleBible) {
  if (!styleBible) return null;
  const attachment = normalizeStyleBibleAttachment(styleBible);
  if (!attachment) return null;
  const { presetId, title, content } = attachment;
  if (isComedyStyleBible(attachment)) {
    return { storyboardGuide: comedyStoryboardGuide, shotPromptGuide: comedyShotGuide };
  }
  if (!content) throw new Error(`无法解析 styleBible.presetId「${presetId}」，请提供该系列的 content。`);
  const excerpt = customDirectingExcerpt(content);
  return { storyboardGuide: excerpt, shotPromptGuide: excerpt };
}

// The signed source keeps the original. Each model receives only its directing cues.
export function styleBiblePromptInput(input, guideKey) {
  if (!Object.hasOwn(input, "styleBible")) return input;
  const { styleBible, ...rest } = input;
  const guide = buildStyleBibleDirectingGuide(styleBible);
  if (!guide) return rest;
  const { presetId, title } = styleBible;
  return { ...rest, styleBible: { ...(presetId ? { presetId } : {}), ...(title ? { title } : {}), [guideKey]: guide[guideKey] } };
}

function cleanTruncateText(text, limit) {
  const clean = String(text || "").trim();
  if (clean.length <= limit) return clean;
  if (limit <= 0) return "";
  const slice = clean.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "");
  const minCut = Math.floor(slice.length * 0.55);
  let cut = -1;
  for (const sep of ["\n", "。", "；", ". "]) {
    const idx = slice.lastIndexOf(sep);
    if (idx >= minCut && idx > cut) {
      cut = idx + (sep === "\n" ? 0 : 1);
    }
  }
  const result = (cut > 0 ? slice.slice(0, cut) : slice).replace(/[\uD800-\uDBFF]$/u, "").trim();
  return result || slice.trim();
}

function splitStyleBibleSections(text) {
  const headingPattern = /^(?:\d+[.、]\s*|【|#{1,2}\s+)/u;
  const sections = [];
  let current = null;
  for (const line of text.split(/\r?\n/u)) {
    if (headingPattern.test(line.trim())) {
      if (current) sections.push(current);
      current = { heading: line.trim(), lines: [line] };
    } else if (current) {
      current.lines.push(line);
    } else {
      current = { heading: "", lines: [line] };
    }
  }
  if (current) sections.push(current);
  return sections.map((sec) => ({
    heading: sec.heading,
    text: sec.lines.join("\n").trim()
  })).filter((sec) => sec.text);
}

function styleBibleTopicSectionWeight(heading) {
  if (/定位|气质|基调|角色小传|常驻角色|人物小传|常驻角色/iu.test(heading)) return 3;
  if (/叙事|喜剧|节奏|推进|钩子|选题|母题|迁移/iu.test(heading)) return 2;
  return 1;
}

const EXAMPLE_SCRIPT_MARKER = /^(?:#{1,6}\s*)?(?:完整剧本|示范剧本|范例剧本|样片剧本|完整范例)(?:[\s\d：:（(]|$)/mu;
const PREVENTIVE_SECTION_HEADING = /^(?:(?:#{1,3}\s*|\d+[.、]\s*|【)[^\n]*?(?:严禁出现|Anti-Patterns|反模式|禁用套路|避坑清单))/iu;
const TOP_LEVEL_SECTION_HEADING = /^(?:#{1,2}\s+|【|\d+[.、]\s+)/u;
const PREVENTIVE_LINE_PREFIX = /^(?:[-*•]\s*)?(?:\*\*)?(?:禁区|OOC\s*红线|道具与新鲜感纪律)(?:\*\*)?\s*[：:]/iu;

function stripStyleBibleExampleScripts(rawContent) {
  const markerMatch = EXAMPLE_SCRIPT_MARKER.exec(rawContent);
  return (markerMatch ? rawContent.slice(0, markerMatch.index) : rawContent).trim();
}

/**
 * 剥离圣经里的预防性禁令与反模式清单（如 Anti-Patterns、禁区、OOC 红线与旧梗禁用清单），
 * 仅保留正向的定位、角色魅力、喜剧推进机制与对白节奏；保持原有换行结构，不改动分镜/视频提示词的防镜头出错规则。
 */
export function stripStyleBiblePreventiveSections(rawContent) {
  if (!rawContent) return "";
  const lines = String(rawContent).split(/\r?\n/u);
  const kept = [];
  let skippingSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (PREVENTIVE_SECTION_HEADING.test(trimmed)) {
      skippingSection = true;
      continue;
    }
    if (skippingSection) {
      if (TOP_LEVEL_SECTION_HEADING.test(trimmed)) {
        skippingSection = false;
      } else {
        continue;
      }
    }
    if (PREVENTIVE_LINE_PREFIX.test(trimmed)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function resolveRawStyleBibleContent(styleBible) {
  if (!styleBible) return "";
  const attachment = normalizeStyleBibleAttachment(styleBible);
  if (!attachment) return "";
  return attachment.content || (attachment.presetId ? findStyleBiblePreset(attachment.presetId)?.content || "" : "");
}

const CHARACTER_SECTION_HEADING = /(?:常驻角色小传|角色小传|人物小传|常驻角色)/u;
const CHARACTER_ENTRY_HEADING = /^(?:###\s+)?([^\s：:（(][^：:\n]{0,32}?)\s*[（(][^）)\n]{2,}[）)]/u;
const CHARACTER_FIELD_PREFIX = /^(?:[-*•]\s*)?(?:反差魅力|人物关系|台词节奏|标志反应|OOC|核心原则|一句话定位|核心爽点|基调与节奏|单集时长|标题规律|高频选题|前\s*5\s*秒|标准起承转合|喜剧分工|道具与宠物|结尾收束|升级手法|风格|停顿与留白|禁区|场号行|动作行|台词行|喜剧位置)/u;

function normalizeCharMatchKey(value) {
  return String(value || "").trim().toLowerCase().normalize("NFKC");
}

function extractEntryNames(line) {
  const trimmed = String(line || "").trim().replace(/^###\s+/u, "");
  const beforeParen = trimmed.split(/[（(]/u)[0] || "";
  return beforeParen
    .split(/[\/／、,，]|与|和/u)
    .map((part) => normalizeCharMatchKey(part))
    .filter((part) => part.length >= 1);
}

function characterBlockMatches(headingLine, targetKeys) {
  const names = extractEntryNames(headingLine);
  if (!names.length) return false;
  return names.some((entryName) =>
    targetKeys.some((key) =>
      entryName === key
      || (key.length >= 2 && entryName.includes(key))
      || (entryName.length >= 2 && key.includes(entryName))
      || (key.length === 1 && (entryName === key || entryName === `${key}宝` || entryName === `小${key}` || entryName === `老${key}`))
    )
  );
}

/**
 * 当风格圣经里混合了多个班底/IP 的角色小传时，按当前系列的角色名单（含别名）自动提纯：
 * - 命中当前系列角色：只保留本班底角色小传，释放大量上下文预算给喜剧语法与本班底化学反应；
 * - 一个都未命中（全新原创班底迁移）：去掉无关 IP 角色小传，保留通用喜剧语法与迁移法则。
 */
export function filterStyleBibleBySeriesCharacters(rawContent, characterNames = []) {
  const targetKeys = [...new Set((Array.isArray(characterNames) ? characterNames : []).map(normalizeCharMatchKey).filter(Boolean))];
  if (!rawContent || !targetKeys.length) return rawContent;

  const sections = splitStyleBibleSections(rawContent);
  if (sections.length < 2) return rawContent;

  let changed = false;
  const filteredSections = sections.map((sec) => {
    if (!CHARACTER_SECTION_HEADING.test(sec.heading)) return sec.text;
    const lines = sec.text.split(/\r?\n/u);
    const headingLine = lines[0];
    const introLines = [];
    const blocks = [];
    let current = null;

    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i];
      const trimmed = line.trim();
      const isEntryStart = Boolean(trimmed)
        && !CHARACTER_FIELD_PREFIX.test(trimmed)
        && (trimmed.startsWith("### ") || CHARACTER_ENTRY_HEADING.test(trimmed));
      if (isEntryStart) {
        if (current) blocks.push(current);
        current = { heading: trimmed, lines: [line] };
      } else if (current) {
        current.lines.push(line);
      } else {
        introLines.push(line);
      }
    }
    if (current) blocks.push(current);
    if (blocks.length < 2) return sec.text;

    const matched = blocks.filter((block) => characterBlockMatches(block.heading, targetKeys));
    if (matched.length === blocks.length) return sec.text;
    changed = true;
    if (!matched.length) {
      return `${headingLine}\n（本系列为独立角色班底，已自动略去圣经中其他剧组的人物小传；请严格以本系列人物资料卡与下方通用喜剧语法为准。）`;
    }
    return [
      headingLine,
      ...introLines.filter((l) => l.trim()),
      ...matched.map((block) => block.lines.join("\n").trim())
    ].filter(Boolean).join("\n");
  });

  return changed ? filteredSections.join("\n\n") : rawContent;
}

/**
 * 为完整成稿（draft）准备风格圣经：
 * 保留定位、角色边界、节奏与对白规范，剥离末尾整篇范例剧本；若提供当前系列角色名单则自动过滤无关剧组角色小传。
 */
export function buildStyleBibleDraftGuide(styleBible, { characterNames = [] } = {}) {
  const rawContent = resolveRawStyleBibleContent(styleBible);
  if (!rawContent) return "";
  return stripStyleBiblePreventiveSections(
    filterStyleBibleBySeriesCharacters(stripStyleBibleExampleScripts(rawContent), characterNames)
  );
}

/**
 * 为故事规划对话（turn）准备风格圣经：
 * 保留定位、本系列角色小传、叙事节奏与对白风格，剥离示范剧本、无关剧组角色卡与预防性反模式清单。
 */
export function buildStyleBiblePlanningGuide(styleBible, { characterNames = [] } = {}) {
  const rawContent = resolveRawStyleBibleContent(styleBible);
  if (!rawContent) return "";
  return stripStyleBiblePreventiveSections(
    filterStyleBibleBySeriesCharacters(stripStyleBibleExampleScripts(rawContent), characterNames)
  );
}

/**
 * 为选题生成（topics）提炼风格圣经：剥离示范剧本、分场格式与无关剧组角色卡，
 * 保留定位气质、本系列角色小传与人设边界、高频选题母题、叙事机制与禁用套路，控制在 STYLE_BIBLE_TOPICS_MAX_CHARS 内。
 */
export function buildStyleBibleTopicsGuide(styleBible, { characterNames = [] } = {}) {
  const stripped = buildStyleBiblePlanningGuide(styleBible, { characterNames });
  if (!stripped) return "";
  if (stripped.length <= STYLE_BIBLE_TOPICS_MAX_CHARS) return stripped;

  const sections = splitStyleBibleSections(stripped);
  const hasRealHeadings = sections.some((sec) => Boolean(sec.heading));
  if (!hasRealHeadings) {
    return cleanTruncateText(stripped, STYLE_BIBLE_TOPICS_MAX_CHARS);
  }

  const kept = sections
    .filter((sec) => !/分场剧本格式|剧本格式/u.test(sec.heading))
    .map((sec, index) => ({ ...sec, index, weight: styleBibleTopicSectionWeight(sec.heading) }));
  if (!kept.length) return "";

  const priorityPool = kept.filter((sec) => sec.weight >= 2);
  const priorityChars = priorityPool.reduce((sum, sec) => sum + sec.text.length, 0);
  const selected = priorityPool.length && priorityChars > STYLE_BIBLE_TOPICS_MAX_CHARS ? priorityPool : kept;

  const separatorChars = Math.max(0, selected.length - 1) * 2;
  let remainingBudget = Math.max(0, STYLE_BIBLE_TOPICS_MAX_CHARS - separatorChars);
  const allocations = new Map();
  let pending = [...selected];

  while (pending.length) {
    const totalWeight = pending.reduce((sum, sec) => sum + sec.weight, 0);
    let settled = false;
    const nextPending = [];
    for (const sec of pending) {
      const share = Math.floor((remainingBudget * sec.weight) / totalWeight);
      if (sec.text.length <= share) {
        allocations.set(sec.index, sec.text.length);
        remainingBudget -= sec.text.length;
        settled = true;
      } else {
        nextPending.push(sec);
      }
    }
    if (!settled) {
      let left = remainingBudget;
      const remWeight = nextPending.reduce((sum, sec) => sum + sec.weight, 0);
      nextPending.forEach((sec, idx) => {
        const share = idx === nextPending.length - 1 ? left : Math.floor((remainingBudget * sec.weight) / remWeight);
        allocations.set(sec.index, share);
        left -= share;
      });
      break;
    }
    pending = nextPending;
  }

  const combined = selected
    .map((sec) => cleanTruncateText(sec.text, allocations.get(sec.index) ?? 0))
    .filter(Boolean)
    .join("\n\n");
  return cleanTruncateText(combined, STYLE_BIBLE_TOPICS_MAX_CHARS);
}
