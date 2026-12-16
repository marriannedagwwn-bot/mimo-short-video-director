import { execFile } from "node:child_process";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DREAMINA_INSTALL_COMMAND = "curl -fsSL https://jimeng.jianying.com/cli | bash";
export const DREAMINA_WEB_HOME = "https://jimeng.jianying.com/ai-tool/home/";

export const DREAMINA_IMAGE_MODELS = Object.freeze([
  Object.freeze({ id: "5.0", name: "图片 5.0", resolutions: Object.freeze(["2K", "4K"]), supportsReference: true }),
  Object.freeze({ id: "5.0Pro", name: "图片 5.0 Pro", resolutions: Object.freeze(["1.5K", "2K", "4K"]), supportsReference: true }),
  Object.freeze({ id: "4.7", name: "图片 4.7", resolutions: Object.freeze(["2K", "4K"]), supportsReference: true }),
  Object.freeze({ id: "4.6", name: "图片 4.6", resolutions: Object.freeze(["2K", "4K"]), supportsReference: true }),
  Object.freeze({ id: "4.5", name: "图片 4.5", resolutions: Object.freeze(["2K", "4K"]), supportsReference: true }),
  Object.freeze({ id: "4.1", name: "图片 4.1", resolutions: Object.freeze(["2K", "4K"]), supportsReference: true }),
  Object.freeze({ id: "4.0", name: "图片 4.0", resolutions: Object.freeze(["2K", "4K"]), supportsReference: true }),
  Object.freeze({ id: "3.1", name: "图片 3.1（仅文生图）", resolutions: Object.freeze(["1K", "2K"]), supportsReference: false }),
  Object.freeze({ id: "3.0", name: "图片 3.0（仅文生图）", resolutions: Object.freeze(["1K", "2K"]), supportsReference: false })
]);

export const DREAMINA_VIDEO_MODELS = Object.freeze([
  Object.freeze({ id: "seedance2.0", name: "Seedance 2.0", premium: false }),
  Object.freeze({ id: "seedance2.0fast", name: "Seedance 2.0 Fast", premium: false }),
  Object.freeze({ id: "seedance2.0mini", name: "Seedance 2.0 Mini", premium: false }),
  Object.freeze({ id: "seedance2.5", name: "Seedance 2.5", premium: true }),
  Object.freeze({ id: "seedance2.0_vip", name: "Seedance 2.0（会员通道）", premium: true }),
  Object.freeze({ id: "seedance2.0fast_vip", name: "Seedance 2.0 Fast（会员通道）", premium: true })
]);

export const DREAMINA_SUPPORTED_IMAGE_RATIOS = Object.freeze([
  "21:9", "16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16"
]);

export const DREAMINA_SUPPORTED_VIDEO_RATIOS = Object.freeze([
  "1:1", "3:4", "16:9", "4:3", "9:16", "21:9"
]);

export function dreaminaCatalogList() {
  return {
    images: DREAMINA_IMAGE_MODELS.map(({ id, name }) => ({ id, name, premium: false })),
    videos: DREAMINA_VIDEO_MODELS.map(({ id, name, premium }) => ({ id, name, premium }))
  };
}

export function dreaminaImageModelSpec(model = "") {
  const id = String(model || "").trim();
  return DREAMINA_IMAGE_MODELS.find(item => item.id === id) || null;
}

export function dreaminaVideoModelSpec(model = "") {
  const id = String(model || "").trim();
  return DREAMINA_VIDEO_MODELS.find(item => item.id === id) || null;
}

export function normalizeDreaminaImageResolution(model, rawTier) {
  const spec = dreaminaImageModelSpec(model);
  if (!spec) return "";
  if (rawTier === undefined || rawTier === null || String(rawTier).trim() === "") {
    return "2k";
  }
  const upper = String(rawTier).trim().toUpperCase();
  if (!spec.resolutions.includes(upper)) return "";
  return upper.toLowerCase();
}

let customRunner = null;

export function setDreaminaCliRunnerForTests(runner) {
  customRunner = typeof runner === "function" ? runner : null;
}

async function isExecutable(filePath) {
  if (!filePath) return false;
  try {
    await fs.access(filePath, fsConstants.X_OK);
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

export async function resolveDreaminaBinary(env = process.env) {
  const explicit = String(env.DREAMINA_CLI_BIN || "").trim();
  if (explicit) {
    if (await isExecutable(explicit)) return explicit;
    throw new Error(`指定的 DREAMINA_CLI_BIN 不可执行：${explicit}`);
  }
  const candidates = [
    path.join(os.homedir(), ".local", "bin", "dreamina"),
    "/opt/homebrew/bin/dreamina",
    "/usr/local/bin/dreamina",
    ...String(env.PATH || "")
      .split(path.delimiter)
      .filter(Boolean)
      .map(dir => path.join(dir, "dreamina"))
  ];
  for (const candidate of candidates) {
    if (await isExecutable(candidate)) return candidate;
  }
  throw new Error(`本机尚未安装即梦官方 CLI（dreamina）。请先在终端执行：${DREAMINA_INSTALL_COMMAND}`);
}

export async function runDreaminaCli(args, { signal, timeoutMs = 60_000, env = process.env } = {}) {
  signal?.throwIfAborted();
  if (customRunner) {
    return customRunner(args, { signal, timeoutMs, env });
  }
  const binary = await resolveDreaminaBinary(env);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  return new Promise((resolve, reject) => {
    execFile(binary, args, {
      env,
      signal: combinedSignal,
      killSignal: "SIGKILL",
      maxBuffer: 8 * 1024 * 1024
    }, (error, stdout = "", stderr = "") => {
      if (signal?.aborted) {
        reject(signal.reason || new Error("即梦任务已中止。"));
        return;
      }
      if (timeoutSignal.aborted) {
        reject(new Error("调用即梦官方 CLI 超时，请稍后重试。"));
        return;
      }
      if (error) {
        const combined = [String(stdout || "").trim(), String(stderr || "").trim(), error.message]
          .filter(Boolean)
          .join("\n");
        const wrapped = new Error(formatDreaminaCliError(combined));
        wrapped.stdout = String(stdout || "");
        wrapped.stderr = String(stderr || "");
        wrapped.raw = combined;
        wrapped.code = error.code;
        reject(wrapped);
        return;
      }
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

export function formatDreaminaCliError(raw = "") {
  const cleaned = stripDreaminaUpdaterNoise(raw);
  if (/AigcComplianceConfirmationRequired/i.test(cleaned) || /完成首次生成/u.test(cleaned)) {
    return `即梦要求首次使用该模型前先在官网完成一次生成确认（AigcComplianceConfirmationRequired）。请打开 ${DREAMINA_WEB_HOME} 用该模型生成一次后再重试。`;
  }
  if (/ExceedConcurrencyLimit/i.test(cleaned) || /\bret[=:\s]+1310\b/i.test(cleaned)) {
    return "即梦当前模型通道并发已达上限（ExceedConcurrencyLimit），请稍后重试或在模型菜单切换会员通道型号。";
  }
  if (/没有\s*dreamina_cli\s*使用权限|permission_denied/iu.test(cleaned)) {
    return "当前即梦账号暂未开通官方 CLI 生成权限，请在即梦官网核对账号状态或更换账号。";
  }
  if (/未检测到有效登录态|not logged in|login expired/iu.test(cleaned)) {
    return "即梦登录状态已失效，请在画布右上角重新连接即梦账号。";
  }
  const firstMeaningful = cleaned
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line && !/^Usage:/u.test(line))
    .join(" ");
  return firstMeaningful ? `即梦 · ${firstMeaningful.slice(0, 360)}` : "即梦官方 CLI 执行失败。";
}

function stripDreaminaUpdaterNoise(text = "") {
  return String(text || "")
    .split(/\r?\n/u)
    .filter(line => {
      const trimmed = line.trim();
      if (!trimmed) return false;
      if (trimmed.startsWith("检测到本地文件版本文件缺失")) return false;
      if (trimmed.startsWith("从 CDN 下载 version.json 失败")) return false;
      return true;
    })
    .join("\n")
    .trim();
}

export function parseDreaminaJsonOutput(stdout = "", contextLabel = "即梦响应") {
  const cleaned = stripDreaminaUpdaterNoise(stdout);
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error(`${contextLabel}格式无效：${cleaned.slice(0, 240) || "空输出"}`);
  }
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    throw new Error(`${contextLabel} JSON 解析失败：${cleaned.slice(0, 240)}`);
  }
}

function parseKeyValueLines(text = "") {
  const fields = {};
  for (const rawLine of stripDreaminaUpdaterNoise(text).split(/\r?\n/u)) {
    const match = /^([a-z_]+):\s*(.+)$/iu.exec(rawLine.trim());
    if (match) {
      fields[match[1].toLowerCase()] = match[2].trim();
    }
  }
  return fields;
}

export function parseDreaminaHeadlessLoginOutput(stdout = "") {
  const cleaned = stripDreaminaUpdaterNoise(stdout);
  const fields = parseKeyValueLines(cleaned);
  if (fields.verification_uri && fields.device_code) {
    const uri = new URL(fields.verification_uri);
    if (uri.origin !== "https://jimeng.jianying.com" || uri.username || uri.password ||
        !["/ai-tool/cli-auth","/ai-tool/oauth/device"].includes(uri.pathname)) {
      throw new Error("即梦返回的授权地址无效。");
    }
    const nested = uri.searchParams.get("verification_uri");
    if (nested) {
      const inner = new URL(nested);
      if (inner.origin !== uri.origin || inner.username || inner.password ||
          inner.pathname !== "/passport/open/scan_user_code/" ||
          !fields.user_code || inner.searchParams.get("user_code") !== fields.user_code) {
        throw new Error("即梦设备确认页或授权码不匹配，请重新连接。");
      }
    }
    return {
      status: "pending",
      verificationUri: uri.href,
      userCode: fields.user_code || "",
      deviceCode: fields.device_code,
      pollMs: Math.max(1000, Number(/^([0-9]+)s?$/u.exec(fields.poll_interval)?.[1] || 2) * 1000),
      expiresAt: fields.expires_at || ""
    };
  }
  if (/已复用当前本地 OAuth 登录态|OAuth 登录成功/u.test(cleaned) || fields.user_id) {
    const totalCredit = fields.total_credit !== undefined ? Number(fields.total_credit) : null;
    return {
      status: "authorized",
      user: fields.user_id || fields.user_name || "dreamina-user",
      account: fields.user_name || fields.user_id || "即梦用户",
      vipLevel: fields.vip_level || "",
      balance: Number.isFinite(totalCredit) && totalCredit >= 0 ? totalCredit : null
    };
  }
  throw new Error("未能从即梦 CLI 获取有效的登录授权信息。");
}

export async function queryDreaminaUserCredit({ signal } = {}) {
  const { stdout } = await runDreaminaCli(["user_credit"], { signal, timeoutMs: 25_000 });
  const parsed = parseDreaminaJsonOutput(stdout, "即梦账号积分");
  const userId = parsed.user_id !== undefined && parsed.user_id !== null ? String(parsed.user_id).trim() : "";
  const userName = typeof parsed.user_name === "string" ? parsed.user_name.trim() : "";
  const totalCredit = Number(parsed.total_credit);
  if (!userId && !userName) {
    throw new Error("即梦未返回有效账号身份。");
  }
  return {
    user: userId || userName,
    account: userName || userId,
    vipLevel: typeof parsed.vip_level === "string" ? parsed.vip_level.trim() : "",
    balance: Number.isFinite(totalCredit) && totalCredit >= 0 ? totalCredit : null
  };
}
