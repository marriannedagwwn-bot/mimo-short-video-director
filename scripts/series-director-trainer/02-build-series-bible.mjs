#!/usr/bin/env node
import path from "node:path";
import {
  DEFAULT_OUT_DIR,
  callGeminiWithRetry,
  initRuntime,
  parseCliArgs,
  readJsonIfExists,
  writeJsonAtomic,
  writeTextAtomic
} from "./common.mjs";

const SYSTEM_PROMPT = `你是一位擅长提炼系列 IP 圣经与编剧方法论的资深剧作总监。
用户会给你同一系列多集视频的深度拉片结果。请跨集归纳这套作品真正独特的笑点机制、人物反差、对白口吻、节奏规律与格式规范，不要套用空泛通用编剧套话。
只输出一个合法 JSON 对象，不要 Markdown 代码块、开场白或结语。`;

function selectRepresentativeIndices(total, maxScripts = 14) {
  if (total <= maxScripts) return new Set(Array.from({ length: total }, (_, i) => i));
  const picked = new Set();
  for (let i = 0; i < maxScripts; i += 1) {
    picked.add(Math.min(total - 1, Math.floor((i + 0.5) * total / maxScripts)));
  }
  return picked;
}

function buildBiblePrompt(trainBreakdowns) {
  const fullScriptIndices = selectRepresentativeIndices(trainBreakdowns.length, 14);
  const summaries = trainBreakdowns.map((b, idx) => ({
    id: b.id,
    episodeTitle: b.episodeTitle,
    durationSeconds: b.durationSeconds,
    reverseEngineeredTopic: b.reverseEngineeredTopic,
    characters: b.characters,
    narrativeStructure: b.narrativeStructure,
    dialogueHighlights: b.dialogueHighlights,
    craftNotes: b.craftNotes,
    ...(fullScriptIndices.has(idx) ? { fullScript: b.fullScript } : {})
  }));

  return `下面提供本创作者 **${trainBreakdowns.length} 集训练集原片** 的逐片反推拆解（含全部 ${trainBreakdowns.length} 集的完整结构/人设/台词金句，以及其中 ${fullScriptIndices.size} 集跨不同角色班底的完整分场剧本；不包含任何验证集）。请你跨集交叉分析，提炼出一份 **将「通用喜剧编导语法」与「具体角色班底」解耦** 的 **系列风格圣经（Series Style Bible）**。

## 训练集拆解数据（共 ${trainBreakdowns.length} 集）
${JSON.stringify(summaries, null, 2)}

## 输出要求
1. **解耦通用编导语法与具体班底**：总结出跨越多套人物班底（例如崩铁星核猎手日常、原神挪德卡莱/愚人众日常）都成立的底层喜剧规律（钩子起势、误会接力、较真/拱火/冷吐槽分工、道具与动物催化、停顿与留白、反转收尾），并明确提醒**不要机械复用个别高频老梗**（如反复刷《五年高考三年模拟》、单手拎帽尖等）。
2. **覆盖全部常驻角色班底 + 原创角色迁移指南**：在 \`characterProfiles\` 中梳理各班底的核心角色；并在 \`originalCastTransferGuide\` 中给出当用户输入一套全新原创角色人设卡时，如何套用这套喜剧语法而不串戏的操作法则。
3. \`compactSystemPrompt\` 必须是 **160–280 个汉字** 的紧凑系统提示词（将用于后续 12B 模型 SFT 微调和推理时的唯一 system prompt）：**不要写死单一角色名**，而是定义「擅长高反差日常轻喜剧的专属编导」——严格服从用户给出的角色人设卡与选题、前 5 秒直接抛荒诞动作或反常识台词开局、中段通过信息差/错位/三段式升级推进、结尾干脆回收伏笔或反差定格、对白短促自然、严禁鸡汤说教、严格输出标准分场剧本格式（\`**场号　内/外　地点　时间　（起–止 秒）**\` + \`> 角色：台词\`）。

严格输出以下 JSON 结构：
{
  "seriesIdentity": {
    "title": "系列/编导品牌名称定位",
    "logline": "一句话概括这套编导风格的核心魅力",
    "coreAppeal": "观众为什么刷到会停下来看完",
    "toneAndPacing": "整体情绪基调与节奏特征",
    "episodeDurationRange": "常见单集时长与场次节奏"
  },
  "characterProfiles": [
    {
      "name": "角色名（所属班底）",
      "role": "群像中的固定定位",
      "personalityContrasts": "反差萌或喜剧冲突源头",
      "relationships": "与其他核心角色的典型互动关系",
      "speechRhythm": "说话节奏、句长、语气特点",
      "catchphrasesOrHabits": ["标志性动作/口癖/反应"],
      "oocRedLines": ["绝对不能写崩的红线"]
    }
  ],
  "originalCastTransferGuide": {
    "corePrinciple": "换用全新原创角色时如何保留编导神韵而不串戏",
    "roleSlotMapping": ["喜剧位置1（冷面较真/双标护短型）怎么接", "喜剧位置2（嘴欠拱火/现世报型）怎么接", "喜剧位置3（直球破局/萌系拆台或控场家长）怎么接"],
    "propAndGagFreshnessRule": "如何围绕新角色的职业/环境生成新道具梗，避免生搬《五三》等旧梗"
  },
  "topicAndHookFormulas": {
    "titlePattern": "剧集标题的典型起名法",
    "topicArchetypes": ["经验证有效的选题母题/误会类型"],
    "first5SecondsHooks": ["前 5 秒开场立住钩子的常见做法"]
  },
  "narrativeAndComedyMechanics": {
    "typicalBeatArc": "常见起承转合四拍结构",
    "escalationPatterns": ["中段如何一层层把小事闹大"],
    "comedyRolesAndDynamics": "装傻/较真/拱火/冷吐槽的分工与配合",
    "propAndPetCatalysts": "道具或宠物如何充当矛盾放大器",
    "twistAndEndingPayoff": "结尾反转与余韵收尾手法"
  },
  "dialogueRules": {
    "style": "对白核心风格要求",
    "pacingAndSilence": "短句、反问、冷场停顿的用法",
    "avoid": ["严禁出现的破坏氛围的写法"]
  },
  "scriptFormatSpec": {
    "sceneHeaderFormat": "**1　内　地点　日/夜　（0–18 秒）**",
    "actionLineRules": "动作与画面描写规范",
    "dialogueLineFormat": "> 角色：台词原话",
    "exampleSnippet": "一段符合规范的 4-6 行示范片段"
  },
  "antiPatterns": [
    "普通 AI 写这种题材时最容易犯、但本系列绝不出现的套路（含避免老梗复读）"
  ],
  "compactSystemPrompt": "160-280字的通用编导紧凑系统提示词（不写死特定角色名）"
}`;
}

function validateBible(bible) {
  if (!bible || typeof bible !== "object") return { ok: false, reason: "Bible is not an object" };
  if (!bible.seriesIdentity?.logline) return { ok: false, reason: "Missing seriesIdentity.logline" };
  if (!Array.isArray(bible.characterProfiles) || bible.characterProfiles.length < 2) {
    return { ok: false, reason: "characterProfiles must have >= 2 characters" };
  }
  const sys = String(bible.compactSystemPrompt || "").trim();
  if (sys.length < 80 || sys.length > 420) {
    return { ok: false, reason: `compactSystemPrompt length ${sys.length} out of range [80, 420]` };
  }
  return { ok: true };
}

export function renderBibleMarkdown(bible, trainIds = []) {
  const lines = [];
  lines.push(`# ${bible.seriesIdentity.title || "系列风格圣经（Layer A）"}`);
  lines.push("");
  lines.push(`> 提炼来源：仅基于训练集 ${trainIds.length} 支原片（${trainIds.join(", ")}），零验证集泄漏。`);
  lines.push("");
  lines.push("## 1. 系列定位");
  lines.push(`- **一句话定位**：${bible.seriesIdentity.logline}`);
  lines.push(`- **核心爽点/留存机制**：${bible.seriesIdentity.coreAppeal}`);
  lines.push(`- **基调与节奏**：${bible.seriesIdentity.toneAndPacing}`);
  lines.push(`- **单集时长与节奏**：${bible.seriesIdentity.episodeDurationRange}`);
  lines.push("");
  lines.push("## 2. 常驻角色小传与人设边界");
  for (const c of bible.characterProfiles || []) {
    lines.push(`### ${c.name}（${c.role}）`);
    lines.push(`- **反差魅力**：${c.personalityContrasts}`);
    lines.push(`- **人物关系**：${c.relationships}`);
    lines.push(`- **台词节奏**：${c.speechRhythm}`);
    lines.push(`- **标志反应/习惯**：${(c.catchphrasesOrHabits || []).join("；")}`);
    lines.push(`- **OOC 红线**：${(c.oocRedLines || []).join("；")}`);
    lines.push("");
  }
  lines.push("## 3. 选题与前 5 秒钩子公式");
  lines.push(`- **标题规律**：${bible.topicAndHookFormulas?.titlePattern || ""}`);
  lines.push("- **高频选题母题**：");
  for (const x of bible.topicAndHookFormulas?.topicArchetypes || []) lines.push(`  - ${x}`);
  lines.push("- **前 5 秒抓人开场**：");
  for (const x of bible.topicAndHookFormulas?.first5SecondsHooks || []) lines.push(`  - ${x}`);
  lines.push("");
  lines.push("## 4. 叙事与喜剧推进机制");
  lines.push(`- **标准起承转合**：${bible.narrativeAndComedyMechanics?.typicalBeatArc || ""}`);
  lines.push(`- **喜剧分工配合**：${bible.narrativeAndComedyMechanics?.comedyRolesAndDynamics || ""}`);
  lines.push(`- **道具与宠物放大器**：${bible.narrativeAndComedyMechanics?.propAndPetCatalysts || ""}`);
  lines.push(`- **结尾收束与抖包袱**：${bible.narrativeAndComedyMechanics?.twistAndEndingPayoff || ""}`);
  lines.push("- **升级手法**：");
  for (const x of bible.narrativeAndComedyMechanics?.escalationPatterns || []) lines.push(`  - ${x}`);
  lines.push("");
  lines.push("## 5. 对白与留白规范");
  lines.push(`- **风格**：${bible.dialogueRules?.style || ""}`);
  lines.push(`- **停顿与留白**：${bible.dialogueRules?.pacingAndSilence || ""}`);
  lines.push(`- **禁区**：${(bible.dialogueRules?.avoid || []).join("；")}`);
  lines.push("");
  lines.push("## 6. 标准分场剧本格式");
  lines.push(`- 场号行：\`${bible.scriptFormatSpec?.sceneHeaderFormat || ""}\``);
  lines.push(`- 动作行：${bible.scriptFormatSpec?.actionLineRules || ""}`);
  lines.push(`- 台词行：\`${bible.scriptFormatSpec?.dialogueLineFormat || ""}\``);
  lines.push("");
  lines.push("## 7. 严禁出现的普通 AI 套路（Anti-Patterns）");
  for (const a of bible.antiPatterns || []) lines.push(`- ${a}`);
  lines.push("");
  if (bible.originalCastTransferGuide) {
    lines.push("## 8. 原创角色与新 IP 迁移法则");
    lines.push(`- **核心原则**：${bible.originalCastTransferGuide.corePrinciple || ""}`);
    for (const s of bible.originalCastTransferGuide.roleSlotMapping || []) lines.push(`  - ${s}`);
    lines.push(`- **道具与新鲜感纪律**：${bible.originalCastTransferGuide.propAndGagFreshnessRule || ""}`);
    lines.push("");
  }
  lines.push("## 9. 紧凑系统提示词（用于 Gemma 4 12B SFT 与推理）");
  lines.push("```text");
  lines.push(bible.compactSystemPrompt);
  lines.push("```");
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2), {
    "out-dir": DEFAULT_OUT_DIR,
    model: "gemini-4-neon",
    "thinking-level": "high",
    force: false
  });
  const outDir = path.resolve(args["out-dir"]);
  const manifest = await readJsonIfExists(path.join(outDir, "manifest.json"));
  if (!manifest) throw new Error(`manifest.json not found in ${outDir}`);

  const trainVideos = manifest.videos.filter((v) => v.split === "train");
  const valVideoIds = new Set(manifest.videos.filter((v) => v.split === "val").map((v) => v.id));
  if (!trainVideos.length) throw new Error("No train videos in manifest.json");

  const bibleJsonPath = path.join(outDir, "series-bible.json");
  const bibleMdPath = path.join(outDir, "series-bible.md");
  if (!args.force) {
    const cached = await readJsonIfExists(bibleJsonPath);
    if (cached && validateBible(cached).ok) {
      await writeTextAtomic(bibleMdPath, renderBibleMarkdown(cached, trainVideos.map((v) => v.id)));
      console.log(`[Stage 2] SKIP — cached valid series-bible.json`);
      return;
    }
  }

  const trainBreakdowns = [];
  for (const v of trainVideos) {
    if (valVideoIds.has(v.id)) throw new Error(`Leakage guard triggered on ${v.id}`);
    const data = await readJsonIfExists(path.join(outDir, "breakdowns", `${v.id}.json`));
    if (!data) throw new Error(`Missing breakdown for train video ${v.id}`);
    trainBreakdowns.push(data);
  }

  console.log(`[Stage 2] Synthesizing Series Bible from ${trainBreakdowns.length} train breakdowns...`);
  const { gemini } = await initRuntime();
  const bible = await callGeminiWithRetry(
    gemini,
    {
      model: args.model,
      thinkingLevel: args["thinking-level"],
      maxCompletionTokens: 32768,
      systemPrompt: SYSTEM_PROMPT,
      prompt: buildBiblePrompt(trainBreakdowns)
    },
    validateBible,
    2
  );

  const enriched = {
    ...bible,
    sourceTrainIds: trainBreakdowns.map((b) => b.id),
    sourceValExcludedIds: [...valVideoIds],
    generatedAt: new Date().toISOString(),
    model: args.model
  };
  await writeJsonAtomic(bibleJsonPath, enriched);
  await writeTextAtomic(bibleMdPath, renderBibleMarkdown(enriched, enriched.sourceTrainIds));
  console.log(`[Stage 2] DONE -> ${bibleJsonPath} & ${bibleMdPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
