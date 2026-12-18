import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  beforeDurableProviderCall,
  currentDurableTaskContext,
  durableTaskHeartbeat
} from "./durable-task-context.js";
import {
  generateDreaminaDirectImages, generateDreaminaDirectVideo, resumeDreaminaDirectShotVideo,
  recoverDreaminaDirectShotVideo, directTaskHistory, directTaskStatus
} from "./dreamina-direct-media.js";
import { dreaminaConnection } from "./libtv-connection.js";
import {
  DREAMINA_SUPPORTED_IMAGE_RATIOS,
  DREAMINA_SUPPORTED_VIDEO_RATIOS,
   DREAMINA_WEB_HOME,
  dreaminaImageModelSpec,
  dreaminaVideoModelSpec,
  formatDreaminaCliError,
  normalizeDreaminaImageResolution,
  parseDreaminaJsonOutput
} from "./dreamina-cli.js";
import {
   DREAMINA_IMAGE_SIZE_TIERS,
  geminiImageAspectRatioFromSize
} from "../public/gemini-image-models.js";
import {
  isShotVideoResolutionOption,
  shotVideoCodeDefaultResolution
} from "../public/shot-video-resolutions.js";
import { ProductionStateError } from "./production-lineage.js";

const timeout = 30 * 60 * 1000;

const dreaminaProgress = progress => durableTaskHeartbeat(progress, { stallMs: timeout });

function validSubmitId(raw) {
  const id = String(raw || "").trim();
  if (!id || !/^[A-Za-z0-9._-]{1,160}$/.test(id)) {
    throw new Error("即梦未返回有效的任务编号（submit_id）。");
  }
  return id;
}

function extractResultMedia(payload) {
  const raw = payload?.result_json;
  if (!raw) return { images: [], videos: [] };
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : { images: [], videos: [] };
    } catch {
      return { images: [], videos: [] };
    }
  }
  return typeof raw === "object" ? raw : { images: [], videos: [] };
}

function formatTaskFailure(payload, model) {
  const combined = [payload?.fail_reason, payload?.guidance]
    .map(part => String(part || "").trim())
    .filter(Boolean)
    .join(" · ");
  if (/AigcComplianceConfirmationRequired|完成首次生成|ExceedConcurrencyLimit|\b1310\b/iu.test(combined)) {
    return formatDreaminaCliError(combined);
  }
  return `即梦生成失败：${(combined || model || "远端任务失败").slice(0, 320)}`;
}

function detectImageMime(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return "";
}

async function resolveDownloadedPaths(downloadDir, items, submitId, expectedKind) {
  const root = path.resolve(downloadDir);
  const resolved = [];
  for (const item of items) {
    if (typeof item?.path === "string" && item.path.trim()) {
      const candidate = path.resolve(root, item.path.trim());
      if (candidate !== root && candidate.startsWith(root + path.sep)) {
        const stat = await fs.stat(candidate).catch(() => null);
        if (stat?.isFile() && stat.size > 0) {
          resolved.push(candidate);
          continue;
        }
      }
    }
    resolved.push("");
  }
  if (resolved.every(Boolean)) return resolved;

  const entries = (await fs.readdir(root)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const prefix = `${submitId}_${expectedKind}_`;
  const fallbackFiles = [];
  for (const name of entries) {
    if (!name.startsWith(prefix)) continue;
    const full = path.join(root, name);
    const stat = await fs.stat(full).catch(() => null);
    if (stat?.isFile() && stat.size > 0) fallbackFiles.push(full);
  }
  return resolved.map((existing, idx) => existing || fallbackFiles[idx] || "").filter(Boolean);
}

async function downloadCompletedDreaminaTask({ connection, submitId, expectedKind, downloadDir, model }) {
  const { stdout } = await connection.exec([
    "query_result",
    `--submit_id=${submitId}`,
    `--download_dir=${downloadDir}`
  ], { timeoutMs: 180_000 });
  const payload = parseDreaminaJsonOutput(stdout, "即梦结果下载");
  if (payload.submit_id && payload.submit_id !== submitId) {
    throw new Error("即梦返回了其他任务的结果。");
  }
  if (payload.gen_status === "fail") {
    throw new Error(formatTaskFailure(payload, model));
  }
  if (payload.gen_status !== "success") {
    throw new Error("即梦任务尚未完成下载，请稍后重试。");
  }
  const media = extractResultMedia(payload);
  const items = expectedKind === "image" ? (media.images || []) : (media.videos || []);
  if (!Array.isArray(items) || !items.length) {
    throw new Error(`即梦任务已完成，但未返回可用的${expectedKind === "image" ? "图片" : "视频"}结果。`);
  }
  const files = await resolveDownloadedPaths(downloadDir, items, submitId, expectedKind);
  if (files.length < items.length) {
    throw new Error("即梦未能下载全部结果文件，请稍后点「重新获取结果」。");
  }
  return { files, items, payload };
}

async function pollAndDownloadDreaminaTask({ connection, check, submitId, initialPayload, expectedKind, downloadDir, model }) {
  let latest = initialPayload;
  for (;;) {
    await check();
    if (latest?.gen_status === "fail") {
      throw new Error(formatTaskFailure(latest, model));
    }
    if (latest?.gen_status === "success") {
      return downloadCompletedDreaminaTask({ connection, submitId, expectedKind, downloadDir, model });
    }
    const est = Number(latest?.estimated_remaining_seconds);
    if (Number.isFinite(est) && est >= 0) {
      await dreaminaProgress({
        progressStage: "generating",
        estimatedRemainingSeconds: Math.round(est)
      });
    }
    const waitMs = expectedKind === "image"
      ? 3000
      : (Number.isFinite(est) && est > 45 ? 10_000 : 5000);
    await delay(waitMs, undefined, { signal: connection.signal });
    await check();
    const { stdout } = await connection.exec([
      "query_result",
      `--submit_id=${submitId}`
    ], { timeoutMs: 60_000 });
    latest = parseDreaminaJsonOutput(stdout, "即梦任务查询");
    if (latest.submit_id && latest.submit_id !== submitId) {
      throw new Error("即梦返回了其他任务的结果。");
    }
  }
}

export const dreaminaImageClient = {
  async generateImagesStream(request, onEvent) {
    const context = currentDurableTaskContext();
    const deadline = AbortSignal.timeout(timeout);
    const connection = await dreaminaConnection(
      request.accountVersion,
      context?.signal ? AbortSignal.any([deadline, context.signal]) : deadline
    );
    if (connection.mode === "direct") {
      // The character canvas omits its standard 3:4 size.
      const input = request.characterReference && request.size === undefined ? {...request,size:"3:4"} : request;
      return generateDreaminaDirectImages(input,onEvent,connection);
    }
    const spec = dreaminaImageModelSpec(request.model);
    if (!spec) {
      throw new Error(`即梦官网不支持图片模型「${request.model || ""}」。`);
    }
    if (request.referenceImageDataUrl && !spec.supportsReference) {
      throw new Error(`即梦 ${spec.name} 仅支持文生图，带参考图请切换为图片 4.0 及以上模型（如 5.0）。`);
    }
    const count = Math.round(Number(request.count) || 1);
    if (!Number.isInteger(count) || count < 1 || count > 10) {
      throw new Error("即梦生图每批数量必须在 1–10 张之间。");
    }
    const ratio = request.size && DREAMINA_SUPPORTED_IMAGE_RATIOS.includes(request.size)
      ? request.size
      : geminiImageAspectRatioFromSize(request.size || "1728x2304");
    if (!DREAMINA_SUPPORTED_IMAGE_RATIOS.includes(ratio)) {
      throw new Error(`即梦生图不支持画幅「${ratio}」。`);
    }
    if (request.imageSize !== undefined && !DREAMINA_IMAGE_SIZE_TIERS.includes(String(request.imageSize).trim().toUpperCase())) {
      throw new Error(`即梦生图不支持分辨率「${request.imageSize}」。`);
    }
    const resolutionType = normalizeDreaminaImageResolution(spec.id, request.imageSize);
    if (!resolutionType) {
      throw new Error(`即梦 ${spec.name} 只支持 ${spec.resolutions.join(" / ")} 分辨率。`);
    }

    const check = async () => {
      connection.signal.throwIfAborted();
      connection.assertCurrent();
      await context?.assertFrozenContextCurrent?.();
    };

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-dreamina-img-"));
    let submitId = "";
    try {
      const downloadDir = path.join(tempDir, "downloads");
      await fs.mkdir(downloadDir, { recursive: true, mode: 0o700 });
      let subcommand = "text2image";
      const args = [];
      if (request.referenceImageDataUrl) {
        const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/u.exec(request.referenceImageDataUrl);
        if (!match) throw new Error("即梦参考图需要 PNG、JPEG 或 WebP。");
        const ext = match[1] === "jpeg" ? "jpg" : match[1];
        const refPath = path.join(tempDir, `reference.${ext}`);
        await fs.writeFile(refPath, Buffer.from(match[2], "base64"), { mode: 0o600 });
        subcommand = "image2image";
        args.push("--images", refPath);
      }
      args.push(
        `--prompt=${String(request.prompt || "")}`,
        `--ratio=${ratio}`,
        `--resolution_type=${resolutionType}`,
        `--model_version=${spec.id}`,
        `--generate_num=${count}`,
        "--poll=0"
      );

      await beforeDurableProviderCall(`dreamina_image_${spec.id}`, timeout);
      await check();
      context?.providerRequestStarted?.();
      const { stdout } = await connection.exec([subcommand, ...args], { timeoutMs: 120_000 });
      const submitted = parseDreaminaJsonOutput(stdout, "即梦生图提交");
      submitId = validSubmitId(submitted.submit_id);
      await dreaminaProgress({
        remoteTaskId: submitId,
        dreaminaReceipt: { provider: "Dreamina", submitId, model: spec.id },
        progressStage: "generating"
      });

      const { files, items } = await pollAndDownloadDreaminaTask({
        connection,
        check,
        submitId,
        initialPayload: submitted,
        expectedKind: "image",
        downloadDir,
        model: spec.id
      });

      // Seedream 3.0 can return a four-image batch even for --generate_num=1.
      // Publish only the requested slots. Keep other candidates on the original receipt.
      for (let i = 0; i < Math.min(count, files.length); i += 1) {
        const bytes = await fs.readFile(files[i]);
        const mime = detectImageMime(bytes);
        if (!mime) throw new Error("即梦返回的图片格式无法识别。");
        const item = items[i] || {};
        const size = Number(item.width) > 0 && Number(item.height) > 0
          ? `${item.width}x${item.height}`
          : "";
        await check();
        await onEvent({
          type: "image_generation.partial_succeeded",
          provider: "Dreamina",
          model: spec.id,
          image_index: i,
          b64_json: bytes.toString("base64"),
          mime_type: mime,
          ...(size ? { size } : {})
        });
      }
      await onEvent({
        type: "image_generation.completed",
        provider: "Dreamina",
        model: spec.id
      });
    } catch (error) {
      connection.signal.throwIfAborted();
      const suffix = submitId ? ` 可在即梦官网（${DREAMINA_WEB_HOME}）核对已提交任务 ${submitId}。` : "";
      throw new Error(error.message + suffix, { cause: error });
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
};

export async function generateDreaminaVideo(request, options, batch, assertCurrent) {
  const context = currentDurableTaskContext();
  const deadline = AbortSignal.timeout(timeout);
  const connection = await dreaminaConnection(
    options.accountVersion,
    context?.signal ? AbortSignal.any([deadline, context.signal]) : deadline
  );
  if (connection.mode === "direct") {
    const guarded = {...connection, assertCurrent:async () => {
      connection.assertCurrent();
      await assertCurrent?.();
    }};
    return generateDreaminaDirectVideo(request,guarded,batch);
  }
  const spec = dreaminaVideoModelSpec(request.model);
  if (!spec) {
    throw new Error(`即梦官网不支持视频模型「${request.model || ""}」。`);
  }
  const { candidateIndex, durationSeconds, aspectRatio } = request.parameters;
  if (!DREAMINA_SUPPORTED_VIDEO_RATIOS.includes(aspectRatio)) {
    throw new Error(`即梦视频不支持画幅「${aspectRatio}」，只支持 ${DREAMINA_SUPPORTED_VIDEO_RATIOS.join(" / ")}。`);
  }
  const resolution = request.parameters.resolution || shotVideoCodeDefaultResolution("Dreamina", spec.id) || "720p";
  if (!isShotVideoResolutionOption("Dreamina", spec.id, resolution)) {
    throw new Error(`即梦 ${spec.name} 不支持视频分辨率「${resolution}」。`);
  }
  const maxDuration = spec.id === "seedance2.5" ? 30 : 15;
  const duration = Number(durationSeconds);
  if (!Number.isInteger(duration) || duration < 4 || duration > maxDuration) {
    throw new Error(`即梦 ${spec.name} 的视频时长必须是 4–${maxDuration} 秒整数。`);
  }

  const images = [];
  const videos = [];
  const audios = [];
  for (const artifact of request.inputArtifacts || []) {
    if (artifact.mediaType === "image") images.push(artifact.path);
    else if (artifact.mediaType === "video") videos.push(artifact.path);
    else if (artifact.mediaType === "audio") audios.push(artifact.path);
  }
  if (spec.id !== "seedance2.5" && !images.length && !videos.length) {
    throw new Error("即梦全能参考模式至少需要一张参考图或一段参考视频。");
  }

  const check = async () => {
    connection.signal.throwIfAborted();
    connection.assertCurrent();
    await context?.assertFrozenContextCurrent?.();
    await assertCurrent?.();
  };

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-dreamina-vid-"));
  let submitId = "";
  try {
    const downloadDir = path.join(tempDir, "downloads");
    await fs.mkdir(downloadDir, { recursive: true, mode: 0o700 });
    const args = ["multimodal2video"];
    for (const img of images) args.push("--image", img);
    for (const vid of videos) args.push("--video", vid);
    for (const aud of audios) args.push("--audio", aud);
    args.push(
      `--prompt=${String(request.prompt || "")}`,
      `--duration=${duration}`,
      `--ratio=${aspectRatio}`,
      `--video_resolution=${resolution}`,
      `--model_version=${spec.id}`,
      "--poll=0"
    );

    await beforeDurableProviderCall(`dreamina_video_${candidateIndex + 1}`, timeout);
    await check();
    context?.providerRequestStarted?.();
    const { stdout } = await connection.exec(args, { timeoutMs: 180_000 });
    const submitted = parseDreaminaJsonOutput(stdout, "即梦视频提交");
    submitId = validSubmitId(submitted.submit_id);
    const receipt = {
      provider: "Dreamina",
      submitId,
      taskId: submitId,
      model: spec.id,
      resolution
    };
    batch.receipts ??= [];
    batch.receipts.push(receipt);
    await dreaminaProgress({
      remoteTaskId: submitId,
      dreaminaReceipt: receipt,
      dreaminaReceipts: [...batch.receipts],
      progressStage: "generating"
    });

    const { files } = await pollAndDownloadDreaminaTask({
      connection,
      check,
      submitId,
      initialPayload: submitted,
      expectedKind: "video",
      downloadDir,
      model: spec.id
    });
    if (files.length !== 1) {
      throw new Error("即梦未返回本候选唯一的视频文件。");
    }
    await check();
    await fs.copyFile(files[0], request.outputPath);
    return receipt;
  } catch (error) {
    connection.signal.throwIfAborted();
    const suffix = submitId ? ` 可在即梦官网查看已提交任务 ${submitId}，或稍后点「重新获取结果」。` : "";
    throw new Error(error.message + suffix, { cause: error });
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export function extractDreaminaVideoReceipts(progress, model = "") {
  const rawReceipts = Array.isArray(progress?.dreaminaReceipts) && progress.dreaminaReceipts.length
    ? progress.dreaminaReceipts
    : progress?.dreaminaReceipt
      ? [progress.dreaminaReceipt]
      : progress?.remoteTaskId
        ? [{ provider: "Dreamina", submitId: progress.remoteTaskId, taskId: progress.remoteTaskId, model }]
        : [];
  if (!rawReceipts.length || rawReceipts.some(r => r?.provider !== "Dreamina" || !(r.submitId || r.taskId))) {
    return [];
  }
  return rawReceipts;
}

function rejectDirectReceipts(receipts) {
  if (receipts.some(row => row.historyId || (!row.taskId && row.resolution))) {
    throw new ProductionStateError("请切回即梦直连账号找回原任务。",{httpStatus:409});
  }
}

export async function resumeDreaminaShotVideo({ accountVersion, progress, model, parameters, outputPathForCandidate }) {
  const rawReceipts = extractDreaminaVideoReceipts(progress, model);
  if (!rawReceipts.length) {
    throw new ProductionStateError("没有找到这次提交的即梦任务回执。", { httpStatus: 404 });
  }
  const context = currentDurableTaskContext();
  const deadline = AbortSignal.timeout(timeout);
  const connection = await dreaminaConnection(
    accountVersion,
    context?.signal ? AbortSignal.any([deadline, context.signal]) : deadline
  );
  const check = async () => {
    connection.signal.throwIfAborted();
    connection.assertCurrent();
    await context?.assertFrozenContextCurrent?.();
  };
  if (connection.mode === "direct") {
    return resumeDreaminaDirectShotVideo({connection,receipts:rawReceipts,model,parameters,outputPathForCandidate});
  }
  rejectDirectReceipts(rawReceipts);
  const firstId = validSubmitId(rawReceipts[0].submitId || rawReceipts[0].taskId);
  const normalizedReceipts = rawReceipts.map(raw => {
    const sid = validSubmitId(raw.submitId || raw.taskId);
    return {
      provider: "Dreamina",
      submitId: sid,
      taskId: sid,
      model: raw.model || model,
      ...(raw.resolution ? { resolution: raw.resolution } : {})
    };
  });
  await dreaminaProgress({
    remoteTaskId: firstId,
    dreaminaReceipt: normalizedReceipts[0],
    dreaminaReceipts: normalizedReceipts,
    progressStage: "generating"
  });
  const videos = [];
  for (const [index, receipt] of normalizedReceipts.entries()) {
    const submitId = receipt.submitId;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-dreamina-resume-"));
    try {
      const downloadDir = path.join(tempDir, "downloads");
      await fs.mkdir(downloadDir, { recursive: true, mode: 0o700 });
      await check();
      const { stdout } = await connection.exec([
        "query_result",
        `--submit_id=${submitId}`
      ], { timeoutMs: 60_000 });
      const initialPayload = parseDreaminaJsonOutput(stdout, "即梦任务查询");
      if (initialPayload.submit_id && initialPayload.submit_id !== submitId) {
        throw new ProductionStateError("即梦回执与这次提交的任务不一致。", { httpStatus: 409 });
      }
      const { files } = await pollAndDownloadDreaminaTask({
        connection,
        check,
        submitId,
        initialPayload,
        expectedKind: "video",
        downloadDir,
        model: receipt.model || model
      });
      if (files.length !== 1) {
        throw new ProductionStateError("即梦这次任务没有可唯一确定的成片，请到官网核对。", { httpStatus: 409 });
      }
      await check();
      const outputPath = outputPathForCandidate(index);
      await fs.copyFile(files[0], outputPath);
      videos.push({ candidateIndex: index, outputPath, receipt });
    } catch (error) {
      connection.signal.throwIfAborted();
      const suffix = submitId ? ` 可在即梦官网查看已提交任务 ${submitId}，或稍后点「重新获取结果」。` : "";
      const msg = String(error?.message || "");
      throw new Error(msg.includes("重新获取结果") ? msg : msg + suffix, { cause: error });
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  return { videos };
}

export async function recoverDreaminaShotVideo({ accountVersion, progress, model, parameters, outputPathForCandidate }) {
  const rawReceipts = extractDreaminaVideoReceipts(progress, model);
  if (!rawReceipts.length) {
    throw new ProductionStateError("没有找到这次提交的即梦任务回执。", { httpStatus: 404 });
  }
  const connection = await dreaminaConnection(accountVersion, AbortSignal.timeout(180_000));
  if (connection.mode === "direct") {
    return recoverDreaminaDirectShotVideo({connection,receipts:rawReceipts,model,parameters,outputPathForCandidate});
  }
  rejectDirectReceipts(rawReceipts);
  const videos = [];
  for (const [index, raw] of rawReceipts.entries()) {
    const submitId = validSubmitId(raw.submitId || raw.taskId);
    const { stdout } = await connection.exec([
      "query_result",
      `--submit_id=${submitId}`
    ], { timeoutMs: 60_000 });
    const statusPayload = parseDreaminaJsonOutput(stdout, "即梦任务查询");
    if (statusPayload.submit_id && statusPayload.submit_id !== submitId) {
      throw new ProductionStateError("即梦回执与这次提交的任务不一致。", { httpStatus: 409 });
    }
    if (statusPayload.gen_status === "fail") {
      throw new ProductionStateError(formatTaskFailure(statusPayload, model), { httpStatus: 409 });
    }
    if (statusPayload.gen_status !== "success") {
      throw new ProductionStateError("即梦尚未完成生成，请稍后重新获取结果。", { httpStatus: 409 });
    }
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-dreamina-recover-"));
    try {
      const { files } = await downloadCompletedDreaminaTask({
        connection,
        submitId,
        expectedKind: "video",
        downloadDir: tempDir,
        model
      });
      if (files.length !== 1) {
        throw new ProductionStateError("即梦这次任务没有可唯一确定的成片，请到官网核对。", { httpStatus: 409 });
      }
      connection.assertCurrent();
      const outputPath = outputPathForCandidate(index);
      await fs.copyFile(files[0], outputPath);
      const receipt = {
        provider: "Dreamina",
        submitId,
        taskId: submitId,
        model: raw.model || model,
        ...(raw.resolution ? { resolution: raw.resolution } : {})
      };
      videos.push({ candidateIndex: index, outputPath, receipt });
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  return { videos };
}

// The local account API never returns raw provider responses, prompts, or signed URLs.
function taskSummary(payload) {
  const media = extractResultMedia(payload);
  const queue = payload.queue_info || {};
  const status = String(payload.gen_status || "unknown");
  const numeric = n => Number.isFinite(n) && n >= 0 ? n : null;
  return {
    submitId: validSubmitId(payload.submit_id),
    status,
    type: payload.gen_task_type || null,
    queueStatus: queue.queue_status ?? null,
    queueIndex: numeric(queue.queue_idx),
    queueLength: numeric(queue.queue_length),
    estimatedRemainingSeconds: numeric(payload.estimated_remaining_seconds),
    failure: status === "fail" ? formatTaskFailure(payload) : null,
    reportedCredits: numeric(payload.credit_count),
    images: Array.isArray(media.images) ? media.images.length : 0,
    videos: Array.isArray(media.videos) ? media.videos.length : 0
  };
}

export async function dreaminaTaskHistory({version, limit = 20, offset = 0}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new ProductionStateError("请核对历史任务的查询范围。");
  }
  const connection = await dreaminaConnection(version, AbortSignal.timeout(30_000));
  if (connection.mode === "direct") return directTaskHistory(connection,limit,offset);
  const {stdout} = await connection.exec(["list_task", "--limit="+limit, "--offset="+offset]);
  connection.assertCurrent();
  const raw = stdout.trim();
  let list;
  try { list = JSON.parse(raw); } catch { /* reject malformed provider data */ }
  if (!Array.isArray(list)) throw new ProductionStateError("即梦未返回历史任务列表。", {httpStatus:502});
  return {tasks:list.map(taskSummary)};
}

export async function dreaminaTaskStatus({version,submitId}) {
  const id = validSubmitId(submitId);
  const connection = await dreaminaConnection(version, AbortSignal.timeout(60_000));
  if (connection.mode === "direct") return directTaskStatus(connection,id);
  const {stdout} = await connection.exec(["query_result","--submit_id="+id]);
  connection.assertCurrent();
  const result = parseDreaminaJsonOutput(stdout, "即梦任务查询");
  if (result.submit_id !== id) throw new ProductionStateError("即梦任务回执不匹配。", {httpStatus:409});
  return taskSummary(result);
}

export async function withDreaminaDownload({version,submitId,kind,index=0}, consume) {
  if (!["image","video"].includes(kind) || !Number.isInteger(index) || index < 0) {
    throw new ProductionStateError("即梦下载类型或序号无效。");
  }
  const id = validSubmitId(submitId);
  const connection = await dreaminaConnection(version, AbortSignal.timeout(180_000));
  const downloadDir = await fs.mkdtemp(path.join(os.tmpdir(), "mimo-jm-result-"));
  try {
    if (connection.mode === "direct") {
      const {bytes,type} = await directTaskStatus(connection,id,{kind,index});
      const file = path.join(downloadDir,"result");
      await fs.writeFile(file,bytes,{flag:"wx",mode:0o600,signal:connection.signal});
      const handle = await fs.open(file,"r");
      try {
        connection.assertCurrent();
        return await consume({handle,type,size:bytes.length,signal:connection.signal});
      } finally { await handle.close(); }
    }
    const {files,payload} = await downloadCompletedDreaminaTask({
      connection, submitId:id, expectedKind:kind, downloadDir
    });
    connection.assertCurrent();
    if (payload.submit_id !== id || !files[index]) throw new ProductionStateError("未找到匹配的即梦任务结果。",{httpStatus:404});
    const root = await fs.realpath(downloadDir);
    const file = await fs.realpath(files[index]);
    if (!file.startsWith(root + path.sep)) throw new ProductionStateError("即梦下载文件路径无效。");
    const handle = await fs.open(file,"r");
    try {
      const header = Buffer.alloc(16);
      await handle.read(header,0,16,0);
      const type = kind === "image" ? detectImageMime(header) : header.toString("ascii",4,8) === "ftyp" ? "video/mp4" : "";
      if (!type) throw new ProductionStateError("即梦下载媒体格式不匹配。",{httpStatus:502});
      const size = (await handle.stat()).size;
      connection.assertCurrent();
      return await consume({handle, type, size, signal:connection.signal});
    } finally { await handle.close(); }
  } finally {
    await fs.rm(downloadDir,{recursive:true,force:true});
  }
}
