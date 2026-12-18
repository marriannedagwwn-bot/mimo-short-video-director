import test from "node:test";
import assert from "node:assert/strict";
import { agentConfig } from "./fixtures/dreamina-catalog.js";
import { dreaminaPublicCatalogSpecs, directModelSpec } from "../src/dreamina-direct-models.js";
import {
  dreaminaSignedHeaders, readDreaminaAccountInfo, dreaminaCredits, dreaminaHistory, dreaminaPublicCatalog, dreaminaReceipt,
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

test("即梦 sign-ver=1 五组官网签名", () => {
  const credit = "/commerce/v1/benefits/user_credit";
  for (const [pathname, deviceTime, sign] of [
    [credit, "1797561629", "9e73bd4dd2c51c759d3c19985c6de762"],
    [credit, "1797588735", "f066087aaa001d938d4fb29aa85bd393"],
    [credit, "1797588737", "26b6dd12ae42344452e72d492ddcccc6"],
    ["/commerce/v1/common/start_up", "1797588734", "dd9cc49f71780e31c74e38ff38aac93c"],
    ["/mweb/v1/feature_permission", "1797588734", "5617a0049e663672e3df7f6c003325eb"]
  ]) {
    assert.deepEqual(dreaminaSignedHeaders(pathname, {deviceTime}), {
      appid:"513695", pf:"7", appvr:"8.4.0", lan:"ZH", "device-time":deviceTime,
      sign, "sign-ver":"1", "Content-Type":"application/json"
    });
  }
});

test("即梦四种只读查询带凭据自动签名，公开目录仍匿名", async () => {
  const {reply, record} = order();
  const receipt = dreaminaReceipt(reply, { uid:"u", submitId:"s" });
  const auth = "test=synthetic";
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    const headers = init.headers;
    if (path.endsWith("get_agent_config")) {
      const section = {model_list:[{model_name:"test",model_req_key:"test"}]};
      calls.push(!headers.Cookie && !headers.sign);
      return Response.json({ret:"0",data:{image_data:section,video_data:section}});
    }
    calls.push(headers.Cookie === auth && headers.sign === dreaminaSignedHeaders(path, {deviceTime:headers["device-time"]}).sign);
    return Response.json({ret:"0",data:{
      total_credit:0, records:[], has_more:false, credit:{vip_credit:0,gift_credit:0,purchase_credit:0},
      h:{status:0,queue_info:{queue_status:1,queue_idx:0,queue_length:1}}, s:record
    }});
  };
  await readDreaminaCredits({auth,fetchImpl});
  await readDreaminaLedger({auth:{cookie:auth},fetchImpl});
  await readDreaminaQueue(receipt,{auth,fetchImpl});
  await readDreaminaHistory({receipt,uid:"u",kind:"image",auth,fetchImpl});
  await dreaminaPublicCatalog({auth,fetchImpl});
  await assert.rejects(readDreaminaCredits({auth:"",fetchImpl}),/Cookie/);
  assert.deepEqual(calls,[true,true,true,true,true]);
});

test("即梦账号只读身份，保留长整数精度并明确报告 13 与冲突", async () => {
  const auth = {cookie:"passport_csrf_token=synthetic"};
  let valid;
  const read = reply => readDreaminaAccountInfo({auth, fetchImpl:async (url, init) => {
    valid = url === "https://jimeng.jianying.com/passport/account/info/v2/?aid=513695&account_sdk_source=web&sdk_version=2.2.6"
      && init.method === "GET" && init.headers.Cookie === auth.cookie && init.headers["x-tt-passport-csrf-token"] === "synthetic";
    return Response.json(reply);
  }});
  const uid = "9007199254740993";
  assert.deepEqual(await read({message:"success",data:{user_id_str:uid,user_id:Number(uid)}}), {uid});
  assert.ok(valid);
  assert.deepEqual(await read({message:"success",data:{user_id:1}}), {uid:"1"});
  await assert.rejects(read({message:"error",data:{error_code:13}}), /失效.*13/);
  await assert.rejects(read({message:"success",data:{user_id:Number(uid)}}), /身份/);
  await assert.rejects(read({message:"success",data:{user_id:1,user_id_str:"2"}}), /冲突/);
});

test("官网动态目录保留 18 图及 17 个全能参考视频，别名共用同一官网条目",async()=>{
  const options = {fetchImpl:async()=>Response.json(agentConfig())};
  const simple = await dreaminaPublicCatalog(options);
  assert.equal(simple.videos.length,20);
  const catalog = await dreaminaPublicCatalogSpecs(options);
  assert.equal(catalog.images.length,18);
  assert.equal(catalog.videos.length,17);
  assert.ok(!catalog.videos.some(row=>["first_frame_only","prompt_only","preview"].includes(row.key)));
  assert.deepEqual(directModelSpec(catalog,"image","jm_image_model_gg_bp_3").ratioSizes["8k"]["16:9"],[7680,4320]);
  assert.equal(directModelSpec(catalog,"image","5.5").defaultResolution,"1.5k");
  assert.equal(directModelSpec(catalog,"video","seedance2.5").maxDuration,30);
  assert.equal(directModelSpec(catalog,"video","seedance2.0mini").maxDuration,15);
  assert.equal(directModelSpec(catalog,"video","dreamina_happywan").maxDuration,45);
  assert.equal(directModelSpec(catalog,"video","dreamina_pixverse_7").maxDuration,60);
  assert.deepEqual(directModelSpec(catalog,"video","dreamina_vidu_q4").allowedDurations,[4,8,12]);
  assert.equal(directModelSpec(catalog,"video","seedance2.0"),directModelSpec(catalog,"video","seedance2.0_vip"));
  assert.equal(directModelSpec(catalog,"video","seedance2.0fast"),directModelSpec(catalog,"video","seedance2.0fast_vip"));
});

test("官网样本中的 9:21、帧数步长和非 24 fps 按各型号独立读取，缺项不可用",async()=>{
  const reply = agentConfig();
  const row = reply.data.image_data.model_list[1];
  row.resolution_map["2k"].image_ratio_sizes.push({ratio_type:13,width:1296,height:3024});
  const [first,second,third,fourth] = reply.data.video_data.model_list;
  first.options.find(o=>o.key==="fps").enum_val.int_value = [30];
  first.options.find(o=>o.key==="frames_slide_bar").slide_bar_val = {min:120,max:300,step:60};
  second.options = second.options.filter(o=>o.key!=="fps");
  third.options = {unified_edit:false,input_media_type:["prompt"]};
  fourth.options = undefined;
  const catalog = await dreaminaPublicCatalogSpecs({fetchImpl:async()=>Response.json(reply)});
  assert.deepEqual(directModelSpec(catalog,"image","5.0Pro").ratioSizes["2k"]["9:21"],[1296,3024]);
  assert.deepEqual(directModelSpec(catalog,"video",first.model_req_key).allowedDurations,[4,6,8,10]);
  assert.throws(()=>directModelSpec(catalog,"video",second.model_req_key),/fps/);
  assert.throws(()=>directModelSpec(catalog,"video",third.model_req_key),/未返回/);
  assert.equal(directModelSpec(catalog,"video","seedance2.0mini").source,"snapshot");
});
