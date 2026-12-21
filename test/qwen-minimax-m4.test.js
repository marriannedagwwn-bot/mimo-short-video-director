import test from "node:test";
import assert from "node:assert/strict";
import { buildQwenRequestBody, modelAcceptsTemperature, QwenClient } from "../src/qwen-client.js";
import { describeProviderError } from "../src/provider-error-codes.js";
import { serializeServerError } from "../src/server-error.js";
import { providerErrorText } from "../public/compiler-observability.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";
import { createStoryEntryRuntime } from "./helpers/story-entry-runtime.js";
import { sseResponse } from "./helpers/sse-response.js";

const model = "MiniMax/MiniMax-M4";
const config = { model, baseUrl: "https://fixture.invalid", enableThinking: true, jsonMode: true, maxCompletionTokens: 65536 };
const inactive = "The product is not activated, please confirm that you have activated products and try again after activation.";

test("百炼 M4 未开通的真实 400 回执保留原文、请求号和开通指引，不换抽帧重发", async (t) => {
  const raw = JSON.stringify({ error: { code: "InvalidParameter", message: inactive }, request_id: "id-m4" });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(raw, { status: 400 }));
  const client = new QwenClient({ ...config, model: "qwen3.7-plus", mediaMode: "auto" });
  await assert.rejects(client.generateJsonWithMedia({
    model, prompt: "分析", video: { dataUrl: "video" }, frames: [{ dataUrl: "frame" }]
  }), (error) => {
    assert.equal(error.raw, raw);
    const { providerError } = serializeServerError(error).body;
    assert.equal(providerError.code, "InvalidParameter");
    assert.equal(providerError.httpStatus, 400);
    assert.equal(providerError.requestId, "id-m4");
    assert.equal(providerError.retryable, false);
    const text = providerErrorText(providerError);
    assert.match(text, /服务未开通.*模型广场/u);
    assert.ok(text.endsWith(inactive));
    return true;
  });
  assert.equal(fetch.mock.callCount(), 1);
  const describe = (code, message) => describeProviderError({ provider: "Qwen", httpStatus: 400, payload: { code, message } });
  assert.equal(describe("InvalidParameter", "temperature is invalid").title, "请求参数不合法");
  assert.match(describe("invalid_parameter_error", inactive).title, /服务未开通/u);
});

test("M4 使用原阶段预算，缺少 JSON 要求才补充，始终思考，其他型号参数独立", async (t) => {
  const input = { prompt: "整理角色表" };
  const body = buildQwenRequestBody(config, input, { systemPrompt: "你是导演", maxCompletionTokens: 1234 });
  assert.equal(body.max_completion_tokens, 1234);
  assert.equal(modelAcceptsTemperature(model), false);
  for (const key of ["temperature", "top_p", "enable_thinking", "max_tokens"]) assert.ok(!(key in body), key);
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.match(body.messages[0].content, /JSON/u);
  assert.equal(body.messages[1].content, input.prompt);
  assert.equal(buildQwenRequestBody(config, { prompt: "给出 json" }, { systemPrompt: "原文" }).messages[0].content, "原文");
  const plain = buildQwenRequestBody({ ...config, jsonMode: false }, input, { systemPrompt: "原文" });
  assert.equal(plain.messages[0].content, "原文");
  assert.ok(!("response_format" in plain));
  assert.throws(() => buildQwenRequestBody(config, input, { thinking: "disabled" }),
    { code: "MODEL_THINKING_UNSUPPORTED", provider: "Qwen" });
  const other = buildQwenRequestBody(config, input, { model: "MiniMax/MiniMax-M3", systemPrompt: "原文" });
  assert.equal(other.temperature, 0.3);
  assert.equal(other.max_tokens, 65536);
  assert.equal(other.enable_thinking, true);
  assert.equal(other.messages[0].content, "原文");
  t.mock.method(globalThis, "fetch", async () => sseResponse({ reasoningContent: "思考", content: '{"ok":true}' }));
  assert.deepEqual(await new QwenClient(config).generateJson({ ...input, strictJson: true }), { ok: true });
});

test("M4 图片和视频使用兼容格式，保留帧顺序及标签", () => {
  const frames = ["a", "b", "c", "d"].map((dataUrl) => ({ dataUrl }));
  const content = (data) => buildQwenRequestBody({ ...config, minPixels: 64, videoFps: 3 },
    { ...data, prompt: "描述" }).messages[1].content.slice(0, -1);
  assert.deepEqual(content({ frames }), frames.map(({ dataUrl }) => ({ type: "image_url", image_url: { url: dataUrl } })));
  assert.deepEqual(content({ frames: [{ dataUrl: "a", label: "第一帧" }] }),
    [{ type: "text", text: "第一帧" }, { type: "image_url", image_url: { url: "a" } }]);
  assert.deepEqual(content({ video: { dataUrl: "v" }, useVideo: true }), [{ type: "video_url", video_url: { url: "v" }, fps: 3 }]);
});

test("模型设置在 Qwen 文本和视觉环节列出 M4，排除强制关闭思考的导演助手", async () => {
  const app = await loadAppUi();
  assert.equal(app.modelOptionsForStage("fullStory", "Qwen")[0], "qwen3.7-max");
  for (const stage of ["analysis", "fullStory", "characterReference"]) {
    assert.ok(app.modelOptionsForStage(stage, "Qwen").includes(model));
  }
  assert.ok(!app.modelOptionsForStage("directorAgent", "Qwen", model).includes(model));
});

test("HTTP 剧情入口只替换完整剧情模型，拆场与角色表均走 M4，原文不变", async (t) => {
  const runtime = await createStoryEntryRuntime();
  t.after(runtime.close);
  const { api, wait, requests, creatorProfile, storySource } = runtime;
  const { production } = await api("/api/production/run/story/start", { metadata: { creatorProfile }, storySource });
  const run = { projectId: production.projectId, runId: production.runId };
  const { task } = await api("/api/tasks/create", { ...run, kind: "storyPipeline", input: {
    creatorProfile, targetDurationSeconds: 60, modelOverrides: { fullStory: { provider: "Qwen", model } }
  } });
  const result = await wait(task, run);
  assert.equal(result.status, "completed", JSON.stringify(result.error));
  assert.deepEqual(requests.map((row) => row.model), [result.modelSnapshot.visualGuardrails.model, model, model]);
  for (const row of requests.slice(1)) {
    assert.equal(row.max_completion_tokens, result.modelSnapshot.fullStory.maxCompletionTokens);
    assert.ok(!("temperature" in row));
  }
  const state = await api("/api/production/run/load", { ...run, includeContent: true });
  assert.equal(state.latestArtifacts.storySource.content.storyText, storySource.storyText);
  assert.deepEqual(state.latestArtifacts["fullStory:V1"].content, runtime.fullStory);
});
