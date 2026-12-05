#!/usr/bin/env node
// 范例写稿对照的盲评工具（reports/example-writing-ab-2026-10-16/实验方案.md）。不调模型，只做文件整理：
//
//   collect                 收齐 A（10-05 导演台）、B（MiMo 范例写稿）、C（Claude 参照）和两篇天花板参照 → stories.json
//   assign  --round N       为第 N 轮打乱编号、分成 3 个匿名化批次；编号对照表单独存放，评委与匿名化员不读它
//   pools   --round N       匿名化完成后，按原片拼评委材料（原片概要 + 池内打乱的动作清单）
//   copycheck               B、C 每篇与全部范例的最长逐字重合（归一化去标点空白）
//   reader                  用户盲读包：礼物、元气、打枣，每支 A 3 + B 3（第 1 轮匿名化文本）
//   score                   汇总两轮评分，按事前登记的通过线判定
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePack } from "./example-writing-ab.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.join(projectRoot, "reports/example-writing-ab-2026-10-16");
const RUNS_DIR = path.join(process.env.HOME, "Downloads/视频及字幕/runs");
const COMPARE_DIR = path.join(projectRoot, "reports/story-compare-2026-10-05");
const VIDEOS = [
  { slug: "一份小时候的礼物", short: "一份小时候的礼物" },
  { slug: "元气满满的一天_咕咕嘎嘎_可爱到爆炸_治愈系_doro", short: "元气满满的一天" },
  { slug: "打枣", short: "打枣" },
  { slug: "捐衣服", short: "捐衣服" },
  { slug: "活泼嘎", short: "活泼嘎" },
  { slug: "特殊的留言", short: "特殊的留言" },
  { slug: "简历", short: "简历" }
];
const ANCHORS = { 简历: "E2", 捐衣服: "E5" };
// 礼物的 B 组被内容审核拦下两次，按用户决定缺这支（实验方案改动记录）；盲读改用特殊的留言。
const READER_VIDEOS = ["元气满满的一天", "打枣", "特殊的留言"];
const EXPECTED_MISSING = ["B/一份小时候的礼物"];
const POOL_LABELS = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const SEEDS = { 1: 20261016, 2: 20261017 };
const BATCHES_PER_ROUND = 3;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const readJson = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const writeJson = (file, value) => fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, JSON.stringify(value, null, 2)));

function fullStoryText(story) {
  return story.sceneScript.map((scene) => {
    const lines = [`【场景：${scene.location}】`, scene.visibleAction];
    for (const item of scene.dialogue || []) lines.push(`${item.speaker}：「${item.line}」`);
    if (scene.shotAndSound) lines.push(`（声音与镜头：${scene.shotAndSound}）`);
    return lines.join("\n");
  }).join("\n\n");
}

function parseStoriesRaw(content) {
  const parts = content.split(/^=== *稿 *(\d) *===\s*$/m);
  const stories = [];
  for (let i = 1; i < parts.length; i += 2) {
    const block = parts[i + 1] || "";
    const body = block.match(/^正文[：:]\s*([\s\S]*?)(?=^趣味在于[：:]|$(?![\s\S]))/m)?.[1]?.trim() || "";
    const title = block.match(/^标题[：:]\s*(.*)$/m)?.[1]?.trim() || "";
    stories.push({ index: Number(parts[i]), title, body });
  }
  return stories;
}

async function collect() {
  const pack = parsePack(await fs.readFile(path.join(DIR, "范例包.md"), "utf8"));
  const stories = [];
  const problems = [];
  for (const video of VIDEOS) {
    for (const id of ["V1", "V2", "V3"]) {
      const story = await readJson(path.join(RUNS_DIR, video.slug, `07-fullStory-${id}.json`));
      stories.push({ key: `A/${video.short}/${id}`, arm: "A", video: video.short, title: story.title, text: fullStoryText(story) });
    }
    for (const arm of ["B", "C"]) {
      const raw = await fs.readFile(path.join(DIR, arm, video.slug, "02-stories-raw.md"), "utf8").catch(() => null);
      if (!raw) {
        if (!EXPECTED_MISSING.includes(`${arm}/${video.short}`)) problems.push(`${arm}/${video.short} 没有稿子`);
        continue;
      }
      const parsed = parseStoriesRaw(raw);
      if (parsed.length !== 3 || parsed.some((item) => !item.body)) problems.push(`${arm}/${video.short} 解析出 ${parsed.length} 篇或有空正文`);
      for (const item of parsed) {
        stories.push({ key: `${arm}/${video.short}/${item.index}`, arm, video: video.short, title: item.title, text: item.body });
      }
    }
    if (ANCHORS[video.short]) {
      const anchor = pack.examples.find((item) => item.id === ANCHORS[video.short]);
      stories.push({ key: `ANCHOR/${video.short}/${anchor.id}`, arm: "ANCHOR", video: video.short, title: anchor.title, text: anchor.body });
    }
  }
  const summaries = {};
  for (const file of ["compare-results.json", "compare-results-supplement.json"]) {
    const data = await readJson(path.join(COMPARE_DIR, file));
    for (const item of data.judged) {
      const short = VIDEOS.find((video) => video.slug === item.slug)?.short;
      const summary = item.judged.sourceSummary;
      if (short && (!summaries[short] || summary.length > summaries[short].length)) summaries[short] = summary;
    }
  }
  for (const video of VIDEOS) if (!summaries[video.short]) problems.push(`${video.short} 没有原片概要`);
  await writeJson(path.join(DIR, "blind/stories.json"), { stories, summaries });
  console.log(JSON.stringify({ stories: stories.length, byArm: countBy(stories, "arm"), problems }, null, 2));
  if (problems.length) process.exitCode = 1;
}

function countBy(items, field) {
  return items.reduce((acc, item) => ({ ...acc, [item[field]]: (acc[item[field]] || 0) + 1 }), {});
}

async function assign(round) {
  const { stories } = await readJson(path.join(DIR, "blind/stories.json"));
  const random = rng(SEEDS[round]);
  const shuffled = shuffle(stories, random);
  const key = {};
  const batches = Array.from({ length: BATCHES_PER_ROUND }, () => []);
  shuffled.forEach((story, index) => {
    const id = `R${round}-${String(index + 1).padStart(3, "0")}`;
    key[id] = story.key;
    batches[index % BATCHES_PER_ROUND].push({ id, text: story.text });
  });
  const roundDir = path.join(DIR, `blind/round-${round}`);
  await writeJson(path.join(DIR, `blind/keys/round-${round}.json`), key);
  for (const [index, batch] of batches.entries()) {
    await writeJson(path.join(roundDir, `normalize-in-${index + 1}.json`), batch);
  }
  console.log(`第 ${round} 轮：${shuffled.length} 篇，分 ${BATCHES_PER_ROUND} 批（${batches.map((b) => b.length).join("/")}）`);
}

async function pools(round) {
  const { stories, summaries } = await readJson(path.join(DIR, "blind/stories.json"));
  const key = await readJson(path.join(DIR, `blind/keys/round-${round}.json`));
  const roundDir = path.join(DIR, `blind/round-${round}`);
  const normalized = {};
  for (let index = 1; index <= BATCHES_PER_ROUND; index += 1) {
    for (const item of await readJson(path.join(roundDir, `normalize-out-${index}.json`))) normalized[item.id] = item.beats;
  }
  const missing = Object.keys(key).filter((id) => !Array.isArray(normalized[id]) || !normalized[id].length);
  if (missing.length) throw new Error(`匿名化缺少：${missing.join("、")}`);
  const random = rng(SEEDS[round] + 7);
  const byKey = Object.fromEntries(Object.entries(key).map(([id, storyKey]) => [storyKey, id]));
  const poolKey = {};
  const sections = [];
  for (const video of shuffle(VIDEOS, random)) {
    const members = shuffle(stories.filter((story) => story.video === video.short), random);
    const labelled = members.map((story, index) => ({ label: POOL_LABELS[index], id: byKey[story.key] }));
    poolKey[video.short] = Object.fromEntries(labelled.map(({ label, id }) => [label, id]));
    sections.push([
      `## 原片：${video.short}`,
      "",
      `原片概要：${summaries[video.short]}`,
      "",
      ...labelled.flatMap(({ label, id }) => [`### ${label}`, "", ...normalized[id].map((beat, index) => `${index + 1}. ${beat}`), ""])
    ].join("\n"));
  }
  await writeJson(path.join(DIR, `blind/keys/round-${round}-pools.json`), poolKey);
  await fs.writeFile(path.join(roundDir, "judge-input.md"), sections.join("\n\n---\n\n"));
  console.log(`第 ${round} 轮评委材料：${sections.length} 个池子`);
}

function normalizeForOverlap(text) {
  return text.replace(/[\s\p{P}\p{S}]/gu, "");
}

function longestCommonRun(a, b) {
  let best = { length: 0, text: "" };
  const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = 0;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = prev[j];
      prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0;
      if (prev[j] > best.length) best = { length: prev[j], text: a.slice(i - prev[j], i) };
      diag = temp;
    }
  }
  return best;
}

async function copycheck() {
  const pack = parsePack(await fs.readFile(path.join(DIR, "范例包.md"), "utf8"));
  const { stories } = await readJson(path.join(DIR, "blind/stories.json"));
  const references = [
    ...pack.examples.map((item) => ({ id: item.id, text: item.body })),
    ...pack.pairs.map((item) => ({ id: item.id, text: item.body })),
    ...pack.negatives.map((item) => ({ id: item.id, text: item.body }))
  ].map((item) => ({ ...item, norm: normalizeForOverlap(item.text) }));
  const rows = [];
  for (const story of stories.filter((item) => ["A", "B", "C"].includes(item.arm))) {
    const norm = normalizeForOverlap(story.text);
    let best = { length: 0, text: "", ref: "" };
    for (const ref of references) {
      const run = longestCommonRun(norm, ref.norm);
      if (run.length > best.length) best = { ...run, ref: ref.id };
    }
    rows.push({
      key: story.key,
      longestRun: best.length,
      runText: best.text,
      ref: best.ref,
      frog: /青蛙|呱/.test(story.text)
    });
  }
  await writeJson(path.join(DIR, "blind/copycheck.json"), rows);
  for (const arm of ["A", "B", "C"]) {
    const armRows = rows.filter((row) => row.key.startsWith(`${arm}/`));
    const runs = armRows.map((row) => row.longestRun).sort((x, y) => x - y);
    console.log(`${arm}：最长逐字重合 中位 ${runs[Math.floor(runs.length / 2)]}，最大 ${runs.at(-1)}；≥15 字 ${armRows.filter((row) => row.longestRun >= 15).length} 篇；写了青蛙/呱 ${armRows.filter((row) => row.frog).length} 篇`);
  }
}

// 换皮判断的评委材料：B、C 原文（用第 1 轮编号，不露组别）+ 全部 8 篇正例
async function copyInput() {
  const pack = parsePack(await fs.readFile(path.join(DIR, "范例包.md"), "utf8"));
  const { stories } = await readJson(path.join(DIR, "blind/stories.json"));
  const key = await readJson(path.join(DIR, "blind/keys/round-1.json"));
  const byKey = Object.fromEntries(Object.entries(key).map(([id, storyKey]) => [storyKey, id]));
  const candidates = shuffle(stories.filter((story) => ["B", "C"].includes(story.arm)), rng(SEEDS[1] + 3));
  const body = [
    "# 范例（8 篇）",
    ...pack.examples.map((item) => `## 范例 ${item.id} ${item.title}\n\n${item.body}`),
    "# 待判断的稿子",
    ...candidates.map((story) => `## ${byKey[story.key]}\n\n${story.text}`)
  ].join("\n\n");
  await fs.writeFile(path.join(DIR, "blind/copycheck-input.md"), body);
  console.log(`换皮判断材料：${candidates.length} 篇`);
}

async function reader() {
  const { stories, summaries } = await readJson(path.join(DIR, "blind/stories.json"));
  const key = await readJson(path.join(DIR, "blind/keys/round-1.json"));
  const normalized = {};
  for (let index = 1; index <= BATCHES_PER_ROUND; index += 1) {
    for (const item of await readJson(path.join(DIR, "blind/round-1", `normalize-out-${index}.json`))) normalized[item.id] = item.beats;
  }
  const byKey = Object.fromEntries(Object.entries(key).map(([id, storyKey]) => [storyKey, id]));
  const random = rng(SEEDS[1] + 99);
  const readerKey = {};
  const sections = [];
  for (const short of READER_VIDEOS) {
    const members = shuffle(stories.filter((story) => story.video === short && ["A", "B"].includes(story.arm)), random);
    readerKey[short] = {};
    sections.push(`## ${short}\n\n原片概要：${summaries[short]}\n`);
    members.forEach((story, index) => {
      const label = POOL_LABELS[index];
      readerKey[short][label] = story.key;
      sections.push(`### ${short} · ${label}\n\n${normalized[byKey[story.key]].map((beat, i) => `${i + 1}. ${beat}`).join("\n")}\n`);
    });
  }
  await writeJson(path.join(DIR, "blind/keys/reader.json"), readerKey);
  return sections.join("\n");
}

const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : NaN);
const round2 = (value) => Math.round(value * 100) / 100;
const CRITERIA = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"];

// 评委文件：blind/round-N/judge-J.json = {pools: {原片: {ratings: [{label, c1..c9, overall, oneLine}], ranking: [label]}}}
async function score() {
  const rows = [];
  for (const round of [1, 2]) {
    const key = await readJson(path.join(DIR, `blind/keys/round-${round}.json`));
    const poolKey = await readJson(path.join(DIR, `blind/keys/round-${round}-pools.json`));
    for (const judge of [1, 2]) {
      const file = path.join(DIR, `blind/round-${round}/judge-${judge}.json`);
      const data = await readJson(file);
      for (const [video, labels] of Object.entries(poolKey)) {
        const pool = data.pools?.[video];
        if (!pool) throw new Error(`${file} 缺少池子 ${video}`);
        for (const [label, id] of Object.entries(labels)) {
          const rating = pool.ratings.find((item) => item.label === label);
          if (!rating) throw new Error(`${file} ${video} 缺少 ${label}`);
          const storyKey = key[id];
          const rank = pool.ranking.indexOf(label) + 1;
          rows.push({ round, judge, video, label, storyKey, arm: storyKey.split("/")[0], overall: Number(rating.overall), rank, ...Object.fromEntries(CRITERIA.map((c) => [c, Number(rating[c])])), oneLine: rating.oneLine });
        }
      }
    }
  }
  const videos = VIDEOS.map((video) => video.short);
  const bVideos = videos.filter((video) => rows.some((row) => row.video === video && row.arm === "B"));
  const armMean = (filter, field = "overall") => round2(mean(rows.filter(filter).map((row) => row[field])));
  const perRound = [1, 2].map((round) => {
    const perVideo = Object.fromEntries(videos.map((video) => [video, Object.fromEntries(["A", "B", "C", "ANCHOR"].map((arm) => [arm, armMean((row) => row.round === round && row.video === video && row.arm === arm)]))]));
    const bBeatsA = bVideos.filter((video) => perVideo[video].B > perVideo[video].A).length;
    return { round, perVideo, bBeatsA };
  });
  const overallByArm = Object.fromEntries(["A", "B", "C", "ANCHOR"].map((arm) => [arm, armMean((row) => row.arm === arm)]));
  // A 对 B 只比有 B 的那几支（缺礼物，见实验方案改动记录）
  const overallOnBVideos = Object.fromEntries(["A", "B", "C"].map((arm) => [arm, armMean((row) => row.arm === arm && bVideos.includes(row.video))]));
  const criteriaByArm = Object.fromEntries(["A", "B", "C", "ANCHOR"].map((arm) => [arm, Object.fromEntries([...CRITERIA, "rank"].map((c) => [c, armMean((row) => row.arm === arm, c)]))]));
  const heldOut = ["元气满满的一天"].map((video) => ({
    video,
    A: armMean((row) => row.video === video && row.arm === "A"),
    B: armMean((row) => row.video === video && row.arm === "B")
  }));
  const copyJudge = await readJson(path.join(DIR, "blind/copycheck-judge.json")).catch(() => null);
  const key1 = await readJson(path.join(DIR, "blind/keys/round-1.json"));
  const reskinned = copyJudge
    ? copyJudge.filter((item) => item.verdict === "换皮").map((item) => ({ ...item, storyKey: key1[item.id] }))
    : null;
  const reskinnedB = reskinned?.filter((item) => item.storyKey.startsWith("B/")) ?? null;
  const pass = {
    [`1 B 原片平均高于 A ≥ ${bVideos.length - 1}/${bVideos.length}（两轮各自）`]: perRound.every((item) => item.bBeatsA >= bVideos.length - 1),
    "2 有 B 的几支总平均 B − A ≥ 2.0": overallOnBVideos.B - overallOnBVideos.A >= 2.0,
    "3 元气 B 高于 A": heldOut.every((item) => item.B > item.A),
    [`4 B 换皮 ≤ 2/${bVideos.length * 3}`]: reskinnedB ? reskinnedB.length <= 2 : "换皮判断未完成"
  };
  const result = { bVideos, perRound, overallByArm, overallOnBVideos, criteriaByArm, heldOut, reskinned, pass };
  await writeJson(path.join(DIR, "blind/score.json"), { ...result, rows });
  console.log(JSON.stringify(result, null, 2));
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const roundIndex = rest.indexOf("--round");
  const round = roundIndex >= 0 ? Number(rest[roundIndex + 1]) : null;
  if (command === "collect") return collect();
  if (command === "assign") return assign(round);
  if (command === "pools") return pools(round);
  if (command === "copycheck") return copycheck();
  if (command === "copyinput") return copyInput();
  if (command === "score") return score();
  if (command === "reader") {
    const body = await reader();
    const outIndex = rest.indexOf("--out");
    const out = outIndex >= 0 ? rest[outIndex + 1] : path.join(DIR, "盲读包.md");
    await fs.writeFile(out, body);
    console.log(`盲读包：${out}`);
    return;
  }
  throw new Error("用法：collect | assign --round N | pools --round N | copycheck | reader [--out file]");
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
});
