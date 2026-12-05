import { createHmac, randomUUID } from "node:crypto";
import {setTimeout as delay} from "node:timers/promises";

const gateway = "https://lgw.lovart.ai";
const prefix = "/v1/openapi";
let catalogCache;

export async function lovartCatalog() {
  if (catalogCache?.until > Date.now()) return catalogCache.value;
  const response = await fetch(gateway + prefix + "/tools/catalog", {redirect:"error", signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error("读取 Lovart 模型目录失败（HTTP " + response.status + "）。");
  const payload = await response.json();
  if (payload.code !== 0 || !Array.isArray(payload.data?.tools)) throw Error("Lovart 模型目录格式无效。");
  const list = type => payload.data.tools.filter(tool => tool.category === type.toUpperCase() &&
    typeof tool.name === "string" && tool.name.startsWith("generate_" + type + "_") && /^[a-z0-9_]{1,150}$/.test(tool.name))
    .map(tool => ({id:tool.name, name:tool.display_name || tool.name, premium:tool.is_premium === true}));
  const value = {images:list("image"), videos:list("video")};
  if (!value.images.length && !value.videos.length) throw Error("Lovart 暂未提供可选模型。");
  catalogCache = {until:Date.now() + 60000, value};
  return value;
}

export function lovartApi({accessKey, secretKey}, taskSignal) {
  return async (endpoint, {method = "POST", body = {}, query} = {}) => {
    const path = prefix + endpoint;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", secretKey).update([method,path,timestamp].join("\n")).digest("hex");
    const headers = {"X-Access-Key":accessKey, "X-Signature":signature, "X-Timestamp":timestamp,
      "X-Signed-Method":method, "X-Signed-Path":path};
    let data;
    if (method === "POST") {
      headers["Idempotency-Key"] = randomUUID();
      if (body instanceof FormData) data = body;
      else { headers["Content-Type"] = "application/json"; data = JSON.stringify(body); }
    }
    const url = gateway + path + (query ? "?" + new URLSearchParams(query) : "");
    let response;
    // Retry only status/result reads; a timed-out generation or confirmation may already have been billed.
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(60000);
      try {
        response = await fetch(url, {method, headers, body:data, redirect:"error",
          signal:taskSignal ? AbortSignal.any([taskSignal, timeout]) : timeout});
        if (method !== "GET" || attempt === 2 || ![429,502,503,504].includes(response.status)) break;
        await response.body?.cancel();
      } catch (error) {
        if (method !== "GET" || attempt === 2 || taskSignal?.aborted) throw error;
      }
      await delay(1000 * (attempt + 1), undefined, {signal:taskSignal});
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || payload.code !== 0) {
      if (response.status === 401) throw Error("Lovart 拒绝了生成密钥，请核对 Access Key 和 Secret Key。");
      const message = String(payload.message || "HTTP " + response.status).slice(0,350);
      throw Error("Lovart · " + message.replaceAll(accessKey, "[已隐藏]").replaceAll(secretKey, "[已隐藏]"));
    }
    return payload.data;
  };
}

export function lovartAssetUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !url.hostname.endsWith(".lovart.ai")) throw Error("Lovart 返回了无效的素材地址。");
  return url;
}

export async function uploadLovartFile(call, bytes, filename, mime) {
  const body = new FormData();
  body.append("file", new Blob([bytes], {type:mime}), filename);
  const result = await call("/file/upload", {body});
  return lovartAssetUrl(result?.url);
}

export async function verifyLovartKeys(keys, user) {
  const call = lovartApi(keys);
  await call("/mode/query");
  // The official upload response places the key owner's UUID in the CDN path.
  // Check with a transparent pixel before accepting keys or sending any user media.
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=", "base64");
  const url = await uploadLovartFile(call, pixel, "mimo-account-check.png", "image/png");
  if (url.pathname.split("/")[2] !== user) throw Error("无法核对密钥所属账号，请使用当前 Lovart 官网账号的密钥。");
}
