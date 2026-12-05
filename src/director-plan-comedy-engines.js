// 从 45 支实片拆解中收敛出的 6 套可复用喜剧剧情机关 + 1 套节奏加速器。
// 只在构思阶段（查梗造变体、AI 想选题、Turn 1 搭骨架）按需提供具体装配蓝图，
// 不绑定具体角色或旧道具，也不强迫生活片段型（slice_of_life）套用复杂反转。

export const COMEDY_PLOT_ENGINES = Object.freeze([
  Object.freeze({
    id: "hidden-hand-delayed-reveal",
    name: "暗箱假成功与延迟揭底",
    blueprint: "先用角色技能/暗处机关造出一次「假成功」让主角深信并顺嘴埋下真凶线索 → 首次失效时误归因甩锅给无辜旁人 → 排除替罪羊后状况失控爆表 → 后半段切镜头或由冷静旁观者一句点破幕后黑手（若玩双面梗如「X来/X回」，把另一半藏给幕后黑手延迟抖出，不要开场面对面全喊完）。"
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
  "节奏加速器：若有 2–3 岁幼崽或呆萌小辈，台词极短（单字、短呼唤或动作反应，绝不说大人相声长句），让她靠「把小事脑补成原著世界观级大场面 + 告状带路把两拨人撞一起」推进；高潮前可先放一次虚惊假警报再真爆，结尾优先 1–2 秒静音定格或极短冷补刀，不口播解释笑点。";

export const COMEDY_PLOT_ENGINES_BRIEF = [
  ...COMEDY_PLOT_ENGINES.map((engine, idx) => `${idx + 1}. 【${engine.name}】${engine.blueprint}`),
  COMEDY_ACCELERATOR_NOTE
].join("\n");

const ROLE_HEADERS = Object.freeze({
  "meme-research":
    "## 喜剧机关装配参考（造变体时不要全写成「面对面你喊我喊」的直白对白；优先把不同变体错开装配到下面机关里，至少 1 条走「暗箱假成功+把反口令藏给幕后黑手延迟揭底」，并把梗嫁接到角色原生技能或原著设定上）：",
  topics:
    "## 可选喜剧剧情机关（同一批候选尽量各自选用不同机关，写出具体的假成功/误归因/延迟揭底/字面漏洞落点，避免全写成同一种直白争执）：",
  turn:
    "## 喜剧构思机关参考（当本集走剧情喜剧 dramatic 或点名用梗时，用来把单层直给段子升级成多层错位骨架，并让问题选项聚焦「暗箱真凶 / 误归因对象 / 延迟揭底方式 / 自证预言」等结构分叉；若本集走温馨生活片段 slice_of_life，顺着生活质感自然推演即可，不必强套复杂反转）："
});

export function comedyEnginesPromptSection({ role = "turn" } = {}) {
  const header = ROLE_HEADERS[role] || ROLE_HEADERS.turn;
  return `\n${header}\n${COMEDY_PLOT_ENGINES_BRIEF}\n`;
}
