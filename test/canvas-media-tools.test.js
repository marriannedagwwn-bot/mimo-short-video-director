import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { renderSubtitleCopy, subtitleFilter } from "../src/canvas-subtitles.js";
import {
  normalizeUpscaleOptions,
  renderUpscaledVideo,
  resolveRealEsrganRuntime,
  selectRealEsrganPlan,
  upscaleFilter,
  upscaleTargetDimensions
} from "../src/canvas-upscale.js";
import { createTimelineEditorService } from "../src/timeline-editor-service.js";
import { mediaToolbarHtml, resolveUpscaleResolution, upscaleResolutionPreview } from "../public/storyboard-media-toolbar.js";
import { renderParticleWaveFrame, sampleVideoFramePalette } from "../public/canvas-particle-wave.js";
import { captureCanvas, restoreCanvas } from "../public/storyboard-canvas-draft.js";
import { shotNodeInputs } from "../public/storyboard-material-nodes.js";

test("字幕选区按实际视频像素取样，贴边选区从画内取背景", () => {
  assert.match(subtitleFilter({x:.1,y:.8,width:.8,height:.1},800,450), /crop=640:2:80:358/);
  assert.match(subtitleFilter({x:0,y:0,width:1,height:.1},400,600), /crop=400:2:0:60/);
  for (const region of [null,{x:0,y:0,width:1,height:1},{x:1,y:0,width:.2,height:.2},{x:0,y:0,width:NaN,height:.1}]) {
    assert.throws(()=>subtitleFilter(region,800,450), {code:"CANVAS_SUBTITLE_REGION_INVALID"});
  }
});

test("工具栏按媒体类型提供变超清、去字幕、抽帧、全景、宫格、原图和下载", () => {
  const markup=mediaToolbarHtml();
  for (const [name,kind] of Object.entries({upscale:"video",frame:"video",subtitles:"video",panorama:"image",view:"image",original:"image",grid:"image",download:"both"})) {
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

test("旧降噪草稿只恢复已有图片，连线可断开，空占位不变成参考图", () => {
  const home = "A02";
  const node = {id:"tail-denoise-A02", type:"image", custom:true, home, label:"A01 尾帧降噪", text:"", targets:new Set([home])};
  const draft = captureCanvas({nodes:new Map([[node.id,node]]), shotId:home, materialId:node.id}, new Map());
  const plan = {shotPlan:[{shotId:home}]};
  const view = {};
  restoreCanvas(view, draft, plan, new Map(), () => []);
  assert.equal(view.nodes.size, 0);
  assert.equal(view.materialId, null);

  const dataUrl = "/generated-images/saved-tail.png";
  restoreCanvas(view, draft, plan, new Map(), () => [], () => dataUrl);
  const [image] = shotNodeInputs(view.nodes, home).images;
  assert.equal(image.dataUrl, dataUrl);
  assert.equal(image.imageRole, "image");
  view.nodes.get(node.id).targets.delete(home);
  const saved = captureCanvas(view, new Map());
  restoreCanvas(view, saved, plan, new Map(), () => []);
  assert.deepEqual(shotNodeInputs(view.nodes, home).images, []);
  assert.equal(view.nodes.get(node.id).asset.dataUrl, dataUrl);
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

test("视频变超清参数校验、横竖屏目标尺寸与拒绝降质", () => {
  assert.deepEqual(normalizeUpscaleOptions({}), { engine: "local-ffmpeg", resolution: "1080p", preset: "anime" });
  assert.deepEqual(normalizeUpscaleOptions({ engine: "local-ffmpeg", resolution: "2K", preset: "detail" }), {
    engine: "local-ffmpeg", resolution: "2k", preset: "detail"
  });
  assert.deepEqual(normalizeUpscaleOptions({ engine: "local-realesrgan", resolution: "1080P", preset: "anime" }), {
    engine: "local-realesrgan", resolution: "1080p", preset: "anime"
  });
  assert.throws(() => normalizeUpscaleOptions({ engine: "unknown" }), { code: "CANVAS_UPSCALE_PARAM_INVALID" });
  assert.throws(() => normalizeUpscaleOptions({ resolution: "720p" }), { code: "CANVAS_UPSCALE_PARAM_INVALID" });
  assert.throws(() => normalizeUpscaleOptions({ preset: "bogus" }), { code: "CANVAS_UPSCALE_PARAM_INVALID" });

  assert.equal(selectRealEsrganPlan(1280, 720, "1080p", "anime").scale, 2);
  assert.equal(selectRealEsrganPlan(854, 480, "1080p", "anime").scale, 3);
  assert.equal(selectRealEsrganPlan(854, 480, "1080p", "anime").weightStem, "realesr-animevideov3-x3");
  assert.equal(selectRealEsrganPlan(854, 480, "4k", "anime").scale, 4);
  assert.equal(selectRealEsrganPlan(854, 480, "1080p", "detail").weightStem, "realesrgan-x4plus-anime");
  assert.equal(selectRealEsrganPlan(854, 480, "1080p", "detail").scale, 4);
  assert.equal(selectRealEsrganPlan(854, 480, "1080p", "clean").weightStem, "realesrgan-x4plus");

  assert.deepEqual(upscaleTargetDimensions(1280, 720, "1080p"), { width: 1920, height: 1080, upscaled: true });
  assert.deepEqual(upscaleTargetDimensions(1280, 720, "2k"), { width: 2560, height: 1440, upscaled: true });
  assert.deepEqual(upscaleTargetDimensions(1280, 720, "4k"), { width: 3840, height: 2160, upscaled: true });
  assert.deepEqual(upscaleTargetDimensions(720, 1280, "1080p"), { width: 1080, height: 1920, upscaled: true });
  assert.deepEqual(upscaleTargetDimensions(720, 1280, "2k"), { width: 1440, height: 2560, upscaled: true });
  assert.deepEqual(upscaleTargetDimensions(1920, 1080, "1080p"), { width: 1920, height: 1080, upscaled: false });
  assert.throws(() => upscaleTargetDimensions(2560, 1440, "1080p"), { code: "CANVAS_UPSCALE_RESOLUTION_TOO_LOW" });

  assert.match(upscaleFilter({ width: 1920, height: 1080, preset: "anime" }), /scale=1920:1080.*cas=strength=0\.45/);
  assert.match(upscaleFilter({ width: 2560, height: 1440, preset: "detail" }), /scale=2560:1440.*unsharp=/);
  assert.match(upscaleFilter({ width: 1920, height: 1080, preset: "clean" }), /deband,scale=1920:1080/);
});

test("视频变超清实际通过 FFmpeg 输出 1080P、保留无损 AAC 音轨并写入可信分镜目录", async t => {
  const exec = promisify(execFile);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-upscale-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const publicDir = path.join(root, "public");
  const runDir = path.join(root, "run");
  const ns = ["proj1", "run1", "plan-r1"];
  const videoRoot = path.join(publicDir, "generated-videos", ...ns);
  await fs.mkdir(videoRoot, { recursive: true });
  const sourceName = "plan-r1-abcdef123456-A01-source.mp4";
  const source = path.join(videoRoot, sourceName);
  const codec = process.platform === "darwin" ? "h264_videotoolbox" : "libx264";
  await exec("ffmpeg", [
    "-nostdin", "-v", "error",
    "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=12:duration=1",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
    "-map", "0:v", "-map", "1:a",
    "-c:v", codec, "-b:v", "1200k", "-pix_fmt", "yuv420p", "-c:a", "aac", source
  ]);

  const audioHash = async file => (await exec("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a", "-c", "copy", "-f", "hash", "-"])).stdout;
  const originalAudio = await audioHash(source);

  for (const preset of ["anime", "detail", "clean"]) {
    await renderUpscaledVideo(source, { resolution: "1080p", preset }, async (file, meta) => {
      assert.equal(meta.sourceWidth, 640);
      assert.equal(meta.sourceHeight, 360);
      assert.equal(meta.width, 1920);
      assert.equal(meta.height, 1080);
      assert.equal(meta.resolutionLabel, "1080P");
      assert.ok(meta.sizeBytes > 0);
      assert.ok(meta.durationSeconds > 0.5);
      const { stdout } = await exec("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", file]);
      assert.deepEqual(JSON.parse(stdout).streams, [{ codec_type: "video", width: 1920, height: 1080 }, { codec_type: "audio" }]);
      assert.equal(await audioHash(file), originalAudio);
    });
  }

  await assert.rejects(
    renderUpscaledVideo(source, { engine: "local-realesrgan", resolution: "1080p", preset: "anime" }, async () => {}, {
      realEsrganRuntime: { available: false, reason: "测试模拟缺失" }
    }),
    { code: "CANVAS_UPSCALE_ENGINE_UNAVAILABLE" }
  );

  const realRuntime = await resolveRealEsrganRuntime();
  if (realRuntime.available) {
    await renderUpscaledVideo(source, { engine: "local-realesrgan", resolution: "1080p", preset: "anime" }, async (file, meta) => {
      assert.equal(meta.engine, "local-realesrgan");
      assert.equal(meta.model, "realesr-animevideov3");
      assert.equal(meta.scale, 3);
      assert.equal(meta.width, 1920);
      assert.equal(meta.height, 1080);
      assert.equal(await audioHash(file), originalAudio);
    }, { realEsrganRuntime: realRuntime });
  }

  const digest = "abcdef123456" + "0".repeat(52);
  const manifest = {
    latest: { "animationPlan:V1": "plan-r1" },
    artifacts: [{ artifactId: "animationPlan:V1", revision: "plan-r1", status: "current", contentDigest: digest, mediaNamespace: ns.join("/") }],
    metadata: {}
  };
  const service = createTimelineEditorService({
    store: {
      readManifest: async () => manifest,
      readArtifactContent: async () => ({ title: "超清测试", productionStrategy: { targetAspectRatio: "16:9" } }),
      runDirectory: () => runDir,
      withRunLock: async (_p, _r, fn) => fn()
    },
    workspaces: null,
    publicDir,
    getConfig: () => ({})
  });

  const baseUrl = `/generated-videos/${ns.join("/")}`;
  const out = await service.request("upscale-video", {
    projectId: "proj1",
    runId: "run1",
    variantId: "V1",
    revision: "plan-r1",
    shotId: "A01",
    url: `${baseUrl}/${sourceName}`,
    resolution: "1080p",
    preset: "anime"
  });
  assert.ok(out.url.startsWith(`${baseUrl}/plan-r1-abcdef123456-A01-upscale-1080p-`));
  assert.equal(out.width, 1920);
  assert.equal(out.height, 1080);
  const savedFile = path.join(videoRoot, decodeURIComponent(out.url.slice(baseUrl.length + 1)));
  assert.ok((await fs.stat(savedFile)).size > 0);

  await assert.rejects(
    service.request("upscale-video", {
      projectId: "proj1", runId: "run1", variantId: "V1", revision: "plan-r1",
      url: "/generated-videos/other/run/ns/evil.mp4", resolution: "1080p", preset: "anime"
    }),
    { code: "TIMELINE_MEDIA_UNTRUSTED" }
  );

  // 异步后台任务：实时进度、去重复用、持久化跨刷新恢复、采用清理与重启中断归位
  const started = await service.request("upscale-start", {
    projectId: "proj1", runId: "run1", variantId: "V1", revision: "plan-r1",
    shotId: "A01", url: `${baseUrl}/${sourceName}`, engine: "local-ffmpeg", resolution: "1080p", preset: "anime"
  });
  assert.equal(started.job.shotId, "A01");
  assert.equal(started.reused, false);
  const dup = await service.request("upscale-start", {
    projectId: "proj1", runId: "run1", variantId: "V1", revision: "plan-r1",
    shotId: "A01", url: `${baseUrl}/${sourceName}`, engine: "local-ffmpeg", resolution: "1080p", preset: "anime"
  });
  if (dup.job.status === "running") {
    assert.equal(dup.reused, true);
    assert.equal(dup.job.jobId, started.job.jobId);
  }
  let finalJob = started.job;
  for (let i = 0; i < 60 && finalJob.status === "running"; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    const snap = await service.request("upscale-status", { projectId: "proj1", runId: "run1", variantId: "V1", shotId: "A01" });
    finalJob = snap.job;
  }
  assert.equal(finalJob.status, "completed");
  assert.equal(finalJob.progressPercent, 100);
  assert.equal(finalJob.result.width, 1920);
  assert.equal(finalJob.result.height, 1080);

  // 模拟页面刷新 / 新服务实例读取持久化状态
  const restartedService = createTimelineEditorService({
    store: {
      readManifest: async () => manifest,
      readArtifactContent: async () => ({ title: "超清测试", productionStrategy: { targetAspectRatio: "16:9" } }),
      runDirectory: () => runDir,
      withRunLock: async (_p, _r, fn) => fn()
    },
    workspaces: null,
    publicDir,
    getConfig: () => ({})
  });
  const recovered = await restartedService.request("upscale-status", { projectId: "proj1", runId: "run1", variantId: "V1", shotId: "A01" });
  assert.equal(recovered.job.status, "completed");
  assert.equal(recovered.job.result.url, finalJob.result.url);

  const dismissed = await restartedService.request("upscale-dismiss", { projectId: "proj1", runId: "run1", variantId: "V1", shotId: "A01", adopted: true });
  assert.ok(dismissed.job.adoptedAt);

  // 模拟服务异常重启遗留 running 状态，应自动归一化为 interrupted 而非假卡死
  const jobsFile = path.join(runDir, "canvas", "upscale-jobs-V1.json");
  await fs.writeFile(jobsFile, JSON.stringify({
    A02: { jobId: "dead-1", shotId: "A02", status: "running", progressPercent: 45, startedAt: new Date().toISOString() }
  }));
  const afterCrash = await restartedService.request("upscale-status", { projectId: "proj1", runId: "run1", variantId: "V1", shotId: "A02" });
  assert.equal(afterCrash.job.status, "interrupted");
});

test("变超清工具栏提供分裂按钮与悬浮气泡，按原片尺寸推导目标分辨率并支持帧取色粒子渲染", () => {
  const html = mediaToolbarHtml();
  assert.match(html, /data-upscale-menu-toggle/);
  assert.match(html, /data-upscale-popover/);
  assert.equal(resolveUpscaleResolution(854, 480, "2k"), "2k");
  assert.equal(resolveUpscaleResolution(2560, 1440, "1080p"), "2k");
  assert.equal(resolveUpscaleResolution(3840, 2160, "2k"), "4k");
  assert.equal(upscaleResolutionPreview(854, 480, "2k").text, "854×480 → 2560×1438");

  // 无视频帧时平稳回退默认四色流光
  const fallback = sampleVideoFramePalette(null);
  assert.equal(fallback.sampled, false);
  assert.equal(fallback.orbs.length, 4);

  // 带帧取色网格渲染时跳过暗色渐变底并按帧色着色粒子
  const grid = { width: 2, height: 2, data: new Uint8Array([240, 120, 40, 40, 180, 240, 120, 220, 90, 220, 80, 180]) };
  let fillRectCalls = 0;
  const fillColors = new Set();
  const mockCtx = {
    clearRect() {},
    createRadialGradient() { return { addColorStop() {} }; },
    fillRect() { fillRectCalls += 1; },
    beginPath() {},
    arc() {},
    fill() {},
    set fillStyle(v) { fillColors.add(v); }
  };
  renderParticleWaveFrame(mockCtx, 620, 348, 1.2, 0.5, { paletteGrid: grid, transparentBg: true });
  assert.equal(fillRectCalls, 0);
  assert.ok(fillColors.size > 10, "帧取色粒子应输出多样化画面色");
});
