#!/usr/bin/env node
/**
 * V8-V4 "Mowan Soul Final" End-to-End Comedy Pipeline
 *
 * Keeps V3's locked 9.2/10 winner `case3` (Sandrone oven-defrost) verbatim,
 * upgrades `case4` (Citlali) final 3 lines to her signature nitpicking face-saving punchline,
 * and regenerates `case1`, `case2`, and `case5` after purging all pseudo-sci-fi/Rube-Goldberg clutter:
 *   - ZERO Aether-Editing hologram keyboards / gravity black holes / pixel secret compartments.
 *   - ZERO Sam mecha summoning (respects Firefly's home pajama card).
 *   - ZERO smashing Silver Wolf's game console or making her a punching bag in both HSR cases.
 *   - ZERO 6-step Rube Goldberg electromagnetic/jetpack chains in case5 (ONE grounded 3-second gag only).
 *   - Dual zero-lint gates (`Topic Lint 5/5 = 0`, `Script Lint 5/5 = 0`).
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

const HSR_LORE_V4 = `## 【星铁 · 接地气二次元本体设定 & 二游名梗武器库（零伪科幻代码！三岁小孩 3 秒能看懂！）】
- **刃**：
  1. 「丰饶不死之身」：别人干了会要命的活人日常蠢事（如星玩医生过家家扎巨型塑料针/电击除颤玩具、离谱重手拔火罐、强力漏电老式按摩仪、喝超辣/过期黑暗饮品等），刃面不改色挨完当场晕倒，头顶原地冒出丰饶自愈绿光满血坐起，冷静反手坑回去；
  2. 「仙舟古风杀手脑回路」：把现代日常词或二游词（如“砍一刀”“清体力”“代练”“拉黑”“封号”“买断制”）当成江湖暗杀、生死决斗或除魔令，一本正经用最朴素狠辣的物理行动落实出大场面；
  3. 「唯一抱得动 200 斤物理黑洞猫芝麻酥」的冷面双标护猫狂魔。
- **银狼**：
  1. 重度二游赌狗/游戏宅（76 个小号被封痛点、抽卡小保底必歪、熬夜冲榜、给星画大饼找人帮点屏幕/干杂活）；
  2. 机灵毒舌、能看戏递刀或设局拿捏别人（**本轮严禁砸碎银狼游戏机，严禁把银狼写成倒霉破财的唯一受气包！**）。
- **星**：
  1. 开拓者刻进 DNA 的「见垃圾桶/大纸箱必翻开金色传说」本能；
  2. 三岁魔丸幼崽「人形复读机」（奶声奶气一字不差当众演大人的社死原话）+ 认真帮倒忙直球行动（单句台词严格 <= 15 字，不说成人油腻网语）。
- **流萤**：
  1. 穿发箍幽灵睡衣的温柔居家姐姐（**严禁在家里召唤萨姆机甲喷火！**），笑点来自极度认真相信家人的离谱借口、一本正经十倍配合出荒诞大场面，以及打游戏意外爆杀高手。
- **卡芙卡**：优雅从容的微笑大家长（严禁重复“言灵搜猫底私房钱”旧梗）。
- **绝对禁区**：❌ 严禁出现蓝色全息键盘/以太编辑改物理重力/黑洞/像素地板暗格；❌ 严禁砸碎银狼掌机或主机；❌ 严禁抄袭「试毒暗黑曲奇」和「偷刷 648 骗报早教班」。
- **称谓铁律**：银狼称呼卡芙卡为「卡芙卡」、称呼刃为「刀哥/点刀哥」（绝不叫妈和二舅！）；星叫刃「二舅」、银狼「小姨」、卡芙卡「妈妈」、流萤「流萤姐姐」。`;

const NODKRAI_LORE_V4 = `## 【挪德卡莱三人组 · 接地气单一本体奇观武器库（严禁伪科学 6 步连环机关！）】
- **伊涅芙**：家用机械人偶女仆（背后有简单直白的模式旋钮/开关/定时螺丝、怕进水、极度警惕爱诺拿着螺丝刀靠近、说话平缓带量化统计习惯，逻辑极其死板）。
- **爱诺**：手欠调皮的小发明家（最爱偷吃甜食、拿螺丝刀趁伊涅芙不注意偷拧一下旋钮或搞点最直白的土法小聪明，结果闹出大乌龙）。
- **菈乌玛**：温柔优雅但头顶长着**一对又大又沉的巨型分叉鹿角**（常在屋里卡门、挂满乱七八糟的日常物件、被当成天然衣架/晾衣杆）。
- **核心纪律**：全片**只准玩透 1 个三岁小孩 1 秒看懂的缺德直球脑洞**！❌ 严禁焊喷气涡轮飞天！❌ 严禁电磁吸引/铜线锅盖天线！❌ 严禁超过 2 个机关叠在一起！`;

const REGEN_CASES = [
  {
    id: "case1_hsr_zero_input",
    label: "星铁 · 0 字纯刷选题（接地气二游/本体梗，严禁银狼砸机子当受气包）",
    series: "星铁",
    direction: "",
    loreArsenal: HSR_LORE_V4,
    antiCloneNote:
      "必须是一个三岁小孩 3 秒听懂的活人日常缺德事 × 星铁真本体/二游梗（如：星的翻垃圾桶本能拆穿藏宝、流萤极度认真十倍配合离谱借口、或银狼设局拿捏刃/星稳赢一局）。绝对禁止砸碎银狼设备、禁止让银狼单向赔钱倒霉、禁止全息键盘/黑洞/暗格/言灵搜私房钱！"
  },
  {
    id: "case2_hsr_blade_sw_xing",
    label: "星铁 · 极简点将（6 字：刃、银狼与星）",
    series: "星铁",
    direction: "刃、银狼与星",
    loreArsenal: HSR_LORE_V4,
    antiCloneNote:
      "必须主打【刃的丰饶不死之身被动（严禁抄试毒饼干！换一个 3 秒秒懂的日常狠活，如星玩医生过家家下死手/离谱重手拔火罐/老式按摩仪，刃原地冒绿光复活冷静反杀）】或【刃的古风杀手脑回路把现代二游词（如砍一刀/清体力/防沉迷）按江湖暗杀字面执行】！严禁砸碎银狼掌机、严禁全息代码/黑洞！"
  },
  {
    id: "case5_genshin_nodkrai_trio",
    label: "原神 · 极简点将（9 字：爱诺、伊涅芙与菈乌玛 · 单一直球脑洞）",
    series: "原神",
    direction: "爱诺、伊涅芙与菈乌玛",
    loreArsenal: NODKRAI_LORE_V4,
    antiCloneNote:
      "全片只准玩透 1 个三岁小孩 1 秒看懂的缺德直球脑洞（例如：爱诺偷吃怕被查，趁伊涅芙待机拿螺丝刀偷拨了她背后一个开关导致女仆开启离谱单一模式；或者菈乌玛的大鹿角在屋里卡住/被征用，爱诺和死板机械脑的伊涅芙一本正经用最缺德直球的土办法帮忙）。严禁涡轮飞天、严禁电磁铁天线、严禁 6 步连环机关！"
  }
];

const V4_STAGE1_SYSTEM = `你是专精 B 站百万播放二次元魔丸群像喜剧的王牌脑洞编导。

【唯一真标尺：四篇用户钦定“很强”的黄金母本 + 刚过审的烤炉桑多涅（学其 3 秒秒懂的朴素缺德猛味，严禁照抄！）】
- 标尺 A：哥伦比娅拿扳手给午睡机械人偶桑多涅发条狂拧 50 圈当充电宝 → 撞翻女皇茶桌 → 「桑多涅，你漏电，一格都没充上。」
- 标尺 B：桑多涅齿轮冻住喊烤烤火 → 哥伦比娅「哦，解冻」塞进面包烤炉烤焦刷黄油 → 女皇端咖啡一句：「小鸽子，玛丽诺奇卡烤焦了，撤了吧。」
- 标尺 C：银狼拉丰饶不死刃试吃暗黑曲奇 → 刃爆出三朵复活绿花直挺挺躺平，3 秒后坐起冷静说实话：「太好吃了。剩下的全留给你们小姨，别跟她抢。」
- 标尺 D：银狼偷刷 6480 骗妈妈报早教班 → 星爬茶几一字不差表演昨晚喊「狗策划又歪了！再充最后一单 648！」→ 卡芙卡：「阿狼老师，过来把学费结一下吧？」

【五条绝对铁律】
1. **3 秒秒懂的活人起因 + 100% 不可替换的二次元本体梗**：起因必须是普通人一秒共鸣的朴素小算盘或日常窘境，**绝不搞伪科幻代码改重力/黑洞、绝不搞 6 步电磁连环机关**！同时全片只死磕 **1 个** 角色本体非人设定或二游名梗，换成张三李四当场不成立！
2. **夸张卡通画面 + 狠辣反转**：画面要生猛直给、一眼笑出声，不要平淡三次元家务斗嘴（不要罚拖地/算账本/改排班表）。
3. **纯天然大白话冷刀子**：干最疯的事，嘴里蹦最朴素直白的大白话歪理或冷实话！严禁编剧拽四字成语和谐音双关（禁「一户一壶」「黄泉路上太冷清」式拽词）。
4. **零禁区污染**：严禁云朵联想气泡小剧场、严禁嘴角碎屑/白沫/奶粉胡子、严禁全身石化、严禁温情说教。
5. **严守资料库名单、辈分称谓与短句字数**：未建卡角色绝不出场开口，星单句严格 <= 15 字。`;

const V4_STAGE2_SYSTEM = `你是专精 B 站二次元魔丸群像喜剧的顶级分场编剧。请将给定蓝图展开为可直接拍摄的 70–95 秒完整分场剧本（严格 3–4 场）。

【五条硬标准】
1. **极简冷面分镜白描 + 夸张视觉奇观**：每段动作行 1–2 句干脆白描，把荒诞卡通画面写透；严禁网文腻歪形容词、严禁云朵联想气泡、严禁全身石化、严禁嘴角碎屑/白沫/奶粉胡子特写！
2. **纯天然大白话冷刀子台词**：每句 3–14 字，越疯的画面配越冷静直白的活人大白话；严禁拽四字成语和谐音双关；短句角色「星」每句严格 <= 15 字。
3. **严格对齐格式与资料库红线**：
   - 场次标题严格格式：**1　内　客厅　日　（0–22 秒）**（严格 3–4 场，时间轴连续覆盖 70–95 秒）。
   - 台词行严格格式：> 标准登记名：台词内容（冒号前必须用资料库标准登记名，台词里用正确家庭称呼：银狼叫卡芙卡/刀哥，绝不叫妈/二舅；未建卡角色绝不出场开口）。
   - 只输出纯净分场剧本正文，严禁输出 JSON、代码块、思考标签或大纲标题！`;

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

function extraV4Checks(text, series) {
  const extra = [];
  if (/嘴角.{0,6}(?:渣|屑|奶|酱|沫|奶油)|嘴边.{0,6}(?:渣|屑|奶|酱|沫)|奶粉胡子/u.test(text)) {
    extra.push({ code: "VISUAL_MOUTH_CRUMB_BAN", reason: "禁止嘴角碎屑/白沫/奶粉胡子证据。" });
  }
  if (/云朵.{0,8}气泡|联想气泡|Q版.{0,6}小剧场/u.test(text)) {
    extra.push({ code: "CLOUD_BUBBLE_BAN", reason: "禁止白色云朵联想气泡小剧场。" });
  }
  if (/全息键盘|以太编辑|像素暗格|黑洞|万有引力|重力参数|萨姆机甲|涡轮|电磁牵引/u.test(text)) {
    extra.push({
      code: "PSEUDO_SCIFI_BAN",
      reason: "禁止全息键盘/以太编辑改重力/黑洞/萨姆机甲/涡轮飞天/电磁牵引等伪科幻机关，必须用三岁小孩 3 秒看懂的接地气日常操作！"
    });
  }
  if (series === "星铁" && /压成.{0,6}铁饼|主机.{0,6}报废|掌机.{0,6}摔碎|游戏机.{0,6}碎/u.test(text)) {
    extra.push({
      code: "SW_CONSOLE_SMASH_BAN",
      reason: "严禁再把银狼的游戏机/主机压碎或摔烂充当结局。"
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
    "## 【本轮原创与反套路约束】",
    c.antiCloneNote,
    "",
    c.direction ? `## 【作者本轮指定方向（优先落实）】\n${c.direction}\n` : "",
    "## 【输出格式（严格纯文本，总字数 460–650 字，严禁 JSON 或代码块）】",
    "【一句话秒懂】25字以内朴素大白话讲清「谁用什么本体设定/二游梗干了什么离谱疯事」（必须三岁小孩一听就懂，零伪科学术语）",
    "【不剧透短标题】角色名：一句有性格余韵的不剧透短句（10–20字，严禁把结局写进标题）",
    "【核心喜剧机制】2–3 句大白话写清所用的角色本体设定/二游梗、单一荒诞升级与冷面反噬",
    "【开场 5 秒钩子】前 5 秒极其直观的日常痛点/缺德起手动作与第一句直白大白话台词",
    "【四拍严密因果链】",
    "1. 第一拍名／0-20 秒：3 秒秒懂的活人起因与本体设定亮牌",
    "2. 第二拍名／20-45 秒：缺德直球操作上手，画面开始失控",
    "3. 第三拍名／45-68 秒：围绕这唯一核心设定把荒诞推到顶峰",
    "4. 第四拍名／68-85 秒：冷面现世报或朴素大白话冷刀子一锤定音",
    "【高潮反转与干脆定格】具体的夸张视觉残局 + 一句极简天然大白话冷刀子定格（严禁云朵气泡、嘴角碎屑、全身石化与温情说教）"
  ]
    .filter(Boolean)
    .join("\n");

  const t1 = Date.now();
  let rawS1 = await callGeminiPlain(V4_STAGE1_SYSTEM, s1BasePrompt, 0.88);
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
      : [{ code: "PARSE_EMPTY", reason: "未能解析五段蓝图" }];
    const hasOneLiner = /^【一句话秒懂】.+$/m.test(txt);
    const extra = hasOneLiner ? [] : [{ code: "MISSING_ONELINER", reason: "缺少【一句话秒懂】首行" }];
    return [
      ...(Array.isArray(official) ? official : official?.issues || []),
      ...extra,
      ...extraV4Checks(txt, c.series)
    ];
  };

  let topicLint = lintStage1(rawS1);
  while (topicLint.length > 0 && s1Repairs < 2) {
    s1Repairs += 1;
    const diag = topicLint.map((x, idx) => `${idx + 1}. [${x.code}] ${x.reason}`).join("\n");
    console.log(`  [${c.id}] Stage-1 lint found ${topicLint.length} issues, repair ${s1Repairs}...`);
    const retryPrompt = [
      s1BasePrompt,
      "",
      "## 【上一稿蓝图（存在以下红线违规，请定点重修）】",
      rawS1,
      "",
      "## 【必须全部清零的诊断】",
      diag
    ].join("\n");
    rawS1 = await callGeminiPlain(V4_STAGE1_SYSTEM, retryPrompt, 0.78);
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
    "- 极简冷面分镜白描（零网文腻歪形容词，零云朵联想气泡，零嘴角碎屑/白沫特写，零全身石化）。",
    "- 台词全部用极简天然大白话冷刀子（严禁拽成语、谐音双关）；严守资料库 OOC 红线与辈分称呼，未建卡角色绝不出场开口，星单句 <= 15 字。",
    "- 直接输出完整分场剧本，不要输出任何前言、后记或代码块。"
  ].join("\n");

  const t2 = Date.now();
  let screenplay = await callGeminiPlain(V4_STAGE2_SYSTEM, s2BasePrompt, 0.75);

  const lintStage2 = (spText) => {
    const res = lintDirectorV7Script(spText, {
      libraryBundle: bundle,
      creatorContext: { targetDurationSeconds: 85 },
      blueprintText: blueprintForStage2
    });
    const official = Array.isArray(res) ? res : res?.issues || [];
    return [...official, ...extraV4Checks(spText, c.series)];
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
      "## 【上一稿剧本（存在以下红线违规，请定点修复）】",
      screenplay,
      "",
      "## 【必须全部清零的硬性诊断】",
      diag
    ].join("\n");
    screenplay = await callGeminiPlain(V4_STAGE2_SYSTEM, retryPrompt, 0.68);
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

// Load V3 results to preserve locked case3 and surgically upgrade case4
const outDir = path.join(ROOT, "reports/qwen4-stage1-brainhole");
const v3Items = JSON.parse(fs.readFileSync(path.join(outDir, "e2e_mowan_soul_v3.json"), "utf8"));
const lockedCase3 = v3Items.find((x) => x.id === "case3_genshin_columbina_sandrone");
const baseCase4 = structuredClone(v3Items.find((x) => x.id === "case4_genshin_citlali_mizuki"));

// Surgically upgrade case4's final 3 lines from "烫烫烫" to Citlali's signature nitpicking face-save
const oldEndingRe = /黑曜石柱冒出一股白烟[\s\S]*$/u;
if (!oldEndingRe.test(baseCase4.stage2Screenplay)) {
  throw new Error("Could not locate case4 ending block for surgical upgrade!");
}
baseCase4.stage2Screenplay = baseCase4.stage2Screenplay.replace(
  oldEndingRe,
  [
    "茜特菈莉动作猛地一僵。她涨红着脸松开冒烟的柱子，伸手直指屋顶破洞旁还在飘的那行「五成熟烤肉热三遍了」，梗着脖子拍柱子怒吼。",
    "",
    "> 茜特菈莉：胡说八道！这破阵全乱码了！",
    "> 茜特菈莉：那盘烤肉，我明明只热了两遍！",
    "",
    "她头顶那行「快回来陪我看轻小说」的特大号发光涂鸦，恰时像霓虹灯一样又闪了两下。画面干脆定格。"
  ].join("\n")
);

// Re-verify case4 against lintDirectorV7Script
const gsBundle = buildDirectorV7LibraryBundle({
  library,
  series: "原神",
  creatorContext: { targetDurationSeconds: 85 },
  control: { disableMemes: true },
  topicCount: 1
});
const c4Lint = lintDirectorV7Script(baseCase4.stage2Screenplay, {
  libraryBundle: gsBundle,
  creatorContext: { targetDurationSeconds: 85 },
  blueprintText: baseCase4.stage1Blueprint
});
baseCase4.scriptLintIssues = Array.isArray(c4Lint) ? c4Lint : c4Lint?.issues || [];
if (baseCase4.scriptLintIssues.length !== 0) {
  throw new Error(`Upgraded case4 failed lint: ${JSON.stringify(baseCase4.scriptLintIssues)}`);
}
baseCase4.label = "原神 · 极简点将（9 字：茜特菈莉与梦见月瑞希 · 尾句抠细节挽尊升级版）";

console.log(`Regenerating 3 V4 cases (case1, case2, case5) in parallel using ${MODEL}...`);
const [newCase1, newCase2, newCase5] = await Promise.all(REGEN_CASES.map((c) => runCase(c)));
const results = [newCase1, newCase2, lockedCase3, baseCase4, newCase5];

const topicPass = results.filter((r) => r.topicLintIssues.length === 0).length;
const scriptPass = results.filter((r) => r.scriptLintIssues.length === 0).length;

const mdLines = [
  `# V8-V4「魔丸本体猛味终极版」全链路审片报告（零伪科幻 · 3 秒秒懂 · 对标 4 篇黄金母本）`,
  "",
  `- 模型：\`${MODEL}\`（\`thinkingLevel=medium\`，纯文本直出）`,
  `- 保留与升级：\`case3\`（烤炉解冻桑多涅 9.2 分）原样锁定；\`case4\`（茜特菈莉催债阵）尾句升级为招牌抠细节挽尊；\`case1/case2/case5\` 彻底清零伪科幻代码与多步连环机关后重跑`,
  `- 真实输入长度：全部 \`0–9\` 字`,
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

const outJson = path.join(outDir, "e2e_mowan_soul_v4.json");
const outMd = path.join(outDir, "e2e_mowan_soul_v4.md");
fs.writeFileSync(outJson, JSON.stringify(results, null, 2), "utf8");
fs.writeFileSync(outMd, mdLines.join("\n"), "utf8");
console.log(
  `\nV4 ALL DONE! TopicLint=${topicPass}/${results.length}, ScriptLint=${scriptPass}/${results.length}\nSaved:\n  - ${outJson}\n  - ${outMd}`
);
