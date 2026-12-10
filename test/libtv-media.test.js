import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const png = Buffer.from("89504e470d0a1a0a", "hex");
const mp4 = Buffer.from("000000186674797069736f6d00000000", "hex");

function installLibTvMock(t, hooks = {}) {
  const calls = [];
  const createdNodes = new Map();
  const nodesById = new Map();
  const uploadsByPath = new Map();
  const tokenGrants = [];
  let uploadSeq = 0;
  let taskSeq = 0;
  let storedUpload;
  const respond = value => Response.json(value);
  const imageModel = "lib-image-2";
  const videoModel = "star-video2-mini";
  const ratio = { enum: ["16:9", "1:1"] };
  const resolution = { enum: ["480p", "720p"] };

  t.mock.method(globalThis, "fetch", async (resource, init = {}) => {
    const url = new URL(resource);
    if (url.href === "https://mcp.liblib.tv/register") return respond({ client_id: "mock-client" });
    if (url.href === "https://mcp.liblib.tv/token") {
      const grantType = init.body.get("grant_type");
      tokenGrants.push(grantType);
      if (grantType === "authorization_code") {
        assert.ok(init.body.get("code_verifier"));
        return respond({ access_token: "mock-token", refresh_token: "mock-refresh-1", expires_in: hooks.initialExpiresIn ?? 3600 });
      }
      if (grantType === "refresh_token") {
        return respond({ access_token: "mock-token-refreshed", refresh_token: "mock-refresh-2", expires_in: 3600 });
      }
      throw new Error("unexpected grant_type " + grantType);
    }
    if (url.hostname === "test.oss.aliyuncs.com") {
      assert.equal(init.method, "PUT");
      assert.equal(new Headers(init.headers).has("content-type"), false);
      storedUpload = Buffer.from(init.body);
      uploadsByPath.set(url.pathname, storedUpload);
      return new Response(null);
    }
    if (url.hostname === "mock.liblib.art") return new Response(url.pathname.startsWith("/image") ? png : mp4);
    assert.equal(url.href, "https://mcp.liblib.tv/mcp");
    const authHeader = new Headers(init.headers).get("authorization");
    assert.ok(authHeader === "Bearer mock-token" || authHeader === "Bearer mock-token-refreshed");
    const rpc = JSON.parse(init.body);
    if (rpc.method.startsWith("notifications/")) return new Response(null, { status: 202 });
    let result;
    if (rpc.method === "initialize") {
      result = { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "test", version: "1.0" } };
    } else {
      assert.equal(rpc.method, "tools/call");
      const { name, arguments: args } = rpc.params;
      if (hooks.onToolCall) {
        const override = await hooks.onToolCall({ name, args, authHeader, calls, tokenGrants });
        if (override === 401) return new Response("Unauthorized", { status: 401 });
        if (override instanceof Error) return respond({jsonrpc:"2.0",id:rpc.id,result:{
          isError:true,content:[{type:"text",text:override.message}]
        }});
        if (override !== undefined) {
          calls.push({ name, args, authHeader });
          return respond({ jsonrpc: "2.0", id: rpc.id, result: { content: [], structuredContent: override } });
        }
      }
      calls.push({ name, args, authHeader });
      if (name === "upload_media" || name === "create_node" || name === "generate_video") {
        const slot = args.projectId + "\0" + args.name;
        const existing = createdNodes.get(slot);
        if (existing) {
          if (existing.idempotencyKey !== args.idempotencyKey) {
            return respond({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                isError: true,
                content: [{ type: "text", text: "Error executing tool " + name + ": NODE_NAME_CONFLICT: A node already uses this name" }]
              }
            });
          }
          return respond({ jsonrpc: "2.0", id: rpc.id, result: { content: [], structuredContent: existing.data } });
        }
      }
      let data;
      switch (name) {
        case "doctor": data = { executionAdmission: { canvasRun: true }, identity: { nickname: "测试", userUuid: "test-id" } }; break;
        case "search_models": data = { matches: [{ modelId: args.nodeType === "image" ? imageModel : videoModel, displayName: "测试模型" }] }; break;
        case "get_model": {
          const image = args.model === imageModel;
          const schema = { properties: image ? { quality: { enum: ["low"] }, resolution: { enum: ["1K", "2K"] }, ratio } : { duration: { minimum: 4, maximum: 15 }, resolution, ratio } };
          data = { inputContract: { model: args.model, modality: image ? "image" : "video", parameterSchemas: { generate: schema, ...(!image && args.model !== "text-only" ? { reference: { anyOf: [schema] } } : {}) } } };
          break;
        }
        case "create_project": data = { projectId: "project" }; break;
        case "target_project": data = {}; break;
        case "upload_ticket": {
          const ticketId = uploadSeq + 1;
          data = { originAllowed: true, path: "file-" + ticketId, uploadId: "upload-" + ticketId, parts: [{ method: "PUT", partNumber: 1, url: "https://test.oss.aliyuncs.com/upload-" + ticketId }] };
          break;
        }
        case "upload_complete": data = { file_ref: "ref-" + args.upload_id }; break;
        case "upload_media": {
          uploadSeq += 1;
          const nodeId = uploadSeq === 1 ? "reference-image" : "reference-image-" + uploadSeq;
          data = { status: "completed", nodeId };
          createdNodes.set(args.projectId + "\0" + args.name, { idempotencyKey: args.idempotencyKey, data });
          break;
        }
        case "create_node":
        case "generate_video": {
          taskSeq += 1;
          const kind = name === "create_node" ? "image" : "video";
          const taskId = taskSeq === 1 && kind === "image" ? "image" : taskSeq === 2 && kind === "video" ? "video" : kind + "-" + taskSeq;
          data = { task_id: taskId, nodeId: taskId, plan: { preflight: { effectiveParameters: args.params } } };
          nodesById.set(taskId, { taskId, kind });
          createdNodes.set(args.projectId + "\0" + args.name, { idempotencyKey: args.idempotencyKey, data });
          break;
        }
        case "task_status": data = { outcome: "SUCCEEDED" }; break;
        case "read_node": {
          const info = nodesById.get(args.node);
          data = { node: { data: { taskInfo: { taskId: info.taskId }, originalUrl: ["https://mock.liblib.art/" + info.kind] } } };
          break;
        }
        default: throw new Error("unexpected tool " + name);
      }
      result = { content: [], structuredContent: data };
    }
    return respond({ jsonrpc: "2.0", id: rpc.id, result });
  });

  return {
    calls,
    tokenGrants,
    imageModel,
    videoModel,
    getStoredUpload: () => storedUpload
  };
}

test("LibTV 返回 DOMAIN_METHOD_UNSUPPORTED 后只查询本次参考节点与视频订单", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-readback-"));
  const oldDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (oldDir === undefined) delete process.env.LIBTV_AUTH_DIR; else process.env.LIBTV_AUTH_DIR = oldDir;
    await fs.rm(root,{recursive:true,force:true});
  });
  let writes = 0, unavailable = "", mismatchedFile = false;
  let originalOrder = "original-order";
  let failedReadsRemaining = 0;
  let ambiguous = false;
  const nodes = [];
  const mock = installLibTvMock(t, {onToolCall({name,args}) {
    if (name === "upload_media" || name === "generate_video") {
      writes++;
      if (name !== unavailable) nodes.push({name:args.name,type:args.mediaType || "video",nodeId:"node-" + writes});
      return Error("DOMAIN_METHOD_UNSUPPORTED: Unknown pure domain method");
    }
    if (name === "list_projects") return {data:{total:2,projectMetaList:["older", "project"].map(uuid => ({name:"MiMo 导演 · run",uuid}))}};
    if (name === "read_project") {
      if (failedReadsRemaining > 0) {
        failedReadsRemaining--;
        return Error("DOMAIN_METHOD_UNSUPPORTED: Unknown pure domain method");
      }
      return {nodes: args.projectId === "older" && !ambiguous ? [] : nodes};
    }
    if (name === "read_node") {
      const video = nodes.find(n => n.nodeId === args.node).type === "video";
      return {node:{data:{originalUrl:"https://mock.liblib.art/" + (video || mismatchedFile ? "video" : "image"),
        ...(video ? {taskInfo:{taskId:originalOrder}} : {})}}};
    }
  }});
  const {startLibTvLogin,finishLibTvLogin} = await import("../src/libtv-connection.js");
  const url = new URL(await startLibTvLogin(4173));
  await finishLibTvLogin(new URLSearchParams({code:"fixture",state:url.searchParams.get("state")}));
  const ref = path.join(root,"reference.png");
  await fs.writeFile(ref,png);
  const {generateLibTvVideo,recoverLibTvShotVideo} = await import("../src/libtv-media.js");
  const {runWithDurableTaskContext} = await import("../src/durable-task-context.js");
  const request = {model:mock.videoModel,parameters:{shotId:"A01",candidateIndex:0,durationSeconds:4,aspectRatio:"16:9"},
    inputArtifacts:[{path:ref,mediaType:"image"}],prompt:"镜头",outputPath:path.join(root,"result.mp4")};
  const taskId = "task-readback";
  let storedProject;
  const receipt = await runWithDurableTaskContext({taskId,heartbeat: ({libTvProjectId}) => { storedProject = libTvProjectId; }}, () => generateLibTvVideo(request,"run"));
  assert.equal(receipt.taskId,"original-order");
  assert.equal(storedProject,receipt.projectId);
  assert.deepEqual(await fs.readFile(request.outputPath),mp4);
  assert.equal(writes,2);
  const recover = (options = {}) => recoverLibTvShotVideo({taskId,runId:"run",shotId:"A01",...options,outputPathForCandidate:() => path.join(root,"recovered.mp4")});
  const lookupStart = mock.calls.length;
  assert.equal((await recover()).videos[0].receipt.taskId,originalOrder);
  assert.deepEqual(mock.calls.slice(lookupStart).map(c => c.name),["list_projects","read_project","read_project","read_node","task_status"]);
  const {serializeServerError} = await import("../src/server-error.js");
  const publicError = (status, code) => error => {
    const response = serializeServerError(error);
    assert.equal(response.status, status);
    assert.equal(response.body.code, code);
    assert.equal(response.body.error, error.message);
    return true;
  };
  await assert.rejects(recover({shotId:"A02"}),publicError(404,"LIBTV_RECOVER_NODE_NOT_FOUND"));
  failedReadsRemaining = 1;
  assert.equal((await recover({projectId:storedProject})).videos[0].receipt.taskId,originalOrder);
  failedReadsRemaining = 2;
  await assert.rejects(recover({projectId:storedProject}),publicError(503,"LIBTV_RECOVER_LOOKUP_UNAVAILABLE"));
  assert.equal(failedReadsRemaining,0);
  ambiguous = true;
  await assert.rejects(recover(),publicError(409,"LIBTV_RECOVER_NODE_AMBIGUOUS"));
  assert.equal((await recover({projectId:storedProject})).videos[0].receipt.taskId,originalOrder);
  ambiguous = false;
  originalOrder = "";
  await assert.rejects(recover(),publicError(409,"LIBTV_RECOVER_ORDER_MISSING"));
  originalOrder = "original-order";
  unavailable = "generate_video";
  await assert.rejects(generateLibTvVideo(request,"run"),/暂未查到本次视频订单/);
  assert.equal(writes,4);
  mismatchedFile = true;
  await assert.rejects(generateLibTvVideo(request,"run"),/本次生成尚未提交/);
  assert.equal(writes,5);
});

test("LibTV 通过 OAuth + MCP 从角色图到带图视频，下载到镜头候选；异常不重复提交", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-test-"));
  const originalAuthDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (originalAuthDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = originalAuthDir;
    await fs.rm(root, { recursive: true, force: true });
  });
  const { startLibTvLogin, finishLibTvLogin, libTvCatalog, libTvImageFormats, libTvVideoResolutions, localLibTvRequest } = await import("../src/libtv-connection.js");
  const { libTvImageClient, readLibTvGeneration } = await import("../src/libtv-media.js");
  const { generateShotVideo } = await import("../src/shot-video-generator.js");
  const { runWithDurableTaskContext } = await import("../src/durable-task-context.js");
  const { calls, imageModel, videoModel, getStoredUpload } = installLibTvMock(t);

  assert.equal((await libTvCatalog()).connected, false);
  const login = new URL(await startLibTvLogin(4173));
  assert.equal(login.searchParams.get("code_challenge_method"), "S256");
  const callback = new URLSearchParams({ code: "mock-code", state: login.searchParams.get("state") });
  await finishLibTvLogin(callback);
  await assert.rejects(finishLibTvLogin(callback), /过期/u);
  assert.equal((await fs.stat(path.join(root, "authorization.json"))).mode & 0o777, 0o600);
  assert.deepEqual((await libTvCatalog()).videos.map(row => row.id), [videoModel]);
  assert.deepEqual(await libTvImageFormats(imageModel, false), [{ratios:["16:9","1:1"],sizes:["1K","2K"]}]);
  assert.deepEqual(await libTvImageFormats(imageModel, true), [{ratios:["16:9","1:1"],sizes:["1K","2K"]}]);
  assert.deepEqual((await libTvVideoResolutions(videoModel)).reference, ["480p", "720p"]);
  assert.equal(localLibTvRequest({ socket: { remoteAddress: "::1" }, headers: { host: "localhost:4173", origin: "https://other.example" } }), false);
  const events = [];
  await runWithDurableTaskContext({ taskId: "task-image" }, () => libTvImageClient.generateImagesStream({
    model: imageModel, size: "1280x720", imageSize: "2K", count: 1, prompt: "纸船", libTvRunId: "run"
  }, event => { events.push(event); }));
  assert.equal(calls.find(row => row.name === "create_node").args.params.resolution, "2K");
  assert.equal(events[0].b64_json, png.toString("base64"));
  assert.equal(events[0].mime_type, "image/png");
  assert.equal(events[1].type, "image_generation.completed");
  assert.equal(calls.find(row => row.name === "create_node").args.idempotencyKey, "mimo-task-image-image-0");
  const options = {
    videoProvider: "LibTV", videoModel, generationMode: "all_reference", aspectRatio: "1:1", resolution: "480p", libTvRunId: "run",
    outputRoot: path.join(root, "videos"), shot: { shotId: "A01", durationSeconds: 4, videoPrompt: "纸船向右漂动" },
    referenceAssets: [{ name: "ref.png", mediaType: "image", dataUrl: "data:image/png;base64," + events[0].b64_json, source: "upload" }],
    videoOutputProbe: async () => ({ durationSeconds: 4, width: 864, height: 496 })
  };
  const result = await runWithDurableTaskContext({ taskId: "task-video" }, () => generateShotVideo(options));
  const request = calls.find(row => row.name === "generate_video").args;
  assert.deepEqual(getStoredUpload(), png);
  assert.deepEqual(request.referenceImageNodes, ["reference-image"]);
  assert.equal(request.intent, "reference");
  assert.equal(request.params.resolution, "480p");
  assert.equal(request.params.ratio, "1:1");
  assert.equal(result.videos[0].aspectRatio, "1:1");
  assert.match(request.prompt, /\{\{Node reference-image\}\}/u);
  assert.equal(request.idempotencyKey, "mimo-task-video-video-0");
  assert.equal(result.videos[0].provider, "LibTV");
  assert.equal(result.videos[0].resolution, "480p");
  assert.deepEqual(await fs.readFile(path.join(options.outputRoot, (await fs.readdir(options.outputRoot))[0])), mp4);
  await assert.rejects(generateShotVideo({ ...options, resolution: "4K" }), /不支持/u);
  await assert.rejects(generateShotVideo({ ...options, videoModel: "text-only" }), /全能参考/u);
  const rejected = async name => name === "task_status" ? { outcome: "SUCCEEDED" } : { node: { data: { taskInfo: { taskId: "other" } } } };
  await assert.rejects(readLibTvGeneration(rejected, "project", { task_id: "video", nodeId: "video" }, new AbortController().signal), /另一笔任务/u);
  assert.equal(calls.filter(row => row.name === "generate_video").length, 1);

  await t.test("资料库的音色标签在上传票据和音频节点中都有 WAV 扩展名", async () => {
    const wavPath = path.join(root, "voice.wav");
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=duration=3", wavPath]);
    const wav = await fs.readFile(wavPath);
    await generateShotVideo({ ...options, referenceAssets: [
      ...options.referenceAssets,
      { name: "星 · 参考音色", mediaType: "audio", dataUrl: "data:audio/wav;base64," + wav.toString("base64"), source: "upload" }
    ] });
    assert.equal(calls.filter(row => row.name === "upload_ticket").at(-1).args.file_name, "星 · 参考音色.wav");
    const upload = calls.filter(row => row.name === "upload_media").at(-1).args;
    assert.equal(upload.mediaType, "audio");
    assert.match(upload.name, /^星 · 参考音色-[0-9a-f]{8}\.wav$/u);
    assert.deepEqual(getStoredUpload(), wav);
    assert.equal(calls.filter(row => row.name === "generate_video").at(-1).args.referenceAudioNodes.length, 1);
  });
});

test("LibTV 连镜实际上传原尺寸 PNG，末帧像素、参考图编号和回执对应同一张图", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-tail-"));
  const originalAuthDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (originalAuthDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = originalAuthDir;
    await fs.rm(root, { recursive: true, force: true });
  });
  const { startLibTvLogin, finishLibTvLogin } = await import("../src/libtv-connection.js");
  const { generateShotVideo } = await import("../src/shot-video-generator.js");
  const { calls, videoModel, getStoredUpload } = installLibTvMock(t);
  const login = new URL(await startLibTvLogin(4173));
  await finishLibTvLogin(new URLSearchParams({ code: "mock-code", state: login.searchParams.get("state") }));
  const sourcePath = path.join(root, "A02.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=960x540:r=2:d=1", "-c:v", "mpeg4", sourcePath]);
  const options = {
    shot: { shotId: "A03", durationSeconds: 4, videoPrompt: "切到手绘纸船的特写。" },
    videoProvider: "LibTV", videoModel, generationMode: "all_reference", aspectRatio: "16:9", outputRoot: path.join(root, "out"),
    continuityReferenceMode: "previous_shot_frames",
    trustedPreviousShotReference: { sourceShotId: "A02", sourcePath },
    referenceAssets: [{ source: "upload", mediaType: "image", name: "boat.png", dataUrl: "data:image/png;base64," + png.toString("base64") }],
    videoOutputProbe: async () => ({ durationSeconds: 4, width: 960, height: 540 })
  };
  const result = await generateShotVideo(options);
  const uploaded = getStoredUpload();
  assert.deepEqual(uploaded.subarray(0, 8), png);
  assert.deepEqual([uploaded.readUInt32BE(16), uploaded.readUInt32BE(20)], [960, 540]);
  const frameHash = ["-frames:v", "1", "-pix_fmt", "rgb24", "-f", "hash", "-"];
  const actual = execFileSync("ffmpeg", ["-v", "error", "-i", "pipe:0", ...frameHash], { input: uploaded });
  const expected = execFileSync("ffmpeg", ["-v", "error", "-ss", "0.5", "-i", sourcePath, ...frameHash]);
  assert.deepEqual(actual, expected);
  assert.deepEqual(result.continuityReferenceReceipt.frames, [{ timestampSeconds: 0.5, sha256: createHash("sha256").update(uploaded).digest("hex") }]);
  assert.equal(calls.filter(call => call.name === "upload_ticket").at(-1).args.file_name, "A02-tail.png");
  const { args } = calls.find(call => call.name === "generate_video");
  assert.equal(args.intent, "reference");
  assert.deepEqual(args.referenceImageNodes, ["reference-image", "reference-image-2"]);
  assert.match(args.prompt, /参考图2 是上一镜 A02 的尾帧，只参考开场时人物的相对位置、姿态和道具状态/u);
  assert.doesNotMatch(args.prompt, /用它承接场景、道具与光线|以角色参考图为准/u);
  assert.ok(args.prompt.endsWith(result.sourceVideoPrompt));
  await t.test("降噪后的 JPEG 只上传一次，回执同时保留原始尾帧和降噪图摘要", async () => {
    const { editTailFrame } = await import("../src/tail-frame-denoise.js");
    const edited = execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "color=blue:s=960x540", "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "-"
    ]);
    const editedPath = path.join(root, "edited.jpg");
    const clean = await editTailFrame({
      reference: options.trustedPreviousShotReference, setting: { provider: "GeminiImage", model: "fixture" }, runId: "fixture",
      client: { async generateImagesStream(input, emit) {
        assert.equal(input.count, 1);
        assert.equal(input.size, "16:9");
        assert.equal(input.referenceImageDataUrl, "data:image/png;base64," + uploaded.toString("base64"));
        await emit({ type: "image_generation.partial_succeeded", b64_json: edited.toString("base64") });
      } },
      async persist(event) {
        await fs.writeFile(editedPath, Buffer.from(event.b64_json, "base64"));
        return { path: editedPath, url: "/edited.jpg", filename: "edited.jpg" };
      },
      assertCurrent: async () => {}
    });
    const request = {
      ...options,
      trustedPreviousShotReference: { ...options.trustedPreviousShotReference, denoised: { ...clean, path: editedPath } }
    };
    const generated = await generateShotVideo(request);
    assert.deepEqual(getStoredUpload(), edited);
    assert.deepEqual(calls.filter(call => call.name === "upload_ticket").at(-1).args.file_name, "A02-tail-denoised.jpg");
    assert.equal(calls.filter(call => call.name === "generate_video").at(-1).args.referenceImageNodes.length, 2);
    assert.equal(generated.continuityReferenceReceipt.rawFrameSha256, result.continuityReferenceReceipt.frames[0].sha256);
    assert.deepEqual(generated.continuityReferenceReceipt.frames, [{ timestampSeconds: 0.5, sha256: createHash("sha256").update(edited).digest("hex") }]);
    await fs.appendFile(editedPath, "changed");
    const submits = calls.filter(call => call.name === "generate_video").length;
    await assert.rejects(generateShotVideo(request), /降噪图片已变化/u);
    assert.equal(calls.filter(call => call.name === "generate_video").length, submits);
  });

});

test("LibTV 同画布多镜头共享参考图、多候选、重生成与同镜重名参考图不触发 NODE_NAME_CONFLICT", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-conflict-"));
  const originalAuthDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (originalAuthDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = originalAuthDir;
    await fs.rm(root, { recursive: true, force: true });
  });
  const { startLibTvLogin, finishLibTvLogin } = await import("../src/libtv-connection.js");
  const { libTvImageClient } = await import("../src/libtv-media.js");
  const { generateShotVideo } = await import("../src/shot-video-generator.js");
  const { runWithDurableTaskContext } = await import("../src/durable-task-context.js");
  const { calls, imageModel, videoModel } = installLibTvMock(t);

  const login = new URL(await startLibTvLogin(4173));
  await finishLibTvLogin(new URLSearchParams({ code: "mock-code", state: login.searchParams.get("state") }));

  const pngA = "data:image/png;base64," + png.toString("base64");
  const pngB = "data:image/png;base64," + Buffer.concat([png, Buffer.from([1, 2, 3, 4])]).toString("base64");
  const baseVideoOptions = {
    videoProvider: "LibTV",
    videoModel,
    generationMode: "all_reference",
    aspectRatio: "16:9",
    resolution: "480p",
    libTvRunId: "run-shared-canvas",
    outputRoot: path.join(root, "videos"),
    videoOutputProbe: async () => ({ durationSeconds: 4, width: 864, height: 496 })
  };

  // 1. 同一 Run 先跑 A01、再跑 A02，均包含“小白子.png”
  await runWithDurableTaskContext({ taskId: "task-a01" }, () => generateShotVideo({
    ...baseVideoOptions,
    shot: { shotId: "A01", durationSeconds: 4, videoPrompt: "A01" },
    referenceAssets: [
      { name: "小白子.png", mediaType: "image", dataUrl: pngA, source: "upload" },
      { name: "海边小院.png", mediaType: "image", dataUrl: pngB, source: "upload" }
    ]
  }));
  await runWithDurableTaskContext({ taskId: "task-a02" }, () => generateShotVideo({
    ...baseVideoOptions,
    shot: { shotId: "A02", durationSeconds: 4, videoPrompt: "A02" },
    referenceAssets: [
      { name: "小白子.png", mediaType: "image", dataUrl: pngA, source: "upload" }
    ]
  }));
  const xiaobaiziUploads = calls.filter(row => row.name === "upload_media" && row.args.name.startsWith("小白子-"));
  assert.equal(xiaobaiziUploads.length, 2);
  assert.match(xiaobaiziUploads[0].args.name, /^小白子-[0-9a-f]{8}\.png$/u);
  assert.match(xiaobaiziUploads[1].args.name, /^小白子-[0-9a-f]{8}\.png$/u);
  assert.notEqual(xiaobaiziUploads[0].args.name, xiaobaiziUploads[1].args.name);

  // 2. 同一任务多候选（count=2）+ 新任务重生成同一镜头
  const uploadCountBeforeMulti = calls.filter(row => row.name === "upload_media").length;
  await runWithDurableTaskContext({ taskId: "task-a01-multi" }, () => generateShotVideo({
    ...baseVideoOptions,
    count: 2,
    shot: { shotId: "A01", durationSeconds: 4, videoPrompt: "A01 multi" },
    referenceAssets: [{ name: "小白子.png", mediaType: "image", dataUrl: pngA, source: "upload" }]
  }));
  assert.equal(calls.filter(row => row.name === "upload_media").length, uploadCountBeforeMulti + 1);
  await runWithDurableTaskContext({ taskId: "task-a01-regen" }, () => generateShotVideo({
    ...baseVideoOptions,
    shot: { shotId: "A01", durationSeconds: 4, videoPrompt: "A01 regen" },
    referenceAssets: [{ name: "小白子.png", mediaType: "image", dataUrl: pngA, source: "upload" }]
  }));
  const a01VideoCalls = calls.filter(row => row.name === "generate_video" && row.args.name.startsWith("A01-"));
  assert.equal(a01VideoCalls.length, 4);
  assert.equal(new Set(a01VideoCalls.map(row => row.args.name)).size, 4);

  // 3. 同一 Run 连续两次带参考图生图
  await runWithDurableTaskContext({ taskId: "task-img-1" }, () => libTvImageClient.generateImagesStream({
    model: imageModel, size: "1280x720", count: 1, prompt: "图1", referenceImageDataUrl: pngA, libTvRunId: "run-shared-canvas"
  }, () => {}));
  await runWithDurableTaskContext({ taskId: "task-img-2" }, () => libTvImageClient.generateImagesStream({
    model: imageModel, size: "1280x720", count: 1, prompt: "图2", referenceImageDataUrl: pngA, libTvRunId: "run-shared-canvas"
  }, () => {}));
  const imageNodeCalls = calls.filter(row => row.name === "create_node");
  assert.equal(imageNodeCalls.length, 2);
  assert.notEqual(imageNodeCalls[0].args.name, imageNodeCalls[1].args.name);
  const refImgUploads = calls.filter(row => row.name === "upload_media" && row.args.name.startsWith("参考图-"));
  assert.equal(refImgUploads.length, 2);
  assert.notEqual(refImgUploads[0].args.name, refImgUploads[1].args.name);

  // 4. 同一镜头内两张同名参考图不冲突
  await runWithDurableTaskContext({ taskId: "task-a03-dup" }, () => generateShotVideo({
    ...baseVideoOptions,
    shot: { shotId: "A03", durationSeconds: 4, videoPrompt: "A03" },
    referenceAssets: [
      { name: "同名人设.png", mediaType: "image", dataUrl: pngA, source: "upload" },
      { name: "同名人设.png", mediaType: "image", dataUrl: pngB, source: "upload" }
    ]
  }));
  const sameNameUploads = calls.filter(row => row.name === "upload_media" && row.args.name.startsWith("同名人设-"));
  assert.equal(sameNameUploads.length, 2);
  assert.notEqual(sameNameUploads[0].args.name, sameNameUploads[1].args.name);

  // 5. 同一 taskId 幂等重放产生完全相同的节点名和 idempotencyKey
  const beforeReplayCount = calls.length;
  await runWithDurableTaskContext({ taskId: "task-a01" }, () => generateShotVideo({
    ...baseVideoOptions,
    shot: { shotId: "A01", durationSeconds: 4, videoPrompt: "A01" },
    referenceAssets: [
      { name: "小白子.png", mediaType: "image", dataUrl: pngA, source: "upload" },
      { name: "海边小院.png", mediaType: "image", dataUrl: pngB, source: "upload" }
    ]
  }));
  const replayCalls = calls.slice(beforeReplayCount);
  const firstA01Upload = calls.find(row => row.name === "upload_media" && row.args.name.startsWith("小白子-"));
  const replayA01Upload = replayCalls.find(row => row.name === "upload_media" && row.args.name.startsWith("小白子-"));
  assert.equal(replayA01Upload.args.name, firstA01Upload.args.name);
  assert.equal(replayA01Upload.args.idempotencyKey, firstA01Upload.args.idempotencyKey);
  const firstA01Video = calls.find(row => row.name === "generate_video" && row.args.idempotencyKey === "mimo-task-a01-video-0");
  const replayA01Video = replayCalls.find(row => row.name === "generate_video" && row.args.idempotencyKey === "mimo-task-a01-video-0");
  assert.equal(replayA01Video.args.name, firstA01Video.args.name);
});

test("LibTV 长轮询临近过期主动续期、轮询 401 被动续期重连、付费提交 401 不重试、并发 401 刷新去重", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-refresh-"));
  const originalAuthDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (originalAuthDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = originalAuthDir;
    await fs.rm(root, { recursive: true, force: true });
  });
  const { startLibTvLogin, finishLibTvLogin, libTvCatalog } = await import("../src/libtv-connection.js");
  const { generateShotVideo } = await import("../src/shot-video-generator.js");
  const { runWithDurableTaskContext } = await import("../src/durable-task-context.js");

  const authFile = path.join(root, "authorization.json");
  const pngA = "data:image/png;base64," + png.toString("base64");

  // 1. 长轮询中途临近过期：第一次 task_status 返回 RUNNING 并把 expiresAt 调到 30 秒后，下一次轮询自动续期并用新 token 重连完成
  {
    let pollCount = 0;
    const mock = installLibTvMock(t, {
      async onToolCall({ name }) {
        if (name === "task_status") {
          pollCount += 1;
          if (pollCount === 1) {
            const saved = JSON.parse(await fs.readFile(authFile, "utf8"));
            saved.accounts.LibTV.expiresAt = Date.now() + 30_000;
            await fs.writeFile(authFile, JSON.stringify(saved));
            return { outcome: "" };
          }
        }
        return undefined;
      }
    });
    const login = new URL(await startLibTvLogin(4173));
    await finishLibTvLogin(new URLSearchParams({ code: "code-1", state: login.searchParams.get("state") }));

    const result = await runWithDurableTaskContext({ taskId: "task-proactive" }, () => generateShotVideo({
      videoProvider: "LibTV", videoModel: mock.videoModel, generationMode: "all_reference",
      aspectRatio: "16:9", resolution: "480p", libTvRunId: "run-proactive",
      outputRoot: path.join(root, "v1"),
      shot: { shotId: "A01", durationSeconds: 4, videoPrompt: "纸船" },
      referenceAssets: [{ name: "ref.png", mediaType: "image", dataUrl: pngA, source: "upload" }],
      videoOutputProbe: async () => ({ durationSeconds: 4, width: 864, height: 496 })
    }));
    assert.equal(result.videos.length, 1);
    assert.deepEqual(mock.tokenGrants, ["authorization_code", "refresh_token"]);
    assert.equal(mock.calls.filter(c => c.name === "generate_video").length, 1);
    const statusCalls = mock.calls.filter(c => c.name === "task_status");
    assert.equal(statusCalls.length, 2);
    assert.equal(statusCalls[0].authHeader, "Bearer mock-token");
    assert.equal(statusCalls[1].authHeader, "Bearer mock-token-refreshed");
    assert.ok(mock.calls.some(c => c.name === "target_project" && c.authHeader === "Bearer mock-token-refreshed"));
  }

  // 2. 轮询收到 HTTP 401：自动刷新 token 重连、补发 target_project 并重试 task_status，generate_video 不重复提交
  {
    let statusAttempts = 0;
    const mock = installLibTvMock(t, {
      onToolCall({ name, authHeader }) {
        if (name === "task_status") {
          statusAttempts += 1;
          if (statusAttempts === 1 && authHeader === "Bearer mock-token") return 401;
        }
        return undefined;
      }
    });
    const login = new URL(await startLibTvLogin(4173));
    await finishLibTvLogin(new URLSearchParams({ code: "code-2", state: login.searchParams.get("state") }));

    const result = await runWithDurableTaskContext({ taskId: "task-401-poll" }, () => generateShotVideo({
      videoProvider: "LibTV", videoModel: mock.videoModel, generationMode: "all_reference",
      aspectRatio: "16:9", resolution: "480p", libTvRunId: "run-401-poll",
      outputRoot: path.join(root, "v2"),
      shot: { shotId: "A02", durationSeconds: 4, videoPrompt: "纸船" },
      referenceAssets: [{ name: "ref.png", mediaType: "image", dataUrl: pngA, source: "upload" }],
      videoOutputProbe: async () => ({ durationSeconds: 4, width: 864, height: 496 })
    }));
    assert.equal(result.videos.length, 1);
    assert.deepEqual(mock.tokenGrants, ["authorization_code", "refresh_token"]);
    assert.equal(mock.calls.filter(c => c.name === "generate_video").length, 1);
    assert.equal(mock.calls.filter(c => c.name === "task_status").length, 1);
    assert.equal(mock.calls.find(c => c.name === "task_status").authHeader, "Bearer mock-token-refreshed");
    assert.ok(mock.calls.some(c => c.name === "target_project" && c.authHeader === "Bearer mock-token-refreshed"));
  }

  // 3. 付费提交 generate_video 收到 401：严禁自动重试或重复提交
  {
    let submitAttempts = 0;
    const mock = installLibTvMock(t, {
      onToolCall({ name }) {
        if (name === "generate_video") {
          submitAttempts += 1;
          return 401;
        }
        return undefined;
      }
    });
    const login = new URL(await startLibTvLogin(4173));
    await finishLibTvLogin(new URLSearchParams({ code: "code-3", state: login.searchParams.get("state") }));

    await assert.rejects(
      runWithDurableTaskContext({ taskId: "task-401-submit" }, () => generateShotVideo({
        videoProvider: "LibTV", videoModel: mock.videoModel, generationMode: "all_reference",
        aspectRatio: "16:9", resolution: "480p", libTvRunId: "run-401-submit",
        outputRoot: path.join(root, "v3"),
        shot: { shotId: "A03", durationSeconds: 4, videoPrompt: "纸船" },
        referenceAssets: [{ name: "ref.png", mediaType: "image", dataUrl: pngA, source: "upload" }],
        videoOutputProbe: async () => ({ durationSeconds: 4, width: 864, height: 496 })
      })),
      err => err?.code === "LIBTV_AUTH_REQUIRED" && /授权已失效/u.test(err.message)
    );
    assert.equal(submitAttempts, 1);
    assert.deepEqual(mock.tokenGrants, ["authorization_code"]);
  }

  // 4. 并发 401 刷新去重：libTvCatalog 并发 3 个请求同时遇到 401，只触发 1 次 /token 刷新
  {
    const mock = installLibTvMock(t, {
      onToolCall({ name, authHeader }) {
        if (["doctor", "search_models"].includes(name) && authHeader === "Bearer mock-token") return 401;
        return undefined;
      }
    });
    const login = new URL(await startLibTvLogin(4173));
    await finishLibTvLogin(new URLSearchParams({ code: "code-4", state: login.searchParams.get("state") }));

    const catalog = await libTvCatalog();
    assert.equal(catalog.connected, true);
    assert.deepEqual(catalog.videos.map(v => v.id), [mock.videoModel]);
    assert.deepEqual(mock.tokenGrants, ["authorization_code", "refresh_token"]);
  }
});

test("LibTV 跨会话找回遇到 TASK_CONTEXT_UNAVAILABLE 时，严格按 read_node 状态核验并区分成功/失败/运行中/未知", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-context-recover-"));
  const originalAuthDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (originalAuthDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = originalAuthDir;
    await fs.rm(root, { recursive: true, force: true });
  });
  const taskId = "task-cross-session-a02";
  const expectedName = `A02-1-${createHash("sha256").update(`mimo-${taskId}-video-0`).digest("hex").slice(0, 8)}`;
  let nodeData = {};
  installLibTvMock(t, {
    onToolCall({ name }) {
      if (name === "read_project") {
        return { nodes: [{ nodeId: "v-a02", name: expectedName, type: "video" }] };
      }
      if (name === "read_node") {
        return { node: { data: nodeData } };
      }
      if (name === "task_status") {
        return new Error("Error executing tool task_status: TASK_CONTEXT_UNAVAILABLE: task_status reads only tasks this account started through this server. For a task seen on a canvas node, read the node with read_node instead.");
      }
      return undefined;
    }
  });
  const { startLibTvLogin, finishLibTvLogin } = await import("../src/libtv-connection.js");
  const { recoverLibTvShotVideo } = await import("../src/libtv-media.js");
  const login = new URL(await startLibTvLogin(4173));
  await finishLibTvLogin(new URLSearchParams({ code: "code-recover", state: login.searchParams.get("state") }));

  const outPath = path.join(root, "a02.mp4");
  const runRecover = () => recoverLibTvShotVideo({
    runId: "run-1",
    projectId: "proj-1",
    taskId,
    shotId: "A02",
    outputPathForCandidate: () => outPath
  });

  // 1. 节点已成功（status=2, loading=false, url 存在）：下载成片并读取 params.settings.resolution
  nodeData = {
    taskInfo: { status: 2, loading: false, failedReason: "", taskId: "20261206022303147943974", outputMaterializedFromTaskResult: true },
    url: ["https://mock.liblib.art/video.mp4"],
    params: { settings: { resolution: "480p" } }
  };
  const ok = await runRecover();
  assert.equal(ok.videos.length, 1);
  assert.equal(ok.videos[0].receipt.taskId, "20261206022303147943974");
  assert.equal(ok.videos[0].receipt.resolution, "480p");
  assert.deepEqual(await fs.readFile(outPath), mp4);

  // 2. 节点明确失败（status=3 / failedReason）：返回 409 LIBTV_RECOVER_REMOTE_FAILED 并保留失败原因
  nodeData = {
    taskInfo: { status: 3, loading: false, failedReason: "生成视频可能涉及版权限制", taskId: "20261206022303147943974" },
    url: []
  };
  await assert.rejects(runRecover, err => err?.code === "LIBTV_RECOVER_REMOTE_FAILED" && err?.httpStatus === 409 && /版权限制/u.test(err.message));

  // 3. 节点仍在生成中（loading=true / status=1）：返回 409 LIBTV_RECOVER_STILL_RUNNING
  nodeData = {
    taskInfo: { status: 1, loading: true, failedReason: "", taskId: "20261206022303147943974" },
    url: []
  };
  await assert.rejects(runRecover, err => err?.code === "LIBTV_RECOVER_STILL_RUNNING" && err?.httpStatus === 409);

  // 4. 无法判定的未知状态：显式报 502 LIBTV_RECOVER_STATUS_UNKNOWN，绝不猜测放行
  nodeData = {
    taskInfo: { status: 99, loading: false, failedReason: "", taskId: "20261206022303147943974" },
    url: []
  };
  await assert.rejects(runRecover, err => err?.code === "LIBTV_RECOVER_STATUS_UNKNOWN" && err?.httpStatus === 502);
});

test("LibTV 真实进度提取与轮询心跳：优先解析 read_node.taskInfo.progressPercent 且终态归零不回退", async (t) => {
  const { extractLibTvProgressPercent, extractMcpProgressPercent, readLibTvGeneration } = await import("../src/libtv-media.js");
  const { runWithDurableTaskContext } = await import("../src/durable-task-context.js");

  // 1. 单元提取校验：运行中节点 progressPercent 生效，终态（loading=false / status=2|3）归零忽略
  assert.equal(extractLibTvProgressPercent({ outcome: "" }, { taskInfo: { status: 1, loading: true, progressPercent: 2 } }), 2);
  assert.equal(extractLibTvProgressPercent({ outcome: "" }, { taskInfo: { status: 1, loading: true, progressPercent: 100 } }), 99);
  assert.equal(extractLibTvProgressPercent({ outcome: "" }, { taskInfo: { status: 2, loading: false, progressPercent: 0 } }), null);
  assert.equal(extractLibTvProgressPercent({ outcome: "" }, { taskInfo: { status: 3, loading: false, progressPercent: 0 } }), null);
  assert.equal(extractLibTvProgressPercent({ progress: 0.42 }, null), 42);
  assert.equal(extractLibTvProgressPercent({ outcome: "" }, { taskInfo: { taskId: "t1" } }), null);

  // 1b. MCP notifications/progress 提取校验：无 total 的整数计数（如计时秒数 96）严禁误判为百分比
  assert.equal(extractMcpProgressPercent({ progress: 3, total: 100 }), 3);
  assert.equal(extractMcpProgressPercent({ progress: 1, total: 4 }), 25);
  assert.equal(extractMcpProgressPercent({ progress: 0.36 }), 36);
  assert.equal(extractMcpProgressPercent({ message: "生成中 18%..." }), 18);
  assert.equal(extractMcpProgressPercent({ progress: 96, message: "生成中 20%..." }), 20);
  assert.equal(extractMcpProgressPercent({ progress: 96 }), null);
  assert.equal(extractMcpProgressPercent({ progress: 100 }), null);
  assert.equal(extractMcpProgressPercent({}), null);

  // 1c. 提交期双源分轨：权威 read_node 进度覆盖并屏蔽虚高的 MCP 兜底进度，避免网页 20% 时本地卡在 96%
  const { createLibTvSubmitProgressTracker } = await import("../src/libtv-media.js");
  const submitBeats = [];
  const tracker = createLibTvSubmitProgressTracker({
    projectId: "proj-sync",
    onHeartbeat: (patch) => submitBeats.push(patch)
  });
  tracker.push(96, {}, "mcp"); // 先到一条虚高 MCP 兜底进度
  tracker.push(20, { libTvNodeId: "v-1", remoteTaskId: "t-1" }, "node"); // read_node 返回真实 20%
  tracker.push(98, {}, "mcp"); // 后续 MCP 再推高也不得覆盖权威节点进度
  tracker.push(35, {}, "node"); // read_node 推进到 35%
  assert.deepEqual(submitBeats.map(b => b.progressPercent), [96, 20, 35]);
  assert.equal(tracker.getMaxCandidatePercent(), 35);

  // 1d. read_node 首拍返回 0% 时不提前锁死 MCP 有效进度，直到 read_node 出现正数进度才接管
  const zeroNodeBeats = [];
  const zeroTracker = createLibTvSubmitProgressTracker({
    projectId: "proj-zero",
    onHeartbeat: (patch) => zeroNodeBeats.push(patch)
  });
  zeroTracker.push(0, { libTvNodeId: "v-z", remoteTaskId: "t-z" }, "node");
  zeroTracker.push(42, {}, "mcp");
  zeroTracker.push(55, {}, "node");
  assert.deepEqual(zeroNodeBeats.map(b => b.progressPercent), [undefined, 42, 55]);

  // 2. 轮询实测：task_status 未返回百分比时读取 read_node.taskInfo.progressPercent 并通过心跳上报
  const heartbeats = [];
  let statusPoll = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(mp4, { status: 200 });
  t.after(() => { globalThis.fetch = origFetch; });

  const call = async (name) => {
    if (name === "task_status") {
      statusPoll += 1;
      return statusPoll >= 2 ? { outcome: "SUCCEEDED" } : { outcome: "" };
    }
    if (name === "read_node") {
      return statusPoll < 2
        ? { node: { data: { taskInfo: { status: 1, loading: true, progressPercent: 27, taskId: "remote-27" } } } }
        : { node: { data: { taskInfo: { status: 2, loading: false, progressPercent: 0, taskId: "remote-27" }, originalUrl: ["https://mock.liblib.art/video.mp4"] } } };
    }
    throw new Error("unexpected tool " + name);
  };

  const res = await runWithDurableTaskContext(
    { taskId: "task-progress-1", heartbeat: (patch) => { heartbeats.push(patch); } },
    () => readLibTvGeneration(call, "proj-1", { task_id: "remote-27", nodeId: "node-27" }, AbortSignal.timeout(15000))
  );
  assert.equal(res.ok, true);
  assert.ok(heartbeats.some(h => h.progressSource === "provider" && h.progressPercent === 27 && h.libTvProjectId === "proj-1"));
  assert.ok(heartbeats.some(h => h.progressStage === "downloading" && h.progressPercent === 99));
});

test("LibTV 失败诊断优先提取 read_node.taskInfo.failedReason，兜底解析 task_status.error.summary", async () => {
  const { formatLibTvFailureReason, readLibTvGeneration } = await import("../src/libtv-media.js");
  assert.equal(
    formatLibTvFailureReason(
      { outcome: "FAILED", error: { code: "REVIEW_REJECTED", summary: "{'message': 'copyright restrictions'}" } },
      { taskInfo: { status: 3, loading: false, failedReason: "生成视频可能涉及版权限制，积分将会在2小时内返还，请调整描述或素材后重试" } }
    ),
    "生成视频可能涉及版权限制，积分将会在2小时内返还，请调整描述或素材后重试"
  );
  assert.match(
    formatLibTvFailureReason(
      { outcome: "FAILED", error: { code: "REVIEW_REJECTED", summary: "{'code': 'OutputVideoSensitiveContentDetected.PolicyViolation', 'message': 'The request failed because the output video may be related to copyright restrictions.'}" } },
      null
    ),
    /版权限制/
  );
  const call = async (name) => {
    if (name === "task_status") return { outcome: "FAILED", error: { code: "REVIEW_REJECTED" } };
    if (name === "read_node") return { node: { data: { taskInfo: { status: 3, loading: false, failedReason: "生成视频可能涉及版权限制，积分将会在2小时内返还，请调整描述或素材后重试" } } } };
    throw new Error("unexpected " + name);
  };
  await assert.rejects(
    readLibTvGeneration(call, "proj-fail", { task_id: "20261206124303548113974", nodeId: "node-fail" }, AbortSignal.timeout(10000)),
    err => /生成视频可能涉及版权限制，积分将会在2小时内返还/.test(err.message)
  );
});

test("LibTV 取消任务：上传期中止绝不调用 generate_video，提交期中止同会话补发 task_cancel 且无 remoteTaskId 时按节点名查单取消", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-cancel-"));
  const oldDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (oldDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = oldDir;
    await fs.rm(root, { recursive: true, force: true });
  });

  const ref = path.join(root, "ref.png");
  await fs.writeFile(ref, png);

  let mode = "abort-on-upload";
  let abortController = null;
  let remoteNodes = new Map();
  const mock = installLibTvMock(t, {
    onToolCall({ name, args }) {
      if (mode === "abort-on-upload" && name === "upload_media") {
        abortController.abort(Object.assign(new Error("任务已强制释放"), { code: "TASK_ABANDONED" }));
        return { status: "completed", nodeId: "img-aborted" };
      }
      if (mode === "abort-on-submit" && name === "generate_video") {
        remoteNodes.set(args.name, {
          node: { nodeId: "vid-submitting", data: { taskInfo: { taskId: "remote-submitting-99", status: 1, loading: true } } }
        });
        abortController.abort(Object.assign(new Error("任务已强制释放"), { code: "TASK_ABANDONED" }));
        return Error("Request aborted");
      }
      if (name === "read_node") {
        const hit = remoteNodes.get(args.node);
        if (hit) return hit;
        return Error("NODE_NOT_FOUND");
      }
      if (name === "task_cancel") {
        return { ok: true, cancelled: true, task_id: args.task_id };
      }
    }
  });

  const { startLibTvLogin, finishLibTvLogin } = await import("../src/libtv-connection.js");
  const { generateLibTvVideo, cancelLibTvTask } = await import("../src/libtv-media.js");
  const { runWithDurableTaskContext } = await import("../src/durable-task-context.js");

  const loginUrl = new URL(await startLibTvLogin(4173));
  await finishLibTvLogin(new URLSearchParams({ code: "fixture", state: loginUrl.searchParams.get("state") }));

  // 1. 上传阶段触发取消：立即中止，绝不发起 generate_video
  abortController = new AbortController();
  const request = {
    model: mock.videoModel,
    parameters: { shotId: "A01", candidateIndex: 0, candidateCount: 1, durationSeconds: 4, aspectRatio: "16:9" },
    inputArtifacts: [{ path: ref, mediaType: "image" }],
    prompt: "镜头一",
    outputPath: path.join(root, "out-1.mp4")
  };
  await assert.rejects(
    runWithDurableTaskContext(
      { taskId: "task-cancel-upload", signal: abortController.signal, heartbeat: async () => {} },
      () => generateLibTvVideo(request, "run-cancel")
    ),
    (err) => err?.code === "TASK_ABANDONED" || err?.code === -32001 || err?.name === "AbortError" || /任务已强制释放/.test(String(err?.message || ""))
  );
  assert.equal(mock.calls.filter(c => c.name === "generate_video").length, 0, "上传阶段取消后不得再提交 generate_video");

  // 2. 提交阶段触发取消（remoteTaskId 尚未落盘）：同会话查 read_node 并自动补发 task_cancel
  mode = "abort-on-submit";
  abortController = new AbortController();
  const callsBeforeSubmit = mock.calls.length;
  await assert.rejects(
    runWithDurableTaskContext(
      { taskId: "task-cancel-submit", signal: abortController.signal, heartbeat: async () => {} },
      () => generateLibTvVideo(request, "run-cancel")
    )
  );
  const submitPhaseCalls = mock.calls.slice(callsBeforeSubmit);
  const sameSessionCancel = submitPhaseCalls.find(c => c.name === "task_cancel");
  assert.ok(sameSessionCancel, "提交期取消时应在当前 MCP 会话内补查节点并调用 task_cancel");
  assert.equal(sameSessionCancel.args.task_id, "remote-submitting-99");

  // 3. cancelLibTvTask 无 remoteTaskId 时按确定性节点名查询：节点存在则取消，不存在则标记 stoppedBeforeSubmit
  const foundCancel = await cancelLibTvTask("proj-1", "", { localTaskId: "task-cancel-submit", shotId: "A01" });
  assert.deepEqual(foundCancel, { requested: true, ok: true, remoteTaskId: "remote-submitting-99" });

  remoteNodes.clear();
  const earlyCancel = await cancelLibTvTask("proj-1", "", { localTaskId: "task-cancel-upload", shotId: "A01" });
  assert.deepEqual(earlyCancel, { requested: false, ok: true, stoppedBeforeSubmit: true });
});

test("LibTV 生图多张任务中途取消：首张 create_node 同会话补发 task_cancel，绝不提交第 2 张", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-libtv-img-cancel-"));
  const oldDir = process.env.LIBTV_AUTH_DIR;
  process.env.LIBTV_AUTH_DIR = root;
  t.after(async () => {
    if (oldDir === undefined) delete process.env.LIBTV_AUTH_DIR;
    else process.env.LIBTV_AUTH_DIR = oldDir;
    await fs.rm(root, { recursive: true, force: true });
  });

  let imageCreateCount = 0;
  const remoteNodes = new Map();
  let abortController = null;
  const mockImg = installLibTvMock(t, {
    onToolCall({ name, args }) {
      if (name === "create_node") {
        imageCreateCount += 1;
        remoteNodes.set(args.name, {
          node: { nodeId: "img-node-1", data: { taskInfo: { taskId: "remote-img-77", status: 1, loading: true } } }
        });
        abortController.abort(Object.assign(new Error("任务已强制释放"), { code: "TASK_ABANDONED" }));
        return Error("Request aborted");
      }
      if (name === "read_node") {
        return remoteNodes.get(args.node) || Error("NODE_NOT_FOUND");
      }
      if (name === "task_cancel") {
        return { ok: true, cancelled: true, task_id: args.task_id };
      }
    }
  });

  const { startLibTvLogin, finishLibTvLogin } = await import("../src/libtv-connection.js");
  const { libTvImageClient } = await import("../src/libtv-media.js");
  const { runWithDurableTaskContext } = await import("../src/durable-task-context.js");

  const loginUrl = new URL(await startLibTvLogin(4173));
  await finishLibTvLogin(new URLSearchParams({ code: "fixture", state: loginUrl.searchParams.get("state") }));

  abortController = new AbortController();
  await assert.rejects(
    runWithDurableTaskContext(
      { taskId: "task-cancel-img", signal: abortController.signal, heartbeat: async () => {} },
      () => libTvImageClient.generateImagesStream({
        model: mockImg.imageModel,
        size: "1280x720",
        count: 2,
        prompt: "星宝角色图",
        libTvRunId: "run-cancel-img"
      }, async () => {})
    )
  );
  assert.equal(imageCreateCount, 1, "取消后不得继续提交第 2 张 LibTV 图片");
  const imgCancel = mockImg.calls.find(c => c.name === "task_cancel");
  assert.ok(imgCancel, "生图提交期取消应在当前 MCP 会话内补发 task_cancel");
  assert.equal(imgCancel.args.task_id, "remote-img-77");
});
