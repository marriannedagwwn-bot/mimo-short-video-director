// 导演规划阶段的统一创作标准（干净重构版）：
// 废除旧版 6 套剧情机关表、8 套随机母型槽位与堆叠式负向补丁，
// 只保留一套极简、正向、可迁移的「单核递进处境喜剧」标准。

export const PURE_COMEDY_STANDARD = `1. 日常原生、零硬塞：就在客厅、卧室、餐桌、电梯间、阳台这类最日常的小场景里发生，只用当下环境本来就有的普通物件；不硬塞外部网络热梗、奇怪新电器或翻出小字标签凑反转。
2. 单核死磕到底、绝不温水妥协：整集只死磕一件事，从角色真痛点与反差软肋出发（把角色名换成路人甲乙立刻不成立），用 2–3 拍肉眼可见的逐级加码、窘境失控或情绪大起大落一路捅到荒诞极致；不靠机器坏了、按钮卡住或一场乌龙给笑点泄气，更严禁「拒绝→轻劝→乖乖认命照做」的温水教育片收尾。
3. 画面处境一秒打穿、按密度定长：关掉声音光看画面也能笑出声，靠夸张肢体反差与 1–2 秒静音定格打爆笑点，不靠翻小字标签或干站嘴炮揭底；轻小 2 回合 45–60 秒干脆打完，绝不靠喝水走动拉盘子凑时长，在荒诞最高点一刀切黑。`;

// 系列梗工坊（按需查梗造变体）独立使用的极简变形提示；日常规划与选题不再注入旧机关表。
export function comedyEnginesPromptSection({ role = "turn" } = {}) {
  if (role !== "meme-research") return "";
  return "\n## 变体落地原则\n把梗自然融进面对面的日常处境与角色反差里，不要全写成开场互相喊口号的直白段子。\n";
}

/**
 * 为单批 AI 选题生成极简、角色优先的多样性引导（不做随机 5 维盲抽填空表）。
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
    ? `- 角色搭档：本系列常驻角色有「${uniqueChars.join("、")}」。先看哪 2–3 位角色的性格软肋最能撞出火花再选角，整批 ${n} 条的搭档组合互不重复；不要把暂存主角「${fixed || "某一位角色"}」硬塞进全部 ${n} 条，也不要把稳重优雅型角色硬写成 OOC 丑角。`
    : fixed
      ? `- 角色搭档：每条围绕「${fixed}」展开，搭档与核心反差尽量错开。`
      : `- 角色搭档：每条聚焦 2–3 位核心角色，整批 ${n} 条的搭档组合互不重复。`;

  const bibleRule = hasStyleBible
    ? "\n- 圣经用法：把挂载的风格圣经当成角色性格和语感参考，写出全新日常处境，不复刻圣经旧案例。"
    : "";

  return `\n## 本批 ${n} 条选题的创作原则（角色优先、整批去重）
- 先角色、后处境、再选场景：从人物资料与性格软肋出发，为 ${n} 条各自构思一件完全不同的日常小事，不撞事件、不撞场景角落（其中最多 1 条走轻巧治愈日常 slice_of_life，其余走 dramatic）。
${castRule}
- 表达干净：全篇说大白话，标题自然错开句式，整批最多 1 条用「我就……，你把……干嘛？」；每条的标题、简介、四拍与收尾里的物件和包袱完全一致，不用结构术语。${bibleRule}\n`;
}
