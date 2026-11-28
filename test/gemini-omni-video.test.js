import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  GEMINI_OMNI_DEFAULT_MODEL,
  GEMINI_OMNI_INTERACTIONS_ENDPOINT,
  GEMINI_OMNI_MAX_IMAGES,
  GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES,
  GEMINI_OMNI_VIDEO_MODELS,
  geminiOmniReferenceIssue
} from "../public/gemini-omni-video.js";
import {
  canonicalShotVideoResolution,
  isShotVideoResolutionOption,
  shotVideoCodeDefaultResolution,
  shotVideoResolutionOptions
} from "../public/shot-video-resolutions.js";
import {
  assertShotVideoDurationSupported,
  inferShotVideoProvider,
  isShotVideoModelAllowed,
  normalizeShotVideoProvider,
  resolveShotVideoRequestResolution,
  shotVideoDefaultSetting,
  shotVideoProviderCatalog,
  shotVideoRuntimeConfig
} from "../src/shot-video-providers.js";
import { describeProviderError } from "../src/provider-error-codes.js";
import { generateShotVideo, ShotVideoConfigError } from "../src/shot-video-generator.js";
import { executeGenericHttpWorker } from "../workers/generic-http-worker.mjs";
import { extractGeminiOmniVideoOutput } from "../workers/gemini-omni-video.mjs";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";

const closeServer = (server) => new Promise((resolve) => server.close(() => resolve()));

function makeSampleMp4() {
  return execFileSync("ffmpeg", [
    "-v", "error",
    "-f", "lavfi",
    "-i", "color=s=96x54:r=2:d=1",
    "-c:v", "mpeg4",
    "-movflags", "frag_keyframe+empty_moov",
    "-f", "mp4",
    "pipe:1"
  ]);
}

test("GeminiOmni 注册表：别名规整、型号白名单、不劫持默认供应商、时长与分辨率契约", () => {
  for (const alias of ["GeminiOmni", "gemini-omni", "gemini_omni", "google"]) {
    assert.equal(normalizeShotVideoProvider(alias), "GeminiOmni", alias);
  }
  assert.equal(inferShotVideoProvider({ model: GEMINI_OMNI_DEFAULT_MODEL }), "GeminiOmni");
  assert.equal(inferShotVideoProvider({ preset: "gemini_omni_interactions" }), "GeminiOmni");

  assert.equal(isShotVideoModelAllowed("GeminiOmni", "gemini-omni-1.2-flash"), true);
  assert.equal(isShotVideoModelAllowed("GeminiOmni", "veo-3.1-generate-preview"), false, "已下线的 AI Studio Veo 预览型号不得放行");
  assert.equal(isShotVideoModelAllowed("GeminiOmni", "gemini-3.8-flash"), false);

  // 只配了 GEMINI_API_KEY 时不能劫持默认 Seedance；显式指定 SHOT_VIDEO_PROVIDER=GeminiOmni 才切换默认。
  assert.deepEqual(shotVideoDefaultSetting({ GEMINI_API_KEY: "goog-key" }), {
    provider: "Seedance",
    model: "doubao-seedance-2-0-260128"
  });
  assert.deepEqual(shotVideoDefaultSetting({ GEMINI_API_KEY: "goog-key", SHOT_VIDEO_PROVIDER: "GeminiOmni" }), {
    provider: "GeminiOmni",
    model: "gemini-omni-1.2-flash"
  });

  // 时长：3-15 秒整数，绝不静默钳制。
  assert.equal(assertShotVideoDurationSupported("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, 3), 3);
  assert.equal(assertShotVideoDurationSupported("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, 15), 15);
  assert.throws(() => assertShotVideoDurationSupported("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, 2), /3–15 秒整数/u);
  assert.throws(() => assertShotVideoDurationSupported("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, 16), /3–15 秒整数/u);
  assert.throws(() => assertShotVideoDurationSupported("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, 4.5), /3–15 秒整数/u);

  // 分辨率：360p / 720p / 1080p，默认 720p，不支持 4k。
  assert.deepEqual([...shotVideoResolutionOptions("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL)], ["360p", "720p", "1080p"]);
  assert.equal(shotVideoCodeDefaultResolution("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL), "720p");
  assert.equal(isShotVideoResolutionOption("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, "1080p"), true);
  assert.equal(isShotVideoResolutionOption("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, "4k"), false);
  assert.equal(canonicalShotVideoResolution("GeminiOmni", GEMINI_OMNI_DEFAULT_MODEL, "1080P"), "1080p");
  assert.deepEqual(resolveShotVideoRequestResolution({
    provider: "GeminiOmni",
    model: GEMINI_OMNI_DEFAULT_MODEL,
    env: { GEMINI_OMNI_VIDEO_RESOLUTION: "1080p" },
    input: {}
  }), { value: "1080p", explicit: false, source: "env" });

  const catalog = shotVideoProviderCatalog({ GEMINI_API_KEY: "goog-key" });
  assert.equal(catalog.GeminiOmni.configured, true);
  assert.equal(catalog.GeminiOmni.defaultModel, GEMINI_OMNI_DEFAULT_MODEL);
  assert.deepEqual(catalog.GeminiOmni.modelIds, [...GEMINI_OMNI_VIDEO_MODELS]);
  assert.equal(shotVideoRuntimeConfig("GeminiOmni", {}).endpoint, GEMINI_OMNI_INTERACTIONS_ENDPOINT);
});

test("geminiOmniReferenceIssue：正例、边界与音频/视频/格式/数量/大小拦截", () => {
  const pngUrl = "data:image/png;base64,AA==";
  assert.equal(geminiOmniReferenceIssue([]), "");
  assert.equal(geminiOmniReferenceIssue([
    { mediaType: "image", mimeType: "image/jpeg", sizeBytes: 100 },
    { mediaType: "image", mimeType: "image/png", sizeBytes: 100 },
    { mediaType: "image", mimeType: "image/webp", sizeBytes: 100 }
  ]), "");

  // 正好 6 张（1 张角色图 + 5 帧上一镜）允许；7 张拒绝。
  assert.equal(geminiOmniReferenceIssue([
    { mediaType: "image", mimeType: "image/png", referenceCount: 5 },
    { mediaType: "image", mimeType: "image/png" }
  ]), "");
  assert.match(geminiOmniReferenceIssue([
    { mediaType: "image", mimeType: "image/png", referenceCount: 5 },
    { mediaType: "image", mimeType: "image/png" },
    { mediaType: "image", mimeType: "image/png" }
  ]), /最多支持 6 张参考图，当前共 7 张/u);
  assert.match(geminiOmniReferenceIssue([
    { mediaType: "image", dataUrl: pngUrl },
    { mediaType: "image", dataUrl: pngUrl }
  ], { extraImageCount: 5 }), /最多支持 6 张参考图，当前共 7 张/u);

  // 音频 / 视频 / GIF 拒绝
  assert.match(geminiOmniReferenceIssue([{ mediaType: "audio", mimeType: "audio/mp3" }]), /暂不支持参考音频/u);
  assert.match(geminiOmniReferenceIssue([{ mediaType: "video", mimeType: "video/mp4" }]), /暂不支持参考视频/u);
  assert.match(geminiOmniReferenceIssue([{ mediaType: "image", mimeType: "image/gif" }]), /只支持 JPEG、PNG、WebP/u);

  // 总体积超过 20 MiB 拒绝
  assert.match(geminiOmniReferenceIssue([
    { mediaType: "image", mimeType: "image/png", sizeBytes: GEMINI_OMNI_MAX_IMAGE_TOTAL_BYTES + 1 }
  ]), /不得超过 20 MiB/u);
  assert.equal(GEMINI_OMNI_MAX_IMAGES, 6);
});

test("extractGeminiOmniVideoOutput 支持 steps 与 outputs 两种载荷形状", () => {
  assert.deepEqual(extractGeminiOmniVideoOutput({
    steps: [
      { type: "thought", content: [{ type: "thought", text: "thinking" }] },
      { type: "model_output", content: [{ type: "video", mime_type: "video/mp4", uri: "https://example.test/v1beta/files/v1" }] }
    ]
  }), {
    uri: "https://example.test/v1beta/files/v1",
    data: "",
    mimeType: "video/mp4"
  });

  assert.deepEqual(extractGeminiOmniVideoOutput({
    outputs: [{ type: "video", mime_type: "video/mp4", data: "AAAA" }]
  }), {
    uri: "",
    data: "AAAA",
    mimeType: "video/mp4"
  });

  assert.equal(extractGeminiOmniVideoOutput({ steps: [{ type: "model_output", content: [{ type: "text", text: "no video" }] }] }), null);
});

test("真实子进程与服务端全链路：异步轮询、Files API 就绪、302 跨域不泄露 Key、/api/health 共存与 400/失败路径", async (t) => {
  const clip = makeSampleMp4();
  const seenApiKeys = { interactions: [], files: [], cdn: [] };
  const postedRequests = [];
  let interactionPollCount = 0;
  let filePollCount = 0;

  // 跨域签名下载服务（模拟重定向到 GCS，绝不能收到 x-goog-api-key）
  const cdnServer = http.createServer((req, res) => {
    seenApiKeys.cdn.push(req.headers["x-goog-api-key"] || "");
    if (req.url === "/signed-video.mp4") {
      res.writeHead(200, { "content-type": "video/mp4", "content-length": String(clip.length) });
      res.end(clip);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => cdnServer.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(cdnServer));
  const cdnOrigin = `http://127.0.0.1:${cdnServer.address().port}`;

  // 模拟 Google AI Studio 服务端（Interactions + Files + Models 探活）
  const googleServer = http.createServer(async (req, res) => {
    const apiKeyHeader = req.headers["x-goog-api-key"] || "";
    if (req.method === "GET" && req.url === `/v1beta/models/${GEMINI_OMNI_DEFAULT_MODEL}`) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: `models/${GEMINI_OMNI_DEFAULT_MODEL}` }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1beta/models/gemini-4-neon") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: "models/gemini-4-neon", supportedGenerationMethods: ["generateContent"] }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1beta/interactions") {
      seenApiKeys.interactions.push(apiKeyHeader);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      postedRequests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "int_omni_123", status: "in_progress" }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1beta/interactions/int_omni_123") {
      seenApiKeys.interactions.push(apiKeyHeader);
      interactionPollCount += 1;
      res.writeHead(200, { "content-type": "application/json" });
      if (interactionPollCount === 1) {
        res.end(JSON.stringify({ id: "int_omni_123", status: "in_progress" }));
        return;
      }
      res.end(JSON.stringify({
        id: "int_omni_123",
        status: "completed",
        steps: [
          {
            type: "model_output",
            content: [{
              type: "video",
              mime_type: "video/mp4",
              uri: `http://127.0.0.1:${googleServer.address().port}/v1beta/files/vid_001`
            }]
          }
        ]
      }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1beta/files/vid_001") {
      seenApiKeys.files.push(apiKeyHeader);
      filePollCount += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        name: "files/vid_001",
        state: filePollCount === 1 ? "PROCESSING" : "ACTIVE"
      }));
      return;
    }
    if (req.method === "GET" && req.url === "/v1beta/files/vid_001?alt=media") {
      seenApiKeys.files.push(apiKeyHeader);
      res.writeHead(302, { Location: `${cdnOrigin}/signed-video.mp4` });
      res.end();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => googleServer.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(googleServer));
  const googleOrigin = `http://127.0.0.1:${googleServer.address().port}`;

  const runtime = await createStoryboardRuntime({
    env: {
      GEMINI_API_KEY: "test-gemini-secret-key",
      GEMINI_OMNI_VIDEO_ENDPOINT: `${googleOrigin}/v1beta/interactions`,
      GEMINI_OMNI_VIDEO_POLL_INTERVAL_MS: "1"
    }
  });
  t.after(runtime.close);

  // /api/health 同时保留 providers.Gemini（文本/视觉）与 providers.GeminiOmni（视频）
  const health = await (await fetch(`${runtime.base}/api/health`)).json();
  assert.equal(health.providers.Gemini.defaultModel, "gemini-4-neon");
  assert.equal(health.providers.GeminiOmni.configured, true);
  assert.equal(health.providers.GeminiOmni.defaultModel, "gemini-omni-1.2-flash");
  assert.equal(health.providers.GeminiOmni.reachable, true);
  assert.equal(health.providers.GeminiOmni.modelAvailable, true);
  assert.equal(health.providers.GeminiOmni.status, 200);
  assert.deepEqual(health.providers.GeminiOmni.resolutionDefaults["gemini-omni-1.2-flash"], {
    value: "720p",
    source: "code_default",
    error: ""
  });

  // 跑通 4.0 分镜 + 真实 shotVideo 任务（走真正 spawn 的 generic-http-worker.mjs 子进程）
  const { api, wait, run, variant } = runtime;
  const planTask = await wait((await api("/api/tasks/create", {
    ...run,
    kind: "animationPlan",
    input: {
      variantId: variant.id,
      creatorProfile: runtime.input.creatorProfile,
      animationPlanVersion: "4.0",
      targetAspectRatio: "16:9",
      backgroundMusicEnabled: false
    }
  })).task);
  assert.equal(planTask.status, "completed", JSON.stringify(planTask.error));

  const current = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts;
  const lineage = current[`animationPlan:${variant.id}`].lineage;
  const upstream = Object.fromEntries(["visualGuardrails", "creativeBrief", "referenceAnalysis", "sourceScriptReconstruction"].map((k) => [k, current[k].content]));
  const setting = { provider: "GeminiOmni", model: "gemini-omni-1.2-flash" };
  const imageBase64 = Buffer.from("fake-png-bytes").toString("base64");

  const created = await api("/api/tasks/create", {
    ...run,
    kind: "shotVideo",
    input: {
      ...upstream,
      creatorProfile: runtime.input.creatorProfile,
      variantId: variant.id,
      shotId: "A01",
      generationMode: "all_reference",
      modelOverrides: { shotVideo: setting },
      aspectRatio: "16:9",
      resolution: "1080p",
      animationPromptSchemaVersion: "4.0",
      productionContext: {
        ...run,
        planArtifactId: lineage.artifactId,
        planRevision: lineage.revision,
        planDigest: lineage.contentDigest,
        mediaNamespace: lineage.mediaNamespace
      },
      promptOverride: "阿岚抱起小猫。",
      referenceAssets: [{
        mediaType: "image",
        name: "ref.png",
        dataUrl: `data:image/png;base64,${imageBase64}`,
        source: "upload"
      }]
    }
  });
  assert.deepEqual(created.task.modelSnapshot.shotVideo, { ...setting, resolution: "1080p" });
  const completed = await wait(created.task);
  assert.equal(completed.status, "completed", JSON.stringify(completed.error));

  const latest = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts;
  const shotArtifact = Object.values(latest).find((entry) => entry.lineage.artifactId.startsWith("shotVideo:"));
  const candidate = shotArtifact.content.result.videos[0];
  assert.equal(candidate.provider, "GeminiOmni");
  assert.equal(candidate.model, "gemini-omni-1.2-flash");
  assert.equal(candidate.resolution, "1080p");
  assert.equal(candidate.measuredWidth, 96);
  assert.equal(candidate.measuredHeight, 54);
  assert.equal(candidate.receipt.providerTaskId, "int_omni_123");
  assert.equal(candidate.receipt.audioRequested, true);
  assert.equal(candidate.receipt.audioOutputMode, "native");

  // 校验发往 Google 的请求体、同源带 Key、跨域 302 不带 Key、回执脱敏
  assert.equal(postedRequests.length, 1);
  assert.equal(postedRequests[0].model, "gemini-omni-1.2-flash");
  assert.equal(postedRequests[0].background, true);
  assert.deepEqual(postedRequests[0].response_format, {
    type: "video",
    aspect_ratio: "16:9",
    resolution: "1080p",
    duration: `${candidate.plannedDurationSeconds}s`,
    delivery: "uri"
  });
  assert.deepEqual(postedRequests[0].input, [
    { type: "image", mime_type: "image/png", data: imageBase64 },
    { type: "text", text: postedRequests[0].input[1].text }
  ]);
  assert.match(postedRequests[0].input[1].text, /阿岚抱起小猫。/u);
  assert.ok(seenApiKeys.interactions.every((key) => key === "test-gemini-secret-key"));
  assert.ok(seenApiKeys.files.every((key) => key === "test-gemini-secret-key"));
  assert.deepEqual(seenApiKeys.cdn, [""], "跨域 302 重定向目标绝不能收到 x-goog-api-key");

  const previewJson = JSON.stringify(candidate.receipt.requestPreview);
  assert.equal(previewJson.includes("test-gemini-secret-key"), false, "回执不得泄漏 API Key");
  assert.equal(previewJson.includes(imageBase64), false, "回执不得包含图片 base64 原文");
});

test("worker 直接路径：同步内联 outputs[]、failed 状态、恶意跨域 URI 与 HTTP 401/429 错误归属", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-omni-worker-cases-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const imagePath = path.join(root, "ref.png");
  await fs.writeFile(imagePath, Buffer.from("png-bytes"));
  const clip = makeSampleMp4();

  let mode = "inline_outputs";
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/v1beta/interactions") {
      if (mode === "http_401") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: 401, message: "API key not valid." } }));
        return;
      }
      if (mode === "http_429") {
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: 429, message: "Quota exceeded." } }));
        return;
      }
      if (mode === "failed_interaction") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "int_fail", status: "failed", error: { code: "SAFETY", message: "blocked by safety" } }));
        return;
      }
      if (mode === "evil_uri") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          id: "int_evil",
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", uri: "https://evil.example/steal.mp4" }] }]
        }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "int_inline",
        status: "completed",
        outputs: [{ type: "video", mime_type: "video/mp4", data: clip.toString("base64") }]
      }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(server));
  const endpoint = `http://127.0.0.1:${server.address().port}/v1beta/interactions`;

  const savedEnv = { GEMINI_API_KEY: process.env.GEMINI_API_KEY, GEMINI_OMNI_VIDEO_ENDPOINT: process.env.GEMINI_OMNI_VIDEO_ENDPOINT };
  t.after(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });
  process.env.GEMINI_API_KEY = "worker-test-key";
  process.env.GEMINI_OMNI_VIDEO_ENDPOINT = endpoint;

  const baseRequest = {
    taskId: "A01-VIDEO",
    capability: "all_reference_video_generation",
    outputKey: "preview.A01",
    provider: "GeminiOmni",
    model: GEMINI_OMNI_DEFAULT_MODEL,
    prompt: "测试提示词",
    inputArtifacts: [{ outputKey: "references.1", path: imagePath, status: "done", mediaType: "image", mimeType: "image/png" }],
    parameters: { aspectRatio: "9:16", durationSeconds: 5, resolution: "360p", generationMode: "all_reference" }
  };

  // 1. 同步内联 outputs[]
  const inlineOut = path.join(root, "inline.mp4");
  const receipt = await executeGenericHttpWorker({ request: baseRequest, output: inlineOut, root });
  assert.equal(receipt.resultKind, "base64");
  assert.equal(receipt.resolution, "360p");
  assert.deepEqual(await fs.readFile(inlineOut), clip);

  // 2. failed_interaction
  mode = "failed_interaction";
  await assert.rejects(() => executeGenericHttpWorker({ request: baseRequest, output: path.join(root, "fail.mp4"), root }), /blocked by safety/u);

  // 3. 恶意跨域 URI 拒绝
  mode = "evil_uri";
  await assert.rejects(() => executeGenericHttpWorker({ request: baseRequest, output: path.join(root, "evil.mp4"), root }), /不属于预期来源/u);

  // 4. HTTP 401/429 映射到 Gemini 官方状态码表
  for (const [nextMode, expectedCode] of [["http_401", 401], ["http_429", 429]]) {
    mode = nextMode;
    let err;
    try {
      await executeGenericHttpWorker({ request: baseRequest, output: path.join(root, `${nextMode}.mp4`), root });
    } catch (caught) {
      err = caught;
    }
    assert.ok(err);
    const described = describeProviderError({ provider: "GeminiOmni", payload: err.message });
    assert.equal(described?.provider, "Gemini");
    assert.equal(described?.httpStatus, expectedCode);
  }

  // 5. generator 直接缺 Key 拦截
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(() => generateShotVideo({
    outputRoot: path.join(root, "out"),
    videoProvider: "GeminiOmni",
    videoModel: GEMINI_OMNI_DEFAULT_MODEL,
    generationMode: "all_reference",
    referenceAssets: [{ mediaType: "image", name: "a.png", dataUrl: "data:image/png;base64,AA==" }],
    shot: { shotId: "A01", durationSeconds: 5, videoPrompt: "测试" }
  }), (error) => error instanceof ShotVideoConfigError && /未配置 GEMINI_API_KEY/u.test(error.message));
});

test("前端 UI：模型设置支持 Google Gemini Omni，弹窗分辨率与参考素材预检一致", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  app.state.providers = {
    GeminiOmni: {
      configured: true,
      defaultModel: GEMINI_OMNI_DEFAULT_MODEL,
      modelIds: [GEMINI_OMNI_DEFAULT_MODEL],
      resolutionDefaults: { [GEMINI_OMNI_DEFAULT_MODEL]: { value: "720p", source: "code_default", error: "" } }
    }
  };
  assert.ok(app.canvasMediaModelOptions("shotVideo").some(row => row.provider === "GeminiOmni" && row.model === GEMINI_OMNI_DEFAULT_MODEL));
  assert.equal(app.providerAllowedForStage("GeminiOmni", "shotVideo"), true);
  assert.equal(app.providerAllowedForStage("GeminiOmni", "analysis"), false);

  app.state.modelOverrides = { shotVideo: { provider: "GeminiOmni", model: GEMINI_OMNI_DEFAULT_MODEL } };
  const resState = app.shotVideoResolutionState();
  assert.deepEqual([...resState.options], ["360p", "720p", "1080p"]);
  assert.equal(resState.selected, "720p");

  app.renderShotVideoResolutionControl(resState);
  assert.match(app.elements.shotVideoResolutionHint.textContent, /GEMINI_API_KEY/u);
  assert.match(app.elements.shotVideoResolution.innerHTML, /<option value="1080p">/u);
  assert.doesNotMatch(app.elements.shotVideoResolution.innerHTML, /4k/iu);

  // 打开预览并校验浏览器端超限拦截（7 张图 = 上一镜 5 帧 + 2 张上传）
  const plan = app.state.animationPlans.V2;
  const planDigest = "e".repeat(64);
  app.state.production.artifacts["animationPlan:V2"] = {
    artifactId: "animationPlan:V2",
    revision: "animationPlan-V2-r1",
    contentDigest: planDigest,
    dependencies: [],
    mediaNamespace: "project/run/animationPlan-V2-r1",
    status: "current"
  };
  const writer = app.effectiveStageSetting("animationPlan");
  app.state.shotVideoPrompts = {
    "shotVideoPrompt:V2:A01": {
      schemaVersion: "shot_video_prompt/1.0",
      shotId: "A01",
      planDigest,
      target: { provider: "GeminiOmni", model: GEMINI_OMNI_DEFAULT_MODEL },
      writer: { provider: writer.provider, model: writer.model },
      videoPrompt: `${plan.visualDesign.characters[0]?.name || "阿岚"} 站在门前。`
    }
  };
  app.state.shotVideoGeneration.open = true;
  app.state.shotVideoGeneration.shotId = "A01";
  app.state.shotVideoGeneration.includePreviousShotFrames = false;
  app.state.shotVideoGeneration.includeCharacterReferences = false;
  app.state.shotVideoGeneration.includeLocationReferences = false;
  app.state.shotVideoGeneration.referenceAssets = Array.from({ length: 7 }, (_, i) => ({
    id: `img-${i}`,
    mediaType: "image",
    name: `ref-${i}.png`,
    dataUrl: `data:image/png;base64,${Buffer.from([i + 1]).toString("base64")}`,
    sizeBytes: 2,
    durationSeconds: 0,
    source: "upload"
  }));
  await app.updateShotVideoGeneratorPreview();
  assert.match(app.elements.shotVideoStatus.textContent, /最多支持 6 张参考图，当前共 7 张/u);
  assert.equal(app.elements.confirmGenerateShotVideo.disabled, true);

  app.state.shotVideoGeneration.referenceAssets = [{
    id: "aud-1",
    mediaType: "audio",
    name: "voice.mp3",
    dataUrl: "data:audio/mpeg;base64,AA==",
    sizeBytes: 2,
    durationSeconds: 3,
    source: "upload"
  }];
  await app.updateShotVideoGeneratorPreview();
  assert.match(app.elements.shotVideoStatus.textContent, /暂不支持参考音频/u);
  assert.equal(app.elements.confirmGenerateShotVideo.disabled, true);
});
