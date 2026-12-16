import test from "node:test";
import assert from "node:assert/strict";
import { mountCanvasAccount } from "../public/canvas-account.js";

test("即梦默认在画布显示扫码入口，不弹窗，用户手动验证后才切换账号", async t => {
  const tick = () => new Promise(resolve => setImmediate(resolve));
  let click, resume, opens = 0, focused = 0, polls = 0;
  const popup = {location:{replace(url){ this.href = url; }}, focus(){ focused++; }, close(){ this.closed = true; }};
  const label = {};
  const button = {setAttribute(){}, querySelector:s => s === "[data-account-label]" ? label : null};
  const panel = {setAttribute(){}, addEventListener(_,fn){click = fn;}, remove(){}, querySelector(){}, contains(){return false;}};
  const previous = {fetch:globalThis.fetch, setTimeout:globalThis.setTimeout};
  t.after(() => { Object.assign(globalThis,previous); delete globalThis.document; delete globalThis.window; });
  globalThis.document = {createElement:()=>panel, body:{append(){}}, addEventListener(){}};
  globalThis.window = {addEventListener(){}, setInterval(){}, clearInterval(){}, open(){opens++;return popup;}};
  globalThis.setTimeout = fn => {resume = fn;};
  globalThis.fetch = async path => ({ok:true,json:async () => {
    if (path.endsWith("/connect")) return {flowId:"test",qr:"data:image/gif;base64,TEST",verificationUri:"https://jimeng.jianying.com/ai-tool/cli-auth"};
    if (path.endsWith("/poll")) {
      polls++;
      return {status:"authorized",account:{provider:"Dreamina",version:2,account:"测试"}};
    }
    return {version:1};
  }});
  const ui = mountCanvasAccount(button,{onCatalog(){},refreshQuote(){}});
  const press = attr => click({target:{closest:selector=>{
    assert.ok(!selector.split(",").some(s => !s.trim()),"不允许空选择器");
    return selector.includes("["+attr+"]") ?
    {hasAttribute:name=>name===attr,dataset:attr==="data-login"?{login:"Dreamina"}:{}} : null;}}});
  ui.open();
  await tick();
  press("data-login");
  await tick();
  assert.equal(opens,0);
  assert.match(panel.innerHTML,/即梦授权二维码/);
  assert.match(panel.innerHTML,/滑块/);
  press("data-close");
  assert.ok(panel.hidden);
  assert.ok(!popup.closed);
  assert.match(label.textContent,/等待授权/);
  ui.open();
  press("data-dreamina-verify");
  assert.equal(focused,1);
  assert.equal(opens,1);
  assert.equal(polls,0);
  resume();
  await tick();
  assert.equal(polls,1);
  assert.ok(popup.closed);
  assert.match(label.textContent,/测试/);
  ui.dispose();
});

test("即梦任务可在本机查看结果和失败原因，不打开官网或重复提交", async t => {
  const tick = () => new Promise(resolve => setImmediate(resolve));
  let click;
  const panel={setAttribute(){},addEventListener(_,fn){click=fn;},remove(){},querySelector(){},contains(){return false;}};
  const previous=globalThis.fetch;
  t.after(()=>{ globalThis.fetch=previous;delete globalThis.document;delete globalThis.window; });
  globalThis.document={createElement:()=>panel,body:{append(){}},addEventListener(){}};
  globalThis.window={addEventListener(){},setInterval(){},clearInterval(){},open(){assert.fail("unexpected browser window")}};
  const account={version:"a",provider:"Dreamina",user:"abc",account:"测试",generationAuthorized:true,balance:99};
  const calls=[];
  globalThis.fetch=async (path,init)=>{
    calls.push(path.split("/").at(-1));
    if (path.endsWith("/history")) return Response.json({tasks:[
      {submitId:"one",type:"text2image",status:"success",images:4},{submitId:"two",type:"multimodal2video",status:"fail",failure:"原因 <test>"}]});
    if (path.endsWith("/task")) {
      assert.deepEqual(JSON.parse(init.body), {version:"a",submitId:"one"});
      return Response.json({submitId:"one",status:"success",reportedCredits:1,images:4});
    }
    return Response.json(account);
  };
  const ui=mountCanvasAccount({setAttribute(){},querySelector(){}},{onCatalog(){},refreshQuote(){}});
  const press=(name,dataset={})=>click({target:{closest:()=>({hasAttribute:key=>name===key,dataset})}});
  ui.open();
  await tick();
  press("data-jm-history");
  await tick();
  assert.match(panel.innerHTML,/原因 &lt;test&gt;/);
  press("data-jm-result",{jmResult:"0"});
  await tick();
  assert.match(panel.innerHTML,/回执 1 积分/);
  assert.match(panel.innerHTML,/含 4 张，下载首张/);
  assert.deepEqual(calls,["canvas-account","history","task"]);
  ui.dispose();
});

test("已有即梦授权连接不打开桌面窗口，不启动设备轮询",async t=>{
  const old=globalThis.fetch;
  let click, opens=0;
  const requests=[];
  t.after(()=>{globalThis.fetch=old;delete globalThis.document;delete globalThis.window;});
  const panel={setAttribute(){},addEventListener(_,fn){click=fn;},remove(){},querySelector(){},contains(){return false;}};
  globalThis.document={createElement:()=>panel,body:{append(){}},addEventListener(){}};
  globalThis.window={setInterval(){},clearInterval(){},addEventListener(){},open(){opens++;}};
  globalThis.fetch=async url=>{
    requests.push(url);
    if(url.endsWith("/connect")) return Response.json({status:"authorized",account:{
      version:2,provider:"Dreamina",account:"本机授权",balance:7,generationAuthorized:true}});
    return Response.json({version:1});
  };
  const ui=mountCanvasAccount({setAttribute(){},querySelector(){}},{onCatalog(){},refreshQuote(){}});
  ui.open();
  await new Promise(r=>setImmediate(r));
  click({target:{closest:()=>({hasAttribute:x=>x==="data-login",dataset:{login:"Dreamina"}})}});
  await new Promise(r=>setImmediate(r));
  assert.equal(opens,0);
  assert.deepEqual(requests,["/api/canvas-account","/api/canvas-account/dreamina/connect"]);
  assert.match(panel.innerHTML,/本机授权/);
  ui.dispose();
});
