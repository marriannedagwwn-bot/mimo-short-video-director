import test from "node:test";
import assert from "node:assert/strict";
import { videoCreditEstimate } from "../src/dreamina-quote.js";
import { canvasCreditCheck } from "../public/libtv-credits.js";

const key = benefit_type => ({benefit_type,resource_id:"generate_video",resource_sub_type:"aigc",amount:0});
const config = {resolution_price_configs:[{resolution:"720p",price:key("ref"),no_input_video_price:key("output")}]};
const price = (benefit_type,unit,credit_unit_price) => ({benefit_type,unit,
  credit_strategy:{credit_pricing_info:{min_charge_cnt:1,credit_unit_price,original_credit_unit_price:99}}});
const metadata = [{resource_id:"generate_video",resource_type:"aigc",benefits_pay_strategy:[
  price("output","second",15),price("ref","count",40)]}];
const spec = {resolution:"720p",duration:5,count:2,videoDurations:[]};

test("即梦按当前单价计算候选总价，区分视频参考和按条计价，按秒计费计入参考视频时长，目录 amount 为零不代表免费",()=>{
  assert.equal(videoCreditEstimate(config,metadata,spec),150);
  assert.equal(videoCreditEstimate(config,metadata,{...spec,videoDurations:[3]}),80);
  // 回放 HappyWan 480P 实测：11 秒输出 + 6 秒参考视频 × 5 积分/秒 = 85 积分（不再漏算成 55）
  const happyWanConfig = {resolution_price_configs:[{resolution:"480P",price:key("happywan_480p")}]};
  const happyWanMeta = [{resource_id:"generate_video",resource_type:"aigc",benefits_pay_strategy:[price("happywan_480p","second",5)]}];
  assert.equal(videoCreditEstimate(happyWanConfig,happyWanMeta,{resolution:"480P",duration:11,count:1,videoDurations:[]}),55);
  assert.equal(videoCreditEstimate(happyWanConfig,happyWanMeta,{resolution:"480P",duration:11,count:1,videoDurations:[6]}),85);
  assert.throws(()=>videoCreditEstimate(happyWanConfig,happyWanMeta,{resolution:"480P",duration:11,count:1,videoDurations:[0]}),/参考视频时长无效/);
  assert.throws(()=>videoCreditEstimate(config,[],spec),/单价/);
  assert.throws(()=>videoCreditEstimate(config,metadata,{...spec,resolution:"4k"}),/分辨率/);
});

test("即梦画布预览和提交使用同一报价入口，涨价后必须重新点击",async t=>{
  let cost=75;
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"/api/canvas-account/dreamina/quote");
    assert.equal(JSON.parse(options.body).version,"v1");
    return Response.json({balance:100,cost});
  });
  const billing=canvasCreditCheck(()=>({selection:"A01",account:{provider:"Dreamina",direct:true,version:"v1"},
    spec:{...spec,count:1,type:"video"}}),()=>{});
  assert.equal((await billing.refresh()).cost,75);
  cost=80;
  await assert.rejects(billing.verify("A01","video",1),/80 积分/);
  await billing.verify("A01","video",1);
  cost=120;
  await assert.rejects(billing.verify("A01","video",1),/积分不足/);
});
