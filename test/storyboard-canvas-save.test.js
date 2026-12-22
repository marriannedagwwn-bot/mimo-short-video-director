import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { BrowserWorkspaceStore } from "../src/browser-workspace-store.js";
import { ProductionStateStore } from "../src/production-state-store.js";
import { createCanvasStore } from "../src/storyboard-canvas-store.js";
import { canvasWriter } from "../public/storyboard-canvas-draft.js";
import { minimalStoryboardPlan } from "./helpers/minimal-storyboard-plan.js";

test("画布列表只列出已保存的画布，按书签时间排序，忽略同目录的剪辑时间线", async t => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-list-"));
  t.after(() => fs.rm(rootDir, {recursive:true, force:true}));
  const dir = path.join(rootDir, "project-a", "run-a", "canvas");
  await fs.mkdir(dir, {recursive:true});
  const api = createCanvasStore({rootDir});
  const timeline = {version:1, revision:"plan-r1", updatedAt:"2026-11-30T05:00:00.000Z", timeline:{clips:[]}};
  await fs.writeFile(path.join(dir, "timeline-V1.json"), JSON.stringify(timeline));
  assert.deepEqual((await api.request("list", {})).canvases, []);

  const older = {variantId:"V1", title:"第一份", updatedAt:"2026-11-28T05:00:00.000Z"};
  const newer = {variantId:"V2", title:"第二份", updatedAt:"2026-11-29T05:00:00.000Z"};
  for (const bookmark of [older, newer]) {
    await fs.writeFile(path.join(dir, bookmark.variantId + ".json"), JSON.stringify({bookmark}));
  }
  assert.deepEqual((await api.request("list", {})).canvases,
    [newer, older].map(bookmark => ({projectId:"project-a", runId:"run-a", ...bookmark})));
});

test("保存的项目经页面过期、重启和更换原视频仍可打开，旧草稿不能覆盖新版", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"canvas-retention-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  let now = 1;
  const config = {rootDir:path.join(dir,"sessions"), clock:() => now, cleanupRun:() => assert.fail("已保存的 Run 被清理")};
  const sessions = new BrowserWorkspaceStore(config);
  const pageId = randomUUID();
  const session = await sessions.create({pageId});
  const source = await sessions.setSource(session.id,{buffer:Buffer.from("original"),name:"原片.mp4",type:"video/mp4",expectedGeneration:0,pageId});
  const store = new ProductionStateStore({rootDir:path.join(dir,"runs")});
  const run = await store.createRun({metadata:{browserWorkspaceId:session.id}});
  const ids = {projectId:run.projectId,runId:run.runId};
  await sessions.attachRun(session.id,{...ids,pageId,expectedGeneration:source.generation});
  const plan = minimalStoryboardPlan();
  const artifact = await store.commitArtifact({...ids,artifactType:"animationPlan",artifactId:"animationPlan:V1",
    expectedCurrentRevision:null,requestId:"plan",dependencies:[],content:plan});
  const scope = {...ids,variantId:"V1",revision:artifact.lineage.revision};
  const api = createCanvasStore(store,sessions);
  const shotId = plan.shotPlan[0].shotId;
  const note={id:"note",home:shotId,type:"text",label:"动作",text:"回头",targets:[shotId]};
  const draft = {schema:1,shotId,x:1,y:-2,scale:8,videoParameters:{outputAspectRatio:"9:16",count:2,resolutions:{"Seedance:m1":"480p"}},prompts:[],nodes:[note],offsets:[],groups:[[shotId,note.id]]};
  const save = { ...scope, draft,version:0,requestId:randomUUID() };
  await assert.rejects(api.request("save",{...save,draft:{...draft,shotId:"unknown"}}),e => e.httpStatus===400);
  await assert.rejects(api.request("save",{...save,draft:{...draft,scale:8.01}}),e => e.httpStatus===400);
  for (const groups of [[["unknown",note.id]],[[shotId,note.id],[note.id,shotId]],[[shotId]]])
    await assert.rejects(api.request("save",{...save,draft:{...draft,groups}}),e => e.httpStatus===400);
  assert.equal((await sessions.read(session.id)).canvasSaved,undefined);
  assert.deepEqual(await api.request("save",save),{version:1});
  assert.deepEqual(await api.request("save",save),{version:1});
  await assert.rejects(api.request("save",{...save,requestId:randomUUID()}),e => e.httpStatus===409);
  await assert.rejects(api.request("save",{...save,revision:"old"}),e => e.httpStatus===409);
  const successor = {...save, requestId:randomUUID(), afterRequest:save.requestId};
  assert.deepEqual(await api.request("save",successor),{version:2});
  await assert.rejects(api.request("save",{...successor,requestId:randomUUID()}),e => e.httpStatus===409);
  await sessions.markClosing(session.id,{pageId,expectedGeneration:source.generation});
  now += 360000;
  const reopened = new BrowserWorkspaceStore(config);
  assert.deepEqual(await reopened.sweepExpired(),[]);
  const api2 = createCanvasStore(new ProductionStateStore({rootDir:store.rootDir}),reopened);
  assert.deepEqual((await api2.request("load",scope)).draft,draft);
  assert.equal((await api2.request("list",{})).canvases[0].workspaceId,session.id);
  const fresh = await reopened.resetRun(session.id,{pageId,expectedGeneration:source.generation});
  assert.notEqual(fresh.id,session.id);
  assert.equal(fresh.run,null);
  assert.equal(fresh.source.digest,source.source.digest);
  const nextSource = await reopened.resetSource(session.id,{pageId,expectedGeneration:source.generation});
  assert.equal(nextSource.source,null);
  assert.deepEqual((await reopened.inspect(session.id)).run,ids);
  assert.equal((await fs.readFile((await reopened.getSource(session.id)).path)).toString(),"original");
});

test("保存响应丢失会复用请求标识，后续编辑排队，素材只传一次",async () => {
  const calls = [];
  let first = true, saved = null;
  const writer = canvasWriter({}, {version:0}, () => {}, async (action,body) => {
    calls.push({action,body});
    if (action === "asset") return {key:"a".repeat(64)};
    if (first) {first = false; throw new Error("response lost");}
    saved = body.draft;
    return {version:body.version+1};
  });
  const image = {dataUrl:"data:image/png;base64,YQ=="};
  writer.stage({text:"一",image}); await writer.flush();
  writer.stage({text:"二",image}); await writer.flush(); await writer.flush();
  assert.equal(writer.dirty,false); assert.equal(saved.text,"二");
  assert.deepEqual(saved.image.dataUrl,{canvasMedia:"a".repeat(64)});
  assert.equal(calls.filter(c => c.action==="asset").length,1);
  const saves = calls.filter(c => c.action==="save").map(c => c.body);
  assert.equal(saves[0].requestId,saves[1].requestId);
  assert.notEqual(saves[1].requestId,saves[2].requestId);
  assert.deepEqual(saves.map(s => s.version),[0,0,1]);
});

test("确认刷新时在途写入后面仍有输入，会把最新草稿作为同一页面的后续写入发送",async () => {
  let finish;
  const calls=[];
  const writer = canvasWriter({}, {version:3}, () => {}, async (action,body,keepalive) => {
    calls.push({body,keepalive});
    if (calls.length === 1) await new Promise(resolve => {finish=resolve;});
    return {version:body.version+1};
  });
  writer.stage(() => ({text:"第一版"}));
  const first = writer.flush();
  writer.stage(() => ({text:"刷新前的最后一次输入"}));
  writer.finishOnUnload();
  assert.equal(calls[1].body.draft.text,"刷新前的最后一次输入");
  assert.equal(calls[1].body.afterRequest,calls[0].body.requestId);
  assert.equal(calls[1].keepalive,true);
  finish(); await first; await writer.flush();
});

test("AI 取景只读取本镜当前的全景源，模型返回时连线或源已变就丢弃结果", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-cameras-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const store = new ProductionStateStore({rootDir:dir});
  const {projectId,runId} = await store.createRun();
  const plan = minimalStoryboardPlan();
  const {lineage} = await store.commitArtifact({projectId,runId,artifactType:"animationPlan",artifactId:"animationPlan:V1",
    expectedCurrentRevision:null,requestId:"plan",dependencies:[],content:plan});
  const shotId = plan.shotPlan[0].shotId;
  const scope = {projectId,runId,variantId:"V1",revision:lineage.revision};
  let calls = 0, duringSelection;
  const api = createCanvasStore(store,null,async shot => {
    assert.deepEqual(shot,plan.shotPlan[0]);
    calls++;
    await duringSelection?.();
    return ["chosen"];
  });
  const {key} = await api.request("asset",{...scope,dataUrl:"data:image/png;base64,YQ=="});
  const source = {id:"panorama",type:"image",home:shotId,text:"",label:"全景",targets:[shotId],
    asset:{projection:"equirectangular",dataUrl:{canvasMedia:key}}};
  const draft = {schema:1,shotId,x:0,y:0,scale:1,prompts:[],nodes:[source],offsets:[]};
  let version = 0;
  const save = async () => { ({version} = await api.request("save",{...scope,draft,version,requestId:randomUUID()})); };
  const body = {...scope,nodeId:source.id,sourceKey:key,shotId};
  await save();
  assert.deepEqual(await api.request("choose-cameras",body),{choices:["chosen"]});
  await assert.rejects(api.request("choose-cameras",{...body,sourceKey:"x"}),{httpStatus:409});
  await assert.rejects(api.request("choose-cameras",{...body,shotId:"unlinked"}),{httpStatus:409});
  assert.equal(calls,1);
  duringSelection = async () => {source.targets=[];await save();};
  await assert.rejects(api.request("choose-cameras",body),{httpStatus:409});
  assert.equal(calls,2);
  duringSelection = null;
  source.targets = [shotId];
  source.custom = true;
  delete source.asset.projection;
  await save();
  assert.deepEqual(await api.request("choose-cameras",{...body,sourceKind:"image"}),{choices:["chosen"]});
  await assert.rejects(api.request("choose-cameras",body),{httpStatus:409});
});

test("参考视频原片与封面按素材引用保存，重开后恢复连线，缺少原片时拒绝保存", async t => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(),"canvas-ref-"));
  t.after(() => fs.rm(rootDir,{recursive:true,force:true}));
  const store = new ProductionStateStore({rootDir});
  const {projectId,runId} = await store.createRun({});
  const plan = minimalStoryboardPlan();
  const artifact = await store.commitArtifact({projectId,runId,artifactId:"animationPlan:V1",
    artifactType:"animationPlan",createMediaNamespace:true,expectedCurrentRevision:null,
    requestId:randomUUID(),dependencies:[],content:plan});
  const scope = {projectId,runId,variantId:"V1",revision:artifact.lineage.revision};
  const api = createCanvasStore(store);
  const shotId = plan.shotPlan[0].shotId;
  const asset = {mediaType:"video",source:"upload",name:"ref.mp4",sizeBytes:1,
    durationSeconds:3,width:320,height:180,dataUrl:"data:video/mp4;base64,YQ==",
    poster:{dataUrl:"data:image/jpeg;base64,Yg=="}};
  const node = {id:"video",type:"referenceVideo",home:shotId,custom:true,text:"",label:asset.name,asset,targets:[shotId]};
  const draft = {schema:1,shotId,x:0,y:0,scale:1,prompts:[],nodes:[node],offsets:[]};
  const writer = canvasWriter(scope, {version:0}, () => {}, api.request);
  writer.stage(draft);
  await writer.flush();
  const loaded = await api.request("load",scope);
  assert.equal(loaded.version,1);
  assert.equal(Object.keys(loaded.media).length,2);
  assert.deepEqual(canvasWriter(scope,loaded,()=>{}).draft,draft);
  delete loaded.draft.nodes[0].asset.dataUrl;
  await assert.rejects(api.request("save",{...scope,version:1,requestId:randomUUID(),draft:loaded.draft}), /参考视频缺少/);
});

test("音频节点支持先建空节点保存，也支持上传音频并持久化替换台词绑定，损坏音频被拒绝", async t => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(),"canvas-audio-ref-"));
  t.after(() => fs.rm(rootDir,{recursive:true,force:true}));
  const store = new ProductionStateStore({rootDir});
  const {projectId,runId} = await store.createRun({});
  const plan = minimalStoryboardPlan();
  const artifact = await store.commitArtifact({projectId,runId,artifactId:"animationPlan:V1",
    artifactType:"animationPlan",createMediaNamespace:true,expectedCurrentRevision:null,
    requestId:randomUUID(),dependencies:[],content:plan});
  const scope = {projectId,runId,variantId:"V1",revision:artifact.lineage.revision};
  const api = createCanvasStore(store);
  const shotId = plan.shotPlan[0].shotId;

  // 1) 空音频节点（用户先在画布建节点，稍后再截取并上传 MP3）可合法保存与恢复
  const emptyAudioNode = {id:"audio-empty",type:"referenceAudio",home:shotId,custom:true,text:"第1–5秒哥伦比娅哼唱",label:"参考音频",targets:[shotId]};
  const draft1 = {schema:1,shotId,x:0,y:0,scale:1,prompts:[],nodes:[emptyAudioNode],offsets:[]};
  const writer = canvasWriter(scope, {version:0}, () => {}, api.request);
  writer.stage(draft1);
  await writer.flush();
  const loaded1 = await api.request("load",scope);
  assert.equal(loaded1.version,1);
  assert.deepEqual(loaded1.draft.nodes[0], emptyAudioNode);

  // 2) 上传 MP3 并绑定替换台词后，音频字节按素材哈希单份存储，重开后完整恢复
  const uploadedAsset = {mediaType:"audio",source:"upload",name:"新月的摇篮曲.mp3",sizeBytes:4096,
    durationSeconds:4.0,mimeType:"audio/mpeg",dataUrl:"data:audio/mpeg;base64,SUQzBAAAAAA="};
  const readyAudioNode = {
    ...emptyAudioNode,
    label: uploadedAsset.name,
    asset: uploadedAsset,
    replacesDialogue: { shotId, speaker: "哥伦比娅", text: "啦——啦啦——啦啦——" }
  };
  const draft2 = { ...draft1, nodes: [readyAudioNode] };
  writer.stage(draft2);
  await writer.flush();
  const loaded2 = await api.request("load",scope);
  assert.equal(loaded2.version,2);
  assert.equal(Object.keys(loaded2.media).length,1);
  assert.deepEqual(canvasWriter(scope,loaded2,()=>{}).draft,draft2);

  // 3) 缺少时长或绑定到未知镜头的替换台词被确定性拒绝
  const brokenAudio = structuredClone(loaded2.draft);
  brokenAudio.nodes[0].asset.durationSeconds = 0;
  await assert.rejects(api.request("save",{...scope,version:2,requestId:randomUUID(),draft:brokenAudio}), /参考音频缺少/);
  const brokenDialogue = structuredClone(loaded2.draft);
  brokenDialogue.nodes[0].replacesDialogue = { shotId: "A99", speaker: "哥伦比娅", text: "啦——啦啦——啦啦——" };
  await assert.rejects(api.request("save",{...scope,version:2,requestId:randomUUID(),draft:brokenDialogue}), /替换台词格式无效/);
});
