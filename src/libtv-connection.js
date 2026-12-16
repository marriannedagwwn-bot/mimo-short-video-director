import qrcode from "qrcode-generator";
import { modelList, modelFormats } from "./libtv-payload.js";
import { beginDirect, pollDirect, directPrice } from "./libtv-direct.js";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ProductionStateError } from "./production-lineage.js";

import { lovartApi, lovartCatalog, verifyLovartKeys } from "./lovart-api.js";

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
      cachedCatalog = loadingCatalog = undefined;
    }
  });
  accountWrite = write.catch(() => {});
  return write;
}

function authError(message) {
  return new ProductionStateError(message, { code: "LIBTV_AUTH_REQUIRED", httpStatus: 401 });
}
const PROVIDERS = ["LibTV", "Lovart"];
const otherProvider = provider => provider === "LibTV" ? "Lovart" : "LibTV";
let lastLibTvAccount = "";

function normalizeStore(raw) {
  if (!raw || typeof raw !== "object") return { schemaVersion: 2, activeProvider: null, accounts: { LibTV: null, Lovart: null } };
  if (raw.schemaVersion === 2 && raw.accounts && typeof raw.accounts === "object") {
    const accounts = {
      LibTV: raw.accounts.LibTV?.accessToken || raw.accounts.LibTV?.direct?.token ? raw.accounts.LibTV : null,
      Lovart: raw.accounts.Lovart?.user ? raw.accounts.Lovart : null
    };
    const activeProvider = PROVIDERS.includes(raw.activeProvider) && accounts[raw.activeProvider]
      ? raw.activeProvider
      : accounts.LibTV ? "LibTV" : accounts.Lovart ? "Lovart" : null;
    return { schemaVersion: 2, activeProvider, accounts };
  }
  if (raw.provider === "Lovart" && raw.user) {
    return { schemaVersion: 2, activeProvider: "Lovart", accounts: { LibTV: null, Lovart: raw } };
  }
  if (raw.accessToken) {
    return { schemaVersion: 2, activeProvider: "LibTV", accounts: { LibTV: raw, Lovart: null } };
  }
  return { schemaVersion: 2, activeProvider: null, accounts: { LibTV: null, Lovart: null } };
}

async function readStore() {
  try { return normalizeStore(JSON.parse(await fs.readFile(credentialPath(), "utf8"))); }
  catch (error) { if (error.code !== "ENOENT") throw error; return normalizeStore(null); }
}

async function saveStore(store) {
  const normalized = normalizeStore(store);
  if (!normalized.accounts.LibTV && !normalized.accounts.Lovart) {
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
  return {
    LibTV: libtv ? { connected: true, ...(libtv.direct ? {hasDirect:true} : {}), account: ((directOnly || libtv.mode === "direct") && libtv.direct?.account) || libtv.account || lastLibTvAccount || "" } : null,
    Lovart: lovart ? {
      connected: true,
      user: lovart.user,
      account: lovart.account || "",
      generationAuthorized: Boolean(lovart.keys)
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

export async function disconnectCanvasAccount(version, provider) {
  if (provider !== undefined && provider !== null && !PROVIDERS.includes(provider)) {
    throw new ProductionStateError("不支持的账号平台。", { httpStatus: 400 });
  }
  await writeAccount(version, async () => {
    const store = await readStore();
    const target = provider || store.activeProvider;
    if (!target) {
      await fs.rm(credentialPath(), { force: true });
      return;
    }
    store.accounts[target] = null;
    if (target === "LibTV") lastLibTvAccount = "";
    if (store.activeProvider === target) {
      const fallback = otherProvider(target);
      store.activeProvider = store.accounts[fallback] ? fallback : null;
    }
    await saveStore(store);
  }, true);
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
