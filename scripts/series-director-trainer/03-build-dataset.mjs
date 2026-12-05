#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_OUT_DIR,
  callGeminiWithRetry,
  extractJsonlMessages,
  initRuntime,
  parseCliArgs,
  readJsonIfExists,
  runWithConcurrency,
  seededShuffle,
  sha1Short,
  validateSceneScriptText,
  writeJsonAtomic,
  writeTextAtomic
} from "./common.mjs";

const BANNED_MORALIZING_RE = /(其实[，,]?真正重要的|家人的意义在于|学会了珍惜|深刻地明白了一个道理|在这个温暖的家里[，,]?爱永远)/u;

const UNSEEN_EVAL_TOPICS = [
  {
    evalId: "unseen_hsr_1",
    kind: "unseen",
    title: "刃：谁给芝麻酥买的自动喂食器？",
    castRequested: ["刃", "芝麻酥", "卡芙卡"],
    targetDurationSeconds: 150,
    oneLinePitch: "刃花重金买了一台带人脸识别和语音播报的智能自动喂食器想严格控制芝麻酥食量，结果芝麻酥学会了拿刃的通缉令照片/抱枕刷脸骗粮，卡芙卡全程抱臂看戏。",
    userPrompt: "帮我写一集系列短视频分场剧本。\n选题：刃买了一台宣称能“人脸识别+语音训诫”的高端智能猫喂食器，想给芝麻酥立规矩；结果半夜喂食器疯狂播报“欢迎主人刃”，刃过去一看，芝麻酥正用爪子按着他之前掉在沙发边的抱枕/证件照刷脸狂炫猫粮，卡芙卡在旁边端着咖啡全程看戏。\n出镜角色：刃、芝麻酥、卡芙卡\n目标时长：约 150 秒"
  },
  {
    evalId: "unseen_gi_1",
    kind: "unseen",
    title: "桑多涅：谁允许你给发条管家装省电模式的？！",
    castRequested: ["桑多涅", "伊涅芙", "哥伦比娅"],
    targetDurationSeconds: 135,
    oneLinePitch: "桑多涅心爱的精密发条大管家最近动作像树懒慢放，她气呼呼以为零件老化要大修，结果查出是伊涅芙为了省电偷偷开了节能挡，哥伦比娅在旁边一脸无辜捧着柠檬茶补刀。",
    userPrompt: "写一集我们系列的轻喜剧分场剧本。\n选题：桑多涅骄傲的发条大管家端茶走路慢成 0.25 倍速，害她差点当众出糗；傲娇发条少女一边嘴硬“这绝对是高级优雅步态”一边连夜拆机，结果发现是伊涅芙怕电费超标偷偷切了省电模式，哥伦比娅捧着茶杯在旁边轻飘飘补了一句让桑多涅当场破防。\n出镜角色：桑多涅、伊涅芙、哥伦比娅\n目标时长：约 135 秒"
  },
  {
    evalId: "unseen_orig_1",
    kind: "unseen_original",
    title: "顾沉舟：我这只橘猫只是毛蓬松",
    castRequested: ["顾沉舟", "小满", "大橘", "林栀"],
    targetDurationSeconds: 140,
    oneLinePitch: "冷面古董修复师顾沉舟坚称自家 28 斤大橘猫“只是骨骼清奇毛蓬松”，外甥女小满带宠物医生闺蜜林栀上门做体检，结果电子秤直接死机、猫跳上修复台压塌一张古董藤椅。",
    userPrompt: "请使用下面这套全新原创角色，按我们系列的喜剧节奏与标准格式写一集完整分场剧本：\n- 角色人设卡：\n  1. 顾沉舟（舅舅，30岁）：冷面寡言的古董修复师，平时端茶修瓷器极讲究，唯独对自家大橘猫无底线双标护短；\n  2. 小满（外甥女，7岁）：穿恐龙连帽睡衣的萌娃，贪吃甜点、直球拆台王、毫无撒谎天赋；\n  3. 林栀（小姨，24岁）：嘴欠爱拱火的年轻插画师，热衷戳穿顾沉舟的嘴硬却常遭现世报；\n  4. 大橘（宠物猫）：不说人话、眼神慵懒、体重堪比煤气罐。\n- 选题：顾沉舟带着大橘体检前死鸭子嘴硬“我猫只是毛蓬松”，林栀联合小满偷偷用厨房电子秤给猫暗中测重，结果大橘一屁股坐碎电子秤，还顺势在顾沉舟最珍爱的茶几上留下致命脚印。\n- 目标时长：约 140 秒"
  },
  {
    evalId: "unseen_orig_2",
    kind: "unseen_original",
    title: "苏晚：我的甜品店绝对不会亏本！",
    castRequested: ["苏晚", "阿哲", "团子"],
    targetDurationSeconds: 125,
    oneLinePitch: "傲娇手工甜品店主苏晚立誓这个月要靠“高端限量盲盒泡芙”翻身回本，结果店员阿哲为了凑单把店长自己留的私房限定款全装进普通特价盒里卖出去了，店狗团子还叼着账本现场拆台。",
    userPrompt: "请使用下面这套全新原创角色，按我们系列的喜剧节奏与标准格式写一集完整分场剧本：\n- 角色人设卡：\n  1. 苏晚（店长，22岁）：嘴硬傲娇的手工甜品店主，明明穷得叮当响还爱端着架子讲排面，一被夸就耳朵红；\n  2. 阿哲（店员，20岁）：逻辑清奇的呆萌理科男，执行指令一根筋但总在不该省的地方超级省；\n  3. 团子（柯基犬）：不说人话，专挑最尴尬的时刻叼着关键证物路过。\n- 选题：苏晚推出 99 元高端神秘盲盒泡芙并立 flag“今天必净赚五千”，她出门买奶油回来发现店里排长队全抢光了——一问才知阿哲把盲盒当“清库存 9.9 元临期特惠”全卖了，连苏晚藏在冰箱最深处的镇店样本都没放过。\n- 目标时长：约 125 秒"
  }
];

function formatCharacterCards(characters = [], castBio = "") {
  if (String(castBio || "").trim()) return String(castBio).trim();
  const list = Array.isArray(characters) ? characters : [];
  if (!list.length) return "";
  return list.slice(0, 5).map((c) => {
    const role = c.roleInEpisode ? `（${c.roleInEpisode}）` : "";
    const trait = c.personalityShown ? `：${String(c.personalityShown).slice(0, 55)}` : "";
    return `${c.name}${role}${trait}`;
  }).join("；");
}

function formatStructuredBrief(topic, titleHint = "", characters = []) {
  const cast = (topic.castRequested || []).join("、");
  const tags = (topic.toneTags || []).join("、");
  const card = formatCharacterCards(characters, topic.castBio);
  return [
    "请根据以下角色设定与选题策划，直接写出符合本系列风格与标准格式的完整分场剧本：",
    titleHint ? `- 暂定标题：${titleHint}` : null,
    card ? `- 角色人设卡：${card}` : null,
    `- 一句话灵感：${topic.oneLinePitch}`,
    topic.coreHook ? `- 开场钩子：${topic.coreHook}` : null,
    topic.conflictOrMisunderstanding ? `- 核心冲突/误会：${topic.conflictOrMisunderstanding}` : null,
    `- 出镜角色：${cast}`,
    `- 目标时长：约 ${Math.round(topic.targetDurationSeconds || 140)} 秒`,
    tags ? `- 情绪基调：${tags}` : null
  ].filter(Boolean).join("\n");
}

function formatOutlineText(b) {
  const ns = b.narrativeStructure || {};
  const beats = (ns.escalationBeats || []).map((beat, i) => (
    `${i + 1}. [${beat.timeRange || ""}]（${beat.beatType || "推进"}）${beat.summary}｜笑点机制：${beat.comicMechanism || ""}`
  )).join("\n");
  return [
    `【标题】${b.episodeTitle}`,
    `【核心误会/冲突】${b.reverseEngineeredTopic?.conflictOrMisunderstanding || ""}`,
    `【开场起势】${ns.openingPattern || ""}`,
    `【逐拍升级】\n${beats}`,
    `【高潮转折】${ns.climaxOrTurn || ""}`,
    `【结尾落点】${ns.endingPayoff || ""}`
  ].join("\n");
}

function makeChatSample(id, taskType, source, systemPrompt, userPrompt, assistantText) {
  return {
    id,
    task_type: taskType,
    source,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt.trim() },
      { role: "assistant", content: assistantText.trim() }
    ]
  };
}

const GENERIC_CAST_WORDS = new Set([
  "小姨", "二舅", "妈妈", "小星", "星宝", "银狼", "刃", "卡芙卡", "流萤", "芝麻酥",
  "桑多涅", "哥伦比娅", "菈乌玛", "伊涅芙", "菲林斯", "茜特菈莉", "布雷仔", "薇斯纳", "顾沉舟", "小满", "林栀", "苏晚", "阿哲"
]);

function extractHoldoutBlockTerms(valBreakdowns) {
  const fixedTerms = [
    "智能喂食器", "自动喂食器", "省电模式", "节能挡",
    "古董修复师", "顾沉舟", "林栀", "手工甜品店", "苏晚", "盲盒泡芙"
  ];
  const dynamic = [];
  for (const b of valBreakdowns) {
    const title = String(b.episodeTitle || "");
    const clean = title.replace(/^[^：:]+[：:]/u, "").replace(/[？?！!，,。.\s【】\[\]]/gu, "");
    if (clean.length >= 4 && !GENERIC_CAST_WORDS.has(clean)) {
      dynamic.push(clean);
    }
  }
  return [...new Set([...fixedTerms, ...dynamic])];
}

function hitsBlockedTerms(text, blockedTerms) {
  const hay = String(text || "");
  for (const term of blockedTerms) {
    if (term.length >= 3 && hay.includes(term)) return term;
  }
  return null;
}

async function generateCasualPrompts(gemini, breakdowns, cachePath) {
  const cached = (await readJsonIfExists(cachePath)) || {};
  const missing = breakdowns.filter((b) => !String(cached[b.id] || "").trim());
  if (!missing.length) return cached;

  const chunkSize = 15;
  for (let i = 0; i < missing.length; i += chunkSize) {
    const chunk = missing.slice(i, i + chunkSize);
    const items = chunk.map((b) => ({
      id: b.id,
      title: b.episodeTitle,
      oneLinePitch: b.reverseEngineeredTopic?.oneLinePitch,
      cast: (b.reverseEngineeredTopic?.castRequested || []).join("、"),
      duration: Math.round(b.durationSeconds || 140)
    }));
    const result = await callGeminiWithRetry(
      gemini,
      {
        model: "gemini-4-hydrogen",
        thinkingLevel: "medium",
        maxCompletionTokens: 16384,
        systemPrompt: "你是短视频编导助理，把结构化选题改写成创作者随手发给编剧的一两句口语化需求。只输出 JSON 对象。",
        prompt: `请为以下每集视频改写一条 1-2 句的口语化创作需求（像主创在微信里直接交代脑洞那样自然，要带上想看的角色和大概时长，但不要剧透结尾包袱）。
输入：${JSON.stringify(items, null, 2)}
输出 JSON：{"prompts": {"${items[0].id}": "口语化需求...", ...}}`
      },
      (res) => {
        if (!res?.prompts || typeof res.prompts !== "object") return { ok: false, reason: "Missing prompts map" };
        for (const item of items) {
          if (!String(res.prompts[item.id] || "").trim()) {
            return { ok: false, reason: `Missing casual prompt for ${item.id}` };
          }
        }
        return { ok: true };
      },
      2
    );
    Object.assign(cached, result.prompts);
    await writeJsonAtomic(cachePath, cached);
  }
  return cached;
}

async function generateTopicProposals(gemini, bibleMd, trainBreakdowns, blockedTerms, targetCount, cachePath) {
  const cached = await readJsonIfExists(cachePath);
  if (cached?.topics?.length >= targetCount) {
    return cached.topics;
  }
  const accepted = [...(cached?.topics || [])];
  const seenTitles = new Set([
    ...trainBreakdowns.map((b) => b.episodeTitle),
    ...accepted.map((t) => t.title)
  ]);
  const trainTitles = trainBreakdowns.map((b) => `- ${b.episodeTitle}：${b.reverseEngineeredTopic?.oneLinePitch || ""}`).join("\n");

  const bucketSchedule = ["hsr", "genshin", "original", "hsr", "genshin", "original", "hsr"];
  const batchSize = 18;
  let batchIdx = 0;
  while (accepted.length < targetCount && batchIdx < 8) {
    batchIdx += 1;
    const need = Math.min(batchSize, (targetCount + 10) - accepted.length);
    const bucket = bucketSchedule[(batchIdx - 1) % bucketSchedule.length];
    const bucketDirective = bucket === "original"
      ? `本批全部使用 **全新原创角色（非崩铁、非原神角色）**！请为每集先设计一套 2–4 人的原创班底（如职场/合租室友/甜品店/宠物医院/武馆师徒/侦探社日常等），并在 \`castBio\` 字段写清每个角色的一句话反差人设，同时把《系列风格圣经》的喜剧节奏迁移过去。`
      : bucket === "genshin"
        ? `本批全部使用 **挪德卡莱 / 愚人众班底**（如桑多涅、哥伦比娅、菈乌玛、伊涅芙、菲林斯、茜特菈莉等），\`castBio\` 留空字符串即可。`
        : `本批全部使用 **星核猎手家庭班底**（如刃、星宝、银狼、卡芙卡、芝麻酥、流萤等），\`castBio\` 留空字符串即可。`;

    const alreadyTitles = [...seenTitles].map((t) => `- ${t}`).join("\n");
    console.log(`[Stage 3] Proposing topic batch ${batchIdx} [${bucket}] (need ${need}, have ${accepted.length}/${targetCount})...`);
    const result = await callGeminiWithRetry(
      gemini,
      {
        model: "gemini-4-neon",
        thinkingLevel: "medium",
        maxCompletionTokens: 32768,
        systemPrompt: "你是系列爆款短视频总策划。只输出一个合法 JSON 对象，不要 Markdown 代码块或多余文字。",
        prompt: `请严格参考下面这份《系列风格圣经》，为本系列构思 **${need} 个全新、彼此不撞车** 的单集喜剧选题。

## 本批班底要求
${bucketDirective}

## 系列风格圣经
${bibleMd}

## 已有剧集与已构思选题（绝对不要重复或换皮）
${trainTitles}
${alreadyTitles ? `\n已在本轮构思过：\n${alreadyTitles}` : ""}

## 选题多样性与新鲜感纪律
1. 覆盖丰富日常切口：做饭/零食/外卖、买菜/网购快递、宠物看病/洗澡、熬夜/早起/打游戏、家务分工、邻里/拍照、养生/省钱误区、修机器/摆摊/开店等。
2. 人物组合轮换，每集选 2–4 个核心角色。
3. 时长在 75–220 秒之间分布。
4. 禁止反复消费《五年高考三年模拟》或“小姨让我说不是”等单一老梗，道具和误会要跟当下事件贴合。
5. 避开以下敏感/禁用撞车关键词：${blockedTerms.slice(0, 12).join("、")}。

输出 JSON：
{
  "topics": [
    {
      "topicId": "syn01",
      "castBucket": "${bucket}",
      "castBio": "${bucket === "original" ? "角色1（定位）：反差人设；角色2（定位）：反差人设" : ""}",
      "title": "符合系列起名法的标题",
      "oneLinePitch": "一句话喜剧冲突",
      "coreHook": "前 5 秒抓人开场",
      "conflictOrMisunderstanding": "核心误会或较真逻辑",
      "castRequested": ["角色1", "角色2"],
      "targetDurationSeconds": 130,
      "toneTags": ["标签1", "标签2"]
    }
  ]
}`
      },
      (res) => {
        if (!Array.isArray(res?.topics) || res.topics.length < Math.max(5, Math.floor(need * 0.6))) {
          return { ok: false, reason: `Expected ~${need} topics, got ${res?.topics?.length || 0}` };
        }
        return { ok: true };
      },
      2
    );

    for (const t of result.topics) {
      const title = String(t.title || "").trim();
      const combined = `${title} ${t.oneLinePitch || ""} ${t.conflictOrMisunderstanding || ""} ${t.castBio || ""}`;
      if (!title || seenTitles.has(title)) continue;
      const hit = hitsBlockedTerms(combined, blockedTerms);
      if (hit) {
        console.log(`[Stage 3] Filtered topic "${title}" due to holdout/eval term "${hit}"`);
        continue;
      }
      seenTitles.add(title);
      accepted.push({
        ...t,
        castBucket: t.castBucket || bucket,
        topicId: `syn${String(accepted.length + 1).padStart(3, "0")}`
      });
    }
    await writeJsonAtomic(cachePath, { topics: accepted });
  }
  return accepted;
}

async function synthesizeEpisode(gemini, topic, bibleMd, fewShots, cacheFile, blockedTerms) {
  const cached = await readJsonIfExists(cacheFile);
  if (cached && cached.passed) return cached;

  const fewShotText = fewShots.map((b, i) => `### 真实范例 ${i + 1}：${b.episodeTitle}\n${b.fullScript}`).join("\n\n");
  const castRule = topic.castBucket === "original"
    ? "3. **原创班底铁律**：必须完全使用本集 \`castBio\` 和 \`castRequested\` 里的原创角色名字与性格（严禁串入刃、星宝、银狼、卡芙卡、桑多涅等已有同人角色），同时把圣经里的喜剧节奏、停顿和反差手法精准迁移到新角色身上。"
    : "3. 必须让 \`castRequested\` 中的角色真实参与冲突。";

  const prompt = `请依据《系列风格圣经》与 2 篇真实同风格剧本范例，把下面这个新选题写成一整套编导产出物（口语需求、大纲、完整分场剧本）。

## 系列风格圣经
${bibleMd}

## 真实系列范例（只学节奏、人物口吻与格式，严禁照抄桥段）
${fewShotText}

## 本集新选题
${JSON.stringify(topic, null, 2)}

## 硬要求
1. \`fullScript\` 必须 650–3000 字，包含至少 3 个标准分场头（\`**1　内　地点　日　（0–18 秒）**\`）和至少 6 句台词（\`> 角色：台词\`）。
2. 台词必须像这个系列里的人亲口说的话：短、鲜活、有留白反应，禁止任何说教升华或“其实最重要的是……”式鸡汤结尾。
${castRule}
4. 避免反复使用《五年高考三年模拟》或“小姨让我说不是”等老梗，道具笑点要贴合本集新事件。

严格输出 JSON：
{
  "title": "${topic.title}",
  "casualPrompt": "1-2 句主创随口发来的需求",
  "outline": {
    "coreConflict": "核心误会",
    "openingPattern": "前 5 秒开场",
    "escalationBeats": [
      {"beatIndex": 1, "timeRange": "0-25秒", "beatType": "起势", "summary": "...", "comicMechanism": "..."}
    ],
    "climaxOrTurn": "高潮反转",
    "endingPayoff": "结尾包袱"
  },
  "fullScript": "**1　内　...**"
}`;

  try {
    const generated = await callGeminiWithRetry(
      gemini,
      {
        model: "gemini-4-argon",
        thinkingLevel: "medium",
        maxCompletionTokens: 16384,
        systemPrompt: "你是本系列的资深专属编剧，只输出合法 JSON 对象。",
        prompt
      },
      (res) => {
        const check = validateSceneScriptText(res?.fullScript, { minChars: 550, minScenes: 3, minDialogues: 6 });
        if (!check.ok) return check;
        if (BANNED_MORALIZING_RE.test(res.fullScript)) {
          return { ok: false, reason: "Contains banned moralizing ending" };
        }
        const hit = hitsBlockedTerms(`${res.fullScript}\n${JSON.stringify(res.outline || {})}`, blockedTerms);
        if (hit) {
          return { ok: false, reason: `Contains holdout/eval blocked term: ${hit}` };
        }
        const leadCast = topic.castRequested?.[0];
        if (leadCast && !res.fullScript.includes(leadCast)) {
          return { ok: false, reason: `Missing lead character ${leadCast} in fullScript` };
        }
        if (!String(res.casualPrompt || "").trim()) {
          return { ok: false, reason: "Missing casualPrompt" };
        }
        if (!Array.isArray(res.outline?.escalationBeats) || res.outline.escalationBeats.length < 2) {
          return { ok: false, reason: "outline.escalationBeats < 2" };
        }
        return { ok: true };
      },
      1
    );
    const record = { topic, ...generated, passed: true };
    await writeJsonAtomic(cacheFile, record);
    return record;
  } catch (error) {
    const record = { topic, passed: false, error: error.message };
    await writeJsonAtomic(cacheFile, record);
    return record;
  }
}

async function generateBlandDraft(gemini, itemId, title, topicPitch, cast, durationSeconds, cacheFile) {
  const cached = await readJsonIfExists(cacheFile);
  if (cached?.blandScript) return cached.blandScript;
  const res = await callGeminiWithRetry(
    gemini,
    {
      model: "gemini-4-hydrogen",
      thinkingLevel: "low",
      maxCompletionTokens: 8192,
      systemPrompt: "你是一个只会套用常规模板的普通编剧助手。只输出 JSON 对象。",
      prompt: `请按普通泛用 AI 的方式，根据以下题目写一版**中规中矩、缺少特定系列口吻、略显平淡说教**的短视频剧本草稿（用于后续反面改写训练）。
标题：${title}
内容：${topicPitch}
角色：${cast.join("、")}
时长：约 ${Math.round(durationSeconds || 130)} 秒
输出 JSON：{"blandScript": "普通草稿正文（含场次与对话，400-1000字）"}`
    },
    (r) => String(r?.blandScript || "").trim().length >= 250 ? { ok: true } : { ok: false, reason: "blandScript too short" },
    1
  );
  await writeJsonAtomic(cacheFile, { itemId, blandScript: res.blandScript });
  return res.blandScript;
}

function formatSyntheticOutlineText(syn) {
  const o = syn.outline || {};
  const beats = (o.escalationBeats || []).map((beat, i) => (
    `${i + 1}. [${beat.timeRange || ""}]（${beat.beatType || "推进"}）${beat.summary}｜笑点机制：${beat.comicMechanism || ""}`
  )).join("\n");
  return [
    `【标题】${syn.title || syn.topic.title}`,
    `【核心误会/冲突】${o.coreConflict || syn.topic.conflictOrMisunderstanding || ""}`,
    `【开场起势】${o.openingPattern || syn.topic.coreHook || ""}`,
    `【逐拍升级】\n${beats}`,
    `【高潮转折】${o.climaxOrTurn || ""}`,
    `【结尾落点】${o.endingPayoff || ""}`
  ].join("\n");
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2), {
    "out-dir": DEFAULT_OUT_DIR,
    "synthetic-target": 42,
    concurrency: 4,
    seed: 42
  });
  const outDir = path.resolve(args["out-dir"]);
  const datasetDir = path.join(outDir, "dataset");
  const cacheDir = path.join(datasetDir, "cache");
  await fs.mkdir(cacheDir, { recursive: true });

  const manifest = await readJsonIfExists(path.join(outDir, "manifest.json"));
  const bible = await readJsonIfExists(path.join(outDir, "series-bible.json"));
  const bibleMd = await fs.readFile(path.join(outDir, "series-bible.md"), "utf8");
  if (!manifest || !bible) throw new Error("Missing manifest.json or series-bible.json");

  const systemPrompt = String(bible.compactSystemPrompt || "").trim();
  const trainVideos = manifest.videos.filter((v) => v.split === "train");
  const valVideos = manifest.videos.filter((v) => v.split === "val");

  const trainBreakdowns = [];
  for (const v of trainVideos) {
    trainBreakdowns.push(await readJsonIfExists(path.join(outDir, "breakdowns", `${v.id}.json`)));
  }
  const valBreakdowns = [];
  for (const v of valVideos) {
    valBreakdowns.push(await readJsonIfExists(path.join(outDir, "breakdowns", `${v.id}.json`)));
  }

  const blockedTerms = extractHoldoutBlockTerms(valBreakdowns);
  console.log(`[Stage 3] Blocked holdout/eval terms (${blockedTerms.length}): ${blockedTerms.join(", ")}`);

  const { gemini } = await initRuntime();

  // 1. Paraphrased casual prompts (train & val computed separately)
  const trainCasual = await generateCasualPrompts(gemini, trainBreakdowns, path.join(cacheDir, "train-casual.json"));
  const valCasual = await generateCasualPrompts(gemini, valBreakdowns, path.join(cacheDir, "val-casual.json"));

  const trainSamples = [];
  // Group 1: Real train episode multi-task anchors (4 samples per episode)
  for (const b of trainBreakdowns) {
    const structuredBrief = formatStructuredBrief(b.reverseEngineeredTopic, b.episodeTitle, b.characters);
    const cardNote = formatCharacterCards(b.characters);
    const casualPrompt = `写一集我们系列的分场剧本（角色设定：${cardNote}）：\n${trainCasual[b.id]}`;
    const outlineText = formatOutlineText(b);

    trainSamples.push(makeChatSample(`${b.id}_structured`, "topic_to_script_structured", b.id, systemPrompt, structuredBrief, b.fullScript));
    trainSamples.push(makeChatSample(`${b.id}_casual`, "topic_to_script_casual", b.id, systemPrompt, casualPrompt, b.fullScript));
    trainSamples.push(makeChatSample(`${b.id}_outline`, "topic_to_outline", b.id, systemPrompt, `请先为以下选题拆出一份系列风味分拍大纲：\n${structuredBrief}`, outlineText));
    trainSamples.push(makeChatSample(`${b.id}_o2s`, "outline_to_script", b.id, systemPrompt, `请将下面这份已确认的剧集大纲扩展成完整可拍摄的分场剧本：\n\n${outlineText}`, b.fullScript));
  }
  console.log(`[Stage 3] Built ${trainSamples.length} real-episode anchor samples.`);

  // 2. Teacher-distilled synthetic episodes
  const proposedTopics = await generateTopicProposals(
    gemini,
    bibleMd,
    trainBreakdowns,
    blockedTerms,
    args["synthetic-target"],
    path.join(cacheDir, "proposed-topics.json")
  );
  console.log(`[Stage 3] Proposed ${proposedTopics.length} filtered new topics; synthesizing scripts...`);

  const hsrTrain = trainBreakdowns.filter((b) => /(刃|星宝|银狼|卡芙卡|芝麻酥|流萤)/u.test(`${b.episodeTitle} ${(b.reverseEngineeredTopic?.castRequested || []).join("")}`));
  const giTrain = trainBreakdowns.filter((b) => !hsrTrain.includes(b));
  const pickFewShots = (topic, idx) => {
    if (topic.castBucket === "genshin" && giTrain.length >= 2) {
      return [giTrain[idx % giTrain.length], giTrain[(idx + 1) % giTrain.length]];
    }
    if (topic.castBucket === "original" && hsrTrain.length >= 1 && giTrain.length >= 1) {
      return [hsrTrain[idx % hsrTrain.length], giTrain[idx % giTrain.length]];
    }
    if (topic.castBucket === "hsr" && hsrTrain.length >= 2) {
      return [hsrTrain[idx % hsrTrain.length], hsrTrain[(idx + 2) % hsrTrain.length]];
    }
    return [trainBreakdowns[idx % trainBreakdowns.length], trainBreakdowns[(idx + 3) % trainBreakdowns.length]];
  };

  const synResults = await runWithConcurrency(proposedTopics.slice(0, args["synthetic-target"] + 10), args.concurrency, async (topic, idx) => {
    const [fs1, fs2] = pickFewShots(topic, idx);
    const cacheFile = path.join(cacheDir, "synthetic", `${topic.topicId}.json`);
    const res = await synthesizeEpisode(gemini, topic, bibleMd, [fs1, fs2], cacheFile, blockedTerms);
    if (res.passed) {
      console.log(`[Stage 3] SYN OK ${topic.topicId} [${topic.castBucket || "mix"}]: ${res.title} (${res.fullScript.length} chars)`);
    } else {
      console.log(`[Stage 3] SYN DROP ${topic.topicId}: ${res.error}`);
    }
    return res;
  });

  const passedSyn = [];
  const seenOpenings = new Set(trainBreakdowns.map((b) => b.fullScript.slice(0, 60)));
  for (const res of synResults) {
    if (!res?.passed) continue;
    const opening = res.fullScript.slice(0, 60);
    if (seenOpenings.has(opening)) continue;
    seenOpenings.add(opening);
    passedSyn.push(res);
  }
  console.log(`[Stage 3] Synthetic quality gate passed: ${passedSyn.length}/${synResults.length}`);

  for (let i = 0; i < passedSyn.length; i += 1) {
    const syn = passedSyn[i];
    const tid = syn.topic.topicId;
    const structuredBrief = formatStructuredBrief(syn.topic, syn.title || syn.topic.title);
    const bioPrefix = syn.topic.castBio ? `（角色人设卡：${syn.topic.castBio}）` : "";
    const casualPrompt = `写一集我们系列的分场剧本${bioPrefix}：${syn.casualPrompt}`;
    const outlineText = formatSyntheticOutlineText(syn);
    const useCasual = i % 2 === 0;
    trainSamples.push(makeChatSample(
      `${tid}_t2s`,
      useCasual ? "topic_to_script_casual" : "topic_to_script_structured",
      tid,
      systemPrompt,
      useCasual ? casualPrompt : structuredBrief,
      syn.fullScript
    ));
    if (i % 5 === 0) {
      trainSamples.push(makeChatSample(
        `${tid}_outline`,
        "topic_to_outline",
        tid,
        systemPrompt,
        `请先为以下选题拆出一份系列风味分拍大纲：\n${structuredBrief}`,
        outlineText
      ));
    } else {
      trainSamples.push(makeChatSample(
        `${tid}_o2s`,
        "outline_to_script",
        tid,
        systemPrompt,
        `请将下面这份已确认的剧集大纲扩展成完整可拍摄的分场剧本：\n\n${outlineText}`,
        syn.fullScript
      ));
    }
  }

  // 3. Bad-draft -> Series-style rewrite samples (up to 25 real + up to 20 diverse synthetic)
  const realRewritePool = trainBreakdowns.filter((_, idx) => trainBreakdowns.length <= 25 || idx % 2 === 0).slice(0, 25);
  const synOrig = passedSyn.filter((s) => s.topic.castBucket === "original").slice(0, 8);
  const synOther = passedSyn.filter((s) => s.topic.castBucket !== "original").slice(0, 20 - synOrig.length);
  const synRewritePool = [...synOrig, ...synOther].slice(0, 20);
  const rewriteTargets = [
    ...realRewritePool.map((b) => ({
      id: b.id,
      title: b.episodeTitle,
      pitch: b.reverseEngineeredTopic.oneLinePitch,
      cast: b.reverseEngineeredTopic.castRequested,
      duration: b.durationSeconds,
      goodScript: b.fullScript
    })),
    ...synRewritePool.map((s) => ({
      id: s.topic.topicId,
      title: s.title || s.topic.title,
      pitch: s.topic.oneLinePitch,
      cast: s.topic.castRequested,
      duration: s.topic.targetDurationSeconds,
      goodScript: s.fullScript
    }))
  ];

  await runWithConcurrency(rewriteTargets, args.concurrency, async (item) => {
    const cacheFile = path.join(cacheDir, "bad-drafts", `${item.id}.json`);
    const bland = await generateBlandDraft(gemini, item.id, item.title, item.pitch, item.cast, item.duration, cacheFile);
    trainSamples.push(makeChatSample(
      `${item.id}_rewrite`,
      "draft_to_series_rewrite",
      item.id,
      systemPrompt,
      `下面是一版普通 AI 写的草稿，语气偏平、笑点不够本系列味。请保留核心点子，按我们系列的人设反差、喜剧节奏和标准分场格式重写成完整剧本：\n\n标题：${item.title}\n\n${bland}`,
      item.goodScript
    ));
  });

  // 4. Val set strictly from holdout videos
  const valSamples = [];
  for (const b of valBreakdowns) {
    const cardNote = formatCharacterCards(b.characters);
    valSamples.push(makeChatSample(
      `${b.id}_val_structured`,
      "topic_to_script_structured",
      b.id,
      systemPrompt,
      formatStructuredBrief(b.reverseEngineeredTopic, b.episodeTitle, b.characters),
      b.fullScript
    ));
    valSamples.push(makeChatSample(
      `${b.id}_val_casual`,
      "topic_to_script_casual",
      b.id,
      systemPrompt,
      `写一集我们系列的分场剧本（角色设定：${cardNote}）：\n${valCasual[b.id]}`,
      b.fullScript
    ));
  }

  // 5. Eval prompts (2 diverse holdout + 4 unseen including 2 original casts)
  const evalHoldouts = valBreakdowns.length <= 2
    ? valBreakdowns
    : [valBreakdowns[0], valBreakdowns[valBreakdowns.length - 1]];
  const evalPrompts = [
    ...evalHoldouts.map((b, idx) => ({
      evalId: `holdout_${idx + 1}`,
      kind: "holdout",
      sourceId: b.id,
      title: b.episodeTitle,
      castRequested: b.reverseEngineeredTopic?.castRequested || [],
      targetDurationSeconds: Math.round(b.durationSeconds || 140),
      oneLinePitch: b.reverseEngineeredTopic?.oneLinePitch || "",
      systemPrompt,
      userPrompt: formatStructuredBrief(b.reverseEngineeredTopic, b.episodeTitle, b.characters),
      referenceScript: b.fullScript
    })),
    ...UNSEEN_EVAL_TOPICS.map((item) => ({
      ...item,
      systemPrompt,
      referenceScript: null
    }))
  ];

  // Final leakage verification before saving
  const valSourceIds = new Set(valBreakdowns.map((b) => b.id));
  const leakageViolations = [];
  for (const s of trainSamples) {
    if (valSourceIds.has(s.source)) leakageViolations.push(`source=${s.source}`);
    const fullText = s.messages.map((m) => m.content).join("\n");
    const hit = hitsBlockedTerms(fullText, blockedTerms);
    if (hit) leakageViolations.push(`sample=${s.id} term=${hit}`);
  }
  if (leakageViolations.length > 0) {
    throw new Error(`Holdout leakage detected in train.jsonl: ${leakageViolations.slice(0, 5).join(", ")}`);
  }

  const shuffledTrain = seededShuffle(trainSamples, args.seed);
  await writeTextAtomic(path.join(datasetDir, "train.jsonl"), extractJsonlMessages(shuffledTrain));
  await writeTextAtomic(path.join(datasetDir, "val.jsonl"), extractJsonlMessages(valSamples));
  await writeJsonAtomic(path.join(datasetDir, "eval_prompts.json"), evalPrompts);

  const byTask = {};
  const assistantLens = [];
  for (const s of shuffledTrain) {
    byTask[s.task_type] = (byTask[s.task_type] || 0) + 1;
    assistantLens.push(s.messages[2].content.length);
  }
  assistantLens.sort((a, b) => a - b);
  const stats = {
    generatedAt: new Date().toISOString(),
    trainTotal: shuffledTrain.length,
    valTotal: valSamples.length,
    evalPromptCount: evalPrompts.length,
    syntheticPassed: passedSyn.length,
    byTaskType: byTask,
    assistantCharLength: {
      min: assistantLens[0] || 0,
      median: assistantLens[Math.floor(assistantLens.length / 2)] || 0,
      max: assistantLens[assistantLens.length - 1] || 0
    },
    leakageCheck: {
      passed: true,
      blockedTermsChecked: blockedTerms.length,
      valSourceIds: [...valSourceIds]
    }
  };
  await writeJsonAtomic(path.join(datasetDir, "stats.json"), stats);
  console.log(`[Stage 3] DONE -> train=${stats.trainTotal}, val=${stats.valTotal}, eval=${stats.evalPromptCount}`);
  console.log(`[Stage 3] Task breakdown:`, stats.byTaskType);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
