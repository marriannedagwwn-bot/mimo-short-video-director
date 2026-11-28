import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const DEFAULT_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const CLOUD_PLATFORM_SCOPE = "https://www.googleapis.com/auth/cloud-platform";
const AUTH_TIMEOUT_MS = 15_000;

function base64UrlEncode(input) {
  return Buffer.from(input).toString("base64url");
}

function parseTokenEndpoint(url) {
  const value = String(url || DEFAULT_OAUTH_TOKEN_URL).trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Vertex OAuth token 地址无效：「${value}」。`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Vertex OAuth token 地址协议不支持：「${parsed.protocol}」。`);
  }
  return parsed.href;
}

export function createServiceAccountJwt(
  keyJson = {},
  { tokenUri = DEFAULT_OAUTH_TOKEN_URL, nowSeconds = Math.floor(Date.now() / 1000) } = {}
) {
  const clientEmail = String(keyJson?.client_email || "").trim();
  const privateKey = String(keyJson?.private_key || "").trim();
  if (!clientEmail || !privateKey) {
    throw new Error("Google Service Account JSON 缺少 client_email 或 private_key。");
  }
  const audience = parseTokenEndpoint(tokenUri || keyJson?.token_uri || DEFAULT_OAUTH_TOKEN_URL);
  const iat = Math.floor(Number(nowSeconds));
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(JSON.stringify({
    iss: clientEmail,
    scope: CLOUD_PLATFORM_SCOPE,
    aud: audience,
    iat,
    exp: iat + 3600
  }));
  const unsigned = `${header}.${payload}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(privateKey).toString("base64url");
  return `${unsigned}.${signature}`;
}

async function exchangeTokenForm(tokenUrl, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch(tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(params).toString(),
        signal: controller.signal,
        redirect: "error"
      });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      throw new Error(`请求 Vertex AI OAuth Token 失败：${error?.message || error}`, { cause: error });
    }
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    }
    let data;
    try {
      data = JSON.parse(text || "{}");
    } catch (error) {
      throw new Error(`Vertex AI OAuth 返回了非 JSON 响应：${text.slice(0, 200)}`, { cause: error });
    }
    const accessToken = String(data?.access_token || "").trim();
    if (!accessToken) {
      throw new Error("Vertex AI OAuth 响应缺少 access_token。");
    }
    return accessToken;
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveVertexAccessToken(config = {}, { execFileRunner = execFileAsync } = {}) {
  const directToken = String(config.accessToken || "").trim();
  if (directToken) {
    return { accessToken: directToken, authSource: "env_token" };
  }

  const keyFile = String(config.serviceAccountKeyFile || "").trim();
  if (keyFile) {
    let rawText;
    try {
      rawText = await fs.readFile(keyFile, "utf8");
    } catch (error) {
      throw new Error(`无法读取 Vertex AI 凭据文件（${keyFile}）：${error?.message || "读取失败"}`);
    }
    let keyJson;
    try {
      keyJson = JSON.parse(rawText);
    } catch (error) {
      throw new Error(`Vertex AI 凭据文件不是有效 JSON（${keyFile}）：${error?.message || "解析失败"}`);
    }
    const credType = String(keyJson?.type || "").trim();
    const tokenUrl = parseTokenEndpoint(config.oauthTokenUrl || keyJson?.token_uri || DEFAULT_OAUTH_TOKEN_URL);

    if (credType === "service_account") {
      const jwt = createServiceAccountJwt(keyJson, { tokenUri: tokenUrl });
      const accessToken = await exchangeTokenForm(tokenUrl, {
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt
      });
      return { accessToken, authSource: "service_account" };
    }

    if (credType === "authorized_user") {
      const clientId = String(keyJson?.client_id || "").trim();
      const clientSecret = String(keyJson?.client_secret || "").trim();
      const refreshToken = String(keyJson?.refresh_token || "").trim();
      if (!clientId || !clientSecret || !refreshToken) {
        throw new Error("Google authorized_user（ADC）凭据文件缺少 client_id、client_secret 或 refresh_token。");
      }
      const accessToken = await exchangeTokenForm(tokenUrl, {
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken
      });
      return { accessToken, authSource: "authorized_user" };
    }

    throw new Error(`不支持的 Google Cloud 凭据类型「${credType || "空"}」，只支持 service_account 或 authorized_user。`);
  }

  if (config.useGcloudAuth === true) {
    try {
      const { stdout } = await execFileRunner("gcloud", ["auth", "print-access-token"], {
        timeout: AUTH_TIMEOUT_MS,
        maxBuffer: 1024 * 1024
      });
      const token = String(stdout || "").trim();
      if (!token) throw new Error("gcloud auth print-access-token 返回为空");
      return { accessToken: token, authSource: "gcloud" };
    } catch (error) {
      throw new Error(`通过 gcloud 获取 Vertex AI Token 失败：${error?.message || "执行失败"}`);
    }
  }

  throw new Error(
    "未配置 Vertex AI OAuth 凭据：请设置 VERTEX_SERVICE_ACCOUNT_KEY_FILE（或 GOOGLE_APPLICATION_CREDENTIALS）、VERTEX_ACCESS_TOKEN，或设置 VERTEX_USE_GCLOUD_AUTH=true。"
  );
}
