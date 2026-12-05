#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_OUT_DIR,
  callGeminiWithRetry,
  initRuntime,
  parseCliArgs,
  readJsonIfExists,
  seededShuffle,
  validateSceneScriptText,
  writeJsonAtomic,
  writeTextAtomic
} from "./common.mjs";

const TEACHER_SYSTEM = `你是本系列的专属金牌编剧。请严格遵守《系列风格圣经》的喜剧节奏、人设口吻和标准分场剧本格式。只输出合法 JSON 对象，不要 Markdown 代码块或多余说明。`;

const JUDGE_SYSTEM = `你是一位极其严苛的短视频剧作总监，负责对三份匿名候选剧本（Candidate A / B / C）进行盲评打分。
你必须严格依据《系列风格圣经》判断，严厉惩罚“普通 AI 腔、说教总结、OOC 人设崩塌、格式混乱、空洞无包袱”。
只输出合法 JSON 对象，不要 Markdown 代码块或多余文字。`;

async function runGeminiBibleBenchmark(gemini, evalPrompts, bibleMd, fewShots, outFile) {
  const existing = await readJsonIfExists(outFile);
  if (existing?.results?.length === evalPrompts.length) {
    console.log(`[Stage 5] Using cached eval_gemini_bible.json`);
    return existing;
  }

  const fewShotText = fewShots.map((b, i) => `### 真实参考范例 ${i + 1}：${b.episodeTitle}\n${b.fullScript}`).join("\n\n");
  const results = [];
  for (const item of evalPrompts) {
    console.log(`[Stage 5] Generating Gemini 4 + Layer A Bible script for ${item.evalId} (${item.title})...`);
    const t0 = Date.now();
    const res = await callGeminiWithRetry(
      gemini,
      {
        model: "gemini-4-argon",
        thinkingLevel: "high",
        maxCompletionTokens: 16384,
        systemPrompt: TEACHER_SYSTEM,
        prompt: `## 系列风格圣经（Layer A）
${bibleMd}

## 真实系列范例（仅参考风格与节奏，严禁照抄）
${fewShotText}

## 本次创作任务
${item.userPrompt}

请直接输出 JSON：
{
  "script": "**1　内　...**"
}`
      },
      (r) => validateSceneScriptText(r?.script, { minChars: 400, minScenes: 2, minDialogues: 4 }),
      2
    );
    const elapsed = Math.round((Date.now() - t0) / 100) / 10;
    results.push({
      evalId: item.evalId,
      kind: item.kind,
      title: item.title,
      output: res.script.trim(),
      elapsedSeconds: elapsed
    });
  }
  const payload = {
    model: "gemini-4-argon + Layer A Bible",
    stage: "gemini_bible",
    generatedAt: new Date().toISOString(),
    results
  };
  await writeJsonAtomic(outFile, payload);
  return payload;
}

async function runBlindJudge(gemini, evalPrompts, candidatesByModel, bibleMd, trainBreakdowns, cacheFile) {
  const existing = await readJsonIfExists(cacheFile);
  if (existing?.judgments?.length === evalPrompts.length) {
    console.log(`[Stage 5] Using cached blind-judge.json`);
    return existing;
  }

  const trainTitleList = trainBreakdowns.map((b) => `- ${b.episodeTitle}`).join("\n");
  const judgments = [];

  for (let i = 0; i < evalPrompts.length; i += 1) {
    const item = evalPrompts[i];
    const entries = [
      { key: "base", text: candidatesByModel.base.find((r) => r.evalId === item.evalId)?.output || "" },
      { key: "finetuned", text: candidatesByModel.finetuned.find((r) => r.evalId === item.evalId)?.output || "" },
      { key: "gemini_bible", text: candidatesByModel.gemini_bible.find((r) => r.evalId === item.evalId)?.output || "" }
    ];
    const shuffled = seededShuffle(entries, 100 + i * 17);
    const labels = ["A", "B", "C"];
    const labelMap = {};
    shuffled.forEach((entry, idx) => {
      labelMap[labels[idx]] = entry.key;
    });

    const refBlock = item.referenceScript
      ? `\n## 该选题对应真实视频原片的参考风格基线（仅作风格与人设质感对照；候选如与训练集雷同或死背应扣分，原创灵气应加分）\n${item.referenceScript}\n`
      : "";

    const prompt = `请对下面同一选题下的 3 份匿名候选剧本（Candidate A / B / C）进行严格盲评打分（每项 1–10 分整数）。

## 系列风格圣经摘要
${bibleMd}

## 已有训练集标题（若候选照抄已有桥段需在“原创性”扣分）
${trainTitleList}

## 本次选题要求
${item.userPrompt}
${refBlock}

## Candidate A
${shuffled[0].text || "（空输出）"}

## Candidate B
${shuffled[1].text || "（空输出）"}

## Candidate C
${shuffled[2].text || "（空输出）"}

## 评分维度（1–10 分）
1. styleFidelity：系列风格与人设还原度（像不像原班人马，有无 OOC）
2. comedyRhythm：喜剧节奏与反差包袱（前 5 秒钩子、中段升级、结尾抖包袱）
3. dialogueLiveliness：台词鲜活度与去 AI 味（短句口语、无说教总结）
4. formatCompliance：分场剧本格式规范度（\`**1　内/外　地点　时间　（秒数）**\` 与 \`> 角色：台词\`）
5. originality：原创性（未照抄训练集桥段，有合理新意）

严格输出 JSON：
{
  "scores": {
    "A": {"styleFidelity": 7, "comedyRhythm": 7, "dialogueLiveliness": 7, "formatCompliance": 8, "originality": 8, "comment": "简短犀利评价"},
    "B": {"styleFidelity": 7, "comedyRhythm": 7, "dialogueLiveliness": 7, "formatCompliance": 8, "originality": 8, "comment": "简短犀利评价"},
    "C": {"styleFidelity": 7, "comedyRhythm": 7, "dialogueLiveliness": 7, "formatCompliance": 8, "originality": 8, "comment": "简短犀利评价"}
  },
  "ranking": ["B", "C", "A"],
  "comparisonSummary": "一句话总结三者差距"
}`;

    console.log(`[Stage 5] Blind judging ${item.evalId} (${item.title})...`);
    const judged = await callGeminiWithRetry(
      gemini,
      {
        model: "gemini-4-neon",
        thinkingLevel: "high",
        maxCompletionTokens: 16384,
        systemPrompt: JUDGE_SYSTEM,
        prompt
      },
      (r) => {
        if (!r?.scores?.A || !r?.scores?.B || !r?.scores?.C) {
          return { ok: false, reason: "Missing A/B/C scores" };
        }
        return { ok: true };
      },
      2
    );

    const byModel = {};
    for (const lbl of labels) {
      const modelKey = labelMap[lbl];
      const s = judged.scores[lbl];
      const total = Number(s.styleFidelity) + Number(s.comedyRhythm) + Number(s.dialogueLiveliness) + Number(s.formatCompliance) + Number(s.originality);
      byModel[modelKey] = {
        ...s,
        total,
        avg: Math.round((total / 5) * 100) / 100,
        blindLabel: lbl
      };
    }

    judgments.push({
      evalId: item.evalId,
      kind: item.kind,
      title: item.title,
      labelMap,
      rankingByModel: (judged.ranking || []).map((lbl) => labelMap[lbl] || lbl),
      comparisonSummary: judged.comparisonSummary,
      byModel
    });
  }

  const output = { generatedAt: new Date().toISOString(), judgments };
  await writeJsonAtomic(cacheFile, output);
  return output;
}

function summarizeScores(judgments, candidatesByModel) {
  const models = ["base", "finetuned", "gemini_bible"];
  const dims = ["styleFidelity", "comedyRhythm", "dialogueLiveliness", "formatCompliance", "originality"];
  const summary = {};
  for (const m of models) {
    const rows = judgments.map((j) => j.byModel[m]);
    const avgDims = {};
    for (const d of dims) {
      avgDims[d] = Math.round((rows.reduce((acc, r) => acc + Number(r[d] || 0), 0) / rows.length) * 100) / 100;
    }
    const overall = Math.round((rows.reduce((acc, r) => acc + Number(r.avg || 0), 0) / rows.length) * 100) / 100;
    const formatChecks = (candidatesByModel[m] || []).map((c) => validateSceneScriptText(c.output, { minChars: 300, minScenes: 2, minDialogues: 3 }));
    const passCount = formatChecks.filter((f) => f.ok).length;
    const avgChars = Math.round(formatChecks.reduce((acc, f) => acc + f.length, 0) / Math.max(1, formatChecks.length));
    summary[m] = {
      ...avgDims,
      overall,
      formatPassRate: `${passCount}/${formatChecks.length}`,
      avgChars
    };
  }
  return summary;
}

function renderMarkdownReport({ manifest, stats, trainMetrics, evalPrompts, candidatesByModel, judgeData, summary }) {
  const modelLabels = {
    base: "Gemma 4 12B IT（基座零样本）",
    finetuned: "Gemma 4 12B LoRA（微调后）",
    gemini_bible: "Gemini 4 Argon + Layer A 圣经"
  };

  const lines = [];
  lines.push("# 系列专属编导模型试跑评测报告（2026-12-02）");
  lines.push("");
  lines.push("## 1. 试跑数据与训练配置概览");
  const valIdsStr = (stats.leakageCheck?.valSourceIds || []).map((id) => `\`${id}\``).join("、") || "无";
  lines.push(`- **原片总计**：${manifest.totalVideos} 支（${manifest.trainCount} 支训练集 + ${manifest.valCount} 支严格留出验证集 ${valIdsStr}）`);
  lines.push(`- **SFT 训练集**：${stats.trainTotal} 条（实片多任务锚点 + 老师蒸馏合成 + 差稿改写）`);
  lines.push(`- **留出验证集**：${stats.valTotal} 条（来自 ${manifest.valCount} 支未入训原片）；泄漏检查：**${stats.leakageCheck?.passed ? "通过（0 泄漏）" : "失败"}**`);
  lines.push(`- **任务配比**：${Object.entries(stats.byTaskType || {}).map(([k, v]) => `\`${k}\`: ${v}`).join("，")}`);
  lines.push(`- **训练硬件与精度**：${trainMetrics.gpu}（${trainMetrics.vram_gb} GB VRAM），方案 \`${trainMetrics.precision}\`，LoRA \`r=${trainMetrics.lora_r}, alpha=${trainMetrics.lora_alpha}\`，耗时 **${trainMetrics.train_seconds}s**`);
  lines.push("");

  lines.push("## 2. 训练与验证 Loss 曲线");
  lines.push("| Epoch | Step | Train Loss | Eval Loss |");
  lines.push("|---:|---:|---:|---:|");
  const evalRows = (trainMetrics.log_history || []).filter((e) => "eval_loss" in e);
  const trainRows = (trainMetrics.log_history || []).filter((e) => "loss" in e);
  for (const ev of evalRows) {
    const nearTrain = [...trainRows].reverse().find((t) => t.step <= ev.step);
    lines.push(`| ${Number(ev.epoch).toFixed(2)} | ${ev.step} | ${nearTrain ? Number(nearTrain.loss).toFixed(4) : "-"} | ${Number(ev.eval_loss).toFixed(4)} |`);
  }
  lines.push(`- **最终平均训练 Loss**：${Number(trainMetrics.final_train_loss).toFixed(4)}`);
  lines.push("");

  lines.push(`## 3. 盲评打分对比（${evalPrompts.length} 题均值，满分 10 分）`);
  lines.push("| 模型方案 | 系列风格/人设 | 喜剧节奏/包袱 | 台词去AI味 | 分场格式规范 | 原创性 | **综合均分** | 格式通过率 | 平均字数 |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const key of ["base", "finetuned", "gemini_bible"]) {
    const s = summary[key];
    lines.push(`| ${modelLabels[key]} | ${s.styleFidelity} | ${s.comedyRhythm} | ${s.dialogueLiveliness} | ${s.formatCompliance} | ${s.originality} | **${s.overall}** | ${s.formatPassRate} | ${s.avgChars} |`);
  }
  lines.push("");

  const delta = Math.round((summary.finetuned.overall - summary.base.overall) * 100) / 100;
  lines.push(`> **微调增益**：Gemma 4 12B 经本次 LoRA 微调后，综合均分从 **${summary.base.overall}** 提升至 **${summary.finetuned.overall}**（**${delta >= 0 ? "+" : ""}${delta}**），格式通过率从 ${summary.base.formatPassRate} 提升至 ${summary.finetuned.formatPassRate}。`);
  lines.push("");

  lines.push("## 4. 分题评分明细与完整剧本对照");
  for (const item of evalPrompts) {
    const j = judgeData.judgments.find((x) => x.evalId === item.evalId);
    const kindLabel = item.kind === "holdout"
      ? "留出原片选题"
      : item.kind === "unseen_original"
        ? "全新原创角色选题"
        : "全新未见选题";
    lines.push(`### ${item.evalId}（${kindLabel}）：${item.title}`);
    lines.push(`- **输入提示**：\n\`\`\`text\n${item.userPrompt}\n\`\`\``);
    if (j) {
      lines.push(`- **盲评排序**：${j.rankingByModel.map((k) => modelLabels[k] || k).join(" > ")}`);
      lines.push(`- **评委总结**：${j.comparisonSummary}`);
      lines.push("");
      lines.push("| 方案 | 风格 | 节奏 | 台词 | 格式 | 原创 | 均分 | 评语 |");
      lines.push("|---|---:|---:|---:|---:|---:|---:|---|");
      for (const key of ["base", "finetuned", "gemini_bible"]) {
        const sc = j.byModel[key];
        lines.push(`| ${modelLabels[key]} | ${sc.styleFidelity} | ${sc.comedyRhythm} | ${sc.dialogueLiveliness} | ${sc.formatCompliance} | ${sc.originality} | **${sc.avg}** | ${sc.comment} |`);
      }
    }
    lines.push("");

    for (const key of ["base", "finetuned", "gemini_bible"]) {
      const out = candidatesByModel[key].find((r) => r.evalId === item.evalId)?.output || "";
      lines.push(`<details><summary>展开查看：${modelLabels[key]} 生成稿（${out.length} 字）</summary>\n\n\`\`\`markdown\n${out}\n\`\`\`\n</details>\n`);
    }
    if (item.referenceScript) {
      lines.push(`<details><summary>展开查看：真实原片反推剧本参考（${item.referenceScript.length} 字）</summary>\n\n\`\`\`markdown\n${item.referenceScript}\n\`\`\`\n</details>\n`);
    }
  }

  lines.push("## 5. 扩量到 100+ 支正式训练的落地建议");
  lines.push("1. **真实样本替代蒸馏比例**：本次仅 7 支实片，靠 40+ 条教师蒸馏支撑泛化；当凑齐 100+ 支原片后，仅实片多任务锚点就有 350–450 条，可把蒸馏扩展到 1,000–1,500 条并加入 **DPO 偏好对齐**（拿普通 AI 稿做 rejected、实片/精修稿做 chosen），进一步拉开与通用基座的风格差距。");
  lines.push("2. **全自动端到端命令**：直接把 100+ 支视频放进目录后，按顺序运行 `01-extract-breakdowns.mjs` → `02-build-series-bible.mjs` → `03-build-dataset.mjs` → Colab A100 执行 `04-colab-train-gemma4.py` → `05-evaluate-and-report.mjs` 即可全流程断点续传跑完。");
  lines.push("3. **生产接入方式**：若对单集极高上限优先，继续用 Layer A 圣经 + 强模型；若要低成本本地/私有化跑量，则把本流水线产出的 Gemma 4 12B LoRA 挂载到推理服务作为专属草稿与改稿模型。");
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2), {
    "out-dir": DEFAULT_OUT_DIR
  });
  const outDir = path.resolve(args["out-dir"]);
  const datasetDir = path.join(outDir, "dataset");
  const resultsDir = path.join(outDir, "results");
  await fs.mkdir(resultsDir, { recursive: true });

  const manifest = await readJsonIfExists(path.join(outDir, "manifest.json"));
  const stats = await readJsonIfExists(path.join(datasetDir, "stats.json"));
  const evalPrompts = await readJsonIfExists(path.join(datasetDir, "eval_prompts.json"));
  const bibleMd = await fs.readFile(path.join(outDir, "series-bible.md"), "utf8");
  const evalBase = await readJsonIfExists(path.join(resultsDir, "eval_base.json"));
  const evalFinetuned = await readJsonIfExists(path.join(resultsDir, "eval_finetuned.json"));
  const trainMetrics = await readJsonIfExists(path.join(resultsDir, "train_metrics.json"));

  if (!manifest || !stats || !evalPrompts || !evalBase || !evalFinetuned || !trainMetrics) {
    throw new Error("Missing prerequisite files in dataset/ or results/");
  }

  const trainBreakdowns = [];
  for (const v of manifest.videos.filter((x) => x.split === "train")) {
    trainBreakdowns.push(await readJsonIfExists(path.join(outDir, "breakdowns", `${v.id}.json`)));
  }

  const { gemini } = await initRuntime();
  const evalGeminiBible = await runGeminiBibleBenchmark(
    gemini,
    evalPrompts,
    bibleMd,
    trainBreakdowns.slice(0, 3),
    path.join(resultsDir, "eval_gemini_bible.json")
  );

  const candidatesByModel = {
    base: evalBase.results,
    finetuned: evalFinetuned.results,
    gemini_bible: evalGeminiBible.results
  };

  const judgeData = await runBlindJudge(
    gemini,
    evalPrompts,
    candidatesByModel,
    bibleMd,
    trainBreakdowns,
    path.join(resultsDir, "blind-judge.json")
  );

  const summary = summarizeScores(judgeData.judgments, candidatesByModel);
  const reportObj = {
    generatedAt: new Date().toISOString(),
    stats,
    trainMetricsSummary: {
      gpu: trainMetrics.gpu,
      vram_gb: trainMetrics.vram_gb,
      precision: trainMetrics.precision,
      train_seconds: trainMetrics.train_seconds,
      final_train_loss: trainMetrics.final_train_loss
    },
    summary,
    judgments: judgeData.judgments
  };

  await writeJsonAtomic(path.join(resultsDir, "eval-comparison.json"), reportObj);
  const md = renderMarkdownReport({
    manifest,
    stats,
    trainMetrics,
    evalPrompts,
    candidatesByModel,
    judgeData,
    summary
  });
  await writeTextAtomic(path.join(resultsDir, "eval-comparison.md"), md);
  console.log(`[Stage 5] DONE -> ${path.join(resultsDir, "eval-comparison.md")}`);
  console.log(`[Stage 5] Summary scores:`, summary);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
