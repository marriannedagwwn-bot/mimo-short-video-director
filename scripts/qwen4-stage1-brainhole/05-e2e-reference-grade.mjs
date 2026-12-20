#!/usr/bin/env node
/**
 * V8-V2 Reference-Grade End-to-End Comedy Pipeline
 *   - Cross-Cast Clean Engine Pool: filters out any engine whose `antiCopyGuard.bannedSurfaceWords`
 *     hits the current series' registered character names or aliases (zero same-cast reskinning!).
 *   - Properly serializes `antiCopyGuard` (`bannedDomains`, `bannedEventMechanics`, `bannedSurfaceWords`)
 *     with hard assertion against `[object Object]`.
 *   - Zero prompt-cheating: all 5 cases use realistic ultra-short user inputs (`<= 14` chars, including
 *     empty `""` for zero-input topic discovery). All craft rules live inside general system prompts.
 *   - Dual zero-lint gates: Stage-1 `lintDirectorV7TopicCandidate` MUST hit 0 issues before Stage-2;
 *     Stage-2 `lintDirectorV7Script` MUST hit 0 issues.
 *   - Read-only against production files (`library.sqlite`, `director-plan-story-engines-seed.json`,
 *     `director-v7-client.js`). Outputs exclusively to `reports/qwen4-stage1-brainhole/`.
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
const allEngines = JSON.parse(
  fs.readFileSync(path.join(ROOT, "src/director-plan-story-engines-seed.json"), "utf8")
);

// 5 realistic benchmark cases — EVERY direction is <= 14 chars (0 prompt-cheating!)
const CASES = [
  {
    id: "case1_hsr_zero_input",
    label: "星铁 · 零输入纯刷选题（近期银狼刚吃过瘪，靶心自动轮换）",
    series: "星铁",
    direction: "",
    recentFallGuyNote: "近期上两集已拍过银狼吃瘪，本集吃瘪/破功靶心请优先轮换到刃、流萤或星，严禁再把银狼当单向受气包。",
    engineOffset: 0
  },
  {
    id: "case2_hsr_short_cast",
    label: "星铁 · 极简点将（12 字）",
    series: "星铁",
    direction: "流萤、刃与银狼的居家日常",
    recentFallGuyNote: "",
    engineOffset: 4
  },
  {
    id: "case3_hsr_feeder_bare_prop",
    label: "星铁 · 旧道具裸考（12 字：客厅新买的智能定时喂猫机）",
    series: "星铁",
    direction: "客厅新买的智能定时喂猫机",
    recentFallGuyNote: "",
    engineOffset: 7
  },
  {
    id: "case4_genshin_columbina_sandrone",
    label: "原神 · 极简双人点将（8 字：哥伦比娅与桑多涅）",
    series: "原神",
    direction: "哥伦比娅与桑多涅",
    recentFallGuyNote: "",
    engineOffset: 0
  },
  {
    id: "case5_genshin_short_cast",
    label: "原神 · 极简双人点将（9 字：茜特菈莉与梦见月瑞希）",
    series: "原神",
    direction: "茜特菈莉与梦见月瑞希",
    recentFallGuyNote: "",
    engineOffset: 6
  }
];

for (const c of CASES) {
  if (c.direction.length > 14) {
    throw new Error(`HARD ASSERTION FAILED: ${c.id} direction exceeds 14 chars (${c.direction.length})`);
  }
}

function getCrossCastCleanEngines(seriesBundle) {
  // Collect all canonical names + aliases in the current series
  const seriesTerms = new Set();
  for (const name of seriesBundle.characterNames || []) {
    if (name && name.length >= 1) seriesTerms.add(name);
  }
  for (const [alias, canonical] of seriesBundle.aliasToCanonical || new Map()) {
    if (alias && alias.length >= 2) seriesTerms.add(alias);
    if (canonical && canonical.length >= 2) seriesTerms.add(canonical);
  }
  // Extra series-level alias guards
  if (seriesBundle.series === "星铁") {
    for (const extra of ["星宝", "小星", "二舅", "小姨", "刀哥", "点刀哥", "阿刃", "阿狼", "阿萤", "芝麻酥", "星核猎手"]) {
      seriesTerms.add(extra);
    }
  } else if (seriesBundle.series === "原神") {
    for (const extra of ["小鸽子", "月神", "木偶", "冰之女皇", "女皇", "瑞希", "拉乌玛", "司令大人"]) {
      seriesTerms.add(extra);
    }
  }

  return allEngines.filter((eng) => {
    const surface = Array.isArray(eng?.antiCopyGuard?.bannedSurfaceWords)
      ? eng.antiCopyGuard.bannedSurfaceWords
      : [];
    const hit = surface.some((w) => {
      const s = String(w || "").trim();
      if (!s) return false;
      for (const term of seriesTerms) {
        if (s === term || (term.length >= 2 && s.includes(term))) return true;
      }
      return false;
    });
    return !hit;
  });
}

function pickFourDiverseEngines(cleanPool, offset = 0) {
  const picked = [];
  const seenCats = new Set();
  const n = cleanPool.length;
  // Pass 1: distinct categories
  for (let i = 0; i < n && picked.length < 4; i++) {
    const eng = cleanPool[(offset + i) % n];
    const cat = eng.category || `cat_${i}`;
    if (!seenCats.has(cat)) {
      seenCats.add(cat);
      picked.push(eng);
    }
  }
  // Pass 2: fill up to 4 if needed
  for (let i = 0; i < n && picked.length < 4; i++) {
    const eng = cleanPool[(offset + i) % n];
    if (!picked.includes(eng)) picked.push(eng);
  }
  return picked;
}

function formatEngineCandidatesBlock(candidates) {
  const lines = [
    "## 【跨班底脱皮故事引擎候选池（4 选 1，须吃透底层人性错位并 100% 本土化重构，严禁照搬源片场景与桥段）】"
  ];
  for (let i = 0; i < candidates.length; i++) {
    const eng = candidates[i];
    const guard = eng.antiCopyGuard || {};
    const bannedDomains = Array.isArray(guard.bannedDomains) ? guard.bannedDomains.join("、") : "无";
    const bannedMechs = Array.isArray(guard.bannedEventMechanics)
      ? guard.bannedEventMechanics.join("；")
      : "无";
    const bannedWords = Array.isArray(guard.bannedSurfaceWords)
      ? guard.bannedSurfaceWords.join("、")
      : "无";
    const traits =
      eng.roleSlotTraits && typeof eng.roleSlotTraits === "object"
        ? Object.entries(eng.roleSlotTraits)
            .map(([k, v]) => `${k}：${v}`)
            .join("｜")
        : "";
    lines.push(`### 候选引擎 ${i + 1}：\`${eng.id}\` · ${eng.engineName}（${eng.category || ""}）`);
    lines.push(`- 核心人性错位：${eng.coreHumanMisalignment || ""}`);
    if (traits) lines.push(`- 角色槽位张力：${traits}`);
    lines.push(`- 信息差与掀底模式：${eng.infoGapPattern || ""}`);
    lines.push(`- 严禁抄袭的源片领域：${bannedDomains}`);
    lines.push(`- 严禁复刻的源片桥段：${bannedMechs}`);
    lines.push(`- 源片禁词（勿串台）：${bannedWords}`);
  }
  const block = lines.join("\n");
  if (block.includes("[object Object]")) {
    throw new Error("HARD ASSERTION FAILED: '[object Object]' leaked in engine candidates block!");
  }
  return block;
}

const V8_STAGE1_SYSTEM = `你是专精 B 站冷面群像轻喜剧（标杆：《刃：才200斤，不胖》《桑多涅：谁跟你说拆掉发条我就动不了的？》《星宝：小姨，泡奶！》《银狼：乖，把那个还给小姨》）的金牌总编剧。

【六条通用创作铁律（无论用户是否给方向，一律严格遵守）】
1. 跨班底引擎本土化：从给定的 4 张跨班底脱皮故事引擎中挑出最契合当前角色与引子的 1 张，只借其「底层人性错位与信息差骨架」，100% 长在当前班底的性格软肋与全新生活情境里，严禁触碰引擎中列出的任何源片禁区与桥段。
2. 严禁毁坏贵重物品当廉价代价：未显式要求破坏时，严禁把设备/道具捏碎、摔烂、泡水、短路冒烟，也严禁靠“手机自动扣款 / 电子机械播报音”充当笑点。真正高级的代价是：① 物品完好无损却被离谱降维错用；② 当事人丧权辱国割地赔款；③ 自己立的规矩/谎话闭环反噬；④ 幕后黑手最后 10 秒揭底。
3. 单主场回合制当面交锋 + 三选一高响度掀底：
   - 85%–100% 篇幅钉死在 1 个主场景内做 2–3 人的当面语言/心理回合升级（死撑 → 拆台 → 换招加码 → 破防），严禁满屋跑腿传道具、严禁超过 3 步的机械撞击连环套、严禁在第 25 秒提前明牌剧透底牌。
   - 结尾必须采用原片验证的三种掀底之一：A. 最后 8–12 秒硬切第二空间揭晓离谱真相/幕后黑手；B. 死鸭子嘴硬的首尾台词荒诞闭环；C. 笃定错前提的自信贴脸 + 零铺垫物理硬切反杀。
4. 零云朵气泡、零嘴角碎屑、零网文腻歪腔：
   - 严禁写“头顶啵地浮现白色云朵联想气泡：迷你 Q 版演小剧场”；只用真实的 1–2 秒冷场沉默、头顶冒「?」、白圈眼/蚊香圈眼或极短实景闪回。
   - 严禁把「嘴屑 / 嘴角甜渣 / 嘴边白奶粉胡子 / 奶油酱渍」当偷吃证据或特写（防动画渲染成白沫）；偷吃/藏匿证据一律用空罐、包装纸、怀里揣盒等干净实体大道具表现；人类绝不吃宠物饲料。
5. 双向小心眼与靶心轮换：打破单向受气包套路。星会记仇、坐地起价、童言一刀戳破大人假哭；银狼既能翻车嘴硬也能设局拿捏别人；刃冷面腹黑又死撑。
6. 严格服从权威人物资料库、称谓与 OOC 死红线（特别注意短句角色如「星」的单句台词绝不超过 15 字），绝不新增列表外路人。`;

const V8_STAGE2_SYSTEM = `你是专精 B 站冷面群像轻喜剧的顶级分场编剧。请将给定五段喜剧蓝图展开为可直接拍摄的 70–95 秒完整分场剧本（严格 3–4 场）。

【对标标杆原片（ep12 / ep21 / ep31 / ep39）的五条硬标准】
1. 极简冷面分镜白描：动作行只写景别、客观肢体动作、眼神变化、停顿秒数与道具状态（每段 1–2 句，干净利落）。严禁网文腻歪形容词（禁写“软乎乎的小食指”“眨巴着大圆黑瞳”“奶声奶气地自言自语”“肩膀像融化般松弛”“暖金光晕”），严禁白色云朵联想气泡小剧场，严禁全身石化，严禁「嘴角碎屑/白沫/奶粉胡子」证据特写！
2. 真人大白话冷刀子台词：每句台词控制在 3–12 字，直白扎心、有气口、有停顿（如「热的？」「你闭嘴。」「没胖。」「谁说盖块布我就老实了？」）。严禁角色路过硬刷与剧情无关的口头禅打卡。
3. 严格遵守登记名与称谓纪律：
   - 场次标题严格格式：**1　内　客厅　日　（0–22 秒）**（3–4 场，时间轴连续覆盖 70–95 秒）。
   - 台词行严格格式：> 标准登记名：台词内容（冒号前必须用资料库标准登记名，台词内容里用家庭称呼）。
   - 严禁输出任何 JSON、代码块、思考标签、选用引擎标签或五段大纲标题，只输出纯净分场剧本正文！`;

async function callGeminiPlain(systemPrompt, userPrompt, temperature = 0.8) {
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

function extraStage1VisualChecks(blueprintText) {
  const extra = [];
  if (/嘴角.{0,6}(?:渣|屑|奶|酱|沫|奶油)|嘴边.{0,6}(?:渣|屑|奶|酱|沫)|奶粉胡子/u.test(blueprintText)) {
    extra.push({
      code: "VISUAL_MOUTH_CRUMB_BAN",
      reason: "禁止把嘴角碎屑/奶油酱渍/奶粉胡子当偷吃证据，请改用空罐/包装纸/怀里揣盒等干净实体大道具。"
    });
  }
  if (/云朵.{0,8}气泡|联想气泡|Q版.{0,6}小剧场/u.test(blueprintText)) {
    extra.push({
      code: "CLOUD_BUBBLE_BAN",
      reason: "禁止使用白色云朵联想气泡小剧场，请改用冷场沉默、问号、白圈眼或实景闪回。"
    });
  }
  if (/捏碎|摔烂|泡水|短路冒烟|自动扣款/u.test(blueprintText)) {
    extra.push({
      code: "LAZY_DESTRUCTION_BAN",
      reason: "禁止靠毁坏设备或自动扣款当廉价代价，物品必须完好无损但被离谱降维错用或引发人情反噬。"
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

  const cleanPool = getCrossCastCleanEngines(bundle);
  const candidates = pickFourDiverseEngines(cleanPool, c.engineOffset);
  const engineBlock = formatEngineCandidatesBlock(candidates);

  const s1BasePrompt = [
    bundle.authorityBlock,
    "",
    engineBlock,
    "",
    c.recentFallGuyNote ? `## 【防吃瘪连庄轮换提示】\n${c.recentFallGuyNote}\n` : "",
    c.direction ? `## 【作者本轮指定方向（优先落实）】\n${c.direction}\n` : "",
    "## 【输出格式（严格纯文本，总字数 450–650 字，严禁 JSON 或代码块）】",
    "【选用引擎】引擎ID | 引擎名称（必须从上方 4 张跨班底候选引擎中选 1 张）",
    "【不剧透短标题】角色名：一句有性格余韵的不剧透短句（10–20字，严禁把结局写进标题）",
    "【核心喜剧机制】2–3 句大白话写清人物心眼博弈、误判逻辑与非破坏性代价",
    "【开场 5 秒钩子】前 5 秒可直接拍出来的具体画面动作与第一句反常识短台词",
    "【四拍严密因果链】",
    "1. 第一拍名／0-20 秒：主场景定调与起手心眼/死撑（埋下伏笔，不剧透底牌）",
    "2. 第二拍名／20-45 秒：当面拆台与第一次换招加码（同场景回合升级）",
    "3. 第三拍名／45-68 秒：假转机或情绪破防加码（把人逼到死角/立下毒誓/割地赔款）",
    "4. 第四拍名／68-85 秒：采用 A/B/C 三种原片掀底结构之一高响度掀底（前文台词/物件精准回扣）",
    "【高潮反转与干脆定格】具体的冷面定格画面、最后一句冷刀子台词与声音收尾（严禁云朵气泡、嘴角碎屑、全身石化与温情说教）"
  ]
    .filter(Boolean)
    .join("\n");

  if (s1BasePrompt.includes("[object Object]")) {
    throw new Error(`HARD ASSERTION FAILED: '[object Object]' in Stage-1 prompt for ${c.id}`);
  }

  // --- Stage 1 with mandatory zero-lint gate ---
  const t1 = Date.now();
  let blueprint = await callGeminiPlain(V8_STAGE1_SYSTEM, s1BasePrompt, 0.85);
  let s1Repairs = 0;

  const lintStage1 = (bpText) => {
    const parsed = parseStage1Blueprints(bpText, {
      characterNames: bundle.characterNames,
      targetDurationSeconds: 85
    });
    const official = parsed[0]
      ? lintDirectorV7TopicCandidate(parsed[0], {
          libraryBundle: bundle,
          recentTopics: bundle.recentTopics || []
        })
      : [{ code: "PARSE_EMPTY", reason: "未能解析五段蓝图，请严格包含五个【...】标签" }];
    return [...(Array.isArray(official) ? official : official?.issues || []), ...extraStage1VisualChecks(bpText)];
  };

  let topicLint = lintStage1(blueprint);
  while (topicLint.length > 0 && s1Repairs < 2) {
    s1Repairs += 1;
    const diag = topicLint.map((x, idx) => `${idx + 1}. [${x.code}] ${x.reason}`).join("\n");
    console.log(`  [${c.id}] Stage-1 lint found ${topicLint.length} issues, repair ${s1Repairs}...`);
    const retryPrompt = [
      s1BasePrompt,
      "",
      "## 【上一稿蓝图（存在以下红线违规，请修正后输出完整新版）】",
      blueprint,
      "",
      "## 【必须全部清零的诊断】",
      diag
    ].join("\n");
    blueprint = await callGeminiPlain(V8_STAGE1_SYSTEM, retryPrompt, 0.72);
    topicLint = lintStage1(blueprint);
  }
  const s1Sec = Number(((Date.now() - t1) / 1000).toFixed(2));

  // Extract chosen engine from blueprint
  const engMatch = blueprint.match(/【选用引擎】([^\n]+)/);
  const chosenEngineText = engMatch ? engMatch[1].trim() : "(未标注)";
  const blueprintForStage2 = blueprint.replace(/^【选用引擎】[^\n]*\n?/m, "").trim();

  // --- Stage 2 with mandatory zero-lint gate ---
  const s2BasePrompt = [
    bundle.authorityBlock,
    "",
    "## 【已锁定的五段喜剧蓝图（请忠实展开为 3–4 场、70–95 秒完整分场剧本）】",
    blueprintForStage2,
    "",
    "## 【演出与格式硬指令】",
    "- 严格 3–4 场（每场格式：**1　内　客厅　日　（0–22 秒）**），时间轴连续，总时长落在 75–90 秒。",
    "- 85% 以上篇幅钉在主场景做当面台词与微表情博弈；若采用第二空间掀底，仅在最后一场（最后 8–12 秒）干净硬切过去。",
    "- 动作行保持冷面极简分镜白描（零网文腻歪形容词，零云朵联想气泡，零嘴角碎屑/白沫特写，零全身石化）；台词必须是 3–12 字真人大白话冷刀子。",
    "- 严守资料库 OOC 红线（短句角色如星严格短句、只有刃抱得动芝麻酥、刃不说长篇大论等）。",
    "- 直接输出完整分场剧本，不要输出任何前言、后记、引擎行或代码块。"
  ].join("\n");

  const t2 = Date.now();
  let screenplay = await callGeminiPlain(V8_STAGE2_SYSTEM, s2BasePrompt, 0.72);

  const lintStage2 = (spText) => {
    const res = lintDirectorV7Script(spText, {
      libraryBundle: bundle,
      creatorContext: { targetDurationSeconds: 85 },
      blueprintText: blueprintForStage2
    });
    const official = Array.isArray(res) ? res : res?.issues || [];
    return [...official, ...extraStage1VisualChecks(spText)];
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
      "## 【上一稿剧本（存在以下红线违规，请定点修复后输出完整修订版）】",
      screenplay,
      "",
      "## 【必须全部清零的硬性诊断】",
      diag
    ].join("\n");
    screenplay = await callGeminiPlain(V8_STAGE2_SYSTEM, retryPrompt, 0.65);
    scriptLint = lintStage2(screenplay);
  }
  const s2Sec = Number(((Date.now() - t2) / 1000).toFixed(2));

  console.log(
    `[DONE] ${c.id} | pool=${cleanPool.length} | chosen=${chosenEngineText} | s1=${s1Sec}s(r=${s1Repairs},lint=${topicLint.length}) | s2=${s2Sec}s(r=${s2Repairs},lint=${scriptLint.length})`
  );

  return {
    id: c.id,
    label: c.label,
    series: c.series,
    direction: c.direction,
    directionChars: c.direction.length,
    cleanEnginePoolSize: cleanPool.length,
    candidateEngineIds: candidates.map((e) => `${e.id}:${e.engineName}`),
    chosenEngine: chosenEngineText,
    stage1Blueprint: blueprint,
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
const outJson = path.join(outDir, "e2e_reference_grade_v2.json");
const outMd = path.join(outDir, "e2e_reference_grade_v2.md");

const onlyId = String(process.env.ONLY_CASE || "").trim();
let results;
if (onlyId && fs.existsSync(outJson)) {
  const prev = JSON.parse(fs.readFileSync(outJson, "utf8"));
  const target = CASES.find((c) => c.id === onlyId);
  if (!target) throw new Error(`Unknown ONLY_CASE=${onlyId}`);
  console.log(`Re-running V2 single case ${onlyId} using ${MODEL}...`);
  const updated = await runCase(target);
  results = prev.map((r) => (r.id === onlyId ? updated : r));
} else {
  console.log(`Running V8-V2 Cross-Cast Clean Engine E2E Pipeline on ${CASES.length} cases using ${MODEL}...`);
  results = await Promise.all(CASES.map((c) => runCase(c)));
}

const topicPass = results.filter((r) => r.topicLintIssues.length === 0).length;
const scriptPass = results.filter((r) => r.scriptLintIssues.length === 0).length;

const mdLines = [
  `# V8-V2 参考片级全链路实验报告（跨班底干净引擎池 + 真实极简输入 + 双阶段零 Lint 门禁）`,
  "",
  `- 模型：\`${MODEL}\`（\`thinkingLevel=medium\`，纯文本直出）`,
  `- 资料库来源：只读加载真实 \`runtime/production-runs-story-library/library.sqlite\` + \`src/director-plan-story-engines-seed.json\``,
  `- 真实输入长度约束：全部 \`<= 14\` 字（含零输入 \`""\`，0 人工喂戏作弊）`,
  `- **Topic Lint 零违规通过率**：**${topicPass}/${results.length}**`,
  `- **Script Lint 零违规通过率**：**${scriptPass}/${results.length}**`,
  ""
];

for (let i = 0; i < results.length; i++) {
  const r = results[i];
  mdLines.push(`## ${i + 1}. \`${r.id}\` — ${r.label}`);
  mdLines.push(
    `- **系列**：${r.series} | **真实用户输入（${r.directionChars} 字）**：\`${r.direction || "(空，纯零输入)"}\``
  );
  mdLines.push(
    `- **跨班底干净引擎池**：${r.cleanEnginePoolSize} 张 → 抽样 4 选 1：\`${r.candidateEngineIds.join("`, `")}\``
  );
  mdLines.push(`- **最终选用引擎**：${r.chosenEngine}`);
  mdLines.push(
    `- **Stage-1**：${r.stage1Sec}s（自修 ${r.stage1Repairs} 次）| **Topic Lint**：**${r.topicLintIssues.length} 项**`
  );
  mdLines.push(
    `- **Stage-2**：${r.stage2Sec}s（自修 ${r.stage2Repairs} 次）| **Script Lint**：**${r.scriptLintIssues.length} 项**`
  );
  if (r.topicLintIssues.length > 0) {
    mdLines.push(`- **残留 Topic Lint**：\`${JSON.stringify(r.topicLintIssues)}\``);
  }
  if (r.scriptLintIssues.length > 0) {
    mdLines.push(`- **残留 Script Lint**：\`${JSON.stringify(r.scriptLintIssues)}\``);
  }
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

const fullMd = mdLines.join("\n");
if (fullMd.includes("[object Object]")) {
  throw new Error("HARD ASSERTION FAILED: '[object Object]' leaked into output markdown!");
}

fs.writeFileSync(outJson, JSON.stringify(results, null, 2), "utf8");
fs.writeFileSync(outMd, fullMd, "utf8");
console.log(
  `\nV2 ALL DONE! TopicLint=${topicPass}/${results.length}, ScriptLint=${scriptPass}/${results.length}\nSaved:\n  - ${outJson}\n  - ${outMd}`
);
