// 本地 H3（2026-10-25）：在自己租的显卡上用 ComfyUI 跑 MiniMax H3 的「参考生视频」。
// 由 workers/generic-http-worker.mjs 调用；本文件只管 ComfyUI 这一侧（拼工作流、上传素材、提交、等结果、下载），
// Context-IR 预处理在 worker 里，与云端 H3 共用请求体写法。
//
// 工作流固定一份在 workers/comfyui/minimax-h3-r2v.api.json：来自 ComfyUI 官方模板「MiniMax H3：参考生视频」
// （video_minimax_h3_r2v），2026-10-25 在 Comfy Cloud 上导出 API 格式后去掉了四样东西——
// 4 步加速 LoRA 的开关分支（本地没有那个 LoRA 文件，ComfyUI 校验会直接拒收）、按百万像素推算尺寸的节点
// （实测 1.0 百万像素出 1376×768，不是标准 16:9）、两个示例图片节点、示例提示词。其余节点与参数原样保留
// （res_multistep + simple 调度 20 步，时长按「17 的倍数 + 5」帧换算的公式节点）。
// 加速档（2026-10-26，src/shot-video-providers.js 的 LOCAL_H3_MODEL_PRESETS）不靠模板里的开关：拼工作流时
// 照官方模板那条分支的接法现加一个 LoraLoaderModelOnly，只接到 BasicGuider，再改 BasicScheduler 的步数。
// 这里不读任何自由格式的请求体模板：只认这一份文件，按节点类型逐一核对，对不上就报错。
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const LOCAL_H3_WORKFLOW_PATH = fileURLToPath(new URL("./comfyui/minimax-h3-r2v.api.json", import.meta.url));

// 每种只能有一个：worker 要往这几个节点里填值。
const REQUIRED_SINGLE_NODE_TYPES = Object.freeze([
  "MiniMaxH3ReferenceToVideo",
  "UNETLoader",
  "BasicGuider",
  "BasicScheduler",
  "RandomNoise",
  "PrimitiveFloat",
  "SaveVideo"
]);
// 模板里不许预先放素材加载节点：参考图与参考音频按每一镜的素材现拼。
const INPUT_LOADER_NODE_TYPES = Object.freeze(["LoadImage", "LoadAudio", "LoadVideo"]);
// 参考生视频节点的动态输入名（ComfyUI 节点的写法）。图最多 9 张、音频最多 3 段，与 all-reference-limits.js 一致，
// 由调用方在提交前核对数量。
const REF_IMAGE_INPUT = (index) => `ref_images.ref_image_${index}`;
const REF_AUDIO_INPUT = (index) => `ref_audios.ref_audio_${index}`;

const HTTP_TIMEOUT_MS = 120_000;

export async function loadLocalH3Workflow(filePath = LOCAL_H3_WORKFLOW_PATH) {
  const text = await fs.readFile(filePath, "utf8");
  return { workflow: JSON.parse(text), sha256: createHash("sha256").update(text).digest("hex") };
}

/**
 * 按一镜的参数从模板拼出要提交的工作流（API 格式）。不改模板对象本身。
 * preset 是这一档的 {unet, lora, steps}（LOCAL_H3_MODEL_PRESETS 里的一项）；lora 为空串就不加 LoRA。
 * images / audios 是已经上传到 ComfyUI input 目录里的文件名（含子目录），顺序即「参考图N」「参考音频N」的编号。
 */
export function buildLocalH3Workflow(template, {
  preset,
  prompt,
  width,
  height,
  durationSeconds,
  seed,
  images = [],
  audios = [],
  filenamePrefix
} = {}) {
  const workflow = structuredClone(template || {});
  const entries = Object.entries(workflow);
  const byType = (type) => entries.filter(([, node]) => node?.class_type === type);
  for (const type of REQUIRED_SINGLE_NODE_TYPES) {
    const found = byType(type);
    if (found.length !== 1) {
      throw new Error(`本地 H3 工作流模板里 ${type} 节点应当恰好 1 个，实际 ${found.length} 个；请核对 workers/comfyui/minimax-h3-r2v.api.json。`);
    }
  }
  const loaders = entries.filter(([, node]) => INPUT_LOADER_NODE_TYPES.includes(node?.class_type));
  if (loaders.length) {
    throw new Error(`本地 H3 工作流模板里不应预先放素材加载节点（${loaders.map(([id, node]) => `${id}:${node.class_type}`).join("、")}）。`);
  }
  const [, reference] = byType("MiniMaxH3ReferenceToVideo")[0];
  // 只看动态参考输入（ref_images.* / ref_videos.* / ref_video_audios.* / ref_audios.*）；ref_image_size 是普通参数。
  const presetRefs = Object.keys(reference.inputs || {}).filter((key) => /^ref_(?:images|videos|video_audios|audios)\./u.test(key));
  if (presetRefs.length) {
    throw new Error(`本地 H3 工作流模板的参考生视频节点不应预先接参考素材（${presetRefs.join("、")}）。`);
  }
  if (!images.length) throw new Error("本地 H3 至少需要一张参考图。");
  const text = String(prompt || "").trim();
  if (!text) throw new Error("本地 H3 的提示词不能为空。");
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`本地 H3 的宽高无效：${width}×${height}。`);
  }
  if (!Number.isInteger(durationSeconds) || durationSeconds < 4 || durationSeconds > 15) {
    throw new Error("本地 H3 时长必须是 4–15 秒整数，不能静默改写时长。");
  }
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error(`本地 H3 的随机种子无效：${seed}。`);
  const unet = String(preset?.unet || "").trim();
  const lora = typeof preset?.lora === "string" ? preset.lora.trim() : null;
  if (!unet || lora === null || !Number.isInteger(preset?.steps) || preset.steps <= 0) {
    throw new Error(`本地 H3 的出片档位无效：${JSON.stringify(preset ?? null)}。`);
  }
  // 加 LoRA 要知道它接在哪：BasicGuider 与 BasicScheduler 的 model 都必须直接接主模型，否则不猜接法。
  const [unetId, unetNode] = byType("UNETLoader")[0];
  const [, guider] = byType("BasicGuider")[0];
  const [, scheduler] = byType("BasicScheduler")[0];
  for (const [type, node] of [["BasicGuider", guider], ["BasicScheduler", scheduler]]) {
    const link = node.inputs?.model;
    if (!Array.isArray(link) || String(link[0]) !== unetId || link[1] !== 0) {
      throw new Error(`本地 H3 工作流模板里 ${type} 的 model 没有直接接 UNETLoader（节点 ${unetId}）；请核对 workers/comfyui/minimax-h3-r2v.api.json。`);
    }
  }

  unetNode.inputs.unet_name = `${unet}.safetensors`;
  scheduler.inputs.steps = preset.steps;
  byType("RandomNoise")[0][1].inputs.noise_seed = seed;
  byType("PrimitiveFloat")[0][1].inputs.value = durationSeconds;
  byType("SaveVideo")[0][1].inputs.filename_prefix = String(filenamePrefix || "mimo-local-h3/shot");
  reference.inputs.prompt = text;
  reference.inputs.width = width;
  reference.inputs.height = height;

  let nextId = Math.max(0, ...entries.map(([id]) => Number(id)).filter(Number.isFinite)) + 1;
  if (lora) {
    // 照官方模板「Enable Lightning LoRA」那条分支：LoRA 强度 1，只换掉采样用的模型，调度器仍按主模型算噪声表。
    const id = String(nextId++);
    workflow[id] = { class_type: "LoraLoaderModelOnly", inputs: { lora_name: `${lora}.safetensors`, strength_model: 1, model: [unetId, 0] } };
    guider.inputs.model = [id, 0];
    if (preset.sampler) {
      const sampler = byType("KSamplerSelect");
      if (sampler.length !== 1) throw new Error("Turbo v1.1 需要一个 KSamplerSelect 节点。");
      sampler[0][1].inputs.sampler_name = preset.sampler;
      const shiftId = String(nextId++);
      workflow[shiftId] = { class_type: "MiniMaxH3SigmaShift", inputs: { model: [id, 0], shift_video: 12, shift_audio: 3 } };
      guider.inputs.model = [shiftId, 0];
      scheduler.inputs.model = [shiftId, 0];
    }
  }
  images.forEach((name, index) => {
    const id = String(nextId++);
    workflow[id] = { class_type: "LoadImage", inputs: { image: name } };
    reference.inputs[REF_IMAGE_INPUT(index)] = [id, 0];
  });
  audios.forEach((name, index) => {
    const id = String(nextId++);
    workflow[id] = { class_type: "LoadAudio", inputs: { audio: name } };
    reference.inputs[REF_AUDIO_INPUT(index)] = [id, 0];
  });
  return workflow;
}

export function saveVideoNodeId(workflow) {
  const found = Object.entries(workflow || {}).filter(([, node]) => node?.class_type === "SaveVideo");
  if (found.length !== 1) throw new Error("本地 H3 工作流里找不到唯一的 SaveVideo 节点。");
  return found[0][0];
}

/**
 * 在 /history 结果里找 SaveVideo 节点产出的那一个 mp4。不假定字段名（不同 ComfyUI 版本放在 images / videos /
 * gifs 下不一样）：遍历这个节点的全部输出，取文件名以 .mp4 结尾的条目，必须恰好一个。
 */
export function findLocalH3VideoOutput(historyEntry, nodeId) {
  const outputs = historyEntry?.outputs?.[nodeId];
  const files = [];
  for (const value of Object.values(outputs || {})) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      if (item && typeof item === "object" && /\.mp4$/iu.test(String(item.filename || ""))) files.push(item);
    }
  }
  if (files.length !== 1) {
    throw new Error(`本地 H3 出片完成，但 SaveVideo 节点的输出里${files.length ? `有 ${files.length} 个 mp4` : "没有 mp4"}：${JSON.stringify(outputs || {}).slice(0, 500)}`);
  }
  return { filename: String(files[0].filename), subfolder: String(files[0].subfolder || ""), type: String(files[0].type || "output") };
}

export function normalizeComfyBaseUrl(value) {
  const text = String(value || "").trim().replace(/\/+$/u, "");
  if (!text) throw new Error("未配置本地 H3 的 ComfyUI 地址（LOCAL_H3_COMFYUI_URL，经 SSH 隧道通常是 http://127.0.0.1:8188）。");
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`LOCAL_H3_COMFYUI_URL 不是有效地址：${text}`);
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error(`LOCAL_H3_COMFYUI_URL 只能是 http/https 地址：${text}`);
  return text;
}

// 连不上 ComfyUI 时说清楚是哪一步、打的哪个地址，并提示最常见的原因：SSH 隧道没开。原始错误挂在 cause 上。
async function comfyFetch(baseUrl, pathname, init = {}, label = "请求") {
  const url = `${baseUrl}${pathname}`;
  let response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs || HTTP_TIMEOUT_MS) });
  } catch (error) {
    if (error?.name === "TimeoutError") {
      throw new Error(`本地 H3 ${label}超时（${new URL(baseUrl).host}）。`, { cause: error });
    }
    throw new Error(`连不上本地 H3（${new URL(baseUrl).host}）：${label}失败。请检查 SSH 隧道是否开着、ComfyUI 是否在运行。`, { cause: error });
  }
  return response;
}

async function readJsonResponse(response, label) {
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new Error(`本地 H3 ${label}失败：HTTP ${response.status} ${text.slice(0, 1000)}`);
  }
  if (body === null) throw new Error(`本地 H3 ${label}返回的不是 JSON：${text.slice(0, 200)}`);
  return body;
}

// ComfyUI /object_info/<节点> 里某个下拉参数的可选值。旧版写成 [[...选项]]，新版写成 ["COMBO", {options}]，
// 两种都认；看不懂就报错，不当成「文件不在」。
function comboOptions(objectInfo, nodeType, inputName) {
  const spec = objectInfo?.[nodeType]?.input?.required?.[inputName];
  if (Array.isArray(spec?.[0])) return spec[0].map(String);
  if (spec?.[0] === "COMBO" && Array.isArray(spec[1]?.options)) return spec[1].options.map(String);
  throw new Error(`本地 H3 看不懂 ComfyUI 返回的 ${nodeType}.${inputName} 清单：${JSON.stringify(spec ?? null).slice(0, 300)}`);
}

/**
 * 出片前确认 ComfyUI 连得上、这一档要的主模型与 LoRA 文件都在显卡机上。worker 在调 Context-IR 之前做这一步：
 * 隧道断了或文件不在时直接报错，不先花掉 Context-IR 的钱。
 */
export async function checkLocalH3ModelFiles({ baseUrl, preset }) {
  const required = [{ nodeType: "UNETLoader", inputName: "unet_name", file: `${preset.unet}.safetensors`, label: "主模型文件", folder: "models/diffusion_models/" }];
  if (preset.lora) required.push({ nodeType: "LoraLoaderModelOnly", inputName: "lora_name", file: `${preset.lora}.safetensors`, label: "加速 LoRA 文件", folder: "models/loras/" });
  for (const item of required) {
    const response = await comfyFetch(baseUrl, `/object_info/${item.nodeType}`, {}, `查询${item.label}`);
    const body = await readJsonResponse(response, `查询${item.label}`);
    if (!comboOptions(body, item.nodeType, item.inputName).includes(item.file)) {
      throw new Error(`本地 H3 的显卡机上没有${item.label} ${item.file}，请先放进 ComfyUI 的 ${item.folder}；这一镜没有调 Context-IR，没有花钱。`);
    }
  }
}

/** 把一份本地文件上传进 ComfyUI 的 input/<subfolder>/，返回工作流里引用它用的名字（子目录/文件名）。 */
export async function uploadLocalH3Input({ baseUrl, buffer, filename, mimeType, subfolder }) {
  const form = new FormData();
  form.append("image", new Blob([buffer], { type: mimeType || "application/octet-stream" }), filename);
  form.append("type", "input");
  form.append("subfolder", subfolder);
  form.append("overwrite", "true");
  const response = await comfyFetch(baseUrl, "/upload/image", { method: "POST", body: form }, `上传参考素材 ${filename} `);
  const body = await readJsonResponse(response, `上传参考素材 ${filename} `);
  const name = String(body?.name || "").trim();
  if (!name) throw new Error(`本地 H3 上传参考素材 ${filename} 后没有返回文件名：${JSON.stringify(body).slice(0, 300)}`);
  const folder = String(body?.subfolder || "").trim();
  return folder ? `${folder}/${name}` : name;
}

/** 提交工作流，返回 prompt_id。ComfyUI 校验不过（node_errors）时原样报出。 */
export async function submitLocalH3Workflow({ baseUrl, workflow, clientId }) {
  const response = await comfyFetch(baseUrl, "/prompt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: workflow, client_id: clientId })
  }, "提交工作流");
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!response.ok || !body?.prompt_id) {
    throw new Error(`本地 H3 拒收工作流：HTTP ${response.status} ${text.slice(0, 1500)}`);
  }
  if (body.node_errors && Object.keys(body.node_errors).length) {
    throw new Error(`本地 H3 工作流有节点错误：${JSON.stringify(body.node_errors).slice(0, 1500)}`);
  }
  return String(body.prompt_id);
}

/**
 * 轮询 /history/<prompt_id> 直到完成或失败。onPoll 在每次轮询前调用（用于工作区生命周期复验），
 * 抛错即中止。超时只说明等得太久，ComfyUI 那边可能还在跑。
 */
export async function waitForLocalH3Result({ baseUrl, promptId, intervalMs, timeoutMs, onPoll }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    if (onPoll) await onPoll();
    const response = await comfyFetch(baseUrl, `/history/${encodeURIComponent(promptId)}`, {}, "查询出片进度");
    const body = await readJsonResponse(response, "查询出片进度");
    const entry = body?.[promptId];
    if (!entry) continue;
    const status = entry.status || {};
    if (status.status_str === "error") {
      const failure = (status.messages || []).find((message) => message?.[0] === "execution_error")?.[1] || {};
      throw new Error(`本地 H3 出片失败：${failure.node_type || ""} ${failure.exception_message || JSON.stringify(status).slice(0, 800)}`.trim());
    }
    if (status.completed) return entry;
  }
  throw new Error(`本地 H3 出片超时（${Math.round(timeoutMs / 60000)} 分钟，prompt_id ${promptId}）；ComfyUI 那边可能还在跑。`);
}

export async function downloadLocalH3Output({ baseUrl, file }) {
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
  const response = await comfyFetch(baseUrl, `/view?${query}`, { timeoutMs: 300_000 }, "下载成片");
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!response.ok) throw new Error(`本地 H3 下载成片失败：HTTP ${response.status} ${buffer.toString("utf8").slice(0, 500)}`);
  if (!buffer.length) throw new Error("本地 H3 下载到的成片是空文件。");
  return buffer;
}
