#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { loadEnv } from "../src/config.js";
import { initializeSystemProxy } from "../src/system-proxy.js";
import { executeGeminiOmniVideo } from "../workers/gemini-omni-video.mjs";

const DEFAULT_OUT_DIR = "reports/gemini-omni-prompt-ab-2026-11-24";
const DEFAULT_MODEL = "gemini-omni-1.2-flash";

function parseArgs(argv) {
  const args = {
    caseName: "",
    promptFile: "",
    duration: 8,
    aspect: "16:9",
    resolution: "360p",
    refs: [],
    outDir: DEFAULT_OUT_DIR,
    model: DEFAULT_MODEL
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${token}`);
      i += 1;
      return argv[i];
    };
    if (token === "--case") args.caseName = next().trim();
    else if (token === "--prompt-file") args.promptFile = next().trim();
    else if (token === "--duration") args.duration = Number(next());
    else if (token === "--aspect") args.aspect = next().trim();
    else if (token === "--resolution") args.resolution = next().trim();
    else if (token === "--refs") {
      args.refs = next().split(",").map((s) => s.trim()).filter(Boolean);
    } else if (token === "--out-dir") args.outDir = next().trim();
    else if (token === "--model") args.model = next().trim();
    else throw new Error(`Unsupported argument: ${token}`);
  }
  if (!args.caseName) throw new Error("--case is required");
  if (!args.promptFile) throw new Error("--prompt-file is required");
  if (!Number.isInteger(args.duration) || args.duration < 3 || args.duration > 15) {
    throw new Error(`--duration must be integer 3..15, got ${args.duration}`);
  }
  return args;
}

function inferImageMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  throw new Error(`Unsupported reference image extension: ${filePath}`);
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const apiKey = String(process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in environment/.env");
  }

  const outDir = path.resolve(args.outDir);
  await fs.mkdir(outDir, { recursive: true });
  const promptText = (await fs.readFile(path.resolve(args.promptFile), "utf8")).trim();
  if (!promptText) {
    throw new Error(`Prompt file is empty: ${args.promptFile}`);
  }

  const inputArtifacts = args.refs.map((refPath, idx) => {
    const absPath = path.resolve(refPath);
    return {
      mediaType: "image",
      mimeType: inferImageMimeType(absPath),
      path: absPath,
      name: `ref-${idx + 1}`
    };
  });

  const outputPath = path.join(outDir, `${args.caseName}.mp4`);
  const receiptPath = path.join(outDir, `${args.caseName}.receipt.json`);

  const request = {
    version: "1.0",
    providerMode: "provider_agnostic",
    taskId: args.caseName,
    type: "all_reference_video",
    capability: "all_reference_video_generation",
    status: "ready",
    outputKey: `ab.${args.caseName}`,
    outputPath,
    provider: "GeminiOmni",
    model: args.model,
    prompt: promptText,
    inputArtifacts,
    parameters: {
      aspectRatio: args.aspect,
      resolution: args.resolution,
      durationSeconds: args.duration
    }
  };

  const config = {
    apiKey,
    videoModel: args.model,
    endpoint: process.env.GEMINI_OMNI_VIDEO_ENDPOINT || undefined,
    timeoutMs: 120_000,
    pollIntervalMs: 5000,
    pollTimeoutMs: 15 * 60 * 1000
  };

  const systemProxy = await initializeSystemProxy();
  const startedAt = Date.now();
  try {
    console.log(`[gemini-omni-ab] starting case=${args.caseName} model=${args.model} duration=${args.duration}s aspect=${args.aspect} resolution=${args.resolution} refs=${inputArtifacts.length}`);
    const receipt = await executeGeminiOmniVideo(request, { output: outputPath }, config);
    const stat = await fs.stat(outputPath);
    const fullReceipt = {
      caseName: args.caseName,
      promptFile: args.promptFile,
      refFiles: args.refs,
      outputBytes: stat.size,
      ...receipt
    };
    await fs.writeFile(receiptPath, JSON.stringify(fullReceipt, null, 2), "utf8");
    console.log(`[gemini-omni-ab] done case=${args.caseName} elapsedMs=${receipt.elapsedMs} bytes=${stat.size} output=${outputPath}`);
  } catch (error) {
    const failure = {
      caseName: args.caseName,
      promptFile: args.promptFile,
      refFiles: args.refs,
      elapsedMs: Date.now() - startedAt,
      error: String(error?.message || error).slice(0, 4000),
      cause: error?.cause ? String(error.cause?.message || error.cause).slice(0, 1000) : ""
    };
    await fs.writeFile(receiptPath, JSON.stringify(failure, null, 2), "utf8");
    console.error(`[gemini-omni-ab] failed case=${args.caseName}: ${failure.error}`);
    process.exitCode = 1;
  } finally {
    await systemProxy?.close();
  }
}

await main();
