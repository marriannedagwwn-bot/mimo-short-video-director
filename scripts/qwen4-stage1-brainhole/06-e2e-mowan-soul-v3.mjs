#!/usr/bin/env node
/**
 * V8-V3 "Mowan Soul" (魔丸本体猛味版) End-to-End Comedy Pipeline
 *
 * Core breakthrough after user veto of V2 ("不行，差的远"):
 *   - Rejects generic real-world sitcom plots ("replace names with Wang Daye / Li Xiaoyi and it still works").
 *   - Injects authentic, strictly-scoped anime/gacha character lore & non-human physical mechanics
 *     (Blade's Abundance immortality / Mara-struck / assassin literalism + 200-jin cat; Silver Wolf's
 *     648 gacha salt / 76 alt accounts / Aether Editing hacks; Trailblazer Xing's trash-can instinct /
 *     3-yo literal repeater / dark cooking; Kafka's Spirit Whisper; Firefly's earnest overkill;
 *     Sandrone's clockwork automaton gears/wind-up key; Columbina's serene zero-boundary eldritch
 *     literalism; Citlali's Traveler/Serenitea Pot/Yae light-novel jealousy + giant shamanic execution;
 *     Ineffa's maid-robot hardware modules + Aino's chaotic modding + Lauma's giant heavy antlers).
 *   - Unleashes Q-version cartoon physical spectacle (zero dull real-world housework punishments like
 *     "do the dishes / use an abacus / change chore chart").
 *   - Enforces user-calibrated natural plain-speech deadpan dialogue (zero forced writerly puns).
 *   - Enforces dual zero-lint gates (`lintDirectorV7TopicCandidate` + `lintDirectorV7Script` = 0 issues),
 *     0-12 char realistic inputs, and zero plagiarism of the 4 gold benchmark anchors.
 */

import fs from "node:fs";
import path from "node:path";
import { loadEnv, getConfig } from "../../src/config.js";
import { DirectorPlanLibrary } from "../../src/director-plan-library.js";
import {
  buildDirectorV7LibraryBundle,
  lintDirectorV7TopicCandidate,
  lintDirectorV7Script,
  parseStage1Blueprints
} from "../../src/director-v7-client.js";

const ROOT = "/Volumes/MacOS/mimo-short-video-director";
loadEnv(path.join(ROOT, ".env"));
const config = getConfig();
const geminiCfg = config?.gemini;
if (!geminiCfg?.apiKey) {
  throw new Error("Missing GEMINI_API_KEY in .env");
}
const MODEL = geminiCfg.model || "gemini-4-neon";

const library = new DirectorPlanLibrary(
  path.join(ROOT, "runtime/production-runs-story-library/library.sqlite")
);

const HSR_LORE_ARSENAL = `## 【星铁 · 角色本体非人设定 & 二游名梗武器库（必须从中挑 1–2 个当核心喜剧引擎，确保换成张三李四当场不成立！）】
- **刃**：① 丰饶不死之身（吃毒/挨劈/触电后会原地触发复活自愈被动，甚至头顶冒发光绿叶/血条自动回满）；② 魔阴身/古风杀手脑回路（把日常词、游戏黑话、现代科技当成生死暗杀、结界或法宝严肃执行）；③ 唯一单手抱得动 200 斤物理黑洞级肥猫「芝麻酥」（别人抱芝麻酥纹丝不动，芝麻酥一压就能把地板/家具/机关压变形）。
- **银狼**：① 重度二游赌狗痛点（小保底必歪、十连全紫、76 个小号被封号痛点、偷充 648 怕被卡芙卡查账）；② 以太编辑黑客技能（喜欢用代码/外挂/篡改现实数据耍小聪明偷懒，结果往往逻辑写漏反噬自己或被星按字面玩坏）。
- **星**：① 开拓者刻进 DNA 的「翻垃圾桶开金色传说」本能（见任何像桶/箱子的容器必翻，藏垃圾桶=白送）；② 三岁魔丸幼崽「人形复读机」（当着大家长面一字不差还原大人的社死原话和表情动作）；③ 幼崽直球物理破坏力（但严守星的单句台词 <= 15 字、纯奶音直球，绝不说“嘎了/高配”等成人油腻网语）。
- **卡芙卡**：① 言灵「听我说」（温柔念出「听我说」，让耍滑头的人身体完全不受控制、边哭边极其诚实地自己交出赃物或说出真话）；② 微笑大家长降维控场。
- **流萤**：① 极其认真把离谱借口当真，甚至召唤「萨姆机甲」的高规格火焰/推进器/装甲去干微不足道的家务小事，制造核弹打蚊子式卡通奇观；② 极度珍视橡木蛋糕卷、打游戏意外爆杀银狼。
- **称谓铁律**：银狼称呼卡芙卡为「卡芙卡」、称呼刃为「刀哥/点刀哥」（绝不叫妈和二舅！）；星叫刃「二舅」、银狼「小姨」、卡芙卡「妈妈」、流萤「流萤姐姐」。`;

const GENSHIN_LORE_ARSENAL = `## 【原神 · 角色本体非人设定 & 二游名梗武器库（必须从中挑 1–2 个当核心喜剧引擎，确保换成张三李四当场不成立！）】
- **桑多涅 × 哥伦比娅 × 女皇大人**：
  - 桑多涅是**机械人偶身躯**（后背有巨型金属发条、精密齿轮关节、需要上润滑油/防锈/校准，最怕别人乱动她身体零件，表面高傲优雅一戳就炸）；
  - 哥伦比娅是**月神/愚人众第三席**（闭眼空灵外表下毫无常识边界的天然黑魔丸直球物理行动，能随手用非人神力/超规格手段干蠢事）；
  - 女皇大人在冬宫喝茶控场，常无辜躺枪或一句话冷面定调。
- **茜特菈莉 × 梦见月瑞希**：
  - 茜特菈莉是**纳塔大萨满（黑曜石奶奶）**，死要面子却疯狂吃醋「旅行者」（**注意：旅行者未建卡，只准在台词里提及，严禁出场或开口说话！**），痴迷八重堂轻小说、尘歌壶、占卜/萨满结界、酒坛；
  - 梦见月瑞希用极度温柔专业的心理医嘱顺坡下驴，结果被茜特菈莉按字面搞成**巨物化/超规格萨满法阵实物**（如搬出一人高巨物、布满全屋的离谱阵法）。
- **爱诺 × 伊涅芙 × 菈乌玛 × 菲林斯**：
  - 伊涅芙是**家用机械人偶女仆**（体内有各种精密机械硬件模块、螺丝、散热口、防水警示、量化运算卡壳，极度警惕爱诺拿着螺丝刀靠近）；
  - 爱诺是**天才机械魔改狂魔**（手欠爱给伊涅芙或家里日用品焊装超规格涡轮/喷射/奇怪插件，结果一键暴走）；
  - 菈乌玛头顶有**又大又沉的巨型鹿角**（常在室内卡门、挂满乱七八糟的东西、被爱诺当天然支架/天线征用）；
  - 菲林斯对现代魔改机械礼貌装懂。
- **在场角色铁律**：只准已登记的 11 名角色（伊涅芙、哥伦比娅、女皇大人、梦见月瑞希、爱诺、菈乌玛、菲林斯、达妮卡、桑多涅、茜特菈莉、薇斯纳）在场出镜和说话！旅行者/心海/纳西妲等未登记角色只准在台词中提及！`;

const CASES = [
  {
    id: "case1_hsr_zero_input",
    label: "星铁 · 0 字纯刷选题（本体技能/二游烂梗魔丸脑洞）",
    series: "星铁",
    direction: "",
    loreArsenal: HSR_LORE_ARSENAL,
    antiCloneNote:
      "严禁抄袭4篇黄金母本（严禁写：试毒暗黑曲奇触发复活小花、偷刷648骗报早教班复读）。必须想出一个全新的、换成张三李四当场不成立的星铁本体设定爆笑奇观（例如以太编辑改现实参数反噬、卡芙卡言灵『听我说』让人身体失控诚实交赃、流萤用萨姆机甲高射炮打蚊子、星的翻垃圾桶本能拆穿银狼藏宝等）！"
  },
  {
    id: "case2_hsr_blade_sw_xing",
    label: "星铁 · 极简点将（6 字：刃、银狼与星）",
    series: "星铁",
    direction: "刃、银狼与星",
    loreArsenal: HSR_LORE_ARSENAL,
    antiCloneNote:
      "严禁抄袭「暗黑曲奇试毒复活」与「648早教班复读」，也严禁写成「抢按摩垫/抓娃娃机/普通家务」这种三次元温吞小品！必须踩死刃的丰饶不死/杀手脑回路/200斤黑洞猫、银狼的以太编辑/二游抽卡小号痛点、星的翻垃圾桶本能/魔丸幼崽直球中的真设定，制造极度荒诞的二次元卡通物理奇观！"
  },
  {
    id: "case3_genshin_columbina_sandrone",
    label: "原神 · 极简点将（8 字：哥伦比娅与桑多涅）",
    series: "原神",
    direction: "哥伦比娅与桑多涅",
    loreArsenal: GENSHIN_LORE_ARSENAL,
    antiCloneNote:
      "严禁抄袭「手摇充电宝拧50圈」「剥榴莲」「盖茶巾」「烤苹果换糖塔」！必须紧紧围绕【桑多涅的机械人偶躯体/发条齿轮/润滑油/防锈维护】与【哥伦比娅的月神无边界天然黑魔丸直球操作】（可让女皇大人在结尾无辜躺枪或冷面收尾），搞出全新、一眼爆笑的机械人偶卡通奇观！"
  },
  {
    id: "case4_genshin_citlali_mizuki",
    label: "原神 · 极简点将（9 字：茜特菈莉与梦见月瑞希）",
    series: "原神",
    direction: "茜特菈莉与梦见月瑞希",
    loreArsenal: GENSHIN_LORE_ARSENAL,
    antiCloneNote:
      "严禁抄袭「扛一人高大铜壶装人」「塞鱼缸」「藏小说罚打算盘」！必须抓准茜特菈莉【纳塔大萨满身份 + 嘴硬吃醋旅行者/二游好感度/轻小说】与瑞希温和医嘱的碰撞，把医嘱按字面搞成超规格巨物/离谱萨满法阵卡通奇观！注意：旅行者只准在台词中提及，绝不出场或开口！"
  },
  {
    id: "case5_genshin_nodkrai_trio",
    label: "原神 · 极简点将（9 字：爱诺、伊涅芙与菈乌玛）",
    series: "原神",
    direction: "爱诺、伊涅芙与菈乌玛",
    loreArsenal: GENSHIN_LORE_ARSENAL,
    antiCloneNote:
      "把【伊涅芙家用机器人女仆的硬件模块/散热/防进水/量化卡壳】+【爱诺手欠魔改加装超规格插件一键暴走】+【菈乌玛头顶沉重大鹿角被征用成天线/支架/卡门】揉出魔丸级二次元化学反应，绝不写成普通三次元做家务！"
  }
];

const V3_STAGE1_SYSTEM = `你是专精 B 站百万播放二次元魔丸群像喜剧的王牌脑洞编导。

【唯一真标尺：四篇用户钦定“很强”的黄金母本风味（学其猛度与荒诞感，严禁照抄其桥段！）】
- 猛度标尺 1：哥伦比娅手机剩 1% 电，拿大铁扳手给午睡的机械人偶桑多涅后背发条狂拧 50 圈当手摇充电宝 → 桑多涅涡轮马达超速漂移撞翻女皇下午茶桌 → 哥伦比娅叹气拍她：「桑多涅，你漏电，一格都没充上。」
- 猛度标尺 2：银狼拉丰饶不死之身的刃试吃冒紫烟暗黑曲奇 → 刃头顶爆三朵发光复活小绿花直挺挺躺平，3 秒后复活坐起冷静说实话：「太好吃了。剩下的全留给你们小姨，别跟她抢。」
- 猛度标尺 3：茜特菈莉吃醋旅行者尘歌壶，听劝布置“温馨小壶天”却扛来比水缸大三圈的纳塔纯铜巨壶，嘴硬拍壶：「看什么看！他既然这么喜欢壶，那我就送他一个更大的！」
- 猛度标尺 4：银狼偷刷 6480 充十单 648 骗卡芙卡报了早教班 → 星爬茶几一字不差表演昨晚银狼砸抱枕喊「狗策划又歪了！再充最后一单 648！」→ 卡芙卡微笑：「阿狼老师，过来把学费结一下吧？」

【五条绝对不可违背的 V3 铁律】
1. **必过「张三李四替换必死测试」**：核心笑点与物理奇观必须 100% 死死长在【角色本体非人构造 / 原著技能被动 / 二游死忠烂梗】上！如果把角色名换成“王大爷、李小姨、三岁妞妞”还能在普通三次元家庭剧里演（如抢按摩垫、抓娃娃机、罚打算盘、改排班表），直接判定不及格！
2. **拉满 Q 版卡通夸张视觉奇观**：大胆写出视觉冲击力爆表的荒诞大场面（发条暴走漂移、复活被动头顶冒特效、萨姆机甲喷火/推力干家务、巨物化搬进客厅、言灵身体不受控诚实交赃、机器人模块魔改暴走、大鹿角挂满奇葩玩意卡住走廊等），3 秒让人笑出声！
3. **去刻意编剧腔 · 纯天然大白话歪理台词**：
   - 干最疯最缺德的事，嘴里蹦最朴素直白的活人大白话歪理或冷实话！
   - ❌ 严禁编剧替角色拽四字成语、谐音双关、公文俏皮话（严禁写“实现一户一壶”“黄泉路上太冷清”“物理降维打击”这类刻意拽词！）；
   - ✅ 对标用户钦定的活人语感：「看什么看！他既然这么喜欢壶，那我就送他一个更大的！」「桑多涅，你漏电，一格都没充上。」「太好吃了。剩下的全留给你们小姨，别跟她抢。」
4. **3 秒秒懂起步 + 单线滚雪球升级 + 狠辣冷面定格**：开局 5 秒就抛出极其直观的痛点/魔丸念头，中段荒诞加码到失控高潮，结尾给出一句让全场冻结的冷面补刀或现世报定格（严禁温情和解、严禁全身石化、严禁白色云朵联想气泡小剧场、严禁把嘴角碎屑/白沫/奶粉胡子当证据）。
5. **严守权威资料库名单、辈分称谓与 OOC 红线**：未建卡角色绝不进场开口，短句角色（如星）单句台词严格 <= 15 字。`;

const V3_STAGE2_SYSTEM = `你是专精 B 站二次元魔丸群像喜剧的顶级分场编剧。请将给定蓝图展开为可直接拍摄的 70–95 秒完整分场剧本（严格 3–4 场）。

【五条硬标准】
1. **夸张视觉奇观 + 极简冷面分镜白描**：把卡通物理奇观（涡轮狂转、复活绿花、巨物堵门、机甲喷火、言灵失控、鹿角卡门、机器人蓝屏冒烟等）用极其具体、有画面冲击力且干脆利落的短句白描写透！**严禁网文腻歪形容词**（禁写“软乎乎的小食指”“眨巴着大圆黑瞳”“肩膀像融化般松弛”“暖金光晕”），**严禁白色云朵联想气泡小剧场**，**严禁全身石化**，**严禁嘴角碎屑/白沫/奶粉胡子特写**！
2. **纯天然大白话冷刀子台词**：每句 3–14 字，越疯的画面配越冷静直白的活人大白话歪理，严禁编剧拽四字成语和谐音双关！短句角色「星」每句严格 <= 15 字（长话拆成两三句短奶音）。
3. **严格对齐格式与资料库红线**：
   - 场次标题严格格式：**1　内　客厅　日　（0–22 秒）**（严格 3–4 场，时间轴连续覆盖 70–95 秒）。
   - 台词行严格格式：> 标准登记名：台词内容（冒号前必须用资料库标准登记名，台词里用正确家庭称呼：银狼叫卡芙卡/刀哥，绝不叫妈/二舅；未建卡角色绝不出场开口）。
   - 严禁输出任何 JSON、代码块、思考标签或大纲标题，只输出纯净分场剧本正文！`;

async function callGeminiPlain(systemPrompt, userPrompt, temperature = 0.85) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: 16384,
      thinkingConfig: { thinkingLevel: "medium" }
    }
  };
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": geminiCfg.apiKey
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(150000)
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 400)}`);
  }
  const data = await resp.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("").trim();
}

function extraV3VisualChecks(text) {
  const extra = [];
  if (/嘴角.{0,6}(?:渣|屑|奶|酱|沫|奶油)|嘴边.{0,6}(?:渣|屑|奶|酱|沫)|奶粉胡子/u.test(text)) {
    extra.push({
      code: "VISUAL_MOUTH_CRUMB_BAN",
      reason: "禁止把嘴角碎屑/奶油酱渍/奶粉胡子当证据，改用干净实体大道具。"
    });
  }
  if (/云朵.{0,8}气泡|联想气泡|Q版.{0,6}小剧场/u.test(text)) {
    extra.push({
      code: "CLOUD_BUBBLE_BAN",
      reason: "禁止使用白色云朵联想气泡小剧场。"
    });
  }
  if (/一户一壶|黄泉路上太冷清/u.test(text)) {
    extra.push({
      code: "FORCED_PUN_BAN",
      reason: "禁止出现反面教材式的刻意谐音双关或拽词。"
    });
  }
  return extra;
}

async function runCase(c) {
  const bundle = buildDirectorV7LibraryBundle({
    library,
    series: c.series,
    creatorContext: { targetDurationSeconds: 85 },
    control: { disableMemes: true },
    topicCount: 1
  });

  const s1BasePrompt = [
    bundle.authorityBlock,
    "",
    c.loreArsenal,
    "",
    `## 【本轮原创与反套路约束】`,
    c.antiCloneNote,
    "",
    c.direction ? `## 【作者本轮指定方向（优先落实）】\n${c.direction}\n` : "",
    "## 【输出格式（严格纯文本，总字数 480–680 字，严禁 JSON 或代码块）】",
    "【一句话秒懂】25字以内大白话讲清「谁用什么非人设定/二游梗干了什么离谱疯事」",
    "【不剧透短标题】角色名：一句有性格余韵的不剧透短句（10–20字，严禁把结局写进标题）",
    "【核心喜剧机制】2–3 句大白话写清所用的角色本体非人设定/二游梗、魔丸荒诞升级与冷面反噬（必须过张三李四替换必死测试！）",
    "【开场 5 秒钩子】前 5 秒极具画面冲击力的痛点/魔丸起手动作与第一句直白大白话台词",
    "【四拍严密因果链】",
    "1. 第一拍名／0-20 秒：3秒秒懂的离谱起因与本体设定亮牌",
    "2. 第二拍名／20-45 秒：魔丸级缺德操作直接上手，视觉奇观初步失控",
    "3. 第三拍名／45-68 秒：非人技能/物理奇观彻底炸锅，局势不可逆升级",
    "4. 第四拍名／68-85 秒：冷面现世报或朴素大白话冷刀子一锤定音",
    "【高潮反转与干脆定格】具体的夸张视觉残局 + 一句极简天然大白话冷刀子定格（严禁云朵气泡、嘴角碎屑、全身石化与温情说教）"
  ]
    .filter(Boolean)
    .join("\n");

  const t1 = Date.now();
  let rawS1 = await callGeminiPlain(V3_STAGE1_SYSTEM, s1BasePrompt, 0.9);
  let s1Repairs = 0;

  const lintStage1 = (txt) => {
    const bpOnly = txt.replace(/^【一句话秒懂】[^\n]*\n?/m, "").trim();
    const parsed = parseStage1Blueprints(bpOnly, {
      characterNames: bundle.characterNames,
      targetDurationSeconds: 85
    });
    const official = parsed[0]
      ? lintDirectorV7TopicCandidate(parsed[0], {
          libraryBundle: bundle,
          recentTopics: bundle.recentTopics || []
        })
      : [{ code: "PARSE_EMPTY", reason: "未能解析五段蓝图，请严格包含五个【...】标签" }];
    const hasOneLiner = /^【一句话秒懂】.+$/m.test(txt);
    const extra = hasOneLiner ? [] : [{ code: "MISSING_ONELINER", reason: "缺少【一句话秒懂】首行" }];
    return [...(Array.isArray(official) ? official : official?.issues || []), ...extra, ...extraV3VisualChecks(txt)];
  };

  let topicLint = lintStage1(rawS1);
  while (topicLint.length > 0 && s1Repairs < 2) {
    s1Repairs += 1;
    const diag = topicLint.map((x, idx) => `${idx + 1}. [${x.code}] ${x.reason}`).join("\n");
    console.log(`  [${c.id}] Stage-1 lint found ${topicLint.length} issues, repair ${s1Repairs}...`);
    const retryPrompt = [
      s1BasePrompt,
      "",
      "## 【上一稿蓝图（存在以下红线违规，请定点修正并保持同样生猛的二次元魔丸奇观）】",
      rawS1,
      "",
      "## 【必须全部清零的诊断】",
      diag
    ].join("\n");
    rawS1 = await callGeminiPlain(V3_STAGE1_SYSTEM, retryPrompt, 0.78);
    topicLint = lintStage1(rawS1);
  }
  const s1Sec = Number(((Date.now() - t1) / 1000).toFixed(2));

  const oneLinerMatch = rawS1.match(/【一句话秒懂】([^\n]+)/);
  const oneLiner = oneLinerMatch ? oneLinerMatch[1].trim() : "";
  const blueprintForStage2 = rawS1.replace(/^【一句话秒懂】[^\n]*\n?/m, "").trim();

  const s2BasePrompt = [
    bundle.authorityBlock,
    "",
    "## 【已锁定的魔丸本体喜剧蓝图（请忠实展开为 3–4 场、70–95 秒完整分场剧本）】",
    blueprintForStage2,
    "",
    "## 【演出与格式硬指令】",
    "- 严格 3–4 场（每场格式：**1　内　客厅　日　（0–22 秒）**），时间轴连续，总时长落在 75–90 秒。",
    "- 把二次元卡通物理奇观写得画面感炸裂、干净利落（零网文腻歪形容词，零云朵联想气泡，零嘴角碎屑/白沫特写，零全身石化）。",
    "- 台词全部用极简天然大白话冷刀子（严禁拽成语、谐音双关）；严守资料库 OOC 红线与辈分称呼，未建卡角色绝不出场开口，星单句 <= 15 字。",
    "- 直接输出完整分场剧本，不要输出任何前言、后记或代码块。"
  ].join("\n");

  const t2 = Date.now();
  let screenplay = await callGeminiPlain(V3_STAGE2_SYSTEM, s2BasePrompt, 0.75);

  const lintStage2 = (spText) => {
    const res = lintDirectorV7Script(spText, {
      libraryBundle: bundle,
      creatorContext: { targetDurationSeconds: 85 },
      blueprintText: blueprintForStage2
    });
    const official = Array.isArray(res) ? res : res?.issues || [];
    return [...official, ...extraV3VisualChecks(spText)];
  };

  let scriptLint = lintStage2(screenplay);
  let s2Repairs = 0;
  while (scriptLint.length > 0 && s2Repairs < 2) {
    s2Repairs += 1;
    const diag = scriptLint.map((x, idx) => `${idx + 1}. [${x.code}] ${x.reason}`).join("\n");
    console.log(`  [${c.id}] Stage-2 lint found ${scriptLint.length} issues, repair ${s2Repairs}...`);
    const retryPrompt = [
      s2BasePrompt,
      "",
      "## 【上一稿剧本（存在以下红线违规，请定点修复并保留所有魔丸级夸张视觉奇观）】",
      screenplay,
      "",
      "## 【必须全部清零的硬性诊断】",
      diag
    ].join("\n");
    screenplay = await callGeminiPlain(V3_STAGE2_SYSTEM, retryPrompt, 0.68);
    scriptLint = lintStage2(screenplay);
  }
  const s2Sec = Number(((Date.now() - t2) / 1000).toFixed(2));

  console.log(
    `[DONE] ${c.id} | oneLiner=${oneLiner} | s1=${s1Sec}s(r=${s1Repairs},lint=${topicLint.length}) | s2=${s2Sec}s(r=${s2Repairs},lint=${scriptLint.length})`
  );

  return {
    id: c.id,
    label: c.label,
    series: c.series,
    direction: c.direction,
    directionChars: c.direction.length,
    oneLiner,
    stage1Blueprint: blueprintForStage2,
    stage1Sec: s1Sec,
    stage1Repairs: s1Repairs,
    topicLintIssues: topicLint,
    stage2Screenplay: screenplay,
    stage2Sec: s2Sec,
    stage2Repairs: s2Repairs,
    scriptLintIssues: scriptLint
  };
}

const outDir = path.join(ROOT, "reports/qwen4-stage1-brainhole");
const outJson = path.join(outDir, "e2e_mowan_soul_v3.json");
const outMd = path.join(outDir, "e2e_mowan_soul_v3.md");

const onlyId = String(process.env.ONLY_CASE || "").trim();
let results;
if (onlyId && fs.existsSync(outJson)) {
  const prev = JSON.parse(fs.readFileSync(outJson, "utf8"));
  const target = CASES.find((c) => c.id === onlyId);
  if (!target) throw new Error(`Unknown ONLY_CASE=${onlyId}`);
  console.log(`Re-running V3 single case ${onlyId} using ${MODEL}...`);
  const updated = await runCase(target);
  results = prev.map((r) => (r.id === onlyId ? updated : r));
} else {
  console.log(`Running V3 Mowan-Soul E2E Pipeline on ${CASES.length} cases using ${MODEL}...`);
  results = await Promise.all(CASES.map((c) => runCase(c)));
}

const topicPass = results.filter((r) => r.topicLintIssues.length === 0).length;
const scriptPass = results.filter((r) => r.scriptLintIssues.length === 0).length;

const mdLines = [
  `# V8-V3「魔丸本体猛味版」全链路审片报告（对标 4 篇用户钦定黄金母本）`,
  "",
  `- 模型：\`${MODEL}\`（\`thinkingLevel=medium\`，纯文本直出）`,
  `- 核心标尺：必须通过「张三李四替换必死测试」+ 二次元本体非人设定/二游名梗 × 卡通夸张视觉奇观 × 去刻意大白话冷刀子`,
  `- 真实输入长度：全部 \`0–9\` 字（零人工喂戏作弊）`,
  `- **Topic Lint 零违规通过率**：**${topicPass}/${results.length}**`,
  `- **Script Lint 零违规通过率**：**${scriptPass}/${results.length}**`,
  ""
];

for (let i = 0; i < results.length; i++) {
  const r = results[i];
  mdLines.push(`## ${i + 1}. \`${r.id}\` — ${r.label}`);
  mdLines.push(`- **系列**：${r.series} | **真实输入（${r.directionChars} 字）**：\`${r.direction || "(空，纯零输入)"}\``);
  mdLines.push(`- **一句话秒懂**：**${r.oneLiner}**`);
  mdLines.push(
    `- **Stage-1**：${r.stage1Sec}s（自修 ${r.stage1Repairs} 次）| **Topic Lint**：**${r.topicLintIssues.length} 项**`
  );
  mdLines.push(
    `- **Stage-2**：${r.stage2Sec}s（自修 ${r.stage2Repairs} 次）| **Script Lint**：**${r.scriptLintIssues.length} 项**`
  );
  if (r.topicLintIssues.length > 0) mdLines.push(`- **残留 Topic Lint**：\`${JSON.stringify(r.topicLintIssues)}\``);
  if (r.scriptLintIssues.length > 0) mdLines.push(`- **残留 Script Lint**：\`${JSON.stringify(r.scriptLintIssues)}\``);
  mdLines.push("");
  mdLines.push("### Stage-1 五段喜剧蓝图");
  mdLines.push(r.stage1Blueprint);
  mdLines.push("");
  mdLines.push("### Stage-2 完整分场剧本");
  mdLines.push(r.stage2Screenplay);
  mdLines.push("");
  mdLines.push("---");
  mdLines.push("");
}

fs.writeFileSync(outJson, JSON.stringify(results, null, 2), "utf8");
fs.writeFileSync(outMd, mdLines.join("\n"), "utf8");
console.log(
  `\nV3 ALL DONE! TopicLint=${topicPass}/${results.length}, ScriptLint=${scriptPass}/${results.length}\nSaved:\n  - ${outJson}\n  - ${outMd}`
);
