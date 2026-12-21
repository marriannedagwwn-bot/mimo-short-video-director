import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { saveDreaminaDirectSession } from "../src/dreamina-direct.js";
import { dreaminaSignedHeaders } from "../src/dreamina-http.js";
import { agentConfig } from "./fixtures/dreamina-catalog.js";
import { setCanvasDreaminaVideoMode, shotVideoResolutionOptions, canvasDreaminaVideoGroups } from "../public/shot-video-resolutions.js";
import { canvasDreaminaImageParameters } from "../public/gemini-image-models.js";
import { dreaminaPublicCatalogSpecs, directImageSize } from "../src/dreamina-direct-models.js";
import { directTaskStatus, generateDreaminaDirectImages, generateDreaminaDirectVideo,
  recoverDreaminaDirectShotVideo, resumeDreaminaDirectShotVideo } from "../src/dreamina-direct-media.js";
import { dreaminaImageClient, dreaminaTaskHistory, dreaminaTaskStatus, withDreaminaDownload,
  resumeDreaminaShotVideo, recoverDreaminaShotVideo } from "../src/dreamina-media.js";
import { canvasAccountStatus, dreaminaDirectAction, dreaminaConnection, disconnectCanvasAccount } from "../src/libtv-connection.js";
import { runWithDurableTaskContext } from "../src/durable-task-context.js";
import { generateShotVideo } from "../src/shot-video-generator.js";
import { setDreaminaCliRunnerForTests } from "../src/dreamina-cli.js";
import { canvasDreaminaImageSizes, setCanvasDreaminaImageMode } from "../public/gemini-image-models.js";
import { productionRequestHeaders } from "../public/production-lineage-client.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=","base64");
const mp4 = Buffer.from("000000186674797069736f6d","hex");
const prompt = "unit-private-draft";
const image = {count:1,prompt,size:"16:9",model:"5.5",imageSize:"1.5K"};
const video = {prompt,model:"seedance2.0mini",parameters:{aspectRatio:"16:9",durationSeconds:4,resolution:"480p"}};
const catalogPath = "/mweb/v1/creation_agent/v2/get_agent_config";
const imageKey = "high_aes_general_v55";
const videoKey = "dreamina_seedance_40_mini";

async function fixture(t, config = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"dreamina-http-media-"));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const calls = [], submissions = [], progress = [], patches = [];
  const uid = "17", user = createHash("sha256").update(uid).digest("hex");
  const auth = {user,cookies:[{name:"passport_csrf_token",value:randomUUID(),path:"/",expires:null}]};
  const ok = data => Response.json({ret:"0",data});
  const catalog = key => ({model_list:[{model_req_key:key,model_name:key}]});
  const fetchImpl = async (raw,init) => {
    const {hostname,pathname,searchParams:q} = new URL(raw);
    const headers = new Headers(init.headers);
    assert.equal(init.redirect,"error");
    calls.push(pathname);
    if (hostname !== "jimeng.jianying.com") {
      assert.ok(!headers.has("cookie"));
      if (q.get("Action") === "ApplyUploadInner") {
        assert.equal(q.get("FileType"),"video");
        return Response.json({Result:{InnerUploadAddress:{UploadNodes:[{
          UploadHost:"tos-d-x-lf.douyin.com",StoreInfos:[{StoreUri:"store/video",Auth:"unit"}],SessionKey:"unit"
        }]}}});
      }
      if (pathname === "/upload/v1/store/video") return Response.json({code:2000});
      if (q.get("Action") === "CommitUploadInner") return Response.json({Result:{Results:[
        {Vid:"unit-vid",VideoMeta:config.videoMeta ?? {Width:1280,Height:720,Duration:14.966}}
      ]}});
      if (q.get("Action") === "ApplyImageUpload") return Response.json({Result:{UploadAddress:{
        UploadHosts:["tos-unit.volces.com"],StoreInfos:[{StoreUri:"store/image",Auth:"unit"}],SessionKey:"unit"
      }}});
      if (pathname === "/upload/v1/store/image") return Response.json({code:2000});
      if (q.get("Action") === "CommitImageUpload") return Response.json({Result:{PluginResult:[
        {ImageUri:"remote/image",ImageWidth:1,ImageHeight:1,ImageFormat:"png"}
      ]}});
      if (hostname === "asset.byteimg.com" || (config.url && raw === config.url)) return config.response?.() ?? new Response(config.download ?? (pathname === "/image" ? png : mp4));
      throw Error("未授权测试目标");
    }
    if (pathname.endsWith("get_agent_config")) return config.catalog ? Response.json(config.catalog) : ok({image_data:catalog(imageKey),video_data:catalog(videoKey)});
    assert.ok(headers.has("cookie"));
    if (pathname === "/passport/account/info/v2/") return Response.json({message:"success",data:{user_id_str:uid}});
    assert.equal(headers.get("sign"),dreaminaSignedHeaders(pathname,{deviceTime:headers.get("device-time")}).sign);
    const body = JSON.parse(init.body);
    if (pathname.endsWith("/user_credit")) return ok({credit:{vip_credit:2,gift_credit:3,purchase_credit:0}});
    if (pathname.endsWith("/get_upload_token")) return ok({access_key_id:"fixture",secret_access_key:"unit",
      session_token:"unit",space_name:"space",upload_domain:body.scene === 1 ? "vod.bytedanceapi.com" : "imagex.bytedanceapi.com"});
    if (pathname === "/mweb/v1/aigc_draft/generate") {
      assert.equal(q.get("da_version"),"3.3.42");
      assert.equal(q.get("aid"),"513695");
      assert.equal(q.get("aigc_features"),"app_lip_sync");
      assert.equal(q.has("a_bogus"),false);
      assert.equal(headers.has("x-secsdk-web-signature"),false);
      const pending = progress.at(-1)?.dreaminaReceipt;
      const id = body.submit_id;
      submissions.push({body,pending});
      if (config.rejected) return Response.json(config.rejected);
      return ok({aigc_data:{submit_id:id,history_record_id:"h",task:{task_id:"t"},...config.submitted}});
    }
    if (pathname === "/mweb/v1/get_history_by_ids") {
      const [id] = body.submit_ids;
      const kind = submissions.find(s => s.body.submit_id === id)?.body.draft_content.includes("image_base_component") ? "image" : "video";
      const [status,queue_status,fields] = config.states?.shift() ?? [50,3];
      const url = config.url ?? "https://asset.byteimg.com/" + kind;
      return ok({[id]:{uid:config.uid ?? uid,status,submit_id:id,history_record_id:"h",queue_info:{queue_status},
        task:{status,submit_id:id,history_id:"h",task_id:"t",resp_ret:{ret:"0"}},
        item_list:[kind === "image" ? {image:{large_images:[{image_url:url}]}} :
          {video:{transcoded_video:{origin:{video_url:url}}}}],...config.record,...fields}});
    }
    throw Error("未授权模拟接口");
  };
  const connection = {dir,auth,user,uid,fetchImpl,signal:AbortSignal.timeout(10000),pollMs:0};
  const run = fn => runWithDurableTaskContext({heartbeat:patch=>{
    patches.push(structuredClone(patch));
    progress.push({...progress.at(-1),...structuredClone(patch)});
  }},fn);
  return {connection,calls,submissions,progress,patches,run,outputPath:path.join(dir,"video.mp4")};
}

test("画布选中 5.5 传递明确型号，精确匹配官网像素表，CLI 分辨率保持独立", t => {
  t.after(()=>{setCanvasDreaminaImageMode("cli");delete globalThis.sessionStorage;});
  globalThis.sessionStorage = {getItem:() => JSON.stringify({imageGeneration:{provider:"Dreamina",model:"5.5"}})};
  setCanvasDreaminaImageMode("direct");
  assert.deepEqual(canvasDreaminaImageSizes("5.5"),["1.5K","2K","3K"]);
  assert.equal(productionRequestHeaders()["x-mimo-dreamina-image-model"],"5.5");
  assert.deepEqual(canvasDreaminaImageSizes("5.0Pro"),["1.5K","2K"]);
  assert.deepEqual(productionRequestHeaders(),{});
  setCanvasDreaminaImageMode("cli");
  assert.ok(canvasDreaminaImageSizes("5.0Pro").includes("4K"));
  assert.equal(directImageSize("5.5","1:1","3K").width,2880);
  assert.equal(directImageSize("3.0","16:9","1K").height,936);
  assert.throws(()=>directImageSize("5.0","3:4","4K"),/分辨率/);
  assert.throws(()=>directImageSize("5.5","0x0","2K"),/画幅/);
  assert.throws(()=>directImageSize("5.5","7:8","2K"),/画幅/);
});

test("Seedream 5.5 文生图在发单前持久化回执，20/1 → 45/2 → 50/3，下载校验并按流式接口发布", async t => {
  const f = await fixture(t,{states:[[20,1],[45,2],[50,3]]});
  const events = [];
  await f.run(()=>generateDreaminaDirectImages(image,e=>events.push(e),f.connection));
  assert.equal(f.submissions.length,1);
  const [{body,pending}] = f.submissions;
  assert.deepEqual(pending,{provider:"Dreamina",model:"5.5",resolution:"1.5k",submitId:body.submit_id});
  const {generate,gen_option} = JSON.parse(body.draft_content).component_list[0].abilities;
  assert.equal(generate.core_param.model,imageKey);
  assert.equal(generate.core_param.large_image_info.width,1920);
  assert.equal(generate.core_param.large_image_info.height,1080);
  assert.equal(generate.core_param.intelligent_ratio,false);
  assert.equal(gen_option.gen_count,1);
  assert.equal(events[0].b64_json,png.toString("base64"));
  assert.equal(events.at(-1).type,"image_generation.completed");
  assert.equal(f.calls.filter(p=>p.endsWith("get_history_by_ids")).length,3);
  assert.ok(!JSON.stringify(f.progress).includes(prompt));
  assert.ok(!JSON.stringify(f.progress).includes(f.connection.auth.cookies[0].value));
  const file = path.join(f.connection.dir,"receipts",f.connection.user,"image-"+body.submit_id+".json");
  assert.deepEqual(JSON.parse(await fs.readFile(file,"utf8")),{...pending,historyId:"h"});
});

test("图片参考按顺序上传并进入 UnifiedEdit，20/2 要继续轮询，纯文不上传", async t => {
  const f = await fixture(t,{states:[[20,1],[20,2],[50,3]]});
  const ref = path.join(f.connection.dir,"image.png");
  await fs.writeFile(ref,png);
  const request = {...video,outputPath:f.outputPath,inputArtifacts:[{mediaType:"image",path:ref}]};
  const receipt = await f.run(()=>generateDreaminaDirectVideo(request,f.connection));
  assert.equal(receipt.historyId,"h");
  assert.deepEqual(await fs.readFile(f.outputPath),mp4);
  assert.equal(f.calls.filter(p=>p.endsWith("get_history_by_ids")).length,3);
  const draft = JSON.parse(f.submissions[0].body.draft_content);
  assert.deepEqual(draft.min_features,["AIGC_Video_UnifiedEdit"]);
  const component = draft.component_list[0];
  assert.equal(component.gen_type,10);
  const params = component.abilities.gen_video.text_to_video_params;
  assert.equal(params.model_req_key,videoKey);
  const [input] = params.video_gen_inputs;
  assert.equal(input.duration_ms,4000);
  assert.equal(input.resolution,"480p");
  assert.equal(input.unified_edit_input.material_list[0].image_info.image_uri,"remote/image");
  assert.deepEqual(input.unified_edit_input.meta_list,[{meta_type:"text",text:prompt}]);
  await generateDreaminaDirectVideo({...request,inputArtifacts:[]},f.connection);
  assert.equal(f.calls.filter(p=>p.endsWith("/get_upload_token")).length,1);
  assert.equal(f.submissions.length,2);
});

test("直连找回允许官网 vlabvod 等下载节点，不向 CDN 发送账号 Cookie",async t=>{
  for (const host of ["v9-artist.vlabvod.com","asset.bytetos.com","asset.douyinpic.com","asset.capcutvod.com"]) {
    const f = await fixture(t,{url:"https://"+host+"/video"});
    await recoverDreaminaDirectShotVideo({connection:f.connection,model:video.model,
      receipts:[{provider:"Dreamina",submitId:randomUUID()}],outputPathForCandidate:()=>f.outputPath});
    assert.deepEqual(f.calls,[catalogPath,"/mweb/v1/get_history_by_ids","/video"]);
    assert.deepEqual(await fs.readFile(f.outputPath),mp4);
  }
});

test("手动找回遇到排队或生成中只查一次并返回 409，后台续接才继续轮询",async t=>{
  for (const state of [[20,1],[20,2],[45,2]]) {
    const f = await fixture(t,{states:[state,state,[50,3]]});
    const args = {connection:f.connection,model:video.model,
      receipts:[{provider:"Dreamina",submitId:randomUUID()}],outputPathForCandidate:()=>f.outputPath};
    await assert.rejects(recoverDreaminaDirectShotVideo(args),{
      name:"ProductionStateError",httpStatus:409,message:"即梦尚未完成生成，请稍后重新获取结果。"
    });
    const history = "/mweb/v1/get_history_by_ids";
    assert.deepEqual(f.calls,[catalogPath,history]);
    await assert.rejects(fs.stat(f.outputPath),{code:"ENOENT"});
    await resumeDreaminaDirectShotVideo(args);
    assert.deepEqual(f.calls,[catalogPath,history,catalogPath,history,history,"/video"]);
    assert.equal(f.submissions.length,0);
  }
});

test("无效参考图与未核验的未知素材类型在任何上传和发单前拒绝",async t=>{
  const f = await fixture(t);
  for (const referenceImageDataUrl of ["url","data:image/png;base64,AAAA","data:image/jpeg;base64,"+png.toString("base64")]) {
    await assert.rejects(generateDreaminaDirectImages({...image,referenceImageDataUrl},()=>{},f.connection),/参考图/);
  }
  await assert.rejects(generateDreaminaDirectVideo({...video,inputArtifacts:[{mediaType:"image"},{mediaType:"subtitle"}]},f.connection),
    /直连 HTTP 暂未核验该参考素材草稿结构/);
  assert.deepEqual(f.calls,[]);
});

test("参考音频经 VOD 上传并按已核验官网 audio_info 与 meta_list 绑定，支持 @音频N 与 参考音频N 并校检总时长",async t=>{
  const f = await fixture(t, { videoMeta: { Duration: 4.74 } });
  const wav = Buffer.concat([Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt "), Buffer.alloc(32)]);
  const imgPath = path.join(f.connection.dir,"sw.png");
  const wav1Path = path.join(f.connection.dir,"audio-ref-1.wav");
  const wav2Path = path.join(f.connection.dir,"audio-ref-2.wav");
  await fs.writeFile(imgPath,png);
  await fs.writeFile(wav1Path,wav);
  await fs.writeFile(wav2Path,Buffer.concat([wav, Buffer.from([1,2,3,4])]));
  const audioPrompt = "参考图1 是银狼，参考音频1 是银狼音色，@音频2 是星音色。";
  await f.run(()=>generateDreaminaDirectVideo({
    ...video,
    prompt: audioPrompt,
    outputPath: f.outputPath,
    inputArtifacts: [
      { mediaType: "image", name: "sw.png", path: imgPath },
      { mediaType: "audio", name: "audio-ref-1.wav", path: wav1Path, durationSeconds: 4.74 },
      { mediaType: "audio", name: "audio-ref-2.wav", path: wav2Path, durationSeconds: 5.9 }
    ]
  }, f.connection));
  const draft = JSON.parse(f.submissions[0].body.draft_content);
  const { material_list, meta_list } = draft.component_list[0].abilities.gen_video.text_to_video_params.video_gen_inputs[0].unified_edit_input;
  assert.deepEqual(material_list.map(m => m.material_type), ["image", "audio", "audio"]);
  assert.equal(material_list[1].audio_info.type, "audio");
  assert.equal(material_list[1].audio_info.source_from, "upload");
  assert.equal(material_list[1].audio_info.vid, "unit-vid");
  assert.equal(material_list[1].audio_info.duration, 4740);
  assert.equal(material_list[1].audio_info.name, "audio-ref-1");
  assert.equal(material_list[2].audio_info.name, "audio-ref-2");
  const refs = meta_list.filter(m => m.material_ref).map(m => [m.meta_type, m.material_ref.material_idx]);
  assert.deepEqual(refs, [["image", 0], ["audio", 1], ["audio", 2]]);
  // 超出 3 段音频上限在上传前拦截
  await assert.rejects(generateDreaminaDirectVideo({
    ...video,
    outputPath: f.outputPath,
    inputArtifacts: [1,2,3,4].map(n => ({ mediaType: "audio", name: `a${n}.wav`, path: wav1Path, durationSeconds: 3 }))
  }, f.connection), /最多.*音频/);
  // 总时长超 15 秒时拒绝发单
  const fLong = await fixture(t, { videoMeta: { Duration: 8 } });
  await assert.rejects(generateDreaminaDirectVideo({
    ...video,
    outputPath: fLong.outputPath,
    inputArtifacts: [
      { mediaType: "audio", name: "audio-ref-1.wav", path: wav1Path, durationSeconds: 8 },
      { mediaType: "audio", name: "audio-ref-2.wav", path: wav2Path, durationSeconds: 8 }
    ]
  }, fLong.connection), /参考音频总时长超过 15 秒/);
  assert.equal(fLong.submissions.length, 0);
  // HappyWan 官网声明支持 45.2 秒参考音频（回放星 4.74s + 刃 11s = 15.74s 放行，超 45 秒仍拦截）
  const hwCatalog = agentConfig();
  const hwRow = hwCatalog.data.video_data.model_list.find(m => m.model_req_key === "dreamina_happywan");
  hwRow.options.push({
    key: "unified_edit",
    unified_edit_config: {
      supported_materials: [
        { material_type: 1, limit: { max_count: 50 } },
        { material_type: 2, limit: { max_count: 10, min_duration: 2, max_duration: 45.2, max_file_size: 200 } },
        { material_type: 3, limit: { max_count: 10, min_duration: 2, max_duration: 45.2, max_file_size: 15 } }
      ],
      max_total_count: 70,
      max_total_video_duration: 45.2,
      max_total_audio_duration: 45.2
    }
  });
  const fHw = await fixture(t, { catalog: hwCatalog, videoMeta: { Duration: 11 } });
  await fHw.run(() => generateDreaminaDirectVideo({
    prompt: audioPrompt,
    model: "dreamina_happywan",
    parameters: { aspectRatio: "16:9", durationSeconds: 13, resolution: "1080p" },
    outputPath: fHw.outputPath,
    inputArtifacts: [
      { mediaType: "image", name: "sw.png", path: imgPath },
      { mediaType: "audio", name: "xing.wav", path: wav1Path, durationSeconds: 4.74 },
      { mediaType: "audio", name: "blade.wav", path: wav2Path, durationSeconds: 11 }
    ]
  }, fHw.connection));
  assert.equal(fHw.submissions.length, 1);
  const fHwOver = await fixture(t, { catalog: hwCatalog, videoMeta: { Duration: 24 } });
  await assert.rejects(generateDreaminaDirectVideo({
    prompt: audioPrompt,
    model: "dreamina_happywan",
    parameters: { aspectRatio: "16:9", durationSeconds: 13, resolution: "1080p" },
    outputPath: fHwOver.outputPath,
    inputArtifacts: [
      { mediaType: "image", name: "sw.png", path: imgPath },
      { mediaType: "audio", name: "xing.wav", path: wav1Path, durationSeconds: 24 },
      { mediaType: "audio", name: "blade.wav", path: wav2Path, durationSeconds: 24 }
    ]
  }, fHwOver.connection), /参考音频总时长超过 45 秒/);
  assert.equal(fHwOver.submissions.length, 0);
});

test("提交拒绝、审核退回、未知状态、串号与伪媒体均停止，不重试不改用 CLI",async t=>{
  for (const [config,pattern] of [
    [{rejected:{ret:"1014"}},/1014/],[{rejected:{ret:"0",data:{fail_code:1}}},/审核/],
    [{states:[[30,3]]},/审核/],[{record:{fail_starling_key:"denied"}},/审核/],
    [{record:{fail_starling_message:"denied"}},/审核/],[{states:[[45,3]]},/未经核验/],
    [{record:{uid:"18"}},/账号/],[{record:{history_record_id:"other"}},/编号/],
    [{url:"https://v9-artist.vlabvod.com.invalid/video"},/域名/],[{url:"http://v9-artist.vlabvod.com/video"},/域名/],
    [{url:"https://user@v9-artist.vlabvod.com/video"},/域名/],[{url:"https://127.0.0.1/file"},/域名/],[{download:png},/魔数/]
  ]) {
    const f = await fixture(t,config);
    await assert.rejects(generateDreaminaDirectVideo({...video,outputPath:f.outputPath},f.connection),pattern);
    assert.equal(f.submissions.length,1);
    assert.equal(f.calls.filter(p=>p.endsWith("get_history_by_ids")).length,config.rejected ? 0 : 1);
    await assert.rejects(fs.stat(f.outputPath),{code:"ENOENT"});
  }
  const f = await fixture(t,{download:Buffer.alloc(0)});
  await assert.rejects(generateDreaminaDirectImages(image,()=>assert.fail(),f.connection),/魔数/);
});

test("无 CLI 画布激活、文生图、单镜生成、断点续接、找回及账号内下载，不重复下单",async t=>{
  const config = {};
  const f = await fixture(t,config);
  const {dir,auth,fetchImpl} = f.connection;
  const oldEnv = process.env;
  process.env = {...oldEnv,DREAMINA_AUTH_DIR:dir,LIBTV_AUTH_DIR:path.join(dir,"canvas"),DREAMINA_CLI_BIN:path.join(dir,"missing")};
  let cliCalls = 0;
  setDreaminaCliRunnerForTests(async()=>{cliCalls++;throw Error("unexpected CLI");});
  t.after(()=>{process.env=oldEnv;setDreaminaCliRunnerForTests(null);});
  t.mock.method(globalThis,"fetch",fetchImpl);
  await saveDreaminaDirectSession(auth);
  const initial = await canvasAccountStatus();
  const {account} = await dreaminaDirectAction({version:initial.version,action:"activate"});
  const {version} = account;
  const connection = await dreaminaConnection(version);
  assert.equal(connection.mode,"direct");
  assert.equal(account.balance,5);
  assert.equal(account.generationAuthorized,true);
  await assert.rejects(dreaminaConnection(initial.version),/已变化/);
  await dreaminaImageClient.generateImagesStream({...image,accountVersion:version},()=>{});
  const opts = {videoProvider:"Dreamina",videoModel:video.model,accountVersion:version,
    generationMode:"all_reference",aspectRatio:"16:9",resolution:"480p",outputRoot:dir,
    runId:"direct",shot:{shotId:"A01",durationSeconds:4,videoPrompt:prompt}};
  await assert.rejects(generateShotVideo({...opts,referenceAssets:[{mediaType:"subtitle"}]}),/暂未核验/);
  config.download = execFileSync("ffmpeg",["-v","error","-f","lavfi","-i","color=size=160x90:duration=4:rate=2",
    "-c:v","mpeg4","-movflags","frag_keyframe+empty_moov","-f","mp4","pipe:1"]);
  const generated = await f.run(()=>generateShotVideo({...opts,referenceAssets:[{
    name:"unit.png",mediaType:"image",source:"upload",dataUrl:"data:image/png;base64,"+png.toString("base64")
  },{
    name:"unit.mp4",mediaType:"video",source:"upload",dataUrl:"data:video/mp4;base64,"+config.download.toString("base64")
  }]}));
  assert.ok(f.calls.includes("/upload/v1/store/video"));
  const {receipt} = generated.videos[0];
  const {submitId} = receipt;
  assert.equal(receipt.resolution,"480p");
  assert.equal((await dreaminaTaskHistory({version})).tasks.length,2);
  assert.equal((await dreaminaTaskStatus({version,submitId})).status,"success");
  await withDreaminaDownload({version,submitId,kind:"video"},async({handle,type,size})=>{
    assert.equal(type,"video/mp4");
    assert.equal(size,config.download.length);
    assert.deepEqual(await handle.readFile(),config.download);
  });
  for (const resume of [resumeDreaminaShotVideo,recoverDreaminaShotVideo]) {
    const progress = {dreaminaReceipt:resume === resumeDreaminaShotVideo ? {provider:"Dreamina",submitId,model:video.model} : receipt};
    const {videos} = await resume({accountVersion:version,model:video.model,progress,outputPathForCandidate:()=>f.outputPath});
    assert.equal(videos[0].receipt.historyId,"h");
    assert.deepEqual(await fs.readFile(f.outputPath),config.download);
  }
  assert.equal(f.submissions.length,2);
  const pure = await generateShotVideo({...opts,referenceAssets:[]});
  const other = pure.videos[0].receipt;
  const input = JSON.parse(f.submissions.at(-1).body.draft_content).component_list[0]
    .abilities.gen_video.text_to_video_params.video_gen_inputs[0];
  assert.deepEqual(input.unified_edit_input.material_list,[]);
  await f.run(()=>resumeDreaminaShotVideo({accountVersion:version,model:video.model,
    progress:{dreaminaReceipts:[receipt,other]},outputPathForCandidate:i=>path.join(dir,"candidate-"+i+".mp4")}));
  assert.deepEqual(f.progress.at(-1).dreaminaReceipts,[receipt,other]);
  assert.equal(f.submissions.length,3);
  assert.ok(!JSON.stringify(f.progress).includes(prompt));
  config.catalog = agentConfig();
  const result = await generateShotVideo({...opts,videoModel:"dreamina_pixverse_7",resolution:"4k",
    shot:{...opts.shot,durationSeconds:60},referenceAssets:[]});
  assert.equal(result.videos[0].receipt.resolution,"4K");
  await disconnectCanvasAccount(version,"Dreamina");
  assert.ok(connection.signal.aborted);
  assert.equal(cliCalls,0);
});

test("第三方图片模型按官网默认 8k 和自定义 3k 像素生成，规格缺失时拒绝",async t=>{
  const config = {catalog:agentConfig()};
  const f = await fixture(t,config);
  const model = "jm_image_model_gg_bp_3";
  const generate = imageSize=>generateDreaminaDirectImages({...image,model,imageSize},()=>{},f.connection);
  for (const [tier,width,height] of [[undefined,7680,4320],["3K",3984,2241]]) {
    await generate(tier);
    const body = f.submissions.at(-1).body;
    assert.equal(body.extend.root_model,model);
    const core = JSON.parse(body.draft_content).component_list[0].abilities.generate.core_param;
    const info = core.large_image_info;
    assert.equal(core.model,model);
    assert.deepEqual([info.width,info.height,info.resolution_type],[width,height,tier ? "3k":"8k"]);
  }
  await assert.rejects(generate("2K"),/分辨率/);
  config.catalog.data.image_data.model_list[8]={model_req_key:model,model_name:"unknown"};
  await assert.rejects(generate("8K"),/resolution_map/);
  assert.equal(f.submissions.length,2);
});

test("Vidu 离散时长、PixVerse 60 秒与官网原大小写贯穿提交和找回",async t=>{
  const f = await fixture(t,{catalog:agentConfig()});
  const generate = (model,resolution,durationSeconds,aspectRatio="16:9") => generateDreaminaDirectVideo({
    ...video,model,parameters:{resolution,durationSeconds,aspectRatio},outputPath:f.outputPath
  },f.connection);
  const vidu = "dreamina_vidu_q4", pix = "dreamina_pixverse_7";
  for (const [model,res,seconds,exact] of [[vidu,"720p",4,"720P"],[vidu,"2k",8,"2K"],[pix,"4k",60,"4K"]]) {
    const receipt = await generate(model,res,seconds);
    const draft = JSON.parse(f.submissions.at(-1).body.draft_content);
    const params = draft.component_list[0].abilities.gen_video.text_to_video_params;
    assert.equal(params.model_req_key,model);
    assert.equal(params.video_gen_inputs[0].resolution,exact);
    assert.equal(params.video_gen_inputs[0].duration_ms,seconds*1000);
    assert.equal(receipt.resolution,exact);
    const args = {connection:f.connection,model,receipts:[receipt],outputPathForCandidate:()=>f.outputPath};
    for (const read of [recoverDreaminaDirectShotVideo,resumeDreaminaDirectShotVideo]) {
      assert.equal((await read(args)).videos[0].receipt.resolution,exact);
      await assert.rejects(read({...args,receipts:[{...receipt,resolution:"8K"}]}),/分辨率/);
      await assert.rejects(read({...args,parameters:{aspectRatio:"1:1"}}),/画幅/);
      await assert.rejects(read({...args,parameters:{durationSeconds:61}}),/时长/);
      await assert.rejects(read({...args,parameters:{resolution:"8K"}}),/分辨率/);
    }
  }
  await assert.rejects(generate(vidu,"720p",6),/时长/);
  await assert.rejects(generate(pix,"720p",61),/时长/);
  await assert.rejects(generate(vidu,"720p",8,"1:1"),/画幅/);
  await assert.rejects(generate("prompt_only","720p",4),/未返回/);
  assert.equal(f.submissions.length,3);
});

test("画布按直连目录展示型号的原始选项，切回 CLI 清除选择和规格",async t=>{
  const f = await fixture(t,{catalog:agentConfig()});
  const {images,videos} = await dreaminaPublicCatalogSpecs(f.connection);
  const model = "jm_image_model_gg_bp_3", video = "dreamina_vidu_q4";
  globalThis.sessionStorage = {getItem:()=>JSON.stringify({imageGeneration:{provider:"Dreamina",model},
    shotVideo:{provider:"Dreamina",model:video}})};
  t.after(()=>{setCanvasDreaminaImageMode("cli");setCanvasDreaminaVideoMode("cli");delete globalThis.sessionStorage;});
  setCanvasDreaminaImageMode("direct",images);
  setCanvasDreaminaVideoMode("direct",videos);
  assert.deepEqual(canvasDreaminaImageSizes(model),["8k","3k"]);
  const params = canvasDreaminaImageParameters({model:"Dreamina/"+model,summary:["16:9","2K","1 张"],groups:[{key:"resolution"}]});
  assert.equal(params.summary[1],"8K");
  assert.deepEqual(params.groups[0].choices.map(c=>c.label),["8K","3K"]);
  assert.deepEqual(shotVideoResolutionOptions("Dreamina",video),["720P","2K"]);
  assert.deepEqual(canvasDreaminaVideoGroups([{key:"resolution"}])[0].choices.map(c=>c.value),["720P","2K"]);
  assert.deepEqual(productionRequestHeaders(),{"x-mimo-dreamina-image-model":model,"x-mimo-dreamina-video-model":video});
  setCanvasDreaminaImageMode("cli");
  setCanvasDreaminaVideoMode("cli");
  assert.deepEqual(productionRequestHeaders(),{});
  assert.deepEqual(shotVideoResolutionOptions("Dreamina","seedance2.0mini"),["720p"]);
});

test("即梦直连心跳按阶段清空旧值，保留候选回执，只有成片下载按字节报进度",async t=>{
  const now = 1797593963736;
  t.mock.method(Date,"now",()=>now);
  const queued = {queue_info:{queue_status:1,queue_idx:2,queue_length:5},forecast_queue_cost:30};
  const running = {forecast_generate_cost:224,created_time:(now-45000)/1000};
  const bytes = Buffer.concat([mp4,Buffer.alloc(100-mp4.length)]);
  const config = {submitted:queued,states:[[20,1,queued],[20,2,running],[45,2,{...running,created_time:(now-230000)/1000}],[50,3]],
    response:()=>new Response(new ReadableStream({start(controller){
      for (const chunk of [bytes.subarray(0,64),bytes.subarray(64,65),bytes.subarray(65)]) controller.enqueue(chunk);
      controller.close();
    }}),{headers:{"Content-Length":"100"}})};
  const f = await fixture(t,config);
  const ref = {mediaType:"image",path:path.join(f.connection.dir,"ref.png")};
  await fs.writeFile(ref.path,png);
  const batch = {};
  const generate = () => f.run(()=>generateDreaminaDirectVideo({...video,inputArtifacts:[ref,ref],outputPath:f.outputPath},f.connection,batch));
  const first = await generate();
  const rows = stage=>f.progress.filter(p=>p.progressStage===stage);
  assert.deepEqual([...new Set(f.progress.map(p=>p.progressStage))],["uploading","submitting","queued","generating","downloading"]);
  assert.deepEqual(rows("uploading").map(p=>[p.uploadedReferences,p.totalReferences]),[[0,2],[1,2],[1,2],[2,2]]);
  assert.equal(rows("submitting")[0].totalReferences,null);
  assert.equal(rows("submitting")[0].uploadedReferences,null);
  assert.equal(rows("submitting")[0].dreaminaReceipt.submitId,first.submitId);
  assert.equal(rows("queued").length,2);
  const q = rows("queued").at(-1);
  assert.deepEqual([q.queueIndex,q.queueLength,q.forecastQueueSeconds,q.estimatedRemainingSeconds],[2,5,30,30]);
  const [active,over] = rows("generating");
  assert.deepEqual([active.queueIndex,active.queueLength,active.forecastQueueSeconds],[null,null,null]);
  assert.deepEqual([active.forecastGenerateSeconds,active.elapsedSeconds,active.estimatedRemainingSeconds],[224,45,179]);
  assert.deepEqual([over.elapsedSeconds,over.estimatedRemainingSeconds],[230,null]);
  assert.deepEqual(rows("downloading").map(p=>p.downloadPercent),[null,64,99]);
  for (const p of rows("downloading")) {
    assert.deepEqual([p.elapsedSeconds,p.forecastGenerateSeconds,p.estimatedRemainingSeconds],[null,null,null]);
    assert.equal(p.remoteTaskId,first.submitId);
    assert.deepEqual(p.dreaminaReceipt,first);
    assert.deepEqual(p.dreaminaReceipts,[first]);
  }
  assert.deepEqual(await fs.readFile(f.outputPath),bytes);
  config.states.push([20,1,queued]);
  const status = await directTaskStatus(f.connection,first.submitId);
  assert.deepEqual([status.queueIndex,status.queueLength,status.estimatedRemainingSeconds],[2,5,30]);
  const next = f.progress.length;
  const second = await generate();
  assert.equal(f.progress[next].downloadPercent,null);
  assert.equal(f.progress[next].remoteTaskId,first.submitId);
  assert.deepEqual(f.progress.at(-1).dreaminaReceipts,[first,second]);
  for (const patch of f.patches) {
    assert.equal(patch.progressSource,"stage");
    assert.equal(patch.progressPercent,null);
  }
});

test("多图进度只用有效批次数，缺失下载大小和无效遥测不产生百分比或预估",async t=>{
  const item = {image:{large_images:[{image_url:"https://asset.byteimg.com/image"}]}};
  let files = 0;
  const f = await fixture(t,{states:[
    [20,1,{queue_info:{queue_status:1,queue_idx:-1,queue_length:0},forecast_queue_cost:"10"}],
    [45,2,{total_image_count:2,finished_image_count:1,forecast_generate_cost:-1,created_time:"123"}],
    [50,3,{item_list:[item,item]}]
  ],response:()=>++files===1 ? new Response(png) : {ok:true,arrayBuffer:async()=>png}});
  await f.run(()=>generateDreaminaDirectImages({...image,count:2},()=>{},f.connection));
  const q = f.progress.find(p=>p.progressStage==="queued");
  assert.deepEqual([q.queueIndex,q.queueLength,q.estimatedRemainingSeconds],[null,null,null]);
  const row = f.progress.find(p=>p.finishedImageCount===1);
  assert.deepEqual([row.totalImageCount,row.forecastGenerateSeconds,row.estimatedRemainingSeconds],[2,null,null]);
  assert.equal(files,2);
  assert.deepEqual(f.progress.filter(p=>p.progressStage==="downloading").map(p=>[p.downloadPercent,p.totalImageCount]),[[null,null],[null,null]]);
});

test("图生图只接受官网 byte_edit 能力，按 blend 草稿上传、发单、下载",async t=>{
  const catalog = agentConfig();
  const row = catalog.data.image_data.model_list[0];
  const f = await fixture(t,{catalog});
  const events = [];
  const request = {...image,referenceImageDataUrl:"data:image/png;base64,"+png.toString("base64")};
  const run = ()=>f.run(()=>generateDreaminaDirectImages(request,e=>events.push(e),f.connection));
  for (const limit of [undefined,{ability_name:"byte_edit",max_image_num:0},{ability_name:"other",max_image_num:10}]) {
    row.input_image_limit = limit && [limit];
    await assert.rejects(run(),/byte_edit/);
  }
  assert.deepEqual(f.calls,[catalogPath,catalogPath,catalogPath]);
  row.input_image_limit = [{ability_name:"byte_edit",max_image_num:10}];
  await run();
  assert.equal(f.submissions.length,1);
  assert.deepEqual(f.patches.filter(p=>p.progressStage==="uploading").map(p=>p.uploadedReferences),[0,1]);
  const draft = JSON.parse(f.submissions[0].body.draft_content);
  assert.deepEqual([draft.min_version,draft.version,...draft.min_features],["3.3.11","3.3.11","AIGC_Image_BlendUnifiedEdit"]);
  const [component] = draft.component_list;
  assert.deepEqual([component.type,component.min_version,component.aigc_mode,component.gen_type,component.generate_type],
    ["image_base_component","3.0.2","workbench",12,"blend"]);
  const {generate,blend,gen_option} = component.abilities;
  assert.equal(generate,undefined);
  assert.deepEqual(blend.min_features,draft.min_features);
  assert.equal(blend.min_version,draft.min_version);
  const core = blend.core_param, size = core.large_image_info;
  assert.deepEqual([core.model,core.prompt,core.sample_strength,core.intelligent_ratio,core.generate_type],
    [imageKey,"##"+prompt,0.5,false,0]);
  assert.deepEqual([size.width,size.height,size.resolution_type],[1920,1080,"1.5k"]);
  assert.deepEqual([gen_option.gen_count,gen_option.generate_all],[1,false]);
  const [ability] = blend.ability_list;
  assert.deepEqual([ability.name,ability.strength,ability.image_uri_list],["byte_edit",0.5,["remote/image"]]);
  assert.equal(blend.prompt_placeholder_info_list[0].ability_index,0);
  assert.equal(blend.postedit_param.generate_type,0);
  const {material_list,meta_list} = blend.unified_edit_input;
  const info = material_list[0].image_info;
  assert.equal(info.image_uri,ability.image_list[0].image_uri);
  assert.notEqual(info.id,ability.image_list[0].id);
  assert.ok(info.aigc_image.id);
  assert.equal(ability.image_list[0].aigc_image,undefined);
  assert.deepEqual(meta_list.map(m=>[m.meta_type,m.text,m.material_ref?.material_idx]),[["image","",0],["text",prompt,undefined]]);
  assert.equal(events[0].b64_json,png.toString("base64"));
  assert.equal(events.at(-1).type,"image_generation.completed");
});

async function referenceFiles(f,files) {
  return Promise.all(files.map(async ([mediaType,bytes],i)=>{
    const file = path.join(f.connection.dir,"ref"+i);
    await fs.writeFile(file,bytes);
    return {mediaType,path:file};
  }));
}

test("视频在前的混参按同类编号映射绝对下标，缓存隔离账号、保留心跳且按上传时间过期",async t=>{
  const config = {};
  const f = await fixture(t,config);
  let now = Date.now();
  t.mock.method(Date,"now",()=>now);
  const inputArtifacts = await referenceFiles(f,[["video",mp4],["image",png],["image",Buffer.concat([png,Buffer.from([1])])]]);
  const run = (connection=f.connection,text="从@图片1@图片2到@视频1，@图片99 保留")=>
    f.run(()=>generateDreaminaDirectVideo({...video,prompt:text,outputPath:f.outputPath,inputArtifacts},connection));
  await run();
  const input = i=>JSON.parse(f.submissions[i].body.draft_content).component_list[0].abilities.gen_video
    .text_to_video_params.video_gen_inputs[0].unified_edit_input;
  const {material_list,meta_list} = input(0);
  assert.deepEqual(material_list.map(m=>m.material_type),["video","image","image"]);
  const {id,...info} = material_list[0].video_info;
  assert.ok(id);
  assert.deepEqual(info,{type:"video",source_from:"upload",name:"",vid:"unit-vid",fps:0,width:1280,height:720,duration:14966});
  assert.deepEqual(meta_list.map(m=>[m.meta_type,m.text,m.material_ref?.material_idx]),[
    ["text","从",undefined],["image","",1],["image","",2],["text","到",undefined],["video","",0],["text","，@图片99 保留",undefined]
  ]);
  const uploads = ()=>f.calls.filter(p=>p.startsWith("/upload/v1/")).length;
  assert.equal(uploads(),3);
  now += 19*60_000;
  await run({...f.connection},"@图片99");
  assert.deepEqual(input(1).meta_list,[{meta_type:"text",text:"@图片99"}]);
  assert.notEqual(input(1).material_list[0].id,material_list[0].id);
  assert.notEqual(f.submissions[0].body.submit_id,f.submissions[1].body.submit_id);
  assert.equal(uploads(),3);
  assert.deepEqual(f.patches.filter(p=>p.progressStage==="uploading").map(p=>p.uploadedReferences).slice(-6),[0,1,1,2,2,3]);
  config.uid = "18";
  const user = createHash("sha256").update(config.uid).digest("hex");
  await run({...f.connection,user,uid:config.uid,auth:{...f.connection.auth,user}});
  assert.equal(uploads(),6);
  now += 60_000;
  config.uid = f.connection.uid;
  await run();
  assert.equal(uploads(),9);
  assert.doesNotMatch(JSON.stringify(f.progress),/unit-vid|remote\/image|@图片/);
});

test("超过官网数量限制在上传前停止，VOD 缺失有效宽高或时长不缓存、不发单",async t=>{
  const config = {catalog:agentConfig()};
  config.catalog.data.reference_resource_config = {max_resource_count:2};
  const f = await fixture(t,config);
  const run = inputArtifacts=>generateDreaminaDirectVideo({...video,parameters:{...video.parameters,resolution:"720p"},
    inputArtifacts,outputPath:f.outputPath},f.connection);
  await assert.rejects(run(Array(3).fill({mediaType:"image"})),/共 2 项/);
  delete config.catalog.data.reference_resource_config;
  await assert.rejects(run(Array(4).fill({mediaType:"video"})),/3 段/);
  await assert.rejects(run(Array(10).fill({mediaType:"image"})),/9 张/);
  assert.ok(f.calls.every(p=>p===catalogPath));
  const files = await referenceFiles(f,[["video",mp4]]);
  for (const videoMeta of [{Width:1,Height:1},{Width:0,Height:1,Duration:4},{Width:1,Height:1,Duration:"4"}]) {
    config.videoMeta = videoMeta;
    await assert.rejects(run(files),/VOD/);
  }
  assert.equal(f.calls.filter(p=>p.endsWith("store/video")).length,3);
  assert.equal(f.submissions.length,0);
});

test("上传缓存达到 64 项时淘汰最久未使用的素材，命中会更新顺序",async t=>{
  const f = await fixture(t);
  const files = await referenceFiles(f,Array.from({length:65},(_,i)=>["image",Buffer.concat([png,Buffer.from([i])])]));
  const run = inputArtifacts=>generateDreaminaDirectVideo({...video,outputPath:f.outputPath,inputArtifacts},f.connection);
  const uploads = ()=>f.calls.filter(p=>p.endsWith("store/image")).length;
  for (let i=0;i<64;i+=8) await run(files.slice(i,i+8));
  assert.equal(uploads(),64);
  await run([files[0],files[64],files[0]]);
  assert.equal(uploads(),65);
  await run([files[1]]);
  assert.equal(uploads(),66);
});
