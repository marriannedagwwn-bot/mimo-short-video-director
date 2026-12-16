import { isMediaOutputAspectRatio } from "../public/animation-plan-settings.js";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { currentDurableTaskContext, beforeDurableProviderCall } from "./durable-task-context.js";
import { stopDirect, directResult } from "./libtv-direct.js";
import { usesDirectLibTv, directSession, withLibTv } from "./libtv-connection.js";
import { ProductionStateError } from "./production-lineage.js";
import { ModelPipelineError } from "./model-errors.js";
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

// Some LibTV deployments report an unsupported method after a canvas write.
// Look for the node from this exact request before interpreting the failure.
async function findLibTvWrittenNode(call, args, type) {
  const {nodes} = await call("read_project", {projectId:args.projectId});
  const matches = (nodes || []).filter(node => node.type === type && node.name === args.name);
  if (matches.length !== 1) return null;
  const id = matches[0].nodeId || matches[0].id;
  if (!id) return null;
  const {node} = await call("read_node", {projectId:args.projectId, node:id});
  return node?.data ? {id, data:node.data} : null;
}

const unsupportedDomainMethod = error => /\bDOMAIN_METHOD_UNSUPPORTED\b/.test(error?.message || "");
const taskContextUnavailable = error => /\bTASK_CONTEXT_UNAVAILABLE\b/.test(error?.message || "");

function libTvNodeMediaUrl(data) {
  const direct = libTvMediaUrl(data);
  if (direct) return direct;
  if (typeof data?.taskInfo?.taskResult === "string") {
    try {
      const parsed = JSON.parse(data.taskInfo.taskResult);
      return parsed?.videos?.[0]?.originalPath || parsed?.videos?.[0]?.previewPath || "";
    } catch { /* ignore */ }
  }
  return "";
}

function libTvNodeRecoveryStatus(data, rawUrl) {
  const info = data?.taskInfo || {};
  const failedReason = String(info.failedReason || "").trim();
  const statusNum = Number(info.status);
  if (statusNum === 3 || failedReason) {
    return { outcome: "FAILED", error: { message: failedReason || "生成失败" } };
  }
  if (info.loading === true || statusNum === 0 || statusNum === 1) {
    return { outcome: "" };
  }
  if (statusNum === 2 && info.loading === false) {
    return { outcome: "SUCCEEDED", hasUrl: Boolean(rawUrl) };
  }
  throw new ProductionStateError(
    `LibTV 无法通过 task_status 查询跨会话任务（TASK_CONTEXT_UNAVAILABLE），且画布节点状态无法唯一判定（status=${String(info.status ?? "")}）。`,
    { code: "LIBTV_RECOVER_STATUS_UNKNOWN", httpStatus: 502 }
  );
}

function libTvMediaUrl(data) {
  for (const source of [data?.originalUrl, data?.url]) {
    const values = Array.isArray(source) ? source : [source];
    const url = values.find(value => typeof value === "string" && value.trim());
    if (url) return url;
  }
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
    let receipt;
    try {
      receipt = await call("upload_media", args);
    } catch (error) {
      if (!unsupportedDomainMethod(error)) throw error;
      const node = await findLibTvWrittenNode(call, args, mediaType);
      const source = libTvMediaUrl(node?.data);
      if (source) {
        const file = await fetch(remoteUrl(source), {redirect:"error", signal});
        if (file.ok && createHash("sha1").update(Buffer.from(await file.arrayBuffer())).digest("hex") === sha1) return node.id;
      }
      throw Error("LibTV 挂载参考素材时返回 DOMAIN_METHOD_UNSUPPORTED，未能在原项目核实「" + filename + "」。本次生成尚未提交。", {cause:error});
    }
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
export function extractMcpProgressPercent(notification) {
  if (!notification || typeof notification !== "object") return null;
  if (typeof notification.message === "string") {
    const match = /(\d{1,3})\s*%/u.exec(notification.message);
    if (match) {
      const pct = Number(match[1]);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) return Math.min(99, Math.max(0, pct));
    }
  }
  const progress = Number(notification.progress);
  const total = Number(notification.total);
  if (Number.isFinite(total) && total > 0 && Number.isFinite(progress) && progress >= 0) {
    return Math.min(99, Math.max(0, Math.round((progress / total) * 100)));
  }
  // MCP `notifications/progress` without `total` uses `progress` >= 1 as an unbounded counter
  // (e.g. elapsed seconds or poll ticks), not a percentage. Only accept (0, 1) ratios.
  if (Number.isFinite(progress) && progress > 0 && progress < 1) {
    return Math.min(99, Math.max(1, Math.round(progress * 100)));
  }
  return null;
}

export function createLibTvSubmitProgressTracker({ projectId, candidateIndex = 0, candidateCount = 1, onHeartbeat }) {
  const safeIndex = Math.max(0, Number(candidateIndex) || 0);
  const safeCount = Math.max(1, Number(candidateCount) || 1);
  let seenAuthoritativeNode = false;
  let maxNodePercent = null;
  let maxMcpPercent = null;
  let lastSubmitOverall = null;
  let discoveredNodeId = "";
  let discoveredRemoteTaskId = "";

  const push = (pct, extra = {}, source = "node") => {
    if (extra.libTvNodeId) discoveredNodeId = extra.libTvNodeId;
    if (extra.remoteTaskId) discoveredRemoteTaskId = extra.remoteTaskId;
    const patch = {
      libTvProjectId: projectId,
      progressStage: "generating",
      ...(discoveredNodeId ? { libTvNodeId: discoveredNodeId } : {}),
      ...(discoveredRemoteTaskId ? { remoteTaskId: discoveredRemoteTaskId } : {}),
      ...extra
    };
    const isNode = source === "node";
    if (isNode && pct !== null && pct > 0) {
      seenAuthoritativeNode = true;
    }
    let effectiveCandidatePercent = null;
    if (isNode && pct !== null && pct > 0) {
      maxNodePercent = maxNodePercent === null ? pct : Math.max(maxNodePercent, pct);
      effectiveCandidatePercent = maxNodePercent;
    } else if (!isNode && !seenAuthoritativeNode && pct !== null && pct > 0) {
      maxMcpPercent = maxMcpPercent === null ? pct : Math.max(maxMcpPercent, pct);
      effectiveCandidatePercent = maxMcpPercent;
    }
    if (effectiveCandidatePercent !== null) {
      const overall = Math.min(99, Math.max(1, Math.round(((safeIndex + effectiveCandidatePercent / 100) / safeCount) * 100)));
      if (overall !== lastSubmitOverall || extra.libTvNodeId || extra.remoteTaskId) {
        lastSubmitOverall = overall;
        patch.progressPercent = overall;
        patch.candidateProgressPercent = effectiveCandidatePercent;
        patch.progressSource = "provider";
        onHeartbeat?.(patch);
      }
      return;
    }
    if (extra.libTvNodeId || extra.remoteTaskId) {
      onHeartbeat?.(patch);
    }
  };

  return {
    push,
    getDiscoveredNodeId: () => discoveredNodeId,
    getDiscoveredRemoteTaskId: () => discoveredRemoteTaskId,
    getMaxCandidatePercent: () => (seenAuthoritativeNode ? maxNodePercent : (maxNodePercent ?? maxMcpPercent))
  };
}

export function extractLibTvProgressPercent(task, nodeData) {
  const parseField = (raw, allowUnitFloat = false) => {
    if (raw === null || raw === undefined || raw === "") return null;
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return null;
    if (allowUnitFloat && num > 0 && num < 1) return Math.min(99, Math.max(1, Math.round(num * 100)));
    return Math.min(99, Math.max(0, Math.round(num)));
  };
  for (const [value, unitFloat] of [
    [task?.progressPercent, false],
    [task?.progress_percent, false],
    [task?.progress, true]
  ]) {
    const parsed = parseField(value, unitFloat);
    if (parsed !== null) return parsed;
  }
  const info = nodeData?.taskInfo;
  if (info && typeof info === "object") {
    const statusNum = Number(info.status);
    const terminal = info.loading === false || statusNum === 2 || statusNum === 3;
    if (!terminal) {
      for (const [value, unitFloat] of [
        [info.progressPercent, false],
        [info.progress_percent, false],
        [info.progress, true]
      ]) {
        const parsed = parseField(value, unitFloat);
        if (parsed !== null) return parsed;
      }
    }
  }
  return null;
}

export function formatLibTvFailureReason(task, nodeData) {
  const nodeReason = String(nodeData?.taskInfo?.failedReason || "").trim();
  if (nodeReason) return nodeReason;
  const direct = String(task?.error?.message || "").trim();
  if (direct) return direct;
  const summary = String(task?.error?.summary || "").trim();
  if (summary) {
    const nestedMsg = /['"]message['"]\s*:\s*['"]([^'"]+)['"]/u.exec(summary)?.[1];
    if (nestedMsg) {
      if (/copyright/iu.test(nestedMsg)) return "生成视频可能涉及版权限制，请调整描述或素材后重试";
      if (/sensitive|policy|safety|nsfw/iu.test(nestedMsg)) return "生成内容触发平台安全审核限制，请调整描述或素材后重试";
      return nestedMsg;
    }
    return summary;
  }
  const code = String(task?.error?.code || "").trim();
  if (code === "REVIEW_REJECTED") return "生成内容未通过平台审核，请调整描述或素材后重试";
  return String(code || task?.result || task?.outcome || "未知原因").trim();
}

export async function readLibTvGeneration(call, projectId, receipt, signal, options = {}) {
  const taskId = receipt.task_id;
  const node = receipt.nodeId || receipt.operationResult?.subjectNodeId;
  if (!taskId || !node || taskId.startsWith("cop_")) throw new Error("LibTV 尚未确认生成任务。");
  const candidateIndex = Math.max(0, Number(options.candidateIndex) || 0);
  const candidateCount = Math.max(1, Number(options.candidateCount) || 1);
  const heartbeat = (patch) => currentDurableTaskContext()?.heartbeat?.({ libTvProjectId: projectId, ...patch }, { stallMs: timeoutMs });
  await heartbeat({ libTvNodeId: node, remoteTaskId: String(taskId), progressStage: "generating" });
  let maxCandidatePercent = Number.isFinite(Number(options.initialMaxCandidatePercent))
    ? Number(options.initialMaxCandidatePercent)
    : null;
  let lastReportedOverall = null;
  for (;;) {
    signal.throwIfAborted();
    const task = await call("task_status", { project_id: projectId, task_id: taskId });
    if (task.outcome === "SUCCEEDED") break;
    if (task.error || task.outcome || task.readiness === "TERMINAL_READY") {
      let failedNodeData = null;
      try {
        failedNodeData = (await call("read_node", { projectId, node }))?.node?.data || null;
      } catch { /* ignore lookup failure when building error diagnostics */ }
      throw new Error("LibTV 生成失败 · " + formatLibTvFailureReason(task, failedNodeData));
    }
    let candidatePercent = extractLibTvProgressPercent(task, null);
    if (candidatePercent === null) {
      try {
        const snapshot = await call("read_node", { projectId, node });
        candidatePercent = extractLibTvProgressPercent(task, snapshot?.node?.data);
      } catch {
        if (signal.aborted) throw signal.reason;
      }
    }
    if (candidatePercent !== null && candidatePercent > 0) {
      maxCandidatePercent = maxCandidatePercent === null ? candidatePercent : Math.max(maxCandidatePercent, candidatePercent);
      const overall = Math.min(99, Math.max(1, Math.round(((candidateIndex + maxCandidatePercent / 100) / candidateCount) * 100)));
      if (overall !== lastReportedOverall) {
        lastReportedOverall = overall;
        await heartbeat({
          progressPercent: overall,
          candidateProgressPercent: maxCandidatePercent,
          progressSource: "provider",
          progressStage: "generating"
        });
      }
    }
    await delay(2500, undefined, { signal });
  }
  await heartbeat({
    progressStage: "downloading",
    ...(candidateIndex + 1 >= candidateCount
      ? { progressPercent: 99, progressSource: "provider" }
      : {})
  });
  const data = (await call("read_node", { projectId, node })).node?.data;
  if (String(data?.taskInfo?.taskId) !== String(taskId)) throw new Error("LibTV 节点已换成另一笔任务，无法绑定到本次生成。");
  const raw = libTvMediaUrl(data);
  if (!raw) throw new Error("LibTV 任务已完成，尚未返回媒体文件。");
  const result = await fetch(remoteUrl(raw), { redirect: "error", signal });
  if (!result.ok) throw new Error("下载 LibTV 结果失败（HTTP " + result.status + "）。");
  return result;
}

async function writeResponseStreamWithProgress(response, outputPath, signal, onProgress = null) {
  signal?.throwIfAborted();
  const totalBytes = Number(response.headers?.get?.("content-length") || 0);
  if (!response.body || typeof response.body[Symbol.asyncIterator] !== "function") {
    const buffer = Buffer.from(await response.arrayBuffer());
    signal?.throwIfAborted();
    await fs.writeFile(outputPath, buffer, { signal });
    if (typeof onProgress === "function") await onProgress(99, buffer.length, buffer.length);
    return;
  }
  const handle = await fs.open(outputPath, "w");
  let received = 0;
  let lastPercent = -1;
  let lastReportAt = 0;
  try {
    for await (const chunk of response.body) {
      signal?.throwIfAborted();
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      await handle.write(buf);
      received += buf.length;
      if (typeof onProgress === "function" && Number.isFinite(totalBytes) && totalBytes > 0) {
        const pct = Math.min(99, Math.max(1, Math.round((received / totalBytes) * 100)));
        const now = Date.now();
        if (pct !== lastPercent && (pct - lastPercent >= 5 || now - lastReportAt >= 600 || pct >= 99)) {
          lastPercent = pct;
          lastReportAt = now;
          await onProgress(pct, received, totalBytes);
        }
      }
    }
  } catch (error) {
    await handle.close().catch(() => {});
    await fs.rm(outputPath, { force: true }).catch(() => {});
    throw error;
  }
  await handle.close();
}

export async function cancelLibTvTask(projectId, taskId, { localTaskId = "", shotId = "", candidateIndex = 0 } = {}) {
  const pid = String(projectId || "").trim();
  let tid = String(taskId || "").trim();
  if (pid.startsWith("direct-")) {
    if (!tid) return {requested:false,ok:false,error:"未记录远端订单号。"};
    return stopDirect(await directSession(AbortSignal.timeout(12000)),pid,tid);
  }
  if (!pid) return { requested: false, ok: false };
  const signal = AbortSignal.timeout(8000);
  if (!tid) {
    const cleanLocalId = String(localTaskId || "").trim();
    const cleanShotId = String(shotId || "").trim();
    if (!cleanLocalId || !cleanShotId) return { requested: false, ok: false };
    const idx = Math.max(0, Math.round(Number(candidateIndex) || 0));
    const nodeName = libTvNodeName(`${cleanShotId}-${idx + 1}`, `mimo-${cleanLocalId}-video-${idx}`);
    return withLibTv(async callTool => {
      let snap;
      try {
        snap = await callTool("read_node", { projectId: pid, node: nodeName }, { signal });
      } catch {
        return { requested: false, ok: true, stoppedBeforeSubmit: true };
      }
      const foundTaskId = String(snap?.node?.data?.taskInfo?.taskId || "").trim();
      if (!foundTaskId || foundTaskId.startsWith("cop_")) {
        return { requested: false, ok: true, stoppedBeforeSubmit: true };
      }
      await callTool("task_cancel", { project_id: pid, task_id: foundTaskId }, { signal });
      return { requested: true, ok: true, remoteTaskId: foundTaskId };
    }, { signal });
  }
  await withLibTv(callTool => callTool("task_cancel", { project_id: pid, task_id: tid }, { signal }), { signal });
  return { requested: true, ok: true, remoteTaskId: tid };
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
async function fetchDirectMedia(result, signal) {
  const response = await fetch(remoteUrl(result.url),{signal,redirect:"error"});
  if (!response.ok) throw Error("LibTV 直连素材下载失败，HTTP "+response.status);
  return response;
}

async function directImages(request,onEvent,key,signal) {
  const session = await directSession(signal);
  const spec = {type:"image",model:request.model,reference:!!(request.referenceImageDataUrl || request.requireReferenceEdit),
    ratio:isMediaOutputAspectRatio(request.size) ? request.size : geminiImageAspectRatioFromSize(request.size),
    resolution:request.imageSize};
  const {model,count,prompt} = request;
  const assets=[],cache=new Map();
  if (spec.reference) {
    const match=/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/isu.exec(request.referenceImageDataUrl || "");
    if (!match) throw Error("请提供 PNG、JPEG 或 WebP 参考图。");
    assets.push({mediaType:"image",mimeType:match[1],bytes:Buffer.from(match[2],"base64")});
  }
  for (let index=0;index<count;index++) {
    const result = await directResult(session,{spec,prompt,key:key+"-image-"+index,index,count,assets,cache,assertCurrent:()=>session.signal.throwIfAborted()});
    const response = await fetchDirectMedia(result,session.signal);
    const bytes = Buffer.from(await response.arrayBuffer());
    const mime = bytes.subarray(0,4).equals(Buffer.from([137,80,78,71])) ? "image/png" : bytes[0]===255 && bytes[1]===216
      ? "image/jpeg" : bytes.toString("ascii",8,12)==="WEBP" ? "image/webp" : "";
    if (!mime) throw Error("LibTV 直连图片格式无效。");
    session.signal.throwIfAborted();
    await onEvent({type:"image_generation.partial_succeeded",provider:"LibTV",model,image_index:index,
      b64_json:bytes.toString("base64"),mime_type:mime});
  }
  await onEvent({type:"image_generation.completed",provider:"LibTV",model});
}

export const libTvImageClient = {
  async generateImagesStream(request, onEvent) {
    const { key, signal } = execution();
    signal.throwIfAborted();
    if (await usesDirectLibTv()) return directImages(request,onEvent,key,signal);
    return withLibTv(async callTool => {
      const call = (name, args) => callTool(name, args, { signal });
      signal.throwIfAborted();
      const projectId = await projectFor(call, request.libTvRunId || key);
      signal.throwIfAborted();
      await currentDurableTaskContext()?.heartbeat?.({
        libTvProjectId: projectId,
        progressStage: request.referenceImageDataUrl ? "uploading" : "submitting",
        progressSource: "stage"
      }, { stallMs: timeoutMs });
      const { inputContract: contract } = await call("get_model", { model: request.model });
      if (contract?.modality !== "image") throw new Error("所选模型不支持 LibTV 生图。");
      if (request.requireReferenceEdit && !contract.parameterSchemas?.edit) throw new Error("所选 LibTV 图片模型不支持参考图编辑。");
      const refs = [];
      if (request.referenceImageDataUrl) {
        signal.throwIfAborted();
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
        signal.throwIfAborted();
        await beforeDurableProviderCall("libtv_image_" + i, timeoutMs);
        signal.throwIfAborted();
        currentDurableTaskContext()?.providerRequestStarted?.();
        const imageKey = key + "-image-" + i;
        const nodeName = libTvNodeName("参考图 " + (i + 1), imageKey);
        let receipt;
        try {
          receipt = await call("create_node", { projectId, name: nodeName, nodeType: "image", model: contract.model, prompt, params,
            left: refs, run: true, idempotencyKey: imageKey });
          const res = await readLibTvGeneration(call, projectId, receipt, signal);
          const bytes = Buffer.from(await res.arrayBuffer());
          const mime = bytes.subarray(0,4).equals(Buffer.from([137,80,78,71])) ? "image/png" : bytes[0] === 255 && bytes[1] === 216 ? "image/jpeg"
            : bytes.toString("ascii",8,12) === "WEBP" ? "image/webp" : "";
          if (!mime) throw new Error("LibTV 返回的图片格式无法识别。");
          await onEvent({ type: "image_generation.partial_succeeded", provider: "LibTV", model: request.model, image_index: i,
            b64_json: bytes.toString("base64"), mime_type: mime });
        } catch (error) {
          if (signal.aborted) {
            try {
              const cancelSignal = AbortSignal.timeout(5000);
              let cancelTaskId = String(receipt?.task_id || "").trim();
              if (!cancelTaskId || cancelTaskId.startsWith("cop_")) {
                const snap = await callTool("read_node", { projectId, node: nodeName }, { signal: cancelSignal }).catch(() => null);
                const found = String(snap?.node?.data?.taskInfo?.taskId || "").trim();
                cancelTaskId = found && !found.startsWith("cop_") ? found : "";
              }
              if (cancelTaskId) {
                await callTool("task_cancel", { project_id: projectId, task_id: cancelTaskId }, { signal: cancelSignal });
              }
            } catch { /* best-effort remote cancel on the same MCP session */ }
          }
          throw error;
        }
      }
      await onEvent({ type: "image_generation.completed", provider: "LibTV", model: request.model });
    }, { signal });
  }
};
function libTvReferenceFilename(asset) {
  const label = asset.filename || path.basename(asset.path);
  // The prepared file's extension comes from the data URL's MIME type. Library labels can be extensionless.
  const extension = path.extname(asset.path).toLowerCase();
  const labelExtension = path.extname(label).toLowerCase().replace(/^\.jpeg$/u, ".jpg");
  if (!extension || extension === ".bin" || labelExtension === extension) return label;
  return label + extension;
}

export async function generateLibTvVideo(request, runId, uploaded = new Map(), assertCurrent = async () => {}) {
  const { key, signal } = execution();
  signal.throwIfAborted();
  if (await usesDirectLibTv()) {
    const session = await directSession(signal);
    const {durationSeconds:duration,aspectRatio:ratio,resolution,candidateIndex:index=0,candidateCount:count=1} = request.parameters;
    const assets = request.inputArtifacts;
    const durations = type => assets.filter(a=>a.mediaType===type).map(a=>a.durationSeconds);
    const spec = {type:"video",model:request.model,reference:assets.length>0,duration,ratio,resolution,
      imageCount:assets.filter(a=>a.mediaType==="image").length,videoDurations:durations("video"),audioDurations:durations("audio")};
    const result = await directResult(session,{spec,prompt:request.prompt,key:key+"-video-"+index,index,count,assets,cache:uploaded,assertCurrent});
    await assertCurrent();
    const response = await fetchDirectMedia(result,session.signal);
    await writeResponseStreamWithProgress(response,request.outputPath,session.signal);
    return result.receipt;
  }
  return withLibTv(async callTool => {
    const call = (name, args, opts = {}) => callTool(name, args, { signal, ...opts });
    signal.throwIfAborted();
    const projectId = await projectFor(call, runId || key);
    signal.throwIfAborted();
    await currentDurableTaskContext()?.heartbeat?.({
      libTvProjectId: projectId,
      progressStage: request.inputArtifacts.length ? "uploading" : "submitting",
      progressSource: "stage"
    }, { stallMs: timeoutMs });
    const { inputContract: contract } = await call("get_model", { model: request.model });
    const intent = request.inputArtifacts.length ? "reference" : "generate";
    const schema = contract?.parameterSchemas?.[intent];
    if (contract?.modality !== "video" || !schema) throw new Error("该 LibTV 模型不支持本镜要求的" + (intent === "reference" ? "全能参考" : "文生视频") + "模式。");
    const params = controls(schema, { duration: request.parameters.durationSeconds, ratio: request.parameters.aspectRatio, count: 1, resolution: request.parameters.resolution });
    const refs = { image: [], video: [], audio: [] };
    const lines = [];
    for (const [i, asset] of request.inputArtifacts.entries()) {
      signal.throwIfAborted();
      const cacheKey = projectId + "/" + i + "/" + asset.path;
      let node = uploaded.get(cacheKey);
      if (!node) {
        const bytes = await fs.readFile(asset.path);
        signal.throwIfAborted();
        node = await attachLibTvMedia(call, projectId, bytes, libTvReferenceFilename(asset), asset.mediaType, key + "-ref-" + i, signal);
        uploaded.set(cacheKey, node);
      }
      refs[asset.mediaType].push(node);
      const kind = { image: "图片", video: "视频", audio: "音频" }[asset.mediaType];
      lines.push(kind + refs[asset.mediaType].length + " = {{Node " + node + "}}");
    }
    signal.throwIfAborted();
    await assertCurrent();
    await currentDurableTaskContext()?.heartbeat?.({ libTvProjectId: projectId, progressStage: "submitting", progressSource: "stage" }, { stallMs: timeoutMs });
    await beforeDurableProviderCall("libtv_video_submit", timeoutMs);
    signal.throwIfAborted();
    currentDurableTaskContext()?.providerRequestStarted?.();
    const videoKey = key + "-video-" + request.parameters.candidateIndex;
    const candidateNumber = (Number(request.parameters.candidateIndex) || 0) + 1;
    const args = { projectId, name: libTvNodeName(request.parameters.shotId + "-" + candidateNumber, videoKey), model: contract.model,
      prompt: [...lines, request.prompt].join("\n"), params, run: true, intent, referenceImageNodes: refs.image, referenceVideoNodes: refs.video,
      referenceAudioNodes: refs.audio, idempotencyKey: videoKey };
    let receipt;
    const candidateIndex = Math.max(0, Number(request.parameters.candidateIndex) || 0);
    const candidateCount = Math.max(1, Number(request.parameters.candidateCount) || 1);
    const submitProgress = createLibTvSubmitProgressTracker({
      projectId,
      candidateIndex,
      candidateCount,
      onHeartbeat: (patch) => {
        void currentDurableTaskContext()?.heartbeat?.(patch, { stallMs: timeoutMs })?.catch?.(() => {});
      }
    });

    // LibTV MCP generate_video(run=true) blocks until the remote generation finishes.
    // Poll read_node(args.name) as the authoritative progress source (matching LibTV's web canvas)
    // while keeping MCP notifications/progress strictly as a fallback before node progress arrives.
    const watchController = new AbortController();
    const watchSignal = AbortSignal.any([signal, watchController.signal]);
    const watchTask = (async () => {
      try {
        await delay(3000, undefined, { signal: watchSignal });
        while (!watchSignal.aborted) {
          try {
            const snap = await callTool("read_node", { projectId, node: args.name }, { signal: watchSignal });
            const nodeObj = snap?.node || {};
            const data = nodeObj.data || {};
            const nextNodeId = String(nodeObj.nodeId || nodeObj.id || "");
            const nextTaskId = String(data?.taskInfo?.taskId || "");
            const extra = {};
            if (nextNodeId && nextNodeId !== submitProgress.getDiscoveredNodeId()) {
              extra.libTvNodeId = nextNodeId;
            }
            if (nextTaskId && !nextTaskId.startsWith("cop_") && nextTaskId !== submitProgress.getDiscoveredRemoteTaskId()) {
              extra.remoteTaskId = nextTaskId;
            }
            const pct = extractLibTvProgressPercent(null, data);
            submitProgress.push(pct, extra, "node");
          } catch {
            if (watchSignal.aborted) break;
          }
          await delay(3000, undefined, { signal: watchSignal });
        }
      } catch { /* watch stopped when generate_video settled */ }
    })();

    try {
      receipt = await call("generate_video", args, {
        onprogress: (notification) => {
          const pct = extractMcpProgressPercent(notification);
          submitProgress.push(pct, pct !== null ? {} : { progressStage: "generating" }, "mcp");
        }
      });
    } catch (error) {
      if (signal.aborted) {
        try {
          const cancelSignal = AbortSignal.timeout(5000);
          let cancelTaskId = submitProgress.getDiscoveredRemoteTaskId();
          if (!cancelTaskId) {
            const snap = await callTool("read_node", { projectId, node: args.name }, { signal: cancelSignal }).catch(() => null);
            const found = String(snap?.node?.data?.taskInfo?.taskId || "").trim();
            if (found && !found.startsWith("cop_")) cancelTaskId = found;
          }
          if (cancelTaskId) {
            await callTool("task_cancel", { project_id: projectId, task_id: cancelTaskId }, { signal: cancelSignal });
          }
        } catch { /* best-effort remote cancel on the same MCP session */ }
        throw error;
      }
      if (!unsupportedDomainMethod(error)) throw error;
      const node = await findLibTvWrittenNode(call, args, "video");
      const taskId = node?.data.taskInfo?.taskId;
      if (!taskId) throw Error("LibTV 提交视频时返回 DOMAIN_METHOD_UNSUPPORTED，原项目里暂未查到本次视频订单。可稍后点「重新获取结果」查询。", {cause:error});
      receipt = {task_id:String(taskId), nodeId:node.id};
    } finally {
      watchController.abort();
      await watchTask;
    }
    const response = await readLibTvGeneration(call, projectId, receipt, signal, {
      candidateIndex,
      candidateCount,
      initialMaxCandidatePercent: submitProgress.getMaxCandidatePercent()
    });
    await assertCurrent();
    await writeResponseStreamWithProgress(response, request.outputPath, signal, (downloadPercent) => (
      currentDurableTaskContext()?.heartbeat?.({
        libTvProjectId: projectId,
        progressStage: "downloading",
        progressSource: "provider",
        downloadPercent,
        ...(candidateIndex + 1 >= candidateCount ? { progressPercent: 99 } : {})
      }, { stallMs: timeoutMs })
    ));
    return { provider: "LibTV", taskId: receipt.task_id, projectId, nodeId: receipt.nodeId, resolution: receipt.plan?.preflight?.effectiveParameters?.resolution || "" };
  }, { signal });
}

async function existingLibTvProjects(call, runId) {
  const name = "MiMo 导演 · " + runId;
  const ids = new Set();
  const pageSize = 100;
  for (let page = 1; ; page++) {
    const {data} = await call("list_projects", {name, page, pageSize});
    if (!Array.isArray(data?.projectMetaList)) {
      throw new ProductionStateError("LibTV 未返回项目列表，暂时无法查询视频。", {code:"LIBTV_RECOVER_LOOKUP_UNAVAILABLE", httpStatus:502});
    }
    const rows = data.projectMetaList;
    for (const row of rows) if (row.name === name && row.uuid) ids.add(row.uuid);
    if (rows.length < pageSize || page * pageSize >= data.total) return [...ids];
  }
}

// Read-only recovery for a failed/disconnected LibTV shotVideo task:
// Looks up the deterministic node(s) created by that taskId on the run's LibTV canvas,
// verifies task_status === SUCCEEDED, and downloads the already-generated MP4 without re-submitting.
export async function recoverLibTvShotVideo({
  runId,
  taskId,
  shotId,
  projectId: originalProjectId,
  candidateCount = 1,
  outputPathForCandidate
}) {
  const signal = AbortSignal.timeout(120_000);
  const key = "mimo-" + String(taskId || "").trim();
  const count = Math.max(1, Math.min(4, Math.round(Number(candidateCount) || 1)));
  if (originalProjectId?.startsWith("direct-")) {
    const session = await directSession(signal);
    if (originalProjectId !== "direct-"+session.auth.user) throw Error("请切回原 LibTV 直连账号再获取。");
    const videos = [];
    for (let index=0;index<count;index++) {
      const result = await directResult(session,{spec:{type:"video"},
        index,count,key:key+"-video-"+index,recover:true});
      if (!result) continue;
      const outputPath = outputPathForCandidate(index);
      const response = await fetchDirectMedia(result,session.signal);
      await writeResponseStreamWithProgress(response,outputPath,session.signal);
      videos.push({candidateIndex:index,outputPath,receipt:result.receipt});
    }
    if (!videos.length) throw Error("未找到本次直连任务回执。");
    return {projectId:originalProjectId,videos};
  }
  return withLibTv(async callTool => {
    const call = async (name, args) => {
      // Only read operations reach this recovery path.
      for (let attempt = 0; ; attempt++) {
        try {
          return await callTool(name, args, { signal });
        } catch (error) {
          if (!unsupportedDomainMethod(error)) throw error;
          if (attempt > 0) throw new ModelPipelineError("LibTV 查询接口暂时不可用（DOMAIN_METHOD_UNSUPPORTED）。请稍后重新获取结果。", {
            code: "LIBTV_RECOVER_LOOKUP_UNAVAILABLE", category: "provider", origin: "provider", httpStatus: 503, retryable: true, cause: error
          });
          await delay(400, undefined, { signal });
        }
      }
    };

    const expectedNames = [];
    for (let i = 0; i < count; i += 1) {
      const videoKey = `${key}-video-${i}`;
      expectedNames.push({
        candidateIndex: i,
        name: libTvNodeName(`${shotId}-${i + 1}`, videoKey)
      });
    }

    const projectIds = originalProjectId ? [originalProjectId] : await existingLibTvProjects(call, runId);
    const matched = [];
    for (const projectId of projectIds) {
      const {nodes} = await call("read_project", {projectId});
      if (!Array.isArray(nodes)) throw new ProductionStateError("LibTV 未返回节点列表，暂时无法查询视频。", {
        code: "LIBTV_RECOVER_LOOKUP_UNAVAILABLE", httpStatus: 502
      });
      for (const item of expectedNames) {
        for (const node of nodes.filter(node => node?.type === "video" && node.name === item.name)) {
          if (node.nodeId || node.id) matched.push({...item, nodeId: node.nodeId || node.id, projectId});
        }
      }
    }

    if (!matched.length) {
      throw new ProductionStateError(`LibTV 暂未找到 ${shotId} 本次提交的视频节点，目前没有可取回的视频。`, {
        code: "LIBTV_RECOVER_NODE_NOT_FOUND", httpStatus: 404
      });
    }
    if (new Set(matched.map(item => item.candidateIndex)).size !== matched.length ||
        matched.some(item => item.projectId !== matched[0].projectId)) {
      throw new ProductionStateError("LibTV 返回多个匹配的项目或节点，无法确定原视频。", {
        code: "LIBTV_RECOVER_NODE_AMBIGUOUS", httpStatus: 409
      });
    }

    const projectId = matched[0].projectId;
    const recovered = [];
    for (const item of matched) {
      const full = await call("read_node", { projectId, node: item.nodeId });
      const data = full?.node?.data || {};
      const remoteTaskId = String(data?.taskInfo?.taskId || "").trim();
      if (!remoteTaskId || remoteTaskId.startsWith("cop_")) {
        throw new ProductionStateError("LibTV 原节点还没有可核实的视频订单，请稍后重新获取结果。", {
          code: "LIBTV_RECOVER_ORDER_MISSING", httpStatus: 409
        });
      }
      let rawUrl = libTvNodeMediaUrl(data);
      let status;
      try {
        status = await call("task_status", { project_id: projectId, task_id: remoteTaskId });
      } catch (error) {
        if (!taskContextUnavailable(error)) throw error;
        // LibTV MCP 的 task_status 只查当前服务端会话发起的订单；服务重启或换会话后返回
        // TASK_CONTEXT_UNAVAILABLE，官方提示改读 read_node 结果核验，不可重复提交。
        status = libTvNodeRecoveryStatus(data, rawUrl);
      }
      if (status?.outcome !== "SUCCEEDED") {
        if (status?.error || status?.outcome || status?.readiness === "TERMINAL_READY") {
          throw new ProductionStateError(`LibTV 远端任务未成功：${status?.error?.message || status?.result || status?.outcome || "生成失败"}`, {
            code: "LIBTV_RECOVER_REMOTE_FAILED", httpStatus: 409
          });
        }
        throw new ProductionStateError("LibTV 远端视频仍在生成中，请稍后重新获取结果。", {
          code: "LIBTV_RECOVER_STILL_RUNNING", httpStatus: 409
        });
      }
      if (!rawUrl) rawUrl = libTvNodeMediaUrl(data);
      if (!rawUrl) {
        throw new ProductionStateError("LibTV 远端任务已完成，但尚未返回可下载的视频地址，请稍后再试。", {
          code: "LIBTV_RECOVER_URL_MISSING", httpStatus: 409
        });
      }
      const res = await fetch(remoteUrl(rawUrl), { redirect: "error", signal });
      if (!res.ok) {
        throw new ModelPipelineError(`下载 LibTV 远端视频失败（HTTP ${res.status}）。`, {
          code: "LIBTV_RECOVER_DOWNLOAD_FAILED", category: "provider", origin: "provider", httpStatus: 502, retryable: true
        });
      }
      const outputPath = outputPathForCandidate(item.candidateIndex);
      await fs.writeFile(outputPath, res.body, { signal });
      recovered.push({
        candidateIndex: item.candidateIndex,
        outputPath,
        receipt: {
          provider: "LibTV",
          taskId: remoteTaskId,
          projectId,
          nodeId: item.nodeId,
          resolution: String(data?.params?.resolution || data?.params?.settings?.resolution || "")
        }
      });
    }

    return { projectId, videos: recovered };
  });
}
