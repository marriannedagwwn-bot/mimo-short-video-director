import test from "node:test";
import assert from "node:assert/strict";
import { canvasDefaultNodes, comparisonSamples, storyboardCanvasHtml } from "../public/storyboard-canvas.js";
import { mountMaterialNodes } from "../public/storyboard-material-nodes.js";
import { loadAppUi, uiFixture, uiTask } from "./helpers/app-ui-harness.js";

const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

test("视频节点按签发顺序上画布，空封面只显示播放图标", () => {
  const { animationPlan: plan } = uiFixture();
  const [first, second] = plan.shotPlan;
  first.beats[0].visibleAction = "<input autofocus>";
  first.storyPurpose = "";
  const states = { [second.shotId]: { status: "ready", result: { outputUrl: "/sample.mp4" } } };
  const html = storyboardCanvasHtml(plan, first.shotId, id => states[id], escape);
  assert.deepEqual([...html.matchAll(/data-sc-shot="([^"]+)"/g)].map(m => m[1]), plan.shotPlan.map(s => s.shotId));
  assert.equal((html.match(/class="sc-refs"/g) || []).length, 1);
  assert.match(html, /class="sc-inspector"[^>]*>\s*<div class="sc-refs">/);
  assert.match(html, /data-sc-framing/);
  assert.ok(html.indexOf('class="sc-refs"') < html.indexOf("data-sc-editor"));
  assert.match(html, /title="&lt;input autofocus> · \d+ 秒"/);
  const cover = html.match(/<span class="sc-cover">([\s\S]*?)<\/button>/)[1];
  assert.match(cover, /class="sc-video-play-icon"/);
  assert.equal(cover.replace(/<[^>]+>/g, "").trim(), "");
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

test("单镜用图替换本次请求对应的角色和场景，保留共用图，连线控制实际送出的图片", async () => {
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
  generation.referenceAssets.push(
    { mediaType: "image", source: "upload", imageRole: "view", dataUrl: image("ZA==") },
    { mediaType: "image", source: "upload", imageRole: "view", dataUrl: image("ZA==") }
  );
  assert.deepEqual(Array.from(app.allReferenceAssetDescriptors(shot.shotId), asset => asset.imageRole), ["character", "location", "view"]);
  generation.referenceAssets.splice(2);
  const nodes = new Map(canvasDefaultNodes(plan, shot, generation.referenceAssets).map(n => [n.id, n]));
  app.setCanvasNodesForTest(nodes);
  const roleNode = [...nodes.values()].find(n => n.slot?.name === role.characterName);
  roleNode.targets.delete(shot.shotId);
  assert.deepEqual([...imageUrls()], [image("ZA==")]);
  roleNode.targets.add(shot.shotId);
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
  assert.equal(shotNodeInputs(nodes,"A02").images[0].imageRole,"character");
  assert.equal(shotNodeInputs(nodes,"A02").images[0].subjectName,ref.name);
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

test("生成中的视频封面只显示圆环，失败节点仍标明原因", () => {
  const {animationPlan:plan} = uiFixture();
  const html = storyboardCanvasHtml(plan,plan.shotPlan[0].shotId,
    id => id === plan.shotPlan[0].shotId ? {status:"running"} : {status:"error",message:"生成请求超时"},escape);
  const cover = html.match(/<span class="sc-cover">([\s\S]*?)<\/button>/)[1];
  assert.match(cover, /class="sc-video-spinner"/);
  assert.doesNotMatch(cover, /sc-node-skeleton|sc-video-play-icon/);
  assert.equal(cover.replace(/<[^>]+>/g, "").trim(), "");
  assert.equal((html.match(/aria-busy="true"/g) || []).length,1);
  assert.match(html,/aria-description="正在生成视频"/);
  assert.match(html,/生成请求超时/);
});

test("生成失败时画布只提供该任务所属平台的查询入口", () => {
  const {animationPlan:plan} = uiFixture();
  const markup = data => storyboardCanvasHtml(plan, null, () => ({status:"error",taskId:"task-1",...data}), escape);
  assert.match(markup({provider:"Lovart",remoteProjectId:"project-1"}), /www\.lovart\.ai\/canvas\?projectId=project-1/);
  assert.match(markup({provider:"Lovart",remoteProjectId:"project-1"}), /data-provider="Lovart"/);
  assert.doesNotMatch(markup({provider:"Lovart"}), /data-sc-recover=/);
  assert.match(markup({provider:"LibTV"}), /data-task-id="task-1"/);
  assert.doesNotMatch(markup({provider:"Veo"}), /data-sc-recover=/);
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

test("画布视频底部参数随草稿保存与恢复，并兼容从旧草稿当前镜迁移", async () => {
  const { captureCanvas, restoreCanvas, mergeCanvasVideoParameters } = await import("../public/storyboard-canvas-draft.js");
  const plan = { shotPlan: [{ shotId: "A01" }, { shotId: "A02" }] };
  const merged = mergeCanvasVideoParameters(
    { outputAspectRatio: "16:9", count: 1, resolutions: { "Seedance:m1": "480p" } },
    { outputAspectRatio: "9:16", count: 3, resolutions: { "Seedance:m2": "720p" } }
  );
  assert.deepEqual(merged, {
    outputAspectRatio: "9:16",
    count: 3,
    resolutions: { "Seedance:m1": "480p", "Seedance:m2": "720p" }
  });

  const view = { shotId: "A01", x: 0, y: 0, scale: 1, videoParameters: merged };
  const snapshot = captureCanvas(view, new Map());
  assert.deepEqual(snapshot.videoParameters, merged);
  const restored = {};
  restoreCanvas(restored, snapshot, plan, new Map(), () => []);
  assert.deepEqual(restored.videoParameters, merged);

  // 旧草稿没有顶层 videoParameters 时，从保存时所在镜头的草稿迁移
  const legacySnapshot = captureCanvas({ shotId: "A01", x: 0, y: 0, scale: 1 }, new Map([
    ["k1", { shotId: "A01", text: "第一镜", count: 2, outputAspectRatio: "9:16", resolutions: { "Seedance:m1": "480p" } }],
    ["k2", { shotId: "A02", text: "第二镜", count: 1, resolutions: {} }]
  ]));
  delete legacySnapshot.videoParameters;
  const legacyRestored = {};
  restoreCanvas(legacyRestored, legacySnapshot, plan, new Map(), () => []);
  assert.deepEqual(legacyRestored.videoParameters, {
    outputAspectRatio: "9:16",
    count: 2,
    resolutions: { "Seedance:m1": "480p" }
  });
});

test("画布视频节点底部修改画幅、分辨率和生成数量后，切换后续及已访问镜头均保持同一套设置", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  const plan = app.state.animationPlans.V2;
  assert.ok(plan.shotPlan.length >= 3, "fixture 需要至少 3 个镜头");
  const [first, second, third] = plan.shotPlan;
  app.state.production.artifacts["animationPlan:V2"] = {
    artifactId: "animationPlan:V2", status: "current", revision: "animationPlan-V2-r1",
    contentDigest: "c".repeat(64), mediaNamespace: "project/run/animationPlan-V2-r1"
  };
  app.state.providers = {
    Seedance: {
      configured: true,
      resolutionDefaults: { "doubao-seedance-2-0-260128": { value: "720p" } }
    }
  };
  app.state.modelStages = {
    ...(app.state.modelStages || {}),
    shotVideo: { provider: "Seedance", model: "doubao-seedance-2-0-260128" },
    animationPlan: { provider: "MiMo", model: "mimo-v2.5" }
  };
  app.elements.shotVideoCount.options = [
    { value: "1", textContent: "1 条" },
    { value: "2", textContent: "2 条" },
    { value: "3", textContent: "3 条" },
    { value: "4", textContent: "4 条" }
  ];
  app.setCanvasNodesForTest(new Map(), {
    showShot() {},
    refreshMaterials() {},
    update() {},
    inspector() {},
    root: { scrollIntoView() {}, querySelector() { return null; } },
    imagePending: () => false
  });
  app.canvasViewForTest().variantId = "V2";

  // 先打开 A01 和 A02，让 A02 已有过一次默认草稿
  await app.openShotVideoGenerator(first.shotId, { passive: true, locate: false });
  await app.openShotVideoGenerator(second.shotId, { passive: true, locate: false });
  await app.openShotVideoGenerator(first.shotId, { passive: true, locate: false });

  // 在 A01 修改画幅、分辨率、生成数量
  app.applyCanvasVideoRatio("9:16");
  app.elements.shotVideoResolution.value = "480p";
  app.handleShotVideoResolutionChange();
  app.elements.shotVideoCount.value = "2";
  app.handleShotVideoCountChange();

  assert.equal(app.state.shotVideoGeneration.outputAspectRatio, "9:16");
  assert.equal(app.shotVideoResolutionState().selected, "480p");
  assert.equal(app.state.shotVideoGeneration.count, 2);

  // 切到之前已访问过的 A02 以及尚未打开的 A03：均继承 9:16 / 480p / 2 条
  for (const shot of [second, third]) {
    await app.openShotVideoGenerator(shot.shotId, { passive: true, locate: false });
    assert.equal(app.state.shotVideoGeneration.outputAspectRatio, "9:16", `${shot.shotId} 应沿用画幅 9:16`);
    assert.equal(app.shotVideoResolutionState().selected, "480p", `${shot.shotId} 应沿用分辨率 480p`);
    assert.deepEqual({ ...app.shotVideoResolutionRequestFields() }, { resolution: "480p" });
    assert.equal(app.state.shotVideoGeneration.count, 2, `${shot.shotId} 应沿用生成数量 2`);
    assert.equal(app.elements.shotVideoCount.value, "2");
    assert.match(app.document.querySelector("#shotVideoCanvasParameters").innerHTML, /9:16.*480P.*2 条/u);
  }

  // 在 A02 改回 16:9、默认 720p、3 条 -> 切回 A01 和 A03 也同步更新
  await app.openShotVideoGenerator(second.shotId, { passive: true, locate: false });
  app.applyCanvasVideoRatio("16:9");
  app.elements.shotVideoResolution.value = "720p";
  app.handleShotVideoResolutionChange();
  app.elements.shotVideoCount.value = "3";
  app.handleShotVideoCountChange();

  for (const shot of [first, third]) {
    await app.openShotVideoGenerator(shot.shotId, { passive: true, locate: false });
    assert.equal(app.state.shotVideoGeneration.outputAspectRatio, "16:9");
    assert.equal(app.shotVideoResolutionState().selected, "720p");
    assert.deepEqual({ ...app.shotVideoResolutionRequestFields() }, {});
    assert.equal(app.state.shotVideoGeneration.count, 3);
    assert.equal(app.elements.shotVideoCount.value, "3");
  }
});

test("整理预览期间自动保存的仍是用户布局和原始视口", async () => {
  const {captureCanvas}=await import("../public/storyboard-canvas-draft.js");
  const node={id:"n",home:"A01",type:"text",custom:true,label:"备注",text:"等她坐下",targets:new Set(["A01"]),dx:32,dy:90};
  const view={shotId:"A01",nodes:new Map([["n",node]]),offsets:new Map([["A01",{x:2,y:4}]]),groups:[["A01","n"]],
    layoutPreview:{x:103,y:-52,scale:1.5,shots:new Map([["A01",{x:-2,y:-4}]]),nodes:new Map([["n",{x:200,y:-500}]])},x:-1000,y:200,scale:.09};
  const saved=captureCanvas(view,new Map());
  assert.deepEqual([saved.x,saved.y,saved.scale],[103,-52,1.5]);
  assert.deepEqual(saved.offsets,[["A01",{x:2,y:4}]]);
  assert.deepEqual(saved.groups,[["A01","n"]]);
  assert.equal(saved.nodes[0].dx,32);
  node.dx += 20;
  node.text = "挪到窗边";
  const edited = captureCanvas(view, new Map());
  assert.deepEqual([edited.nodes[0].dx, edited.nodes[0].dy, edited.nodes[0].text], [52, 90, "挪到窗边"]);
  assert.equal(edited.layoutPreview, undefined);
});

test("删除默认素材后重开画布，原槽位和提示词继续从镜头输入中排除", async () => {
  const { captureCanvas, restoreCanvas } = await import("../public/storyboard-canvas-draft.js");
  const { materialNodesForShot, shotNodeInputs, composedShotPrompt, fillEmptySlotNodes } = await import("../public/storyboard-material-nodes.js");
  const shot = {shotId:"A03"}, plan = {shotPlan:[shot]};
  const slot = {type:"场景", name:"客厅"};
  const seed = shot => materialNodesForShot(new Map(), shot, [slot]);
  const nodes = new Map();
  const [text, image] = materialNodesForShot(nodes, shot, [slot]);
  for (const node of [text,image]) {
    node.removed = true;
    node.targets.clear();
  }
  const restored = {};
  restoreCanvas(restored, captureCanvas({shotId:"A03", nodes}, new Map()), plan, new Map(), seed);
  const seeded = materialNodesForShot(restored.nodes, shot, [slot]);
  assert.ok(seeded.every(node => node.removed));
  assert.deepEqual(shotNodeInputs(restored.nodes,"A03"), {images:[],text:[],omitted:[slot]});
  assert.equal(composedShotPrompt("分镜动作", restored.nodes, "A03"), "");
  assert.deepEqual(fillEmptySlotNodes(restored.nodes, {seedSlots:[
    {slotType:"场景",slotName:"客厅",asset:{dataUrl:"reference.jpg"}}
  ]}), []);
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

test("整理画布时全景原图和取景图独占镜头上方，宽图和换行后的机位图均留在本镜范围内", async () => {
  const {packInputs, packPanoramaShelf} = await import("../public/storyboard-canvas-geometry.js");
  const shot = {width:620, height:1200};
  const regular = [{id:"text", width:350, height:350}, {id:"character", width:350, height:800}];
  const special = [
    {id:"panorama", width:1750, height:350},
    {id:"view1", width:620, height:350}, {id:"view2", width:620, height:350}
  ];
  const size = ({width,height}) => ({width,height});
  const ordinary = packInputs(regular, size);
  assert.deepEqual(packPanoramaShelf(regular, [], size, shot), ordinary);
  for (const inputs of [regular, []]) {
    const {boxes, laneWidth} = packPanoramaShelf(inputs, special, size, shot);
    for (const n of inputs) assert.deepEqual(boxes.get(n.id), ordinary.boxes.get(n.id));
    const top = Math.min(-shot.height / 2, ...inputs.map(n => boxes.get(n.id).y));
    for (const {id} of special) {
      const box = boxes.get(id);
      assert.ok(box.y + box.height < top);
      assert.ok(box.x >= -laneWidth && box.x + box.width <= shot.width);
    }
    const [source, first, second] = special.map(n => boxes.get(n.id));
    assert.ok(source.y + source.height < first.y);
    assert.equal(first.y, second.y);
    assert.ok(first.x + first.width < second.x);
  }
});

test("生成某镜头视频期间可切到其他镜头查看与操作，重载产物时保留并发运行态", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  const [first, second] = app.state.animationPlans.V2.shotPlan;
  app.state.production.artifacts = {
    "animationPlan:V2": {
      artifactId: "animationPlan:V2",
      status: "current",
      revision: "animationPlan-V2-r1",
      contentDigest: "d".repeat(64),
      mediaNamespace: "project/run/animationPlan-V2-r1"
    }
  };
  app.state.shotVideoPrompts = {
    [`shotVideoPrompt:V2:${first.shotId}`]: { videoPrompt: "第一镜提示词" },
    [`shotVideoPrompt:V2:${second.shotId}`]: { videoPrompt: "第二镜提示词" }
  };
  const runningTask = uiTask("shotVideo", "running", {
    taskId: "task-second-running",
    targetArtifactIds: [`shotVideo:V2:${second.shotId}`]
  });
  app.state.taskSnapshots[runningTask.taskId] = runningTask;
  app.setShotVideoStateItem(second.shotId, { status: "running", message: "正在生成视频" }, "V2");

  // 1. 先打开正在生成中的 second，控件处于锁定态
  await app.openShotVideoGenerator(second.shotId, { passive: true, locate: false });
  assert.equal(app.state.shotVideoGeneration.shotId, second.shotId);
  assert.equal(app.state.shotVideoGeneration.running, true);
  assert.equal(app.elements.confirmGenerateShotVideo.disabled, true);

  // 2. 切去空闲的 first（例如播放视频或查看详情），应顺利切换且不受阻塞
  await app.openShotVideoGenerator(first.shotId, { passive: true, locate: false });
  assert.equal(app.state.shotVideoGeneration.shotId, first.shotId);
  assert.equal(app.state.shotVideoGeneration.running, false);
  assert.doesNotMatch(app.elements.shotVideoStatus.textContent, /请先完成当前镜头的生成/u);

  // 3. 后台 second 的任务轮询同步不得污染当前正在查看的 first 状态
  assert.equal(app.syncShotVideoTaskStatus({ shotId: second.shotId }), true);
  assert.equal(app.state.shotVideoGeneration.running, false);
  assert.equal(app.state.shotVideoGeneration.shotId, first.shotId);

  // 4. 切回 second 时恢复锁定；并发下 first 产物落盘不抹掉 second 的 running 状态
  await app.openShotVideoGenerator(second.shotId, { passive: true, locate: false });
  assert.equal(app.state.shotVideoGeneration.shotId, second.shotId);
  assert.equal(app.state.shotVideoGeneration.running, true);
  app.restoreRunArtifacts({
    "animationPlan:V2": { lineage: { status: "current", revision: "animationPlan-V2-r1", createdAt: "2026-11-29T00:00:00Z" }, content: app.state.animationPlans.V2 },
    [`shotVideo:V2:${first.shotId}`]: { lineage: { status: "current", revision: "sv-r1", createdAt: "2026-11-29T00:01:00Z" }, content: { status: "ready", result: { outputUrl: "/first.mp4" } } }
  }, { selectedVariantId: "V2" });
  assert.equal(app.shotVideoStateItem(second.shotId, "V2")?.status, "running");
  assert.equal(app.shotVideoStateItem(first.shotId, "V2")?.status, "ready");
});

test("无限画布材料节点按关联镜头粒度锁定，不影响其他镜头与未关联节点并自动解锁", () => {
  const listeners = new Map();
  const makeNode = (tag = "div") => {
    const nodeListeners = new Map();
    const children = [];
    const childQuery = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      innerHTML: "",
      textContent: "",
      value: "",
      hidden: false,
      disabled: false,
      dataset: {},
      style: {},
      attributes: new Map(),
      children,
      classList: {
        names: new Set(),
        toggle(name, force) {
          if (force === undefined) force = !this.names.has(name);
          if (force) this.names.add(name);
          else this.names.delete(name);
        },
        add(...ns) { for (const n of ns) this.names.add(n); },
        remove(...ns) { for (const n of ns) this.names.delete(n); },
        contains(n) { return this.names.has(n); }
      },
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      getAttribute(k) { return this.attributes.get(k) ?? null; },
      addEventListener(type, fn) {
        if (!nodeListeners.has(type)) nodeListeners.set(type, new Set());
        nodeListeners.get(type).add(fn);
      },
      dispatchEvent(ev) {
        for (const fn of [...(nodeListeners.get(ev.type) || [])]) fn(ev);
      },
      append(...nodes) { children.push(...nodes); },
      remove() {},
      focus() {},
      insertAdjacentHTML(_pos, html) { el.innerHTML += html; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
      querySelector(sel) {
        if (!childQuery.has(sel)) {
          const stub = { value: "", textContent: "", dataset: {}, style: {}, setAttribute() {}, focus() {}, querySelector: () => null };
          childQuery.set(sel, stub);
        }
        return childQuery.get(sel);
      },
      querySelectorAll: () => []
    };
    return el;
  };
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.document = { createElement: tag => makeNode(tag) };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  try {
    const viewport = makeNode("div");
    const layer = makeNode("div");
    const panel = makeNode("section");
    panel.hidden = true;
    const menu = makeNode("div");
    menu.hidden = true;
    const inputLines = makeNode("svg");
    const pickNotice = makeNode("div");
    const addBtn = makeNode("button");
    const root = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      querySelector(sel) {
        return ({
          ".sc-viewport": viewport,
          ".sc-materials": layer,
          ".sc-material-editor": panel,
          ".sc-add-menu": menu,
          ".sc-input-lines": inputLines,
          ".sc-pick-notice": pickNotice,
          "[data-sc-add]": addBtn
        })[sel] || null;
      }
    };
    const plan = {
      shotPlan: [
        { shotId: "A03", beats: [{ startSeconds: 0, endSeconds: 4, framing: "中景", visibleAction: "A03 动作", dialogue: [] }] },
        { shotId: "A04", beats: [{ startSeconds: 0, endSeconds: 4, framing: "近景", visibleAction: "A04 动作", dialogue: [] }] }
      ]
    };
    const runningShots = new Set(["A04"]);
    const view = { shotId: "A03", x: 0, y: 0, scale: 1, nodes: new Map() };
    const shotLocked = id => runningShots.has(id);
    const nodeLocked = n => Boolean(n && ((n.primary && shotLocked(n.home)) || [...(n.targets || [])].some(shotLocked)));
    const material = mountMaterialNodes({
      root,
      plan,
      view,
      position: () => ({ x: 0, y: 0, width: 200, height: 120 }),
      sourceOrigin: () => ({ x: 0, y: 0, height: 120 }),
      references: shot => [{ type: "角色", name: shot.shotId === "A03" ? "小白子" : "大橘猫", image: "data:image/png;base64,AA==" }],
      settingsChanged: () => {},
      escape,
      selectShot: id => { view.shotId = id; },
      resizeLane: () => {},
      layoutChanged: () => {},
      redrawGraph: () => {},
      mediaResized: () => {},
      selectionChanged: () => {},
      inputsChanged: () => {},
      shotLocked,
      nodeLocked,
      readImage: async () => ({}),
      basePrompt: { running: () => false, read: () => undefined, write: () => {}, draft: async () => "" },
      imageTools: {
        choices: [{ type: "角色", name: "小白子", image: "data:image/png;base64,AA==" }],
        parameters: () => ({ count: 1, size: "", outputAspectRatio: "", supported: true, summary: ["16:9", "默认", "1 张"], groups: [] }),
        prompt: () => "生图提示词",
        modelButtonContent: () => "LibTV",
        chooseModel: () => {},
        task: () => null,
        generate: async () => []
      }
    });

    const a03Img = material.nodes.get(JSON.stringify(["A03", "角色", "小白子"]));
    const a04Img = material.nodes.get(JSON.stringify(["A04", "角色", "大橘猫"]));
    const customFree = { id: "custom-free", home: "A03", type: "text", custom: true, label: "自由备注", text: "自由", targets: new Set() };
    material.nodes.set(customFree.id, customFree);
    material.render();

    // A04 正在生成，A03 的图片节点完全可编辑和替换
    assert.equal(nodeLocked(a03Img), false);
    assert.equal(nodeLocked(a04Img), true);
    assert.equal(nodeLocked(customFree), false);
    const [a03El, a04El] = [layer.children[1], layer.children[3]];
    assert.doesNotMatch(a03El.innerHTML, /data-material-replace="[^"]+"[^>]*disabled/);
    assert.match(a04El.innerHTML, /data-material-replace="[^"]+"[^>]*disabled/);

    // 选中未关联的自由节点，面板未锁定
    material.selectNode(customFree);
    assert.equal(panel.dataset.locked, "false");
    assert.doesNotMatch(panel.innerHTML, /data-material-delete[^>]*disabled/);

    // 选中连向 A04 的节点：图片提示词锁定；打开连线面板时目标下拉仍可用，切到 A03 后可连接
    material.selectNode(a04Img);
    assert.equal(panel.dataset.locked, "true");
    assert.match(panel.innerHTML, /data-material-image-prompt[^>]*disabled/);
    a04Img.linkChoice = "A03";
    material.selectNode(a04Img, false, true);
    assert.match(panel.innerHTML, /<select data-material-target[^>]*>/);
    assert.doesNotMatch(panel.innerHTML, /<select data-material-target[^>]*disabled/);
    assert.doesNotMatch(panel.innerHTML, /data-material-link[^>]*disabled/);
    const linkTarget = panel.querySelector("[data-material-target]");
    linkTarget.value = "A03";
    for (const fn of listeners.get("click") || []) {
      fn({ target: { closest: sel => sel === "button" ? { dataset: { materialLink: "" }, closest: () => null } : null } });
    }
    assert.equal(a04Img.targets.has("A03"), true);
    const pressDelete = () => {
      for (const listener of listeners.get("keydown")) {
        listener({key:"Delete", target:{closest:()=>null}, preventDefault(){}});
      }
    };
    pressDelete();
    assert.equal(material.nodes.get(a04Img.id), a04Img);

    // A04 生成结束后刷新画布，已打开的面板自动解锁
    material.selectNode(a04Img);
    runningShots.delete("A04");
    material.render();
    assert.equal(panel.dataset.locked, "false");
    assert.doesNotMatch(panel.innerHTML, /data-material-image-prompt[^>]*disabled/);
    pressDelete();
    assert.equal(material.nodes.get(a04Img.id).removed, true);
    assert.equal(material.nodes.get(a04Img.id).targets.size, 0);
    material.selectNode(customFree);
    pressDelete();
    assert.equal(material.nodes.has(customFree.id), false);
    material.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

test("自动音色按本镜逐条移除，实际送出的音频与列表一致，同角色其他镜头仍可用", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  const plan = app.state.animationPlans.V2;
  const [first, second] = plan.shotPlan;
  const role = plan.characterReferencePrompts[0];
  role.referenceImageDataUrl = "data:image/png;base64,YQ==";
  role.referenceAudioClips = ["YQ==", "Yg=="].map((data, i) => ({
    label: "样音" + i, dataUrl: "data:audio/wav;base64," + data, durationSeconds: 3, sizeBytes: 1
  }));
  for (const shot of [first, second]) {
    Object.assign(shot.beats[0], { characters: [role.characterName], dialogue: [{ speaker: role.characterName, text: "好" }] });
  }
  app.state.shotVideoGeneration.shotId = first.shotId;
  const before = JSON.stringify(plan);
  const voices = id => app.allReferenceAssetDescriptors(id).filter(a => a.mediaType === "audio");
  const [removed, kept] = voices(first.shotId);
  assert.match(app.renderShotVideoReferenceList(first.shotId), /自动音色/);
  await app.removeShotVideoReferenceAsset(removed.id);
  assert.deepEqual(Array.from(voices(first.shotId), v => v.id), [kept.id]);
  assert.equal(voices(second.shotId).length, 2);
  const visible = app.renderShotVideoReferenceList(first.shotId);
  assert.doesNotMatch(visible, /样音0/);
  assert.match(visible, /样音1/);
  assert.match(visible, /恢复本镜自动音色/);
  const sent = await app.collectAllReferenceAssets(first.shotId);
  assert.deepEqual(Array.from(sent.filter(a => a.mediaType === "audio"), a => a.dataUrl), [kept.dataUrl]);
  assert.equal(JSON.stringify(plan), before);
});

test("只有支持参考音频的 H3 型号显示对白设置，切到其他模型时上传音频恢复为普通参考", async () => {
  const app = await loadAppUi({story:true, plan:true});
  const shotId = app.fixture.animationPlan.shotPlan[0].shotId;
  const drive = { id:"upload-wav", source:"dialogue_drive_audio", mediaType:"audio", name:"对白", dataUrl:"data:audio/wav;base64,YQ==", durationSeconds:2 };
  app.state.shotVideoGeneration.referenceAssets = [drive];
  for (const [provider, model, enabled] of [
    ["MiniMax", "MiniMax-H3", true], ["LocalH3", "minimax_h3_standard", true],
    ["LibTV", "MiniMax-Hailuo-H3", true], ["LibTV", "minimax-h3-hs", true],
    ["LibTV", "MiniMax-Hailuo-H3-Max", false], ["LibTV", "seedance", false], ["Veo", "veo-3", false]
  ]) {
    app.state.modelOverrides = {shotVideo:{provider, model}};
    app.renderShotVideoH3Controls();
    assert.equal(app.elements.shotVideoH3Controls.classList.contains("hidden"), !enabled, model);
    assert.equal(app.allReferenceAssetDescriptors(shotId).find(a => a.id === drive.id).source, enabled ? "dialogue_drive_audio" : "upload");
  }
  assert.equal(drive.source, "dialogue_drive_audio");
});
