import test from "node:test";
import assert from "node:assert/strict";
import timers from "node:timers/promises";
import { GeminiClient, GEMINI_DEFAULT_MODEL } from "../src/gemini-client.js";
import { ModelCallCoordinator } from "../src/model-call-coordinator.js";
import { runWithDurableTaskContext } from "../src/durable-task-context.js";
import { runWithUsageAccounting } from "../src/token-usage.js";
import { WorkflowService } from "../src/workflow.js";
import { getConfig } from "../src/config.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";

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
      assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash");
      return Response.json({ supportedGenerationMethods: ["generateContent"] });
    }
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse");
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
  ], generationConfig: { responseMimeType: "application/json", maxOutputTokens: 100 } });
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
  for (const key of ["fullStory", "analysis", "characterReference", "animationPlan", "oneSentenceEdit", "referenceRewrite"]) assert.ok(route.stages.has(key), key);
  for (const key of ["directorAgent", "shotVideo", "imageGeneration"]) assert.ok(!route.stages.has(key), key);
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
