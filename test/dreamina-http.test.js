import test from "node:test";
import assert from "node:assert/strict";
import {
  dreaminaCredits, dreaminaHistory, dreaminaPublicCatalog, dreaminaReceipt,
  readDreaminaCredits, readDreaminaLedger, readDreaminaQueue, readDreaminaHistory
} from "../src/dreamina-http.js";

test("即梦公开目录只发一次匿名 HTTP 请求，模型目录不代表会员可用", async () => {
  const calls = [];
  const model = { model_req_key: "example", model_name: " Example " };
  const section = { model_list: [model] };
  const data = { image_data: section, video_data: section };
  const catalog = await dreaminaPublicCatalog({ fetchImpl: async (url, init) => {
    calls.push(url);
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.deepEqual(init.headers, { "Content-Type": "application/json" });
    assert.equal(init.body, "{}");
    return Response.json({ ret: "0", data });
  } });
  assert.deepEqual(calls, ["https://jimeng.jianying.com/mweb/v1/creation_agent/v2/get_agent_config"]);
  assert.deepEqual(catalog.images, [{ key: "example", name: "Example" }]);
  assert.deepEqual(catalog.videos, catalog.images);
  await assert.rejects(dreaminaPublicCatalog({ fetchImpl: async () => Response.json({ret: 13, data}) }), /13/);
});

test("即梦积分必须包含三个有效分项，业务错误不能算余额为零", () => {
  const credit = { vip_credit: 7, gift_credit: 2, purchase_credit: 0 };
  const reply = { ret: "0", data: { credit } };
  assert.deepEqual(dreaminaCredits(reply), { membership: 7, gift: 2, purchased: 0, total: 9 });
  assert.throws(() => dreaminaCredits({ ...reply, ret: "1014" }), /1014/);
  delete credit.purchase_credit;
  assert.throws(() => dreaminaCredits(reply), /分项/);
});

function order() {
  const record = {
    uid: "u", submit_id: "s", history_record_id: "h", status: 20, queue_info: { queue_status: 1 },
    task: { submit_id: "s", task_id: "t", history_id: "h", status: 20, resp_ret: { ret: "" } }
  };
  const reply = { ret: "0", data: { aigc_data: record } };
  const receipt = dreaminaReceipt(reply, { uid: "u", submitId: "s" });
  const read = (kind = "image") => dreaminaHistory({ ret: "0", data: { s: record } }, { receipt, kind, uid: "u" });
  return { record, read, reply };
}

test("即梦状态只按观察到的组合解析，队列结束本身不表示成功", () => {
  const {record, read} = order();
  assert.deepEqual(read(), {state: "queued", status: 20, queue: 1});
  record.status = record.task.status = 45;
  record.queue_info.queue_status = 2;
  assert.deepEqual(read(), {state: "running", status: 45, queue: 2});
  record.queue_info.queue_status = 3;
  assert.equal(read().state, "unknown");
  record.status = record.task.status = 50;
  assert.throws(() => read(), /结果/);
  record.item_list = [{image: {large_images: [{image_url: "https://example.invalid/image"}]}}];
  assert.throws(() => read("video"), /video_url/);
  assert.equal(read().assets[0].kind, "image");
  record.item_list = [{video: {transcoded_video: {origin: {video_url: "https://example.invalid/video"}}}}];
  assert.equal(read("video").assets[0].url, "https://example.invalid/video");
});

test("即梦拒绝串号、错误回执与状态冲突", () => {
  const {reply} = order();
  reply.data.fail_code = "13";
  assert.throws(() => dreaminaReceipt(reply, { uid: "u", submitId: "s" }), /13/);
  for (const mutate of [
    r => r.uid = "another", r => r.task.submit_id = "another", r => r.task.task_id = "another",
    r => r.history_record_id = "another", r => r.task.status = 50, r => r.task.resp_ret.ret = "13"
  ]) {
    const {record, read} = order();
    mutate(record);
    assert.throws(read, /账号|编号|回执|状态冲突|任务异常/);
  }
});

test("即梦 HTTP 区分历史编号和提交编号，缺少账号或任务编号时不发请求", async () => {
  const {reply,record} = order();
  const receipt = dreaminaReceipt(reply, {uid: "u",submitId: "s"});
  const calls = [];
  const fetchImpl = async (url,options) => {
    assert.equal(options.method,"POST");
    assert.equal(options.redirect,"error");
    calls.push([new URL(url).pathname, JSON.parse(options.body)]);
    const queue_info = {queue_status: 2, queue_idx: 0, queue_length: 0};
    return Response.json({ret: "0", data: {h: {status: 0, queue_info},s: record}});
  };
  const input = {receipt,uid: "u",kind: "image",fetchImpl};
  await assert.rejects(readDreaminaHistory({...input,uid: ""}), /uid/);
  await assert.rejects(readDreaminaQueue({}, {fetchImpl}), /history_record_id/);
  assert.deepEqual(await readDreaminaQueue(receipt,{fetchImpl}),{queue:2,index:0,length:0});
  assert.equal((await readDreaminaHistory(input)).state,"queued");
  assert.deepEqual(calls, [
    ["/mweb/v1/get_history_queue_info",{history_ids:["h"]}],
    ["/mweb/v1/get_history_by_ids",{submit_ids:["s"]}]
  ]);
});

test("即梦 HTTP 业务错误不回退、不重试，空流水不推断为免费", async () => {
  let calls = 0;
  const fetchImpl = async (url,options) => {
    calls++;
    if (url.endsWith("/user_credit")) {
      assert.equal(options.body,"{}");
      return Response.json({ret: "1014"});
    }
    assert.deepEqual(JSON.parse(options.body),{count:20,cursor:"0"});
    return Response.json({ret: "0",data: {total_credit:9,has_more:false,records:[]}});
  };
  await assert.rejects(readDreaminaCredits({fetchImpl}), /1014/);
  assert.deepEqual(await readDreaminaLedger({fetchImpl}),{total:9,records:[],next:null});
  await assert.rejects(readDreaminaHistory({uid:"u",receipt:{submitId:"s",taskId:"t",historyId:"h"},kind:"video",
    fetchImpl, signal:AbortSignal.abort()}), {name:"AbortError"});
  assert.equal(calls,2);
});
