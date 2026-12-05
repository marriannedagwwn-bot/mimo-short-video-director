import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { canvasAccountStatus, connectLovartAccount, authorizeLovartGeneration, disconnectCanvasAccount } from "../src/libtv-connection.js";
import { generateShotVideo } from "../src/shot-video-generator.js";
import { lovartImageClient, lovartQuotes, decideLovartQuote, recoverLovartShotVideo } from "../src/lovart-media.js";
import { runWithDurableTaskContext } from "../src/durable-task-context.js";

test("Lovart 核对同一账号，图片和视频走所选模型，确认当笔报价才扣分", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"mimo-lovart-"));
  const old = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (old === undefined) delete process.env.LIBTV_AUTH_DIR; else process.env.LIBTV_AUTH_DIR = old;
    await fs.rm(root,{recursive:true,force:true});
  });
  const png = Buffer.from("89504e470d0a1a0a","hex");
  const video = execFileSync("ffmpeg", ["-v","error","-f","lavfi","-i","color=size=160x90:duration=4:rate=2","-c:v","mpeg4","-movflags","frag_keyframe+empty_moov","-f","mp4","pipe:1"]);
  const imageModel = "generate_image_fixture", videoModel = "generate_video_fixture";
  const keys = {accessKey:"ak_fixture", secretKey:"sk_fixture"};
  let user = "wrong-account", confirmed = 0, forceQuote = false, currentModel, serial = 0, price = 20;
  let awaitingPlan = false, noPrice = false;
  const chats = [];
  const uploaded = [];
  t.mock.method(globalThis,"fetch",async (raw, options={}) => {
    const url = new URL(raw);
    if (url.hostname === "assets-persist.lovart.ai") return new Response(url.pathname.endsWith(".png") ? png : video);
    assert.equal(url.origin, "https://lgw.lovart.ai");
    const ok = data => Response.json({code:0,data});
    if (url.pathname.endsWith("/tools/catalog")) return ok({tools:[
      {name:imageModel,display_name:"图片甲",category:"IMAGE"}, {name:videoModel,display_name:"视频乙",category:"VIDEO"}]});
    const h = options.headers;
    assert.equal(h["X-Access-Key"],keys.accessKey);
    assert.equal(h["X-Signature"],createHmac("sha256",keys.secretKey).update([options.method,url.pathname,h["X-Timestamp"]].join("\n")).digest("hex"));
    if (url.pathname.endsWith("/mode/query")) return ok({unlimited:false});
    if (url.pathname.endsWith("/file/upload")) {
      const file = options.body.get("file");
      uploaded.push(Buffer.from(await file.arrayBuffer()));
      return ok({url:"https://assets-persist.lovart.ai/img/" + user + "/" + file.name});
    }
    if (url.pathname.endsWith("/project/save")) return ok({project_id:"project-test"});
    if (url.pathname.endsWith("/chat")) {
      const body = JSON.parse(options.body);
      chats.push(body);
      currentModel = body.tool_config.include_tools[0];
      if (body.thread_id) {
        assert.equal(body.thread_id, "thread-" + serial);
        assert.equal(body.project_id, "project-test");
        assert.equal(body.attachments, undefined);
        assert.deepEqual(body.tool_config, chats.at(-2).tool_config);
        assert.match(body.prompt, /一条连续的视频/);
        awaitingPlan = false;
        forceQuote = true;
        return ok({thread_id:body.thread_id});
      }
      return ok({thread_id:"thread-" + ++serial});
    }
    if (url.pathname.endsWith("/chat/confirm")) {
      assert.equal(JSON.parse(options.body).thread_id, "thread-" + serial);
      confirmed++;
      forceQuote = false;
      return ok({});
    }
    assert.equal(url.searchParams.get("thread_id"), "thread-" + serial);
    if (url.pathname.endsWith("/status")) return ok({status:forceQuote ? "running" : "done"});
    assert.ok(url.pathname.endsWith("/result"));
    if (noPrice) return ok({status:"done",items:[{type:"assistant",text:"当前接口无法预先报价，请确认是否愿意直接执行并承担实际扣费。"}]});
    if (awaitingPlan) return ok({status:"done", items:[
      {type:"assistant",text:"请确认以上分镜无误，我将立即使用 MAGI-2 按顺序生成三段视频。"},
      {type:"generator",artifacts:Array.from({length:3}, () => ({type:"image",content:"https://assets-persist.lovart.ai/storyboard.png"}))}
    ]});
    const type = currentModel === videoModel ? "video" : "image";
    return ok(forceQuote ? {thread_id:"thread-"+serial,status:"running",pending_confirmation:{estimated_cost:price, tool_name:currentModel}} : {thread_id:"thread-"+serial,status:"done",items:[{artifacts:[{type,
      content:"https://assets-persist.lovart.ai/output." + (type === "video" ? "mp4" : "png")}]}]});
  });
  const before = await canvasAccountStatus();
  const account = await connectLovartAccount({version:before.version,user:"u-test",account:"测试"});
  await assert.rejects(authorizeLovartGeneration({version:account.version,...keys}), /所属账号/);
  assert.equal((await canvasAccountStatus()).generationAuthorized,false);
  user = account.user;
  const linked = await authorizeLovartGeneration({version:account.version,...keys});
  assert.equal(JSON.stringify(linked).includes(keys.secretKey),false);
  assert.equal(linked.lovartCatalog.images[0].id,imageModel);
  assert.equal(linked.lovartCatalog.videos[0].id,videoModel);
  const runId = "run-lovart", version = linked.version;
  const image = {model:imageModel,accountVersion:version,runId,count:1,prompt:"纸船",size:"16:9",referenceImageDataUrl:"data:image/png;base64,"+png.toString("base64")};
  const frames = [];
  await lovartImageClient.generateImagesStream(image, e => frames.push(e));
  assert.equal(frames[0].b64_json, png.toString("base64"));
  assert.deepEqual(uploaded.at(-1),png);
  assert.deepEqual(chats[0].tool_config,{include_tools:[imageModel],prefer_tool_categories:{IMAGE:[imageModel]}});
  assert.equal(chats[0].attachments.length,1);
  assert.match(chats[0].prompt,/16:9/);
  const options = {videoProvider:"Lovart",videoModel,accountVersion:version,runId,generationMode:"all_reference",aspectRatio:"16:9",
    shot:{shotId:"A03",durationSeconds:4,videoPrompt:"纸船向右移动"},outputRoot:path.join(root,"videos"),
    referenceAssets:[{name:"参考.png",mediaType:"image",dataUrl:image.referenceImageDataUrl,source:"upload"}]};
  async function nextQuote() {
    for (let i=0; i<1000; i++) {
      const [quote] = lovartQuotes(version,runId);
      if (quote) return quote;
      await delay(10);
    }
    assert.fail("未收到待确认报价");
  }
  awaitingPlan = true;
  const waits = [];
  const generated = runWithDurableTaskContext({
    heartbeat(progress, timer) {
      if ("lovartReceipt" in progress || "lovartQuote" in progress) waits.push(timer?.stallMs);
    }
  }, () => generateShotVideo(options));
  const plan = await nextQuote();
  assert.equal(plan.kind,"video-plan");
  assert.equal(plan.cost,undefined);
  assert.equal(chats.length,2);
  decideLovartQuote({id:plan.id,version,runId,accept:true});
  const quote = await nextQuote();
  assert.equal(chats.length,3);
  assert.equal(confirmed,0);
  assert.equal(quote.cost,20);
  assert.match(quote.label,/A03/);
  assert.deepEqual(lovartQuotes(version,"other-run"),[]);
  const decision = {id:quote.id,version,runId,accept:true};
  assert.throws(() => decideLovartQuote({...decision,runId:"other-run"}));
  decideLovartQuote(decision);
  assert.throws(() => decideLovartQuote(decision));
  const result = await generated;
  assert.equal(confirmed,1);
  assert.deepEqual(chats[1].tool_config.include_tools,[videoModel]);
  assert.match(chats[1].prompt,/4 秒.*16:9/);
  assert.equal(result.videos[0].receipt.taskId,"thread-2");
  assert.equal(result.videos[0].measuredWidth,160);
  assert.deepEqual(await fs.readFile(result.videos[0].outputPath),video);
  assert.ok(waits.length >= 4 && waits.every(ms => ms === 20 * 60_000));
  const recover = () => recoverLovartShotVideo({accountVersion:version, model:videoModel,
    progress:{lovartReceipt:result.videos[0].receipt}, outputPathForCandidate:() => path.join(root,"recovered.mp4")});
  const savedChats = chats.length;
  const recovered = await recover();
  assert.deepEqual(await fs.readFile(recovered.videos[0].outputPath),video);
  forceQuote = true;
  await assert.rejects(recover(), /尚未完成/);
  forceQuote = false;
  assert.equal(chats.length,savedChats);
  assert.equal(confirmed,1);
  noPrice = true;
  const submitted = chats.length;
  await assert.rejects(generateShotVideo(options),/未提供本次视频的积分报价/);
  assert.equal(chats.length,submitted+1);
  assert.equal(confirmed,1);
  noPrice = false;
  forceQuote = true;
  const rejected = assert.rejects(lovartImageClient.generateImagesStream(image,()=>{}),/取消/);
  decideLovartQuote({id:(await nextQuote()).id,version,runId,accept:false});
  await rejected;
  const changed = assert.rejects(lovartImageClient.generateImagesStream(image,()=>{}),/报价已变化/);
  const oldPrice = await nextQuote();
  price++;
  decideLovartQuote({id:oldPrice.id,version,runId,accept:true});
  await changed;
  const stale = assert.rejects(lovartImageClient.generateImagesStream(image,()=>{}),/账号已变化/);
  await nextQuote();
  await disconnectCanvasAccount(version);
  await stale;
  assert.equal(confirmed,1);
  await assert.rejects(lovartImageClient.generateImagesStream(image,()=>{}), {code:"CANVAS_ACCOUNT_CHANGED"});
});
