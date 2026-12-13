import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { canvasCreditCheck, creditDecision } from "../public/libtv-credits.js";
import { webcrypto } from "node:crypto";
import vm from "node:vm";

test("余额不足、刚好够、免费、未知报价分别判定，未知余额不会当作零", () => {
  assert.deepEqual(creditDecision({balance:46,cost:96},true),{balance:46,cost:96,allowed:false});
  assert.equal(creditDecision({balance:96,cost:96},true).allowed,true);
  assert.equal(creditDecision({balance:0,cost:0},true).allowed,true);
  for (const result of [{balance:46},{balance:null,cost:0},{balance:-1,cost:0},{balance:8,cost:NaN},{balance:46,cost:0,error:"超时"}]) {
    assert.equal(creditDecision(result,true).allowed,false);
  }
});

test("切换参数后忽略旧报价，提交复核能拦住余额变化，不重复查询同一预览", async () => {
  let count = 1;
  const reads = [], painted = [];
  const inputs = () => ({account:{user:"a",team:0},spec:{count,type:"video"},selection:"A01"});
  const check = canvasCreditCheck(inputs,r=>painted.push(r), () => new Promise(resolve=>reads.push(resolve)));
  const old = check.refresh();
  count = 2;
  const latest = check.refresh();
  reads[1]({balance:200,cost:192});
  await latest;
  reads[0]({balance:46,cost:96});
  await old;
  assert.equal(painted.at(-1).cost,192);
  await check.refresh();
  assert.equal(reads.length,2);
  await assert.rejects(check.verify("A02","video",2),/当前节点/u);
  const submit = check.verify("A01","video",2);
  reads[2]({balance:46,cost:192});
  await assert.rejects(submit,{message:"积分不足"});
  assert.equal(check.allowed,false);
  const pending = check.verify("A01","video",2);
  count = 3;
  reads[3]({balance:999,cost:192});
  await assert.rejects(pending,/已变化/u);
});

for (const origin of ["https://www.libtv.com","https://www.liblib.tv"]) test(origin+" 只读扩展用官网模型构造报价，核对账户与团队，单次报价按项目候选数累加", async () => {
  let quoted = [], syncs = 0;
  const account = {user:"person",team:0};
  const vip = {getState:()=>({vipInfoOwnerUuid:"person",vipInfo:{teamId:null,attr:{usablePower:34,libtvUsablePower:8,exPowerSummary:{usablePower:4}}},
    syncVipInfoResult:async()=>{syncs++;return true;}})};
  const modules = {
    185264:{vipInfoStore:vip},216257:{G:{global:{getModel:()=>({modelVendor:"official"})},canvas:{projectId:"p"}}},
    459812:{b:settings=>({settings,advancedSettings:{}})},
    10036:{buildRequestData:(params,taskType)=>({params,model:params.model,taskType})},
    299750:{calculatePower:async request=>{quoted.push(request);return {code:0,data:{power:96}};}}
  };
  const factories = new Map();
  const context = vm.createContext({crypto:webcrypto,location:{origin,pathname:"/canvas"},window:{TURBOPACK:{
    push(chunk){if(chunk.length===3) factories.set(chunk[1],chunk[2]); else factories.get(chunk[1].runtimeModuleIds[0])({i:id=>modules[id]});}
  }}});
  const script = await readFile(new URL("../tools/libtv-credit-extension/official-page.js",import.meta.url),"utf8");
  vm.runInContext(script,context);
  const query = context.window[Symbol.for("mimo-director.credit-reader")];
  const spec = {model:"magi-2",duration:8,count:1,ratio:"16:9",reference:true,imageCount:3,type:"video",resolution:"1080p"};
  assert.equal((await query({user:"another",team:0},spec)).matched,undefined);
  assert.equal((await query({user:"person",team:1},spec)).matched,undefined);
  assert.equal(syncs,0);
  assert.equal((await query(account,null)).balance,46);
  assert.equal(quoted.length,0);
  const one = await query(account,spec);
  assert.equal(one.cost,96);assert.equal(one.balance,46);
  assert.equal((await query(account,{...spec,count:2})).cost,192);
  assert.equal(quoted[0].params.count,1);
  assert.equal(quoted[0].params.modeType,"mixed2video");
  assert.equal(quoted[0].params.settings.duration,8);
  assert.equal(quoted[0].params.imageList.length,3);
  assert.equal(quoted[0].params.prompt,"");
  assert.ok(quoted[0].params.imageList.every(({url})=>new URL(url).hostname === "mimo.invalid"));
  assert.match((await query(account,{...spec,videoDurations:[null]})).error,/时长未知/u);
  assert.equal(quoted.length,2);
  await query(account,{type:"image",count:1,ratio:"1:1",model:"lib-image-2",resolution:"2K"});
  assert.equal(quoted.at(-1).params.settings.quality,"low");
  assert.equal(quoted.at(-1).params.settings.resolution,"2K");
  const extension = JSON.parse(await readFile(new URL("../tools/libtv-credit-extension/manifest.json",import.meta.url)));
  const id = Array.from(createHash("sha256").update(Buffer.from(extension.key,"base64")).digest("hex").slice(0,32),n=>String.fromCharCode(97+parseInt(n,16))).join("");
  assert.match(await readFile(new URL("../public/libtv-credits.js",import.meta.url),"utf8"),new RegExp(id));
});
