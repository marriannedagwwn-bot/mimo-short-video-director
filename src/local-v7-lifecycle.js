import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_RUNTIME_DIR = path.join(REPO_ROOT, "runtime", "local-qwen3-14b-v7");
const DEFAULT_MODEL_PATH = path.join(REPO_ROOT, "models", "qwen3-14b-v7-stage2-Q4_K_M.gguf");
const DEFAULT_LLAMA_BIN_CANDIDATES = [
  "/opt/homebrew/bin/llama-server",
  "/usr/local/bin/llama-server",
  "/Volumes/MacOS/Codex输出/2026-12-02/26B选题训练/工具/llama-b12919/llama-server"
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLoopbackHost(hostname) {
  const host = String(hostname || "").trim().toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

export function resolveLocalV7Binary(env = process.env) {
  const explicit = String(env.LLAMA_SERVER_BIN || "").trim();
  if (explicit) {
    if (fs.existsSync(explicit)) return explicit;
    const which = spawnSync("which", [explicit], { encoding: "utf8" });
    if (which.status === 0 && which.stdout.trim()) return which.stdout.trim();
    return "";
  }
  const whichDefault = spawnSync("which", ["llama-server"], { encoding: "utf8" });
  if (whichDefault.status === 0 && whichDefault.stdout.trim()) return whichDefault.stdout.trim();
  for (const candidate of DEFAULT_LLAMA_BIN_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return "";
}

export function resolveLocalV7ModelPath(env = process.env) {
  const explicit = String(env.LOCAL_V7_GGUF || "").trim();
  const target = explicit || DEFAULT_MODEL_PATH;
  return fs.existsSync(target) ? target : "";
}

function parseLocalV7Target(baseUrl, env = process.env) {
  const raw = String(baseUrl || "").trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (!isLoopbackHost(parsed.hostname)) return null;
  const expectedPort = Number(env.LOCAL_V7_PORT || 8081);
  const actualPort = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  if (!Number.isInteger(actualPort) || actualPort !== expectedPort) return null;
  return {
    origin: `${parsed.protocol}//${parsed.host}`,
    host: parsed.hostname === "localhost" ? "127.0.0.1" : parsed.hostname,
    port: actualPort
  };
}

function detectReasoningFlags(binary) {
  try {
    const out = spawnSync(binary, ["--help"], { encoding: "utf8", timeout: 5000 });
    const text = `${out.stdout || ""}\n${out.stderr || ""}`;
    const flags = [];
    if (text.includes("--reasoning ")) flags.push("--reasoning", "off");
    if (text.includes("--reasoning-budget")) flags.push("--reasoning-budget", "0");
    return flags;
  } catch {
    return [];
  }
}

async function probeLocalHealth(origin, fetchImpl = fetch) {
  for (const suffix of ["/health", "/v1/models"]) {
    try {
      const response = await fetchImpl(`${origin}${suffix}`, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return true;
    } catch {
      // keep probing
    }
  }
  return false;
}

export function createLocalV7Lifecycle({
  env = process.env,
  fetchImpl = fetch,
  spawnImpl = spawn,
  resolveBinary = () => resolveLocalV7Binary(env),
  resolveModel = () => resolveLocalV7ModelPath(env),
  runtimeDir = DEFAULT_RUNTIME_DIR,
  readyTimeoutMs = 90_000,
  pollIntervalMs = 300,
  allowInTest = false
} = {}) {
  const pidFile = path.join(runtimeDir, "llama-server.pid");
  const logFile = path.join(runtimeDir, "llama-server.log");
  let activeCount = 0;
  let managedChild = null;
  let startingPromise = null;
  let stoppingPromise = null;

  function canAutoManage(baseUrl) {
    if (env.LOCAL_V7_AUTO_MANAGE === "0") return false;
    if (!allowInTest && env.NODE_TEST_CONTEXT) return false;
    const target = parseLocalV7Target(baseUrl, env);
    if (!target) return false;
    return Boolean(resolveBinary() && resolveModel());
  }

  async function stopManagedChild() {
    const child = managedChild;
    managedChild = null;
    if (!child) return;
    const pid = child.pid;
    try {
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
        await Promise.race([
          new Promise((resolve) => child.once("exit", resolve)),
          sleep(5_000).then(() => {
            if (child.exitCode === null) {
              try { child.kill("SIGKILL"); } catch {}
            }
          })
        ]);
      }
    } catch {
      // ignore already exited child
    }
    try {
      const recorded = await fsp.readFile(pidFile, "utf8").catch(() => "");
      if (!recorded.trim() || Number(recorded.trim()) === pid) {
        await fsp.rm(pidFile, { force: true });
      }
    } catch {}
    console.log(`[Local-V7-14B] Stage-2 写作结束，已自动关闭本机 llama-server (PID=${pid || "?"})，释放统一内存。`);
  }

  async function ensureStarted(baseUrl, { loraModel } = {}) {
    if (!canAutoManage(baseUrl)) return false;
    if (stoppingPromise) await stoppingPromise;
    const target = parseLocalV7Target(baseUrl, env);
    if (await probeLocalHealth(target.origin, fetchImpl)) return false;
    if (startingPromise) {
      await startingPromise;
      return Boolean(managedChild);
    }
    startingPromise = (async () => {
      const binary = resolveBinary();
      const modelPath = resolveModel();
      if (!binary || !modelPath) {
        throw new Error("未检测到本机 llama-server 或 qwen3-14b-v7-stage2-Q4_K_M.gguf 模型文件，无法自动拉起本地小模型。");
      }
      await fsp.mkdir(runtimeDir, { recursive: true });
      const ctxSize = String(env.LOCAL_V7_CTX || 12288);
      const alias = String(loraModel || env.DIRECTOR_V7_LORA_MODEL || "qwen4-director-v7-lora");
      const extraFlags = detectReasoningFlags(binary);
      const args = [
        "-m", modelPath,
        "--alias", alias,
        "--host", target.host,
        "--port", String(target.port),
        "-ngl", "99",
        "-c", ctxSize,
        "-np", "1",
        "-fa", "on",
        "-ctk", "q8_0",
        "-ctv", "q8_0",
        "--metrics",
        ...extraFlags
      ];
      const logFd = fs.openSync(logFile, "a");
      let child;
      try {
        console.log(`[Local-V7-14B] 正在按需拉起本机 llama-server (${path.basename(modelPath)}) ...`);
        child = spawnImpl(binary, args, {
          stdio: ["ignore", logFd, logFd],
          detached: false
        });
      } finally {
        try { fs.closeSync(logFd); } catch {}
      }
      managedChild = child;
      if (child.pid) {
        await fsp.writeFile(pidFile, `${child.pid}\n`, "utf8").catch(() => {});
      }
      let earlyExit = null;
      child.once("exit", (code, signal) => {
        earlyExit = { code, signal };
        if (managedChild === child) managedChild = null;
      });
      const deadline = Date.now() + readyTimeoutMs;
      while (Date.now() < deadline) {
        if (earlyExit) {
          throw new Error(`本机 llama-server 启动失败提前退出（code=${earlyExit.code ?? "null"}, signal=${earlyExit.signal ?? "null"}），请检查日志 ${logFile}`);
        }
        if (await probeLocalHealth(target.origin, fetchImpl)) {
          console.log(`[Local-V7-14B] 本机 llama-server 已就绪 (PID=${child.pid || "?"}) -> ${target.origin}/v1`);
          return;
        }
        await sleep(pollIntervalMs);
      }
      await stopManagedChild();
      throw new Error(`本机 llama-server 在 ${Math.round(readyTimeoutMs / 1000)} 秒内未就绪，请检查日志 ${logFile}`);
    })();
    try {
      await startingPromise;
      return Boolean(managedChild);
    } finally {
      startingPromise = null;
    }
  }

  async function withLocalServer(baseUrl, options, fn) {
    if (typeof options === "function") {
      fn = options;
      options = {};
    }
    const autoManaged = canAutoManage(baseUrl);
    if (!autoManaged) return fn();
    activeCount += 1;
    try {
      await ensureStarted(baseUrl, options);
      return await fn();
    } finally {
      activeCount = Math.max(0, activeCount - 1);
      if (activeCount === 0 && managedChild) {
        stoppingPromise = stopManagedChild().finally(() => { stoppingPromise = null; });
        await stoppingPromise;
      }
    }
  }

  function shutdownSync() {
    if (managedChild && managedChild.exitCode === null && !managedChild.killed) {
      try { managedChild.kill("SIGTERM"); } catch {}
    }
    managedChild = null;
  }

  return {
    canAutoManage,
    withLocalServer,
    stop: () => (stoppingPromise ||= stopManagedChild().finally(() => { stoppingPromise = null; })),
    shutdownSync,
    isManagedRunning: () => Boolean(managedChild && managedChild.exitCode === null)
  };
}

export const defaultLocalV7Lifecycle = createLocalV7Lifecycle();
process.once("exit", () => defaultLocalV7Lifecycle.shutdownSync());
