import test from "node:test";
import assert from "node:assert/strict";
import { comparisonSamples, storyboardCanvasHtml } from "../public/storyboard-canvas.js";
import { loadAppUi, uiFixture } from "./helpers/app-ui-harness.js";

const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

test("文字分镜按签发顺序上画布；只有选中镜头展开参考图，正文作为文本显示", () => {
  const { animationPlan: plan } = uiFixture();
  const [first, second] = plan.shotPlan;
  first.beats[0].visibleAction = "<input autofocus>";
  const states = { [second.shotId]: { status: "ready", result: { outputUrl: "/sample.mp4" } } };
  const html = storyboardCanvasHtml(plan, first.shotId, id => states[id], escape);
  assert.deepEqual([...html.matchAll(/data-sc-shot="([^"]+)"/g)].map(m => m[1]), plan.shotPlan.map(s => s.shotId));
  assert.equal((html.match(/class="sc-refs"/g) || []).length, 1);
  assert.match(html, /class="sc-inspector"[^>]*>\s*<div class="sc-refs">/);
  assert.match(html, /data-sc-framing/);
  assert.ok(html.indexOf('class="sc-refs"') < html.indexOf("data-sc-editor"));
  assert.match(html, /&lt;input autofocus>/);
  assert.doesNotMatch(html, /<input autofocus>|data-generate-shot-video/);
  assert.match(html, /src="\/sample\.mp4#t=0\.1"/);
});

test("选中视频带声音播放已采用的样片，播放控件仅出现在该节点", () => {
  const { animationPlan: plan } = uiFixture();
  const [first,second]=plan.shotPlan;
  const item = {status:"ready",selectedIndex:1,result:{videos:[{outputUrl:"/old.mp4"},{outputUrl:"/adopted.mp4"}]}};
  const html = storyboardCanvasHtml(plan,first.shotId,id=>[first.shotId,second.shotId].includes(id)?item:null,escape);
  const covers = [...html.matchAll(/<video ([^>]+)>/g)].map(match=>match[1]);
  assert.equal(covers.length,2);
  assert.match(covers[0],/playsinline .*src="\/adopted\.mp4"/);
  assert.doesNotMatch(covers[0],/\bmuted\b/);
  assert.match(covers[1],/muted .*src="\/adopted\.mp4#t=0\.1"/);
  assert.equal((html.match(/class="sc-player"/g) || []).length,1);
  assert.match(html,/<\/button><div class="sc-player"/);
  assert.match(html,/type="range" data-player-seek/);
  assert.doesNotMatch(storyboardCanvasHtml(plan,first.shotId,()=>null,escape),/class="sc-player"/);
});

test("并排比较保留真实候选索引与服务器历史恢复限制，合并重复文件", () => {
  const item = { status: "ready", selectedIndex: 2, result: { videos: [{}, { url: "/a" }, { outputUrl: "/b" }] } };
  const history = { versions: [
    { revision: "clip-r3", selectedIndex: 0, videos: [{ index: 0, outputUrl: "/b" }], restorable: true },
    { revision: "clip-r2", selectedIndex: 1, videos: [{ index: 1, outputUrl: "/c" }], restorable: false, reason: "上游已变化" },
    { revision: "clip-r1", selectedIndex: 3, videos: [{ index: 1, outputUrl: "/d" }], restorable: true }
  ] };
  const samples = comparisonSamples(item, history);
  assert.deepEqual(samples.map(v => v.key), ["1", "2", "clip-r2"]);
  assert.equal(samples[1].adopted, true);
  assert.equal(samples[2].blocked, "上游已变化");
  assert.deepEqual(comparisonSamples({ ...item, status: "running" }, null), []);
});

test("单镜用图替换本次请求对应的角色和场景，保留共用图，勾选项控制实际送出的图片", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  const plan = app.state.animationPlans.V2, shot = plan.shotPlan[0];
  const role = plan.characterReferencePrompts.find(r => shot.beats.some(b => b.characters.includes(r.characterName)));
  const place = plan.visualDesign.locations.find(r => r.sourceSceneIds.includes(shot.sourceSceneIds[0]));
  const image = suffix => "data:image/png;base64," + suffix;
  role.referenceImageDataUrl = image("YQ==");
  plan.locationReferences = [{ locationName: place.name, referenceImageDataUrl: image("Yg==") }];
  const before = JSON.stringify(plan);
  const generation = app.state.shotVideoGeneration;
  generation.referenceAssets = [
    { id: "r", source: "upload", mediaType: "image", slotType: "角色", slotName: role.characterName, dataUrl: image("Yw==") },
    { id: "s", source: "upload", mediaType: "image", slotType: "场景", slotName: place.name, dataUrl: image("ZA==") }
  ];
  const imageUrls = () => app.allReferenceAssetDescriptors(shot.shotId).filter(a => a.mediaType === "image").map(a => a.dataUrl);
  assert.deepEqual([...imageUrls()], [image("Yw=="), image("ZA==")]);
  generation.includeCharacterReferences = false;
  assert.deepEqual([...imageUrls()], [image("ZA==")]);
  generation.includeCharacterReferences = true;
  generation.referenceAssets = [];
  assert.deepEqual([...imageUrls()], [image("YQ=="), image("Yg==")]);
  assert.equal(JSON.stringify(plan), before);
});

test("分场页与画布使用独立路由，已有分镜可往返查看", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  app.renderRoute();
  assert.equal(app.elements.openCanvas.classList.contains("hidden"), false);
  assert.match(app.elements.animationPlan.innerHTML, /data-canvas-shot="A01"/);
  assert.doesNotMatch(app.elements.animationPlan.innerHTML, /class="sc-board"/);
  app.location.pathname = "/story/V2/canvas";
  app.renderRoute();
  assert.match(app.elements.canvasHost.innerHTML, /class="sc-board"/);
  assert.equal(app.elements.storyPage.classList.contains("hidden"), true);
  assert.equal(app.elements.canvasPage.classList.contains("hidden"), false);
  app.location.pathname = "/story/V2";
  app.renderRoute();
  assert.equal(app.elements.canvasHost.innerHTML, "");
  assert.equal(app.elements.storyPage.classList.contains("hidden"), false);
});

test("分镜尚未生成或属于旧版本时，画布地址返回对应分场页", async () => {
  const app = await loadAppUi({ story: true });
  for (const plan of [null, { promptSchemaVersion: "3.0" }]) {
    app.state.animationPlans.V2 = plan;
    app.location.pathname = "/story/V2/canvas";
    app.renderRoute();
    assert.equal(app.location.pathname, "/story/V2");
    assert.equal(app.elements.openCanvas.classList.contains("hidden"), true);
    assert.equal(app.elements.canvasHost.innerHTML, "");
    assert.equal(app.elements.storyPage.classList.contains("hidden"), false);
  }
});

test("画布的文字和图片按连线进入镜头，单镜用图替换自己的槽位，跨镜成为附加图", async () => {
  const {materialNodesForShot,shotNodeInputs,composedShotPrompt} = await import("../public/storyboard-material-nodes.js");
  const nodes=new Map();
  const ref={type:"角色",name:"角色甲",image:"original.jpg"};
  const [script,photo]=materialNodesForShot(nodes,{shotId:"A01"},[ref]);
  script.text="本镜动作"; script.targets.add("A02");
  nodes.set("note",{type:"text",home:"A02",text:"  固定机位  ",targets:new Set(["A01"])});
  assert.equal(composedShotPrompt("本镜动作",nodes,"A01"),"本镜动作\n\n固定机位");
  assert.equal(composedShotPrompt("",nodes,"A02"),"本镜动作");
  photo.targets.add("A02");
  assert.deepEqual(shotNodeInputs(nodes,"A01").images,[]);
  assert.equal(shotNodeInputs(nodes,"A02").images[0].dataUrl,"original.jpg");
  photo.asset={mediaType:"image",source:"upload",name:"新图",dataUrl:"new.jpg"};
  assert.equal(shotNodeInputs(nodes,"A01").images[0].slotName,ref.name);
  assert.equal(shotNodeInputs(nodes,"A02").images[0].slotName,undefined);
  photo.targets.delete("A01"); script.targets.delete("A01");
  assert.equal(shotNodeInputs(nodes,"A01").omitted[0].name,ref.name);
  assert.equal(composedShotPrompt("本镜动作",nodes,"A01"),"固定机位");
  assert.equal(composedShotPrompt(" 原有提示词 ",null,"A01"),"原有提示词");
});

test("角色卡保留绑定角色名，换图只更新图片和文件来源", async () => {
  const {materialNodesForShot, materialTitle, shotNodeInputs} = await import("../public/storyboard-material-nodes.js");
  const shot = {shotId:"A01"}, nodes = new Map();
  const roles = ["小白子","小鲸鱼"].map(name => ({type:"角色",name}));
  const [,white,whale] = materialNodesForShot(nodes,shot,roles);
  whale.asset = {name:"小白子.png",dataUrl:"local-image",mediaType:"image"};
  assert.deepEqual([materialTitle(white),materialTitle(whale)],["小白子","小鲸鱼"]);
  assert.equal(shotNodeInputs(nodes,"A01").images[0].slotName,"小鲸鱼");
  assert.equal(materialTitle({label:"参考图片",asset:whale.asset}),"小白子.png");
  materialNodesForShot(nodes,shot,[roles[0],{...roles[1],image:"shared",fileName:"共用图.png"}]);
  assert.equal(nodes.size,3);
  assert.equal(whale.slot.fileName,"共用图.png");
});

test("运行中的视频节点显示骨架，空闲及失败的节点可以继续查看内容", () => {
  const {animationPlan:plan} = uiFixture();
  const html = storyboardCanvasHtml(plan,plan.shotPlan[0].shotId,
    id => ({status:id === plan.shotPlan[0].shotId ? "running" : "error"}),escape);
  assert.equal((html.match(/class="sc-node-skeleton"/g) || []).length,1);
  assert.equal((html.match(/aria-busy="true"/g) || []).length,1);
  assert.match(html,/正在生成视频/);
});

test("空白选中态随画布恢复，旧草稿仍打开原镜头", async () => {
  const {restoreCanvas,captureCanvas} = await import("../public/storyboard-canvas-draft.js");
  const plan = {shotPlan:[{shotId:"A01"}]};
  const view = {shotId:"A01",x:0,y:0,scale:1,deselected:true};
  const snapshot = captureCanvas(view,new Map());
  const restore = draft => {
    const restored = {};
    restoreCanvas(restored,draft,plan,new Map(),()=>[]);
    return restored;
  };
  assert.equal(restore(snapshot).deselected,true);
  delete snapshot.deselected;
  assert.equal(restore(snapshot).deselected,false);
  assert.equal(restore(snapshot).shotId,"A01");
});

test("整理预览期间自动保存的仍是用户布局和原始视口", async () => {
  const {captureCanvas}=await import("../public/storyboard-canvas-draft.js");
  const node={id:"n",home:"A01",type:"text",custom:true,label:"备注",text:"等她坐下",targets:new Set(["A01"]),dx:32,dy:90};
  const view={shotId:"A01",nodes:new Map([["n",node]]),offsets:new Map([["A01",{x:2,y:4}]]),groups:[["A01","n"]],
    layoutPreview:{x:103,y:-52,scale:1.5},x:-1000,y:200,scale:.09};
  const saved=captureCanvas(view,new Map());
  assert.deepEqual([saved.x,saved.y,saved.scale],[103,-52,1.5]);
  assert.deepEqual(saved.offsets,[["A01",{x:2,y:4}]]);
  assert.deepEqual(saved.groups,[["A01","n"]]);
  assert.equal(saved.nodes[0].dx,32);
});

test("画布按素材短边与实际比例排版，混合方向的输入节点互不遮挡", async () => {
  const {mediaNodeSize, packInputs} = await import("../public/storyboard-canvas-geometry.js");
  const sizes = [[1920,1080],[928,1232],[0,0],[1080,1920],[1920,1080],[2400,1000],[1,1]].map(([w,h]) => mediaNodeSize(w,h));
  assert.deepEqual(sizes.slice(0,4), [{width:622,height:350},{width:350,height:465},{width:350,height:350},{width:350,height:622}]);
  const nodes = sizes.map((size,id) => ({id,size}));
  const {boxes,laneWidth} = packInputs(nodes, n => n.size);
  for (const [id, a] of boxes) {
    assert.ok(a.x >= -laneWidth && a.x + a.width <= -120);
    for (const [other,b] of boxes) {
      if (id >= other) continue;
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    }
  }
});

test("旧版画布按原来的镜头顺序和拖动偏移还原节点中心", async () => {
  const {compactCanvasCenters} = await import("../public/storyboard-canvas-geometry.js");
  const shots = [{shotId:"A01"},{shotId:"A02"}];
  const nodes = new Map([["t",{id:"t",home:"A01",dy:13}],["i",{id:"i",home:"A01",dx:8}]]);
  const positions = compactCanvasCenters(shots,nodes,new Map([["A01",{x:60,y:15}]]));
  assert.deepEqual([...positions.values()],[{x:453,y:79},{x:105,y:6},{x:113,y:135},{x:969,y:64}]);
});
