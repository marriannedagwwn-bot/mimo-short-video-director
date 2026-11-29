import test from "node:test";
import assert from "node:assert/strict";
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
            saved.expiresAt = Date.now() + 30_000;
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
