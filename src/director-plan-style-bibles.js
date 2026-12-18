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
- 第 1 拍【极速立钩】：抛出反常识动作、悖论规则或荒诞目标。
- 第 2 拍【错位起势】：建立一条看似正经的规矩或标尺，马上用信息差或字面执行制造首次翻车。
- 第 3 拍【阶梯加码 / 假安全区蓄力】：按「三的法则」前两次建立预期、第三次破格反噬；善用多米诺连锁（上一个烂摊子直接撞上下一颗雷）和 2–6 秒「虚线框夸张脑补小剧场」放大落差；在真正爆破前放一句假安慰让角色得意忘形。
- 第 4 拍【回旋镖收网与干脆定格】：前 30 秒看似随手带过的糖、小纸条、数字、规则或口误，末尾精准飞回来击中自己。收尾优先「静音 1–2 秒 + 空白圆圈眼/冷汗石化定格」「首尾金句闭环」「10 秒黑屏后冷彩蛋揭晓幕后真凶」或「萌宠/机关物理急刹」，最高潮处干脆收住。

【四、对白与画面表现】
1. 对白极短、口语化、高功能性：善用空白圆圈眼、星星眼、蚊香眼、额头青筋、汗滴、头顶问号气泡或道具数字变动来讲清信息。
2. 善用「1–2 秒静音气口」与「慢半拍刹车」（先一本正经答应或骂完，顿一拍才反应过来「诶？不对！」）。傲娇与心虚可用短促结巴，冷静与天然呆用极简短句或单字（嗯/哦/不疼）四两拨千斤，紧扣当前处境与前文因果。
3. 情绪描写写在上方动作行，台词行只留人物原话。
4. 单句精炼（约 15 字内），把解释交给动作和反应。
5. 用一眼能认出的夸张轮廓、大小或道具外形反差传递笑点。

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

const comedyStoryboardGuide = "开场前 3–5 秒用反常的可见动作立钩，跳过慢热铺陈，严禁开场留 5 秒以上的空景、慢悠悠喝水或独自走走廊凑时长。若上游剧情已写出贴合角色当下心理的定制微表情与动作链（如深色大圆黑瞳内三个纯白小圆点高频微颤波光眼+微张小嘴口水、禁令回响急刹、亮小电灯泡、直观小人动作气泡或专属掩饰小动作），分镜必须优先原汁原味还原上游定制演法，绝不擅自涂改成千篇一律的四角黄星星眼或通用模板贴纸。包袱、抓包或反转时可快速推近、切反应特写，放大可被视频模型画出的肢体与五官反差（如猛地僵住/后仰、瞳孔骤缩成 O_O 空白圆圈眼、动作骤停卡在半空、物件滑落，不要只靠一句抽象的冷汗或优雅轻叹导致拍成面无表情）；全员或主角破功定格拍里，最高冷的主角（如冷面长辈）也必须同步变成大纯白空心圆圈眼 O_O，绝不只让配角变而把冷面主角留成正常黑眼；开心、得意或萌系爆发时大方让人物身后浮现柔和漂浮的粉红小花、暖金星光或粉嫩泡泡，惊呆破防时按当拍选用 O_O 空白圆圈眼、豆豆眼、汗滴、头顶小白魂或虚线脑补气泡；只禁刺眼廉价的黑白漫画冲击放射线/速度线/集中线，避免全程平视中景。幼崽和 Q 版角色走路、搬东西、蹦跳、得意时，大方写进「嘿咻嘿咻」「哒哒」「嗯～」「诶？」等萌系动作人声与 Q 版弹性小动作；严禁给呆愣、惊呆、冒符号或冷场强配任何非物理的虚拟卡通/喜剧/综艺贴片音效（如惊呆喜剧重音「噔」、气泡轻响「啵」、石化咔嚓、低沉咯噔骤停、电视综艺木鱼、电子警报等），这类喜剧瞬间一律只用真实物理动作声戛然而止与干净静默留白，严禁模型乱配低质贴片音。室内 Q 版喜剧保持亲密中近景与双人同框节奏，禁止为了拍落地或短距走动突然拉到人物缩成小豆丁的全屋监控大广角（改用中景让角色落进或走入画框）；对话优先双人/三人同框中近景边做小动作边反应，严禁连续 3 镜以上“谁说话就切谁”的单人正面站桩对口型；视角空镜只留给必须看清的关键异变（如数字、空盘、门缝亮灯），人物瞄向普通家具准备行动时直接用视线与动作承接，不硬插静止家具空镜打断节奏。大反转后留 0.8–1.5 秒静音定格，**结尾包袱、静音定格与最后一句落点原则上压在最后 1 条 6–10 秒片段内干脆切黑，严禁把伸手碰道具、拉回道具、夹菜悬停拆成两条共 18–20 秒的慢动作拖沓收尾**。把长解释分配到短句和听者反应，目标单句 ≤15 字、每 10 秒对白合计 ≤22 字；锁定的原话和说话人逐字保留，用切反应与分配时长承接。按已有道具的实况写出正向可见状态，如通体透明、瓶内无液体的空玻璃瓶，或封膜平整、封口完整。用鲜明轮廓和大小反差传递笑点，避免依赖包装小字。";
const comedyShotGuide = "按本镜已定节拍表演：慌乱者骤然加速再急停，冷面者慢半拍平声接话；若分镜或上游剧本已指定专属微表情细节（如深色大圆黑瞳内三个纯白圆形高光点高频微颤闪烁的水汪汪期待眼神、小嘴微张挂透明口水、头顶暖黄发光卡通小电灯泡或云朵气泡内迷你 Q 版角色动作画面），正向精确写出该五官与图标细节，不擅自替换成普通四角星星眼；有包袱时在抖包袱前留 0.5 秒停顿，写清表情从得意到僵住、眼睛骤然变成 O_O 空白圆圈眼、纯黑豆豆眼、大汗滴或头顶小白魂、身子猛地一僵或后撤半步等视频模型一眼能画出来的可见肢体反差（破防或僵住绝不演成慢悠悠闭眼轻叹的温柔治愈感，且全员 O_O 破功拍里冷面主角的眼睛也必须同样明确写成大纯白空心圆圈眼，绝不留成普通黑眼）；开心、得意或撒娇拍大方落实人物身后柔和漂浮的粉红小花、暖金星光、弯月笑眼与粉红腮红；保留角色可爱的萌系动作人声（如幼崽走路/搬东西时的轻快嘿咻嘿咻、用力唔嘿、开心轻哼、吃东西嗯～），绝不洗成干燥机械环境音；同时严禁写入任何非物理的虚拟卡通/喜剧/综艺贴片音效（如惊呆喜剧重音「噔」、气泡轻响「啵」、石化咔嚓、低沉咯噔骤停、电视综艺木鱼、电子警报等），惊呆、冒符号与冷场拍一律只留真实物理声或干净静默留白。局部特写或贴地低机位只写本拍取景画框内真正可见的物件，不把桌面、高处等画外背景道具写进该 beat（防视频模型把桌面水杯/餐具画到地板上）；同穿相似服装的 Q 版角色在局部或背影镜头里带出发色或标志发饰区分主体。按道具实况正向写明空或未开封，如通体透明、瓶内无液体的空玻璃瓶（completely transparent empty glass bottle with no liquid inside），或封膜平整贴紧瓶口。宫崎骏／新海诚式暖光只管照明，喜剧惊慌与破防仍要干脆利落，别演成忧郁慢走或慢生活治愈番。保持分镜的台词、切点与总时长。";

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
  const comedy = findStyleBiblePreset("comedy-contrast-45ep");
  if (
    presetId === comedy.id
    || title === comedy.title
    || content?.includes("【一、新班底迁移原则】")
    || content?.includes("【一、新班底迁移铁律（严禁照搬无关老梗）】")
  ) {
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
