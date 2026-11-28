import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { executeGenericHttpWorker } from "../workers/generic-http-worker.mjs";
import { buildLocalH3Workflow, findLocalH3VideoOutput, loadLocalH3Workflow } from "../workers/local-h3-comfyui.mjs";
import { LOCAL_H3_MODEL_PRESETS, LOCAL_H3_VIDEO_MODELS } from "../public/local-h3-models.js";
import { describeProviderError } from "../src/provider-error-codes.js";
import { generateShotVideo, ShotVideoProviderError } from "../src/shot-video-generator.js";
import {
  isShotVideoModelAllowed,
  normalizeShotVideoProvider,
  shotVideoDefaultSetting,
  shotVideoProviderCatalog,
  shotVideoRuntimeConfig
} from "../src/shot-video-providers.js";
import { localH3FrameSize, shotVideoResolutionOptions } from "../public/shot-video-resolutions.js";
import { shotPromptTarget } from "../public/storyboard-plan.js";

// 本地 H3（2026-10-25）：先调 MiniMax 托管的 Context-IR 改写提示词，再交给自己显卡上的 ComfyUI 出片。
// 这里用两个本地假服务（假 Context-IR、假 ComfyUI）把 worker 从头走到尾，并锁住几条失败路径都明确报错。

const MODEL = "minimax_h3_ref2va_pruned_int8_convrot";
const TURBO = "minimax_h3_ref2va_pruned_int8_convrot_turbo8";
const COMFY_V11 = "minimax_h3_ref2va_pruned_int8_convrot_lightx2v_v11_8step";
const NATIVE_V11 = "minimax_h3_ref2va_bf16_lightx2v_native_v11_8step";
const UNET_FILE = "minimax_h3_ref2va_pruned_int8_convrot.safetensors";
const LORA_FILE = "minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors";
const EXPANDED_PROMPT = "subject_definitions:\n<Subject 1> is the girl in <Picture 1>.\n\nsummary:\nA rainy courtyard.";
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const closeServer = (server) => new Promise((resolve) => server.close(() => resolve()));

async function listen(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => closeServer(server));
  return `http://127.0.0.1:${server.address().port}`;
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function sendJson(response, value, status = 200) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

// 假 Context-IR：记下提交的请求体与鉴权头；轮询第一次返回处理中，第二次按 outcome 给结果。
async function fakeContextIr(t, { outcome = "success" } = {}) {
  const calls = { posted: [], authorization: [], polls: 0 };
  const base = await listen(t, async (request, response) => {
    if (request.method === "POST" && request.url === "/v2/h3_context_ir") {
      calls.posted.push(JSON.parse((await readBody(request)).toString("utf8")));
      calls.authorization.push(request.headers.authorization);
      return sendJson(response, { task_id: "ctx-1" });
    }
    if (request.method === "GET" && request.url === "/v2/query/video_generation/ctx-1") {
      calls.polls += 1;
      if (calls.polls === 1) return sendJson(response, { task: { id: "ctx-1", status: "processing" } });
      if (outcome === "failed") {
        return sendJson(response, { task: { id: "ctx-1", status: "failed", error: { code: "1027", message: "output video is sensitive" } } });
      }
      return sendJson(response, {
        task: { id: "ctx-1", status: "succeeded", task_type: "h3_context_ir", content: { prompt: EXPANDED_PROMPT }, usage: { total_tokens: 42902, prompt_tokens: 37860, completion_tokens: 5042 } }
      });
    }
    sendJson(response, { error: "not found" }, 404);
  });
  return { calls, base };
}

// 假 ComfyUI：上传、提交、查历史、下载。outcome 控制提交被拒或执行失败。
async function fakeComfyUi(t, { outcome = "success", outputs, unets = [UNET_FILE], loras = [LORA_FILE] } = {}) {
  const calls = { uploads: [], workflows: [], historyPolls: 0, views: [], objectInfo: [] };
  const base = await listen(t, async (request, response) => {
    const url = new URL(request.url, "http://fake");
    if (request.method === "GET" && url.pathname === "/object_info/UNETLoader") {
      calls.objectInfo.push("UNETLoader");
      return sendJson(response, { UNETLoader: { input: { required: { unet_name: [unets], weight_dtype: [["default"]] } } } });
    }
    if (request.method === "GET" && url.pathname === "/object_info/LoraLoaderModelOnly") {
      calls.objectInfo.push("LoraLoaderModelOnly");
      return sendJson(response, { LoraLoaderModelOnly: { input: { required: { model: ["MODEL"], lora_name: ["COMBO", { options: loras }] } } } });
    }
    if (request.method === "POST" && url.pathname === "/upload/image") {
      const body = await readBody(request);
      const form = await new Response(body, { headers: { "content-type": request.headers["content-type"] } }).formData();
      const file = form.get("image");
      calls.uploads.push({ filename: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()).toString("utf8"), subfolder: form.get("subfolder") });
      return sendJson(response, { name: file.name, subfolder: form.get("subfolder"), type: "input" });
    }
    if (request.method === "POST" && url.pathname === "/prompt") {
      const body = JSON.parse((await readBody(request)).toString("utf8"));
      calls.workflows.push(body.prompt);
      if (outcome === "rejected") {
        return sendJson(response, { error: { type: "prompt_outputs_failed_validation", message: "Prompt outputs failed validation" }, node_errors: { 127: { errors: [{ message: "Value not in list" }] } } }, 400);
      }
      return sendJson(response, { prompt_id: "p-1", number: 1, node_errors: {} });
    }
    if (request.method === "GET" && url.pathname === "/history/p-1") {
      calls.historyPolls += 1;
      if (calls.historyPolls === 1) return sendJson(response, {});
      if (outcome === "execution_error") {
        return sendJson(response, { "p-1": { status: { status_str: "error", completed: false, messages: [["execution_error", { node_type: "MiniMaxH3ReferenceToVideo", exception_message: "CUDA out of memory" }]] }, outputs: {} } });
      }
      return sendJson(response, { "p-1": {
        status: { status_str: "success", completed: true, messages: [] },
        outputs: outputs || { 92: { images: [{ filename: "shot_00001_.mp4", subfolder: "mimo-local-h3/x", type: "output" }], animated: [true] } }
      } });
    }
    if (request.method === "GET" && url.pathname === "/view") {
      calls.views.push(Object.fromEntries(url.searchParams));
      response.writeHead(200, { "content-type": "video/mp4" });
      return response.end("local h3 video bytes");
    }
    sendJson(response, { error: "not found" }, 404);
  });
  return { calls, base };
}

async function workspace(t, label) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `local-h3-${label}-`));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const character = path.join(root, "character.png");
  const frame = path.join(root, "frame.jpg");
  const voice = path.join(root, "voice.mp3");
  await Promise.all([fs.writeFile(character, "character bytes"), fs.writeFile(frame, "frame bytes"), fs.writeFile(voice, "voice bytes")]);
  return { root, character, frame, voice };
}

async function writeConfig(root, { comfyBase, contextIrBase, ...extra }) {
  const configPath = path.join(root, "local-h3.json");
  await fs.writeFile(configPath, JSON.stringify({
    endpoint: comfyBase,
    apiKey: "minimax-test-key",
    contextIrEndpoint: `${contextIrBase}/v2/h3_context_ir`,
    contextIrPollTemplate: `${contextIrBase}/v2/query/video_generation/{taskId}`,
    contextIrPollIntervalMs: 5,
    pollIntervalMs: 5,
    contextIrTimeoutMs: 5000,
    comfyPollTimeoutMs: 5000,
    ...extra
  }));
  return configPath;
}

function localH3Request(files, overrides = {}) {
  return {
    taskId: "A04-VIDEO-PREVIEW",
    capability: "all_reference_video_generation",
    outputKey: "preview.A04",
    provider: "LocalH3",
    model: MODEL,
    prompt: "本次提供的参考素材：参考图1 是「咕嘎」的角色参考图。\n大雨中的院子。",
    inputArtifacts: [
      { path: files.character, mediaType: "image", role: "reference_image" },
      { path: files.frame, mediaType: "image", role: "reference_image" },
      { path: files.voice, mediaType: "audio", role: "reference_audio" }
    ],
    parameters: { durationSeconds: 5, aspectRatio: "9:16" },
    ...overrides
  };
}

test("供应商清单里有本地 H3：只有显式选择才用它，模型与分辨率各自一份", () => {
  assert.equal(normalizeShotVideoProvider("LocalH3"), "LocalH3");
  assert.equal(normalizeShotVideoProvider("local-h3"), "LocalH3");
  assert.equal(normalizeShotVideoProvider("h3"), "MiniMax", "「h3」仍指云端 MiniMax H3");
  assert.equal(isShotVideoModelAllowed("LocalH3", MODEL), true);
  assert.equal(isShotVideoModelAllowed("LocalH3", "MiniMax-H3"), false);
  assert.equal(isShotVideoModelAllowed("MiniMax", MODEL), false);
  // 两档（2026-10-26）：第一项是默认档 20 步；表外的型号不收。
  assert.deepEqual(LOCAL_H3_VIDEO_MODELS, [MODEL, TURBO, COMFY_V11, NATIVE_V11]);
  assert.equal(isShotVideoModelAllowed("LocalH3", TURBO), true);
  assert.equal(isShotVideoModelAllowed("LocalH3", "minimax_h3_ref2va_pruned_int8_convrot_turbo4"), false);
  assert.deepEqual(shotVideoResolutionOptions("LocalH3", TURBO), ["768P"]);
  assert.deepEqual(shotVideoDefaultSetting({ SHOT_VIDEO_PROVIDER: "LocalH3", LOCAL_H3_VIDEO_MODEL: TURBO }), { provider: "LocalH3", model: TURBO });
  // 配了本地 H3 的地址也不会悄悄变成默认供应商：它要靠 SSH 隧道。
  assert.equal(shotVideoDefaultSetting({ LOCAL_H3_COMFYUI_URL: "http://127.0.0.1:8188" }).provider, "Seedance");
  assert.deepEqual(shotVideoDefaultSetting({ SHOT_VIDEO_PROVIDER: "LocalH3" }), { provider: "LocalH3", model: MODEL });
  assert.deepEqual(shotVideoResolutionOptions("LocalH3", MODEL), ["768P"]);
  assert.deepEqual(localH3FrameSize("768P", "16:9"), { width: 1344, height: 768 });
  assert.deepEqual(localH3FrameSize("768P", "9:16"), { width: 768, height: 1344 });
  assert.equal(localH3FrameSize("2K", "16:9"), null);

  const runtime = shotVideoRuntimeConfig("LocalH3", { LOCAL_H3_COMFYUI_URL: "http://127.0.0.1:8188", MINIMAX_API_KEY: "k", MINIMAX_VIDEO_ENDPOINT: "https://api.minimax.io/v2/video_generation" });
  assert.equal(runtime.endpoint, "http://127.0.0.1:8188");
  assert.equal(runtime.apiKey, "k", "Context-IR 用 MiniMax 的 Key");
  assert.equal(runtime.contextIrEndpoint, "https://api.minimax.io/v2/h3_context_ir", "Context-IR 跟着 MiniMax 配置的区域走");
  assert.equal(Number(runtime.pollTimeoutMs), 40 * 60 * 1000, "看门狗时长 = Context-IR 10 分钟 + 出片 30 分钟");
  assert.throws(() => shotVideoRuntimeConfig("LocalH3", { LOCAL_H3_POLL_TIMEOUT_MS: "abc" }), /正整数毫秒/u);

  const catalog = shotVideoProviderCatalog({ LOCAL_H3_COMFYUI_URL: "http://127.0.0.1:8188", MINIMAX_API_KEY: "k" });
  assert.equal(catalog.LocalH3.configured, true, "地址与 MiniMax Key 都有才算配置齐全");
  assert.deepEqual(catalog.LocalH3.resolutionDefaults[MODEL], { value: "768P", source: "code_default", error: "" });
  assert.deepEqual(catalog.LocalH3.modelIds, [MODEL, TURBO, COMFY_V11, NATIVE_V11]);
  assert.equal(catalog.LocalH3.defaultModel, MODEL);
  assert.deepEqual(catalog.LocalH3.resolutionDefaults[TURBO], { value: "768P", source: "code_default", error: "" });
  assert.equal(shotVideoProviderCatalog({ LOCAL_H3_COMFYUI_URL: "http://127.0.0.1:8188" }).LocalH3.configured, false);
});

test("本地 H3 与云端 H3 共用单镜提示词：写提示词的目标统一记成云端 H3", () => {
  assert.deepEqual(shotPromptTarget({ provider: "LocalH3", model: MODEL }), { provider: "MiniMax", model: "MiniMax-H3" });
  assert.deepEqual(shotPromptTarget({ provider: "LocalH3", model: TURBO }), { provider: "MiniMax", model: "MiniMax-H3" }, "两档之间切换不重写提示词");
  assert.deepEqual(shotPromptTarget({ provider: "MiniMax", model: "MiniMax-H3" }), { provider: "MiniMax", model: "MiniMax-H3" });
  assert.deepEqual(shotPromptTarget({ provider: "Seedance", model: "doubao-seedance-2-0-260128" }), { provider: "Seedance", model: "doubao-seedance-2-0-260128" });
});

test("工作流从仓库里那一份模板拼出：参考图与音频按顺序接上，模型、宽高、时长、种子都写进去", async () => {
  const { workflow: template, sha256: digest } = await loadLocalH3Workflow();
  assert.match(digest, /^[0-9a-f]{64}$/u);
  // 模板本身不带加速 LoRA 分支、按百万像素推算尺寸的节点与示例图片。
  const types = Object.values(template).map((node) => node.class_type);
  for (const removed of ["LoraLoaderModelOnly", "ComfySwitchNode", "ResolutionSelector", "LoadImage", "PrimitiveStringMultiline"]) {
    assert.equal(types.includes(removed), false, removed);
  }
  const workflow = buildLocalH3Workflow(template, {
    preset: LOCAL_H3_MODEL_PRESETS[MODEL], prompt: EXPANDED_PROMPT, width: 768, height: 1344, durationSeconds: 7, seed: 123,
    images: ["sub/ref-01.png", "sub/ref-02.jpg"], audios: ["sub/ref-03.mp3"], filenamePrefix: "mimo-local-h3/A04-x/shot"
  });
  const find = (type) => Object.entries(workflow).filter(([, node]) => node.class_type === type);
  const [[, reference]] = find("MiniMaxH3ReferenceToVideo");
  assert.equal(reference.inputs.prompt, EXPANDED_PROMPT);
  assert.equal(reference.inputs.width, 768);
  assert.equal(reference.inputs.height, 1344);
  assert.equal(workflow[reference.inputs["ref_images.ref_image_0"][0]].inputs.image, "sub/ref-01.png");
  assert.equal(workflow[reference.inputs["ref_images.ref_image_1"][0]].inputs.image, "sub/ref-02.jpg");
  assert.equal(workflow[reference.inputs["ref_audios.ref_audio_0"][0]].class_type, "LoadAudio");
  assert.equal(workflow[reference.inputs["ref_audios.ref_audio_0"][0]].inputs.audio, "sub/ref-03.mp3");
  assert.equal(find("UNETLoader")[0][1].inputs.unet_name, `${MODEL}.safetensors`);
  assert.equal(find("PrimitiveFloat")[0][1].inputs.value, 7);
  assert.equal(find("RandomNoise")[0][1].inputs.noise_seed, 123);
  assert.equal(find("SaveVideo")[0][1].inputs.filename_prefix, "mimo-local-h3/A04-x/shot");
  assert.equal(template["136"].inputs.prompt, "", "不改模板对象本身");

  // 模板对不上就报错，不猜。
  const broken = structuredClone(template);
  delete broken["127"];
  assert.throws(() => buildLocalH3Workflow(broken, { preset: LOCAL_H3_MODEL_PRESETS[MODEL], prompt: "p", width: 1344, height: 768, durationSeconds: 5, seed: 1, images: ["a.png"] }), /UNETLoader 节点应当恰好 1 个/u);
  assert.throws(() => buildLocalH3Workflow(template, { preset: LOCAL_H3_MODEL_PRESETS[MODEL], prompt: "p", width: 1344, height: 768, durationSeconds: 3, seed: 1, images: ["a.png"] }), /4–15 秒整数/u);
  assert.throws(() => buildLocalH3Workflow(template, { preset: LOCAL_H3_MODEL_PRESETS[MODEL], prompt: "p", width: 1344, height: 768, durationSeconds: 5, seed: 1, images: [] }), /至少需要一张参考图/u);
});

test("在 SaveVideo 节点的输出里找唯一的 mp4，不假定字段名", () => {
  assert.deepEqual(findLocalH3VideoOutput({ outputs: { 92: { videos: [{ filename: "a.mp4", subfolder: "s", type: "output" }] } } }, "92"), { filename: "a.mp4", subfolder: "s", type: "output" });
  assert.throws(() => findLocalH3VideoOutput({ outputs: { 92: { images: [{ filename: "a.png" }] } } }, "92"), /没有 mp4/u);
  assert.throws(() => findLocalH3VideoOutput({ outputs: { 92: { images: [{ filename: "a.mp4" }, { filename: "b.mp4" }] } } }, "92"), /有 2 个 mp4/u);
});

test("档位：20 步档拼出的工作流与加档位之前逐字节相同；8 步档照官方接法加 LoRA，只改 BasicGuider 与步数", async () => {
  const { workflow: template } = await loadLocalH3Workflow();
  const args = {
    prompt: "扩写稿", width: 768, height: 1344, durationSeconds: 7, seed: 123,
    images: ["sub/ref-01.png", "sub/ref-02.jpg"], audios: ["sub/ref-03.mp3"], filenamePrefix: "mimo-local-h3/A04-x/shot"
  };
  const native = shotVideoRuntimeConfig("LocalH3", { LOCAL_H3_LIGHTX2V_URL: "http://localhost:19000" }, NATIVE_V11);
  assert.equal(native.endpoint, "http://localhost:19000");
  const v11 = buildLocalH3Workflow(template, { ...args, preset: LOCAL_H3_MODEL_PRESETS[COMFY_V11] });
  const type = (name) => Object.entries(v11).find(([, node]) => node.class_type === name);
  const shift = type("MiniMaxH3SigmaShift");
  assert.deepEqual(type("BasicScheduler")[1].inputs.model, [shift[0], 0]);
  assert.deepEqual(type("BasicGuider")[1].inputs.model, [shift[0], 0]);
  assert.equal(type("KSamplerSelect")[1].inputs.sampler_name, "euler");
  assert.equal(type("LoraLoaderModelOnly")[1].inputs.lora_name, LOCAL_H3_MODEL_PRESETS[COMFY_V11].lora + ".safetensors");
  const standard = buildLocalH3Workflow(template, { ...args, preset: LOCAL_H3_MODEL_PRESETS[MODEL] });
  // 加档位之前（feat/local-h3 a2a6e16）用同样输入拼出的 JSON 的 SHA-256。
  assert.equal(sha256(JSON.stringify(standard)), "6f3098971ecf462de505c6572d0c1c0e3a73c74bf27489276933e23d4495030b");

  const turbo = buildLocalH3Workflow(template, { ...args, preset: LOCAL_H3_MODEL_PRESETS[TURBO] });
  const find = (workflow, type) => Object.entries(workflow).filter(([, node]) => node.class_type === type);
  const [[unetId, unet]] = find(turbo, "UNETLoader");
  const loras = find(turbo, "LoraLoaderModelOnly");
  assert.equal(loras.length, 1);
  const [[loraId, lora]] = loras;
  assert.equal(unet.inputs.unet_name, UNET_FILE, "主模型还是同一份");
  assert.deepEqual(lora.inputs, { lora_name: LORA_FILE, strength_model: 1, model: [unetId, 0] });
  assert.deepEqual(find(turbo, "BasicGuider")[0][1].inputs.model, [loraId, 0]);
  assert.deepEqual(find(turbo, "BasicScheduler")[0][1].inputs.model, [unetId, 0], "调度器仍按主模型算噪声表");
  assert.equal(find(turbo, "BasicScheduler")[0][1].inputs.steps, 8);
  const [[, reference]] = find(turbo, "MiniMaxH3ReferenceToVideo");
  assert.equal(turbo[reference.inputs["ref_images.ref_image_0"][0]].inputs.image, "sub/ref-01.png");
  assert.equal(turbo[reference.inputs["ref_audios.ref_audio_0"][0]].inputs.audio, "sub/ref-03.mp3");
  assert.equal(find(template, "BasicScheduler")[0][1].inputs.steps, 20, "不改模板对象本身");

  // 接法对不上、档位不对就报错，不猜。
  const rewired = structuredClone(template);
  find(rewired, "BasicGuider")[0][1].inputs.model = ["999", 0];
  assert.throws(() => buildLocalH3Workflow(rewired, { ...args, preset: LOCAL_H3_MODEL_PRESETS[TURBO] }), /BasicGuider 的 model 没有直接接 UNETLoader/u);
  const doubled = structuredClone(template);
  doubled["900"] = structuredClone(find(template, "BasicScheduler")[0][1]);
  assert.throws(() => buildLocalH3Workflow(doubled, { ...args, preset: LOCAL_H3_MODEL_PRESETS[MODEL] }), /BasicScheduler 节点应当恰好 1 个/u);
  assert.throws(() => buildLocalH3Workflow(template, { ...args, preset: undefined }), /出片档位无效/u);
  assert.throws(() => buildLocalH3Workflow(template, { ...args, preset: { unet: MODEL, lora: "", steps: 0 } }), /出片档位无效/u);
});

test("worker 走完本地 H3：先 Context-IR，再上传、提交、等结果、下载，回执里有扩写稿与工作流摘要", async (t) => {
  const files = await workspace(t, "ok");
  const contextIr = await fakeContextIr(t);
  const comfy = await fakeComfyUi(t);
  const config = await writeConfig(files.root, { comfyBase: comfy.base, contextIrBase: contextIr.base });
  const output = path.join(files.root, "out", "A04.mp4");
  const receipt = await executeGenericHttpWorker({ config, request: localH3Request(files), output, root: files.root });

  // Context-IR 收到的就是云端 H3 的请求体写法：中文原文 + 按顺序的参考素材。
  assert.equal(contextIr.calls.posted.length, 1);
  const posted = contextIr.calls.posted[0];
  assert.equal(contextIr.calls.authorization[0], "Bearer minimax-test-key");
  assert.equal(posted.model, "MiniMax-H3");
  assert.equal(posted.duration, 5);
  assert.equal(posted.ratio, "9:16");
  assert.equal(posted.content[0].text, localH3Request(files).prompt);
  assert.deepEqual(posted.content.slice(1).map((item) => [item.type, item.role]), [
    ["image_url", "reference_image"], ["image_url", "reference_image"], ["audio_url", "reference_audio"]
  ]);
  assert.match(posted.content[3].audio_url.url, /^data:audio\/mp3;base64,/u, "MP3 用 MiniMax 认得的标签");

  // ComfyUI：三份素材按顺序上传到同一个子目录，工作流里用的是扩写稿。
  assert.deepEqual(comfy.calls.uploads.map((upload) => [upload.filename, upload.bytes]), [
    ["ref-01.png", "character bytes"], ["ref-02.jpg", "frame bytes"], ["ref-03.mp3", "voice bytes"]
  ]);
  assert.equal(new Set(comfy.calls.uploads.map((upload) => upload.subfolder)).size, 1);
  assert.match(comfy.calls.uploads[0].subfolder, /^mimo-local-h3\/A04-VIDEO-PREVIEW-[0-9a-f]{8}$/u);
  const [workflow] = comfy.calls.workflows;
  const reference = Object.values(workflow).find((node) => node.class_type === "MiniMaxH3ReferenceToVideo");
  assert.equal(reference.inputs.prompt, EXPANDED_PROMPT);
  assert.deepEqual([reference.inputs.width, reference.inputs.height], [768, 1344]);
  assert.equal(workflow[reference.inputs["ref_images.ref_image_0"][0]].inputs.image, `${comfy.calls.uploads[0].subfolder}/ref-01.png`);
  assert.deepEqual(comfy.calls.views, [{ filename: "shot_00001_.mp4", subfolder: "mimo-local-h3/x", type: "output" }]);

  assert.equal(await fs.readFile(output, "utf8"), "local h3 video bytes");
  assert.equal(receipt.videoProvider, "LocalH3");
  assert.equal(receipt.model, MODEL);
  assert.equal(receipt.resolution, "768P");
  assert.equal(receipt.providerTaskId, "p-1");
  assert.equal(receipt.contextIr.taskId, "ctx-1");
  assert.equal(receipt.contextIr.reused, false);
  assert.equal(receipt.contextIr.expandedPrompt, EXPANDED_PROMPT);
  assert.equal(receipt.contextIr.expandedPromptSha256, sha256(EXPANDED_PROMPT));
  assert.equal(receipt.contextIr.usage.total_tokens, 42902);
  assert.equal(receipt.comfyui.promptId, "p-1");
  assert.deepEqual([receipt.comfyui.width, receipt.comfyui.height, receipt.comfyui.durationSeconds], [768, 1344, 5]);
  assert.deepEqual([receipt.comfyui.referenceImages, receipt.comfyui.referenceAudios], [2, 1]);
  assert.match(receipt.comfyui.workflowSha256, /^[0-9a-f]{64}$/u);
  assert.ok(Number.isSafeInteger(receipt.comfyui.seed));
  assert.deepEqual([receipt.comfyui.steps, receipt.comfyui.lora], [20, ""]);
  assert.deepEqual(comfy.calls.objectInfo, ["UNETLoader"], "20 步档只查主模型文件");
  assert.equal(JSON.stringify(receipt.requestPreview).includes("minimax-test-key"), false, "回执里不留 Key");
});

test("worker 跑 8 步档：先查显卡机上有主模型与 LoRA，工作流带 LoRA、8 步，回执记下步数与 LoRA", async (t) => {
  const files = await workspace(t, "turbo");
  const contextIr = await fakeContextIr(t);
  const comfy = await fakeComfyUi(t);
  const config = await writeConfig(files.root, { comfyBase: comfy.base, contextIrBase: contextIr.base });
  const receipt = await executeGenericHttpWorker({ config, request: localH3Request(files, { model: TURBO }), output: path.join(files.root, "turbo.mp4"), root: files.root });
  assert.deepEqual(comfy.calls.objectInfo, ["UNETLoader", "LoraLoaderModelOnly"]);
  const [workflow] = comfy.calls.workflows;
  const nodes = Object.values(workflow);
  assert.equal(nodes.find((node) => node.class_type === "UNETLoader").inputs.unet_name, UNET_FILE);
  assert.equal(nodes.find((node) => node.class_type === "LoraLoaderModelOnly").inputs.lora_name, LORA_FILE);
  assert.equal(nodes.find((node) => node.class_type === "BasicScheduler").inputs.steps, 8);
  assert.equal(receipt.model, TURBO);
  assert.deepEqual([receipt.comfyui.steps, receipt.comfyui.lora], [8, LORA_FILE]);
  assert.equal(contextIr.calls.posted.length, 1);
});

test("显卡机上缺 LoRA 或主模型、型号不在表里：在调 Context-IR 之前就失败，写明缺哪个文件", async (t) => {
  const files = await workspace(t, "missing");
  const contextIr = await fakeContextIr(t);
  const run = async (comfyBase, model, label) => {
    const config = await writeConfig(files.root, { comfyBase, contextIrBase: contextIr.base });
    return executeGenericHttpWorker({ config, request: localH3Request(files, { model }), output: path.join(files.root, `${label}.mp4`), root: files.root });
  };
  const noLora = await fakeComfyUi(t, { loras: [] });
  await assert.rejects(() => run(noLora.base, TURBO, "no-lora"),
    /显卡机上没有加速 LoRA 文件 minimax_h3_ref2v_turbo_4step_v0\.1_comfyui_bf16\.safetensors，请先放进 ComfyUI 的 models\/loras\/；这一镜没有调 Context-IR/u);
  const noUnet = await fakeComfyUi(t, { unets: ["other.safetensors"] });
  await assert.rejects(() => run(noUnet.base, MODEL, "no-unet"),
    /显卡机上没有主模型文件 minimax_h3_ref2va_pruned_int8_convrot\.safetensors，请先放进 ComfyUI 的 models\/diffusion_models\//u);
  await assert.rejects(() => run(noUnet.base, "minimax_h3_unknown", "unknown"), /本地 H3 不认识型号「minimax_h3_unknown」/u);
  assert.equal(contextIr.calls.posted.length, 0, "没花 Context-IR 的钱");
  assert.equal(noLora.calls.uploads.length + noUnet.calls.uploads.length + noLora.calls.workflows.length + noUnet.calls.workflows.length, 0);
});

test("后面几条候选复用同一份扩写稿：摘要对上就不再调 Context-IR，对不上就拒绝", async (t) => {
  const files = await workspace(t, "reuse");
  const contextIr = await fakeContextIr(t);
  const comfy = await fakeComfyUi(t);
  const config = await writeConfig(files.root, { comfyBase: comfy.base, contextIrBase: contextIr.base });
  const reused = { taskId: "ctx-0", expandedPrompt: EXPANDED_PROMPT, expandedPromptSha256: sha256(EXPANDED_PROMPT), usage: null };
  const receipt = await executeGenericHttpWorker({ config, request: localH3Request(files, { contextIr: reused }), output: path.join(files.root, "reuse.mp4"), root: files.root });
  assert.equal(contextIr.calls.posted.length, 0);
  assert.equal(receipt.contextIr.reused, true);
  assert.equal(receipt.contextIr.taskId, "ctx-0");
  await assert.rejects(() => executeGenericHttpWorker({
    config, request: localH3Request(files, { contextIr: { ...reused, expandedPromptSha256: "0".repeat(64) } }), output: path.join(files.root, "bad.mp4"), root: files.root
  }), /Context-IR（MiniMax）复用的扩写稿与摘要对不上/u);
});

test("Context-IR 失败时明确报错，并能查到 MiniMax 官方码表；不退回原提示词出片", async (t) => {
  const files = await workspace(t, "ctx-fail");
  const contextIr = await fakeContextIr(t, { outcome: "failed" });
  const comfy = await fakeComfyUi(t);
  const config = await writeConfig(files.root, { comfyBase: comfy.base, contextIrBase: contextIr.base });
  let failure;
  await assert.rejects(async () => {
    try {
      await executeGenericHttpWorker({ config, request: localH3Request(files), output: path.join(files.root, "x.mp4"), root: files.root });
    } catch (error) {
      failure = error;
      throw error;
    }
  }, /^Error: Context-IR（MiniMax）任务失败：failed/u);
  assert.equal(comfy.calls.uploads.length + comfy.calls.workflows.length, 0, "Context-IR 失败就不碰 ComfyUI");
  const described = describeProviderError({ provider: "MiniMax", payload: failure.message });
  assert.equal(described?.code, "1027");
});

test("ComfyUI 拒收工作流、执行出错、找不到 mp4、连不上：各自明确报错", async (t) => {
  const files = await workspace(t, "comfy-fail");
  const contextIr = await fakeContextIr(t);
  const run = async (comfyBase, label) => {
    const config = await writeConfig(files.root, { comfyBase, contextIrBase: contextIr.base });
    return executeGenericHttpWorker({ config, request: localH3Request(files), output: path.join(files.root, `${label}.mp4`), root: files.root });
  };
  const rejected = await fakeComfyUi(t, { outcome: "rejected" });
  await assert.rejects(() => run(rejected.base, "rejected"), /本地 H3 拒收工作流：HTTP 400 .*Value not in list/u);
  const crashed = await fakeComfyUi(t, { outcome: "execution_error" });
  await assert.rejects(() => run(crashed.base, "crashed"), /本地 H3 出片失败：MiniMaxH3ReferenceToVideo CUDA out of memory/u);
  const noVideo = await fakeComfyUi(t, { outputs: { 92: { images: [{ filename: "a.png", subfolder: "", type: "output" }] } } });
  await assert.rejects(() => run(noVideo.base, "no-video"), /SaveVideo 节点的输出里没有 mp4/u);
  const postedBeforeOffline = contextIr.calls.posted.length;
  await assert.rejects(() => run("http://127.0.0.1:1", "offline"), /连不上本地 H3（127\.0\.0\.1:1）：查询主模型文件失败.*SSH 隧道/u);
  assert.equal(contextIr.calls.posted.length, postedBeforeOffline, "隧道断了就不调 Context-IR、不花钱");
  await fs.access(path.join(files.root, "rejected.mp4")).then(() => assert.fail("失败时不留文件"), () => {});
});

test("本地 H3 不接参考视频、不接 2K、不接画幅以外的比例：在调用任何服务之前明确失败", async (t) => {
  const files = await workspace(t, "reject");
  const contextIr = await fakeContextIr(t);
  const comfy = await fakeComfyUi(t);
  const config = await writeConfig(files.root, { comfyBase: comfy.base, contextIrBase: contextIr.base });
  const videoPath = path.join(files.root, "ref.mp4");
  await fs.writeFile(videoPath, "video");
  const run = (request) => executeGenericHttpWorker({ config, request, output: path.join(files.root, "x.mp4"), root: files.root });
  await assert.rejects(() => run(localH3Request(files, {
    inputArtifacts: [{ path: files.character, mediaType: "image" }, { path: videoPath, mediaType: "video" }]
  })), /本地 H3 第一版不支持参考视频/u);
  await assert.rejects(() => run(localH3Request(files, { parameters: { durationSeconds: 5, aspectRatio: "16:9", resolution: "2K" } })), /本地 H3 resolution 只支持 768P/u);
  await assert.rejects(() => run(localH3Request(files, { parameters: { durationSeconds: 3, aspectRatio: "16:9" } })), /本地 H3 时长必须是 4–15 秒整数/u);
  assert.equal(contextIr.calls.posted.length, 0);
  assert.equal(comfy.calls.uploads.length, 0);
});

// worker 在生产里是子进程：本地 H3 这条支路引入的东西也必须在子进程里求值得到（见 minimax-h3-runtime 的同名守卫）。
test("本地 H3 的 worker 以子进程运行时不死在模块初始化上", async (t) => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const files = await workspace(t, "subprocess");
  const config = await writeConfig(files.root, { comfyBase: "http://127.0.0.1:1", contextIrBase: "http://127.0.0.1:1" });
  const requestPath = path.join(files.root, "request.json");
  await fs.writeFile(requestPath, JSON.stringify(localH3Request(files)));
  let stderr = "";
  try {
    await promisify(execFile)(process.execPath, [
      path.resolve("workers/generic-http-worker.mjs"), "--config", config, "--request", requestPath,
      "--output", path.join(files.root, "sub.mp4"), "--receipt", path.join(files.root, "sub.receipt.json")
    ]);
  } catch (error) {
    stderr = String(error.stderr || error.message || "");
  }
  assert.doesNotMatch(stderr, /before initialization/u);
  assert.match(stderr, /连不上本地 H3（127\.0\.0\.1:1）：查询主模型文件失败/u, "走到了第一次联网（出片前检查）才失败");
});

test("生成器：多条候选共用一份扩写稿；Context-IR 的报错记到 MiniMax 名下才查得到码表", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "local-h3-generator-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, "local-h3.json");
  await fs.writeFile(configPath, JSON.stringify({ endpoint: "http://127.0.0.1:1", apiKey: "k" }));
  const base = {
    configPath,
    outputRoot: path.join(root, "generated-videos"),
    publicBasePath: "/generated-videos/test",
    videoProvider: "LocalH3",
    videoModel: MODEL,
    generationMode: "all_reference",
    aspectRatio: "16:9",
    referenceAssets: [{ mediaType: "image", name: "c.png", dataUrl: `data:image/png;base64,${Buffer.from("c").toString("base64")}`, source: "character_reference", sourceCharacterName: "咕嘎" }],
    videoOutputProbe: async () => {},
    shot: { shotId: "A04", durationSeconds: 5, videoPrompt: "大雨中的院子。" }
  };
  const requests = [];
  const result = await generateShotVideo({
    ...base,
    count: 2,
    workerRunner: async ({ request, output, receipt }) => {
      const parsed = JSON.parse(await fs.readFile(request, "utf8"));
      requests.push(parsed);
      await fs.writeFile(output, Buffer.alloc(600, 1));
      await fs.writeFile(receipt, JSON.stringify({
        videoProvider: "LocalH3", resolution: "768P",
        contextIr: parsed.contextIr ? { ...parsed.contextIr, reused: true } : { taskId: "ctx-1", expandedPrompt: EXPANDED_PROMPT, expandedPromptSha256: sha256(EXPANDED_PROMPT), usage: { total_tokens: 1 }, reused: false }
      }));
    }
  });
  assert.equal(result.videos.length, 2);
  assert.equal(requests[0].contextIr, undefined, "第一条自己调 Context-IR");
  assert.equal(requests[1].contextIr.expandedPrompt, EXPANDED_PROMPT, "第二条复用第一条的扩写稿");
  assert.equal(requests[1].contextIr.expandedPromptSha256, sha256(EXPANDED_PROMPT));
  assert.equal(result.videos[1].receipt.contextIr.reused, true);

  const failing = (stderr) => generateShotVideo({
    ...base,
    workerRunner: async () => { throw Object.assign(new Error("worker failed"), { stderr }); }
  });
  await assert.rejects(() => failing('Context-IR（MiniMax）任务失败：failed {"error":{"code":"1027","message":"sensitive"}}'),
    (error) => error instanceof ShotVideoProviderError && error.provider === "MiniMax" && error.model === "MiniMax-H3");
  await assert.rejects(() => failing("本地 H3 出片失败：CUDA out of memory"),
    (error) => error instanceof ShotVideoProviderError && error.provider === "LocalH3");

  // 参考视频在生成器这一道也拦。
  await assert.rejects(() => generateShotVideo({
    ...base,
    referenceAssets: [...base.referenceAssets, { mediaType: "video", name: "v.mp4", dataUrl: `data:video/mp4;base64,${Buffer.from("v").toString("base64")}`, durationSeconds: 3 }],
    workerRunner: async () => assert.fail("不应调用 worker")
  }), /本地 H3 第一版不支持参考视频/u);
});

test("页面：本地 H3 只列 768P、提示会先调 Context-IR；结果区能展开看扩写稿，候选写短名", async () => {
  const { loadAppUi } = await import("./helpers/app-ui-harness.js");
  const app = await loadAppUi({ story: true, plan: true });
  app.state.providers = { LocalH3: { resolutionDefaults: { [MODEL]: { value: "768P", source: "code_default", error: "" } } } };
  app.state.modelOverrides = { shotVideo: { provider: "LocalH3", model: MODEL } };
  assert.equal(app.shotVideoSetting().provider, "LocalH3");
  app.renderShotVideoResolutionControl();
  assert.equal(app.elements.shotVideoResolution.innerHTML, '<option value="768P" selected>768P（默认）</option>');
  assert.match(app.elements.shotVideoResolutionHint.textContent, /本地 H3 只有 768P。出片前会先调一次 MiniMax Context-IR/u);

  app.setShotVideoStateItem("A01", { status: "ready", selectedIndex: 0, result: { provider: "LocalH3", model: MODEL, videos: [
    { outputUrl: "/generated-videos/a.mp4", provider: "LocalH3", model: MODEL, measuredDurationSeconds: 5.166667,
      receipt: { contextIr: { expandedPrompt: "subject_definitions:\n<Subject 1> is the girl.", usage: { total_tokens: 42902 } } } },
    { outputUrl: "/generated-videos/b.mp4", provider: "LocalH3", model: MODEL,
      receipt: { contextIr: { expandedPrompt: "subject_definitions:\n<Subject 1> is the girl.", reused: true } } }
  ] } }, "V2");
  const html = app.renderShotVideoResult("A01");
  assert.match(html, /shot-video-tile-meta">本地 H3 INT8 · 5\.2 秒</u);
  assert.equal((html.match(/class="shot-video-context-ir"/gu) || []).length, 1, "多条候选共用一份扩写稿，只显示一次");
  assert.match(html, /MiniMax Context-IR 扩写，用量 42,902 tokens/u);
  assert.match(html, /&lt;Subject 1&gt; is the girl\./u, "扩写稿原文经过转义");

  // 加速档：提示多一句，候选标签写明「加速 8 步」。
  app.state.providers = { LocalH3: { resolutionDefaults: { [TURBO]: { value: "768P", source: "code_default", error: "" } } } };
  app.state.modelOverrides = { shotVideo: { provider: "LocalH3", model: TURBO } };
  app.renderShotVideoResolutionControl();
  assert.match(app.elements.shotVideoResolutionHint.textContent, /现在选的是加速档（LoRA 8 步）：约快 2\.5 倍，只实测过一镜/u);
  app.setShotVideoStateItem("A02", { status: "ready", selectedIndex: 0, result: { provider: "LocalH3", model: TURBO, videos: [
    { outputUrl: "/generated-videos/c.mp4", provider: "LocalH3", model: TURBO, measuredDurationSeconds: 5.166667, receipt: {} }
  ] } }, "V2");
  assert.match(app.renderShotVideoResult("A02"), /shot-video-tile-meta">本地 H3 INT8 · 加速 8 步 · 5\.2 秒</u);
  // 两档 ID 只差结尾，下拉窄了会截成一样：档位写在前面；别家型号原样显示。
  assert.equal(app.modelPickerText(MODEL), `20 步 · ${MODEL}`);
  assert.equal(app.modelPickerText(TURBO), `加速 LoRA 8 步 · ${TURBO}`);
  assert.equal(app.modelPickerText("doubao-seedance-2-0-260128"), "doubao-seedance-2-0-260128");
});

test("LightX2V v1.1 通过原生接口按顺序上传多图与音频并取回视频", async (t) => {
  const files = await workspace(t, "lightx2v");
  const calls = [];
  const server = await listen(t, async (req, res) => {
    calls.push(req.url);
    if (req.url === "/v1/service/metadata") return sendJson(res, { model_cls: "minimax_h3", nproc_per_node: 1 });
    if (req.url === "/v1/tasks/video/form") {
      const body = new Response(await readBody(req), { headers: { "content-type": req.headers["content-type"] } });
      const form = await body.formData();
      assert.equal(form.get("task"), "ref2av");
      assert.deepEqual(JSON.parse(form.get("size")), [768, 1344]);
      assert.equal(form.get("num_frames"), "107");
      assert.deepEqual(form.getAll("image_file").map((file) => file.name), ["character.png", "frame.jpg"]);
      assert.equal(form.get("audio_file").name, "voice.mp3");
      return sendJson(res, { task_id: "native-task" });
    }
    if (req.url === "/v1/tasks/native-task/status") return sendJson(res, { status: "completed" });
    if (req.url === "/v1/tasks/native-task/result") { res.end("native video output"); return; }
    sendJson(res, {}, 404);
  });
  const config = await writeConfig(files.root, { comfyBase: server, contextIrBase: server });
  const request = localH3Request(files, {
    model: NATIVE_V11,
    parameters: { resolution: "768P", durationSeconds: 4, aspectRatio: "16:9", skipContextIr: true }
  });
  const output = path.join(files.root, "native.mp4");
  const receipt = await executeGenericHttpWorker({ config, request, output, root: files.root });
  assert.equal(receipt.providerTaskId, "native-task");
  assert.equal(receipt.lightx2v.referenceImages, 2);
  assert.equal(receipt.lightx2v.referenceAudios, 1);
  assert.equal(receipt.lightx2v.steps, 8);
  assert.equal(await fs.readFile(output, "utf8"), "native video output");
  assert.deepEqual(calls, ["/v1/service/metadata", "/v1/tasks/video/form", "/v1/tasks/native-task/status", "/v1/tasks/native-task/result"]);
});
