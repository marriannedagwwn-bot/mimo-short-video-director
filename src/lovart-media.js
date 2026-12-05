import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { beforeDurableProviderCall, currentDurableTaskContext, durableTaskHeartbeat } from "./durable-task-context.js";
import { lovartConnection } from "./libtv-connection.js";
import { lovartAssetUrl, lovartCatalog, uploadLovartFile } from "./lovart-api.js";
import { geminiImageAspectRatioFromSize } from "../public/gemini-image-models.js";
import { ProductionStateError } from "./production-lineage.js";

const timeout = 20 * 60 * 1000;
const pending = new Map();

// Recording a receipt or quote must not reset the remote deadline to the local idle timeout.
const lovartProgress = progress => durableTaskHeartbeat(progress, {stallMs:timeout});

export function lovartQuotes(version, runId) {
  return [...pending.values()].filter(row => row.version === version && row.runId === runId).map(row => row.quote);
}

export function decideLovartQuote({id, version, runId, accept}) {
  const row = pending.get(id);
  if (!row || version !== row.version || runId !== row.runId || typeof accept !== "boolean") {
    throw new ProductionStateError("这笔 Lovart 报价已失效。", {httpStatus:409});
  }
  row.assertCurrent();
  pending.delete(id);
  row.decide(accept);
}

async function waitForApproval({version, runId, assertCurrent}, quote, signal) {
  const id = randomUUID();
  const {promise, resolve} = Promise.withResolvers();
  const abort = () => resolve(false);
  signal.throwIfAborted();
  try {
    pending.set(id, {version, runId, assertCurrent, quote:{...quote,id}, decide:resolve});
    signal.addEventListener("abort", abort, {once:true});
    await lovartProgress({lovartQuote:{...quote,id,version}});
    const yes = await promise;
    signal.throwIfAborted();
    if (!yes) throw Error(quote.kind === "video-plan" ? "已停止在原 Lovart 项目继续生成视频。" : "已取消这笔 Lovart 生成报价。");
    assertCurrent();
  } finally {
    signal.removeEventListener("abort", abort);
    pending.delete(id);
  }
}

function remoteId(id, kind) {
  if (typeof id !== "string" || !/^[A-Za-z0-9._-]{1,160}$/.test(id)) throw Error("Lovart 未返回有效的" + kind + "编号。");
  return id;
}

function lastAssistantReply(result) {
  return result.items?.findLast(item => item.type === "assistant" && typeof item.text === "string")?.text || "";
}

async function startSession({accountVersion, runId, model, type, references, label, assertCurrent}) {
  const context = currentDurableTaskContext();
  const deadline = AbortSignal.timeout(timeout);
  const connection = await lovartConnection(accountVersion, context?.signal ? AbortSignal.any([deadline,context.signal]) : deadline);
  const {signal} = connection;
  const check = async () => {
    signal.throwIfAborted();
    connection.assertCurrent();
    await context?.assertFrozenContextCurrent?.();
    await assertCurrent?.();
  };
  const catalog = await lovartCatalog();
  const entry = catalog[type === "image" ? "images" : "videos"].find(item => item.id === model);
  if (!entry) throw Error("所选模型已不在 Lovart 的" + (type === "image" ? "图片" : "视频") + "目录中。");
  const {call} = connection;
  const mode = await call("/mode/query");
  if (!mode || typeof mode !== "object") throw Error("Lovart 未返回当前账号的积分模式，生成尚未提交。");
  if (mode.unlimited) throw Error("当前 Lovart 账号使用无限模式，请在官网切换到积分快速模式后再生成。");
  await check();
  const project = await call("/project/save", {body:{project_id:"", canvas:"", project_cover_list:[], pic_count:0,
    project_type:3, project_name:"MiMo · " + label}});
  const projectId = remoteId(project?.project_id, "项目");
  const attachments = [];
  for (const ref of references) {
    await check();
    const bytes = ref.path ? await fs.readFile(ref.path) : ref.bytes;
    const url = await uploadLovartFile(call, bytes, ref.filename, ref.mime);
    attachments.push(url.href);
  }
  return {call, check, connection, signal, projectId, attachments, runId, model, name:entry.name, type, label, receipts:[]};
}

async function downloadLovartArtifact(artifact, result, model, signal) {
  const actualTool = artifact.tool_name || result.tool_name;
  if (typeof actualTool === "string" && actualTool.startsWith("generate_") && actualTool !== model) {
    throw Error("Lovart 返回的生成模型与所选模型不符。");
  }
  const url = lovartAssetUrl(artifact.content);
  const response = await fetch(url, {redirect:"error", signal, headers:{Referer:"https://www.lovart.ai/"}});
  if (!response.ok || !response.body) throw Error("Lovart 结果下载失败（HTTP " + response.status + "）。");
  return response;
}

export async function recoverLovartShotVideo({accountVersion, progress, model, outputPathForCandidate}) {
  // Older tasks recorded just the last submitted thread.
  const receipts = progress?.lovartReceipts || [progress?.lovartReceipt];
  if (!receipts.length || receipts.some(r => r?.provider !== "Lovart" || !r.taskId || !r.projectId)) {
    throw new ProductionStateError("没有找到这次提交的 Lovart 任务回执。", {httpStatus:404});
  }
  const {call, signal, assertCurrent} = await lovartConnection(accountVersion, AbortSignal.timeout(120_000));
  const videos = [];
  for (const [index, receipt] of receipts.entries()) {
    const query = {thread_id:receipt.taskId};
    const result = await call("/chat/result", {method:"GET", query});
    if (result.thread_id !== receipt.taskId || (result.project_id && result.project_id !== receipt.projectId)) {
      throw new ProductionStateError("Lovart 回执与这次提交的任务不一致。", {httpStatus:409});
    }
    if (result.status === "abort") throw new ProductionStateError("Lovart 已中止这次生成。", {httpStatus:409});
    if (result.failures?.length) throw new ProductionStateError("Lovart 生成失败：" + String(result.failures[0]?.message || model).slice(0,250), {httpStatus:409});
    if (result.status !== "done" || result.pending_confirmation) throw new ProductionStateError("Lovart 尚未完成，请稍后重新获取结果。", {httpStatus:409});
    const artifacts = (result.items || []).flatMap(item => item.artifacts || []).filter(item => item.type === "video");
    if (artifacts.length !== 1) throw new ProductionStateError("Lovart 这次回复没有可唯一确定的成片，请查看原项目。", {httpStatus:409});
    const response = await downloadLovartArtifact(artifacts[0], result, model, signal);
    assertCurrent();
    const outputPath = outputPathForCandidate(index);
    await fs.writeFile(outputPath, response.body, {signal});
    videos.push({candidateIndex:index, outputPath, receipt});
  }
  return {videos};
}

async function generate(session, prompt, candidate) {
  const {call, check, connection, signal, projectId, type, model, attachments, runId, label} = session;
  await beforeDurableProviderCall("lovart_" + type + "_" + candidate, timeout);
  await check();
  const category = type.toUpperCase();
  currentDurableTaskContext()?.providerRequestStarted?.();
  const toolConfig = {include_tools:[model], prefer_tool_categories:{[category]:[model]}};
  const submitted = await call("/chat", {body:{prompt, project_id:projectId, attachments, tool_config:toolConfig}});
  const threadId = remoteId(submitted?.thread_id, "任务");
  const query = {thread_id:threadId};
  const receipt = {provider:"Lovart", projectId, taskId:threadId};
  let confirmedQuote, continuedPlan = false, doneOnce = false;
  try {
    session.receipts.push(receipt);
    await lovartProgress({lovartReceipt:receipt, lovartReceipts:[...session.receipts]});
    for (;;) {
      connection.assertCurrent();
      const status = await call("/chat/status", {method:"GET", query});
      if (status.status === "abort") throw Error("Lovart 已中止生成。");
      const result = await call("/chat/result", {method:"GET", query});
      if ((result.thread_id && result.thread_id !== threadId) || (result.project_id && result.project_id !== projectId)) throw Error("Lovart 返回了其他任务的结果。");
      if (result.failures?.length) throw Error("Lovart 报告模型或参考素材被拒绝：" + String(result.failures[0]?.message || result.failures[0]?.reason || model).slice(0,250));
      if (result.pending_confirmation) {
        const offer = result.pending_confirmation;
        const cost = offer.estimated_cost;
        const quoteIdentity = JSON.stringify([offer.id || null, cost, offer.tool_name || null]);
        if (offer.tool_name?.startsWith("generate_") && offer.tool_name !== model) throw Error("Lovart 的报价与所选模型不符。");
        if (confirmedQuote !== quoteIdentity) {
          if ((typeof cost !== "number" && (typeof cost !== "string" || !/^\d+(\.\d+)?$/.test(cost))) ||
              !Number.isFinite(Number(cost)) || Number(cost) < 0) throw Error("Lovart 要求确认扣费，但未提供有效报价。");
          await waitForApproval({...connection,runId}, {model:session.name,label,candidate,cost:Number(cost)}, signal);
          const latest = (await call("/chat/result", {method:"GET", query})).pending_confirmation;
          if (!latest || JSON.stringify([latest.id || null, latest.estimated_cost, latest.tool_name || null]) !== quoteIdentity) {
            throw Error("Lovart 报价已变化，已停止本次确认。");
          }
          await check();
          await call("/chat/confirm", {body:query});
          await lovartProgress({lovartQuote:null});
          confirmedQuote = quoteIdentity;
        }
        doneOnce = false;
      } else if (status.status === "done" && doneOnce) {
        const artifacts = (result.items || []).flatMap(item => item.artifacts || []).filter(item => item.type === type);
        if (type === "video" && artifacts.length === 0) {
          const reply = lastAssistantReply(result);
          if (/无法.{0,8}(?:预先报价|预估.{0,6}积分)|承担实际扣费/i.test(reply)) {
            throw Error("Lovart 未提供本次视频的积分报价，尚未确认生成。");
          }
          const isPlan = /分镜|场景规划|storyboard|shot plan/i.test(reply) && /请确认|确认后|please confirm|confirm (?:the|this|before)/i.test(reply);
          if (isPlan && !continuedPlan && !confirmedQuote) {
            await waitForApproval({...connection,runId}, {kind:"video-plan",model:session.name,label,candidate}, signal);
            await check();
            const latest = await call("/chat/result", {method:"GET", query});
            // A web client can advance the same thread while the canvas is waiting.
            if ((latest.thread_id && latest.thread_id !== threadId) || (latest.project_id && latest.project_id !== projectId)) {
              throw Error("Lovart 返回了其他任务的结果。");
            }
            const latestStatus = latest.status || (await call("/chat/status", {method:"GET", query})).status;
            if (latestStatus !== "done" || latest.pending_confirmation || latest.failures?.length ||
                lastAssistantReply(latest) !== reply || latest.items?.some(item => item.artifacts?.some(artifact => artifact.type === "video"))) {
              doneOnce = false;
              continue;
            }
            const next = await call("/chat", {body:{project_id:projectId, thread_id:threadId, tool_config:toolConfig,
              prompt:"请沿用本对话最初提供的镜头、时长、画幅和参考素材，立即调用 " + model + " 完成一条连续的视频。所有分镜都是这条视频内部的节拍。只生成一个视频文件。请保留平台的积分报价确认。"}});
            if (next?.thread_id !== threadId) throw Error("Lovart 的续办回执与原任务不符，请在官网核对。");
            continuedPlan = true;
            doneOnce = false;
            await lovartProgress({lovartQuote:null});
            continue;
          }
          const images = (result.items || []).flatMap(item => item.artifacts || []).filter(item => item.type === "image").length;
          throw Error("Lovart " + (isPlan ? "返回了待确认的分镜方案" : "结束了此次回复") +
            (images ? "和 " + images + " 张图片" : "") + "，尚无视频。");
        }
        if (artifacts.length !== 1) throw Error("Lovart 未返回本候选唯一的" + (type === "image" ? "图片" : "视频") + "。");
        await check();
        const response = await downloadLovartArtifact(artifacts[0], result, model, signal);
        return {response, receipt};
      } else doneOnce = status.status === "done";
      await delay(5000, undefined, {signal});
    }
  } catch (error) {
    signal.throwIfAborted();
    throw Error(error.message + " 可在 Lovart 官网项目 " + projectId + " 查看已提交的任务 " + threadId + "。", {cause:error});
  }
}

export const lovartImageClient = {
  async generateImagesStream(request, onEvent) {
    const references = [];
    if (request.referenceImageDataUrl) {
      const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(request.referenceImageDataUrl);
      if (!match) throw Error("Lovart 参考图需要 PNG、JPEG 或 WebP。");
      references.push({bytes:Buffer.from(match[2], "base64"), filename:"reference." + match[1], mime:"image/" + match[1]});
    }
    const session = await startSession({...request, type:"image", references, label:request.label || "画布图片"});
    const ratio = request.size?.includes(":") ? request.size : geminiImageAspectRatioFromSize(request.size || "1728x2304");
    const prompt = ["使用 " + session.name + " 生成一张图片，画幅 " + ratio + "。" + (references.length ? "请使用所附参考素材。" : "") + "如指定模型无法完成，请停止。",request.prompt].join("\n");
    for (let i = 0; i < request.count; i++) {
      const {response} = await generate(session, prompt, i + 1);
      const bytes = Buffer.from(await response.arrayBuffer());
      const mime = bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")) ? "image/png" :
        bytes[0] === 255 && bytes[1] === 216 ? "image/jpeg" :
        bytes.toString("ascii",0,4) === "RIFF" && bytes.toString("ascii",8,12) === "WEBP" ? "image/webp" : "";
      if (!mime) throw Error("Lovart 返回的图片格式无法识别。");
      await session.check();
      await onEvent({type:"image_generation.partial_succeeded",provider:"Lovart",model:request.model,image_index:i,b64_json:bytes.toString("base64"),mime_type:mime});
    }
    await onEvent({type:"image_generation.completed", provider:"Lovart", model:request.model});
  }
};

export async function generateLovartVideo(request, options, batch, assertCurrent) {
  const {shotId, candidateIndex, durationSeconds, aspectRatio} = request.parameters;
  if (!batch.session) {
    const references = request.inputArtifacts.map(ref => ({
      path:ref.path, filename:path.basename(ref.path), mime:ref.mimeType || "application/octet-stream"
    }));
    batch.session = await startSession({model:request.model, type:"video", references, label:shotId,
      accountVersion:options.accountVersion, runId:options.runId, assertCurrent});
  }
  const session = batch.session;
  const prompt = ["请直接调用 " + request.model + "（" + session.name + "）生成一条 " + durationSeconds + " 秒、画幅 " + aspectRatio +
    " 的完整视频。下文是已定稿的拍摄内容，全部时段属于同一个视频文件。跳过规划稿、分镜图和预览图，保留平台的积分报价确认。" +
    (session.attachments.length ? "请按顺序使用所附素材。" : "") + "如指定模型无法完成，请停止。",request.prompt].join("\n");
  const {response,receipt} = await generate(session, prompt, candidateIndex + 1);
  await fs.writeFile(request.outputPath, response.body, {signal:session.signal});
  return receipt;
}
