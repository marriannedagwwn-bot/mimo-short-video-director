import {
  dreaminaDirectIdentity, beginDreaminaDirect, pollDreaminaDirect, dreaminaDirectMember, clearDreaminaDirectFlows,
  saveDreaminaDirectSession, readDreaminaDirectSession, clearDreaminaDirectSession
} from "./dreamina-direct.js";
import { dreaminaPublicCatalogSpecs } from "./dreamina-direct-models.js";
import { DreaminaError, dreaminaPublicCatalog } from "./dreamina-http.js";
import qrcode from "qrcode-generator";
import { modelList, modelFormats } from "./libtv-payload.js";
import { beginDirect, pollDirect, directPrice } from "./libtv-direct.js";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ProductionStateError } from "./production-lineage.js";

import { lovartApi, lovartCatalog, verifyLovartKeys } from "./lovart-api.js";
import {
  dreaminaCatalogList,
  parseDreaminaHeadlessLoginOutput,
  queryDreaminaUserCredit,
  runDreaminaCli
} from "./dreamina-cli.js";

// The web server opts out of the old SDK, including when opening an old account file.
let directOnly = false;
export function useLibTvDirectOnly() { directOnly = true; }
export async function usesDirectLibTv() {
  return directOnly || (await credentials())?.mode === "direct";
}
const origin = "https://mcp.liblib.tv";
const resource = origin + "/mcp";
const scope = "libtv:account:read libtv:project:read libtv:project:write libtv:media:write libtv:task:write";
const credentialDir = () => process.env.LIBTV_AUTH_DIR || path.join(os.homedir(), ".config", "mimo-director", "libtv");
const credentialPath = () => path.join(credentialDir(), "authorization.json");
const pending = new Map();
// There is one official device session on this machine. Only the server polls it.
let dreaminaFlow;
function clearDreaminaFlow() {
  if (!dreaminaFlow) return;
  clearTimeout(dreaminaFlow.timer);
  dreaminaFlow.abort.abort();
  dreaminaFlow = undefined;
}
let refreshing;
let cachedCatalog;
let loadingCatalog;
let accountVersion = randomUUID();
let accountWrite = Promise.resolve();
let accountLifetime = new AbortController();

function checkVersion(version) {
  if (version !== accountVersion) throw new ProductionStateError("账号已变化，请刷新后重试。", {
    code: "CANVAS_ACCOUNT_CHANGED", httpStatus: 409
  });
}
function writeAccount(version, change, newLogin = false) {
  const write = accountWrite.then(async () => {
    checkVersion(version);
    await change();
    if (newLogin) {
      accountLifetime.abort(new Error("画布账号已变化。"));
      accountLifetime = new AbortController();
      accountVersion = randomUUID();
      pending.clear();
      clearDreaminaDirectFlows();
      if (!dreaminaFlow?.committing) clearDreaminaFlow();
      cachedCatalog = loadingCatalog = undefined;
    }
  });
  accountWrite = write.catch(() => {});
  return write;
}

function authError(message) {
  return new ProductionStateError(message, { code: "LIBTV_AUTH_REQUIRED", httpStatus: 401 });
}
const PROVIDERS = ["LibTV", "Lovart", "Dreamina"];
const fallbackProvider = (target, accounts) => PROVIDERS.find(p => p !== target && accounts[p]) || null;
let lastLibTvAccount = "";

function emptyAccounts() {
  return { LibTV: null, Lovart: null, Dreamina: null };
}

function normalizeStore(raw) {
  if (!raw || typeof raw !== "object") return { schemaVersion: 2, activeProvider: null, accounts: emptyAccounts() };
  if (raw.schemaVersion === 2 && raw.accounts && typeof raw.accounts === "object") {
    const accounts = {
      LibTV: raw.accounts.LibTV?.accessToken || raw.accounts.LibTV?.direct?.token ? raw.accounts.LibTV : null,
      Lovart: raw.accounts.Lovart?.user ? raw.accounts.Lovart : null,
      Dreamina: raw.accounts.Dreamina?.user ? raw.accounts.Dreamina : null
    };
    const activeProvider = PROVIDERS.includes(raw.activeProvider) && accounts[raw.activeProvider]
      ? raw.activeProvider
      : PROVIDERS.find(p => accounts[p]) || null;
    return { schemaVersion: 2, activeProvider, accounts };
  }
  if (raw.provider === "Lovart" && raw.user) {
    return { schemaVersion: 2, activeProvider: "Lovart", accounts: { ...emptyAccounts(), Lovart: raw } };
  }
  if (raw.provider === "Dreamina" && raw.user) {
    return { schemaVersion: 2, activeProvider: "Dreamina", accounts: { ...emptyAccounts(), Dreamina: raw } };
  }
  if (raw.accessToken) {
    return { schemaVersion: 2, activeProvider: "LibTV", accounts: { ...emptyAccounts(), LibTV: raw } };
  }
  return { schemaVersion: 2, activeProvider: null, accounts: emptyAccounts() };
}

async function readStore() {
  try { return normalizeStore(JSON.parse(await fs.readFile(credentialPath(), "utf8"))); }
  catch (error) { if (error.code !== "ENOENT") throw error; return normalizeStore(null); }
}

async function saveStore(store) {
  const normalized = normalizeStore(store);
  if (!PROVIDERS.some(p => normalized.accounts[p])) {
    await fs.rm(credentialPath(), { force: true });
    return;
  }
  const dir = credentialDir();
  const target = path.join(dir, "authorization.json");
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = target + "." + randomUUID();
  await fs.writeFile(temp, JSON.stringify(normalized), { mode: 0o600, flag: "wx" });
  await fs.rename(temp, target);
}

async function credentials() {
  const store = await readStore();
  return store.activeProvider ? store.accounts[store.activeProvider] : null;
}

function savedSummary(store) {
  const libtv = directOnly && !store.accounts.LibTV?.direct?.token ? null : store.accounts.LibTV;
  const lovart = store.accounts.Lovart;
  const dreamina = store.accounts.Dreamina;
  return {
    LibTV: libtv ? { connected: true, ...(libtv.direct ? {hasDirect:true} : {}), account: ((directOnly || libtv.mode === "direct") && libtv.direct?.account) || libtv.account || lastLibTvAccount || "" } : null,
    Lovart: lovart ? {
      connected: true,
      user: lovart.user,
      account: lovart.account || "",
      generationAuthorized: Boolean(lovart.keys)
    } : null,
    Dreamina: dreamina ? {
      connected: true,
      ...(dreamina.mode === "direct" && {mode:"direct"}),
      user: dreamina.user,
      account: dreamina.account || "",
      ...(dreamina.vipLevel ? { vipLevel: dreamina.vipLevel } : {})
    } : null
  };
}

async function saveTokens(clientId, tokens, version, oldRefreshToken, newLogin = false) {
  if (!tokens.access_token) throw authError("LibTV 未返回访问授权。");
  let saved;
  await writeAccount(version, async () => {
    const store = await readStore();
    const prev = store.accounts.LibTV;
    saved = {
      ...(prev?.direct ? {direct:prev.direct} : {}),
      clientId,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token || oldRefreshToken,
      expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
      ...(!newLogin && prev?.account ? { account: prev.account } : {})
    };
    if (newLogin) lastLibTvAccount = "";
    store.accounts.LibTV = saved;
    if (newLogin || !store.activeProvider) store.activeProvider = "LibTV";
    await saveStore(store);
  }, newLogin);
  return saved;
}

export async function canvasAccountStatus() {
  const version = accountVersion;
  const store = await readStore();
  checkVersion(version);
  const saved = savedSummary(store);
  if (!store.activeProvider || (store.activeProvider === "LibTV" && !saved.LibTV)) return { version, provider: null, saved };
  if (store.activeProvider === "Lovart") {
    const stored = store.accounts.Lovart;
    const status = { version, provider: "Lovart", user: stored.user, account: stored.account, saved };
    try { status.lovartCatalog = { connected: true, ...await lovartCatalog() }; }
    catch (error) { status.lovartCatalog = { connected: false, reason: error.message }; }
    status.generationAuthorized = Boolean(stored.keys);
    checkVersion(version);
    return status;
  }
  if (store.activeProvider === "Dreamina") {
    const stored = store.accounts.Dreamina;
    if (stored.mode === "direct") {
      const status = {version,provider:"Dreamina",mode:"direct",user:stored.user,account:stored.account,saved};
      const options = {signal:accountLifetime.signal};
      try {
        const auth = await activeDreaminaAuth(stored);
        const member = await dreaminaDirectMember(auth, options);
        const catalog = await dreaminaPublicCatalogSpecs(options);
        checkVersion(version);
        return {...status,...member,generationAuthorized:true,dreaminaCatalog:{connected:true,...catalog}};
      } catch (error) {
        checkVersion(version);
        const reason = error instanceof DreaminaError ? error.message : "即梦直连凭据或目录读取失败。";
        return {...status,generationAuthorized:false,dreaminaCatalog:{connected:false,images:[],videos:[],reason}};
      }
    }
    let credit = null;
    let reason = "";
    try {
      credit = await queryDreaminaUserCredit({ signal: accountLifetime.signal });
    } catch (error) {
      reason = error.message;
    }
    checkVersion(version);
    if (credit) {
      const accountName = credit.account || stored.account || "";
      const vipLevel = credit.vipLevel || stored.vipLevel || "";
      saved.Dreamina = {
        connected: true,
        user: credit.user || stored.user,
        account: accountName,
        ...(vipLevel ? { vipLevel } : {})
      };
      if (stored.account !== accountName || (stored.vipLevel || "") !== vipLevel || stored.user !== saved.Dreamina.user) {
        await writeAccount(version, async () => {
          const latest = await readStore();
          if (latest.accounts.Dreamina) {
            latest.accounts.Dreamina = {
              provider: "Dreamina",
              user: saved.Dreamina.user,
              account: accountName,
              ...(vipLevel ? { vipLevel } : {})
            };
            await saveStore(latest);
          }
        }, false).catch(() => {});
      }
      return {
        version,
        provider: "Dreamina",
        user: saved.Dreamina.user,
        account: accountName,
        ...(vipLevel ? { vipLevel } : {}),
        ...(credit.balance !== null ? { balance: credit.balance } : {}),
        generationAuthorized: true,
        dreaminaCatalog: { connected: true, ...dreaminaCatalogList() },
        saved
      };
    }
    return {
      version,
      provider: "Dreamina",
      user: stored.user,
      account: stored.account || "",
      ...(stored.vipLevel ? { vipLevel: stored.vipLevel } : {}),
      generationAuthorized: false,
      dreaminaCatalog: { connected: false, images: [], videos: [], reason },
      saved
    };
  }
  let catalog;
  try { catalog = await libTvCatalog(); }
  catch (error) { catalog = { connected: false, reason: error.message }; }
  checkVersion(version);
  const active = store.accounts.LibTV;
  const modes = {direct:!!active.direct};
  if (directOnly || active.mode === "direct") return {version,provider:"LibTV",mode:"direct",modes,account:active.direct.account,catalog,saved};
  if (catalog.account) {
    lastLibTvAccount = catalog.account;
    saved.LibTV = { connected: true, account: catalog.account };
    if (store.accounts.LibTV && store.accounts.LibTV.account !== catalog.account) {
      store.accounts.LibTV.account = catalog.account;
      await writeAccount(version, async () => {
        const latest = await readStore();
        if (latest.accounts.LibTV && latest.accounts.LibTV.account !== catalog.account) {
          latest.accounts.LibTV.account = catalog.account;
          await saveStore(latest);
        }
      }, false).catch(() => {});
    }
  }
  return { version, provider: "LibTV", modes, account: catalog.account || store.accounts.LibTV?.account || "", catalog, saved };
}

export async function switchCanvasAccount({ version, provider }) {
  if (!PROVIDERS.includes(provider)) {
    throw new ProductionStateError("不支持的账号平台。", { httpStatus: 400 });
  }
  await writeAccount(version, async () => {
    const store = await readStore();
    if (directOnly && provider === "LibTV" && !store.accounts.LibTV?.direct?.token) throw authError("请扫码连接 LibTV。");
    if (!store.accounts[provider]) {
      throw new ProductionStateError(`尚未连接 ${provider} 账号。`, { httpStatus: 404 });
    }
    if (store.activeProvider === provider) return;
    store.activeProvider = provider;
    await saveStore(store);
  }, true);
  return canvasAccountStatus();
}

export async function connectLovartAccount({ version, user, account }) {
  if (typeof user !== "string" || !user.trim() || user.length > 128 ||
      typeof account !== "string" || !account.trim() || account.length > 256) {
    throw new ProductionStateError("Lovart 官网未返回有效账号。", { httpStatus: 400 });
  }
  await writeAccount(version, async () => {
    const store = await readStore();
    const prev = store.accounts.Lovart;
    const keys = prev?.user === user && prev.keys ? prev.keys : undefined;
    store.accounts.Lovart = { provider: "Lovart", user, account, ...(keys ? { keys } : {}) };
    store.activeProvider = "Lovart";
    await saveStore(store);
  }, true);
  return canvasAccountStatus();
}

export async function authorizeLovartGeneration({ version, accessKey, secretKey }) {
  checkVersion(version);
  const store = await readStore();
  const current = store.activeProvider === "Lovart" ? store.accounts.Lovart : null;
  if (!current) throw new ProductionStateError("请先登录 Lovart。", { httpStatus: 401 });
  const validKey = value => typeof value === "string" && /^[!-~]{3,512}$/.test(value);
  if (!validKey(accessKey) || !validKey(secretKey)) throw new ProductionStateError("请输入有效的 Lovart 生成密钥。", { httpStatus: 400 });
  const keys = { accessKey, secretKey };
  await verifyLovartKeys(keys, current.user);
  await writeAccount(version, async () => {
    const latest = await readStore();
    if (latest.activeProvider !== "Lovart" || !latest.accounts.Lovart) {
      throw new ProductionStateError("请先登录 Lovart。", { httpStatus: 401 });
    }
    latest.accounts.Lovart = { ...latest.accounts.Lovart, keys };
    await saveStore(latest);
  }, true);
  return canvasAccountStatus();
}

export async function lovartConnection(version, signal) {
  checkVersion(version);
  const store = await readStore();
  checkVersion(version);
  const current = store.activeProvider === "Lovart" ? store.accounts.Lovart : null;
  if (!current || !current.keys) throw new ProductionStateError("请在画布右上角登录 Lovart 并授权生成。", { httpStatus: 401 });
  const lifetime = signal ? AbortSignal.any([accountLifetime.signal, signal]) : accountLifetime.signal;
  const api = lovartApi(current.keys, lifetime);
  return { version, signal: lifetime, assertCurrent: () => checkVersion(version), call: (...args) => {
    checkVersion(version);
    return api(...args);
  }};
}

async function saveDreaminaAccount(expectedVersion, info) {
  const user = String(info?.user || "").trim();
  const account = String(info?.account || user).trim();
  const vipLevel = String(info?.vipLevel || "").trim();
  if (!user || user.length > 128 || !account || account.length > 256) {
    throw new ProductionStateError("即梦未返回有效的账号信息。", { httpStatus: 502 });
  }
  await writeAccount(expectedVersion, async () => {
    const store = await readStore();
    store.accounts.Dreamina = {
      provider: "Dreamina",
      user,
      account,
      ...(vipLevel ? { vipLevel } : {})
    };
    store.activeProvider = "Dreamina";
    await saveStore(store);
  }, true);
}

export async function startDreaminaLogin({ version: expectedVersion, relogin = false } = {}) {
  const version = accountVersion;
  if (expectedVersion !== undefined) checkVersion(expectedVersion);
  if (dreaminaFlow?.committing || dreaminaFlow?.starting) {
    throw new ProductionStateError("正在处理即梦授权，请稍后再试。", {httpStatus:409});
  }
  if (dreaminaFlow?.pending && dreaminaFlow.until > Date.now()) {
    if (dreaminaFlow.relogin === relogin) return dreaminaFlow.pending;
    throw new ProductionStateError("请先取消正在等待的即梦授权。", {httpStatus:409});
  }
  clearDreaminaFlow();
  const flow = {version, relogin, starting:true, abort:new AbortController(), id:randomUUID()};
  dreaminaFlow = flow;
  const signal = AbortSignal.any([flow.abort.signal, accountLifetime.signal]);
  try {
    const {stdout} = await runDreaminaCli([relogin ? "relogin" : "login", "--headless"], {signal,timeoutMs:30_000});
    signal.throwIfAborted();
    checkVersion(version);
    const parsed = parseDreaminaHeadlessLoginOutput(stdout);
    if (parsed.status === "authorized") {
      const info = await queryDreaminaUserCredit({signal});
      await saveDreaminaAccount(version, info);
      return {status:"authorized",account:await canvasAccountStatus()};
    }
    const until = parsed.expiresAt ? Date.parse(parsed.expiresAt) : Date.now() + 600_000;
    if (!Number.isFinite(until) || until <= Date.now()) {
      throw new ProductionStateError("即梦授权码已过期，请核对设备时间并重新连接。", {httpStatus:401});
    }
    const qr = qrcode(0, "M");
    qr.addData(parsed.verificationUri);
    qr.make();
    flow.until = until;
    flow.pending = {status:"pending",flowId:flow.id,verificationUri:parsed.verificationUri,
      userCode:parsed.userCode,qr:qr.createDataURL(4,16),until,expiresAt:new Date(until).toISOString()};
    flow.starting = false;
    scheduleDreaminaCheck(flow, parsed.deviceCode, parsed.pollMs, signal);
    return flow.pending;
  } catch (error) {
    if (dreaminaFlow === flow) clearDreaminaFlow();
    throw error;
  }
}

function scheduleDreaminaCheck(flow, deviceCode, interval, signal) {
  flow.timer = setTimeout(async () => {
    if (flow !== dreaminaFlow || signal.aborted) return;
    if (Date.now() >= flow.until) return clearDreaminaFlow();
    try {
      try {
        await runDreaminaCli(["login","checklogin","--device_code="+deviceCode,"--poll=0"],
          {signal,timeoutMs:20_000});
      } catch (error) {
        if (signal.aborted || flow !== dreaminaFlow) return;
        const raw = String(error.raw || error.message);
        if (/登录尚未完成|authorization_pending|login pending|slow_down/iu.test(raw)) {
          scheduleDreaminaCheck(flow, deviceCode, interval + (/slow_down/i.test(raw) ? 5000 : 0), signal);
          return;
        }
        throw new Error("即梦设备授权未完成，请重新连接。");
      }
      signal.throwIfAborted();
      const info = await queryDreaminaUserCredit({signal});
      signal.throwIfAborted();
      checkVersion(flow.version);
      flow.committing = true;
      await saveDreaminaAccount(flow.version, info);
      flow.authorizedVersion = accountVersion;
    } catch (error) {
      if (flow !== dreaminaFlow) return;
      flow.error = error.message;
    }
    // Retain only the result, so a delayed client can observe the version change.
    flow.committing = false;
    flow.pending = undefined;
    flow.timer = setTimeout(() => {
      if (dreaminaFlow === flow) clearDreaminaFlow();
    }, 600_000);
    flow.timer.unref();
  }, Math.min(interval, Math.max(0,flow.until - Date.now())));
  flow.timer.unref();
}

function expectedDreaminaFlow({flowId,version}) {
  const flow = dreaminaFlow;
  if (!flow || flow.id !== flowId || (version !== undefined && version !== flow.version)) {
    throw new ProductionStateError("即梦授权请求已过期或已取消，请重新发起连接。", {httpStatus:401});
  }
  return flow;
}

export async function pollDreaminaLogin(request) {
  const flow = expectedDreaminaFlow(request);
  if (flow.error) throw new ProductionStateError(flow.error, {httpStatus:401});
  if (!flow.authorizedVersion) return {status:"pending"};
  checkVersion(flow.authorizedVersion);
  return {status:"authorized",account:await canvasAccountStatus()};
}

export function cancelDreaminaLogin(request) {
  const flow = expectedDreaminaFlow(request);
  if (flow.committing || flow.authorizedVersion) {
    throw new ProductionStateError("即梦已确认授权，请刷新账号。", {httpStatus:409});
  }
  clearDreaminaFlow();
  return {status:"cancelled"};
}

async function activeDreaminaAuth(stored) {
  const auth = await readDreaminaDirectSession();
  if (!auth || auth.user !== stored.user) throw new DreaminaError("即梦直连账号不匹配或已退出，请重新连接。");
  return auth;
}

export async function usesDreaminaDirect(version) {
  checkVersion(version);
  const store = await readStore();
  checkVersion(version);
  return store.activeProvider === "Dreamina" && store.accounts.Dreamina?.mode === "direct";
}

export async function dreaminaConnection(version, signal) {
  checkVersion(version);
  const store = await readStore();
  checkVersion(version);
  const current = store.activeProvider === "Dreamina" ? store.accounts.Dreamina : null;
  if (!current) throw new ProductionStateError("请先在画布右上角登录即梦账号。", { httpStatus: 401 });
  const lifetime = signal ? AbortSignal.any([accountLifetime.signal, signal]) : accountLifetime.signal;
  if (current.mode === "direct") {
    const auth = await activeDreaminaAuth(current);
    const {user,uid} = await dreaminaDirectIdentity(auth,{signal:lifetime});
    checkVersion(version);
    return {mode:"direct",auth,uid,user,account:current.account,version,signal:lifetime,assertCurrent:()=>checkVersion(version)};
  }
  return {
    mode:"cli",
    version,
    user: current.user,
    account: current.account,
    signal: lifetime,
    assertCurrent: () => checkVersion(version),
    exec: (args, options = {}) => {
      checkVersion(version);
      return runDreaminaCli(args, { ...options, signal: lifetime });
    }
  };
}

export async function disconnectCanvasAccount(version, provider) {
  if (provider !== undefined && provider !== null && !PROVIDERS.includes(provider)) {
    throw new ProductionStateError("不支持的账号平台。", { httpStatus: 400 });
  }
  let clearDreaminaCli = false;
  await writeAccount(version, async () => {
    const store = await readStore();
    const target = provider || store.activeProvider;
    if (!target) {
      await fs.rm(credentialPath(), { force: true });
      return;
    }
    const direct = target === "Dreamina" && store.accounts.Dreamina?.mode === "direct";
    if (direct) {
      await clearDreaminaDirectSession();
      directRevision = randomUUID();
    } else if (target === "Dreamina" && store.accounts.Dreamina) clearDreaminaCli = true;
    store.accounts[target] = direct ? store.accounts.Dreamina.cli ?? null : null;
    if (target === "LibTV") lastLibTvAccount = "";
    if (store.activeProvider === target) {
      store.activeProvider = fallbackProvider(target, store.accounts);
    }
    await saveStore(store);
  }, true);
  if (clearDreaminaCli) {
    await runDreaminaCli(["logout"], { timeoutMs: 15_000 }).catch(() => {});
  }
  return canvasAccountStatus();
}
async function postOAuth(endpoint, payload, asForm = false) {
  const res = await fetch(origin + endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": asForm ? "application/x-www-form-urlencoded" : "application/json" },
    body: asForm ? new URLSearchParams(payload) : JSON.stringify(payload)
  });
  if (!res.ok) throw authError("LibTV 授权失败（HTTP " + res.status + "），请重新连接账户。");
  return res.json();
}
export async function startLibTvLogin(port, expectedVersion) {
  const version = accountVersion;
  if (expectedVersion !== undefined) checkVersion(expectedVersion);
  checkVersion(version);
  for (const [key, flow] of pending) if (flow.until < Date.now()) pending.delete(key);
  const redirect = "http://127.0.0.1:" + port + "/api/libtv/callback";
  const client = await postOAuth("/register", { client_name: "MiMo 短视频导演", redirect_uris: [redirect],
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope });
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: redirect, resource,
    scope, state, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") });
  checkVersion(version);
  pending.set(state, { version, clientId: client.client_id, verifier, redirect, until: Date.now() + 10 * 60000 });
  return origin + "/authorize?" + params;
}
export async function finishLibTvLogin(params) {
  const state = params.get("state");
  const flow = pending.get(state);
  pending.delete(state);
  if (!flow || flow.until < Date.now() || !params.get("code")) throw authError("LibTV 登录已取消或已过期，请重新连接。");
  const tokens = await postOAuth("/token", { grant_type: "authorization_code", code: params.get("code"),
    redirect_uri: flow.redirect, client_id: flow.clientId, code_verifier: flow.verifier, resource }, true);
  await saveTokens(flow.clientId, tokens, flow.version, undefined, true);
}
const isUnauthorizedError = error => error?.code === 401 || error?.status === 401;
const RETRY_ON_401_TOOLS = new Set([
  "doctor",
  "list_projects",
  "search_models",
  "get_model",
  "create_project",
  "target_project",
  "upload_ticket",
  "upload_complete",
  "upload_media",
  "read_project",
  "task_status",
  "read_node"
]);

async function session({ forceRefresh = false, minTtlMs = 120000 } = {}) {
  const version = accountVersion;
  const store = await readStore();
  checkVersion(version);
  const s = store.activeProvider === "LibTV" ? store.accounts.LibTV : null;
  if (s?.mode === "direct" || !s?.accessToken) throw authError("请先在画布右上角登录 LibTV。");
  if (!forceRefresh && s.expiresAt > Date.now() + minTtlMs) return s;
  if (!s.refreshToken) throw authError("LibTV 授权已过期，请重新登录。");
  refreshing ??= postOAuth("/token", { grant_type: "refresh_token", refresh_token: s.refreshToken,
    client_id: s.clientId, resource }, true).then(t => saveTokens(s.clientId, t, version, s.refreshToken)).finally(() => { refreshing = undefined; });
  return refreshing;
}
async function refreshSessionFrom(failedAccessToken) {
  if (refreshing) await refreshing.catch(() => {});
  const store = await readStore();
  const latest = store.activeProvider === "LibTV" ? store.accounts.LibTV : null;
  if (!latest) throw authError("请先在模型设置中连接 LibTV 账户。");
  if (latest.accessToken && latest.accessToken !== failedAccessToken && latest.expiresAt > Date.now() + 60000) {
    return latest;
  }
  return session({ forceRefresh: true });
}
export async function withLibTv(operation, { signal } = {}) {
  if (directOnly) throw authError("旧版项目订单不能使用直连接口操作，请在官网核对。");
  signal?.throwIfAborted();
  const version = accountVersion;
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"), import("@modelcontextprotocol/sdk/client/streamableHttp.js")
  ]);
  let activeSession = await session();
  let client;
  const oldClients = new Set();
  let targetedProjectArgs = null;
  let reconnecting = null;

  const openClient = async nextSession => {
    const nextClient = new Client({ name: "mimo-short-video-director", version: "1.0" });
    const transport = new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: { redirect: "error", headers: { Authorization: "Bearer " + nextSession.accessToken } }
    });
    try {
      await nextClient.connect(transport);
      return nextClient;
    } catch (error) {
      await nextClient.close().catch(() => {});
      throw error;
    }
  };

  try {
    try {
      client = await openClient(activeSession);
    } catch (error) {
      if (!isUnauthorizedError(error)) throw error;
      activeSession = await refreshSessionFrom(activeSession.accessToken);
      client = await openClient(activeSession);
    }

    const ensureClientForSession = async (nextSession, { replayTarget = true, options = {} } = {}) => {
      checkVersion(version);
      if (activeSession.accessToken === nextSession.accessToken) {
        if (reconnecting) await reconnecting;
        return;
      }
      reconnecting ??= (async () => {
        if (activeSession.accessToken === nextSession.accessToken) return;
        const nextClient = await openClient(nextSession);
        try {
          checkVersion(version);
          if (targetedProjectArgs && replayTarget) {
            const res = await nextClient.callTool({ name: "target_project", arguments: targetedProjectArgs }, undefined, { timeout: 20 * 60000, ...options });
            if (res.isError) throw new Error("LibTV target_project · " + (res.content?.find(item => item.type === "text")?.text || "操作失败").slice(0, 1200));
          }
          if (client) oldClients.add(client);
          client = nextClient;
          activeSession = nextSession;
        } catch (error) {
          await nextClient.close().catch(() => {});
          throw error;
        }
      })().finally(() => { reconnecting = null; });
      return reconnecting;
    };

    const invoke = async (name, args, options) => {
      checkVersion(version);
      options?.signal?.throwIfAborted();
      const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 20 * 60000, ...options });
      if (res.isError) throw new Error("LibTV " + name + " · " + (res.content?.find(item => item.type === "text")?.text || "操作失败").slice(0, 1200));
      if (name === "target_project") targetedProjectArgs = args;
      return res.structuredContent || JSON.parse(res.content.find(item => item.type === "text").text);
    };

    const call = async (name, args = {}, options = {}) => {
      checkVersion(version);
      options?.signal?.throwIfAborted();
      const latest = await session();
      options?.signal?.throwIfAborted();
      if (latest.accessToken !== activeSession.accessToken) {
        await ensureClientForSession(latest, { replayTarget: name !== "target_project", options });
      }
      const sentToken = activeSession.accessToken;
      try {
        return await invoke(name, args, options);
      } catch (error) {
        if (options?.signal?.aborted || !isUnauthorizedError(error) || !RETRY_ON_401_TOOLS.has(name)) throw error;
        const refreshed = await refreshSessionFrom(sentToken);
        await ensureClientForSession(refreshed, { replayTarget: name !== "target_project", options });
        return await invoke(name, args, options);
      }
    };
    signal?.throwIfAborted();
    return await operation(call);
  } catch (error) {
    if (isUnauthorizedError(error)) throw authError("LibTV 授权已失效，请重新连接账户。");
    throw error;
  } finally {
    await Promise.all([...oldClients, client].filter(Boolean).map(c => c.close().catch(() => {})));
  }
}
export async function libTvCatalog() {
  const version = accountVersion;
  const saved = await credentials();
  checkVersion(version);
  if ((directOnly || saved?.mode === "direct") && saved?.direct?.token) {
    return {connected:true,canvasRun:true,account:saved.direct.account,
      billingAccount:{direct:true,user:saved.direct.user,version}, images:modelList("image"), videos:modelList("video")};
  }
  if (directOnly || !saved?.accessToken) return { connected: false, images: [], videos: [] };
  checkVersion(version);
  if (cachedCatalog?.until > Date.now()) return cachedCatalog.value;
  loadingCatalog ??= withLibTv(async call => {
    const [doctor, images, videos] = await Promise.all([call("doctor"),
      call("search_models", { action: "search", nodeType: "image" }), call("search_models", { action: "search", nodeType: "video" })]);
    const models = list => list.matches.map(m => ({ id: m.modelId, name: m.displayName }));
    const value = { connected: true, account: doctor.identity.nickname,
      billingAccount: {user:doctor.identity.userUuid, team:doctor.identity.activeTeamId}, canvasRun: doctor.executionAdmission.canvasRun,
      images: models(images), videos: models(videos) };
    checkVersion(version);
    cachedCatalog = { value, until: Date.now() + 5 * 60000 };
    return value;
  }).catch(error => {
    if (error.code === "LIBTV_AUTH_REQUIRED") return { connected: false, images: [], videos: [], reason: error.message };
    throw error;
  }).finally(() => { if (version === accountVersion) loadingCatalog = undefined; });
  return loadingCatalog;
}
function outputFormats(schema) {
  if (!schema) return [];
  return (schema.anyOf || [schema]).map(({properties = {}}) => {
    const ratio = properties.ratio || properties.ratio_t2v;
    return {ratios:ratio ? ratio.enum || null : [], sizes:properties.resolution?.enum || []};
  });
}

export async function libTvVideoResolutions(model) {
  if (await usesDirectLibTv()) {
    const generate=modelFormats("video",model,false), reference=modelFormats("video",model,true);
    return {generate:generate.flatMap(f=>f.sizes),reference:reference.flatMap(f=>f.sizes),formats:{generate,reference}};
  }
  if (!model || model.length > 150) throw new ProductionStateError("请选择 LibTV 视频模型。", { httpStatus: 400 });
  const { inputContract } = await withLibTv(call => call("get_model", { model }));
  if (inputContract?.modality !== "video") throw new ProductionStateError("所选模型不支持视频。", { httpStatus: 400 });
  const result = {formats:{}};
  for (const intent of ["generate", "reference"]) {
    const formats = outputFormats(inputContract.parameterSchemas?.[intent]);
    result.formats[intent] = formats;
    result[intent] = [...new Set(formats.flatMap(format => format.sizes))];
  }
  return result;
}
export async function libTvImageFormats(model, reference) {
  if (await usesDirectLibTv()) return modelFormats("image",model,reference);
  if (!model || model.length > 150) throw new ProductionStateError("请选择 LibTV 图片模型。", { httpStatus: 400 });
  const { inputContract } = await withLibTv(call => call("get_model", { model }));
  if (inputContract?.modality !== "image") throw new ProductionStateError("所选模型不支持生图。", { httpStatus: 400 });
  const schemas = inputContract.parameterSchemas || {};
  return outputFormats(reference && schemas.edit ? schemas.edit : schemas.generate);
}
export function localLibTvRequest(request) {
  const localNames = ["127.0.0.1", "localhost", "[::1]"];
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress)) return false;
  try {
    const local = new URL("http://" + request.headers.host);
    return localNames.includes(local.hostname) && (!request.headers.origin || request.headers.origin === local.origin);
  } catch { return false; }
}

export async function directSession(signal) {
  const version = accountVersion;
  const store = await readStore();
  checkVersion(version);
  const saved = store.accounts.LibTV;
  if (store.activeProvider !== "LibTV" || (!directOnly && saved?.mode !== "direct") || !saved?.direct?.token)
    throw authError("请在画布账号中选择 LibTV API 直连。");
  return {auth:saved.direct,dir:credentialDir(),signal:AbortSignal.any([signal,accountLifetime.signal])};
}

export async function libTvDirectAction(action,{version,flowId,spec,mode}) {
  checkVersion(version);
  if (action === "start") return beginDirect(version);
  if (action === "quote") {
    const {auth,signal} = await directSession(AbortSignal.timeout(35000));
    checkVersion(version);
    const result = await directPrice(auth,spec,signal);
    checkVersion(version);
    return result;
  }
  if (action === "cancel") {
    await pollDirect(version,flowId,true);
    return {status:"cancelled"};
  }
  if (action === "switch" && mode !== "direct") throw Error("LibTV 只支持直连。");
  if (!["poll","switch"].includes(action)) throw Error("未知直连操作。");
  const direct = action === "poll" ? await pollDirect(version,flowId,false) : null;
  if (action === "poll" && !direct) return {status:"pending"};
  await writeAccount(version,async()=>{
    const store = await readStore();
    const saved = store.accounts.LibTV || {};
    if (direct) saved.direct = direct;
    if (!saved.direct?.token)
      throw authError("请先连接所选的 LibTV 账号。");
    saved.mode = "direct";
    store.accounts.LibTV = saved;
    store.activeProvider = "LibTV";
    await saveStore(store);
  },true);
  return {status:"authorized",account:await canvasAccountStatus()};
}

// Scanning alone does not change the billing account. Explicit activation rotates
// the canvas lifetime and stores only a fingerprint next to the previous CLI slot.
let directRevision = randomUUID();

export async function dreaminaDirectAction({ action, version, flowId, revision }, options = {}) {
  checkVersion(version);
  const expected = revision ?? directRevision;
  const check = () => {
    checkVersion(version);
    if (expected !== directRevision) throw new ProductionStateError("即梦直连账号已变化，请刷新。", {
      code: "DREAMINA_DIRECT_CHANGED", httpStatus: 409
    });
  };
  const request = { ...options, signal: accountLifetime.signal };
  try {
    check();
    if (action === "catalog") {
      const catalog = await dreaminaPublicCatalog(request);
      check();
      return catalog;
    }
    if (action === "start") {
      const result = await beginDreaminaDirect(version, request);
      check();
      return result;
    }
    if (action === "cancel") return await pollDreaminaDirect(version, flowId, true, request);
    if (action === "status") {
      const auth = await readDreaminaDirectSession(options);
      const member = auth && await dreaminaDirectMember(auth, request);
      check();
      return { connected: !!member, revision: directRevision, ...member };
    }
    if (action === "activate") {
      const auth = await readDreaminaDirectSession(options);
      if (!auth) throw new DreaminaError("请先用抖音扫码登录即梦。");
      const member = await dreaminaDirectMember(auth, request);
      const catalog = await dreaminaPublicCatalogSpecs(request);
      let saved;
      await writeAccount(version, async () => {
        check();
        const store = await readStore();
        const previous = store.accounts.Dreamina;
        const cli = previous?.mode === "direct" ? previous.cli : previous;
        store.accounts.Dreamina = {provider:"Dreamina",mode:"direct",user:member.user,account:member.account,...(cli && {cli})};
        store.activeProvider = "Dreamina";
        await saveStore(store);
        saved = savedSummary(store);
      },true);
      return {status:"authorized", account:{version:accountVersion,provider:"Dreamina",mode:"direct",...member,
        generationAuthorized:true,dreaminaCatalog:{connected:true,...catalog},saved}};
    }
    if (!["poll", "disconnect"].includes(action)) throw new DreaminaError("即梦直连操作无效。");
    const result = action === "poll" ? await pollDreaminaDirect(version, flowId, false, request) : null;
    check();
    if (result && result.status !== "confirmed") return result;
    const store = await readStore();
    check();
    const bound = store.accounts.Dreamina?.mode === "direct";
    if (bound && !result) {
      const canvas = await disconnectCanvasAccount(version,"Dreamina");
      return {status:"disconnected",connected:false,revision:directRevision,canvas};
    }
    await writeAccount(version, async () => {
      check();
      if (result && bound) {
        const latest = await readStore();
        Object.assign(latest.accounts.Dreamina,{user:result.member.user,account:result.member.account});
        await saveDreaminaDirectSession(result.auth,options);
        await saveStore(latest);
      } else if (result) await saveDreaminaDirectSession(result.auth, options);
      else await clearDreaminaDirectSession(options);
      clearDreaminaDirectFlows();
      directRevision = randomUUID();
    },bound);
    const canvas = bound ? await canvasAccountStatus() : undefined;
    return result
      ? { status: "confirmed", connected: true, revision: directRevision, ...result.member, ...(canvas && {canvas}) }
      : { status: "disconnected", connected: false, revision: directRevision };
  } catch (error) {
    if (error instanceof ProductionStateError) throw error;
    // Filesystem and library errors may contain paths or raw upstream data.
    const safe = error instanceof DreaminaError;
    throw new ProductionStateError(safe ? error.message : "即梦直连失败，请检查本机凭据和网络。", {
      code: "DREAMINA_DIRECT_ERROR", httpStatus: 400
    });
  }
}
