import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { closeCanvasModelMenu, showCanvasModelMenu } from "../public/canvas-model-menu.js";
import { rememberTaskSnapshot } from "../public/task-status-ui.js";
import { uiTask } from "./helpers/app-ui-harness.js";

test("长菜单按系列分组，键盘跳过标题，选中的模型和来源保持一致",t=>{
  let menu, selected;
  const document = new EventTarget();
  document.body = {append:node=>{menu=node;}};
  document.createElement = ()=>Object.assign(new EventTarget(),{
    style:{},setAttribute(){},remove(){},scrollHeight:400,offsetHeight:400,offsetWidth:420,
    querySelectorAll(selector) {
      assert.equal(selector,"button:enabled");
      return this.buttons;
    },
    querySelector(selector) {
      this.buttons ??= [...this.innerHTML.matchAll(/aria-checked="(true|false)"[^>]+data-choice="(\d+)"/g)]
        .map(([,current,choice])=>({current:current==="true",dataset:{choice},focus(){document.activeElement=this;},
          hasAttribute:()=>false,closest(){return this;}}));
      return selector.includes("aria-checked") ? this.buttons.find(b=>b.current) : this.buttons[0];
    }
  });
  const globals = {document,window:Object.assign(new EventTarget(),{innerWidth:1200,innerHeight:900}),
    ResizeObserver:class {observe(){} disconnect(){}}};
  for (const [key,value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>{if (old) Object.defineProperty(globalThis,key,old); else delete globalThis[key];});
    globalThis[key] = value;
  }
  t.after(closeCanvasModelMenu);
  function open(label,items) {
    const trigger = {closest:()=>null,setAttribute(){},removeAttribute(){},
      getBoundingClientRect:()=>({width:100,height:30,top:200,bottom:230,left:40})};
    showCanvasModelMenu(trigger,{label,options:()=>items,select:item=>{selected=item;},escape:String});
  }
  function key(key,index) {
    const event = Object.assign(new Event("keydown",{cancelable:true}),{key});
    menu.dispatchEvent(event);
    assert.equal(event.defaultPrevented,true);
    assert.equal(document.activeElement,menu.buttons[index]);
  }
  const model = name=>({provider:"Dreamina",model:name,name,source:"即梦官网",icon:"",current:false});
  const other = {...model("Local"),provider:"LocalH3",current:true};
  const items = [other,...["HappyHorse 1.1","即梦 Seedance 2.5","PixVerse V7","Seedance 2.0"].map(model)];
  open("视频模型",items);
  assert.equal(menu.buttons.length,items.length);
  assert.equal((menu.innerHTML.match(/role="menuitemradio"/g)||[]).length,items.length);
  assert.deepEqual([...menu.innerHTML.matchAll(/class="sc-model-group" role="presentation">([^<]+)/g)].map(m=>m[1]),
    ["Seedance","HappyHorse","其他即梦视频模型"]);
  assert.equal(document.activeElement,menu.buttons[0]);
  key("ArrowDown",1);
  key("ArrowUp",0);
  key("ArrowUp",4);
  key("Home",0);
  key("End",4);
  key("ArrowUp",3);
  const click = new Event("click");
  Object.defineProperty(click,"target",{value:document.activeElement});
  menu.dispatchEvent(click);
  assert.equal(selected,items[1]);
  open("图片模型",["Other","Seedream 5.5","Seedream 4.5","Seedream 3.1"].map(model));
  assert.match(menu.innerHTML,/Seedream \/ 图片系列.*Seedream 5.5.*Seedream 4.5.*其他即梦图片模型/);
  open("视频模型",items.slice(0,3));
  assert.doesNotMatch(menu.innerHTML,/sc-model-group/);
  open("视频模型",items.map(item=>({...item,provider:"LibTV"})));
  assert.doesNotMatch(menu.innerHTML,/sc-model-group/);
});

test("即梦生图、视频及手动找回成功后异步刷新余额，失败或无关平台不触发",async ()=>{
  const app = await readFile(new URL("../public/app.js",import.meta.url),"utf8");
  const section = (from,to)=>app.slice(app.indexOf(from),app.indexOf(to,app.indexOf(from)));
  const events = [];
  const noop = ()=>{};
  const context = {
    canvasAccount:{refresh(){events.push("refresh");return new Promise(()=>{});}},
    state:{production:{projectId:"project",runId:"run"},taskSnapshots:{},providers:{}},
    rememberTaskSnapshot,applyTaskMediaStatus:noop,scheduleDirectorAgentRefresh:noop,
    browserWorkspace:{epoch:0,isCurrent:()=>true},shotVideoArtifactId:noop,beginArtifactRequest:()=>({}),
    crypto,api:async()=>({content:{}}),assertCurrentProductionRequest:noop,
    acceptProductionCommit:()=>events.push("commit"),setShotVideoStateItem:noop,updateShotVideoResult:noop,
    renderShotVideoModalResults:noop,ensureCanvasToasts:()=>({show:noop}),finishArtifactRequest:noop,
    scheduleShotVideoHistoryRefresh:noop
  };
  runInNewContext(section("function updateTaskSnapshot(","function applyTaskMediaStatus(")+
    section("async function recoverShotVideoForCanvas(","async function adoptUpscaledShotVideoForCanvas("),context);
  for (const [kind,stage] of [["characterReferenceImages","imageGeneration"],["locationReferenceImages","imageGeneration"],["shotVideo","shotVideo"]]) {
    const task = uiTask(kind,"completed",{modelSnapshot:{[stage]:{provider:"Dreamina"}}});
    context.updateTaskSnapshot({...task,status:"running"},{render:false});
    context.updateTaskSnapshot(task,{render:false});
  }
  context.updateTaskSnapshot(uiTask("shotVideo","failed",{modelSnapshot:{shotVideo:{provider:"Dreamina"}}}),{render:false});
  context.updateTaskSnapshot(uiTask("shotVideo","completed",{modelSnapshot:{shotVideo:{provider:"LibTV"}}}),{render:false});
  await context.recoverShotVideoForCanvas("V2","A01","test","Dreamina");
  context.api = async()=>{throw Error("未完成");};
  await context.recoverShotVideoForCanvas("V2","A01","test","Dreamina");
  assert.deepEqual(events,["refresh","refresh","refresh","commit","refresh"]);
});
