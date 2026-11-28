import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  VEO_DEFAULT_MODEL,
  VEO_LITE_MODEL,
  VEO_MAX_IMAGE_TOTAL_BYTES,
  VEO_MAX_REFERENCE_IMAGES,
  VEO_VIDEO_MODELS,
  veoDurationConstraintIssue,
  veoReferenceIssue
} from "../public/veo-video.js";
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
import { createServiceAccountJwt, resolveVertexAccessToken } from "../workers/vertex-auth.mjs";
import { buildVeoRequestBody, extractVeoVideoOutput, resolveVeoEndpoints } from "../workers/veo-video.mjs";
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

test("Veo 注册表：别名规整、型号白名单、不劫持默认供应商、时长与分辨率契约", () => {
  for (const alias of ["Veo", "veo", "veo3", "veo-3.1", "vertex-veo", "vertex_veo"]) {
    assert.equal(normalizeShotVideoProvider(alias), "Veo", alias);
  }
  assert.notEqual(normalizeShotVideoProvider("veo"), "GeminiOmni", "veo 归 Veo，不归 GeminiOmni");
  for (const model of VEO_VIDEO_MODELS) {
    assert.equal(inferShotVideoProvider({ model }), "Veo", model);
    assert.equal(isShotVideoModelAllowed("Veo", model), true, model);
  }
  assert.equal(inferShotVideoProvider({ preset: "vertex_veo_predict" }), "Veo");
  assert.equal(isShotVideoModelAllowed("Veo", "veo-3.1-generate-preview"), false);
  assert.equal(isShotVideoModelAllowed("Veo", "gemini-omni-1.2-flash"), false);

  // 不劫持默认 Seedance；显式指定 SHOT_VIDEO_PROVIDER=Veo 才成为默认
  assert.deepEqual(shotVideoDefaultSetting({ VERTEX_PROJECT_ID: "p", VERTEX_ACCESS_TOKEN: "t" }), {
    provider: "Seedance",
    model: "doubao-seedance-2-0-260128"
  });
  assert.deepEqual(shotVideoDefaultSetting({ SHOT_VIDEO_PROVIDER: "Veo" }), {
    provider: "Veo",
    model: VEO_DEFAULT_MODEL
  });

  // 离散时长 4/6/8，绝不静默改写
  for (const sec of [4, 6, 8]) {
    assert.equal(assertShotVideoDurationSupported("Veo", VEO_DEFAULT_MODEL, sec), sec);
  }
  for (const bad of [3, 5, 7, 9, 10]) {
    assert.throws(() => assertShotVideoDurationSupported("Veo", VEO_DEFAULT_MODEL, bad), /4 或 6 或 8 秒/u);
  }

  // 分辨率：720p / 1080p，默认 720p，不支持 4k
  assert.deepEqual([...shotVideoResolutionOptions("Veo", VEO_DEFAULT_MODEL)], ["720p", "1080p"]);
  assert.equal(shotVideoCodeDefaultResolution("Veo", VEO_DEFAULT_MODEL), "720p");
  assert.equal(isShotVideoResolutionOption("Veo", VEO_DEFAULT_MODEL, "1080p"), true);
  assert.equal(isShotVideoResolutionOption("Veo", VEO_DEFAULT_MODEL, "4k"), false);
  assert.equal(canonicalShotVideoResolution("Veo", VEO_DEFAULT_MODEL, "1080P"), "1080p");
  assert.deepEqual(resolveShotVideoRequestResolution({
    provider: "Veo",
    model: VEO_DEFAULT_MODEL,
    env: { VEO_VIDEO_RESOLUTION: "1080p" },
    input: {}
  }), { value: "1080p", explicit: false, source: "env" });

  // 没有凭据或没有 projectId 时 catalog.Veo.configured=false；同时存在时 true
  assert.equal(shotVideoProviderCatalog({ VERTEX_PROJECT_ID: "p" }).Veo.configured, false);
  assert.equal(shotVideoProviderCatalog({ VERTEX_ACCESS_TOKEN: "tok" }).Veo.configured, false);
  const readyCatalog = shotVideoProviderCatalog({ VERTEX_PROJECT_ID: "p", VERTEX_ACCESS_TOKEN: "tok" });
  assert.equal(readyCatalog.Veo.configured, true);
  assert.deepEqual(readyCatalog.Veo.modelIds, [...VEO_VIDEO_MODELS]);
  assert.match(shotVideoRuntimeConfig("Veo", { VERTEX_PROJECT_ID: "my-proj" }).endpoint, /projects\/my-proj\/locations\/us-central1\/publishers\/google\/models\/veo-3\.1-generate-001:predictLongRunning$/u);
});

test("veoReferenceIssue 与 veoDurationConstraintIssue：正例、Lite 拒参考图、>3 图、非 8 秒条件限制", () => {
  assert.equal(veoReferenceIssue([], { model: VEO_LITE_MODEL }), "");
  assert.equal(veoReferenceIssue([
    { mediaType: "image", mimeType: "image/jpeg", sizeBytes: 10 },
    { mediaType: "image", mimeType: "image/png", sizeBytes: 10 },
    { mediaType: "image", mimeType: "image/webp", sizeBytes: 10 }
  ], { model: VEO_DEFAULT_MODEL }), "");

  // Lite 拒绝任何参考图
  assert.match(veoReferenceIssue([{ mediaType: "image", mimeType: "image/png" }], { model: VEO_LITE_MODEL }), /Lite.*不支持参考图/u);

  // >3 张或上一镜 5 帧拒绝
  assert.match(veoReferenceIssue([{ mediaType: "image", mimeType: "image/png", referenceCount: 5 }], { model: VEO_DEFAULT_MODEL }), /最多支持 3 张参考图/u);
  assert.match(veoReferenceIssue([{ mediaType: "image", mimeType: "image/png" }], { model: VEO_DEFAULT_MODEL, extraImageCount: 5 }), /当前共 6 张/u);
  assert.equal(VEO_MAX_REFERENCE_IMAGES, 3);

  // 音频 / 视频 / GIF / 超 20 MiB 拒绝
  assert.match(veoReferenceIssue([{ mediaType: "audio", mimeType: "audio/mp3" }]), /暂不支持参考音频/u);
  assert.match(veoReferenceIssue([{ mediaType: "video", mimeType: "video/mp4" }]), /暂不支持参考视频/u);
  assert.match(veoReferenceIssue([{ mediaType: "image", mimeType: "image/gif" }]), /只支持 JPEG、PNG、WebP/u);
  assert.match(veoReferenceIssue([{ mediaType: "image", mimeType: "image/png", sizeBytes: VEO_MAX_IMAGE_TOTAL_BYTES + 1 }]), /不得超过 20 MiB/u);

  // 时长条件约束
  assert.equal(veoDurationConstraintIssue({ durationSeconds: 4, resolution: "720p", hasReferenceImages: false }), "");
  assert.equal(veoDurationConstraintIssue({ durationSeconds: 6, resolution: "720p", hasReferenceImages: false }), "");
  assert.equal(veoDurationConstraintIssue({ durationSeconds: 8, resolution: "1080p", hasReferenceImages: true }), "");
  assert.match(veoDurationConstraintIssue({ durationSeconds: 5, resolution: "720p", hasReferenceImages: false }), /只支持 4、6 或 8 秒/u);
  assert.match(veoDurationConstraintIssue({ durationSeconds: 6, resolution: "720p", hasReferenceImages: true }), /必须为 8 秒/u);
  assert.match(veoDurationConstraintIssue({ durationSeconds: 4, resolution: "1080p", hasReferenceImages: false }), /必须为 8 秒/u);
});

test("workers/vertex-auth.mjs：Service Account JWT 签名换 Token、authorized_user 刷新、env_token 与缺凭据报错", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vertex-auth-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" });
  const seenGrants = [];

  const oauthServer = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/token") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const params = new URLSearchParams(raw);
      const grantType = params.get("grant_type");
      seenGrants.push(grantType);
      if (grantType === "urn:ietf:params:oauth:grant-type:jwt-bearer") {
        const jwt = params.get("assertion") || "";
        const [headerB64, payloadB64, sigB64] = jwt.split(".");
        const verified = crypto.verify(
          "RSA-SHA256",
          Buffer.from(`${headerB64}.${payloadB64}`),
          publicKey,
          Buffer.from(sigB64, "base64url")
        );
        assert.equal(verified, true, "RSA-SHA256 JWT 签名必须用对应公钥验签通过");
        const claims = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
        assert.equal(claims.iss, "veo-runner@test-project.iam.gserviceaccount.com");
        assert.equal(claims.scope, "https://www.googleapis.com/auth/cloud-platform");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ access_token: "sa-bearer-token-123", expires_in: 3600 }));
        return;
      }
      if (grantType === "refresh_token") {
        assert.equal(params.get("refresh_token"), "rt-1");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ access_token: "adc-bearer-token-456" }));
        return;
      }
    }
    res.writeHead(400).end();
  });
  await new Promise((resolve) => oauthServer.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(oauthServer));
  const oauthTokenUrl = `http://127.0.0.1:${oauthServer.address().port}/token`;

  const saFile = path.join(root, "sa.json");
  await fs.writeFile(saFile, JSON.stringify({
    type: "service_account",
    client_email: "veo-runner@test-project.iam.gserviceaccount.com",
    private_key: privatePem,
    token_uri: oauthTokenUrl
  }));
  const saResult = await resolveVertexAccessToken({ serviceAccountKeyFile: saFile, oauthTokenUrl });
  assert.deepEqual(saResult, { accessToken: "sa-bearer-token-123", authSource: "service_account" });

  const adcFile = path.join(root, "adc.json");
  await fs.writeFile(adcFile, JSON.stringify({
    type: "authorized_user",
    client_id: "cid",
    client_secret: "csec",
    refresh_token: "rt-1"
  }));
  const adcResult = await resolveVertexAccessToken({ serviceAccountKeyFile: adcFile, oauthTokenUrl });
  assert.deepEqual(adcResult, { accessToken: "adc-bearer-token-456", authSource: "authorized_user" });
  assert.deepEqual(seenGrants, ["urn:ietf:params:oauth:grant-type:jwt-bearer", "refresh_token"]);

  assert.deepEqual(await resolveVertexAccessToken({ accessToken: "direct-tok" }), {
    accessToken: "direct-tok",
    authSource: "env_token"
  });
  assert.deepEqual(
    await resolveVertexAccessToken({ useGcloudAuth: true }, { execFileRunner: async () => ({ stdout: "gcloud-tok\n" }) }),
    { accessToken: "gcloud-tok", authSource: "gcloud" }
  );
  assert.ok(createServiceAccountJwt({ client_email: "a@b.c", private_key: privatePem }, { tokenUri: oauthTokenUrl, nowSeconds: 1000 }));
  await assert.rejects(() => resolveVertexAccessToken({}), /未配置 Vertex AI OAuth 凭据/u);
});

test("真实子进程与服务端全链路：Service Account OAuth + :predictLongRunning + :fetchPredictOperation + 8秒约束 + /api/health 共存", async (t) => {
  const credRoot = await fs.mkdtemp(path.join(os.tmpdir(), "veo-e2e-cred-"));
  t.after(() => fs.rm(credRoot, { recursive: true, force: true }));
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const saFile = path.join(credRoot, "sa.json");
  const clip = makeSampleMp4();
  const seenAuthHeaders = [];
  const submittedBodies = [];
  const pollBodies = [];
  let pollCount = 0;

  const vertexServer = http.createServer(async (req, res) => {
    if (req.method === "POST" && req.url === "/oauth/token") {
      for await (const _ of req) {}
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "vertex-e2e-bearer-xyz", expires_in: 3600 }));
      return;
    }
    const authHeader = req.headers.authorization || "";
    seenAuthHeaders.push(authHeader);
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    if (req.method === "POST" && req.url.endsWith(":predictLongRunning")) {
      submittedBodies.push(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        name: "projects/test-gcp/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-999"
      }));
      return;
    }
    if (req.method === "POST" && req.url.endsWith(":fetchPredictOperation")) {
      pollBodies.push(body);
      pollCount += 1;
      res.writeHead(200, { "content-type": "application/json" });
      if (pollCount === 1) {
        res.end(JSON.stringify({ name: body.operationName, done: false }));
        return;
      }
      res.end(JSON.stringify({
        name: body.operationName,
        done: true,
        response: {
          raiMediaFilteredCount: 0,
          videos: [{ bytesBase64Encoded: clip.toString("base64"), mimeType: "video/mp4" }]
        }
      }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => vertexServer.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(vertexServer));
  const vertexOrigin = `http://127.0.0.1:${vertexServer.address().port}`;

  await fs.writeFile(saFile, JSON.stringify({
    type: "service_account",
    client_email: "veo-e2e@test-gcp.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    token_uri: `${vertexOrigin}/oauth/token`
  }));

  const runtime = await createStoryboardRuntime({
    env: {
      GEMINI_API_KEY: "test-ai-studio-key",
      VERTEX_PROJECT_ID: "test-gcp",
      VERTEX_LOCATION: "us-central1",
      VERTEX_SERVICE_ACCOUNT_KEY_FILE: saFile,
      VERTEX_OAUTH_TOKEN_URL: `${vertexOrigin}/oauth/token`,
      VEO_VIDEO_ENDPOINT: `${vertexOrigin}/v1/projects/test-gcp/locations/us-central1/publishers/google/models/veo-3.1-generate-001:predictLongRunning`,
      VEO_VIDEO_POLL_INTERVAL_MS: "1"
    }
  });
  t.after(runtime.close);

  // /api/health 同时包含 Gemini、GeminiOmni 与 Veo
  const health = await (await fetch(`${runtime.base}/api/health`)).json();
  assert.equal(health.providers.Gemini.defaultModel, "gemini-4-neon");
  assert.equal(health.providers.GeminiOmni.defaultModel, "gemini-omni-1.2-flash");
  assert.equal(health.providers.Veo.configured, true);
  assert.equal(health.providers.Veo.defaultModel, "veo-3.1-generate-001");
  assert.deepEqual(health.providers.Veo.modelIds, [...VEO_VIDEO_MODELS]);
  assert.equal(health.providers.Veo.reachable, true);
  assert.equal(health.providers.Veo.status, 200);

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

  const planId = `animationPlan:${variant.id}`;
  let loaded = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts;
  const upstream = Object.fromEntries(["visualGuardrails", "creativeBrief", "referenceAnalysis", "sourceScriptReconstruction"].map((k) => [k, loaded[k].content]));
  const setting = { provider: "Veo", model: "veo-3.1-generate-001" };
  const imageBase64 = Buffer.from("veo-png-bytes").toString("base64");

  // 1. 夹具第一镜默认不是 8 秒：带参考图或 1080p 时必须在建任务前 400 拒绝
  const defaultShotDuration = loaded[planId].content.shotPlan[0].durationSeconds;
  assert.notEqual(defaultShotDuration, 8);
  const rejectedRes = await fetch(`${runtime.base}/api/tasks/create`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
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
          planArtifactId: planId,
          planRevision: loaded[planId].lineage.revision,
          planDigest: loaded[planId].lineage.contentDigest,
          mediaNamespace: loaded[planId].lineage.mediaNamespace
        },
        promptOverride: "阿岚抱起小猫。",
        referenceAssets: [{ mediaType: "image", name: "ref.png", dataUrl: `data:image/png;base64,${imageBase64}`, source: "upload" }]
      }
    })
  });
  assert.equal(rejectedRes.status, 400);
  const rejectedJson = await rejectedRes.json();
  assert.equal(rejectedJson.code, "VEO_CONSTRAINT_UNSUPPORTED");

  // 2. 更新分镜让 A01 成为 8 秒后，真实提交 Veo 任务并通过 worker 子进程跑通全链路
  const updatedPlan = structuredClone(loaded[planId].content);
  updatedPlan.shotPlan[0].durationSeconds = 8;
  await api("/api/production/artifact/commit", {
    ...run,
    artifactId: planId,
    artifactType: "animationPlan",
    content: updatedPlan,
    requestId: "veo-8s-plan-update",
    expectedCurrentRevision: loaded[planId].lineage.revision,
    dependencies: loaded[planId].lineage.dependencies,
    createMediaNamespace: true
  });
  loaded = (await api("/api/production/run/load", { ...run, includeContent: false })).latestArtifacts;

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
        planArtifactId: planId,
        planRevision: loaded[planId].lineage.revision,
        planDigest: loaded[planId].lineage.contentDigest,
        mediaNamespace: loaded[planId].lineage.mediaNamespace
      },
      promptOverride: "阿岚抱起小猫。",
      referenceAssets: [{ mediaType: "image", name: "ref.png", dataUrl: `data:image/png;base64,${imageBase64}`, source: "upload" }]
    }
  });
  assert.deepEqual(created.task.modelSnapshot.shotVideo, { ...setting, resolution: "1080p" });
  const completed = await wait(created.task);
  assert.equal(completed.status, "completed", JSON.stringify(completed.error));

  const latest = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts;
  const shotArtifact = Object.values(latest).find((entry) => entry.lineage.artifactId.startsWith("shotVideo:"));
  const candidate = shotArtifact.content.result.videos[0];
  assert.equal(candidate.provider, "Veo");
  assert.equal(candidate.model, "veo-3.1-generate-001");
  assert.equal(candidate.resolution, "1080p");
  assert.equal(candidate.measuredWidth, 96);
  assert.equal(candidate.measuredHeight, 54);
  assert.equal(candidate.receipt.authSource, "service_account");
  assert.equal(candidate.receipt.providerTaskId, "projects/test-gcp/locations/us-central1/publishers/google/models/veo-3.1-generate-001/operations/op-999");

  assert.equal(submittedBodies.length, 1);
  assert.deepEqual(submittedBodies[0].parameters, {
    aspectRatio: "16:9",
    durationSeconds: 8,
    resolution: "1080p",
    sampleCount: 1,
    generateAudio: true
  });
  assert.deepEqual(submittedBodies[0].instances[0].referenceImages, [{
    referenceType: "asset",
    image: { bytesBase64Encoded: imageBase64, mimeType: "image/png" }
  }]);
  assert.equal(pollBodies.length, 2);
  assert.equal(pollBodies[0].operationName, candidate.receipt.providerTaskId);
  assert.ok(seenAuthHeaders.every((hdr) => hdr === "Bearer vertex-e2e-bearer-xyz"));

  const previewJson = JSON.stringify(candidate.receipt.requestPreview);
  assert.equal(previewJson.includes("vertex-e2e-bearer-xyz"), false, "回执不得泄漏 Bearer Token");
  assert.equal(previewJson.includes(imageBase64), false, "回执不得包含图片 base64 原文");
});

test("Veo worker：endpoints 推导、RAI 拦截、operation.error、HTTP 401/403/429 映射与 generator 缺配置拦截", async (t) => {
  assert.deepEqual(
    resolveVeoEndpoints("https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001:predictLongRunning"),
    {
      submitUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001:predictLongRunning",
      pollUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001:fetchPredictOperation"
    }
  );
  assert.deepEqual(buildVeoRequestBody({ prompt: "p", aspectRatio: "9:16", durationSeconds: 4, resolution: "720p" }), {
    instances: [{ prompt: "p" }],
    parameters: { aspectRatio: "9:16", durationSeconds: 4, resolution: "720p", sampleCount: 1, generateAudio: true }
  });

  assert.throws(
    () => extractVeoVideoOutput({ response: { raiMediaFilteredCount: 1, raiMediaFilteredReasons: ["Safety violation"] } }),
    /RAI.*Safety violation/u
  );
  assert.throws(
    () => extractVeoVideoOutput({ error: { code: 400, message: "bad request" } }),
    /bad request/u
  );

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "veo-worker-err-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const imagePath = path.join(root, "ref.png");
  await fs.writeFile(imagePath, Buffer.from("png"));

  let statusMode = 401;
  const server = http.createServer((req, res) => {
    res.writeHead(statusMode, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { code: statusMode, message: `Vertex error ${statusMode}` } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(server));

  const savedEnv = {
    VERTEX_PROJECT_ID: process.env.VERTEX_PROJECT_ID,
    VERTEX_ACCESS_TOKEN: process.env.VERTEX_ACCESS_TOKEN,
    VEO_VIDEO_ENDPOINT: process.env.VEO_VIDEO_ENDPOINT
  };
  t.after(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  process.env.VERTEX_PROJECT_ID = "p";
  process.env.VERTEX_ACCESS_TOKEN = "tok";
  process.env.VEO_VIDEO_ENDPOINT = `http://127.0.0.1:${server.address().port}/v1/projects/p/locations/us-central1/publishers/google/models/veo-3.1-generate-001:predictLongRunning`;

  const req = {
    taskId: "A01-VEO",
    capability: "all_reference_video_generation",
    outputKey: "preview.A01",
    provider: "Veo",
    model: VEO_DEFAULT_MODEL,
    prompt: "测试",
    inputArtifacts: [{ outputKey: "references.1", path: imagePath, status: "done", mediaType: "image", mimeType: "image/png" }],
    parameters: { aspectRatio: "16:9", durationSeconds: 8, resolution: "720p", generationMode: "all_reference" }
  };

  for (const code of [401, 403, 429]) {
    statusMode = code;
    let err;
    try {
      await executeGenericHttpWorker({ request: req, output: path.join(root, `${code}.mp4`), root });
    } catch (caught) {
      err = caught;
    }
    assert.ok(err);
    const described = describeProviderError({ provider: "Veo", payload: err.message });
    assert.equal(described?.provider, "Veo");
    assert.equal(described?.httpStatus, code);
  }

  delete process.env.VERTEX_ACCESS_TOKEN;
  await assert.rejects(() => generateShotVideo({
    outputRoot: path.join(root, "out"),
    videoProvider: "Veo",
    videoModel: VEO_DEFAULT_MODEL,
    generationMode: "all_reference",
    referenceAssets: [{ mediaType: "image", name: "a.png", dataUrl: "data:image/png;base64,AA==" }],
    shot: { shotId: "A01", durationSeconds: 8, videoPrompt: "测试" }
  }), (error) => error instanceof ShotVideoConfigError && /未配置 Vertex AI OAuth 凭据/u.test(error.message));
});

test("前端 UI：模型设置支持 Google Veo 3.1（Vertex AI），弹窗校验 720p/1080p、3 图、Lite 与 8 秒约束", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  app.state.providers = {
    Veo: {
      configured: true,
      defaultModel: VEO_DEFAULT_MODEL,
      modelIds: [...VEO_VIDEO_MODELS],
      resolutionDefaults: Object.fromEntries(VEO_VIDEO_MODELS.map((m) => [m, { value: "720p", source: "code_default", error: "" }]))
    }
  };
  assert.ok(app.canvasMediaModelOptions("shotVideo").some(row => row.provider === "Veo" && row.model === VEO_DEFAULT_MODEL));
  assert.equal(app.providerAllowedForStage("Veo", "shotVideo"), true);
  assert.equal(app.providerAllowedForStage("Veo", "analysis"), false);

  app.state.modelOverrides = { shotVideo: { provider: "Veo", model: VEO_DEFAULT_MODEL } };
  const resState = app.shotVideoResolutionState();
  assert.deepEqual([...resState.options], ["720p", "1080p"]);
  assert.equal(resState.selected, "720p");
  app.renderShotVideoResolutionControl(resState);
  assert.match(app.elements.shotVideoResolutionHint.textContent, /VERTEX_PROJECT_ID/u);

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
      target: { provider: "Veo", model: VEO_DEFAULT_MODEL },
      writer: { provider: writer.provider, model: writer.model },
      videoPrompt: `${plan.visualDesign.characters[0]?.name || "阿岚"} 站在门前。`
    }
  };
  app.state.shotVideoGeneration.open = true;
  app.state.shotVideoGeneration.shotId = "A01";
  app.state.shotVideoGeneration.includePreviousShotFrames = false;
  app.state.shotVideoGeneration.includeCharacterReferences = false;
  app.state.shotVideoGeneration.includeLocationReferences = false;

  // 1. 超过 3 张图拦截
  app.state.shotVideoGeneration.referenceAssets = Array.from({ length: 4 }, (_, i) => ({
    id: `img-${i}`,
    mediaType: "image",
    name: `ref-${i}.png`,
    dataUrl: `data:image/png;base64,${Buffer.from([i + 1]).toString("base64")}`,
    sizeBytes: 2,
    durationSeconds: 0,
    source: "upload"
  }));
  await app.updateShotVideoGeneratorPreview();
  assert.match(app.elements.shotVideoStatus.textContent, /最多支持 3 张参考图，当前共 4 张/u);
  assert.equal(app.elements.confirmGenerateShotVideo.disabled, true);

  // 2. 1 张图但镜头不是 8 秒时拦截
  app.state.shotVideoGeneration.referenceAssets = app.state.shotVideoGeneration.referenceAssets.slice(0, 1);
  plan.shotPlan[0].durationSeconds = 6;
  await app.updateShotVideoGeneratorPreview();
  assert.match(app.elements.shotVideoStatus.textContent, /必须为 8 秒/u);
  assert.equal(app.elements.confirmGenerateShotVideo.disabled, true);

  // 3. 8 秒 + 1 张图放行，切换 Lite 型号时因带参考图再次拦截
  plan.shotPlan[0].durationSeconds = 8;
  await app.updateShotVideoGeneratorPreview();
  assert.equal(app.elements.confirmGenerateShotVideo.disabled, false);

  app.state.modelOverrides = { shotVideo: { provider: "Veo", model: VEO_LITE_MODEL } };
  app.state.shotVideoPrompts["shotVideoPrompt:V2:A01"].target = { provider: "Veo", model: VEO_LITE_MODEL };
  await app.updateShotVideoGeneratorPreview();
  assert.match(app.elements.shotVideoStatus.textContent, /Lite.*不支持参考图/u);
  assert.equal(app.elements.confirmGenerateShotVideo.disabled, true);
});
