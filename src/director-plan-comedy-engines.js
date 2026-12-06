// 从 45 支实片拆解中收敛出的 6 套可复用喜剧剧情机关 + 1 套节奏加速器。
// 只在构思阶段（查梗造变体、AI 想选题、Turn 1 搭骨架）按需提供具体装配蓝图，
// 不绑定具体角色或旧道具，也不强迫生活片段型（slice_of_life）套用复杂反转。

export const COMEDY_PLOT_ENGINES = Object.freeze([
  Object.freeze({
    id: "hidden-hand-delayed-reveal",
    name: "暗箱假成功与延迟揭底",
    blueprint: "先借角色技能或暗处小动作造出一次「假成功」让主角深信并顺手埋下线索 → 首次失效时误归因甩锅给无辜旁人 → 排除替罪羊后状况失控 → 后半段切镜头或由冷静旁观者一句点破真正幕后手笔（双面口令类梗把另一半延迟抖出，不在开场一次喊完）。"
  }),
  Object.freeze({
    id: "literal-loophole",
    name: "单线程直球与字面卡 Bug",
    blueprint: "较真方立下看似严密的规矩或长篇训话，单线程执行者完全不在同一频道，严格按字面漏洞或微小执念一秒击穿防线，就地取材用当下环境里的原生物件给出意想不到的解法。"
  }),
  Object.freeze({
    id: "mishearing-self-fulfilling",
    name: "空耳传话与自证预言",
    blueprint: "同一句话或动作在双方眼里指代不同，经由实诚的中间人脱离语境传递或被迫改口后连环踩雷；进阶收口是让被冤枉者阴差阳错演成对方脑补的现场（自证预言）。"
  }),
  Object.freeze({
    id: "stubborn-denial-hard-proof",
    name: "死撑嘴硬与客观铁证打脸",
    blueprint: "高投入折腾或对着离谱现实嘴硬自我催眠 → 中段先给一次「以为蒙混过关」的假希望 → 立刻被客观数字、物理实况或他人零成本随手一击戳穿，干脆定格或面不改色闭环圆场。"
  }),
  Object.freeze({
    id: "white-lie-backfire",
    name: "善意撒谎与甜蜜反噬",
    blueprint: "傲娇或心软方为面子/怕对方失望说了违心话或善意谎言，单纯方 100% 当真并加倍热情兑现，撒谎者有苦说不出精准吞下回旋镖。"
  }),
  Object.freeze({
    id: "ab-copycat-escalation",
    name: "A/B 对照抄作业崩坏",
    blueprint: "正常组轻松示范一件日常小事，主角组换人或换物生搬硬套连抄 2–3 轮，因尺度暴走、断章取义或对象属性错配逐轮跑偏，最后一轮先给 2 秒「居然快成功了」假象再破功。"
  })
]);

export const COMEDY_ACCELERATOR_NOTE =
  "节奏加速器：若有幼崽或呆萌小辈，台词极短（单字、短呼唤或动作反应，绝不说大人相声长句），多靠直觉行动、好奇心或脑补反差推进节奏；戏剧冲突型可按需在高潮前放一次虚惊再真爆，收尾不口播解释笑点，可按情绪在静音定格、冷补刀、误打误撞成功或暖萌留白间切换。";

export const COMEDY_PLOT_ENGINES_BRIEF = [
  ...COMEDY_PLOT_ENGINES.map((engine, idx) => `${idx + 1}. 【${engine.name}】${engine.blueprint}`),
  COMEDY_ACCELERATOR_NOTE
].join("\n");

const ROLE_HEADERS = Object.freeze({
  "meme-research":
    "## 喜剧机关装配参考（造变体时不要全写成「面对面你喊我喊」的直白对白；优先把不同变体错开装配到下面机关里，至少 1 条走「暗箱假成功+把反口令藏给幕后黑手延迟揭底」，并把梗嫁接到角色原生技能或原著设定上）：",
  topics:
    "## 可选喜剧剧情机关（仅作按需启发，严禁把 6 条当成填空表逐条照搬，更不要在 tagline 里写出「采用【XXX】」字样；同一批选题尽量走出不同叙事节奏）：",
  turn:
    "## 喜剧构思机关参考（当本集走剧情喜剧 dramatic 或点名用梗时，用来把单层直给段子升级成多层错位骨架，并让问题选项聚焦「暗箱真凶 / 误归因对象 / 延迟揭底方式 / 自证预言」等结构分叉；若本集走温馨生活片段 slice_of_life，顺着生活质感自然推演即可，不必强套复杂反转）："
});

export function comedyEnginesPromptSection({ role = "turn" } = {}) {
  const header = ROLE_HEADERS[role] || ROLE_HEADERS.turn;
  return `\n${header}\n${COMEDY_PLOT_ENGINES_BRIEF}\n`;
}

// 选题多样性抽签池：刻意打破「每次都写自家客厅+固定 4 个桥段+全员冒号标题+全员石化打脸」的同质化惯性。
export const TOPIC_OUTDOOR_ARENAS = Object.freeze([
  "外出采买与结账（超市、菜场、便利店或自助收银台）",
  "外食与饮品现场（奶茶店、咖啡馆、早餐摊、甜品店或夜市小吃）",
  "公共空间与排队（公园长椅、抓娃娃机、理发店、宠物店或书店）",
  "出行与交通途中（雨天撑伞接人、公交地铁、打车候车或快递驿站）",
  "邻里串门与户外偶遇（帮邻居代管物件、广场散步、公园喂鸟或社区活动）",
  "季节与天气微场景（大太阳避暑买冰、大风天抢救物件、初雪试新衣或傍晚散步）"
]);

export const TOPIC_INDOOR_ARENAS = Object.freeze([
  "突发环境状况（临时停电、断网、空调罢工、停水或暴雨忘收衣）",
  "动手任务与家务挑战（组装家具、贴墙纸、大扫除翻出旧物或修补小物件）",
  "客人来访或收错包裹（临时接待客人、拆错神秘快递或借还东西）",
  "非客厅角落（阳台种花晾衣、玄关出门前五分钟、书房找证件或旧相册）",
  "休闲小比赛与互动（桌游、拼图、手工、拍照打卡、猜谜或体能小比拼）",
  "日常技能互教（学拍照、学做一道新点心、教新设备用法或练一项小才艺）"
]);

export const TOPIC_FRESH_DRIVES = Object.freeze([
  Object.freeze({
    id: "reluctant-allies",
    name: "临时结盟与现场打配合",
    mode: "dramatic",
    hint: "平时步调不一或爱互呛的两人遇上突发小状况，被迫现场联手遮掩或完成任务，各怀小算盘却意外擦出默契。"
  }),
  Object.freeze({
    id: "accidental-triumph",
    name: "误打误撞的离谱成功",
    mode: "dramatic",
    hint: "不按常理的偏门操作一路看似要完蛋，最后却阴差阳错达成超预期结果，反把一旁较真的人整沉默。"
  }),
  Object.freeze({
    id: "clumsy-care",
    name: "笨拙体贴与细节温差",
    mode: "slice_of_life",
    hint: "不强造大危机或打脸反转，围绕一件具体日常小事展现嘴硬心软、别扭护短与鲜活生活质感。"
  }),
  Object.freeze({
    id: "object-relay",
    name: "小物件漂流与连环误读",
    mode: "slice_of_life",
    hint: "一件不起眼的原生小物件在 2–3 人手里转了一圈，每经一手都被当成不同用途，最后自然回到原点解开错位。"
  }),
  Object.freeze({
    id: "taste-clash",
    name: "标准碰撞与审美拉锯",
    mode: "slice_of_life",
    hint: "两个性格截然不同的角色对同一件小事坚持完全相反的标准，各自较劲又暗暗迁就，轻松收口。"
  })
]);

export const TOPIC_TITLE_STYLES = Object.freeze([
  "事件/动作短语（禁止用「角色名：……」冒号体，直接抓具体事件或荒诞画面）",
  "悬念问句或紧迫倒计时句（禁止用「角色名：……」冒号体）",
  "轻松日常动画片名体（禁止用「角色名：……」冒号体，像一集日常番标题）",
  "反差台词体（仅这一条允许用「角色名：……」冒号体，其余条不要再用冒号体）"
]);

export const TOPIC_ENDING_FLAVORS = Object.freeze([
  "误打误撞大获全胜，旁人无言以对",
  "暖萌日常小余韵，靠无台词小动作自然收口",
  "精准回收开场小物件或小细节，轻巧闭环",
  "静音停顿或一句紧扣前文的冷幽默短句急刹",
  "路人、宠物或局外人无心一句话替全场定调"
]);

function shuffledCopy(items, random = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildCastSlotHints({ count, characterNames = [], fixedName = "", random = Math.random }) {
  const unique = [...new Set(characterNames.map((n) => String(n || "").trim()).filter(Boolean))];
  if (unique.length < 3) return [];
  const fixed = String(fixedName || "").trim();
  const others = fixed ? unique.filter((n) => n !== fixed) : unique;
  const pairs = [];
  if (fixed && others.length >= 2) {
    const rotOthers = shuffledCopy(others, random);
    for (let i = 0; i < rotOthers.length; i += 1) {
      pairs.push(`${fixed} + ${rotOthers[i]}（2 人主打，聚焦贴身互动）`);
    }
    for (let i = 0; i < rotOthers.length; i += 1) {
      const next = rotOthers[(i + 1) % rotOthers.length];
      if (next !== rotOthers[i]) {
        pairs.push(`${fixed} + ${rotOthers[i]} + ${next}（3 人三角拉扯）`);
      }
    }
  } else {
    const rot = shuffledCopy(unique, random);
    for (let i = 0; i < rot.length; i += 1) {
      const a = rot[i];
      const b = rot[(i + 1) % rot.length];
      if (a !== b) pairs.push(`${a} + ${b}（2 人主打）`);
    }
    for (let i = 0; i < rot.length; i += 1) {
      const a = rot[i];
      const b = rot[(i + 1) % rot.length];
      const c = rot[(i + 2) % rot.length];
      if (new Set([a, b, c]).size === 3) pairs.push(`${a} + ${b} + ${c}（3 人互动）`);
    }
  }
  return shuffledCopy(pairs, random).slice(0, count);
}

/**
 * 为单批 AI 选题生成差异化切口蓝图（按批随机轮换生活空间、驱动方式、标题句式、收尾情绪与人物搭档），
 * 避免模型在相同上下文下反复退回「客厅/厨房 + 固定 4 套老桥段 + 全员冒号标题」。
 */
export function buildTopicsDiversityBrief({
  count = 4,
  characterNames = [],
  fixedName = "",
  hasStyleBible = false,
  direction = "",
  random = Math.random
} = {}) {
  const n = Math.max(2, Math.min(6, Number(count) || 4));
  const outdoorCount = Math.ceil(n / 2);
  const indoorCount = n - outdoorCount;
  const arenas = shuffledCopy([
    ...shuffledCopy(TOPIC_OUTDOOR_ARENAS, random).slice(0, outdoorCount),
    ...shuffledCopy(TOPIC_INDOOR_ARENAS, random).slice(0, indoorCount)
  ], random);

  const classicCount = Math.min(2, Math.floor(n / 2));
  const freshCount = n - classicCount;
  const classicDrives = shuffledCopy(COMEDY_PLOT_ENGINES, random)
    .slice(0, classicCount)
    .map((engine) => ({ name: engine.name, mode: "dramatic", hint: engine.blueprint }));
  const freshDrives = shuffledCopy(TOPIC_FRESH_DRIVES, random).slice(0, freshCount);
  const drives = shuffledCopy([...classicDrives, ...freshDrives], random);

  const titleStyles = [];
  const baseStyles = shuffledCopy(TOPIC_TITLE_STYLES.slice(0, 3), random);
  const allowColonIndex = Math.floor(random() * n);
  let nonColonIdx = 0;
  for (let i = 0; i < n; i += 1) {
    if (i === allowColonIndex) {
      titleStyles.push(TOPIC_TITLE_STYLES[3]);
    } else {
      titleStyles.push(baseStyles[nonColonIdx % baseStyles.length]);
      nonColonIdx += 1;
    }
  }
  const endings = shuffledCopy(TOPIC_ENDING_FLAVORS, random);
  const castHints = buildCastSlotHints({ count: n, characterNames, fixedName, random });

  const lines = [];
  for (let i = 0; i < n; i += 1) {
    const drive = drives[i % drives.length];
    const parts = [
      `生活切口：${arenas[i % arenas.length]}`,
      `叙事驱动：${drive.name}（建议 ${drive.mode}；${drive.hint}）`,
      `标题句式：${titleStyles[i]}`,
      `收尾情绪：${endings[i % endings.length]}`
    ];
    if (castHints[i]) parts.splice(1, 0, `推荐搭档：${castHints[i]}`);
    lines.push(`- 选题 T${i + 1}：${parts.join("；")}`);
  }

  const directionNote = String(direction || "").trim()
    ? "（作者已指定方向，请以作者方向为最高优先；下方分槽用于把同一方向拆出截然不同的切口、地点、搭档与结尾，不要生硬偏题。）"
    : "（每条请落到不同的具体地点与原生道具上，严禁整批都困在自家客厅/厨房/卧室，严禁在 tagline 或正文字段里照抄「采用【XXX】」这类内部标签名。）";
  const bibleNote = hasStyleBible
    ? "\n注意：本批已挂载系列风格圣经，请只继承人物底线与节奏手感，圣经里举过的旧桥段/旧道具例证一律视为已拍过、本批禁止复刻。"
    : "";

  return `\n## 本批差异化切口蓝图（按批随机轮换，防止同质化）\n${directionNote}${bibleNote}\n${lines.join("\n")}\n`;
}
