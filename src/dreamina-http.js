import { createHash } from "node:crypto";

export class DreaminaError extends Error {}

// The public catalogue is independent of account eligibility.
const origin = "https://jimeng.jianying.com";

function businessCode(value) {
  return (typeof value === "string" || typeof value === "number") && /^-?\d{1,12}$/.test(value) ? value : "缺失";
}

function dataOf(reply) {
  if (!["0", 0].includes(reply?.ret) || !reply.data || typeof reply.data !== "object") {
    throw new DreaminaError("即梦业务请求失败，业务码 " + businessCode(reply?.ret));
  }
  return reply.data;
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new DreaminaError("即梦缺少 " + label);
  return value;
}

export function dreaminaSignedHeaders(pathname, { deviceTime = Math.floor(Date.now() / 1000) } = {}) {
  const pf = "7", appvr = "8.4.0";
  const sign = createHash("md5").update(
    ["9e2c", pathname.slice(-7), pf, appvr, String(deviceTime), "", "11ac"].join("|")
  ).digest("hex");
  return {
    appid: "513695", pf, appvr, lan: "ZH", "device-time": String(deviceTime),
    sign, "sign-ver": "1", "Content-Type": "application/json"
  };
}

// Each jar belongs to one fixed HTTPS host. Never send cookies outside its path.
export function dreaminaDirectCookieHeader(auth, pathname) {
  let value = typeof auth === "string" ? auth : auth?.cookie;
  if (Array.isArray(auth?.cookies)) {
    value = auth.cookies.filter(row =>
      (row.expires === null || row.expires > Date.now()) &&
      (!pathname || pathname === row.path || pathname.startsWith(row.path.endsWith("/") ? row.path : row.path + "/"))
    ).sort((a,b) => b.path.length - a.path.length).map(row => row.name + "=" + row.value).join("; ");
  }
  if (typeof value !== "string" || !value.trim() || /[^\x20-\x7e]/.test(value) ||
      value.split(";").some(pair => !/^[^\s=;]+=/.test(pair.trim()))) {
    throw new DreaminaError("即梦 Cookie 无效或已失效，请重新扫码。");
  }
  return value;
}

export function passportCsrf(cookie) {
  return required(/(?:^|;\s*)passport_csrf_token=([^;]+)/.exec(cookie)?.[1], "passport_csrf_token");
}

// Do not propagate URLs, response bodies or header values in transport errors.
export async function dreaminaFetch(url, init, { signal, fetchImpl = fetch } = {}) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  try {
    return await fetchImpl(url, {
      redirect: "error", credentials: "omit", ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
  } catch (error) {
    if (init.method === "POST" && !init.headers?.Cookie && !init.headers?.Authorization) throw error;
    signal?.throwIfAborted();
    throw new DreaminaError(timeout.aborted ? "即梦请求超时。" : "即梦网络请求失败。");
  }
}

export async function dreaminaJson(response, label) {
  if ([401, 403].includes(response.status)) throw new DreaminaError("即梦授权失效或被拒绝，HTTP " + response.status);
  if (!response.ok) throw new DreaminaError("即梦 " + label + " HTTP " + response.status);
  try { return await response.json(); }
  catch { throw new DreaminaError("即梦 " + label + " 响应格式无效。"); }
}

export async function readDreaminaAccountInfo(options = {}) {
  const path = "/passport/account/info/v2/";
  const Cookie = dreaminaDirectCookieHeader(options.auth, path);
  const response = await dreaminaFetch(origin + path + "?aid=513695&account_sdk_source=web&sdk_version=2.2.6", {
    method: "GET", headers: { Cookie, "x-tt-passport-csrf-token": passportCsrf(Cookie) }
  }, options);
  const reply = await dreaminaJson(response, path);
  const code = reply?.data?.error_code ?? reply?.error_code;
  if (reply?.message !== "success" || (code != null && ![0, "0"].includes(code))) {
    if (String(code) === "13") throw new DreaminaError("即梦会话已失效（13），请重新扫码。");
    throw new DreaminaError("即梦账号查询失败，错误码 " + businessCode(code));
  }
  const { user_id_str: text, user_id: id } = reply.data ?? {};
  const uid = text ?? (Number.isSafeInteger(id) ? String(id) : id);
  if (typeof uid !== "string" || !/^[1-9]\d*$/.test(uid) ||
      ((Number.isSafeInteger(id) || typeof id === "string") && String(id) !== uid)) {
    throw new DreaminaError("即梦账号身份无效或冲突。");
  }
  return { uid };
}

async function post(path, body, options = {}, query = "") {
  const headers = options.auth === undefined ? { "Content-Type": "application/json" } : {
    ...dreaminaSignedHeaders(path), Cookie: dreaminaDirectCookieHeader(options.auth, path)
  };
  const response = await dreaminaFetch(origin + path + (query ? "?" + query : ""), {
    method: "POST", headers, body: JSON.stringify(body)
  }, options);
  if (options.auth === undefined) {
    if (!response.ok) throw new Error("即梦 " + path + " HTTP " + response.status);
    return response.json();
  }
  const reply = await dreaminaJson(response, path);
  if (reply?.ret !== "0") {
    const code = reply?.ret;
    if (String(code) === "13") throw new DreaminaError("即梦会话已失效（13），请重新扫码。");
    if (path === "/commerce/v1/benefits/user_credit") {
      throw new DreaminaError("即梦积分校验失败，业务码 " + businessCode(code) + "（应为字符串 0）");
    }
  }
  return reply;
}

export async function dreaminaPost(path, body, options, query) {
  if (!options?.auth) throw new DreaminaError("缺少即梦直连凭据。");
  const reply = await post(path, body, options, query);
  if (reply?.ret !== "0") throw new DreaminaError("即梦业务请求失败，业务码 " + businessCode(reply?.ret));
  return reply;
}

export async function dreaminaPublicCatalog(options) {
  const {images,videos} = await readDreaminaCatalogRows(options);
  const summary = ({key,name}) => ({key,name});
  return {images:images.map(summary),videos:videos.map(summary)};
}

export async function readDreaminaCatalogRows({ signal, fetchImpl } = {}) {
  const data = dataOf(await post("/mweb/v1/creation_agent/v2/get_agent_config", {}, { signal, fetchImpl }));
  function models(section) {
    const rows = data[section]?.model_list;
    if (!Array.isArray(rows) || !rows.length) throw new DreaminaError("即梦模型目录缺少 " + section);
    return rows.map(row => ({
      key: required(row?.model_req_key, "model_req_key"),
      name: required(row?.model_name, "model_name").trim(),
      resolution_map:row.resolution_map, default_resolution_type:row.default_resolution_type,
      input_image_limit:row.input_image_limit, options:row.options, fps:row.fps, commercial_config:row.commercial_config
    }));
  }
  return { images: models("image_data"), videos: models("video_data"),
    reference_resource_config:data.reference_resource_config };
}

// No cached balance. The signed credit endpoint requires the exact string ret="0".
export async function readDreaminaCredits(options) {
  return dreaminaCredits(await post("/commerce/v1/benefits/user_credit", {}, options));
}

export async function readDreaminaLedger({ cursor = "0", ...options } = {}) {
  const body = { count: 20, cursor: required(cursor, "cursor") };
  const page = dataOf(await post("/commerce/v1/benefits/user_credit_history", body, options));
  if (!Array.isArray(page.records) || typeof page.has_more !== "boolean" ||
      !Number.isSafeInteger(page.total_credit) || page.total_credit < 0) {
    throw new Error("即梦积分流水无效");
  }
  const next = page.has_more ? required(page.new_cursor, "new_cursor") : null;
  if (next === cursor) throw new Error("即梦积分流水游标未变化");
  return { total: page.total_credit, records: page.records, next };
}

export async function readDreaminaQueue(receipt, options) {
  const id = required(receipt?.historyId, "history_record_id");
  const data = dataOf(await post("/mweb/v1/get_history_queue_info", { history_ids: [id] }, options));
  if (!Object.hasOwn(data, id) || data[id]?.status !== 0) throw new Error("即梦排队记录无效");
  const info = data[id].queue_info;
  if (![info?.queue_status, info?.queue_idx, info?.queue_length].every(x => Number.isSafeInteger(x) && x >= 0)) {
    throw new Error("即梦队列数据无效");
  }
  return { queue: info.queue_status, index: info.queue_idx, length: info.queue_length };
}

export async function readDreaminaHistory({ receipt, uid, kind, ...options }) {
  const id = required(receipt?.submitId, "submit_id");
  required(receipt.historyId, "history_record_id");
  required(receipt.taskId, "task_id");
  required(uid, "uid");
  if (!["image", "video"].includes(kind)) throw new Error("即梦任务类型无效");
  const reply = await post("/mweb/v1/get_history_by_ids", { submit_ids: [id] }, options);
  return dreaminaHistory(reply, { receipt, uid, kind });
}

export function dreaminaCredits(reply) {
  const credit = dataOf(reply).credit;
  const parts = [credit?.vip_credit, credit?.gift_credit, credit?.purchase_credit];
  if (!parts.every(x => Number.isSafeInteger(x) && x >= 0)) throw new DreaminaError("即梦积分分项无效");
  const [membership, gift, purchased] = parts;
  const total = membership + gift + purchased;
  if (!Number.isSafeInteger(total)) throw new DreaminaError("即梦积分合计无效");
  return { membership, gift, purchased, total };
}

function checkRecord(record, submitId, uid) {
  if (!record || record.uid !== required(uid, "uid")) throw new Error("即梦任务账号不符");
  const task = record.task;
  if (record.submit_id !== required(submitId, "submit_id") || task?.submit_id !== submitId ||
      task.history_id !== required(record.history_record_id, "history_record_id")) {
    throw new Error("即梦任务编号不符");
  }
  if (record.fail_starling_key || !["", "0", 0].includes(task.resp_ret?.ret)) {
    throw new Error("即梦任务异常 " + (record.fail_starling_key || task.resp_ret?.ret || "缺少回执"));
  }
  return { submitId, historyId: record.history_record_id, taskId: required(task.task_id, "task_id") };
}

export function dreaminaReceipt(reply, { submitId, uid }) {
  const data = dataOf(reply);
  if (data.fail_code || data.fail_starling_key) {
    throw new Error("即梦拒绝生成 " + (data.fail_code || data.fail_starling_key));
  }
  return checkRecord(data.aigc_data, submitId, uid);
}

// Assets are references in the response, not proof of a completed download.
// Preserve unknown states. Queue position is not a progress percentage.
export function dreaminaHistory(reply, { uid, receipt, kind }) {
  if (!["image", "video"].includes(kind)) throw new Error("即梦任务类型无效");
  const data = dataOf(reply);
  const id = required(receipt?.submitId, "submit_id");
  if (!Object.hasOwn(data, id)) throw new Error("即梦未返回所查任务");
  const record = data[id];
  const ids = checkRecord(record, id, uid);
  if (ids.historyId !== receipt.historyId || ids.taskId !== receipt.taskId) {
    throw new Error("即梦历史记录与提交回执不符");
  }
  const status = record.status;
  const queue = record.queue_info?.queue_status;
  if (status !== record.task.status) throw new Error("即梦返回的任务状态冲突");
  if (status === 20 && queue === 1) return { state: "queued", status, queue };
  if (status === 45 && queue === 2) return { state: "running", status, queue };
  if (status !== 50 || queue !== 3) return { state: "unknown", status, queue };
  if (!Array.isArray(record.item_list) || !record.item_list.length) throw new Error("即梦缺少任务结果");
  const assets = record.item_list.map(item => {
    const media = kind === "image" ? item?.image?.large_images?.[0] : item?.video?.transcoded_video?.origin;
    return { kind, url: required(media?.[kind + "_url"], kind + "_url") };
  });
  return { state: "succeeded", status, queue, assets };
}
