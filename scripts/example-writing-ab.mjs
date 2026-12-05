#!/usr/bin/env node
// 范例写稿对照（reports/example-writing-ab-2026-10-16/实验方案.md）的 B 组：
// 用冻结的范例包（原则、正例、改前改后、反例、两次调用的说明文字）让 MiMo 先写看片笔记、再写 3 篇剧情。
//
// - 原片材料只用 10-05 已落盘的 01-referenceAnalysis / 02-sourceScriptReconstruction（去掉 groundingSeal），
//   与 A 组（现有导演台）看到的是同一份；角色设定与 A 组逐字相同。
// - 写某支原片时，拿掉出自同一支原片的正例、改前改后和反例；拿掉结果必须等于范例包里的对照表。
// - 说明文字直接从范例包附录读，用户过目的就是实际发送的。
// - 只对传输失败和输出截断重试一次；内容审核拦截不重试。
// - 不建 Production Run、不写 Artifact，产物只落到 --out。
//
// 用法：
//   node --use-env-proxy scripts/example-writing-ab.mjs --prompts-only   # 只生成提示词，不调模型
//   node --use-env-proxy scripts/example-writing-ab.mjs                  # 跑 B 组
//   选项：--only 打枣,简历  --concurrency 4  --out <dir>
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv, getConfig } from "../src/config.js";
import { initializeSystemProxy } from "../src/system-proxy.js";
import { MimoClient, assertCompletionNotTruncated, assertCompletionNotContentFiltered } from "../src/mimo-client.js";
import { classifyAttemptError } from "../src/model-call-coordinator.js";
import { extractFixedCharacterName } from "../src/validation.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPERIMENT_DIR = path.join(projectRoot, "reports/example-writing-ab-2026-10-16");
const RUNS_DIR = path.join(process.env.HOME, "Downloads/视频及字幕/runs");
const PROFILE_FILE = path.join(projectRoot, "reports/story-compare-2026-10-05/director-profile.json");
const MODEL = "mimo-v2.6-pro";
const MAX_COMPLETION_TOKENS = 131072; // 与 10-05 时 variants / fullStory 阶段的 MiMo 上限相同
const SYSTEM_PROMPT = "你是一位给儿童动画短片写剧情的编剧。";

// 7 支测试原片：runs 目录名 → 范例包里用的短名
const VIDEOS = [
  { slug: "一份小时候的礼物", short: "一份小时候的礼物" },
  { slug: "元气满满的一天_咕咕嘎嘎_可爱到爆炸_治愈系_doro", short: "元气满满的一天" },
  { slug: "打枣", short: "打枣" },
  { slug: "捐衣服", short: "捐衣服" },
  { slug: "活泼嘎", short: "活泼嘎" },
  { slug: "特殊的留言", short: "特殊的留言" },
  { slug: "简历", short: "简历" }
];

// 范例包「同源范例对照表」，拿掉结果必须与它逐项相等
const EXPECTED_EXCLUSIONS = {
  简历: ["E2", "P3", "P4", "N4"],
  捐衣服: ["E5", "P1", "P2", "N1", "N2", "N3"],
  打枣: ["E6", "P6"],
  活泼嘎: ["E7", "P5"],
  特殊的留言: [],
  一份小时候的礼物: [],
  元气满满的一天: []
};

// 改前改后、反例原本是写给用户看的，交给模型时把称呼换成「用户」。只替换这几个确切短语，
// 不碰引文（P5 引文里有「你给我看一个」）。
const ADDRESS_REPLACEMENTS = [
  ["你的改写", "用户的改写"],
  ["你说", "用户说"],
  ["你看了生成的视频", "用户看了生成的视频"],
  ["你否定的", "用户否定的"]
];

function parseArgs(argv) {
  const options = { promptsOnly: false, only: null, concurrency: 4, out: EXPERIMENT_DIR };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--prompts-only") options.promptsOnly = true;
    else if (token === "--only") options.only = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (token === "--concurrency") options.concurrency = Math.max(1, Math.min(7, Number(argv[++i]) || 4));
    else if (token === "--out") options.out = path.resolve(argv[++i]);
    else throw new Error(`不支持的参数：${token}`);
  }
  return options;
}

// ---------- 范例包解析 ----------

function sectionBetween(text, startHeading, endPattern) {
  const start = text.indexOf(startHeading);
  if (start < 0) throw new Error(`范例包里找不到「${startHeading}」`);
  const rest = text.slice(start + startHeading.length);
  const end = rest.search(endPattern);
  return end < 0 ? rest : rest.slice(0, end);
}

function splitBlocks(section, idPattern) {
  const blocks = [];
  const lines = section.split("\n");
  let current = null;
  for (const line of lines) {
    const match = line.match(idPattern);
    if (match) {
      current = { id: match[1], heading: match[2].trim(), lines: [] };
      blocks.push(current);
    } else if (current) current.lines.push(line);
  }
  return blocks.map((block) => ({ ...block, text: block.lines.join("\n").trim() }));
}

function sourceOfHeading(heading) {
  const match = heading.match(/（([^（）]+)）$/);
  return match ? match[1].split("，")[0].trim() : null;
}

function stripHeadingSource(heading) {
  return heading.replace(/（[^（）]+）$/, "").trim();
}

function toModelAddress(text) {
  return ADDRESS_REPLACEMENTS.reduce((acc, [from, to]) => acc.split(from).join(to), text);
}

function unquote(blockquote) {
  return blockquote
    .split("\n")
    .filter((line) => line.startsWith(">"))
    .map((line) => line.replace(/^> ?/, ""))
    .join("\n")
    .trim();
}

export function parsePack(text) {
  const principlesSection = sectionBetween(text, "## 一、原则", /\n## /);
  const principles = principlesSection
    .split("\n")
    .map((line) => line.match(/^\| (G\d+) \| (.+?) \| .+ \|$/))
    .filter(Boolean)
    .map(([, id, body]) => ({ id, text: body.trim() }));
  if (principles.length !== 13) throw new Error(`原则应为 13 条，解析到 ${principles.length} 条`);

  const examples = splitBlocks(sectionBetween(text, "## 二、正例", /\n---\n/), /^### (E\d+) · (.+)$/).map((block) => {
    const meta = block.text.split("\n").filter((line) => line.startsWith("- "));
    const sourceLine = meta.find((line) => line.startsWith("- 参考原片："));
    if (!sourceLine) throw new Error(`${block.id} 缺少参考原片`);
    const source = sourceLine.replace("- 参考原片：", "").split("（")[0].trim();
    const body = block.text.split("\n").filter((line) => !line.startsWith("- ")).join("\n").trim();
    return { id: block.id, title: block.heading, source, body };
  });
  if (examples.length !== 8) throw new Error(`正例应为 8 篇，解析到 ${examples.length} 篇`);

  const pairs = splitBlocks(sectionBetween(text, "## 三、改前", /\n---\n/), /^### (P\d+) · (.+)$/).map((block) => ({
    id: block.id,
    title: stripHeadingSource(block.heading),
    source: sourceOfHeading(block.heading),
    body: toModelAddress(block.text)
  }));
  if (pairs.length !== 6) throw new Error(`改前改后应为 6 组，解析到 ${pairs.length} 组`);

  const negatives = splitBlocks(sectionBetween(text, "## 四、反例", /\n---\n/), /^### (N\d+) · (.+)$/).map((block) => ({
    id: block.id,
    title: stripHeadingSource(block.heading),
    source: sourceOfHeading(block.heading),
    body: toModelAddress(block.text)
  }));
  if (negatives.length !== 5) throw new Error(`反例应为 5 组，解析到 ${negatives.length} 组`);

  const call1 = unquote(sectionBetween(text, "### 第一次调用 · 看片笔记", /\n### /));
  const call2 = unquote(sectionBetween(text, "### 第二次调用 · 写稿", /\n$(?![\s\S])/));
  for (const [name, template, placeholders] of [
    ["第一次调用", call1, ["{场次还原}", "{参考分析}"]],
    ["第二次调用", call2, ["{角色设定}", "{看片笔记}", "{G1–G13}", "{正例，拿掉同源}", "{改前改后，拿掉同源}", "{反例，拿掉同源}", "{角色名}", "{秒}"]]
  ]) {
    for (const placeholder of placeholders) {
      if (!template.includes(placeholder)) throw new Error(`${name}的说明文字缺少占位符 ${placeholder}`);
    }
  }
  return { principles, examples, pairs, negatives, call1, call2 };
}

// ---------- 提示词 ----------

function stripSeal(value) {
  const { groundingSeal, ...rest } = value;
  return rest;
}

function fill(template, values, allowed = []) {
  let out = template;
  for (const [key, value] of Object.entries(values)) out = out.split(key).join(value);
  const leftover = out.match(/\{[^{}\n]{1,20}\}/g)?.filter((token) => !token.startsWith("{\"") && !allowed.includes(token)) || [];
  if (leftover.length) throw new Error(`提示词里还有没填的占位符：${leftover.join("、")}`);
  return out;
}

export function buildPrompts(pack, { video, analysis, reconstruction, profile, seconds }) {
  const excluded = [
    ...pack.examples.filter((item) => item.source === video.short).map((item) => item.id),
    ...pack.pairs.filter((item) => item.source === video.short).map((item) => item.id),
    ...pack.negatives.filter((item) => item.source === video.short).map((item) => item.id)
  ];
  const expected = EXPECTED_EXCLUSIONS[video.short];
  if (JSON.stringify(excluded) !== JSON.stringify(expected)) {
    throw new Error(`${video.short} 拿掉的范例 ${JSON.stringify(excluded)} 与对照表 ${JSON.stringify(expected)} 不一致`);
  }
  const keep = (item) => !excluded.includes(item.id);
  const characterName = extractFixedCharacterName(profile.fixedCharacter);
  if (!characterName) throw new Error("取不到固定角色名");

  const call1 = fill(pack.call1, {
    "{场次还原}": `【场次还原】\n${JSON.stringify(stripSeal(reconstruction), null, 2)}`,
    "{参考分析}": `【参考分析】\n${JSON.stringify(stripSeal(analysis), null, 2)}`
  });
  const call2Template = (notes) => fill(pack.call2, {
    "{角色设定}": [
      `固定角色：${profile.fixedCharacter}`,
      `赛道：${profile.vertical || "无"}`,
      `创作限制：${profile.constraints || "无"}`
    ].join("\n"),
    "{看片笔记}": notes,
    "{G1–G13}": pack.principles.map((item) => `${item.id}. ${item.text}`).join("\n"),
    "{正例，拿掉同源}": pack.examples.filter(keep).map((item) => `【范例 ${item.id} ${item.title}】\n\n${item.body}`).join("\n\n"),
    "{改前改后，拿掉同源}": pack.pairs.filter(keep).map((item) => `【${item.id} · ${item.title}】\n${item.body}`).join("\n\n"),
    "{反例，拿掉同源}": pack.negatives.filter(keep).map((item) => `【${item.id} · ${item.title}】\n${item.body}`).join("\n\n"),
    "{角色名}": characterName,
    "{秒}": String(seconds)
  }, notes === "{看片笔记}" ? ["{看片笔记}"] : []);
  return { excluded, characterName, call1, call2Template };
}

export function parseStories(content) {
  const parts = content.split(/^=== *稿 *(\d) *===\s*$/m);
  const stories = [];
  for (let i = 1; i < parts.length; i += 2) {
    const block = parts[i + 1] || "";
    const field = (name, next) => {
      const pattern = new RegExp(`^${name}[：:]\\s*([\\s\\S]*?)(?=^(?:${next.join("|")})[：:]|$(?![\\s\\S]))`, "m");
      return block.match(pattern)?.[1]?.trim() || "";
    };
    stories.push({
      index: Number(parts[i]),
      title: field("标题", ["方向", "正文", "趣味在于"]),
      direction: field("方向", ["正文", "趣味在于"]),
      body: field("正文", ["趣味在于"]),
      funPoint: field("趣味在于", ["\\uFFFF"])
    });
  }
  return stories;
}

// ---------- 调用 ----------

async function callOnce(client, prompt, log) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const started = Date.now();
    try {
      const completion = await client.requestCompletion({
        prompt,
        model: MODEL,
        maxCompletionTokens: MAX_COMPLETION_TOKENS,
        systemPrompt: SYSTEM_PROMPT
      });
      assertCompletionNotContentFiltered(completion, "MiMo");
      assertCompletionNotTruncated(completion, "MiMo");
      return { completion, attempts: attempt, seconds: Math.round((Date.now() - started) / 1000) };
    } catch (error) {
      lastError = error;
      const classified = classifyAttemptError(error);
      const retry = attempt === 1 && ["transport", "truncation"].includes(classified.category);
      log(`第 ${attempt} 次调用失败（${classified.category} ${classified.code}）：${classified.message}${retry ? "，重试一次" : ""}`);
      if (!retry) break;
    }
  }
  throw lastError;
}

async function runVideo({ client, pack, profile, video, out, promptsOnly }) {
  const log = (message) => process.stdout.write(`[${video.short}] ${message}\n`);
  const runDir = path.join(RUNS_DIR, video.slug);
  const readJson = async (name) => JSON.parse(await fs.readFile(path.join(runDir, name), "utf8"));
  const [input, analysis, reconstruction] = await Promise.all([
    readJson("00-input.json"), readJson("01-referenceAnalysis.json"), readJson("02-sourceScriptReconstruction.json")
  ]);
  const seconds = Math.round(input.sourceVideo.duration);
  const prompts = buildPrompts(pack, { video, analysis, reconstruction, profile, seconds });

  const promptDir = path.join(out, "prompts", video.slug);
  await fs.mkdir(promptDir, { recursive: true });
  await fs.writeFile(path.join(promptDir, "call1.txt"), prompts.call1);
  await fs.writeFile(path.join(promptDir, "call2-template.txt"), prompts.call2Template("{看片笔记}"));
  await fs.writeFile(path.join(promptDir, "meta.json"), JSON.stringify({
    video: video.short, slug: video.slug, seconds, characterName: prompts.characterName, excluded: prompts.excluded,
    call1Chars: prompts.call1.length, call2TemplateChars: prompts.call2Template("{看片笔记}").length
  }, null, 2));
  if (promptsOnly) {
    log(`提示词已写出：拿掉 ${prompts.excluded.join("、") || "无"}；call1 ${prompts.call1.length} 字，call2 模板 ${prompts.call2Template("").length} 字`);
    return { video: video.short, promptsOnly: true };
  }

  const armDir = path.join(out, "B", video.slug);
  await fs.mkdir(armDir, { recursive: true });
  const existing = await fs.readFile(path.join(armDir, "result.json"), "utf8").catch(() => null);
  if (existing) {
    log("已有结果，跳过");
    return JSON.parse(existing);
  }

  // 写稿那一步失败后重跑时沿用已有的看片笔记，只重做写稿，免得换掉笔记。
  const notesFile = path.join(armDir, "01-notes.md");
  const firstFile = path.join(armDir, "01-call.json");
  let first = null;
  let notes = await fs.readFile(notesFile, "utf8").catch(() => null);
  if (notes) {
    first = JSON.parse(await fs.readFile(firstFile, "utf8").catch(() => "null"));
    log("沿用已有的看片笔记");
  } else {
    log("第一次调用：看片笔记");
    const call = await callOnce(client, prompts.call1, log);
    notes = call.completion.content.trim();
    first = { attempts: call.attempts, seconds: call.seconds, finishReason: call.completion.finishReason, requestId: call.completion.requestId, usage: call.completion.usage };
    await fs.writeFile(notesFile, notes);
    await fs.writeFile(firstFile, JSON.stringify(first, null, 2));
    log(`看片笔记完成 ${call.seconds}s`);
  }

  const call2 = prompts.call2Template(notes);
  await fs.writeFile(path.join(armDir, "call2.txt"), call2);
  log("第二次调用：写稿");
  const second = await callOnce(client, call2, log);
  const raw = second.completion.content;
  await fs.writeFile(path.join(armDir, "02-stories-raw.md"), raw);
  const stories = parseStories(raw);
  log(`写稿完成 ${second.seconds}s，解析出 ${stories.length} 篇`);

  const result = {
    video: video.short,
    slug: video.slug,
    seconds,
    model: MODEL,
    excluded: prompts.excluded,
    calls: [
      first,
      { attempts: second.attempts, seconds: second.seconds, finishReason: second.completion.finishReason, requestId: second.completion.requestId, usage: second.completion.usage }
    ],
    parsedStories: stories.length,
    stories
  };
  await fs.writeFile(path.join(armDir, "result.json"), JSON.stringify(result, null, 2));
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const packText = await fs.readFile(path.join(EXPERIMENT_DIR, "范例包.md"), "utf8");
  const pack = parsePack(packText);
  const profile = JSON.parse(await fs.readFile(PROFILE_FILE, "utf8"));
  const videos = options.only ? VIDEOS.filter((video) => options.only.includes(video.short) || options.only.includes(video.slug)) : VIDEOS;
  if (!videos.length) throw new Error("--only 没有匹配到原片");

  let client = null;
  if (!options.promptsOnly) {
    loadEnv(path.join(projectRoot, ".env"));
    await initializeSystemProxy();
    const config = getConfig();
    if (!config.mimo.enabled) throw new Error("MiMo 未配置");
    // 输出纯文本：关掉 JSON 模式，否则请求会带 response_format: json_object。思考开关沿用 .env（与 10-05 相同）。
    client = new MimoClient({ ...config.mimo, jsonMode: false });
    process.stdout.write(`MiMo ${MODEL}，思考=${config.mimo.thinking}，上限 ${MAX_COMPLETION_TOKENS}\n`);
  }

  const queue = [...videos];
  const results = [];
  const failures = [];
  await Promise.all(Array.from({ length: Math.min(options.concurrency, queue.length) }, async () => {
    while (queue.length) {
      const video = queue.shift();
      try {
        results.push(await runVideo({ client, pack, profile, video, out: options.out, promptsOnly: options.promptsOnly }));
      } catch (error) {
        failures.push({ video: video.short, message: error.message, code: error.code || null });
        process.stdout.write(`[${video.short}] 失败：${error.message}\n`);
      }
    }
  }));
  process.stdout.write(`完成 ${results.length} 支，失败 ${failures.length} 支${failures.length ? `：${failures.map((f) => f.video).join("、")}` : ""}\n`);
  if (failures.length) {
    await fs.writeFile(path.join(options.out, "B-failures.json"), JSON.stringify(failures, null, 2)).catch(() => {});
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}
