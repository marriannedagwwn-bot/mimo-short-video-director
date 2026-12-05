import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getConfig, loadEnv } from "../../src/config.js";
import { GeminiClient } from "../../src/gemini-client.js";
import { initializeSystemProxy } from "../../src/system-proxy.js";

export const DEFAULT_VIDEO_DIR = "/Volumes/MacOS/学习";
export const DEFAULT_OUT_DIR = "reports/series-director-trial-2026-12-02";
export const FFPROBE_BIN = process.env.FFPROBE_BIN || "/Users/qinfen/.local/bin/ffprobe";
export const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".mkv", ".webm"]);

export async function initRuntime() {
  loadEnv();
  await initializeSystemProxy();
  const config = getConfig();
  if (!config.gemini?.enabled || !config.gemini?.apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in environment/.env");
  }
  return {
    config,
    gemini: new GeminiClient(config.gemini)
  };
}

export function parseCliArgs(argv, defaults = {}) {
  const args = { ...defaults };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    if (!(key in defaults)) {
      throw new Error(`Unknown CLI flag: ${token}`);
    }
    if (typeof defaults[key] === "boolean") {
      args[key] = true;
      continue;
    }
    if (i + 1 >= argv.length) {
      throw new Error(`Missing value for ${token}`);
    }
    i += 1;
    const raw = argv[i];
    if (typeof defaults[key] === "number") {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) throw new Error(`Invalid number for ${token}: ${raw}`);
      args[key] = parsed;
    } else {
      args[key] = raw;
    }
  }
  return args;
}

export async function writeJsonAtomic(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  await fs.rename(tmpPath, filePath);
}

export async function writeTextAtomic(filePath, text) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, text, "utf8");
  await fs.rename(tmpPath, filePath);
}

export async function readJsonIfExists(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

export async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.floor(concurrency || 1));
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
  return results;
}

export function seededShuffle(items, seed = 42) {
  const list = [...items];
  let state = seed >>> 0;
  function rand() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function extractJsonlMessages(records) {
  return records.map((r) => JSON.stringify(r)).join("\n") + "\n";
}

export function validateSceneScriptText(text, { minChars = 300, minScenes = 2, minDialogues = 2 } = {}) {
  const script = String(text || "").trim();
  const issues = [];
  if (script.length < minChars) {
    issues.push(`script length ${script.length} < ${minChars}`);
  }
  const sceneMatches = script.match(/^\*\*\d+[　\s]+/gm) || [];
  if (sceneMatches.length < minScenes) {
    issues.push(`scene headers ${sceneMatches.length} < ${minScenes}`);
  }
  const dialogueMatches = script.match(/^>\s*[^：\n]+：/gm) || [];
  if (dialogueMatches.length < minDialogues) {
    issues.push(`dialogue lines ${dialogueMatches.length} < ${minDialogues}`);
  }
  return {
    ok: issues.length === 0,
    issues,
    sceneCount: sceneMatches.length,
    dialogueCount: dialogueMatches.length,
    length: script.length
  };
}

export async function callGeminiWithRetry(gemini, options, validateFn = null, maxRetries = 2) {
  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const prompt = attempt === 0 || !lastError
        ? options.prompt
        : `${options.prompt}\n\n[上次输出未通过校验，请修正后重新输出完整 JSON]：\n${lastError.message}`;
      const result = await gemini.generateJson({
        ...options,
        prompt
      });
      if (validateFn) {
        const verdict = validateFn(result);
        if (verdict && verdict.ok === false) {
          throw new Error(verdict.reason || (verdict.issues || []).join("; "));
        }
      }
      return result;
    } catch (error) {
      lastError = error;
      console.warn(`[Gemini retry ${attempt + 1}/${maxRetries}] ${error.message}`);
      if (attempt === maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }
  throw lastError;
}

export function sha1Short(text) {
  return crypto.createHash("sha1").update(String(text)).digest("hex").slice(0, 10);
}
