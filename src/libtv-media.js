import { isMediaOutputAspectRatio } from "../public/animation-plan-settings.js";
import fs from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { currentDurableTaskContext, beforeDurableProviderCall } from "./durable-task-context.js";
import { withLibTv } from "./libtv-connection.js";
import { geminiImageAspectRatioFromSize } from "../public/gemini-image-models.js";

const digest = value => createHash("sha256").update(value).digest("hex");
function libTvNodeName(baseLabel, idempotencyKey, { preserveExtension = false } = {}) {
  const tag = digest(String(idempotencyKey || "")).slice(0, 8);
  const raw = String(baseLabel || "node").trim() || "node";
  if (preserveExtension) {
    const match = /^(.*?)(\.[a-z0-9]{1,8})$/iu.exec(raw);
    if (match) {
      const stem = match[1].slice(0, 64).trim() || "node";
      return `${stem}-${tag}${match[2]}`;
    }
  }
  const stem = raw.slice(0, 64).trim() || "node";
  return `${stem}-${tag}`;
}
const timeoutMs = 20 * 60000;
const partSize = 5 * 1024 * 1024;
function remoteUrl(raw, upload = false) {
  const url = new URL(raw);
  const allowed = upload ? /\.aliyuncs\.com$/iu : /\.(?:liblib\.art|liblib\.cloud|liblib\.tv|aliyuncs\.com)$/iu;
  if (url.protocol !== "https:" || url.username || url.password || !allowed.test(url.hostname)) throw new Error("LibTV 返回了不受支持的素材地址。");
  return url;
}
async function projectFor(call, runId) {
  const identity = await call("doctor");
  if (!identity.executionAdmission?.canvasRun) throw new Error("当前 LibTV 账户连接暂不接受画布生成，请稍后再试。");
  const project = await call("create_project", { name: "MiMo 导演 · " + runId, idempotencyKey: "mimo-project-" + digest(identity.identity.userUuid + "/" + runId) });
  await call("target_project", { projectId: project.projectId });
  return project.projectId;
}
export async function attachLibTvMedia(call, projectId, bytes, filename, mediaType, key, signal) {
  const sha1 = createHash("sha1").update(bytes).digest("hex");
  const ticket = await call("upload_ticket", { projectId, file_name: filename, file_size: bytes.length, sha1_hex: sha1, part_size: partSize });
  if (!ticket.originAllowed || ticket.parts?.length !== Math.ceil(bytes.length / partSize)) throw new Error("LibTV 没有签发完整的素材上传地址。");
  for (const [i, part] of ticket.parts.entries()) {
    if (part.method !== "PUT" || part.partNumber !== i + 1) throw new Error("LibTV 返回的素材上传分片无效。");
    const response = await fetch(remoteUrl(part.url, true), { method: "PUT", redirect: "error", signal,
      body: bytes.subarray(i * partSize, (i + 1) * partSize) });
    if (!response.ok) throw new Error("LibTV 素材上传失败（HTTP " + response.status + "）。");
    await response.arrayBuffer();
  }
  const done = await call("upload_complete", { path: ticket.path, upload_id: ticket.uploadId });
  const idempotencyKey = key + "-" + sha1;
  const args = {
    projectId,
    name: libTvNodeName(filename, idempotencyKey, { preserveExtension: true }),
    fileRef: done.file_ref,
    mediaType,
    idempotencyKey
  };
  for (;;) {
    signal.throwIfAborted();
    const receipt = await call("upload_media", args);
    if (receipt.status === "completed" && receipt.nodeId) return receipt.nodeId;
    if (!/audit_pending|pending|processing|reviewing|auditing|unknown|submitted/i.test(receipt.status || "")) {
      throw new Error("LibTV 无法挂载参考素材 · " + (receipt.message || receipt.status));
    }
    await delay(3000, undefined, { signal });
  }
}
function execution() {
  const context = currentDurableTaskContext();
  return { key: "mimo-" + (context?.taskId || randomUUID()), signal: context?.signal
    ? AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) };
}
export async function readLibTvGeneration(call, projectId, receipt, signal) {
  const taskId = receipt.task_id;
  const node = receipt.nodeId || receipt.operationResult?.subjectNodeId;
  if (!taskId || !node || taskId.startsWith("cop_")) throw new Error("LibTV 尚未确认生成任务。");
  for (;;) {
    signal.throwIfAborted();
    const task = await call("task_status", { project_id: projectId, task_id: taskId });
    if (task.outcome === "SUCCEEDED") break;
    if (task.error || task.outcome || task.readiness === "TERMINAL_READY") {
      throw new Error("LibTV 生成失败 · " + (task.error?.message || task.result || task.outcome || "未知原因"));
    }
    await delay(2500, undefined, { signal });
  }
  const data = (await call("read_node", { projectId, node })).node?.data;
  if (String(data?.taskInfo?.taskId) !== String(taskId)) throw new Error("LibTV 节点已换成另一笔任务，无法绑定到本次生成。");
  const raw = data.originalUrl?.find(Boolean) || data.url?.find(Boolean);
  if (!raw) throw new Error("LibTV 任务已完成，尚未返回媒体文件。");
  const result = await fetch(remoteUrl(raw), { redirect: "error", signal });
  if (!result.ok) throw new Error("下载 LibTV 结果失败（HTTP " + result.status + "）。");
  return result;
}
function controls(schema, requested) {
  if (schema?.anyOf) {
    let lastError;
    for (const variant of schema.anyOf) {
      try { return controls(variant, requested); }
      catch (error) { lastError = error; }
    }
    throw lastError || new Error("LibTV 未公布可用的模型参数。");
  }
  const out = {};
  for (const [name, value] of Object.entries(requested)) {
    if (value === undefined) continue;
    const field = name === "ratio" && !schema?.properties?.ratio && schema?.properties?.ratio_t2v ? "ratio_t2v" : name;
    const prop = schema?.properties?.[field];
    if (!prop) {
      if (name === "count" && value === 1) continue;
      throw new Error("当前 LibTV 模型的此模式不支持参数 " + name);
    }
    if ((prop.enum && !prop.enum.includes(value)) || value < prop.minimum || value > prop.maximum) {
      throw new Error("当前 LibTV 模型不支持 " + name + "=" + value);
    }
    out[field] = value;
  }
  return out;
}
export const libTvImageClient = {
  async generateImagesStream(request, onEvent) {
    const { key, signal } = execution();
    return withLibTv(async callTool => {
      const call = (name, args) => callTool(name, args, { signal });
      const projectId = await projectFor(call, request.libTvRunId || key);
      const { inputContract: contract } = await call("get_model", { model: request.model });
      if (contract?.modality !== "image") throw new Error("所选模型不支持 LibTV 生图。");
      const refs = [];
      if (request.referenceImageDataUrl) {
        const match = /^data:image\/(png|jpeg|webp);base64,(.+)$/isu.exec(request.referenceImageDataUrl);
        if (!match) throw new Error("LibTV 参考图需要 PNG、JPEG 或 WebP。");
        refs.push(await attachLibTvMedia(call, projectId, Buffer.from(match[2], "base64"), "参考图." + match[1], "image", key + "-ref", signal));
      }
      const schema = contract.parameterSchemas[refs.length && contract.parameterSchemas.edit ? "edit" : "generate"];
      const ratio = isMediaOutputAspectRatio(request.size) ? request.size : geminiImageAspectRatioFromSize(request.size);
      const preset = contract.model === "lib-image-2" ? { quality: "low", resolution: "1K" } : {};
      const params = controls(schema, { count: 1, ratio, ...preset, ...(request.imageSize ? { resolution: request.imageSize } : {}) });
      const prompt = (refs.length ? "参考图：{{Node " + refs[0] + "}}\n" : "") + request.prompt;
      for (let i = 0; i < request.count; i++) {
        await beforeDurableProviderCall("libtv_image_" + i, timeoutMs);
        currentDurableTaskContext()?.providerRequestStarted?.();
        const imageKey = key + "-image-" + i;
        const receipt = await call("create_node", { projectId, name: libTvNodeName("参考图 " + (i + 1), imageKey), nodeType: "image", model: contract.model, prompt, params,
          left: refs, run: true, idempotencyKey: imageKey });
        const res = await readLibTvGeneration(call, projectId, receipt, signal);
        const bytes = Buffer.from(await res.arrayBuffer());
        const mime = bytes.subarray(0,4).equals(Buffer.from([137,80,78,71])) ? "image/png" : bytes[0] === 255 && bytes[1] === 216 ? "image/jpeg"
          : bytes.toString("ascii",8,12) === "WEBP" ? "image/webp" : "";
        if (!mime) throw new Error("LibTV 返回的图片格式无法识别。");
        await onEvent({ type: "image_generation.partial_succeeded", provider: "LibTV", model: request.model, image_index: i,
          b64_json: bytes.toString("base64"), mime_type: mime });
      }
      await onEvent({ type: "image_generation.completed", provider: "LibTV", model: request.model });
    });
  }
};
export async function generateLibTvVideo(request, runId, uploaded = new Map(), assertCurrent = async () => {}) {
  const { key, signal } = execution();
  return withLibTv(async callTool => {
    const call = (name, args) => callTool(name, args, { signal });
    const projectId = await projectFor(call, runId || key);
    const { inputContract: contract } = await call("get_model", { model: request.model });
    const intent = request.inputArtifacts.length ? "reference" : "generate";
    const schema = contract?.parameterSchemas?.[intent];
    if (contract?.modality !== "video" || !schema) throw new Error("该 LibTV 模型不支持本镜要求的" + (intent === "reference" ? "全能参考" : "文生视频") + "模式。");
    const params = controls(schema, { duration: request.parameters.durationSeconds, ratio: request.parameters.aspectRatio, count: 1, resolution: request.parameters.resolution });
    const refs = { image: [], video: [], audio: [] };
    const lines = [];
    for (const [i, asset] of request.inputArtifacts.entries()) {
      const cacheKey = projectId + "/" + i + "/" + asset.path;
      let node = uploaded.get(cacheKey);
      if (!node) {
        const bytes = await fs.readFile(asset.path);
        node = await attachLibTvMedia(call, projectId, bytes, asset.filename || "参考图.png", asset.mediaType, key + "-ref-" + i, signal);
        uploaded.set(cacheKey, node);
      }
      refs[asset.mediaType].push(node);
      const kind = { image: "图片", video: "视频", audio: "音频" }[asset.mediaType];
      lines.push(kind + refs[asset.mediaType].length + " = {{Node " + node + "}}");
    }
    await assertCurrent();
    await beforeDurableProviderCall("libtv_video_submit", timeoutMs);
    currentDurableTaskContext()?.providerRequestStarted?.();
    const videoKey = key + "-video-" + request.parameters.candidateIndex;
    const candidateNumber = (Number(request.parameters.candidateIndex) || 0) + 1;
    const receipt = await call("generate_video", { projectId, name: libTvNodeName(request.parameters.shotId + "-" + candidateNumber, videoKey), model: contract.model,
      prompt: [...lines, request.prompt].join("\n"), params, run: true, intent, referenceImageNodes: refs.image, referenceVideoNodes: refs.video,
      referenceAudioNodes: refs.audio, idempotencyKey: videoKey });
    const response = await readLibTvGeneration(call, projectId, receipt, signal);
    await assertCurrent();
    await fs.writeFile(request.outputPath, response.body, { signal });
    return { provider: "LibTV", taskId: receipt.task_id, projectId, nodeId: receipt.nodeId, resolution: receipt.plan?.preflight?.effectiveParameters?.resolution || "" };
  });
}

// Read-only zero-credit recovery for a failed/disconnected LibTV shotVideo task:
// Looks up the deterministic node(s) created by that taskId on the run's LibTV canvas,
// verifies task_status === SUCCEEDED, and downloads the already-generated MP4 without re-submitting.
export async function recoverLibTvShotVideo({
  runId,
  taskId,
  shotId,
  candidateCount = 1,
  outputPathForCandidate
}) {
  const signal = AbortSignal.timeout(120_000);
  const key = "mimo-" + String(taskId || "").trim();
  const count = Math.max(1, Math.min(4, Math.round(Number(candidateCount) || 1)));
  return withLibTv(async callTool => {
    const call = (name, args) => callTool(name, args, { signal });
    const projectId = await projectFor(call, runId);
    const projectData = await call("read_project", { projectId });
    const nodes = Array.isArray(projectData?.nodes) ? projectData.nodes : [];

    const expectedNames = [];
    for (let i = 0; i < count; i += 1) {
      const videoKey = `${key}-video-${i}`;
      expectedNames.push({
        candidateIndex: i,
        name: libTvNodeName(`${shotId}-${i + 1}`, videoKey)
      });
    }

    const matched = expectedNames.map((item) => {
      const node = nodes.find((n) => n?.type === "video" && String(n?.name || "") === item.name);
      return node ? { ...item, nodeId: node.nodeId || node.id } : null;
    }).filter(Boolean);

    if (!matched.length) {
      const err = new Error(`未在 LibTV 画布中找到 ${shotId} 该次任务对应的视频节点（预期名称：${expectedNames[0].name}）。`);
      err.code = "LIBTV_RECOVER_NODE_NOT_FOUND";
      err.httpStatus = 404;
      throw err;
    }

    const recovered = [];
    for (const item of matched) {
      const full = await call("read_node", { projectId, node: item.nodeId });
      const data = full?.node?.data || {};
      const remoteTaskId = String(data?.taskInfo?.taskId || "").trim();
      if (remoteTaskId) {
        const status = await call("task_status", { project_id: projectId, task_id: remoteTaskId });
        if (status?.outcome !== "SUCCEEDED") {
          if (status?.error || status?.outcome || status?.readiness === "TERMINAL_READY") {
            const err = new Error(`LibTV 远端任务未成功：${status?.error?.message || status?.result || status?.outcome || "生成失败"}`);
            err.code = "LIBTV_RECOVER_REMOTE_FAILED";
            err.httpStatus = 409;
            throw err;
          }
          const err = new Error("LibTV 远端视频仍在生成中，请稍后再点重试获取。");
          err.code = "LIBTV_RECOVER_STILL_RUNNING";
          err.httpStatus = 409;
          throw err;
        }
      }
      let rawUrl = data.originalUrl?.find?.(Boolean) || data.url?.find?.(Boolean) || "";
      if (!rawUrl && typeof data?.taskInfo?.taskResult === "string") {
        try {
          const parsed = JSON.parse(data.taskInfo.taskResult);
          rawUrl = parsed?.videos?.[0]?.originalPath || parsed?.videos?.[0]?.previewPath || "";
        } catch { /* ignore */ }
      }
      if (!rawUrl) {
        const err = new Error("LibTV 远端任务已完成，但尚未返回可下载的视频地址，请稍后再试。");
        err.code = "LIBTV_RECOVER_URL_MISSING";
        err.httpStatus = 409;
        throw err;
      }
      const res = await fetch(remoteUrl(rawUrl), { redirect: "error", signal });
      if (!res.ok) {
        throw new Error(`下载 LibTV 远端视频失败（HTTP ${res.status}）。`);
      }
      const outputPath = outputPathForCandidate(item.candidateIndex);
      await fs.writeFile(outputPath, res.body, { signal });
      recovered.push({
        candidateIndex: item.candidateIndex,
        outputPath,
        receipt: {
          provider: "LibTV",
          taskId: remoteTaskId || `recovered-${item.nodeId}`,
          projectId,
          nodeId: item.nodeId,
          resolution: String(data?.params?.resolution || "")
        }
      });
    }

    return { projectId, videos: recovered };
  });
}
