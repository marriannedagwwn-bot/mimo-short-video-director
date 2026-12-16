// No client login state, subprocesses or fallback. The public catalogue is
// independent of account eligibility. Member decoders consume business replies.
const origin = "https://jimeng.jianying.com";

function dataOf(reply) {
  if (!["0", 0].includes(reply?.ret) || !reply.data || typeof reply.data !== "object") {
    throw new Error("即梦业务请求失败，业务码 " + (reply?.ret ?? "缺失"));
  }
  return reply.data;
}

function required(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error("即梦缺少 " + label);
  return value;
}

async function post(path, body, { signal, fetchImpl = fetch } = {}) {
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(20000);
  const response = await fetchImpl(origin + path, {
    method: "POST", redirect: "error", credentials: "omit",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error("即梦 " + path + " HTTP " + response.status);
  return response.json();
}

export async function dreaminaPublicCatalog(options) {
  const data = dataOf(await post("/mweb/v1/creation_agent/v2/get_agent_config", {}, options));
  function models(section) {
    const rows = data[section]?.model_list;
    if (!Array.isArray(rows) || !rows.length) throw new Error("即梦模型目录缺少 " + section);
    return rows.map(row => ({
      key: required(row?.model_req_key, "model_req_key"),
      name: required(row?.model_name, "model_name").trim()
    }));
  }
  return { images: models("image_data"), videos: models("video_data") };
}

// Caller supplies an independently authorized HTTP transport once available.
// An anonymous response must pass exactly the same validation. No cached balance.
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
  if (!parts.every(x => Number.isSafeInteger(x) && x >= 0)) throw new Error("即梦积分分项无效");
  const [membership, gift, purchased] = parts;
  const total = membership + gift + purchased;
  if (!Number.isSafeInteger(total)) throw new Error("即梦积分合计无效");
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
