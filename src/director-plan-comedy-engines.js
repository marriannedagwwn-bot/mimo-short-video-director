// 导演规划阶段的喜剧创作标准与 6 套可复用喜剧剧情机关（从 45 支实片拆解收敛）：
// - PURE_COMEDY_STANDARD：单核递进处境喜剧的三条简洁正向原则
// - COMEDY_PLOT_ENGINES + COMEDY_ACCELERATOR_NOTE：在对话搭骨架（turn）、查梗造变体（meme-research）
//   与无故事引擎库时的选题阶段（topics）提供具象结构抓手。

export const PURE_COMEDY_STANDARD = `1. 日常原生：在客厅、厨房、卧室、茶室等日常场景发生，3秒大白话秒懂起手，善用原生普通物件（禁全息代码改重力/多步电磁涡轮等伪科幻机关）。
2. 单核递进：单集只死磕1个直球切口（禁叠双大梗、禁同一奇观梗连发），笑点须长在角色独有职业脑回路、关系双标、反差癖好或专属设定上（必过「张三李四替换必死测试」），2–3拍推到高点，把荒诞设定当真事演到底。
3. 画面好笑：关掉声音光看画面也能笑出声，疯画面配纯天然大白话歪理或冷刀子（禁拽成语与谐音双关，禁砸游戏机水结局），1–2秒静音定格干脆收住。`;

export const COMEDY_PLOT_ENGINES = Object.freeze([
  Object.freeze({
    id: "hidden-hand-delayed-reveal",
    name: "暗箱假成功与延迟揭底",
    blueprint: "先用角色技能/暗处机关造出一次「假成功」让主角深信并顺嘴埋下真凶线索 → 首次失效时误归因甩锅给无辜旁人 → 排除替罪羊后状况失控爆表 → 后半段切镜头或由冷静旁观者一句点破幕后黑手（若玩双面梗如「X来/X回」，把另一半藏给幕后黑手延迟抖出）。"
  }),
  Object.freeze({
    id: "literal-loophole",
    name: "单线程直球与字面卡 Bug",
    blueprint: "较真方立严密规矩或长篇训话，单线程主角完全不在同一频道，严格按字面漏洞或微小执念一秒击穿防线（如不许出门就翻窗、锁门就爬窗拿空奶瓶、骂完以为对方难过结果走近只为捞走杯里柠檬片）。"
  }),
  Object.freeze({
    id: "mishearing-self-fulfilling",
    name: "空耳传话与自证预言",
    blueprint: "同一句话或画面在双方眼里指代不同，经由极度实诚的传话筒脱离语境传递或被迫改口后连环踩雷；高级收口是让被冤枉者阴差阳错演成对方脑补的现场（自证预言）。"
  }),
  Object.freeze({
    id: "stubborn-denial-hard-proof",
    name: "死撑嘴硬与客观铁证打脸",
    blueprint: "高投入折腾或对着离谱现实嘴硬自我催眠 → 中段先给一次「差点洗白/以为成功」的假希望 → 立刻被客观数字、物理实况或他人零成本随手一击打脸，静音石化或面不改色闭环洗脑。"
  }),
  Object.freeze({
    id: "white-lie-backfire",
    name: "善意撒谎与甜蜜反噬",
    blueprint: "傲娇或心软方为面子/怕对方失望说了违心话或善意谎言，单纯方 100% 当真并加倍热情兑现，撒谎者有苦说不出精准吞下回旋镖。"
  }),
  Object.freeze({
    id: "ab-copycat-escalation",
    name: "A/B 对照抄作业崩坏",
    blueprint: "对照组轻松示范正常互动，主角组偷学连抄 2–3 轮，因道具尺度暴走、断章取义或对象属性错配逐轮翻车，最后一轮先给 2 秒「居然快成功了」假象再突然核爆。"
  })
]);

export const COMEDY_ACCELERATOR_NOTE =
  "节奏加速器：若有 2–3 岁幼崽或呆萌小辈，台词简短奶气（单字、短呼唤或动作反应），靠「把小事脑补成大场面 + 告状带路把两拨人撞一起」推进；高潮前可先放一次虚惊假警报再真爆，结尾优先 1–2 秒静音定格或极短冷补刀。";

export const COMEDY_PLOT_ENGINES_BRIEF = [
  ...COMEDY_PLOT_ENGINES.map((engine, idx) => `${idx + 1}. 【${engine.name}】${engine.blueprint}`),
  COMEDY_ACCELERATOR_NOTE
].join("\n");

const ROLE_HEADERS = Object.freeze({
  "meme-research":
    "## 喜剧机关装配参考（优先把不同变体错开装配到下面机关里，至少 1 条走「暗箱假成功+把反口令藏给幕后黑手延迟揭底」，并把梗嫁接到角色原生技能或原著设定上）：",
  topics:
    "## 可选喜剧剧情机关（同一批候选尽量各自选用不同机关，写出具体的假成功/误归因/延迟揭底/字面漏洞落点）：",
  turn:
    "## 喜剧构思机关参考（走剧情喜剧 dramatic 或点名用梗时，可借此搭建多层错位骨架，让问题选项聚焦「暗箱真凶 / 误归因对象 / 延迟揭底方式 / 自证预言」等结构分叉；走生活片段 slice_of_life 时顺着生活质感自然推演即可）："
});

export function comedyEnginesPromptSection({ role = "turn" } = {}) {
  const header = ROLE_HEADERS[role] || ROLE_HEADERS.turn;
  return `\n${header}\n${COMEDY_PLOT_ENGINES_BRIEF}\n`;
}

/**
 * 为单批 AI 选题生成极简、角色优先的多样性引导。
 */
export function buildTopicsDiversityBrief({
  count = 6,
  characterNames = [],
  fixedName = "",
  hasStyleBible = false,
  direction = ""
} = {}) {
  const n = Math.max(2, Math.min(8, Number(count) || 6));
  const uniqueChars = [...new Set(characterNames.map((name) => String(name || "").trim()).filter(Boolean))];
  const dirText = String(direction || "").trim();
  const fixed = String(fixedName || "").trim();
  const fixedExplicitInDirection = Boolean(fixed && dirText.includes(fixed));
  const ensembleFlexible = uniqueChars.length >= 3 && !fixedExplicitInDirection;

  const castRule = ensembleFlexible
    ? `- 角色搭档：本系列常驻角色有「${uniqueChars.join("、")}」。先看哪 2–3 位角色的性格软肋最能撞出火花再选角，让整批 ${n} 条的搭档组合各有变化（右侧暂存「${fixed || "某一位角色"}」仅作参考）。`
    : fixed
      ? `- 角色搭档：每条围绕「${fixed}」展开，搭档与核心反差尽量错开。`
      : `- 角色搭档：每条聚焦 2–3 位核心角色，让整批 ${n} 条的搭档组合各有变化。`;

  const bibleRule = hasStyleBible
    ? "\n- 圣经用法：把挂载的风格圣经当成角色性格和语感参考，写出全新的日常处境。"
    : "";

  return `\n## 本批 ${n} 条选题的创作原则（角色优先、整批丰富）
- 先角色、后处境、再选场景：从人物资料与性格软肋出发，为 ${n} 条各自构思一件不同的日常小事（其中最多 1 条走轻巧治愈日常 slice_of_life，其余走 dramatic）。
${castRule}
- 表达自然：全篇说大白话，标题句式自然错开；每条的标题、简介、四拍与收尾里的物件和包袱保持一致。${bibleRule}\n`;
}
