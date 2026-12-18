import { createHash, createHmac, randomBytes } from "node:crypto";
import { crc32 } from "node:zlib";
import { DreaminaError, dreaminaFetch, dreaminaJson, dreaminaPost } from "./dreamina-http.js";

const sha = value => createHash("sha256").update(value).digest("hex");
const mac = (key, value) => createHmac("sha256", key).update(value).digest();
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const ascii = (a,b) => a < b ? -1 : a > b ? 1 : 0;

function required(value, name) {
  if (typeof value !== "string" || !value.trim() || /[\r\n]/.test(value)) throw new DreaminaError("即梦上传缺少有效的 " + name);
  return value;
}

// Only the ImageX and VOD root API requests use this signing scheme.
export function awsSignVolcRequest({ url, method, service, token, body = "", now = new Date() }) {
  const { pathname, searchParams } = new URL(url);
  if (pathname !== "/" || !["imagex","vod"].includes(service) || !["GET","POST"].includes(method)) {
    throw new DreaminaError("即梦上传签名参数无效。");
  }
  const date = now.toISOString().replace(/[-:]|\.\d{3}/g,"");
  const hash = sha(body);
  const headers = {
    ...(method === "POST" && {"x-amz-content-sha256":hash}),
    "x-amz-date":date,
    "x-amz-security-token":required(token.session_token,"session_token")
  };
  const keys = Object.keys(headers);
  const signed = keys.join(";");
  const canonical = keys.map(k => k + ":" + headers[k] + "\n").join("");
  const query = [...searchParams].map(([k,v]) => [encode(k),encode(v)])
    .sort(([a,x],[b,y]) => ascii(a,b) || ascii(x,y)).map(pair => pair.join("=")).join("&");
  const scope = [date.slice(0,8),"cn-north-1",service,"aws4_request"];
  const request = [method,pathname,query,canonical,signed,hash].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256",date,scope.join("/"),sha(request)].join("\n");
  const key = scope.reduce(mac, "AWS4" + required(token.secret_access_key,"secret_access_key"));
  const credential = required(token.access_key_id,"access_key_id") + "/" + scope.join("/");
  const signature = mac(key,stringToSign).toString("hex");
  return {...headers, Authorization:"AWS4-HMAC-SHA256 Credential=" + credential + ", SignedHeaders=" + signed + ", Signature=" + signature};
}

function hostOrigin(value, service) {
  const host = required(value,"上传域名").replace(/^https:\/\//,"").toLowerCase();
  const api = /^([a-z0-9-]+\.)+bytedanceapi\.com$/.test(host);
  const tos = /^(?:[a-z0-9-]+\.)*tos-[a-z0-9-]+\.(?:volces\.com|bytedance\.net|byteimg\.com|ibytedtos\.com|bytedancevod\.com|douyinvod\.com|byteupload\.com|douyin\.com|snssdk\.com|vodupload\.com|bytetos\.com|byteeffecttos\.com)$/.test(host);
  if (service ? host !== service + ".bytedanceapi.com" : !api && !tos) {
    throw new DreaminaError("即梦上传域名不在允许范围。");
  }
  return "https://" + host;
}

export async function getDreaminaUploadToken(scene, options) {
  if (![1,2].includes(scene)) throw new DreaminaError("即梦上传场景无效。");
  const reply = await dreaminaPost("/mweb/v1/get_upload_token", {scene}, options,
    "aid=513695&web_version=7.5.0&da_version=3.3.42&aigc_features=app_lip_sync");
  const token = reply.data;
  for (const field of ["access_key_id","secret_access_key","session_token","space_name","upload_domain"]) required(token?.[field],field);
  hostOrigin(token.upload_domain, scene === 2 ? "imagex" : "vod");
  return token;
}

async function upload(bytes, fileType, options) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw new DreaminaError("即梦上传文件为空。");
  const image = fileType === "image";
  const service = image ? "imagex" : "vod";
  const token = await getDreaminaUploadToken(image ? 2 : 1, options);
  const origin = hostOrigin(token.upload_domain, service);
  const params = image ? { Version:"2018-08-01", ServiceId:token.space_name }
    : { Version:"2020-11-19", SpaceName:token.space_name };
  async function api(action, extra, payload) {
    const url = origin + "/?" + new URLSearchParams({Action:action,...params,...extra});
    const method = payload ? "POST" : "GET";
    const body = payload && JSON.stringify(payload);
    const headers = awsSignVolcRequest({ url, method, service, token, body });
    if (payload) headers["Content-Type"] = "application/json";
    const response = await dreaminaFetch(url,{method,headers,body},options);
    const reply = await dreaminaJson(response, action);
    if (!reply?.Result || reply.ResponseMetadata?.Error) throw new DreaminaError("即梦上传 " + action + " 失败。");
    return reply.Result;
  }
  const applied = await api(image ? "ApplyImageUpload" : "ApplyUploadInner", {
    ...(!image && { FileType:fileType, IsInner:"1" }), FileSize:String(bytes.length), s:randomBytes(6).toString("hex").slice(0,11)
  });
  const address = image ? applied.UploadAddress : applied.InnerUploadAddress?.UploadNodes?.[0];
  const info = address?.StoreInfos?.[0];
  const host = hostOrigin(image ? address?.UploadHosts?.[0] : address?.UploadHost);
  const uri = required(info?.StoreUri,"StoreUri");
  const SessionKey = required(address?.SessionKey,"SessionKey");
  if (!/^[a-zA-Z0-9._~/-]+$/.test(uri) || uri.split("/").some(x => !x || x === "." || x === "..")) {
    throw new DreaminaError("即梦上传路径无效。");
  }
  const response = await dreaminaFetch(host + "/upload/v1/" + uri,{
    method:"POST", body:bytes, headers:{
      Authorization:required(info.Auth,"Auth"), "Content-Type":"application/octet-stream",
      "Content-CRC32":crc32(bytes).toString(16).padStart(8,"0")
    }
  },options);
  if ((await dreaminaJson(response,"上传文件"))?.code !== 2000) throw new DreaminaError("即梦上传文件未通过校验。");
  const result = await api(image ? "CommitImageUpload" : "CommitUploadInner", {}, image ? {SessionKey} : {SessionKey,Functions:[]});
  if (image) {
    const row = result.PluginResult?.[0];
    if (![row?.ImageWidth,row?.ImageHeight].every(v => Number.isSafeInteger(v) && v > 0)) throw new DreaminaError("即梦上传图片尺寸无效。");
    return {uri:required(row.ImageUri,"ImageUri"),width:row.ImageWidth,height:row.ImageHeight,format:required(row.ImageFormat,"ImageFormat")};
  }
  const row = result.Results?.[0];
  if (!row?.Vid && !row?.Uri) throw new DreaminaError("即梦 VOD 缺少 Vid 或 Uri。");
  return { ...(row.Vid && {vid:required(row.Vid,"Vid")}), ...(row.Uri && {uri:required(row.Uri,"Uri")}),
    ...(row.VideoMeta && {videoMeta:row.VideoMeta}) };
}

export function uploadDreaminaImage(bytes, options) {
  return upload(bytes, "image", options);
}

export async function uploadDreaminaVod(bytes, { fileType, ...options }) {
  if (!["video","object"].includes(fileType)) throw new DreaminaError("即梦 VOD 上传类型无效。");
  return upload(bytes, fileType, options);
}
