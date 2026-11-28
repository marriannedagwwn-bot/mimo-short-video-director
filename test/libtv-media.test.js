import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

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
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const mp4 = Buffer.from("000000186674797069736f6d00000000", "hex");
  const calls = [];
  let storedUpload;
  let currentTask = "";
  const respond = value => Response.json(value);
  const imageModel = "lib-image-2";
  const videoModel = "star-video2-mini";
  const ratio = { enum: ["16:9","1:1"] };
  const resolution = { enum: ["480p", "720p"] };
  t.mock.method(globalThis, "fetch", async (resource, init = {}) => {
    const url = new URL(resource);
    if (url.href === "https://mcp.liblib.tv/register") return respond({ client_id: "mock-client" });
    if (url.href === "https://mcp.liblib.tv/token") {
      assert.ok(init.body.get("code_verifier"));
      return respond({ access_token: "mock-token", expires_in: 3600 });
    }
    if (url.hostname === "test.oss.aliyuncs.com") {
      assert.equal(init.method, "PUT");
      assert.equal(new Headers(init.headers).has("content-type"), false);
      storedUpload = Buffer.from(init.body);
      return new Response(null);
    }
    if (url.hostname === "mock.liblib.art") return new Response(url.pathname === "/image" ? png : mp4);
    assert.equal(url.href, "https://mcp.liblib.tv/mcp");
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer mock-token");
    const rpc = JSON.parse(init.body);
    if (rpc.method.startsWith("notifications/")) return new Response(null, { status: 202 });
    let result;
    if (rpc.method === "initialize") {
      result = { protocolVersion: rpc.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "test", version: "1.0" } };
    } else {
      assert.equal(rpc.method, "tools/call");
      const { name, arguments: args } = rpc.params;
      calls.push({ name, args });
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
        case "upload_ticket": data = { originAllowed: true, path: "file", uploadId: "upload", parts: [{ method: "PUT", partNumber: 1, url: "https://test.oss.aliyuncs.com/upload" }] }; break;
        case "upload_complete": data = { file_ref: "ref" }; break;
        case "upload_media": data = { status: "completed", nodeId: "reference-image" }; break;
        case "create_node":
        case "generate_video":
          currentTask = name === "create_node" ? "image" : "video";
          data = { task_id: currentTask, nodeId: currentTask, plan: { preflight: { effectiveParameters: args.params } } };
          break;
        case "task_status": data = { outcome: "SUCCEEDED" }; break;
        case "read_node": data = { node: { data: { taskInfo: { taskId: currentTask }, originalUrl: ["https://mock.liblib.art/" + currentTask] } } }; break;
        default: throw new Error("unexpected tool " + name);
      }
      result = { content: [], structuredContent: data };
    }
    return respond({ jsonrpc: "2.0", id: rpc.id, result });
  });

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
  assert.deepEqual(storedUpload, png);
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
});
