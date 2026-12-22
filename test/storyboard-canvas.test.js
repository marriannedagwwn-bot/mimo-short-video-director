import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { videoHistoryEntries, canvasDefaultNodes, comparisonSamples, formatVideoBytes, parseShotPromptBlocks, previousShotVideos, runningBadgeText, storyboardCanvasHtml, videoAttributeItems } from "../public/storyboard-canvas.js";
import { mountMaterialNodes, shotNodeInputs } from "../public/storyboard-material-nodes.js";
import { loadAppUi, uiFixture, uiTask } from "./helpers/app-ui-harness.js";

const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

test("视频节点按签发顺序上画布，未生成镜显示分镜空卡并转义文案", () => {
  const { animationPlan: plan } = uiFixture();
  const [first, second] = plan.shotPlan;
  first.beats[0].visibleAction = "<input autofocus>";
  first.storyPurpose = "";
  const states = { [second.shotId]: { status: "ready", result: { outputUrl: "/sample.mp4" } } };
  const html = storyboardCanvasHtml(plan, first.shotId, id => states[id], escape, {
    getReadiness: () => ({ hasPrompt: true, reviewed: true, refImageCount: 3 })
  });
  assert.deepEqual([...html.matchAll(/data-sc-shot="([^"]+)"/g)].map(m => m[1]), plan.shotPlan.map(s => s.shotId));
  assert.equal((html.match(/class="sc-refs"/g) || []).length, 1);
  assert.match(html, /class="sc-inspector"[^>]*>\s*<div class="sc-refs">/);
  assert.match(html, /data-sc-framing/);
  assert.ok(html.indexOf('class="sc-refs"') < html.indexOf("data-sc-editor"));
  assert.match(html, /title="&lt;input autofocus> · \d+ 秒"/);
  const cover = html.match(/<span class="sc-cover">([\s\S]*?)<\/button>/)[1];
  assert.match(cover, /class="sc-video-placeholder sc-video-empty"/);
  assert.match(cover, /待生成视频/);
  assert.match(cover, /提示词已终审 · 3 张参考图就绪/);
  assert.match(html, /class="sc-filmstrip"/);
  assert.match(html, /data-sc-mode-canvas/);
  assert.doesNotMatch(html, /<input autofocus>|data-generate-shot-video/);
  assert.match(html, /src="\/sample\.mp4#t=0\.1"/);
});

test("选中视频带声音播放已采用的样片，未采用样片仅在打开历史时加载，播放控件仅出现在选中节点", () => {
  const { animationPlan: plan } = uiFixture();
  const [first,second]=plan.shotPlan;
  const item = {status:"ready",selectedIndex:1,result:{videos:[{outputUrl:"/old.mp4"},{outputUrl:"/adopted.mp4"}]}};
  const html = storyboardCanvasHtml(plan,first.shotId,id=>[first.shotId,second.shotId].includes(id)?item:null,escape);
  const covers = [...html.matchAll(/<video ([^>]+)>/g)].map(match=>match[1]);
  assert.equal(covers.length,2);
  assert.match(covers[0],/playsinline .*src="\/adopted\.mp4"/);
  assert.doesNotMatch(covers[0],/\bmuted\b/);
  assert.match(covers[1],/muted .*src="\/adopted\.mp4#t=0\.1"/);
  assert.doesNotMatch(html,/old\.mp4/);
  assert.equal((html.match(/data-sc-video-history=/g)||[]).length,2);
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

test("生成中的视频封面显示 3D 粒子画布、真实进度胶囊与取消按钮，失败节点仍标明原因", () => {
  const {animationPlan:plan} = uiFixture();
  const html = storyboardCanvasHtml(plan,plan.shotPlan[0].shotId,
    id => id === plan.shotPlan[0].shotId
      ? {status:"running",progressPercent:38,progressSource:"provider",progressStage:"generating"}
      : {status:"error",message:"生成请求超时"},escape);
  const cover = html.match(/<span class="sc-cover">([\s\S]*?)<\/button>/)[1];
  assert.match(cover, /data-sc-wave-canvas/);
  assert.match(cover, /data-wave-progress="38"/);
  assert.match(cover, /data-sc-progress-pill>生成中 38%\.\.\.<\/span>/);
  assert.doesNotMatch(cover, /sc-node-skeleton|sc-video-empty/);
  assert.match(html, new RegExp(`data-sc-cancel-shot="${plan.shotPlan[0].shotId}"`));
  assert.equal((html.match(/aria-busy="true"/g) || []).length,1);
  assert.match(html,/aria-description="正在生成视频"/);
  assert.match(html,/生成请求超时/);
  assert.equal(runningBadgeText({ progressSource: "provider", progressPercent: 2 }), "生成中 2%...");
  assert.equal(runningBadgeText({ progressSource: "provider", progressPercent: 99, progressStage: "downloading" }), "下载成片中...");
  assert.equal(runningBadgeText({ progressSource: "provider", progressPercent: 99, progressStage: "downloading", downloadPercent: 64 }), "下载成片中 64%...");
  assert.equal(runningBadgeText({ progressSource: "stage", progressStage: "uploading" }), "上传参考图中...");
  assert.equal(runningBadgeText({ progressSource: "stage", progressStage: "queued" }), "排队中...");
  assert.equal(runningBadgeText({ status: "running" }), "生成中...");
});

test("生成失败时画布只提供该任务所属平台的查询入口", () => {
  const {animationPlan:plan} = uiFixture();
  const markup = data => storyboardCanvasHtml(plan, null, () => ({status:"error",taskId:"task-1",...data}), escape);
  assert.match(markup({provider:"Lovart",remoteProjectId:"project-1"}), /www\.lovart\.ai\/canvas\?projectId=project-1/);
  assert.match(markup({provider:"Lovart",remoteProjectId:"project-1"}), /data-provider="Lovart"/);
  assert.doesNotMatch(markup({provider:"Lovart"}), /data-sc-recover=/);
  assert.match(markup({provider:"Dreamina",remoteTaskId:"drv-submit-1"}), /jimeng\.jianying\.com\/ai-tool\/home\//);
  assert.match(markup({provider:"Dreamina",remoteTaskId:"drv-submit-1"}), /data-provider="Dreamina"/);
  assert.doesNotMatch(markup({provider:"Dreamina"}), /data-sc-recover=/);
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
  assert.deepEqual(shotNodeInputs(restored.nodes,"A03"), {images:[],videos:[],audios:[],text:[],omitted:[slot]});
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

test("画布编辑器防重叠与精简工具栏：停靠上方时为媒体工具条留空、移除不常用按钮且不与右上角重叠", async () => {
  const { dockNodeEditor } = await import("../public/storyboard-canvas-navigation.js");
  const panel = { hidden: false, offsetWidth: 660, offsetHeight: 300, style: {} };
  const viewport = { clientWidth: 1400, clientHeight: 860 };
  const view = { x: 0, y: 0, scale: 1 };
  // 节点位于视口下半部，编辑器自动翻到节点上方时必须给上方的媒体工具条留出 topClearance
  const box = { x: 200, y: 500, width: 622, height: 320 };
  dockNodeEditor(panel, box, viewport, view, { topClearance: 84 });
  const editorBottom = parseFloat(panel.style.top) + panel.offsetHeight;
  assert.ok(editorBottom <= box.y - 84, `编辑器底边(${editorBottom})应高于节点上方媒体工具条留白区(${box.y - 84})`);

  // 视频节点位于画布上半部时，编辑条紧贴节点下方且不遮挡底部 filmstrip（viewportBottom: 64）
  const topShotBox = { x: 320, y: 80, width: 622, height: 320 };
  const shotPanel = { hidden: false, offsetWidth: 720, offsetHeight: 320, style: {} };
  dockNodeEditor(shotPanel, topShotBox, viewport, view, { topClearance: 84, viewportTop: 66, viewportBottom: 64 });
  const shotTop = parseFloat(shotPanel.style.top);
  assert.equal(shotTop, topShotBox.y + topShotBox.height + 12, "编辑条应紧贴选中视频节点下方 12px 处");
  assert.ok(shotTop + shotPanel.offsetHeight <= viewport.clientHeight - 64, "编辑条底边应避开底部 filmstrip");

  const fs = await import("node:fs/promises");
  const html = await fs.readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const actionsBlock = html.split('<div class="sc-prompt-actions">')[1].split("</div>")[0];
  assert.doesNotMatch(actionsBlock, /id="shotVideoUploadShortcut"/u);
  assert.doesNotMatch(actionsBlock, /data-sc-pick/u);
  assert.doesNotMatch(actionsBlock, /data-sc-presets="camera"/u);
  assert.match(actionsBlock, /id="shotVideoLibraryAudioButton"/u);
  assert.match(actionsBlock, /id="regenerateShotVideoPrompt"/u);
  assert.match(actionsBlock, /id="reviewShotVideoPrompt"/u);

  const css = await fs.readFile(new URL("../public/storyboard-canvas.css", import.meta.url), "utf8");
  const prMatch = css.match(/\.sc-prompt-actions,\.sc-detail-tabs\s*\{[^}]*padding-right:\s*(\d+)px/u);
  assert.ok(prMatch && Number(prMatch[1]) >= 150, "提示词工具行应为右上角 AI 选机位/预览/展开预留足够宽度");
  assert.match(css, /\.sc-req-assets\s*\{/u, "生成请求弹窗应具备结构化参考素材卡片样式");
});

test("3D Z/-Z 粒子波浪渲染器按 22° 透视绘制粒子并在无运行节点时自动停止循环", async () => {
  const { renderParticleWaveFrame, createParticleWaveManager } = await import("../public/canvas-particle-wave.js");
  let arcs = 0;
  let cleared = 0;
  const mockCtx = {
    clearRect() { cleared += 1; },
    createRadialGradient() { return { addColorStop() {} }; },
    fillRect() {},
    setTransform() {},
    beginPath() {},
    arc() { arcs += 1; },
    fill() {}
  };
  renderParticleWaveFrame(mockCtx, 620, 348, 1.25, 0.35);
  assert.equal(cleared, 1);
  assert.ok(arcs > 150, `应绘制充足的 3D 粒子点阵，实际 ${arcs}`);

  let rafCalls = 0;
  let cancelled = 0;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => { rafCalls += 1; return 42; };
  globalThis.cancelAnimationFrame = () => { cancelled += 1; };
  try {
    let activeCanvases = [{ isConnected: true, clientWidth: 620, clientHeight: 348, width: 0, height: 0, dataset: { waveProgress: "24" }, getContext: () => mockCtx }];
    const manager = createParticleWaveManager({ querySelectorAll: () => activeCanvases });
    manager.sync();
    assert.equal(manager.activeCount(), 1);
    assert.equal(rafCalls, 1);
    activeCanvases = [];
    manager.sync();
    assert.equal(manager.activeCount(), 0);
    assert.equal(cancelled, 1);
    manager.dispose();
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
  }
});

test("长提示词自动按环境/时间点/切镜/收尾分段，不改写原始提示词", () => {
  const sample = "深夜，银狼的卧室最右侧蘑菇小夜灯亮着暖黄光。第0秒，固定机位平视星的半身中近景。在第3秒的地方，切镜头，切至床边双人中近景。收尾时，暖黄夜灯下星仰头倾听。";
  const blocks = parseShotPromptBlocks(sample);
  assert.deepEqual(blocks.map(b => [b.tag, b.kind]), [
    ["环境", "scene"],
    ["0s", "beat"],
    ["3s · 切镜", "cut"],
    ["收尾", "outro"]
  ]);
  assert.match(blocks[0].body, /蘑菇小夜灯/);
  assert.match(blocks[2].body, /切至床边双人中近景/);
  assert.deepEqual(parseShotPromptBlocks(""), []);
});

test("视频生成失败直接渲染在卡片内，展示具体原因、可复制 TaskID 与重取按钮，不影响已有成片镜", () => {
  const { animationPlan: plan } = uiFixture();
  const [first, second, third] = plan.shotPlan;
  const states = {
    [first.shotId]: {
      status: "error",
      provider: "LibTV",
      taskId: "task-local-1",
      remoteTaskId: "20261206124303548113974",
      message: "LibTV 生成失败 · 生成视频可能涉及版权限制，积分将会在2小时内返还，请调整描述或素材后重试"
    },
    [second.shotId]: {
      status: "capacity",
      message: "服务器任务队列已满，请稍后重试"
    },
    [third.shotId]: {
      status: "ready",
      result: { outputUrl: "/adopted.mp4" }
    }
  };
  const html = storyboardCanvasHtml(plan, first.shotId, id => states[id], escape);
  assert.match(html, /class="sc-video-placeholder sc-video-error"/);
  assert.match(html, /<strong class="sc-error-title">生成失败<\/strong>/);
  assert.match(html, /<span class="sc-error-reason">生成视频可能涉及版权限制，积分将会在2小时内返还，请调整描述或素材后重试<\/span>/);
  assert.match(html, /data-sc-copy-task-id="20261206124303548113974"/);
  assert.match(html, /class="sc-error-actions"[^>]*>[\s\S]*data-sc-recover="A01"/);
  assert.match(html, /<strong class="sc-error-title">排队受限<\/strong>/);
  assert.match(html, /src="\/adopted\.mp4#t=0\.1"/);
  assert.equal((html.match(/class="sc-video-placeholder sc-video-error"/g) || []).length, 2);
  assert.equal((html.match(/class="sc-task/g) || []).length, 0);
});

test("画布连线使用统一收敛总线与圆角绕行，流光按真实路径长度计算单束参数", async () => {
  const { materialWirePath, sequenceWirePath, createWireRenderer } = await import("../public/storyboard-canvas-wires.js");

  // 1. 近似水平直接走直线
  assert.equal(materialWirePath(-120, 175, 0, 175), "M -120 175 L 0 175");

  // 2. 同镜不同宽度的上下节点共享同一条收敛总线 x = 0 - 20 - 48 = -68，并水平进入目标端口
  const topWire = materialWirePath(-256, -255, 0, 175);
  const bottomWire = materialWirePath(-120, 605, 0, 175);
  assert.match(topWire, /L -68 /);
  assert.match(bottomWire, /L -68 /);
  assert.ok(topWire.endsWith("L 0 175"));
  assert.ok(bottomWire.endsWith("L 0 175"));

  // 3. 反向拖到目标右侧的节点走平滑圆角绕行而不是折叠
  const backwardWire = materialWirePath(260, 180, 0, 175);
  assert.match(backwardWire, /^M 260 180 L /);
  assert.ok((backwardWire.match(/\bC\b/g) || []).length === 4);
  assert.ok(backwardWire.endsWith("L 0 175"));

  // 4. 镜头衔接下穿总线使用平滑三次圆角而非尖锐二次折角
  const underpass = sequenceWirePath(
    { x: -1200, y: 0, width: 622, height: 350 },
    { x: 0, y: 0, width: 622, height: 350 },
    { from: -733.5, to: 466.5, lane: 680 }
  );
  assert.doesNotMatch(underpass, /\bQ\b/);
  assert.ok((underpass.match(/\bC\b/g) || []).length === 2);

  // 5. createWireRenderer 为 flowing 线写入真实长度周期与 5 层光学彗星
  const makeSvgEl = tag => {
    const attrs = new Map();
    const styles = new Map();
    const classes = new Set();
    const children = [];
    return {
      tag,
      namespaceURI: "http://www.w3.org/2000/svg",
      children,
      attrs,
      styles,
      classList: { add: c => classes.add(c), has: c => classes.has(c) },
      style: { setProperty: (k, v) => styles.set(k, v) },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null,
      append: (...ns) => children.push(...ns),
      prepend: (...ns) => children.unshift(...ns),
      remove() {}
    };
  };
  const prevDoc = globalThis.document;
  globalThis.document = { createElementNS: (_ns, tag) => makeSvgEl(tag) };
  try {
    const svg = makeSvgEl("svg");
    const draw = createWireRenderer(svg);
    draw([
      { key: "k1", d: topWire, className: "sc-material-line", flowing: true, order: 0 },
      { key: "k2", d: underpass, className: "sc-sequence-wire is-active", flowing: false }
    ]);
    const flowGroup = svg.children.find(el => el.tag === "g" && el.getAttribute("class") === "sc-material-line");
    assert.ok(flowGroup);
    assert.ok(Number.parseFloat(flowGroup.styles.get("--sc-wire-period")) > Number.parseFloat(flowGroup.styles.get("--sc-wire-len")));
    const lightGroup = flowGroup.children.find(el => el.classList.has("sc-wire-flow"));
    assert.equal(lightGroup.children.length, 5);
    const seqGroup = svg.children.find(el => el.tag === "g" && el.getAttribute("class") === "sc-sequence-wire is-active");
    assert.ok(seqGroup);
    assert.equal(seqGroup.children.find(el => el.classList.has("sc-wire-flow")), undefined);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("视频节点顶部展示模型、分辨率与文件大小，历史视频只在时钟浮窗中展示", () => {
  assert.equal(formatVideoBytes(0), "");
  assert.equal(formatVideoBytes(512), "512 B");
  assert.equal(formatVideoBytes(840 * 1024), "840 KB");
  assert.equal(formatVideoBytes(4.8 * 1024 * 1024), "4.8 MB");

  const attrs = videoAttributeItems(
    { provider: "Seedance", model: "doubao-seedance-2-0", resolution: "1080p", measuredWidth: 1920, measuredHeight: 1080, sizeBytes: 5 * 1024 * 1024, measuredDurationSeconds: 10.6 },
    null,
    { formatVideoModel: () => "Seedance 2.0", includeDuration: true }
  );
  assert.deepEqual(attrs, [
    { kind: "model", text: "Seedance 2.0" },
    { kind: "res", text: "1080p · 1920×1080" },
    { kind: "size", text: "5.0 MB" },
    { kind: "dur", text: "10.6s" }
  ]);

  const { animationPlan: plan } = uiFixture();
  const [first, second] = plan.shotPlan;
  const states = {
    [first.shotId]: {
      status: "ready",
      selectedIndex: 1,
      result: {
        provider: "Seedance",
        model: "seedance-2-0",
        videos: [
          { outputUrl: "/v0.mp4", provider: "Seedance", model: "seedance-2-0", resolution: "720p", measuredWidth: 1280, measuredHeight: 720, sizeBytes: 2.5 * 1024 * 1024, measuredDurationSeconds: 5 },
          { outputUrl: "/v1.mp4", provider: "LocalUpscale", model: "本地 AI 超清（动漫）", resolution: "2K", measuredWidth: 2560, measuredHeight: 1440, sizeBytes: 12.4 * 1024 * 1024, measuredDurationSeconds: 5 }
        ]
      }
    },
    [second.shotId]: {
      status: "running",
      provider: "LibTV",
      model: "Seedance 2.0",
      resolution: "1080p",
      progressPercent: 80,
      progressSource: "provider"
    }
  };
  const histories = {
    [first.shotId]: {
      versions: [
        {
          revision: "shot-r2",
          createdAt: "2026-12-07T08:30:00.000Z",
          selectedIndex: 0,
          restorable: true,
          videos: [{ index: 0, outputUrl: "/old-r2.mp4", provider: "Veo", model: "veo-3.1", resolution: "1080p", measuredWidth: 1920, measuredHeight: 1080, sizeBytes: 6.2 * 1024 * 1024, measuredDurationSeconds: 5 }]
        },
        {
          revision: "shot-r1",
          createdAt: "2026-12-07T08:00:00.000Z",
          selectedIndex: 0,
          restorable: false,
          reason: "上一镜已变化",
          videos: [{ index: 0, outputUrl: "/old-r1.mp4", provider: "MiniMax", model: "MiniMax-H3", resolution: "720p", measuredWidth: 1280, measuredHeight: 720, sizeBytes: 3.1 * 1024 * 1024 }]
        }
      ]
    },
    [second.shotId]: {
      latest: {
        revision: "shot2-r1",
        createdAt: "2026-12-07T09:00:00.000Z",
        selectedIndex: 0,
        videos: [{ index: 0, outputUrl: "/s2-prev.mp4", provider: "LibTV", model: "Seedance 2.0", resolution: "720p", measuredWidth: 1280, measuredHeight: 720, sizeBytes: 4.1 * 1024 * 1024 }]
      },
      versions: []
    }
  };

  assert.deepEqual(previousShotVideos(states[first.shotId], histories[first.shotId]).map(v => v.key), ["0", "shot-r2", "shot-r1"]);
  assert.deepEqual(previousShotVideos(states[second.shotId], histories[second.shotId]).map(v => v.url), ["/s2-prev.mp4"]);

  const html = storyboardCanvasHtml(plan, first.shotId, id => states[id], escape, {
    getHistory: id => histories[id]
  });
  // 不再有旧的「样片 N 条」胶囊按钮
  assert.doesNotMatch(html, /data-sc-takes(?:\s|>)|class="sc-takes"/);
  // 主视频节点属性信息收进画面内部（.sc-cover > .sc-frame-hud），不再占 .sc-video-head 额外空间
  assert.match(html, /<span class="sc-cover">[\s\S]*?<span class="sc-frame-hud"><span class="sc-video-attrs"[^>]*data-sc-video-url="\/v1\.mp4"[^>]*>.*本地 AI 超清（动漫）.*2K · 2560×1440.*12\.4 MB/);
  // 生成中的节点画面内也展示目标模型与分辨率
  assert.match(html, /<span class="sc-cover">[\s\S]*?LibTV · Seedance 2\.0.*1080p/);
  assert.match(html, /data-sc-video-history="A01"/);
  assert.match(html, /data-sc-video-history="A02"/);
  assert.doesNotMatch(html, /sc-history-stack|sc-history-pill|data-sc-history-node|s2-prev\.mp4/);
  const entries = videoHistoryEntries(states[first.shotId],histories[first.shotId]);
  assert.equal(entries[0].current,true);
  assert.equal(entries.find(v=>v.key==="0").action,"采用此版");
  assert.equal(entries.find(v=>v.key==="shot-r2").action,"换回此版");
  assert.equal(entries.find(v=>v.key==="shot-r1").blocked,"上一镜已变化");
  assert.equal(videoHistoryEntries(states[second.shotId],histories[second.shotId])[0].current,true);
});

test("抽帧与插入尾帧默认不抢占焦点、不弹出图片编辑器，并仍正常放置与连线", async t => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  const makeNode = (tag = "div") => {
    const el = {
      tagName: tag.toUpperCase(),
      dataset: {},
      style: { setProperty(k, v) { this[k] = v; } },
      children: [],
      hidden: false,
      get innerHTML() { return this.html || ""; },
      set innerHTML(value) {
        this.html = value;
        this.video = value.includes("<video ") ? {} : null;
      },
      classList: {
        _set: new Set(),
        toggle(name, force) { force ? this._set.add(name) : this._set.delete(name); },
        add(name) { this._set.add(name); },
        remove(name) { this._set.delete(name); },
        contains(name) { return this._set.has(name); }
      },
      append(child) { this.children.push(child); child.parentNode = this; },
      remove() {
        if (!this.parentNode) return;
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
      },
      insertAdjacentHTML(_where, html) { this.innerHTML += html; },
      querySelector(selector) {
        if (selector === "video") return this.video;
        return { firstElementChild: { setAttribute() {} }, setAttribute() {}, style: {}, dataset: {}, value: "", focus() {} }; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
      matches() { return false; },
      focus() {},
      getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 300 }; },
      offsetWidth: 160,
      offsetHeight: 90,
      clientWidth: 1200,
      clientHeight: 800
    };
    return el;
  };
  globalThis.document = {
    createElement: tag => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag)
  };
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
      addEventListener() {},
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
        { shotId: "A03", beats: [{ startSeconds: 0, endSeconds: 4, framing: "中景", visibleAction: "A03 动作", dialogue: [] }] }
      ]
    };
    const view = { shotId: "A03", materialId: null, deselected: false, x: 120, y: 80, scale: 0.75, nodes: new Map(), offsets: new Map() };
    let inputsChangedCount = 0;
    let playbackBindings = 0;
    const material = mountMaterialNodes({
      root,
      plan,
      view,
      position: () => ({ x: 0, y: 0, width: 200, height: 120 }),
      sourceOrigin: () => ({ x: 0, y: 0, height: 120 }),
      references: () => [{ type: "角色", name: "刃", image: "data:image/png;base64,AA==" }],
      settingsChanged: () => {},
      escape,
      selectShot: id => { view.shotId = id; },
      resizeLane: () => {},
      layoutChanged: () => {},
      redrawGraph: () => {},
      mediaResized: () => {},
      selectionChanged: () => {},
      bindReferencePlayback(frame, video) {
        playbackBindings++;
        assert.match(frame.innerHTML, /data-mat-type="referenceVideo"[\s\S]*<video [^>]*>[\s\S]*<\/button><div class="sc-player"/);
        assert.match(video.src, /^blob:/);
        video.pause = () => { video.paused = true; };
        video.removeAttribute = key => { delete video[key]; };
        video.load = () => {};
      },
      inputsChanged: () => { inputsChangedCount += 1; },
      shotLocked: () => false,
      nodeLocked: () => false,
      readImage: async () => ({}),
      basePrompt: { running: () => false, read: () => undefined, write: () => {}, draft: async () => "" },
      imageTools: {
        choices: [{ type: "角色", name: "刃", image: "data:image/png;base64,AA==" }],
        parameters: () => ({ count: 1, size: "", outputAspectRatio: "", supported: true, summary: ["16:9", "默认", "1 张"], groups: [] }),
        prompt: () => "角色提示词",
        modelButtonContent: () => "LibTV",
        chooseModel: () => {},
        task: () => null,
        generate: async () => []
      }
    });

    // 1. 模拟插入上一镜尾帧（connectToShot: true）
    const tailNode = material.addImages("A03", [{
      source: "upload",
      mediaType: "image",
      name: "A02-尾帧.png",
      dataUrl: "data:image/png;base64,BB==",
      tailFrameSource: { shotId: "A02", revision: "r1", selectedIndex: 0 }
    }], { x: 0, y: 0, width: 200, height: 120 }, 1, { connectToShot: true });

    assert.ok(tailNode && material.nodes.has(tailNode.id));
    assert.equal(tailNode.targets.has("A03"), true);
    assert.equal(view.materialId, null, "插入尾帧不应自动切到新图片节点");
    assert.equal(view.shotId, "A03", "应保持当前选中的镜头");
    assert.equal(panel.hidden, true, "不应自动弹出图片编辑面板");
    assert.equal(inputsChangedCount, 1);

    // 2. 模拟抽帧（connectToShot: false）
    const frameNode = material.addImages("A03", [{
      source: "upload",
      mediaType: "image",
      name: "A03-2.50s.png",
      dataUrl: "data:image/png;base64,CC=="
    }], { x: 0, y: 0, width: 200, height: 120 }, 1);

    assert.ok(frameNode && material.nodes.has(frameNode.id));
    assert.equal(frameNode.targets.size, 0);
    assert.equal(view.materialId, null, "抽帧不应自动切到新图片节点");
    assert.equal(panel.hidden, true, "抽帧不应自动弹出图片编辑面板");
    assert.equal(view.x, 120);
    assert.equal(view.y, 80);
    assert.equal(view.scale, 0.75);

    const toolbarSrc = await fs.readFile(new URL("../public/storyboard-media-toolbar.js", import.meta.url), "utf8");
    assert.match(toolbarSrc, /function add\(item,assets,cols,\{focusNode = false, select = false\} = \{\}\)/);
    await t.test("参考视频仅在选中的节点内播放，重绘保留进度，切走释放播放器", () => {
      material.addReferenceVideos("A03", [{mediaType:"video", source:"upload", name:"ref.mov",
        width:320, height:180, durationSeconds:5.9, dataUrl:"data:video/quicktime;base64,YQ==",
        poster:{dataUrl:"data:image/jpeg;base64,Yg=="}}]);
      const ref = [...material.nodes.values()].find(n => n.type === "referenceVideo");
      assert.equal(playbackBindings, 0);
      material.selectNode(ref);
      const player = material.referencePlayer();
      assert.equal(playbackBindings, 1);
      assert.doesNotMatch(panel.innerHTML, /<video|data-player-play/);
      assert.match(panel.innerHTML, /data-material-link/);
      player.currentTime = 3.4;
      material.render();
      material.editor();
      assert.equal(material.referencePlayer().currentTime, 3.4);
      assert.equal(playbackBindings, 1);
      material.selectNode(frameNode);
      assert.equal(material.referencePlayer(), null);
      assert.equal(player.paused, true);
      assert.equal(player.src, undefined);
    });
    await t.test("粘贴建立独立的图片、视频和文字节点，选中镜头时连线且避开镜头下方的编辑器", () => {
      material.close(true);
      const assets = [
        {mediaType:"image", source:"upload", name:"截图.png", dataUrl:"data:image/png;base64,YQ=="},
        {mediaType:"video", source:"upload", name:"样例.mov", width:320, height:180, durationSeconds:5.9,
          dataUrl:"data:video/quicktime;base64,Yg==", poster:{dataUrl:"data:image/jpeg;base64,YQ=="}},
        {mediaType:"text", name:"补充文字", text:"镜头缓慢推近"}
      ];
      const boxes = material.addPasted("A03", assets, true);
      assert.equal(boxes.length, 3);
      assert.ok(boxes.every(box => box.y + box.height <= 120));
      const linked = [...material.nodes.values()].slice(-3);
      assert.deepEqual(linked.map(n => n.type), ["image", "referenceVideo", "text"]);
      assert.ok(linked.every(n => n.custom && n.targets.has("A03")));
      const inputs = shotNodeInputs(material.nodes, "A03");
      assert.equal(inputs.images.at(-1).name, "截图.png");
      assert.equal(inputs.videos.at(-1).name, "样例.mov");
      assert.equal(inputs.text.at(-1), "镜头缓慢推近");
      material.close();
      material.addPasted("A03", assets, false);
      assert.ok([...material.nodes.values()].slice(-3).every(n => !n.targets.size));
      assert.deepEqual(shotNodeInputs(material.nodes, "A03"), inputs);
    });
    material.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

test("分镜画布生成视频按钮在空闲时显示当前镜头编号，切换、刷新供应商与恢复空闲不丢编号", async () => {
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
  app.setCanvasNodesForTest(new Map(), { showShot() {}, refreshMaterials() {}, update() {}, imagePending: () => false });

  const button = app.elements.confirmGenerateShotVideo;
  const labelSpan = button.querySelector("span");

  await app.openShotVideoGenerator(first.shotId, { passive: true, locate: false });
  assert.equal(labelSpan.textContent, `生成 ${first.shotId} 视频`);
  assert.equal(button.getAttribute("aria-label"), `生成 ${first.shotId} 视频`);

  await app.openShotVideoGenerator(second.shotId, { passive: true, locate: false });
  assert.equal(labelSpan.textContent, `生成 ${second.shotId} 视频`);
  assert.equal(button.getAttribute("aria-label"), `生成 ${second.shotId} 视频`);

  app.updateShotVideoProviderUi();
  assert.equal(labelSpan.textContent, `生成 ${second.shotId} 视频`);

  app.setShotVideoGeneratorRunning(true);
  assert.equal(labelSpan.textContent, "生成中…");

  app.setShotVideoGeneratorRunning(false);
  assert.equal(labelSpan.textContent, `生成 ${second.shotId} 视频`);

  app.state.shotVideoGeneration.shotId = "";
  delete app.canvasViewForTest().shotId;
  app.setShotVideoGeneratorRunning(false);
  assert.equal(labelSpan.textContent, "生成视频");
  assert.equal(button.getAttribute("aria-label"), "生成视频");
});

test("尾帧优先落到左侧输入区、可被正确识别断开，且历史版本出现时自动下移下方素材避免覆盖", async () => {
  const fs = await import("node:fs/promises");
  const makeEl = (tag = "div") => {
    const attrs = new Map();
    const classes = new Set();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      namespaceURI: "http://www.w3.org/2000/svg",
      hidden: false,
      style: { setProperty() {}, removeProperty() {} },
      dataset: {},
      children,
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
        contains: c => classes.has(c)
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null,
      append: (...ns) => children.push(...ns),
      prepend: (...ns) => children.unshift(...ns),
      remove() {},
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      focus() {},
      closest: () => null,
      matches: () => false
    };
    return el;
  };
  const viewport = makeEl("div");
  const layer = makeEl("div");
  const panel = makeEl("section");
  panel.hidden = true;
  const menu = makeEl("div");
  menu.hidden = true;
  const lines = makeEl("svg");
  const cutTrail = makeEl("svg");
  cutTrail.firstElementChild = { points: { appendItem() {}, clear() {} } };
  viewport.querySelector = s => (s === ".sc-cut-trail" ? cutTrail : null);
  const root = makeEl("section");
  const map = {
    ".sc-viewport": viewport,
    ".sc-materials": layer,
    ".sc-material-editor": panel,
    ".sc-add-menu": menu,
    ".sc-input-lines": lines,
    "[data-sc-add]": makeEl("button"),
    ".sc-pick-notice": makeEl("div")
  };
  root.querySelector = s => map[s] || null;

  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.document = {
    createElement: tag => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag)
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  try {
    const { animationPlan: plan } = uiFixture();
    const [first, second] = plan.shotPlan;
    const view = { shotId: second.shotId, x: 0, y: 0, scale: 1, offsets: new Map() };
    const positions = new Map([
      [first.shotId, { x: 0, y: 0, width: 622, height: 350 }],
      [second.shotId, { x: 1400, y: 0, width: 622, height: 350 }]
    ]);
    const material = mountMaterialNodes({
      root,
      plan,
      view,
      position: id => positions.get(id) || { x: 2800, y: 0, width: 622, height: 350 },
      columnBounds: id => positions.get(id) || { x: 2800, y: 0, width: 622, height: 350 },
      sourceOrigin: id => positions.get(id) || { x: 2800, y: 0, width: 622, height: 350 },
      references: () => [],
      settingsChanged() {},
      escape,
      selectShot() {},
      resizeLane() {},
      layoutChanged() {},
      redrawGraph() {},
      mediaResized() {},
      selectionChanged() {},
      inputsChanged() {},
      basePrompt: { read: () => "", write() {}, running: () => false, draft: async () => "" },
      imageTools: { choices: [], task: () => null, parameters: () => ({ summary: "", groups: [] }), modelButtonContent: () => "" }
    });
    material.render();

    // 1. 插入上一镜尾帧：默认落在本镜左侧输入区，而非视频卡正下方，且 continuityNodes 能正确识别
    const tailNode = material.addImages(second.shotId, [{
      mediaType: "image",
      source: "upload",
      name: `${first.shotId}-尾帧.png`,
      dataUrl: "data:image/png;base64,AA==",
      width: 1280,
      height: 720,
      tailFrameSource: { shotId: first.shotId, revision: "r1", selectedIndex: 0 }
    }], positions.get(second.shotId), 1, { connectToShot: true, preferLeft: true });
    const tailBox = material.box(tailNode);
    assert.ok(tailBox.x + tailBox.width < positions.get(second.shotId).x, "尾帧应优先落在当前镜头左侧输入区");
    assert.equal(material.continuityNodes(second.shotId).length, 1, "continuityNodes 应识别 tailFrameSource 尾帧节点");
    assert.equal(material.continuityNodes(second.shotId)[0].id, tailNode.id);

    // 2. 即使用户手动把尾帧拖到镜头正下方，当新历史版本卡掉下时 evadeRect 自动下移避让
    const shotPos = positions.get(second.shotId);
    tailNode.dx = (tailNode.dx || 0) + (shotPos.x - tailBox.x);
    tailNode.dy = (tailNode.dy || 0) + (shotPos.y + shotPos.height + 64 - tailBox.y);
    const historyRect = { x: shotPos.x, y: shotPos.y + shotPos.height, width: shotPos.width, height: 406 };
    const moved = material.evadeRect(historyRect);
    assert.equal(moved, true, "与历史版本区重叠的下方素材节点应被自动避让");
    const shiftedBox = material.box(tailNode);
    assert.ok(shiftedBox.y >= historyRect.y + historyRect.height + 48, `避让后节点应在历史堆叠下方，实际 y=${shiftedBox.y}`);

    // 3. disconnectContinuity 一键断开尾帧连线
    assert.equal(material.disconnectContinuity(second.shotId), 1);
    assert.equal(material.continuityNodes(second.shotId).length, 0);

    // 4. 历史版本角标渲染 & 顶部媒体工具条不再受底部输入卡宽度右向挤压
    const canvasHtml = storyboardCanvasHtml(
      plan,
      second.shotId,
      id => (id === second.shotId ? { status: "ready", result: { outputUrl: "/b.mp4" } } : null),
      escape,
      {
        getHistory: id => (id === second.shotId ? {
          versions: [{ revision: "r1", selectedIndex: 0, restorable: true, videos: [{ index: 0, outputUrl: "/a.mp4" }] }]
        } : null)
      }
    );
    assert.match(canvasHtml, /data-sc-video-history="A02"/);
    const toolbarSrc = await fs.readFile(new URL("../public/storyboard-media-toolbar.js", import.meta.url), "utf8");
    assert.doesNotMatch(toolbarSrc, /inspectorRightClear/, "顶部媒体工具条不应再按旧版右侧面板宽度向左挤压");

    material.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

test("重启恢复即梦视频回执提取严格校验，前端接管保留进度字段并刷新历史版本", async () => {
  const fs = await import("node:fs/promises");
  const { extractDreaminaVideoReceipts } = await import("../src/dreamina-media.js");

  assert.deepEqual(extractDreaminaVideoReceipts(null, "seedance2.0_vip"), []);
  assert.deepEqual(
    extractDreaminaVideoReceipts({ dreaminaReceipt: { provider: "LibTV", submitId: "abc" } }, "seedance2.0_vip"),
    []
  );
  const fromSingle = extractDreaminaVideoReceipts({
    dreaminaReceipt: { provider: "Dreamina", submitId: "662c8d29-3a06-46d0-9ce0-6ab3c133f1b8", model: "seedance2.0_vip" }
  }, "seedance2.0_vip");
  assert.equal(fromSingle.length, 1);
  assert.equal(fromSingle[0].submitId, "662c8d29-3a06-46d0-9ce0-6ab3c133f1b8");

  const fromRemoteId = extractDreaminaVideoReceipts({ remoteTaskId: "fa3158dc-4e82-4673-9537-ec8dfc8c3f72" }, "seedance2.0_vip");
  assert.equal(fromRemoteId.length, 1);
  assert.equal(fromRemoteId[0].provider, "Dreamina");

  const appSrc = await fs.readFile(new URL("../public/app.js", import.meta.url), "utf8");
  const mediaStatusBlock = appSrc.split("function applyTaskMediaStatus(")[1].split("function taskForUi(")[0];
  assert.match(mediaStatusBlock, /shotVideoRunningStateFromTask\(task,\s*1,/, "applyTaskMediaStatus 在运行态应保留完整进度与阶段字段");

  const attachBlock = appSrc.split("async function attachRestoredStandaloneTask(")[1].split("function restoreRunMetadata(")[0];
  assert.match(attachBlock, /scheduleShotVideoHistoryRefresh\(\)/, "刷新接管的视频任务完成后应刷新历史版本列表");
});

test("画布显示真实阶段、即梦预估百分比与下载进度，不伪造无长度下载百分比",()=>{
  assert.equal(runningBadgeText({progressStage:"uploading",uploadedReferences:2,totalReferences:5}),"上传参考图 2/5...");
  assert.equal(runningBadgeText({progressStage:"submitting"}),"提交任务中...");
  assert.equal(runningBadgeText({progressStage:"queued",queueIndex:2,queueLength:5,estimatedRemainingSeconds:30}),"排队中 · 队列 2/5 · 预计 30秒");
  assert.equal(runningBadgeText({progressStage:"queued",queueIndex:0,queueLength:5}),"排队中 · 共 5 个");
  assert.equal(runningBadgeText({progressStage:"queued",forecastQueueSeconds:15}),"排队中 · 预计 15秒");
  const running = {status:"running",progressSource:"stage",progressStage:"generating",elapsedSeconds:45,estimatedRemainingSeconds:179};
  assert.equal(runningBadgeText(running),"生成中 · 已 45秒 · 预计剩 2分59秒");
  assert.equal(runningBadgeText({...running,expectedCount:3,completedCandidates:1,estimatedRemainingSeconds:125}),"生成中 1/3 · 已 45秒 · 预计剩 2分05秒");
  assert.equal(runningBadgeText({estimatedRemainingSeconds:130}),"生成中 · 预计剩 2分10秒");
  assert.equal(runningBadgeText({status:"running",progressSource:"stage",progressStage:"generating",elapsedSeconds:149,forecastGenerateSeconds:180,estimatedRemainingSeconds:31}),"生成中 83%...");
  assert.equal(runningBadgeText({status:"running",progressSource:"stage",progressStage:"generating",elapsedSeconds:45,forecastGenerateSeconds:224,expectedCount:3,completedCandidates:1}),"生成中 1/3 · 20%...");
  assert.equal(runningBadgeText({elapsedSeconds:230,forecastGenerateSeconds:224}),"生成中 99%...");
  assert.equal(runningBadgeText({forecastGenerateSeconds:224}),"生成中 · 预计约 3分44秒");
  assert.equal(runningBadgeText({elapsedSeconds:120}),"生成中 · 已耗时 2分");
  assert.equal(runningBadgeText({progressStage:"downloading",downloadPercent:64}),"下载成片中 64%...");
  const {animationPlan:plan} = uiFixture();
  const card = item=>storyboardCanvasHtml(plan,null,()=>({...running,...item}),escape);
  assert.match(card({progressPercent:68}),/data-wave-progress=""/);
  assert.match(card({elapsedSeconds:149,forecastGenerateSeconds:180}),/data-wave-progress="83"/);
  assert.match(card({elapsedSeconds:230,forecastGenerateSeconds:224}),/data-wave-progress="99"/);
  assert.match(card({progressStage:"downloading",progressSource:"provider",progressPercent:99}),/data-wave-progress=""/);
  assert.match(card({progressStage:"downloading",downloadPercent:64}),/data-wave-progress="64"/);
});

test("画布接管视频任务时透传有效阶段值并清除无效可选字段，兼容 CLI 预估",async()=>{
  const app = await loadAppUi({story:true,plan:true});
  const restore = progress=>{
    app.markRestoredTaskRunning(uiTask("shotVideo","running",{progress}));
    return app.shotVideoStateItem("A01","V2");
  };
  const upload = restore({progressStage:"uploading",uploadedReferences:2,totalReferences:5});
  assert.equal(runningBadgeText(upload),"上传参考图 2/5...");
  assert.match(upload.message,/2\/5/);
  const queue = restore({progressStage:"queued",queueIndex:0,queueLength:5,forecastQueueSeconds:15});
  assert.equal(runningBadgeText(queue),"排队中 · 共 5 个 · 预计 15秒");
  assert.match(queue.message,/共 5 个.*15 秒/);
  const active = restore({progressStage:"generating",elapsedSeconds:45,estimatedRemainingSeconds:179,
    forecastGenerateSeconds:224,progressSource:"stage",progressPercent:99,candidateCount:3,candidateIndex:0});
  assert.equal(active.progressPercent,null);
  assert.equal(active.forecastGenerateSeconds,224);
  assert.equal(runningBadgeText(active),"生成中 1/3 · 20%...");
  assert.match(active.message,/20%.*45 秒.*179 秒/);
  const cli = restore({progressStage:"generating",estimatedRemainingSeconds:130,elapsedSeconds:-1,
    queueIndex:0.5,queueLength:Infinity,totalReferences:"2",uploadedReferences:true,forecastGenerateSeconds:NaN});
  assert.equal(runningBadgeText(cli),"生成中 · 预计剩 2分10秒");
  for (const key of ["elapsedSeconds","queueIndex","queueLength","totalReferences","uploadedReferences","forecastGenerateSeconds"]) {
    assert.equal(cli[key],null);
  }
});

test("画布参考视频按连线进入单镜请求，独立编号、去重，不作为图片或封面发送", async () => {
  const app = await loadAppUi({ story:true, plan:true });
  const plan = app.state.animationPlans.V2;
  const [a, b] = plan.shotPlan.map(shot => shot.shotId);
  const before = JSON.stringify(plan);
  const clip = (id, targets, seconds) => ({
    id, type:"referenceVideo", custom:true, home:a, targets:new Set(targets),
    asset:{name:id+".mp4", mediaType:"video", source:"upload", durationSeconds:seconds,
      sizeBytes:1, dataUrl:"data:video/mp4;base64,"+id, poster:{dataUrl:"data:image/jpeg;base64,Yw=="}}
  });
  const first = clip("YQ==", [a,b], 3);
  const second = clip("Yg==", [a], 5);
  const nodes = new Map([[first.id,first], [second.id,second]]);
  app.setCanvasNodesForTest(nodes);
  const sent = async id => Array.from(await app.collectAllReferenceAssets(id)).filter(v => v.mediaType === "video");
  assert.deepEqual((await sent(a)).map(v => v.dataUrl), [first.asset.dataUrl, second.asset.dataUrl]);
  const [ref] = await sent(b);
  assert.equal(ref.dataUrl, first.asset.dataUrl);
  assert.equal(ref.durationSeconds, 3);
  assert.equal("imageRole" in ref || "poster" in ref, false);
  const duplicate = {...first,id:"copy",targets:new Set([b])};
  nodes.set(duplicate.id, duplicate);
  assert.equal((await sent(b)).length, 1);
  first.targets.delete(a);
  assert.deepEqual((await sent(a)).map(v => v.name), [second.asset.name]);
  assert.equal((await sent(b)).length, 1);
  first.targets.add(a);
  second.asset.durationSeconds = 14;
  await assert.rejects(sent(a), /参考视频总时长/);
  assert.equal(JSON.stringify(plan), before);
});

test("参考视频预览用原始字节创建 Blob 地址，兼容 MOV，关闭后释放地址", async () => {
  const { mountReferencePlayer } = await import("../public/canvas-reference-video.js");
  for (const type of ["video/quicktime", "video/mp4", "video/webm"]) {
    const bytes = Buffer.from([0, 255, 1, 127, 128, 10]);
    const dataUrl = `data:${type};base64,${bytes.toString("base64")}`;
    const player = {
      pause() { this.paused = true; },
      removeAttribute(name) { delete this[name]; },
      load() { this.unloaded = !this.src; }
    };
    const release = mountReferencePlayer(player, { dataUrl, poster:{dataUrl:"poster"} });
    const url = player.src;
    assert.match(url, /^blob:/);
    assert.equal(player.poster, "poster");
    const blob = await (await fetch(url)).blob();
    assert.equal(blob.type, type);
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), bytes);
    release();
    assert.ok(player.paused && player.unloaded);
    await assert.rejects(fetch(url));
  }
});

test("HappyWan 官网 45 秒参考音频上限在前端预检与收集时放行 15.74 秒双人音色，切回 15 秒模型时拦截且不被旧失败状态覆盖", async (t) => {
  const { setCanvasDreaminaVideoMode } = await import("../public/shot-video-resolutions.js");
  t.after(() => setCanvasDreaminaVideoMode("cli"));
  const app = await loadAppUi({ story: true, plan: true });
  const plan = app.state.animationPlans.V2;
  const shot = plan.shotPlan[0];
  const [roleA, roleB] = plan.characterReferencePrompts;
  roleA.referenceImageDataUrl = "data:image/png;base64,YQ==";
  roleB.referenceImageDataUrl = "data:image/png;base64,Yg==";
  roleA.referenceAudioClips = [{ label: "星样音", dataUrl: "data:audio/wav;base64,YQ==", durationSeconds: 4.74, sizeBytes: 1 }];
  roleB.referenceAudioClips = [{ label: "刃样音", dataUrl: "data:audio/wav;base64,Yg==", durationSeconds: 11, sizeBytes: 1 }];
  Object.assign(shot.beats[0], {
    characters: [roleA.characterName, roleB.characterName],
    dialogue: [{ speaker: roleA.characterName, text: "救命" }, { speaker: roleB.characterName, text: "枕头而已" }]
  });
  setCanvasDreaminaVideoMode("direct", [
    {
      id: "dreamina_happywan",
      key: "dreamina_happywan",
      name: "HappyWan",
      resolutions: ["480P", "720P", "1080P"],
      defaultResolution: "1080P",
      ratios: ["16:9", "9:16"],
      fps: 24,
      allowedDurations: [4, 5, 13, 45],
      minDuration: 4,
      maxDuration: 45,
      referenceLimits: {
        maxImages: 50, maxVideos: 10, maxAudios: 10, maxTotal: 70,
        videoMinSeconds: 2, videoDisplayMinSeconds: 2, videoMaxSeconds: 45.2, videoDisplayMaxSeconds: 45,
        videoTotalSeconds: 45.2, videoDisplayTotalSeconds: 45,
        audioMinSeconds: 2, audioDisplayMinSeconds: 2, audioMaxSeconds: 45.2, audioDisplayMaxSeconds: 45,
        audioTotalSeconds: 45.2, audioDisplayTotalSeconds: 45
      }
    },
    {
      id: "seedance2.0_vip",
      key: "dreamina_seedance_40_pro_vision",
      name: "Seedance 2.0 VIP",
      resolutions: ["720p", "1080p"],
      defaultResolution: "720p",
      ratios: ["16:9", "9:16"],
      fps: 24,
      allowedDurations: [4, 5, 13, 15],
      minDuration: 4,
      maxDuration: 15,
      referenceLimits: {
        maxImages: 9, maxVideos: 3, maxAudios: 3, maxTotal: 12,
        videoMinSeconds: 2, videoDisplayMinSeconds: 2, videoMaxSeconds: 15.4, videoDisplayMaxSeconds: 15,
        videoTotalSeconds: 15.4, videoDisplayTotalSeconds: 15,
        audioMinSeconds: 2, audioDisplayMinSeconds: 2, audioMaxSeconds: 15.05, audioDisplayMaxSeconds: 15,
        audioTotalSeconds: 15.05, audioDisplayTotalSeconds: 15
      }
    }
  ]);
  app.state.shotVideoGeneration.shotId = shot.shotId;
  app.state.modelOverrides = { shotVideo: { provider: "Dreamina", model: "dreamina_happywan" } };
  const sentHw = await app.collectAllReferenceAssets(shot.shotId);
  assert.equal(sentHw.filter(a => a.mediaType === "audio").length, 2);

  app.state.modelOverrides = { shotVideo: { provider: "Dreamina", model: "seedance2.0_vip" } };
  await assert.rejects(app.collectAllReferenceAssets(shot.shotId), /参考音频总时长不得超过 15 秒，当前 15\.74 秒/);
});
