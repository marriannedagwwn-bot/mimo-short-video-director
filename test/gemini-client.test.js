import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import timers from "node:timers/promises";
import { GeminiClient, GEMINI_4_MODELS, GEMINI_DEFAULT_MODEL, GEMINI_FILE_API_MAX_BYTES, GEMINI_INLINE_VIDEO_BYTES } from "../src/gemini-client.js";
import { GEMINI_4_STAGE_DEFAULTS, geminiSupportedThinkingLevels, normalizeGeminiThinkingLevel } from "../public/gemini-models.js";
import { ModelCallCoordinator } from "../src/model-call-coordinator.js";
import { runWithDurableTaskContext } from "../src/durable-task-context.js";
import { runWithUsageAccounting } from "../src/token-usage.js";
import { WorkflowService } from "../src/workflow.js";
import { getConfig } from "../src/config.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";

const config = { model: GEMINI_DEFAULT_MODEL, apiKey: "test-key", maxCompletionTokens: 32768 };
const client = new GeminiClient(config);
const data = (value) => "data: " + JSON.stringify(value) + "\n\n";
const result = (text, finishReason) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason }] });

test("Gemini calls Google with server-side credentials, sends image/video parts, separates thought and accounts actual usage", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.headers["x-goog-api-key"], config.apiKey);
    assert(!url.includes(config.apiKey));
    if (!init.method) {
      assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon");
      return Response.json({ supportedGenerationMethods: ["generateContent"] });
    }
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse");
    requests.push(JSON.parse(init.body));
    return new Response(data({ candidates: [{ content: { parts: [{ text: "思考", thought: true }, { text: '{"ok":' }] } }] })
      + data({ ...result("true}", "STOP"), responseId: "gem-response",
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, thoughtsTokenCount: 2, totalTokenCount: 15 } }));
  });
  assert.equal((await client.checkHealth()).modelAvailable, true);
  const modes = [];
  const options = { prompt: "输出 JSON", systemPrompt: "系统", maxCompletionTokens: 100, strictJson: true,
    onResolvedMediaMode: (mode) => modes.push(mode) };
  const { result: value, usage } = await runWithUsageAccounting(() => client.generateJsonWithMedia({
    ...options, frames: [{ dataUrl: "data:image/png;base64,YWJj" }]
  }));
  assert.deepEqual(value, { ok: true });
  assert.equal(usage.totalTokens, 15);
  assert.equal(usage.byModel[0].provider, "Gemini");
  assert.equal(usage.byModel[0].completionTokens, 5);
  assert.deepEqual(requests[0], { systemInstruction: { parts: [{ text: "系统" }] }, contents: [
    { role: "user", parts: [{ inlineData: { mimeType: "image/png", data: "YWJj" } }, { text: "输出 JSON" }] }
  ], generationConfig: { responseMimeType: "application/json", maxOutputTokens: 100, thinkingConfig: { includeThoughts: true } } });
  await client.generateJsonWithMedia({ ...options, video: { dataUrl: "data:video/mp4;base64,YQ==" } });
  assert.deepEqual(requests[1].contents[0].parts[0].inlineData, { mimeType: "video/mp4", data: "YQ==" });
  assert.deepEqual(modes, ["frames", "video"]);
  await assert.rejects(client.generateJsonWithMedia({ ...options, frames: [{ dataUrl: "https://other.invalid/image.png" }] }), { code: "MODEL_MEDIA_INVALID" });
  assert.equal(requests.length, 2);
});

test("Gemini rejects blocked, truncated, malformed and interrupted completions, preserving HTTP errors", async (t) => {
  let response;
  t.mock.method(globalThis, "fetch", async () => response);
  for (const [stream, code] of [
    [data({ promptFeedback: { blockReason: "SAFETY" } }), "MODEL_CONTENT_FILTERED"],
    [data(result("{}", "MAX_TOKENS")), "MODEL_OUTPUT_TRUNCATED"],
    [data(result("{}")), "MODEL_STREAM_INCOMPLETE"],
    ["data: broken\n\n" + data(result("{}", "STOP")), "MODEL_STREAM_INCOMPLETE"]
  ]) {
    response = new Response(stream);
    await assert.rejects(client.generateJson({ prompt: "test" }), { code, provider: "Gemini" });
  }
  response = Response.json({ error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" } }, { status: 429 });
  await assert.rejects(client.requestCompletion({ prompt: "test" }), (e) => e.status === 429 && e.raw.includes("Quota exceeded"));
});

test("Gemini model settings and routing share existing stage restrictions", async () => {
  const app = await loadAppUi();
  app.state.providers = { Gemini: { configured: true, defaultModel: config.model, modelIds: [config.model] } };
  const route = app.modelRoutesForStages(app.MODEL_STAGE_DEFS).find((r) => r.provider === "Gemini");
  for (const key of ["fullStory", "analysis", "characterReference", "animationPlan", "shotVideoPrompt", "oneSentenceEdit", "referenceRewrite"]) assert.ok(route.stages.has(key), key);
  for (const key of ["directorAgent", "shotVideo", "imageGeneration"]) assert.ok(!route.stages.has(key), key);
  assert.ok(route.stages.size > 0);
  const g4Groups = app.modelSeriesGroups("Gemini", "fullStory", [...GEMINI_4_MODELS, "gemini-3.8-flash"]);
  assert.deepEqual(JSON.parse(JSON.stringify(g4Groups.map((group) => group.label))), ["Gemini 4", "Gemini 3.8"]);
  assert.deepEqual([...g4Groups[0].models], ["gemini-4-neon", "gemini-4-hydrogen", "gemini-4-argon", "gemini-4-carbon"]);
  const workflow = new WorkflowService({ clients: { Gemini: client }, stageDefaults: { fullStory: {
    provider: "MiMo", model: "other", maxCompletionTokensByProvider: { Gemini: 8192 }
  } } });
  const override = { modelOverrides: { fullStory: { provider: "Gemini" } } };
  const stage = workflow.resolveStage("fullStory", override);
  assert.equal(stage.client, client);
  assert.equal(stage.model, config.model);
  assert.equal(stage.maxCompletionTokens, 8192);
  assert.throws(() => workflow.resolveStage("directorAgent", { modelOverrides: {directorAgent: {provider: "Gemini"}} }), /关闭思考/);
  assert.equal(getConfig().gemini.enabled, Boolean(process.env.GEMINI_API_KEY?.trim()));
});

test("Gemini retries the same request after 2, 4 and 8 seconds, accepting the first success", async (t) => {
  const waits = [];
  t.mock.method(timers, "setTimeout", async (ms) => { waits.push(ms); });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push([url, init.body, [...waits]]);
    if (requests.length < 4) return new Response("busy", { status: 503 });
    return new Response(data(result('{"answer":95}', "STOP")));
  });
  const answer = await client.generateJsonWithMedia({ prompt: "37 + 58", frames: [{ dataUrl: "data:image/png;base64,YQ==" }] });
  assert.deepEqual(answer, { answer: 95 });
  assert.deepEqual(requests.map((r) => r[2]), [[], [2000], [2000, 4000], [2000, 4000, 8000]]);
  assert.ok(requests.every(([url, body]) => url === requests[0][0] && body === requests[0][1]));
});

test("persistent Gemini 503 returns the final provider error without starting another coordinator retry cycle", async (t) => {
  const waits = [];
  t.mock.method(timers, "setTimeout", async (ms) => { waits.push(ms); });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => new Response("busy-" + (++calls), { status: 503 }));
  await assert.rejects(new ModelCallCoordinator().runJson({
    client, provider: "Gemini", request: { prompt: "test" }, validate: (value) => value
  }), (e) => e.cause?.status === 503 && e.cause.raw === "busy-4" && e.retryable === true);
  assert.equal(calls, 4);
  assert.deepEqual(waits, [2000, 4000, 8000]);
});

test("Gemini stops its backoff when the next response is 429", async (t) => {
  const waits = [];
  t.mock.method(timers, "setTimeout", async (ms) => { waits.push(ms); });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => new Response("unavailable", { status: ++calls === 1 ? 503 : 429 }));
  await assert.rejects(client.requestCompletion({ prompt: "test" }), { status: 429 });
  assert.deepEqual(waits, [2000]);
  assert.equal(calls, 2);
});

test("a Gemini stream reporting 503 retries with fresh output and retains usage from both responses", async (t) => {
  const waits = [];
  t.mock.method(timers, "setTimeout", async (ms) => { waits.push(ms); });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) return new Response(
      data({ ...result("partial output"), usageMetadata: { totalTokenCount: 7 } })
      + data({ error: { code: 503, status: "UNAVAILABLE", message: "busy" } })
    );
    return new Response(data({ ...result('{"ok":true}', "STOP"), usageMetadata: { totalTokenCount: 13 } }));
  });
  const { result: answer, usage } = await runWithUsageAccounting(() => client.generateJson({ prompt: "test", strictJson: true }));
  assert.deepEqual(answer, { ok: true });
  assert.deepEqual(waits, [2000]);
  assert.equal(usage.totalTokens, 20);
});

test("an aborted Gemini backoff preserves the task reason and prevents the next request", async (t) => {
  const control = new AbortController();
  const reason = new Error("任务已终止");
  const realDelay = timers.setTimeout;
  t.mock.method(timers, "setTimeout", (...args) => {
    setImmediate(() => control.abort(reason));
    return realDelay(...args);
  });
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return new Response("busy", { status: 503 }); });
  await assert.rejects(runWithDurableTaskContext({ signal: control.signal },
    () => client.requestCompletion({ prompt: "test" })), (e) => e === reason);
  assert.equal(calls, 1);
});

test("Gemini Files API uploads video in chunks, polls PROCESSING until ACTIVE, sends fileData, and deletes remote file", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-files-api-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const videoBytes = Buffer.from("0123456789abcdefghijKLMNO"); // 25 bytes -> 3 chunks with chunkBytes=10
  const videoPath = path.join(dir, "clip.mp4");
  await fs.writeFile(videoPath, videoBytes);

  const waits = [];
  t.mock.method(timers, "setTimeout", async (ms) => { waits.push(ms); });

  const uploadedChunks = [];
  const calls = [];
  let pollCount = 0;
  const uploadUrl = "https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=session-1";
  const fileName = "files/test-video-1";
  const fileUri = `https://generativelanguage.googleapis.com/v1beta/${fileName}`;

  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    assert.equal(init.headers["x-goog-api-key"], config.apiKey);
    assert.equal(url.includes(config.apiKey), false, "API key must never appear in URL");
    calls.push({ url, method: init.method || "GET", headers: init.headers });
    if (url === "https://generativelanguage.googleapis.com/upload/v1beta/files") {
      assert.equal(init.method, "POST");
      assert.equal(init.headers["x-goog-upload-protocol"], "resumable");
      assert.equal(init.headers["x-goog-upload-command"], "start");
      assert.equal(init.headers["x-goog-upload-header-content-length"], String(videoBytes.length));
      assert.equal(init.headers["x-goog-upload-header-content-type"], "video/mp4");
      assert.deepEqual(JSON.parse(init.body), { file: { display_name: "large-clip.mp4" } });
      return new Response("", { status: 200, headers: { "x-goog-upload-url": uploadUrl } });
    }
    if (url === uploadUrl) {
      uploadedChunks.push({
        offset: Number(init.headers["x-goog-upload-offset"]),
        command: init.headers["x-goog-upload-command"],
        bytes: Buffer.from(init.body)
      });
      if (init.headers["x-goog-upload-command"] === "upload") {
        return new Response("", { status: 200, headers: { "x-goog-upload-status": "active" } });
      }
      return Response.json({ file: { name: fileName, uri: fileUri, mimeType: "video/mp4", state: "PROCESSING" } });
    }
    if (url === fileUri && (!init.method || init.method === "GET")) {
      pollCount += 1;
      return Response.json({ name: fileName, uri: fileUri, mimeType: "video/mp4", state: pollCount < 2 ? "PROCESSING" : "ACTIVE" });
    }
    if (url === "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse") {
      const body = JSON.parse(init.body);
      assert.deepEqual(body.contents[0].parts, [
        { fileData: { mimeType: "video/mp4", fileUri } },
        { text: "分析视频" }
      ]);
      return new Response(data(result('{"ok":true}', "STOP")));
    }
    if (url === fileUri && init.method === "DELETE") {
      return Response.json({});
    }
    assert.fail(`unexpected fetch: ${init.method || "GET"} ${url}`);
  });

  const modes = [];
  const parsed = await client.generateJsonWithMedia({
    prompt: "分析视频",
    strictJson: true,
    video: { filePath: videoPath, mimeType: "video/mp4", displayName: "large-clip.mp4", chunkBytes: 10 },
    onResolvedMediaMode: (mode) => modes.push(mode)
  });

  assert.deepEqual(parsed, { ok: true });
  assert.deepEqual(modes, ["video"]);
  assert.equal(GEMINI_INLINE_VIDEO_BYTES, 12 * 1024 * 1024);
  assert.equal(GEMINI_FILE_API_MAX_BYTES, 2 * 1024 * 1024 * 1024);
  assert.deepEqual(uploadedChunks.map((c) => [c.offset, c.command]), [
    [0, "upload"],
    [10, "upload"],
    [20, "upload, finalize"]
  ]);
  assert.deepEqual(Buffer.concat(uploadedChunks.map((c) => c.bytes)), videoBytes);
  assert.equal(pollCount, 2);
  assert.equal(waits.length, 2);
  assert.equal(calls.filter((c) => c.url === fileUri && c.method === "DELETE").length, 1);
});

test("Gemini Files API always deletes remote file on generation error, FAILED state, or task abort; delete errors do not mask success", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-files-cleanup-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const videoPath = path.join(dir, "clip.mp4");
  await fs.writeFile(videoPath, Buffer.from("synthetic-video-payload"));

  t.mock.method(timers, "setTimeout", async () => {});

  const deleted = [];
  let mode = "gen_429";
  let fileIndex = 0;
  let currentFileUri = "";
  const uploadUrl = "https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=cleanup";

  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if (url === "https://generativelanguage.googleapis.com/upload/v1beta/files") {
      return new Response("", { status: 200, headers: { "x-goog-upload-url": uploadUrl } });
    }
    if (url === uploadUrl) {
      const name = `files/cleanup-${++fileIndex}`;
      currentFileUri = `https://generativelanguage.googleapis.com/v1beta/${name}`;
      return Response.json({
        file: { name, uri: currentFileUri, mimeType: "video/mp4", state: mode === "failed_state" ? "PROCESSING" : "ACTIVE" }
      });
    }
    if (url === currentFileUri && (!init.method || init.method === "GET")) {
      return Response.json({ name: `files/cleanup-${fileIndex}`, uri: currentFileUri, mimeType: "video/mp4", state: "FAILED", error: { message: "bad codec" } });
    }
    if (url.includes(":streamGenerateContent")) {
      if (mode === "gen_429") return Response.json({ error: { message: "quota" } }, { status: 429 });
      if (mode === "abort") {
        assert.ok(init.signal?.aborted || init.signal);
        throw init.signal?.reason || new Error("aborted");
      }
      return new Response(data(result('{"ok":true}', "STOP")));
    }
    if (url === currentFileUri && init.method === "DELETE") {
      deleted.push({ name: `files/cleanup-${fileIndex}`, abortedSignal: Boolean(init.signal?.aborted) });
      if (mode === "delete_fails") return new Response("cleanup error", { status: 500 });
      return Response.json({});
    }
    assert.fail(`unexpected fetch: ${init.method || "GET"} ${url}`);
  });

  mode = "gen_429";
  await assert.rejects(
    client.requestCompletion({ prompt: "test", video: { filePath: videoPath, mimeType: "video/mp4" } }),
    (error) => error.status === 429
  );
  assert.deepEqual(deleted.at(-1), { name: "files/cleanup-1", abortedSignal: false });

  mode = "failed_state";
  await assert.rejects(
    client.requestCompletion({ prompt: "test", video: { filePath: videoPath, mimeType: "video/mp4" } }),
    { code: "MODEL_MEDIA_PROCESSING_FAILED" }
  );
  assert.deepEqual(deleted.at(-1), { name: "files/cleanup-2", abortedSignal: false });

  mode = "abort";
  const controller = new AbortController();
  const abortReason = new Error("任务已取消");
  await assert.rejects(
    runWithDurableTaskContext({ signal: controller.signal }, () =>
      client.withUploadedFile({ filePath: videoPath, mimeType: "video/mp4" }, async () => {
        controller.abort(abortReason);
        throw abortReason;
      })
    ),
    (error) => error === abortReason
  );
  assert.deepEqual(deleted.at(-1), { name: "files/cleanup-3", abortedSignal: false });

  mode = "delete_fails";
  const ok = await client.generateJsonWithMedia({
    prompt: "test",
    strictJson: true,
    video: { filePath: videoPath, mimeType: "video/mp4" }
  });
  assert.deepEqual(ok, { ok: true });
  assert.deepEqual(deleted.at(-1), { name: "files/cleanup-4", abortedSignal: false });
});

test("Gemini Files API rejects untrusted upload URL, fileUri, and fileName before leaking credentials", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-files-guard-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const videoPath = path.join(dir, "clip.mp4");
  await fs.writeFile(videoPath, Buffer.from("video-bytes"));

  let fetchCount = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCount += 1;
    return new Response("", { status: 200, headers: { "x-goog-upload-url": "https://evil.invalid/upload" } });
  });

  await assert.rejects(
    client.requestCompletion({ prompt: "test", video: { fileUri: "https://evil.invalid/v1beta/files/x", mimeType: "video/mp4" } }),
    { code: "MODEL_MEDIA_INVALID" }
  );
  await assert.rejects(client.deleteFile("files/../models/gemini"), { code: "MODEL_MEDIA_INVALID" });
  assert.equal(fetchCount, 0);

  await assert.rejects(
    client.uploadFile({ filePath: videoPath, mimeType: "video/mp4" }),
    { code: "MODEL_MEDIA_INVALID" }
  );
  assert.equal(fetchCount, 1);
});

test("Gemini 4 sends thinkingConfig.thinkingLevel per model and validates model-specific tiers", async (t) => {
  assert.equal(GEMINI_DEFAULT_MODEL, "gemini-4-neon");
  assert.deepEqual([...geminiSupportedThinkingLevels("gemini-4-neon")], ["low", "medium", "high", "xhigh"]);
  assert.deepEqual([...geminiSupportedThinkingLevels("gemini-4-hydrogen")], ["low", "medium", "high", "xhigh"]);
  assert.deepEqual([...geminiSupportedThinkingLevels("gemini-4-argon")], ["low", "medium", "high"]);
  assert.deepEqual([...geminiSupportedThinkingLevels("gemini-4-carbon")], ["low", "medium", "high"]);
  assert.throws(() => normalizeGeminiThinkingLevel("xhigh", { model: "gemini-4-carbon" }), /不支持推理等级 xhigh/);
  assert.throws(() => normalizeGeminiThinkingLevel("minimal", { model: "gemini-4-neon" }), /只能是 low \/ medium \/ high \/ xhigh/);

  const bodies = [];
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    urls.push(url);
    bodies.push(JSON.parse(init.body));
    return new Response(data(result('{"ok":true}', "STOP")));
  });

  const g4Client = new GeminiClient({ model: "gemini-4-neon", apiKey: "test-key", maxCompletionTokens: 65536, thinkingLevel: "high" });
  await g4Client.generateJson({ prompt: "test 1", strictJson: true });
  await g4Client.generateJson({ prompt: "test 2", model: "gemini-4-hydrogen", thinkingLevel: "medium", strictJson: true });
  await g4Client.generateJson({ prompt: "test 3", model: "gemini-4-carbon", strictJson: true });
  await g4Client.generateJson({ prompt: "test 4", model: "gemini-3.8-flash", strictJson: true });

  assert.equal(urls[0], "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse");
  assert.deepEqual(bodies[0].generationConfig.thinkingConfig, { thinkingLevel: "high", includeThoughts: true });
  assert.equal(urls[1], "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse");
  assert.deepEqual(bodies[1].generationConfig.thinkingConfig, { thinkingLevel: "medium", includeThoughts: true });
  assert.equal(urls[2], "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-carbon:streamGenerateContent?alt=sse");
  assert.deepEqual(bodies[2].generationConfig.thinkingConfig, { thinkingLevel: "high", includeThoughts: true });
  assert.equal(urls[3], "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse");
  assert.equal(Object.hasOwn(bodies[3].generationConfig, "thinkingConfig"), false);

  await assert.rejects(
    g4Client.requestCompletion({ prompt: "bad", model: "gemini-4-argon", thinkingLevel: "xhigh" }),
    { code: "MODEL_THINKING_UNSUPPORTED" }
  );
  assert.throws(() => new GeminiClient({ model: "gemini-4-argon", apiKey: "k", thinkingLevel: "xhigh" }), /不支持推理等级 xhigh/);
});

test("WorkflowService preserves per-stage Gemini 4 models and thinkingLevel without overwriting with client.config.model", async () => {
  const g4Client = new GeminiClient({ model: "gemini-4-neon", apiKey: "test-key", maxCompletionTokens: 65536 });
  const mimoClient = { requestCompletion: async () => ({ content: "{}", finishReason: "stop" }) };
  const stageDefaults = Object.fromEntries(
    Object.entries(GEMINI_4_STAGE_DEFAULTS).map(([stage, spec]) => [
      stage,
      { provider: "Gemini", model: spec.model, thinkingLevel: spec.thinkingLevel, maxCompletionTokens: 65536 }
    ])
  );
  stageDefaults.directorAgent = { provider: "MiMo", model: "mimo-v2.5", maxCompletionTokens: 8192 };
  const workflow = new WorkflowService({ clients: { Gemini: g4Client, MiMo: mimoClient }, stageDefaults });

  assert.equal(workflow.resolveStage("analysis").model, "gemini-4-neon");
  assert.equal(workflow.resolveStage("analysis").thinkingLevel, "high");
  assert.equal(workflow.resolveStage("characterReference").model, "gemini-4-hydrogen");
  assert.equal(workflow.resolveStage("characterReference").thinkingLevel, "medium");
  assert.equal(workflow.resolveStage("variants").model, "gemini-4-hydrogen");
  assert.equal(workflow.resolveStage("variants").thinkingLevel, "medium");
  assert.equal(workflow.resolveStage("fullStory").model, "gemini-4-argon");
  assert.equal(workflow.resolveStage("fullStory").thinkingLevel, "high");
  assert.equal(workflow.resolveStage("storyQualityReview").model, "gemini-4-carbon");
  assert.equal(workflow.resolveStage("storyQualityReview").thinkingLevel, "high");
  assert.equal(workflow.resolveStage("storyQualityRepair").model, "gemini-4-hydrogen");
  assert.equal(workflow.resolveStage("storyQualityRepair").thinkingLevel, "medium");
  assert.equal(workflow.resolveStage("oneSentenceEdit").model, "gemini-4-hydrogen");
  assert.equal(workflow.resolveStage("oneSentenceEdit").thinkingLevel, "low");
  assert.equal(workflow.resolveStage("storyPlanner").model, "gemini-4-argon");
  assert.equal(workflow.resolveStage("storyPlanner").thinkingLevel, "medium");
  assert.equal(workflow.resolveStage("storyPlannerReview").model, "gemini-4-argon");
  assert.equal(workflow.resolveStage("storyPlannerReview").thinkingLevel, "medium");
  assert.equal(workflow.resolveStage("animationPlan").model, "gemini-4-neon");
  assert.equal(workflow.resolveStage("animationPlan").thinkingLevel, "high");
  assert.equal(workflow.resolveStage("storyboardEditorial").model, "gemini-4-neon");
  assert.equal(workflow.resolveStage("storyboardEditorial").thinkingLevel, "high");
  assert.equal(workflow.resolveStage("shotVideoPrompt").model, "gemini-4-hydrogen");
  assert.equal(workflow.resolveStage("shotVideoPrompt").thinkingLevel, "medium");
  assert.equal(workflow.resolveStage("shotVideoPromptReview").model, "gemini-4-hydrogen");
  assert.equal(workflow.resolveStage("shotVideoPromptReview").thinkingLevel, "medium");
  assert.equal(workflow.resolveStage("directorAgent").provider, "MiMo");

  // Override provider/model/thinkingLevel validates against target model
  const custom = workflow.resolveStage("shotVideoPrompt", {
    modelOverrides: { shotVideoPrompt: { provider: "Gemini", model: "gemini-4-neon", thinkingLevel: "xhigh" } }
  });
  assert.equal(custom.model, "gemini-4-neon");
  assert.equal(custom.thinkingLevel, "xhigh");
  assert.throws(() => workflow.resolveStage("fullStory", {
    modelOverrides: { fullStory: { provider: "Gemini", model: "gemini-4-carbon", thinkingLevel: "xhigh" } }
  }), /不支持推理等级 xhigh/);
});

test("UI model settings render Gemini 4 series, thinkingLevel selector, and independent shotVideoPrompt stage", async () => {
  const writes = new Map();
  const app = await loadAppUi({ sessionStorage: { setItem: (key, value) => writes.set(key, JSON.parse(value)) } });
  app.state.providers = {
    Gemini: { configured: true, defaultModel: "gemini-4-neon", modelIds: [...GEMINI_4_MODELS] },
    MiMo: { configured: true, defaultModel: "mimo-v2.5", modelIds: [] }
  };
  app.state.modelStages = {
    ...Object.fromEntries(Object.entries(GEMINI_4_STAGE_DEFAULTS).map(([stage, spec]) => [
      stage,
      { provider: "Gemini", model: spec.model, thinkingLevel: spec.thinkingLevel }
    ])),
    directorAgent: { provider: "MiMo", model: "mimo-v2.5" }
  };
  app.openModelSettings();
  const html = app.elements.modelStageList.innerHTML;
  assert.match(html, /data-model-stage="shotVideoPrompt"/);
  assert.match(html, /data-model-stage="shotVideoPromptReview"/);
  assert.match(html, /data-model-stage="storyboardEditorial"/);
  assert.match(html, /data-model-stage="storyPlannerReview"/);
  assert.match(html, /data-model-thinking="fullStory" aria-label="完整剧情推理等级"/);
  assert.match(html, /<option value="high" selected>High<\/option>/);
  assert.match(html, /data-model-thinking="storyQualityReview"[\s\S]*?<option value="high" selected>High<\/option>/);
  assert.doesNotMatch(html.match(/data-model-stage="storyQualityReview"[\s\S]*?<\/select>\s*<\/div>\s*<\/div>/)[0], /value="xhigh"/);

  // Saving an override for shotVideoPrompt thinkingLevel preserves provider & model and persists thinkingLevel
  const rowMock = {
    querySelector: (selector) => {
      if (selector === "[data-model-provider]") return { value: "Gemini" };
      if (selector === "[data-model-name]") return { value: "gemini-4-hydrogen" };
      if (selector === "[data-model-thinking]") return { value: "high" };
      return null;
    }
  };
  app.elements.modelStageList.querySelector = (selector) => (selector === '[data-model-stage="shotVideoPrompt"]' ? rowMock : null);
  await app.saveModelRows(app.MODEL_STAGE_DEFS.filter((stage) => stage.key === "shotVideoPrompt"), "已应用");
  assert.deepEqual(writes.get("directorModelOverrides"), {
    shotVideoPrompt: { provider: "Gemini", model: "gemini-4-hydrogen", thinkingLevel: "high" }
  });
});

test("Server /api/health wires DEFAULT_LLM_PROVIDER=Gemini to the planned Gemini 4 stage defaults", async (t) => {
  const runtime = await createStoryboardRuntime({
    env: {
      DEFAULT_LLM_PROVIDER: "Gemini",
      GEMINI_API_KEY: "test-gemini-key",
      MIMO_BASE_URL: "http://127.0.0.1:1/v1",
      QWEN_BASE_URL: "",
      QWEN_API_KEY: ""
    }
  });
  t.after(runtime.close);

  const health = await (await fetch(`${runtime.base}/api/health`)).json();
  assert.equal(health.baseProvider, "Gemini");
  assert.equal(health.analysisProvider, "Gemini");
  assert.equal(health.storyProvider, "Gemini");
  assert.equal(health.animationProvider, "Gemini");
  assert.equal(health.providers.Gemini.defaultModel, "gemini-4-neon");
  for (const [stage, spec] of Object.entries(GEMINI_4_STAGE_DEFAULTS)) {
    if (stage === "storyPlanner") continue;
    assert.equal(health.modelStages[stage].provider, "Gemini", stage);
    assert.equal(health.modelStages[stage].model, spec.model, stage);
    assert.equal(health.modelStages[stage].thinkingLevel, spec.thinkingLevel, stage);
  }
  assert.equal(health.modelStages.storyPlanner.provider, "DirectorV7");
  assert.equal(health.modelStages.storyPlanner.model, "qwen4-director-v7-gemini4-hybrid");
  assert.equal(health.modelStages.directorAgent.provider, "MiMo");
});

test("Gemini 4 streaming thought parts report reasoningChars heartbeat without polluting JSON output", async (t) => {
  const heartbeats = [];
  let fakeNow = 20_000;
  t.mock.method(Date, "now", () => fakeNow);
  let step = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body);
    assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: "high", includeThoughts: true });
    const enc = new TextEncoder();
    const chunks = [
      enc.encode(data({ candidates: [{ content: { parts: [{ text: "正在推理分镜节奏", thought: true }] } }] })),
      enc.encode(data({ ...result('{"shots":[1,2]}', "STOP") }))
    ];
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(chunks[0]);
        controller.enqueue(chunks[1]);
        controller.close();
      }
    });
    return new Response(stream);
  });

  const g4Client = new GeminiClient({ model: "gemini-4-neon", apiKey: "test-key", maxCompletionTokens: 65536, thinkingLevel: "high" });
  const parsed = await runWithDurableTaskContext({ heartbeat: (p) => { heartbeats.push(p); fakeNow += 11_000; } }, () =>
    g4Client.generateJson({ prompt: "设计分镜", strictJson: true })
  );
  assert.deepEqual(parsed, { shots: [1, 2] });
  assert.ok(heartbeats.some((h) => h.reasoningChars > 0 && h.streamedChars === 0));
  assert.ok(heartbeats.some((h) => h.streamedChars > 0));
});

test("显式缓存保存原视频与系统指令，聊天只发动态输入，已失效的缓存直接回用云端文件", async t => {
  const video = { label: "视频 1", fileUri: "https://generativelanguage.googleapis.com/v1beta/files/clip", mimeType: "video/mp4" };
  const image = { label: "图 1", dataUrl: "data:image/png;base64,YQ==" };
  const model = "gemini-3.8-flash", name = "cachedContents/abc123";
  const requests = [];
  let expired = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("/cachedContents")) {
      const creation = JSON.parse(init.body);
      assert.equal(creation.model, "models/" + model);
      assert.deepEqual(creation.systemInstruction.parts, [{ text: "系统" }]);
      assert.deepEqual(creation.contents[0].parts, [{ text: video.label }, { fileData: { fileUri: video.fileUri, mimeType: video.mimeType } }]);
      return Response.json({ name });
    }
    const request = JSON.parse(init.body);
    requests.push(request);
    if (expired && request.cachedContent) return Response.json({ error: { message: "CachedContent not found" } }, { status: 404 });
    return new Response(data({ ...result("{}", "STOP"), usageMetadata: {
      promptTokenCount: 9200, candidatesTokenCount: 60, totalTokenCount: 9260,
      ...(request.cachedContent ? { cachedContentTokenCount: 9100 } : {})
    } }));
  });
  const cached = await client.createCachedContent({ videos: [video], systemPrompt: "系统", model, ttlSeconds: 1800 });
  const options = { frames: [video, image], systemPrompt: "系统", cachedContent: cached.name, model, prompt: "问题" };
  const { usage } = await runWithUsageAccounting(() => client.requestCompletion(options));
  assert.equal(usage.cachedTokens, 9100);
  assert.equal(usage.totalTokens, 9260);
  assert.equal(requests[0].systemInstruction, undefined);
  assert.deepEqual(requests[0].contents[0].parts, [{ text: "图 1" }, { inlineData: { mimeType: "image/png", data: "YQ==" } }, { text: "问题" }]);
  expired = true;
  let cleared = 0;
  await client.requestCompletion({ ...options, onCacheMissing: () => { cleared++; } });
  assert.equal(cleared, 1);
  assert.equal(requests[2].cachedContent, undefined);
  assert.equal(requests[2].contents[0].parts[1].fileData.fileUri, video.fileUri);
});

test("Gemini googleSearch 按需开启并跨 SSE 分块汇总 groundingMetadata，未开启时不发 tools", async t => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    const sse = [
      data({
        candidates: [{
          content: { parts: [{ text: "{\"subject\":\"寿来\"," }] },
          groundingMetadata: {
            webSearchQueries: ["寿来 梗 出处"],
            groundingChunks: [{ web: { uri: "https://example.com/shoulai", title: "寿来出处词条" } }]
          }
        }]
      }),
      data({
        candidates: [{
          content: { parts: [{ text: "\"origin\":\"出处\"}" }] },
          finishReason: "STOP",
          groundingMetadata: {
            webSearchQueries: ["寿来 谐音 变体"],
            groundingChunks: [
              { web: { uri: "https://example.com/shoulai", title: "寿来出处词条" } },
              { web: { uri: "https://example.com/variant", title: "二创变体合集" } }
            ]
          }
        }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 }
      })
    ].join("");
    return new Response(sse);
  });

  const g4 = new GeminiClient({ model: "gemini-4-argon", apiKey: "test-key", maxCompletionTokens: 16384, thinkingLevel: "medium" });
  let captured = null;
  const withSearch = await g4.requestCompletion({
    prompt: "查梗：寿来",
    googleSearch: true,
    onGrounding: (info) => { captured = info; }
  });
  assert.deepEqual(bodies[0].tools, [{ googleSearch: {} }]);
  assert.deepEqual(withSearch.grounding, {
    webSearchQueries: ["寿来 梗 出处", "寿来 谐音 变体"],
    sources: [
      { title: "寿来出处词条", uri: "https://example.com/shoulai" },
      { title: "二创变体合集", uri: "https://example.com/variant" }
    ]
  });
  assert.deepEqual(captured, withSearch.grounding);

  const withoutSearch = await g4.requestCompletion({ prompt: "普通请求" });
  assert.equal(bodies[1].tools, undefined);
  assert.ok(withoutSearch.content.includes("寿来"));
});
