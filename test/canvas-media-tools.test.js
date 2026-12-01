import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { renderSubtitleCopy, subtitleFilter } from "../src/canvas-subtitles.js";
import { mediaToolbarHtml } from "../public/storyboard-media-toolbar.js";
import { captureCanvas, restoreCanvas } from "../public/storyboard-canvas-draft.js";

test("字幕选区按实际视频像素取样，贴边选区从画内取背景", () => {
  assert.match(subtitleFilter({x:.1,y:.8,width:.8,height:.1},800,450), /crop=640:2:80:358/);
  assert.match(subtitleFilter({x:0,y:0,width:1,height:.1},400,600), /crop=400:2:0:60/);
  for (const region of [null,{x:0,y:0,width:1,height:1},{x:1,y:0,width:.2,height:.2},{x:0,y:0,width:NaN,height:.1}]) {
    assert.throws(()=>subtitleFilter(region,800,450), {code:"CANVAS_SUBTITLE_REGION_INVALID"});
  }
});

test("工具栏按媒体类型提供去字幕、抽帧、全景、宫格、原图和下载", () => {
  const markup=mediaToolbarHtml();
  for (const [name,kind] of Object.entries({frame:"video",subtitles:"video",panorama:"image",view:"image",original:"image",grid:"image",download:"both"})) {
    assert.ok(markup.includes(`data-media-tool="${name}" data-for="${kind}"`));
  }
});

test("全景图片节点保存与恢复后保留投影类型和独立节点身份", () => {
  const shotId="A01", asset={source:"upload",mediaType:"image",dataUrl:"data:image/jpeg;base64,AQ==",projection:"equirectangular"};
  const node={id:"test-pano",type:"image",home:shotId,custom:true,label:"720° 全景图",text:"",asset,targets:new Set()};
  const before={nodes:new Map([[node.id,node]]),shotId,materialId:node.id,x:1,y:2,scale:1};
  const draft=captureCanvas(before,new Map()), after={};
  restoreCanvas(after,draft,{shotPlan:[{shotId}]},new Map(),()=>[]);
  assert.equal(after.materialId,node.id);
  assert.deepEqual(after.nodes.get(node.id).asset,asset);
  assert.equal(after.nodes.get(node.id).targets.size,0);
});

test("字幕副本移除指定画面像素或独立字幕轨，保留视频尺寸与 AAC 内容", async t => {
  const exec = promisify(execFile);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),"canvas-caption-test-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const source = path.join(dir,"source.mp4");
  const srt = path.join(dir,"captions.srt");
  await fs.writeFile(srt,"1\n00:00:00,000 --> 00:00:01,000\ncaption\n");
  await exec("ffmpeg",["-nostdin","-v","error","-f","lavfi","-i","color=black:s=160x120:r=12:d=1",
    "-f","lavfi","-i","sine=duration=1","-i",srt,"-map","0:v","-map","1:a","-map","2:s",
    "-vf","drawbox=x=50:y=92:w=60:h=10:c=white:t=fill","-c:v",process.platform==="darwin"?"h264_videotoolbox":"libx264",
    "-pix_fmt","yuv420p","-c:a","aac","-c:s","mov_text",source]);
  const pixels = async file=>(await exec("ffmpeg",["-v","error","-i",file,"-vf","crop=60:10:50:92,format=gray","-frames:v","1","-f","rawvideo","-"],{encoding:"buffer"})).stdout;
  const audioHash = async file=>(await exec("ffmpeg",["-v","error","-i",file,"-map","0:a","-c","copy","-f","hash","-"])).stdout;
  const originalAudio=await audioHash(source);
  for (const mode of ["region","track"]) {
    await renderSubtitleCopy(source,mode,{x:.25,y:.72,width:.5,height:.2},async file=>{
      const {stdout}=await exec("ffprobe",["-v","error","-show_entries","stream=codec_type,width,height","-of","json",file]);
      assert.deepEqual(JSON.parse(stdout).streams,[{codec_type:"video",width:160,height:120},{codec_type:"audio"}]);
      assert.equal(await audioHash(file),originalAudio);
      const block = await pixels(file);
      assert.ok(block.every(value=>mode === "region" ? value < 16 : value > 230));
      await assert.rejects(renderSubtitleCopy(file,"track",null,()=>assert.fail()), /没有独立字幕轨/);
    });
  }
});
