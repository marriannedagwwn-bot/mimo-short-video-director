import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {useLibTvDirectOnly,libTvDirectAction,canvasAccountStatus,libTvImageFormats,libTvVideoResolutions,disconnectCanvasAccount} from "../src/libtv-connection.js";
import {libTvImageClient,generateLibTvVideo,recoverLibTvShotVideo,cancelLibTvTask} from "../src/libtv-media.js";
import {runWithDurableTaskContext} from "../src/durable-task-context.js";
import {queryLibTvCredits} from "../public/libtv-credits.js";

test("LibTV API 微信扫码、独立报价、图视频、重连与回执保护",async t=>{
  useLibTvDirectOnly();
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"libtv-direct-"));
  const prior=process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR=dir;
  t.after(async()=>{
    if (prior===undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR=prior;
    await fs.rm(dir,{recursive:true,force:true});
  });
  const store=path.join(dir,"authorization.json");
  await fs.writeFile(store,JSON.stringify({schemaVersion:2,activeProvider:"Lovart",accounts:{LibTV:{accessToken:"old"},Lovart:{user:"other"}}}));
  const png=Buffer.from([137,80,78,71,13,10,26,10]);
  const ok=data=>Response.json({code:0,data});
  let scans=0, creates=0, fail=false;
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if(String(url)==="/api/libtv/direct/quote") return Response.json(await libTvDirectAction("quote",JSON.parse(options.body)));
    const {hostname,pathname}=new URL(url);
    if(hostname==="mp.weixin.qq.com") return new Response(png);
    if (hostname==="upload.aliyuncs.com") {
      assert.equal(options.method,"PUT");
      assert.equal(options.headers.token,undefined);
      assert.deepEqual(Buffer.from(options.body),png);
      return new Response(null);
    }
    const body=options.body && JSON.parse(options.body);
    if(hostname==="passport.liblib.art"){
      if(pathname.endsWith("/create")) return ok({ticket:"private-ticket",qrCodeUrl:"https://mp.weixin.qq.com/cgi-bin/showqrcode?ticket=abc",expiresIn:120});
      assert.equal(body.ticket,"private-ticket");
      return ++scans===1 ? ok({loginStatus:"PENDING"}) : ok({loginStatus:"LOGGED_IN",token:"private-token"});
    }
    if(hostname==="libtv-res.liblib.art"){
      assert.equal(options.headers,undefined);
      return new Response(pathname==="/image" ? png : "test-video");
    }
    assert.equal(options.headers.token,"private-token");
    if(hostname==="bridge.liblib.art") return ok({ossUrl:"https://upload.aliyuncs.com/mock",cdnUrl:"https://libtv-res.liblib.art/"+body.path});
    if(hostname==="api2.liblib.art") return ok({userId:10,ownerUuid:"a".repeat(32),attr:{usablePower:47,freeUsablePower:8,libtvUsablePower:0}});
    assert.equal(hostname,"api.liblib.tv");
    if (pathname.endsWith("/image/verify")) return ok({list:[{result:0}]});
    if (pathname.endsWith("/stop/batch")) {
      assert.deepEqual(body.taskIds,["video"]);
      return ok({results:[{taskId:"video",success:true}]});
    }
    if(pathname.endsWith("/calculator")) return ok({power:body.taskType==="image"?1:5});
    if(pathname.endsWith("/create")){
      creates++;
      if(fail) throw TypeError("ambiguous");
      assert.equal(body.params.model,body.taskType==="image"?"z-image":"viduq3-pro");
      if (body.params.modeType==="image2image") {
        assert.equal(body.params.imageListV2[0].url,body.params.imageList[0]);
        assert.match(body.params.imageList[0],/^https:\/\/libtv-res/);
      }
      assert.equal(body.params.prompt,"boat");
      return ok({taskId:body.taskType});
    }
    assert.ok(pathname.endsWith("/progress"));
    const id=body.taskIds[0];
    return ok({progresses:[{taskId:id,status:2,progressPercent:100,taskResult:JSON.stringify({[id+"s"]:[{resourceId:"res-"+id,previewPath:"https://libtv-res.liblib.art/"+id}]})}]});
  });
  const {version}=await canvasAccountStatus();
  const qr=await libTvDirectAction("start",{version});
  assert.doesNotMatch(JSON.stringify(qr),/private-ticket/);
  const args={version,flowId:qr.flowId};
  assert.equal((await libTvDirectAction("poll",args)).status,"pending");
  const {account}=await libTvDirectAction("poll",args);
  assert.equal(account.mode,"direct");
  assert.equal(account.modes.mcp,undefined);
  assert.ok(account.catalog.images.some(m=>m.id==="lib-image-2"));
  assert.ok(account.catalog.videos.some(m=>m.id==="star-video2-mini"));
  await assert.rejects(libTvDirectAction("switch",{version:account.version,mode:"mcp"}),/只支持直连/);
  assert.equal((await fs.stat(store)).mode&0o777,0o600);
  assert.doesNotMatch(JSON.stringify(account),/private-token|private-ticket/);
  await assert.rejects(libTvDirectAction("poll",args),/账号已变化/);
  const image=account.catalog.images[0].id,video=account.catalog.videos[0].id;
  assert.equal((await libTvImageFormats(image,false))[0].sizes[0],"1K");
  assert.deepEqual((await libTvVideoResolutions(video)).generate,["540p","720p","1080p"]);
  const spec={type:"image",count:2,ratio:"16:9",model:image};
  assert.deepEqual(await queryLibTvCredits(account.catalog.billingAccount,spec),{balance:47,free:8,cost:2});
  assert.equal((await queryLibTvCredits(account.catalog.billingAccount,{...spec,reference:true})).cost,2);
  await assert.rejects(queryLibTvCredits(account.catalog.billingAccount,{...spec,imageCount:2,reference:true}),/不支持/);
  const ctx={taskId:"foo",heartbeat:async p=>assert.ok(p.libTvProjectId.startsWith("direct-"))};
  const images=[];
  const generate=()=>runWithDurableTaskContext(ctx,()=>libTvImageClient.generateImagesStream({model:image,count:1,prompt:"boat",size:"16:9"},e=>images.push(e)));
  await generate();await generate();
  assert.equal(images[0].mime_type,"image/png");
  assert.equal(creates,1);
  const outputPath=path.join(dir,"sample.mp4");
  const receipt=await runWithDurableTaskContext(ctx,()=>generateLibTvVideo({model:video,inputArtifacts:[],parameters:{durationSeconds:1,aspectRatio:"16:9"},prompt:"boat",outputPath}));
  assert.equal(await fs.readFile(outputPath,"utf8"),"test-video");
  assert.equal((await cancelLibTvTask(receipt.projectId,receipt.taskId)).ok,true);
  const recovered=await recoverLibTvShotVideo({taskId:"foo",projectId:receipt.projectId,outputPathForCandidate:()=>outputPath});
  assert.equal(recovered.videos[0].receipt.taskId,"video");
  assert.equal(creates,2);
  ctx.taskId="reference";
  await runWithDurableTaskContext(ctx,()=>libTvImageClient.generateImagesStream({model:image,count:1,prompt:"boat",size:"16:9",
    referenceImageDataUrl:"data:image/png;base64,"+png.toString("base64")},e=>images.push(e)));
  assert.equal(creates,3);
  ctx.taskId="other";fail=true;
  await assert.rejects(generate(),/ambiguous/);
  await assert.rejects(generate(),/结果未知/);
  assert.equal(creates,4);
  const after=await disconnectCanvasAccount(account.version,"LibTV");
  assert.equal(after.provider,"Lovart");
  assert.equal(after.saved.LibTV,null);
});

import {payload} from "../src/libtv-payload.js";
import {uploadReference} from "../src/libtv-upload.js";

test("直连保留混合参考顺序、真实时长与模型限制",()=>{
  const spec={type:"video",model:"star-video2-mini",duration:5,ratio:"16:9",resolution:"720p",reference:true};
  const refs=[{type:"video",url:"v",duration:3.5},{type:"image",url:"i"},{type:"audio",url:"a",duration:2}];
  const {params}=payload(spec,"test",refs);
  assert.equal(params.modeType,"mixed2video");
  assert.deepEqual(params.mixedList.map(r=>r.url),["v","i","a"]);
  assert.equal(params.videoListV2[0].duration,3.5);
  assert.equal(params.audioListV2[0].duration,2);
  assert.throws(()=>payload({...spec,model:"viduq3-pro"},"test",refs),/不支持/);
  assert.throws(()=>payload({...spec,duration:17},"test",refs),/时长/);
  assert.throws(()=>payload({...spec,model:"missing"},"test",refs),/重新选择/);
});

test("分片上传校验并拒绝未通过的媒体审核",async t=>{
  const lengths=[];
  t.mock.method(globalThis,"fetch",async (_,opts)=>{
    assert.equal(opts.method,"PUT");
    lengths.push(opts.body.length);
    return new Response(null);
  });
  const post=async(url,body)=>{
    if(url.endsWith("/init/4")) return {uploadId:"x",parts:[1,2].map(partNumber=>({partNumber,url:"https://upload.aliyuncs.com/"+partNumber}))};
    if(url.endsWith("/complete/4")) return {cdnUrl:"https://libtv-res.liblib.art/"+body.path};
    assert.ok(url.endsWith("/image/verify"));
    return {list:[{result:1}]};
  };
  const asset={type:"image",mimeType:"image/png",bytes:Buffer.alloc(5242885)};
  await assert.rejects(uploadReference(asset,"a".repeat(32),post,AbortSignal.timeout(10000),new Map()),/审核/);
  assert.deepEqual(lengths,[5242880,5]);
});

import {stopDirect} from "../src/libtv-direct.js";
test("取消仅确认同账号同订单，已完成、失败和错单均不能报取消成功",async t=>{
  let outcome,calls=0;
  const session={auth:{user:"abc",token:"mock"},signal:AbortSignal.timeout(4000)};
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    assert.equal(url,"https://api.liblib.tv/api/task/generation/stop/batch");
    assert.deepEqual(JSON.parse(opts.body),{taskIds:["mine"]});
    calls++;
    return Response.json({code:0,data:{results:[outcome]}});
  });
  const cancel=()=>stopDirect(session,"direct-abc","mine");
  outcome={taskId:"mine",state:"already_finished",success:true};
  assert.deepEqual(await cancel(),{requested:true,ok:false,alreadyFinished:true,remoteTaskId:"mine"});
  outcome={taskId:"mine",success:false};
  assert.equal((await cancel()).ok,false);
  outcome={taskId:"other",success:true};
  assert.equal((await cancel()).ok,false);
  assert.equal((await stopDirect(session,"direct-other","mine")).requested,false);
  assert.equal(calls,3);
});
