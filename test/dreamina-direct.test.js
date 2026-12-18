import test from "node:test";
import { agentConfig } from "./fixtures/dreamina-catalog.js";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { duplexPair } from "node:stream";
import {
  beginDreaminaDirect, pollDreaminaDirect, dreaminaDirectMember, dreaminaDirectCookieHeader,
  readDreaminaDirectSession, saveDreaminaDirectSession, clearDreaminaDirectSession
} from "../src/dreamina-direct.js";

const jm = "https://jimeng.jianying.com", dy = "https://open.douyin.com";
const callback = jm + "/passport/web/web_login_success";
const png = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
const confirmed = {status:"confirmed",redirect_url:callback};
const version = "test-version";

function mockProtocol(config = {}) {
  const state = randomUUID(), token = randomUUID(), session = randomUUID();
  const location = new URL("/platform/oauth/connect", dy);
  location.search = new URLSearchParams({client_key:"test",state,redirect_uri:callback});
  const steps = [];
  const verify = (step, ok) => {
    if (!ok) throw Error("模拟协议不匹配 " + step);
    steps.push(step);
  };
  function cookies(response, domain, entries) {
    for (const [name,value] of Object.entries(entries)) {
      response.headers.append("Set-Cookie", name + "=" + value + "; Domain=." + domain + "; Path=/; Secure; HttpOnly");
    }
    return response;
  }
  const reply = data => Response.json({message:"success",data:{error_code:0,...data}});
  const model = {model_list:[{model_name:"Test",model_req_key:"mock"},{model_name:"Seedream 5.5",model_req_key:"high_aes_general_v55"}]};
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const {origin,pathname:p,searchParams:q} = url;
    const h = new Headers(init.headers);
    const jar = h.get("cookie") || "";
    const get = init.method === "GET";
    if (origin === jm && p === "/passport/web/web_login/") {
      verify("start", get && !jar && init.redirect === "manual" && q.get("platform_app_id") === "14942" &&
        q.get("aid") === "513695" && q.get("next") === jm + "/ai-tool/third-party-callback");
      return cookies(new Response(null,{status:config.startCode ?? 302,headers:{location:config.location ?? location.href}}),
        "jianying.com",{passport_csrf_token_wap_state:state,passport_csrf_token:"jm"});
    }
    if (origin === dy && p === "/oauth/get_qrcode/" && init.method === "HEAD") {
      verify("head", !jar && h.get("x-secsdk-csrf-request") === "1" && h.get("x-secsdk-csrf-version") === "1.2.22");
      return cookies(new Response(null,{headers:{"x-ware-csrf-token":"0, test, 1"}}),"douyin.com",{csrf_session_id:"dy"});
    }
    if (origin === dy && ["/oauth/get_qrcode/","/oauth/check_qrcode/"].includes(p)) {
      const poll = p.includes("check");
      verify(poll ? "poll" : "qr", get && q.get("next") === callback && q.get("client_key") === "test" &&
        q.get("state") === state && q.get("aid") === "1128" && q.get("scope") === "user_info" &&
        h.get("x-secsdk-csrf-token") === "test" && jar.includes("csrf_session_id=dy") && !jar.includes(state) &&
        h.get("x-tt-passport-csrf-token") === (poll ? "dy" : "") && (poll
          ? q.get("token") === token && /^\d+$/.test(q.get("timestamp")) && !q.has("need_logo") && !q.has("need_short_url")
          : h.get("referer") === location.href && q.get("need_logo") === "true" && q.get("need_short_url") === "true"));
      if (poll) return reply(config.polls?.shift() ?? confirmed);
      return cookies(reply({token,qrcode:config.qr ?? png}),"douyin.com",{passport_csrf_token:"dy"});
    }
    if (origin === jm && p === "/passport/web/web_login_success") {
      verify("callback", get && init.redirect === "manual" && jar.includes(state) && jar.includes("passport_csrf_token=jm") && !jar.includes("=dy"));
      return cookies(new Response(null,{status:302,headers:{location:config.next ?? "/ai-tool/third-party-callback"}}),
        "jianying.com",{sessionid:session});
    }
    if (origin === jm && p === "/ai-tool/third-party-callback") {
      verify("final", get && init.redirect === "manual" && jar.includes(session));
      const response = cookies(new Response(null),"jianying.com",{sid_tt:session,passport_csrf_token:"fresh"});
      response.headers.append("Set-Cookie", "obsolete=synthetic; Path=/; Max-Age=-1");
      return response;
    }
    if (origin === jm && p === "/passport/account/info/v2/") {
      verify("account", get && jar.includes("sessionid=" + session) && jar.includes("sid_tt=" + session) &&
        h.get("x-tt-passport-csrf-token") === "fresh" && !jar.includes("=dy"));
      if (config.expired) return Response.json({message:"error",data:{error_code:13}});
      return reply({user_id_str:config.uid ?? "1"});
    }
    if (origin === jm && p === "/commerce/v1/benefits/user_credit") {
      verify("balance", init.method === "POST" && h.has("sign") && jar.includes(session) && !jar.includes("=dy"));
      await config.wait;
      return Response.json({ret:config.ret ?? "0",data:{credit:config.credit ?? {vip_credit:2,gift_credit:3,purchase_credit:4}}});
    }
    if (origin === jm && p === "/mweb/v1/creation_agent/v2/get_agent_config") {
      verify("catalog", !jar && !h.has("sign"));
      return Response.json(config.catalog ?? {ret:"0",data:{image_data:model,video_data:model}});
    }
    throw Error("未授权请求");
  };
  return { fetchImpl, steps, privateData: value => [state,token,session].some(x => JSON.stringify(value).includes(x)) };
}

async function tempRoot(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dreamina-test-"));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  return root;
}

test("抖音扫码全流程、凭据隔离、实时积分、串号与退出清除", async t => {
  const config = {polls:[{status:"new"},{status:"scanned"}]};
  const mock = mockProtocol(config);
  const started = await beginDreaminaDirect(version,mock);
  assert.ok(!mock.privateData(started) && started.qr === "data:image/png;base64," + png);
  const poll = () => pollDreaminaDirect(version,started.flowId,false,mock);
  assert.deepEqual(await poll(),{status:"new"});
  assert.deepEqual(await poll(),{status:"scanned"});
  const {auth,member,status} = await poll();
  assert.equal(status,"confirmed");
  assert.ok(!mock.privateData(member));
  assert.equal(member.balance,9);
  assert.deepEqual(mock.steps,["start","head","qr","poll","poll","poll","callback","final","account","balance"]);
  await assert.rejects(poll(),/已过期/);
  assert.ok(!/wap_state|=dy|obsolete/.test(dreaminaDirectCookieHeader(auth)));
  const root = await tempRoot(t);
  const dir = path.join(root,"private");
  const file = path.join(dir,"direct-session.json");
  await saveDreaminaDirectSession(auth,{dir});
  assert.equal((await fs.stat(dir)).mode & 0o777,0o700);
  assert.equal((await fs.stat(file)).mode & 0o777,0o600);
  assert.deepEqual(await fs.readdir(dir),["direct-session.json"]);
  assert.equal(await readDreaminaDirectSession({dir:path.join(root,"other")}),null);
  const saved = await readDreaminaDirectSession({dir});
  config.credit = {vip_credit:0,gift_credit:0,purchase_credit:0};
  assert.equal((await dreaminaDirectMember(saved,mock)).balance,0);
  config.uid = "2";
  await assert.rejects(dreaminaDirectMember(saved,mock),/账号已变化/);
  config.expired = true;
  await assert.rejects(dreaminaDirectMember(saved,mock),/失效.*13/);
  await clearDreaminaDirectSession({dir});
  await clearDreaminaDirectSession({dir});
  assert.equal(await readDreaminaDirectSession({dir}),null);
  await fs.symlink(path.join(root,"untouched"),file);
  await assert.rejects(readDreaminaDirectSession({dir}),{code:"ELOOP"});
  await clearDreaminaDirectSession({dir});
});

test("登录严格拒绝域名、路径、状态和二维码错误，不接受部分授权", async () => {
  for (const config of [
    {startCode:200},{location:"https://open.douyin.com.invalid/platform/oauth/connect"},
    {location:dy+"/invalid"},{qr:"AA=="},{qr:png+"!"},{qr:Buffer.alloc(1048577).toString("base64")}
  ]) await assert.rejects(beginDreaminaDirect(version,mockProtocol(config)),/302|重定向|二维码/);
  for (const [config,pattern] of [
    [{polls:[{...confirmed,redirect_url:callback.replace("jianying.com","jianying.com.invalid")}]},/重定向/],
    [{polls:[{...confirmed,redirect_url:jm+"/invalid"}]},/重定向/],
    [{polls:[{...confirmed,redirect_url:callback+"?state=wrong"}]},/state/],
    [{next:"//invalid.example/"},/重定向/],[{next:callback},/次数/],
    [{polls:[{status:"refused"}]},/拒绝/],[{polls:[{status:"expired"}]},/过期/],
    [{polls:[{status:"new",error_code:7}]},/7/],[{credit:{}},/分项/],[{ret:0},/业务码/],[{expired:true},/失效/]
  ]) {
    const mock = mockProtocol(config);
    const {flowId} = await beginDreaminaDirect(version,mock);
    await assert.rejects(pollDreaminaDirect(version,flowId,false,mock),pattern);
    await assert.rejects(pollDreaminaDirect(version,flowId,false,mock),/已过期/);
  }
});

test("版本不匹配、过期、并发确认与在途取消均不能提交登录", async t => {
  const gate = Promise.withResolvers();
  const mock = mockProtocol({wait:gate.promise,qr:"/9j/"});
  const {flowId} = await beginDreaminaDirect(version,mock);
  await assert.rejects(pollDreaminaDirect("stale",flowId,false,mock),/版本/);
  const pending = pollDreaminaDirect(version,flowId,false,mock);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(mock.steps.at(-1),"balance");
  await assert.rejects(pollDreaminaDirect(version,flowId,false,mock),/正在/);
  await pollDreaminaDirect(version,flowId,true,mock);
  gate.resolve();
  await assert.rejects(pending,/取消/);
  const next = await beginDreaminaDirect(version,mock);
  t.mock.method(Date,"now",() => next.until);
  await assert.rejects(pollDreaminaDirect(version,next.flowId,false,mock),/过期/);
});

// Exercise Node's HTTP parser and server.js over paired streams, without binding
// a port or ever sending a test authorization to the user's running service.
test("画布直连回环接口隔离 CLI、拒绝跨源、不回显凭据", async t => {
  const root = await tempRoot(t);
  const config = {};
  const mock = mockProtocol(config);
  const env = { ...process.env };
  t.after(() => { process.env = env; });
  process.env = {
    ...env, DREAMINA_CLI_BIN:path.join(root,"no-cli"), LIBTV_AUTH_DIR:path.join(root,"cli"), DREAMINA_AUTH_DIR:path.join(root,"direct"),
    WORKFLOW_PRODUCTION_STATE_DIR:path.join(root,"state"),
    WORKFLOW_GROUNDING_KEY:randomBytes(32).toString("hex"),
    WORKFLOW_CHARACTER_BOUNDARY_KEY:randomBytes(32).toString("hex")
  };
  let server;
  t.mock.method(globalThis,"fetch",mock.fetchImpl);
  t.mock.method(http.Server.prototype,"listen",function () { server = this; return this; });
  await import("../server.js");
  t.after(() => server.emit("close"));
  async function request(body, expected = 200, remote = "127.0.0.1", origin = "http://localhost", route, headers = {}) {
    const [client, socket] = duplexPair();
    socket.remoteAddress = remote;
    server.emit("connection", socket);
    const response = await new Promise((resolve,reject) => {
      const req = http.request({
        createConnection:() => client, method:body ? "POST" : "GET",
        path:route ?? ("/api/canvas-account" + (body ? "/dreamina/direct" : "")),
        headers:{host:"localhost",origin,"content-type":"application/json",connection:"close",...headers}
      },resolve);
      req.on("error",reject);
      req.end(JSON.stringify(body));
    });
    let text = "";
    for await (const chunk of response) text += chunk;
    assert.equal(response.statusCode,expected);
    if (!route && expected !== 403) assert.equal(response.headers["cache-control"],"no-store");
    assert.ok(!mock.privateData(text) && !/passport_csrf_token|sessionid|sid_tt/.test(text));
    return JSON.parse(text);
  }
  assert.equal((await request(undefined,200,undefined,undefined,"/api/health")).ok,true);
  const { version } = await request();
  const start = {action:"start",version};
  await request(start,403,"192.0.2.1");
  await request(start,403,"::1","https://invalid.example");
  await request({...start,version:"wrong"},409);
  await request({...start,action:"submit"},400);
  assert.equal(mock.steps.length,0);
  const {flowId} = await request(start);
  const confirmed = await request({version,flowId,action:"poll"});
  assert.equal(confirmed.status,"confirmed");
  assert.equal(confirmed.balance,9);
  assert.equal((await request({action:"status",version})).account,confirmed.account);
  assert.equal((await request({action:"catalog",version})).images[0].key,"mock");
  assert.equal((await request()).provider,null);
  await assert.rejects(fs.stat(process.env.LIBTV_AUTH_DIR),{code:"ENOENT"});
  const second = await request(start);
  await request({version,flowId:second.flowId,action:"cancel"});
  await request({version,flowId:second.flowId,action:"poll"},400);
  await fs.mkdir(process.env.LIBTV_AUTH_DIR,{mode:0o700});
  const storeFile = path.join(process.env.LIBTV_AUTH_DIR,"authorization.json");
  await fs.writeFile(storeFile,JSON.stringify({schemaVersion:2,activeProvider:"Lovart",accounts:{Lovart:{user:"other"}}}));
  config.catalog = agentConfig();
  const active = await request({version,action:"activate",revision:confirmed.revision});
  assert.equal(active.account.mode,"direct");
  assert.equal(active.account.generationAuthorized,true);
  assert.equal(active.account.dreaminaCatalog.images[0].id,"5.5");
  assert.ok(!mock.privateData(await fs.readFile(storeFile,"utf8")));
  const refreshed = await request();
  assert.equal(refreshed.balance,9);
  assert.equal(refreshed.dreaminaCatalog.images.length,18);
  assert.equal(refreshed.dreaminaCatalog.videos.length,17);
  assert.deepEqual(refreshed.dreaminaCatalog.videos.find(v=>v.id==="dreamina_vidu_q4").resolutions,["720P","2K"]);
  for (const [kind,model,fields] of [
    ["characterReferenceImages","jm_image_model_gg_bp_3",{imageSize:"4K"}],
    ["shotVideo","dreamina_vidu_q4",{resolution:"1080P"}],
    ["shotVideo","first_frame_only",{resolution:"720p"}]
  ]) {
    const result = await request({kind,input:{accountVersion:refreshed.version,...fields}},400,undefined,undefined,
      "/api/tasks/create",{[kind==="shotVideo"?"x-mimo-dreamina-video-model":"x-mimo-dreamina-image-model"]:model});
    assert.match(result.error,/分辨率|未返回支持/);
  }
  assert.equal(refreshed.provider,"Dreamina");
  assert.equal(refreshed.generationAuthorized,true);
  assert.notEqual(refreshed.version,version);
  const bad = await request({kind:"characterReferenceImages",input:{accountVersion:refreshed.version,
    modelOverrides:{imageGeneration:{provider:"Dreamina",model:"5.0"}}}},400,undefined,undefined,
    "/api/tasks/create",{"x-mimo-dreamina-image-model":"5.5"});
  assert.match(bad.error,/型号冲突/);
  const exit = await request({version:refreshed.version,action:"disconnect",revision:confirmed.revision});
  assert.equal(exit.canvas.provider,"Lovart");
  assert.equal(exit.canvas.saved.Dreamina,null);
  assert.equal((await request({version:exit.canvas.version,action:"status"})).connected,false);
  await request({version,action:"disconnect",revision:confirmed.revision},409);
  assert.equal(await readDreaminaDirectSession(),null);
});

test("画布抖音直连显示扫码状态和余额，显式激活后才切换生成账号", async t => {
  const { mountCanvasAccount } = await import("../public/canvas-account.js");
  let click, next, step = 0;
  const panel = {setAttribute(){},remove(){},contains(){return false;},querySelector(){},
    addEventListener(_,fn){click = fn;}};
  const label = {};
  const button = {setAttribute(){},querySelector:key => key === "[data-account-label]" ? label : null};
  globalThis.document = {createElement:()=>panel,body:{append(){}},addEventListener(){}};
  globalThis.window = {setInterval(){},clearInterval(){},addEventListener(){}};
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  t.mock.method(globalThis,"setTimeout",fn => { next = fn; });
  const calls = [];
  t.mock.method(globalThis,"fetch",async (path,init) => {
    if (path === "/api/canvas-account") return Response.json({
      version, provider:"Dreamina", account:"CLI", balance:42, generationAuthorized:true, supportsDreaminaDirect:true
    });
    assert.equal(path,"/api/canvas-account/dreamina/direct");
    const {action} = JSON.parse(init.body);
    calls.push(action);
    if (action === "start") return Response.json({qr:"data:image/png;base64," + png,flowId:"test",until:Date.now()+20000});
    if (action === "poll" && step < 2) return Response.json({status:["new","scanned"][step++]});
    if (action === "poll") return Response.json({status:"confirmed",connected:true,balance:9,account:"只读测试"});
    if (action === "activate") return Response.json({account:{version:"next",provider:"Dreamina",mode:"direct",generationAuthorized:true,account:"已激活",balance:9,dreaminaCatalog:{connected:true,mode:"direct"}}});
    if (action === "disconnect") return Response.json({connected:false,canvas:{version:"after",provider:null}});
    if (action === "catalog") return Response.json({images:[{name:"<test>"}],videos:[]});
    return Response.json({connected:false});
  });
  let adopted = 0;
  const ui = mountCanvasAccount(button,{onCatalog(){adopted++;},refreshQuote(){}});
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const press = async jmDirect => {
    click({target:{closest:()=>({hasAttribute:()=>false,dataset:{jmDirect}})}});
    await tick();
  };
  ui.open();
  await tick();
  assert.match(panel.innerHTML,/即梦抖音扫码直连/);
  await press("start");
  assert.match(panel.innerHTML,/即梦抖音登录二维码/);
  next(); await tick();
  assert.match(panel.innerHTML,/请用抖音扫码/);
  next(); await tick();
  assert.match(panel.innerHTML,/已扫码/);
  next(); await tick();
  assert.match(panel.innerHTML,/只读测试 · 9 积分/);
  assert.match(label.textContent,/CLI/);
  await press("catalog");
  assert.match(panel.innerHTML,/&lt;test&gt;/);
  assert.match(panel.innerHTML,/设为生成账号/);
  assert.equal(adopted,1);
  await press("activate");
  assert.match(label.textContent,/已激活/);
  assert.match(panel.innerHTML,/当前使用/);
  await press("disconnect");
  assert.doesNotMatch(panel.innerHTML,/只读测试/);
  assert.equal(adopted,3);
  assert.deepEqual(calls,["status","start","poll","poll","poll","catalog","activate","disconnect"]);
  ui.dispose();
});
