#!/usr/bin/env node
// 主题变体（剧本格式）写稿提示词新旧对比：只调用写剧本这一步。
//
// 冻结输入取自已经跑完 AI 导演的 Run（只读）：转写稿、已签发的角色边界（按生产同一口径投影成
// fullStoryCharacterFacts）、创作宇宙设定、候选数量与剧情时长目标；接触表用生产的 buildContactSheets
// 从参考视频现切（核对 Run 记录的 SHA-256）。请求形状与生产 createScriptVariants 相同：Claude Opus 5.5、
// effort xhigh、结构化输出 Schema、ensureReferenceRewriteContract 校验、最多 2 次调用、重试只发诊断。
// 旧写法 = 指定提交（--old-rev）里的 src/reference-rewrite-prompts.js，用 git show 取出来临时加载；
// 新写法 = 当前工作区。不建 Run、不写 Artifact。
//
// 用法：
//   node --use-env-proxy scripts/reference-rewrite-ab.mjs --env <.env 路径> --run <Run 目录> [--run <Run 目录> …] [选项]
// 选项：
//   --video-dir <dir>   参考视频所在目录（按 Run 记录的文件名找），默认 ~/Downloads/好看的视频
//   --samples <n>       每种写法跑几次，默认 1
//   --arms old,new      跑哪几种写法，默认两种
//   --old-rev <提交>    旧写法取自哪个提交，默认 8f5377c（2026-10-26 改写稿要求之前）
//   --concurrency <n>   同时进行的调用数，默认 4
//   --out <dir>         输出目录，默认 reports/reference-rewrite-method-ab-<日期>
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadEnv, getConfig } from "../src/config.js";
import { initializeSystemProxy } from "../src/system-proxy.js";
import { ClaudeClient } from "../src/claude-client.js";
import { ModelCallCoordinator } from "../src/model-call-coordinator.js";
import { referenceRewritePrompt, referenceRewriteRetryPrompt, REFERENCE_REWRITE_SYSTEM_PROMPT } from "../src/reference-rewrite-prompts.js";
import { ensureReferenceRewriteContract, referenceRewriteClaudeSchema, REFERENCE_REWRITE_MODEL_SCHEMA_NAME } from "../src/reference-rewrite.js";
import { buildContactSheets } from "../src/reference-rewrite-materials.js";
import { fullStoryCharacterFacts } from "../src/full-story-contract.js";
import { STORY_DURATION_MAX_SECONDS, STORY_DURATION_MIN_SECONDS } from "../public/story-duration.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OLD_REV = "8f5377c";
// 与生产默认相同（页面「主题变体」默认 Claude Opus 5.5、effort xhigh、上限 128000）。
const MODEL = "claude-opus-5-5";
const EFFORT = "xhigh";
const MAX_COMPLETION_TOKENS = 128000;
const DEFAULT_COUNT = 4;

async function loadOldPrompts(rev) {
  const source = execFileSync("git", ["show", `${rev}:src/reference-rewrite-prompts.js`], { cwd: projectRoot, encoding: "utf8" });
  const rewritten = source.replace(/from "\.\.\/([^"]+)"/gu, (_, file) => `from "${pathToFileURL(path.join(projectRoot, file)).href}"`);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reference-rewrite-old-prompts-"));
  const file = path.join(dir, "reference-rewrite-prompts.mjs");
  await fs.writeFile(file, rewritten);
  return import(pathToFileURL(file).href);
}

function parseArgs(argv) {
  const options = {
    env: "", runs: [], videoDir: path.join(os.homedir(), "Downloads", "好看的视频"), samples: 1,
    arms: ["old", "new"], oldRev: DEFAULT_OLD_REV, concurrency: 4, out: ""
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--env") { options.env = value; i += 1; }
    else if (key === "--run") { options.runs.push(value); i += 1; }
    else if (key === "--video-dir") { options.videoDir = value; i += 1; }
    else if (key === "--samples") { options.samples = Number(value); i += 1; }
    else if (key === "--arms") { options.arms = String(value || "").split(",").map((item) => item.trim()).filter(Boolean); i += 1; }
    else if (key === "--old-rev") { options.oldRev = value; i += 1; }
    else if (key === "--concurrency") { options.concurrency = Number(value); i += 1; }
    else if (key === "--out") { options.out = value; i += 1; }
    else throw new Error(`不认识的参数：${key}`);
  }
  if (!options.env || !options.runs.length) throw new Error("需要 --env 与至少一个 --run");
  if (!Number.isInteger(options.samples) || options.samples < 1) throw new Error("--samples 必须是正整数");
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1) throw new Error("--concurrency 必须是正整数");
  if (!options.arms.length || options.arms.some((arm) => !["old", "new"].includes(arm))) throw new Error("--arms 只能是 old、new");
  return options;
}

// 每个 artifactId 取 latest 那一版的内容（只读）。
async function latestArtifact(runDir, manifest, artifactId) {
  // manifest.latest 记的是这一版的文件名（如 sourceTranscript-r1），文件在 artifacts/<artifactId>/ 下。
  const stem = manifest.latest?.[artifactId];
  if (typeof stem !== "string" || !stem) throw new Error(`${runDir} 没有 ${artifactId}`);
  const file = path.join(runDir, "artifacts", artifactId.replaceAll(":", "-"), `${stem}.json`);
  const record = JSON.parse(await fs.readFile(file, "utf8"));
  return record.content ?? record;
}

async function loadRunInputs(runDir, videoDir) {
  const manifest = JSON.parse(await fs.readFile(path.join(runDir, "manifest.json"), "utf8"));
  const transcript = await latestArtifact(runDir, manifest, "sourceTranscript");
  const visualGuardrails = await latestArtifact(runDir, manifest, "visualGuardrails");
  // 剧本还没写完时按页面默认取篇数与时长目标（4 篇、与原片对齐），与生产 normalizeReferenceRewriteInput 同口径。
  const themeVariants = manifest.latest?.themeVariants ? await latestArtifact(runDir, manifest, "themeVariants") : null;
  const metadata = manifest.metadata || {};
  const videoName = metadata.sourceVideo?.name;
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "reference-rewrite-ab-"));
  const lifetimeFile = path.join(tmp, "manifest.json");
  await fs.writeFile(lifetimeFile, "{}");
  const sheets = await buildContactSheets({
    sourcePath: path.join(videoDir, videoName),
    expectedDigest: metadata.sourceVideoDigest,
    workRoot: path.join(tmp, "media-work"),
    lifetimeFile
  });
  await fs.rm(tmp, { recursive: true, force: true });
  const characterFacts = fullStoryCharacterFacts(visualGuardrails);
  const count = themeVariants?.variants?.length || DEFAULT_COUNT;
  const targetDurationSeconds = themeVariants?.materials?.targetDurationSeconds
    || Math.min(STORY_DURATION_MAX_SECONDS, Math.max(STORY_DURATION_MIN_SECONDS, Math.round(sheets.durationSeconds)));
  return {
    runDir,
    videoName,
    count,
    promptInput: {
      videoTitle: path.basename(videoName, path.extname(videoName)),
      durationSeconds: sheets.durationSeconds,
      contactSheets: sheets.layout,
      transcriptText: transcript.text,
      characterFacts,
      creatorProfile: { vertical: metadata.creatorProfile?.vertical || "", constraints: metadata.creatorProfile?.constraints || "" },
      count,
      targetDurationSeconds
    },
    frames: sheets.images,
    characterName: String(characterFacts.characterName || "").trim()
  };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  }));
  return results;
}

function markdown(result, job) {
  const lines = [`# ${job.label}`, "", `- 参考视频：${job.input.videoName}`, `- 写法：${job.arm === "old" ? `旧（${job.oldRev}）` : "新（工作区）"}，第 ${job.sample} 次`, ""];
  lines.push("## 原片拆解", "", result.original?.summary || "", "");
  for (const [index, variant] of (result.variants || []).entries()) {
    lines.push("---", "", `## V${index + 1}《${variant.title}》`, "", `**方向**：${variant.direction}`, "", `**概要**：${variant.summary}`, "", variant.script, "");
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  loadEnv(path.resolve(options.env));
  await initializeSystemProxy();
  const config = getConfig();
  if (!config.claude.enabled) throw new Error("Claude 没有配置，跑不了真实对比");
  const oldPrompts = options.arms.includes("old") ? await loadOldPrompts(options.oldRev) : null;
  const prompts = { new: { build: referenceRewritePrompt, retry: referenceRewriteRetryPrompt, system: REFERENCE_REWRITE_SYSTEM_PROMPT } };
  if (oldPrompts) prompts.old = { build: oldPrompts.referenceRewritePrompt, retry: oldPrompts.referenceRewriteRetryPrompt, system: oldPrompts.REFERENCE_REWRITE_SYSTEM_PROMPT };
  const day = new Date().toISOString().slice(0, 10);
  const out = path.resolve(options.out || path.join(projectRoot, "reports", `reference-rewrite-method-ab-${day}`));
  await fs.mkdir(out, { recursive: true });

  const inputs = [];
  for (const runDir of options.runs) inputs.push(await loadRunInputs(path.resolve(runDir), options.videoDir));
  for (const input of inputs) {
    if (oldPrompts && prompts.old.build(input.promptInput) === prompts.new.build(input.promptInput)) {
      throw new Error(`当前工作区与 ${options.oldRev} 的提示词相同，没有可比的`);
    }
  }

  const client = new ClaudeClient({ ...config.claude, model: MODEL, effort: EFFORT });
  const jobs = inputs.flatMap((input, videoIndex) => options.arms.flatMap((arm) => Array.from({ length: options.samples }, (_, i) => ({
    input, arm, sample: i + 1, oldRev: options.oldRev, label: `v${videoIndex + 1}-${arm}-${i + 1}`
  }))));
  console.log(`共 ${jobs.length} 次写稿：${jobs.map((job) => job.label).join("、")}`);

  const summary = await mapLimit(jobs, options.concurrency, async (job) => {
    const dir = path.join(out, job.label);
    await fs.mkdir(dir, { recursive: true });
    const prompt = prompts[job.arm].build(job.input.promptInput);
    const rejections = [];
    const attempts = [];
    const startedAt = Date.now();
    const coordinator = new ModelCallCoordinator();
    let result = null;
    let error = null;
    try {
      result = await coordinator.runJson({
        client,
        request: {
          prompt,
          systemPrompt: prompts[job.arm].system,
          frames: job.input.frames,
          model: MODEL,
          maxCompletionTokens: MAX_COMPLETION_TOKENS,
          effort: EFFORT,
          claudeResponseSchema: { name: REFERENCE_REWRITE_MODEL_SCHEMA_NAME, schema: referenceRewriteClaudeSchema() }
        },
        provider: "Claude",
        stage: "referenceRewrite",
        maxProviderCalls: 2,
        attemptObserver: async (attempt) => {
          attempts.push({ status: attempt.status, code: attempt.code, finishReason: attempt.finishReason, usage: attempt.usage, durationMs: attempt.durationMs });
        },
        retryTokenLimit: (value) => value,
        retryPrompt: ({ originalPrompt }) => {
          const last = rejections[rejections.length - 1];
          return last?.details?.length ? prompts[job.arm].retry({ originalPrompt, details: last.details, count: job.input.count }) : originalPrompt;
        },
        validate: (candidate) => {
          try {
            return ensureReferenceRewriteContract(candidate, { count: job.input.count, characterName: job.input.characterName });
          } catch (validationError) {
            rejections.push({ message: validationError.message, details: Array.isArray(validationError.details) ? validationError.details : [] });
            throw validationError;
          }
        }
      });
    } catch (caught) {
      error = { message: caught.message, code: caught.code || "" };
    }
    const meta = {
      label: job.label, video: job.input.videoName, arm: job.arm, sample: job.sample,
      promptRevision: job.arm === "old" ? options.oldRev : "worktree",
      model: MODEL, effort: EFFORT, seconds: Math.round((Date.now() - startedAt) / 100) / 10,
      providerCalls: attempts.length, rejections, attempts, error
    };
    await fs.writeFile(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
    if (result) {
      await fs.writeFile(path.join(dir, "output.json"), `${JSON.stringify(result, null, 2)}\n`);
      await fs.writeFile(path.join(dir, "output.md"), markdown(result, job));
    }
    console.log(`${job.label} ${result ? "完成" : `失败：${error?.message}`}（${meta.seconds} 秒，${attempts.length} 次调用）`);
    return { label: job.label, ok: Boolean(result), seconds: meta.seconds, providerCalls: attempts.length, rejected: rejections.length };
  });
  await fs.writeFile(path.join(out, "runs.json"), `${JSON.stringify({ oldRev: options.oldRev, runs: options.runs, summary }, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
