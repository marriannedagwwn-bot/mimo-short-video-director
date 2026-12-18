import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseCookie } from "undici";
import {
  DreaminaError, dreaminaDirectCookieHeader, dreaminaFetch, dreaminaJson, passportCsrf,
  readDreaminaAccountInfo, readDreaminaCredits
} from "./dreamina-http.js";

export { dreaminaDirectCookieHeader };

const jimeng = "https://jimeng.jianying.com";
const douyin = "https://open.douyin.com";
const callback = "/passport/web/web_login_success";
const flows = new Map();
const lifetime = 120_000;

function nonempty(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new DreaminaError("即梦扫码缺少 " + label);
  return value;
}

function checkedUrl(value, origin, pathname, base) {
  let url;
  try { url = new URL(nonempty(value, "Location"), base); } catch {}
  if (!url || url.origin !== origin || url.protocol !== "https:" || url.username || url.password ||
      (pathname && url.pathname !== pathname)) throw new DreaminaError("即梦扫码重定向地址无效。");
  return url;
}

// These jars never change hosts. Only accept the fixed host and its parent domain.
function collect(jar, response, origin) {
  const host = new URL(origin).hostname;
  for (const header of response.headers.getSetCookie()) {
    // undici 7 drops negative Max-Age. Treat it as deletion, never as a session cookie.
    const row = parseCookie(header.replace(/;\s*Max-Age\s*=\s*-\d+\s*(?=;|$)/ig, "; Max-Age=0"));
    if (!row?.name) throw new DreaminaError("即梦扫码 Cookie 格式无效。");
    if (row.domain && ![host, host.slice(host.indexOf(".") + 1)].includes(row.domain.toLowerCase())) {
      throw new DreaminaError("即梦扫码 Cookie 域名不符。");
    }
    const { name, value } = row;
    const path = row.path || "/";
    const expires = row.maxAge != null ? Date.now() + row.maxAge * 1000 : row.expires?.getTime() ?? null;
    const index = jar.cookies.findIndex(item => item.name === name && item.path === path);
    if (index >= 0) jar.cookies.splice(index, 1);
    if (value && (expires === null || expires > Date.now())) jar.cookies.push({ name, value, path, expires });
  }
}

function qrImage(text) {
  const limit = 1024 * 1024;
  if (typeof text === "string" && text.length <= 4 * Math.ceil(limit / 3)) {
    const bytes = Buffer.from(text, "base64");
    const png = bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
    const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if ((png || jpeg) && bytes.length <= limit && bytes.toString("base64") === text) {
      return "data:image/" + (png ? "png" : "jpeg") + ";base64," + text;
    }
  }
  throw new DreaminaError("抖音二维码无效。");
}

async function oauth(flow, poll, options) {
  const pathname = poll ? "/oauth/check_qrcode/" : "/oauth/get_qrcode/";
  const params = new URLSearchParams({
    aid: "1128", language: "zh", client_key: flow.clientKey, scope: "user_info",
    next: jimeng + callback, state: flow.state, jump_type: "native",
    ...(poll ? { token: flow.token, timestamp: String(Date.now()) } : { need_short_url: "true", need_logo: "true" }),
    account_sdk_source: "web", is_vcd: "1"
  });
  const cookie = dreaminaDirectCookieHeader(flow.dy, pathname);
  const response = await dreaminaFetch(douyin + pathname + "?" + params, {
    method: "GET", headers: {
      cookie, "x-secsdk-csrf-token": flow.csrf,
      "x-tt-passport-csrf-token": poll ? passportCsrf(cookie) : "",
      ...(!poll && { referer: flow.referer })
    }
  }, options);
  const reply = await dreaminaJson(response, pathname);
  const data = reply?.data;
  if (data?.error_code !== 0 || (!poll && reply.message !== "success")) {
    throw new DreaminaError("抖音扫码失败，错误码 " + (Number.isInteger(data?.error_code) ? data.error_code : "无效"));
  }
  collect(flow.dy, response, douyin);
  return data;
}

function clearFlow(id) {
  const flow = flows.get(id);
  if (!flow) return;
  flows.delete(id);
  clearTimeout(flow.timer);
  flow.abort.abort();
}

export function clearDreaminaDirectFlows() {
  for (const id of flows.keys()) clearFlow(id);
}

function assertLive(id, flow) {
  if (!flow || flows.get(id) !== flow || Date.now() >= flow.until) {
    clearFlow(id);
    throw new DreaminaError("即梦二维码已过期或已取消，请重新扫码。");
  }
}

function withLifetime(flow, options) {
  const signal = flow.abort.signal;
  return { ...options, signal: options.signal ? AbortSignal.any([signal, options.signal]) : signal };
}

export async function beginDreaminaDirect(version, options = {}) {
  if (!version) throw new DreaminaError("缺少画布账号版本。");
  if (flows.size >= 6) throw new DreaminaError("请等待已有二维码过期后再试。");
  const flowId = randomUUID();
  const flow = {
    version, until: Date.now() + lifetime, abort: new AbortController(),
    timer: setTimeout(() => clearFlow(flowId), lifetime).unref(),
    jm: { cookies: [] }, dy: { cookies: [] }
  };
  flows.set(flowId, flow);
  const request = withLifetime(flow, options);
  try {
    const query = new URLSearchParams({
      account_sdk_source: "web", aid: "513695", next: jimeng + "/ai-tool/third-party-callback", platform_app_id: "14942"
    });
    const start = await dreaminaFetch(jimeng + "/passport/web/web_login/?" + query, {
      method: "GET", redirect: "manual"
    }, request);
    await start.body?.cancel();
    if (start.status !== 302) throw new DreaminaError("即梦登录入口未返回 302，HTTP " + start.status);
    const connect = checkedUrl(start.headers.get("location"), douyin, "/platform/oauth/connect");
    const params = connect.searchParams;
    if (["client_key", "state", "redirect_uri"].some(key => params.getAll(key).length !== 1) ||
        params.get("redirect_uri") !== jimeng + callback) throw new DreaminaError("即梦扫码回调地址无效。");
    flow.clientKey = nonempty(params.get("client_key"), "client_key");
    flow.state = nonempty(params.get("state"), "state");
    flow.referer = connect.href;
    collect(flow.jm, start, jimeng);
    passportCsrf(dreaminaDirectCookieHeader(flow.jm, callback));

    const head = await dreaminaFetch(douyin + "/oauth/get_qrcode/", {
      method: "HEAD", headers: { "x-secsdk-csrf-request": "1", "x-secsdk-csrf-version": "1.2.22" }
    }, request);
    if (!head.ok) throw new DreaminaError("抖音 CSRF HTTP " + head.status);
    flow.csrf = nonempty(head.headers.get("x-ware-csrf-token")?.split(",")[1]?.trim(), "CSRF");
    collect(flow.dy, head, douyin);
    if (!flow.dy.cookies.some(row => row.name === "csrf_session_id")) throw new DreaminaError("缺少抖音 CSRF 会话。");
    const data = await oauth(flow, false, request);
    flow.token = nonempty(data.token, "token");
    passportCsrf(dreaminaDirectCookieHeader(flow.dy, "/oauth/check_qrcode/"));
    assertLive(flowId, flow);
    return { flowId, until: flow.until, qr: qrImage(data.qrcode) };
  } catch (error) {
    clearFlow(flowId);
    throw error;
  }
}

async function finishLogin(flow, location, options) {
  let url = checkedUrl(location, jimeng, callback);
  if (url.searchParams.getAll("state").some(value => value !== flow.state)) {
    throw new DreaminaError("即梦回调 state 不匹配。");
  }
  for (let hop = 0; ; hop++) {
    const response = await dreaminaFetch(url.href, {
      method: "GET", redirect: "manual", headers: { Cookie: dreaminaDirectCookieHeader(flow.jm, url.pathname) }
    }, options);
    await response.body?.cancel();
    collect(flow.jm, response, jimeng);
    if (response.ok) break;
    if (![301,302,303,307,308].includes(response.status)) throw new DreaminaError("即梦回调 HTTP " + response.status);
    if (hop >= 5) throw new DreaminaError("即梦扫码重定向次数过多。");
    url = checkedUrl(response.headers.get("location"), jimeng, null, url);
  }
  const member = await dreaminaDirectMember(flow.jm, options);
  const cookies = flow.jm.cookies.filter(row => row.name !== "passport_csrf_token_wap_state");
  return { status: "confirmed", auth: { user: member.user, cookies }, member };
}

export async function pollDreaminaDirect(version, flowId, cancel = false, options = {}) {
  const flow = flows.get(flowId);
  assertLive(flowId, flow);
  if (version !== flow.version) throw new DreaminaError("即梦扫码账号版本冲突。");
  if (cancel) {
    clearFlow(flowId);
    return { status: "cancelled" };
  }
  if (flow.polling) throw new DreaminaError("即梦扫码正在确认中。");
  const request = withLifetime(flow, options);
  flow.polling = true;
  try {
    const data = await oauth(flow, true, request);
    assertLive(flowId, flow);
    const { status } = data;
    if (status === "new" || status === "scanned") return { status };
    if (status === "expired") throw new DreaminaError("抖音二维码已过期。");
    if (status === "refused") throw new DreaminaError("已拒绝抖音扫码授权。");
    if (status !== "confirmed") throw new DreaminaError("抖音扫码状态无效。");
    const result = await finishLogin(flow, data.redirect_url, request);
    assertLive(flowId, flow);
    clearFlow(flowId);
    return result;
  } catch (error) {
    clearFlow(flowId);
    throw error;
  } finally {
    flow.polling = false;
  }
}

export async function dreaminaDirectIdentity(auth, options = {}) {
  const { uid } = await readDreaminaAccountInfo({ ...options, auth });
  const user = createHash("sha256").update(uid).digest("hex");
  if (auth.user !== undefined && auth.user !== user) throw new DreaminaError("即梦账号已变化，请重新扫码。");
  return {uid,user};
}

export async function dreaminaDirectMember(auth, options = {}) {
  const {user} = await dreaminaDirectIdentity(auth, options);
  const credits = await readDreaminaCredits({ ...options, auth });
  return { user, account: "即梦 · " + user.slice(0, 8), balance: credits.total, credits };
}

export function dreaminaAuthDir() {
  return process.env.DREAMINA_AUTH_DIR || path.join(os.homedir(), ".config", "mimo-director", "dreamina");
}

async function sessionFile({ dir = dreaminaAuthDir() } = {}, create = false) {
  if (create) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid())) throw new DreaminaError("即梦凭据目录不安全。");
  if ((stat.mode & 0o777) !== 0o700) {
    if (!create) throw new DreaminaError("即梦凭据目录权限应为 0700。");
    await fs.chmod(dir, 0o700);
  }
  return path.join(dir, "direct-session.json");
}

function normalizedSession(auth) {
  if (!/^[a-f0-9]{64}$/.test(auth?.user) || !Array.isArray(auth.cookies)) throw new DreaminaError("即梦直连凭据无效。");
  const cookies = auth.cookies.map(row => {
    const { name, value, path, expires } = row ?? {};
    if (typeof name !== "string" || !/^[^\s=;]+$/.test(name) || typeof value !== "string" || value.includes(";") ||
        typeof path !== "string" || !path.startsWith("/") || !(expires === null || Number.isFinite(expires))) {
      throw new DreaminaError("即梦直连凭据格式无效。");
    }
    return { name, value, path, expires };
  });
  passportCsrf(dreaminaDirectCookieHeader({ cookies }, "/passport/account/info/v2/"));
  return { user: auth.user, cookies };
}

export async function saveDreaminaDirectSession(auth, options) {
  const body = JSON.stringify(normalizedSession(auth));
  const file = await sessionFile(options, true);
  const temp = file + "." + randomUUID();
  const handle = await fs.open(temp, "wx", 0o600);
  try {
    try { await handle.writeFile(body); }
    finally { await handle.close(); }
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}

export async function readDreaminaDirectSession(options) {
  let handle;
  try {
    const file = await sessionFile(options);
    handle = await fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 || (process.getuid && stat.uid !== process.getuid())) {
      throw new DreaminaError("即梦凭据文件不安全，请检查 0600 权限。");
    }
    const text = await handle.readFile("utf8");
    let auth;
    try { auth = JSON.parse(text); } catch { throw new DreaminaError("即梦凭据文件损坏，请重新扫码。"); }
    return normalizedSession(auth);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  } finally { await handle?.close(); }
}

export async function clearDreaminaDirectSession(options) {
  try { await fs.unlink(await sessionFile(options)); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}
