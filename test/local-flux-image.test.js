import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createLocalFluxClient} from "../src/local-flux-image.js";
import {LOCAL_FLUX_MODEL, localFluxDimensions} from "../public/gemini-image-models.js";
import {createStoryboardRuntime} from "./helpers/storyboard-runtime.js";

test("本地 FLUX 缺模型时报告缺失，健康检查不启动 CLI，三张按序执行并回收临时输入", async t => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"flux-client-test-"));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const client=createLocalFluxClient(root), log=path.join(root,"calls");
  assert.equal((await client.checkHealth()).configured,false);
  await fs.mkdir(path.join(root,"bin")); await fs.mkdir(path.join(root,"Models"));
  const runner=path.join(root,"bin","draw-things-cli");
  await fs.writeFile(runner,`#!${process.execPath}
    const fs=require("node:fs"),args=process.argv.slice(2),value=k=>args[args.indexOf(k)+1];
    if (!args.includes("--offline") || !args.includes("--local") || !fs.existsSync(value("--image")) || !fs.existsSync(value("--prompt-file"))) process.exit(3);
    fs.appendFileSync(${JSON.stringify(log)},value("--image")+"\\n");
    const png=Buffer.alloc(28);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);
    png.writeUInt32BE(Number(value("--width")),16);png.writeUInt32BE(Number(value("--height")),20);
    fs.writeFileSync(value("--output"),png);`,{mode:0o700});
  for (const file of ["flux_2_klein_4b_q6p.ckpt","qwen_3_4b_q8p.ckpt","flux_2_vae_f16.ckpt"]) {
    await fs.writeFile(path.join(root,"Models",file),"index");
    await fs.writeFile(path.join(root,"Models",file+"-tensordata"),"test");
  }
  assert.equal((await client.checkHealth()).configured,true);
  await assert.rejects(fs.stat(log),{code:"ENOENT"});
  const input={model:LOCAL_FLUX_MODEL,prompt:"test",size:"2560x1440",count:3,referenceImageDataUrl:"data:image/png;base64,YQ=="};
  const events=[];
  await client.generateImagesStream(input,event=>events.push(event));
  assert.deepEqual(events.slice(0,-1).map(e=>[e.image_index,e.size]),[[0,"1024x576"],[1,"1024x576"],[2,"1024x576"]]);
  assert.equal(events.at(-1).type,"image_generation.completed");
  const paths=(await fs.readFile(log,"utf8")).trim().split("\n");
  assert.equal(paths.length,3); await assert.rejects(fs.stat(paths[0]),{code:"ENOENT"});
  await assert.rejects(client.generateImagesStream({...input,count:5},()=>{}),/1–4/);
  await assert.rejects(client.generateImagesStream({...input,referenceImageDataUrl:"bad"},()=>{}),/参考图/);
  assert.deepEqual(localFluxDimensions("9:16"),[576,1024]);
});

test("机位重绘只接受签发分镜内的时段，FLUX 型号由同一生图设置解析",async t=>{
  const rt=await createStoryboardRuntime(); t.after(()=>rt.close());
  const variantId=rt.variant.id;
  const plan=await rt.wait((await rt.api("/api/tasks/create",{...rt.run,kind:"animationPlan",input:{variantId,creatorProfile:rt.input.creatorProfile,animationPlanVersion:"4.0",targetAspectRatio:"16:9"}})).task);
  assert.equal(plan.status,"completed",JSON.stringify(plan.error));
  const input={variantId,nodeId:"node-1",shotId:rt.plan.shotPlan[0].shotId,startSeconds:800,outputAspectRatio:"16:9",referenceImageDataUrl:"data:image/png;base64,YQ==",requirement:"",modelOverrides:{imageGeneration:{provider:"LocalFlux",model:LOCAL_FLUX_MODEL}}};
  const create=extra=>rt.api("/api/tasks/create",{...rt.run,kind:"canvasCameraImage",input:{...input,...extra}});
  await assert.rejects(create({}),/时段/);
  await assert.rejects(create({modelOverrides:{imageGeneration:{provider:"LocalFlux",model:"unknown"}}}),/型号/);
});
