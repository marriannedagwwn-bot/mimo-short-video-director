import { randomBytes, randomUUID, createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ProductionStateError } from "./production-lineage.js";

const origin = "https://mcp.liblib.tv";
const resource = origin + "/mcp";
const scope = "libtv:account:read libtv:project:read libtv:project:write libtv:media:write libtv:task:write";
const credentialDir = process.env.LIBTV_AUTH_DIR || path.join(os.homedir(), ".config", "mimo-director", "libtv");
const credentialPath = path.join(credentialDir, "authorization.json");
const pending = new Map();
let refreshing;
let cachedCatalog;
let loadingCatalog;

function authError(message) {
  return new ProductionStateError(message, { code: "LIBTV_AUTH_REQUIRED", httpStatus: 401 });
}
async function credentials() {
  try { return JSON.parse(await fs.readFile(credentialPath, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; return null; }
}
async function saveTokens(clientId, tokens, oldRefreshToken) {
  if (!tokens.access_token) throw authError("LibTV 未返回访问授权。");
  await fs.mkdir(credentialDir, { recursive: true, mode: 0o700 });
  const temp = credentialPath + "." + randomUUID();
  const session = { clientId, accessToken: tokens.access_token, refreshToken: tokens.refresh_token || oldRefreshToken,
    expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000 };
  await fs.writeFile(temp, JSON.stringify(session), { mode: 0o600, flag: "wx" });
  await fs.rename(temp, credentialPath);
  return session;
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
export async function startLibTvLogin(port) {
  for (const [key, flow] of pending) if (flow.until < Date.now()) pending.delete(key);
  const redirect = "http://127.0.0.1:" + port + "/api/libtv/callback";
  const client = await postOAuth("/register", { client_name: "MiMo 短视频导演", redirect_uris: [redirect],
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope });
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: redirect, resource,
    scope, state, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") });
  pending.set(state, { clientId: client.client_id, verifier, redirect, until: Date.now() + 10 * 60000 });
  return origin + "/authorize?" + params;
}
export async function finishLibTvLogin(params) {
  const state = params.get("state");
  const flow = pending.get(state);
  pending.delete(state);
  if (!flow || flow.until < Date.now() || !params.get("code")) throw authError("LibTV 登录已取消或已过期，请重新连接。");
  const tokens = await postOAuth("/token", { grant_type: "authorization_code", code: params.get("code"),
    redirect_uri: flow.redirect, client_id: flow.clientId, code_verifier: flow.verifier, resource }, true);
  if (refreshing) await refreshing.catch(() => {});
  await saveTokens(flow.clientId, tokens);
  cachedCatalog = undefined;
  loadingCatalog = undefined;
}
async function session() {
  const s = await credentials();
  if (!s) throw authError("请先在模型设置中连接 LibTV 账户。");
  if (s.expiresAt > Date.now() + 60000) return s;
  if (!s.refreshToken) throw authError("LibTV 授权已过期，请重新登录。");
  refreshing ??= postOAuth("/token", { grant_type: "refresh_token", refresh_token: s.refreshToken,
    client_id: s.clientId, resource }, true).then(t => saveTokens(s.clientId, t, s.refreshToken)).finally(() => { refreshing = undefined; });
  return refreshing;
}
export async function withLibTv(operation) {
  const s = await session();
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"), import("@modelcontextprotocol/sdk/client/streamableHttp.js")
  ]);
  const client = new Client({ name: "mimo-short-video-director", version: "1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { redirect: "error", headers: { Authorization: "Bearer " + s.accessToken } }
  });
  try {
    await client.connect(transport);
    const call = async (name, args = {}, options = {}) => {
      const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 20 * 60000, ...options });
      if (res.isError) throw new Error("LibTV " + name + " · " + (res.content?.find(item => item.type === "text")?.text || "操作失败").slice(0, 1200));
      return res.structuredContent || JSON.parse(res.content.find(item => item.type === "text").text);
    };
    return await operation(call);
  } catch (error) {
    if (error.code === 401 || error.status === 401) throw authError("LibTV 授权已失效，请重新连接账户。");
    throw error;
  } finally { await client.close().catch(() => {}); }
}
export async function libTvCatalog() {
  if (!await credentials()) return { connected: false, images: [], videos: [] };
  if (cachedCatalog?.until > Date.now()) return cachedCatalog.value;
  loadingCatalog ??= withLibTv(async call => {
    const [doctor, images, videos] = await Promise.all([call("doctor"),
      call("search_models", { action: "search", nodeType: "image" }), call("search_models", { action: "search", nodeType: "video" })]);
    const models = list => list.matches.map(m => ({ id: m.modelId, name: m.displayName }));
    const value = { connected: true, account: doctor.identity.nickname,
      billingAccount: {user:doctor.identity.userUuid, team:doctor.identity.activeTeamId}, canvasRun: doctor.executionAdmission.canvasRun,
      images: models(images), videos: models(videos) };
    cachedCatalog = { value, until: Date.now() + 5 * 60000 };
    return value;
  }).catch(error => {
    if (error.code === "LIBTV_AUTH_REQUIRED") return { connected: false, images: [], videos: [], reason: error.message };
    throw error;
  }).finally(() => { loadingCatalog = undefined; });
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
