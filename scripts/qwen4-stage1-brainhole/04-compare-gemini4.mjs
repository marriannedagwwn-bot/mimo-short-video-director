#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { loadEnv, getConfig } from "../../src/config.js";

loadEnv(path.resolve("/Volumes/MacOS/mimo-short-video-director/.env"));
const config = getConfig();
const geminiCfg = config?.gemini;
if (!geminiCfg?.apiKey) {
  throw new Error("Missing GEMINI_API_KEY in .env");
}

const model = geminiCfg.model || "gemini-4-neon";
const evalPath = path.resolve("/Volumes/MacOS/mimo-short-video-director/reports/qwen4-stage1-brainhole/holdout_blind_eval_15.json");
const qwenPath = path.resolve("/Volumes/MacOS/mimo-short-video-director/reports/qwen4-stage1-brainhole/blind_eval_epoch3.json");
const outDir = path.resolve("/Volumes/MacOS/mimo-short-video-director/reports/qwen4-stage1-brainhole");

const evalItems = JSON.parse(fs.readFileSync(evalPath, "utf8"));
const qwenResults = JSON.parse(fs.readFileSync(qwenPath, "utf8"));
const qwenById = new Map(qwenResults.map((r) => [r.id, r]));

const targetItems = evalItems.slice(10);
console.log(`Running Gemini (${model}, text/plain, thinking=low) in parallel on ${targetItems.length} prompts...`);

async function callGeminiPlain(systemPrompt, userPrompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: 0.75,
      maxOutputTokens: 16384,
      thinkingConfig: { thinkingLevel: "low" }
    }
  };
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": geminiCfg.apiKey
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(120000)
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 400)}`);
  }
  const data = await resp.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("").trim();
  return text;
}

const results = await Promise.all(
  targetItems.map(async (item, i) => {
    const t0 = Date.now();
    const text = await callGeminiPlain(item.messages[0].content, item.messages[1].content);
    const elapsedSec = Number(((Date.now() - t0) / 1000).toFixed(2));
    const qwenRec = qwenById.get(item.id);
    console.log(`[${i + 1}/${targetItems.length}] ${item.id} done in ${elapsedSec}s (len=${text.length})`);
    return {
      id: item.id,
      series: item.series,
      trigger: item.trigger,
      geminiModel: model,
      geminiOutput: text,
      geminiSec: elapsedSec,
      qwenBaseOutput: qwenRec?.base_output || "",
      qwenBaseSec: qwenRec?.base_sec || 0
    };
  })
);

const mdLines = [
  `# Gemini (${model}) vs 原生 Qwen4-35B-A3B Base · 6 道新道具同题 PK`,
  "",
  `- 评测条件：100% 相同纯净人设卡与新道具引子（后 6 题：5 道 93 集未见新道具 + 1 道水冷主机压测题）`,
  `- Gemini 型号：\`${model}\`（\`thinkingLevel=low\`，纯文本直出）`,
  `- Qwen4 Base：未微调原生 \`Qwen/Qwen4-35B-A3B\`（\`enable_thinking=False\`）`,
  ""
];

for (let i = 0; i < results.length; i++) {
  const r = results[i];
  mdLines.push(`## ${i + 1}. \`${r.id}\`（${r.series}）`);
  mdLines.push(`- **输入引子**：${r.trigger}`);
  mdLines.push("");
  mdLines.push(`### Gemini (${r.geminiModel}, ${r.geminiSec}s)`);
  mdLines.push(r.geminiOutput);
  mdLines.push("");
  mdLines.push(`### 原生 Qwen4-35B-A3B Base (${r.qwenBaseSec}s)`);
  mdLines.push(r.qwenBaseOutput);
  mdLines.push("");
  mdLines.push("---");
  mdLines.push("");
}

const outJson = path.join(outDir, "gemini4_vs_qwen4base_6props.json");
const outMd = path.join(outDir, "gemini4_vs_qwen4base_6props.md");
fs.writeFileSync(outJson, JSON.stringify(results, null, 2), "utf8");
fs.writeFileSync(outMd, mdLines.join("\n"), "utf8");
console.log(`Saved:\n  - ${outJson}\n  - ${outMd}`);
