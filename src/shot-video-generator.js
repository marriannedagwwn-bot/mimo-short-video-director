import { isMediaOutputAspectRatio } from "../public/animation-plan-settings.js";
import { PREVIOUS_SHOT_REFERENCE_FRAME_COUNT } from "../public/shot-video-continuity.js";
import { metaVideoReferenceIssue } from "../public/meta-video.js";
import { geminiOmniReferenceIssue } from "../public/gemini-omni-video.js";
import { veoDurationConstraintIssue, veoReferenceIssue } from "../public/veo-video.js";
import fs from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  ALL_REFERENCE_MAX_AUDIOS,
  ALL_REFERENCE_MAX_IMAGES,
  ALL_REFERENCE_MAX_VIDEO_BYTES,
  ALL_REFERENCE_MAX_REQUEST_BYTES,
  ALL_REFERENCE_MAX_VIDEOS,
  ALL_REFERENCE_MEDIA_MAX_SECONDS,
  ALL_REFERENCE_MEDIA_MIN_SECONDS,
  ALL_REFERENCE_MEDIA_TOTAL_SECONDS,
  MINIMAX_H3_MAX_TOTAL_ASSETS,
  resolveAllReferenceLimits
} from "../public/all-reference-limits.js";
import { assertMiniMaxH3Duration } from "./minimax-h3-prompt.js";
import { createUniqueDirectory } from "./unique-directory.js";
import {
  buildReferenceManifestText,
  mediaFilenameSegment,
  normalizeShotVideoContinuityReferenceMode,
  SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
} from "./shot-video-continuity.js";
import {
  assertShotVideoDurationSupported,
  inferShotVideoProvider,
  isShotVideoModelAllowed,
  LOCAL_H3_CONTEXT_IR_ERROR_PREFIX,
  LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_MESSAGE,
  normalizeShotVideoGenerationMode,
  normalizeShotVideoProvider,
  resolveShotVideoRequestResolution,
  resolveShotVideoSetting,
  SHOT_VIDEO_PROVIDER_NAMES_TEXT,
  shotVideoRuntimeConfig
} from "./shot-video-providers.js";
import { ProductionStateError } from "./production-lineage.js";
import { afterDurableProviderCall, beforeDurableProviderCall, currentDurableTaskContext } from "./durable-task-context.js";
import { generateLovartVideo } from "./lovart-media.js";
import { directModelSpec, dreaminaPublicCatalogSpecs } from "./dreamina-direct-models.js";
import { usesDreaminaDirect } from "./libtv-connection.js";
import { unverifiedReference } from "./dreamina-direct-media.js";
import { generateDreaminaVideo } from "./dreamina-media.js";
import { generateLibTvVideo } from "./libtv-media.js";
import { assertWorkspaceMediaLifetime, requireWorkspaceMediaDirectory } from "./workspace-media-lifetime.js";

const execFileAsync = promisify(execFile);

export class ShotVideoConfigError extends Error {}
export class ShotVideoProviderError extends Error {}

const SHOT_VIDEO_ASPECT_RATIOS = Object.freeze(["9:16", "16:9"]);

export function normalizeShotVideoAspectRatio(value, { defaultValue = "9:16" } = {}) {
  const normalized = String(value || "").trim();
  if (!normalized) return defaultValue;
  if (!SHOT_VIDEO_ASPECT_RATIOS.includes(normalized)) {
    throw new ShotVideoConfigError(`aspectRatio 只允许 ${SHOT_VIDEO_ASPECT_RATIOS.join(" 或 ")}`);
  }
  return normalized;
}

export async function generateShotVideo(options = {}) {
  const shot = options.shot || {};
  // 只认 Seedance、MiniMax 与本地 H3。显式点名了别的供应商（例如已删除的可灵 / VideoHTTP）就明确失败，
  // 不悄悄改用默认供应商。
  const requestedProviderName = String(options.videoProvider || "").trim();
  if (requestedProviderName && !normalizeShotVideoProvider(requestedProviderName)) {
    throw new ShotVideoConfigError(`不支持镜头视频供应商“${requestedProviderName}”：只支持 ${SHOT_VIDEO_PROVIDER_NAMES_TEXT}。`);
  }
  const requestedSetting = resolveShotVideoSetting({
    provider: options.videoProvider,
    model: options.videoModel
  });
  const requestedRuntime = shotVideoRuntimeConfig(requestedSetting.provider, process.env, requestedSetting.model);
  const configPath = options.configPath || requestedRuntime.configPath || "";
  const config = await loadProviderConfig(configPath);
  const explicitProvider = normalizeShotVideoProvider(options.videoProvider);
  const configProvider = inferShotVideoProvider({
    model: options.videoModel || config.videoModel || config.model,
    preset: config.providerPreset || config.preset
  });
  // 原来「给了配置文件、认不出是哪家、也没指定供应商」会当成自定义 VideoHTTP；VideoHTTP 已删除，
  // 这里明确失败，不拿默认供应商去套一份认不出的配置文件。
  if (options.configPath && !explicitProvider && !configProvider) {
    throw new ShotVideoConfigError(`供应商配置文件 ${options.configPath} 认不出是 ${SHOT_VIDEO_PROVIDER_NAMES_TEXT} 中的哪一家（看 videoModel / providerPreset），请求也没有指定供应商。`);
  }
  const videoProvider = explicitProvider || configProvider || requestedSetting.provider;
  const providerDefaultModel = shotVideoRuntimeConfig(videoProvider).model;
  const videoModel = String(
    options.videoModel
    || config.videoModel
    || config.model
    || providerDefaultModel
    || requestedSetting.model
    || ""
  ).trim();
  const providerRuntime = shotVideoRuntimeConfig(videoProvider, process.env, videoModel);
  const generationMode = normalizeShotVideoGenerationMode(options.generationMode);
  const continuityReferenceMode = normalizeShotVideoContinuityReferenceMode(options.continuityReferenceMode);
  const directDreamina = videoProvider === "Dreamina" && await usesDreaminaDirect(options.accountVersion);
  if (directDreamina && options.referenceAssets?.some(asset => !["image","video","audio"].includes(asset.mediaType))) {
    throw new ShotVideoConfigError(unverifiedReference);
  }
  const directSpec = directDreamina ? directModelSpec(await dreaminaPublicCatalogSpecs({
    signal:currentDurableTaskContext()?.signal
  }),"video",videoModel) : undefined;
  const aspectRatio = (directDreamina || videoProvider === "LibTV") && isMediaOutputAspectRatio(options.aspectRatio)
    ? options.aspectRatio : normalizeShotVideoAspectRatio(options.aspectRatio);
  const miniMaxH3Runtime = videoProvider === "MiniMax" && videoModel === "MiniMax-H3";
  // 本地 H3 与云端 H3 是同一个模型：混合参考素材总数同样最多 12 项（Context-IR 也按这个收）。
  const localH3Runtime = videoProvider === "LocalH3";
  const hasSkipContextIr = Object.hasOwn(options, "localH3SkipContextIr") && options.localH3SkipContextIr !== undefined;
  if (hasSkipContextIr && typeof options.localH3SkipContextIr !== "boolean") {
    throw new ShotVideoConfigError("localH3SkipContextIr 必须是布尔值。");
  }
  const localH3SkipContextIr = options.localH3SkipContextIr === true;
  if (localH3SkipContextIr && !localH3Runtime) {
    throw new ShotVideoConfigError("跳过 Context-IR 直出选项仅适用于本地 H3（LocalH3）。");
  }
  // 镜头时长由 Plan 唯一决定；这里只复核当前供应商能不能原样渲染它。
  // H3 保留自己的诊断码，其余供应商走统一能力表，都不做任何钳制。
  if (miniMaxH3Runtime) {
    try {
      assertMiniMaxH3Duration(shot.durationSeconds, "shot.durationSeconds");
    } catch (error) {
      throw new ShotVideoConfigError(error.message);
    }
  } else {
    assertShotVideoDurationSupported(videoProvider, videoModel, shot.durationSeconds, {
      directSpec,
      path: "shot.durationSeconds",
      ErrorType: ShotVideoConfigError
    });
  }
  // 只剩全能参考一种模式（2026-10-11 删除首尾帧 first_last_frame）。没带或带了别的模式都明确失败，
  // 不静默改写成全能参考。
  if (!generationMode) {
    throw new ShotVideoConfigError(
      `镜头视频只支持全能参考（all_reference）模式，本次请求的 generationMode 为“${String(options.generationMode ?? "")}”；首尾帧（first_last_frame）模式已删除，不会改用其他模式。`
    );
  }
  if (!isShotVideoModelAllowed(videoProvider, videoModel, directSpec)) {
    throw new ShotVideoConfigError(`${videoProvider} 不支持视频模型“${videoModel}”。`);
  }
  if (
    continuityReferenceMode === SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
    && !options.trustedPreviousShotReference
  ) {
    throw new ShotVideoConfigError("上一镜抽帧缺少当前 Plan 签发的受信视频来源。");
  }
  if (videoProvider === "MetaAI") {
    const issue = metaVideoReferenceIssue(options.referenceAssets || []);
    if (issue) throw new ShotVideoConfigError(issue);
    if (!providerRuntime.localKeyConfigured) throw new ShotVideoConfigError("请先启动 Mac 上的 Meta AI 本地视频接口。");
  } else if (!["LibTV","Lovart","Dreamina"].includes(videoProvider) && !(localH3Runtime && localH3SkipContextIr) && !providerAuthConfigured(config, providerRuntime)) {
    throw new ShotVideoConfigError(localH3Runtime
      ? "未配置 MINIMAX_API_KEY：本地 H3 出片前要先调 MiniMax 的 Context-IR 预处理提示词。"
      : videoProvider === "GeminiOmni"
        ? "未配置 GEMINI_API_KEY：Google Gemini Omni 视频生成复用 GEMINI_API_KEY，请在 .env 中配置。"
        : videoProvider === "Veo"
          ? "未配置 Vertex AI OAuth 凭据：请设置 VERTEX_SERVICE_ACCOUNT_KEY_FILE（或 GOOGLE_APPLICATION_CREDENTIALS）、VERTEX_ACCESS_TOKEN，或设置 VERTEX_USE_GCLOUD_AUTH=true。"
          : `未配置 ${videoProvider} API Key。请设置对应 provider API Key，或在 provider config 中提供认证信息。`);
  }
  if (!videoEndpointConfigured(config, providerRuntime)) {
    throw new ShotVideoConfigError(localH3Runtime
      ? "未配置本地 H3 的 ComfyUI 地址（LOCAL_H3_COMFYUI_URL，经 SSH 隧道通常是 http://127.0.0.1:8188）。"
      : videoProvider === "Veo"
        ? "未配置 VERTEX_PROJECT_ID（或 VEO_VIDEO_ENDPOINT）：请设置 Google Cloud 项目 ID 后再使用 Veo 3.1。"
        : `未配置 ${videoProvider} 全能参考视频生成服务。请设置对应 provider endpoint/API Key，或设置 provider config 指向有效 JSON。`);
  }
  assertAllReferenceRequestSize(options);
  if (videoProvider === "GeminiOmni") {
    const extraImageCount = continuityReferenceMode === SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
      ? PREVIOUS_SHOT_REFERENCE_FRAME_COUNT
      : 0;
    const issue = geminiOmniReferenceIssue(options.referenceAssets || [], { extraImageCount });
    if (issue) throw new ShotVideoConfigError(issue);
  }
  if (videoProvider === "Veo") {
    const extraImageCount = continuityReferenceMode === SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
      ? PREVIOUS_SHOT_REFERENCE_FRAME_COUNT
      : 0;
    const issue = veoReferenceIssue(options.referenceAssets || [], { model: videoModel, extraImageCount });
    if (issue) throw new ShotVideoConfigError(issue);
  }
  // 本地 H3 第一版不接参考视频（服务端建任务前已拦一次，这里是直接调用本函数时的第二道，在解码素材之前）。
  if (localH3Runtime && (Array.isArray(options.referenceAssets) ? options.referenceAssets : []).some((asset) =>
    String(asset?.mediaType || String(asset?.dataUrl || "").match(/^data:([a-z]+)\//iu)?.[1] || "").toLowerCase() === "video")) {
    throw new ShotVideoConfigError(LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_MESSAGE);
  }
  // 分辨率（2026-10-10）：服务端建任务前已经校验过一次；这里在建工作目录、调用供应商之前，
  // 按实际读到的供应商配置文件再核对一次（直接调用本函数的路径、只有配置文件知道默认值的情况）。
  // 只有用户这次明确选了才写进发给 worker 的请求；没选时请求逐字不变，由 worker 按配置决定。
  const resolution = resolveShotVideoRequestResolution({
    directSpec,
    provider: videoProvider,
    model: videoModel,
    input: options,
    fileConfig: configPath ? config : null,
    configPath,
    createError: (message, details) => new ProductionStateError(message, details)
  });
  if (videoProvider === "Veo") {
    const hasInputImages = (Array.isArray(options.referenceAssets) && options.referenceAssets.length > 0)
      || continuityReferenceMode === SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES;
    const durationIssue = veoDurationConstraintIssue({
      durationSeconds: shot.durationSeconds,
      resolution: resolution.value,
      hasReferenceImages: hasInputImages
    });
    if (durationIssue) throw new ShotVideoConfigError(durationIssue);
  }

  const outputRoot = options.outputRoot || path.resolve("public/generated-videos");
  const publicBasePath = options.publicBasePath || "/generated-videos";
  const shotId = safeSegment(shot.shotId || "shot");
  const filenamePrefix = options.filenamePrefix ? `${safeSegment(options.filenamePrefix)}-` : "";
  const stamp = new Date().toISOString().replace(/[-:.]/gu, "").replace(/Z$/u, "");
  const requestNonce = safeSegment(options.requestNonce || randomUUID());
  const workDir = await createShotVideoWorkDirectory(options);
  const count = clampVideoCount(options.count);
  // 供应商要跑几分钟，这期间用户可能重新生成 Plan 或切换上一镜候选。只靠事后
  // 关卡（浏览器 assertPlanProductionContextCurrent、commitProductionArtifact 的
  // expectedCurrentRevision）只能挡住旧结果成为 current Artifact，挡不住无效付费、
  // 孤儿文件和过期成功结果回到 UI，所以生成期间必须自己复验。
  const writtenOutputPaths = [];
  const assertCurrentOrDiscard = async () => {
    try {
      await assertWorkspaceMediaLifetime(options.lifetimeFile);
      if (typeof options.assertProductionContextCurrent === "function") await options.assertProductionContextCurrent();
    } catch (error) {
      await discardStaleShotVideoOutputs(writtenOutputPaths);
      // 原样上抛：ProductionStateError 一旦被包成 ShotVideoConfigError/
      // ShotVideoProviderError，serializeServerError 就判不出 409 和 stale code。
      throw error;
    }
  };

  try {
    // ① 任何供应商调用与文件写入之前。
    await assertCurrentOrDiscard();
    if (options.lifetimeFile) await requireWorkspaceMediaDirectory(outputRoot, options.lifetimeFile);
    else await fs.mkdir(outputRoot, { recursive: true });
    const uploadedArtifacts = await prepareAllReferenceArtifacts(options.referenceAssets, workDir);
    const continuityReference = continuityReferenceMode === SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
      ? await preparePreviousShotFrameArtifacts({
        reference: options.trustedPreviousShotReference,
        workDir,
        nativePng: videoProvider === "LibTV",
        extractor: options.previousShotFrameExtractor
      })
      : null;
    const inputArtifacts = [
      ...uploadedArtifacts,
      ...(continuityReference?.artifacts || [])
    ];
    if (directDreamina && inputArtifacts.some(asset => !["image","video","audio"].includes(asset.mediaType))) throw new ShotVideoConfigError(unverifiedReference);
    if (!directDreamina || inputArtifacts.length) validateAllReferenceArtifacts(inputArtifacts, {
      referenceLimits: directSpec?.referenceLimits || null,
      maxTotal: miniMaxH3Runtime || localH3Runtime ? MINIMAX_H3_MAX_TOTAL_ASSETS : Number.POSITIVE_INFINITY
    });
    if (videoProvider === "GeminiOmni") {
      const issue = geminiOmniReferenceIssue(inputArtifacts);
      if (issue) throw new ShotVideoConfigError(issue);
    }
    if (videoProvider === "Veo") {
      const issue = veoReferenceIssue(inputArtifacts, { model: videoModel });
      if (issue) throw new ShotVideoConfigError(issue);
      const durationIssue = veoDurationConstraintIssue({
        durationSeconds: shot.durationSeconds,
        resolution: resolution.value,
        hasReferenceImages: inputArtifacts.some((artifact) => artifact.mediaType === "image")
      });
      if (durationIssue) throw new ShotVideoConfigError(durationIssue);
    }
    // 参考素材清单前置：服务端已经知道每张素材是什么，不写进正文模型就无从分辨。
    // 放在正文之前而不是之后，是为了让 backgroundMusicMode=none 的禁配乐句仍然是
    // 整条提示词的最后一句（CLAUDE.md 2.4 的逐字收尾语义）。
    const referenceManifest = buildReferenceManifestText(inputArtifacts, { provider: videoProvider });
    //
    // 清单的安全性来自构造而不是事后校验：文本只由受控来源枚举、Plan 权威的
    // sourceCharacterName 和 lineage 解析出的 sourceShotId 拼成，上传素材的原始
    // 文件名（唯一的注入面）永远不进入。这里**不**补 ensureCharacterPromptMatchesBoundary：
    // 视频提示词天然是多角色的，走的是 promptScope="multi_character"，而该分支在
    // validation.js 里无条件短路返回空串，加上去只是一个看起来像闸门的空操作。
    let effectiveVideoPrompt = [referenceManifest, String(shot.videoPrompt || "").trim()]
      .filter(Boolean)
      .join("\n");
    const videos = [];
    // 本地 H3：第一条候选的 worker 调过 Context-IR 后，后面几条复用同一份扩写稿（同一提示词、同一组素材），
    // 不再每条多花一次钱。worker 会核对摘要再用。
    let localH3ContextIr = null;
    const libTvUploads = new Map();
    const lovartBatch = {};
    const dreaminaBatch = {};
    for (let index = 0; index < count; index += 1) {
      // ② 提交这一条候选给供应商之前：过期就不再产生新的付费调用。
      await assertCurrentOrDiscard();
      const suffix = count > 1 ? `-${index + 1}` : "";
      const outputPath = path.join(outputRoot, `${filenamePrefix}${shotId}-${stamp}-${requestNonce}${suffix}.mp4`);
      // 先登记再调用：worker 半途写了一半的文件也要进清理范围。
      writtenOutputPaths.push(outputPath);
      const request = buildShotVideoRequest(shot, {
        outputPath,
        inputArtifacts,
        candidateIndex: index,
        candidateCount: count,
        provider: videoProvider,
        model: videoModel,
        aspectRatio,
        prompt: effectiveVideoPrompt,
        resolution: resolution.explicit ? resolution.value : "",
        localH3SkipContextIr
      });
      if (videoProvider === "MetaAI") request.metaRequestId = randomUUID();
      if (localH3Runtime && localH3ContextIr) request.contextIr = localH3ContextIr;
      const providerTimeoutMs = Number(providerRuntime.pollTimeoutMs || config.pollTimeoutMs || 900_000);
      await beforeDurableProviderCall(`video_provider_candidate_${index + 1}`, providerTimeoutMs);
      const signal = currentDurableTaskContext()?.signal;
      signal?.throwIfAborted();
      const receipt = videoProvider === "LibTV"
        ? await generateLibTvVideo(request, options.libTvRunId, libTvUploads, assertCurrentOrDiscard)
        : videoProvider === "Lovart" ? await generateLovartVideo(request, options, lovartBatch, assertCurrentOrDiscard)
        : videoProvider === "Dreamina" ? await generateDreaminaVideo(request, options, dreaminaBatch, assertCurrentOrDiscard)
        : await runGenericWorker({ request, outputPath, workDir, configPath, workerRunner: options.workerRunner, lifetimeFile: options.lifetimeFile, signal });
      if (localH3Runtime && !localH3ContextIr && typeof receipt?.contextIr?.expandedPrompt === "string") {
        const { taskId, endpoint, usage, expandedPrompt, expandedPromptSha256 } = receipt.contextIr;
        localH3ContextIr = { taskId, endpoint, usage, expandedPrompt, expandedPromptSha256 };
      }
      await afterDurableProviderCall(`video_provider_candidate_${index + 1}_returned`, {
        candidateIndex: index,
        candidateCount: count
      });
      const measured = await assertUsableVideoOutput(outputPath, {
        outputProbe: options.videoOutputProbe,
        skipFfprobeForInjectedWorker: Boolean(options.workerRunner) && !options.videoOutputProbe
      });
      // ③ 这一条已经落盘：过期就把本次写入的全部候选删掉，不留孤儿文件。
      await assertCurrentOrDiscard();
      videos.push({
        candidateIndex: index,
        // 供应商实际产出的时长，与 Plan 要求的时长并列记录。
        // 两者不等**不是失败**：实测 MiniMax H3 请求 5 秒稳定产出 5.167 秒
        // （9/9 完全一致），请求 4 秒得 4.458 秒——这是供应商的确定性行为，
        // 硬失败会让该供应商 100% 不可用，重生成也拿不到不同结果。
        // 这里只负责让偏差不再是静默的：数值如实上报，是否、如何对齐成片总长
        // 属于契约决定（容差多少、失败还是告警、以谁为准），不在这里替它选。
        plannedDurationSeconds: Number(shot.durationSeconds) || 0,
        measuredDurationSeconds: measured.durationSeconds,
        // 分辨率（2026-10-10）：实际发给供应商的值取自 worker 回执（就是请求体里那个），
        // 实测宽高来自 ffprobe，量不到记 0。两者对不上只并列记录、不判失败：
        // 「2K」这类叫法对应多少像素没有权威换算（与上面的时长同一态度）。
        resolution: typeof receipt?.resolution === "string" ? receipt.resolution : "",
        aspectRatio,
        measuredWidth: measured.width,
        measuredHeight: measured.height,
        sizeBytes: measured.sizeBytes,
        provider: videoProvider,
        model: videoModel,
        taskId: request.taskId,
        outputUrl: `${publicBasePath}/${path.basename(outputPath)}`,
        outputPath,
        receipt,
        generatedAt: new Date().toISOString()
      });
    }
    // ④ 组装返回值之前：过期的成功结果不许回到 UI。
    await assertCurrentOrDiscard();
    const firstVideo = videos[0] || {};
    return {
      taskId: firstVideo.taskId || `${shot.shotId || "SHOT"}-VIDEO-PREVIEW`,
      shotId: shot.shotId || "",
      provider: videoProvider,
      model: videoModel,
      generationMode,
      resolution: firstVideo.resolution || "",
      referenceSummary: summarizeReferenceArtifacts(inputArtifacts),
      referenceManifest,
      videoPromptSource: options.videoPromptSource === "runtime_override" ? "runtime_override" : "animation_plan",
      sourceVideoPrompt: String(shot.videoPrompt || ""),
      effectiveVideoPrompt,
      continuityReferenceReceipt: continuityReference
        ? {
          mode: SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES,
          continuityType: continuityReference.reference.continuityType || "intentional_next_shot",
          sourceShotId: continuityReference.reference.sourceShotId,
          sourceSceneId: continuityReference.reference.sourceSceneId || "",
          sceneId: continuityReference.reference.sceneId || "",
          selectedIndex: continuityReference.reference.selectedIndex,
          sourceOutputUrl: continuityReference.reference.sourceOutputUrl,
          sourceArtifact: continuityReference.reference.sourceArtifact,
          sourceVideoSha256: continuityReference.sourceVideoSha256,
          frameSelection: "last_decoded_frame",
          ...(continuityReference.reference.denoised ? {denoiseModel:continuityReference.reference.denoised.model,
            rawFrameSha256:continuityReference.reference.denoised.rawFrameSha256} : {}),
          frameCount: continuityReference.artifacts.length,
          sourceDurationSeconds: continuityReference.durationSeconds,
          frames: continuityReference.artifacts.map((artifact) => ({
            timestampSeconds: artifact.timestampSeconds,
            sha256: artifact.sha256
          }))
        }
        : null,
      outputUrl: firstVideo.outputUrl || "",
      outputPath: firstVideo.outputPath || "",
      count,
      actualCount: videos.length,
      videos,
      receipt: firstVideo.receipt || {},
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    // A cancelled/deleted workspace can fail the durable post-provider check
    // before assertCurrentOrDiscard runs. Remove late worker outputs as well.
    if (options.lifetimeFile) await discardStaleShotVideoOutputs(writtenOutputPaths);
    throw error;
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

async function createShotVideoWorkDirectory(options) {
  if (!options.workRoot) {
    if (options.lifetimeFile) throw new ShotVideoConfigError("页面工作区的视频生成必须指定私有 workRoot");
    return fs.mkdtemp(path.join(os.tmpdir(), "shot-video-"));
  }
  const workRoot = path.resolve(options.workRoot);
  await assertWorkspaceMediaLifetime(options.lifetimeFile);
  if (options.lifetimeFile && path.dirname(workRoot) !== path.dirname(path.resolve(options.lifetimeFile))) {
    throw new ShotVideoConfigError("页面工作区的 workRoot 必须位于当前 Run 目录内");
  }
  try {
    // Never recreate a deleted Run ancestor after its lifetime check.
    await fs.mkdir(workRoot, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  await requireWorkspaceMediaDirectory(workRoot, options.lifetimeFile);
  // Run 内路径较深；fs.mkdtemp 在 Windows 上 ~248 字符即失败，见 src/unique-directory.js。
  return createUniqueDirectory(path.join(workRoot, "shot-video-"));
}

// 发给视频模型的提示词正文（参考素材清单之外的部分）。只剩全能参考，原来首尾帧模式下
// 附加的 startFramePrompt / endFramePrompt 已随首尾帧删除。
export function shotVideoGenerationPromptText(options = {}) {
  const shot = options.shot || {};
  return [shot.videoPrompt].map((item) => String(item || "").trim()).filter(Boolean).join("\n");
}

// Plan 的 durationSeconds 是唯一权威。缺失或非法时必须明确失败，
// 不能像过去那样悄悄回落到 4 秒——那会把一个契约错误变成一段错时长的成片。
function requireShotDurationSeconds(shot) {
  const duration = Number(shot?.durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new ShotVideoConfigError(
      `镜头 ${shot?.shotId || "未知"} 缺少有效的 durationSeconds，无法提交视频生成；时长必须来自当前 Animation Plan。`
    );
  }
  return duration;
}

function buildShotVideoRequest(shot = {}, context = {}) {
  const candidateIndex = Number(context.candidateIndex) || 0;
  const candidateCount = Number(context.candidateCount) || 1;
  const candidateSuffix = candidateCount > 1 ? `-${candidateIndex + 1}` : "";
  return {
    version: "1.0",
    providerMode: "provider_agnostic",
    taskId: `${shot.shotId || "SHOT"}-VIDEO-PREVIEW${candidateSuffix}`,
    type: "all_reference_video",
    capability: "all_reference_video_generation",
    status: "ready",
    inputType: "multimodal_reference_to_video",
    outputKey: `preview.${safeSegment(shot.shotId || "shot")}`,
    outputPath: context.outputPath,
    provider: context.provider || "",
    model: context.model || "",
    prompt: Object.hasOwn(context, "prompt") ? String(context.prompt || "") : shot.videoPrompt || "",
    inputArtifacts: context.inputArtifacts || [],
    parameters: {
      aspectRatio: context.aspectRatio || "9:16",
      durationSeconds: requireShotDurationSeconds(shot),
      shotId: shot.shotId || "",
      sourceSceneId: shot.sourceSceneId || "",
      cameraMotion: shot.cameraMotion || "",
      characterAction: shot.characterAction || "",
      dialogueOrSubtitle: shot.dialogueOrSubtitle || "",
      soundDesign: shot.soundDesign || "",
      continuityNotes: shot.continuityNotes || "",
      candidateIndex,
      candidateCount,
      generationMode: "all_reference",
      // 只在用户这次明确选了分辨率时才有这个键（2026-10-10），没选时请求 JSON 与之前逐字相同。
      ...(context.resolution ? { resolution: context.resolution } : {}),
      ...(context.localH3SkipContextIr ? { skipContextIr: true } : {})
    },
    acceptanceCriteria: shot.acceptanceCriteria || [],
    rawJob: shot
  };
}

/**
 * 删除本次调用**自己算出的**候选文件。只在生产上下文过期时调用。
 *
 * 这些路径都含 requestNonce，不可能撞上并发请求的产物；绝不扫描或 glob 目录。
 * 删除失败只吞掉：清理是尽力而为，不能改变 fail closed 的结论。
 */
async function discardStaleShotVideoOutputs(outputPaths = []) {
  for (const outputPath of outputPaths) {
    try {
      await fs.rm(outputPath, { force: true });
    } catch {
      // 忽略：文件不存在、权限问题都不应影响过期错误的上抛。
    }
  }
}

async function assertUsableVideoOutput(outputPath, { outputProbe, skipFfprobeForInjectedWorker = false } = {}) {
  let stat;
  try {
    stat = await fs.stat(outputPath);
  } catch {
    throw new ShotVideoProviderError("视频生成服务没有写入视频文件。");
  }
  if (!stat.isFile() || stat.size < 8) {
    throw new ShotVideoProviderError(`视频生成服务返回的文件过小，疑似不是可播放视频（${stat?.size || 0} bytes）。`);
  }
  const file = await fs.open(outputPath, "r");
  try {
    const buffer = Buffer.alloc(Math.min(256, stat.size));
    await file.read(buffer, 0, buffer.length, 0);
    const sample = buffer.toString("utf8").replace(/\0/gu, "").trim().toLowerCase();
    if (stat.size < 512 && /^(ok|success|done|accepted|created|queued|true)$/u.test(sample)) {
      throw new ShotVideoProviderError(`视频生成服务只返回了任务确认文本“${sample}”，没有返回视频文件。请配置轮询结果接口或正确的视频结果字段。`);
    }
    if (/^[{[]/u.test(sample)) {
      throw new ShotVideoProviderError("视频生成服务返回了 JSON 文本而不是视频文件。请配置 resultUrlPaths / resultBase64Paths / pollEndpointTemplate。");
    }
  } finally {
    await file.close();
  }
  // 返回实测时长与宽高供调用方如实记录。注入的 outputProbe 可以只给时长（数字），也可以给
  // { durationSeconds, width, height }；取不到的项视为「这条链路测不出」记 0——0 表示未测得，不表示为零。
  const sizeBytes = positiveNumberOrZero(stat.size);
  if (typeof outputProbe === "function") {
    const probed = await outputProbe(outputPath);
    if (probed && typeof probed === "object") {
      return {
        durationSeconds: positiveNumberOrZero(probed.durationSeconds),
        width: Math.round(positiveNumberOrZero(probed.width)),
        height: Math.round(positiveNumberOrZero(probed.height)),
        sizeBytes
      };
    }
    return { durationSeconds: positiveNumberOrZero(probed), width: 0, height: 0, sizeBytes };
  }
  if (!skipFfprobeForInjectedWorker) {
    const probed = await probePlayableVideoOutput(outputPath);
    return { ...probed, sizeBytes };
  }
  return { durationSeconds: 0, width: 0, height: 0, sizeBytes };
}

function positiveNumberOrZero(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

// ffprobe 输出里取时长与画面宽高（2026-10-10 起多取宽高，用来如实记录实测分辨率）。
// 缺视频流、时长无效仍然失败；宽高取不到记 0，不判失败。宽高是编码尺寸，不按旋转元数据换算。
export function parseVideoProbeMetadata(metadata = {}) {
  const streams = Array.isArray(metadata?.streams) ? metadata.streams : [];
  const videoStreams = streams.filter((stream) => stream?.codec_type === "video");
  if (!videoStreams.length) throw new Error("缺少视频流");
  const durationSeconds = videoStreams
    .map((stream) => Number(stream.duration))
    .find((value) => Number.isFinite(value) && value > 0)
    || Number(metadata.format?.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new Error("视频时长无效");
  const sized = videoStreams.find((stream) => Number(stream.width) > 0 && Number(stream.height) > 0);
  return {
    durationSeconds,
    width: sized ? Math.round(Number(sized.width)) : 0,
    height: sized ? Math.round(Number(sized.height)) : 0
  };
}

async function probePlayableVideoOutput(outputPath) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration,format_name:stream=codec_type,duration,width,height",
      "-of", "json",
      outputPath
    ], {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      killSignal: "SIGKILL"
    });
    return parseVideoProbeMetadata(JSON.parse(String(stdout || "{}")));
  } catch (error) {
    throw new ShotVideoProviderError(`视频生成服务返回的文件无法通过 ffprobe 播放性校验：${error.message || "无有效视频流"}。`);
  }
}

async function runGenericWorker({ request, outputPath, workDir, configPath, workerRunner = null, lifetimeFile = "", signal = undefined }) {
  signal?.throwIfAborted();
  const requestPath = path.join(workDir, `${safeSegment(request.taskId)}.request.json`);
  const receiptPath = path.join(workDir, `${safeSegment(request.taskId)}.receipt.json`);
  await fs.writeFile(requestPath, `${JSON.stringify(request, null, 2)}\n`);
  signal?.throwIfAborted();
  const args = [
    path.resolve("workers/generic-http-worker.mjs"),
    ...(configPath ? ["--config", configPath] : []),
    "--request", requestPath,
    "--output", outputPath,
    "--receipt", receiptPath,
    "--root", process.cwd(),
    ...(lifetimeFile ? ["--lifetime-file", lifetimeFile] : [])
  ];
  try {
    if (typeof workerRunner === "function") {
      await workerRunner({
        config: configPath,
        request: requestPath,
        output: outputPath,
        receipt: receiptPath,
        root: process.cwd(),
        ...(lifetimeFile ? { lifetimeFile } : {}),
        ...(signal ? { signal } : {})
      });
    } else {
      await execFileAsync(process.execPath, args, {
        maxBuffer: 10 * 1024 * 1024,
        ...(signal ? { signal, killSignal: "SIGKILL" } : {})
      });
    }
  } catch (error) {
    if (signal?.aborted) throw signal.reason || error;
    const message = String(error.stderr || error.message || "生成失败").trim();
    const providerError = new ShotVideoProviderError(message);
    // 供应商与模型带上，错误出口才能查对应厂商的官方错误码表。
    // 纯诊断信息，不参与任何控制流。本地 H3 在 Context-IR 那一步出的错是 MiniMax 返回的，记到 MiniMax 名下
    // 才查得到它的码表；ComfyUI 那一步的错误没有官方码表，按 LocalH3 记、原文照显示。
    const contextIrFailure = request.provider === "LocalH3" && message.includes(LOCAL_H3_CONTEXT_IR_ERROR_PREFIX);
    providerError.provider = contextIrFailure ? "MiniMax" : String(request.provider || "");
    providerError.model = contextIrFailure ? "MiniMax-H3" : String(request.model || "");
    throw providerError;
  }
  return readJsonIfExists(receiptPath);
}

async function loadProviderConfig(configPath) {
  if (!configPath) return {};
  try {
    return JSON.parse(await fs.readFile(configPath, "utf8"));
  } catch (error) {
    throw new ShotVideoConfigError(`${configPath} 无法读取或不是有效 JSON：${error.message}`);
  }
}

function clampVideoCount(value) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return 1;
  return Math.min(4, Math.max(1, number));
}

function videoEndpointConfigured(config = {}, runtime = {}) {
  return Boolean(
    config.endpoints?.all_reference_video_generation
    || config.videoEndpoint
    || config.endpoint
    || runtime.endpoint
  );
}

async function prepareAllReferenceArtifacts(referenceAssets, workDir) {
  const assets = Array.isArray(referenceAssets) ? referenceAssets : [];
  const prepared = [];
  for (let index = 0; index < assets.length; index += 1) {
    const asset = assets[index] || {};
    const decoded = decodeDataUrl(asset.dataUrl, `referenceAssets[${index}].dataUrl`);
    const mediaType = normalizeReferenceMediaType(asset.mediaType || decoded.mimeType.split("/", 1)[0]);
    if (!decoded.mimeType.startsWith(`${mediaType}/`)) {
      throw new ShotVideoConfigError(`referenceAssets[${index}] 的媒体类型与 data URL 不一致。`);
    }
    const filePath = path.join(workDir, `reference-${String(index + 1).padStart(2, "0")}${extensionForMime(decoded.mimeType)}`);
    await fs.writeFile(filePath, decoded.buffer);
    const artifact = {
      outputKey: `references.${index + 1}`,
      path: filePath,
      status: "done",
      missing: false,
      mediaType,
      role: `reference_${mediaType}`,
      mimeType: decoded.mimeType,
      filename: safeReferenceName(asset.name, index, decoded.mimeType),
      logicalName: safeReferenceName(asset.name, index, decoded.mimeType),
      sizeBytes: decoded.buffer.length,
      sha256: sha256Bytes(decoded.buffer),
      source: String(asset.source || "upload").trim() || "upload",
      ...(asset.imageRole ? { imageRole: asset.imageRole,
        ...(asset.cameraBeat ? {cameraBeat:asset.cameraBeat} : {}),
        ...(asset.sourceShotId || asset.tailFrameSource?.shotId ? { sourceShotId: String(asset.sourceShotId || asset.tailFrameSource.shotId).trim() } : {}) } : {}),
      sourceCharacterName: String(asset.sourceCharacterName || "").trim(),
      sourceLocationName: String(asset.sourceLocationName || "").trim()
    };
    if (mediaType === "video" || mediaType === "audio") {
      artifact.durationSeconds = await probeMediaDuration(filePath, mediaType);
    }
    prepared.push(artifact);
  }
  return prepared;
}

export async function preparePreviousShotFrameArtifacts({ reference, workDir, nativePng, extractor } = {}) {
  const frameExtractor = extractor || extractPreviousShotTailFrame;
  const sourceSnapshot = await snapshotTrustedPreviousVideo(reference, workDir);
  if (reference.denoised) {
    const clean = reference.denoised;
    const bytes = await fs.readFile(clean.path);
    if (sourceSnapshot.sha256 !== clean.sourceVideoSha256 || sha256Bytes(bytes) !== clean.sha256) {
      throw new ShotVideoConfigError("上一镜视频或尾帧降噪图片已变化，请重新处理尾帧。");
    }
    const filename = `${safeSegment(reference.sourceShotId)}-tail-denoised.${clean.extension}`;
    const filePath = path.join(workDir, filename);
    await fs.writeFile(filePath, bytes, { flag: "wx" });
    return {
      reference, sourceVideoSha256: sourceSnapshot.sha256, durationSeconds: clean.durationSeconds,
      artifacts: [{ outputKey: "references.previous-shot.1", path: filePath, status: "done", missing: false,
        mediaType: "image", role: "reference_image", mimeType: clean.mimeType, filename, sizeBytes: bytes.length,
        source: "previous_shot_frame", sourceShotId: reference.sourceShotId, sha256: clean.sha256,
        timestampSeconds: clean.timestampSeconds }]
    };
  }
  const { durationSeconds, frames } = await frameExtractor({
    sourcePath: sourceSnapshot.path,
    outputDirectory: workDir,
    sourceShotId: reference.sourceShotId,
    nativePng
  });
  if (frames?.length !== PREVIOUS_SHOT_REFERENCE_FRAME_COUNT) {
    throw new ShotVideoConfigError(`${reference.sourceShotId} 必须提供一张上一镜尾帧。`);
  }
  const [frame] = frames;
  const filePath = path.resolve(String(frame.path || ""));
  if (path.dirname(filePath) !== path.resolve(workDir)) {
    throw new ShotVideoConfigError(`${reference.sourceShotId} 的尾帧不在当前生成任务临时目录中。`);
  }
  const stat = await fs.stat(filePath);
  if (!stat.isFile() || stat.size < 1 || !Number.isFinite(frame.timestampSeconds)) {
    throw new ShotVideoConfigError(`${reference.sourceShotId} 的尾帧或时间戳不可用。`);
  }
  const frameBytes = await fs.readFile(filePath);
  return {
    reference,
    sourceVideoSha256: sourceSnapshot.sha256,
    durationSeconds,
    artifacts: [{
      outputKey: "references.previous-shot.1",
      path: filePath,
      status: "done",
      missing: false,
      mediaType: "image",
      role: "reference_image",
      mimeType: nativePng ? "image/png" : "image/jpeg",
      filename: `${safeSegment(reference.sourceShotId)}-tail.${nativePng ? "png" : "jpg"}`,
      sizeBytes: frameBytes.length,
      source: "previous_shot_frame",
      sourceShotId: reference.sourceShotId,
      sha256: sha256Bytes(frameBytes),
      timestampSeconds: frame.timestampSeconds
    }]
  };
}

async function snapshotTrustedPreviousVideo(reference = {}, workDir = "") {
  const sourcePath = String(reference.sourcePath || "");
  let sourceHandle;
  try {
    sourceHandle = await fs.open(sourcePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const before = await sourceHandle.stat();
    if (!before.isFile() || before.size < 8 || before.size > 50 * 1024 * 1024) {
      throw new Error("文件类型或大小无效");
    }
    const bytes = await sourceHandle.readFile();
    const after = await sourceHandle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || bytes.length !== after.size) {
      throw new Error("读取期间文件发生变化");
    }
    const snapshotPath = path.join(workDir, `previous-${safeSegment(reference.sourceShotId)}-source.mp4`);
    await fs.writeFile(snapshotPath, bytes, { flag: "wx" });
    return { path: snapshotPath, sha256: sha256Bytes(bytes) };
  } catch (error) {
    if (error instanceof ShotVideoConfigError) throw error;
    throw new ShotVideoConfigError(`${reference.sourceShotId || "上一镜"} 的受信视频无法冻结到当前生成任务：${error.message || "文件不可用"}。`);
  } finally {
    await sourceHandle?.close().catch(() => {});
  }
}

// 按显示顺序选最后一帧。容器可能带更长的音轨，变帧率视频也没有固定的末帧偏移量。
export async function extractPreviousShotTailFrame({ sourcePath, outputDirectory, sourceShotId, nativePng = false }) {
  const limits = { timeout: 60_000, maxBuffer: 1024 * 1024, killSignal: "SIGKILL" };
  const extension = nativePng ? "png" : "jpg";
  const framePath = path.join(outputDirectory, `previous-${safeSegment(sourceShotId)}-tail.${extension}`);
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error", "-select_streams", "v:0", "-show_frames",
      "-show_entries", "frame=best_effort_timestamp_time:stream=duration:format=duration",
      "-of", "json", sourcePath
    ], limits);
    const { frames, streams, format } = JSON.parse(stdout);
    const timestampSeconds = Number(frames?.at(-1)?.best_effort_timestamp_time);
    const durationSeconds = Number(streams?.[0]?.duration || format?.duration);
    if (!Number.isFinite(timestampSeconds) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error("缺少可解码视频帧、时间戳或有效时长");
    }
    const selectLast = `select='eq(n,${frames.length - 1})'`;
    const scale = "scale=w='if(gt(iw,ih),min(720,iw),-2)':h='if(gt(iw,ih),-2,min(720,ih))'";
    await execFileAsync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y", "-i", sourcePath, "-map", "0:v:0", "-an",
      "-vf", nativePng ? selectLast : `${selectLast},${scale}`, "-frames:v", "1", "-fps_mode", "passthrough",
      ...(nativePng ? [] : ["-q:v", "4"]), framePath
    ], limits);
    if (!(await fs.stat(framePath)).size) throw new Error("未生成尾帧图片");
    return { durationSeconds, frames: [{ path: framePath, timestampSeconds }] };
  } catch (error) {
    throw new ShotVideoConfigError(`${sourceShotId} 的视频尾帧提取失败：${error.message}`);
  }
}

function validateAllReferenceArtifacts(artifacts, { referenceLimits = null, maxTotal = Number.POSITIVE_INFINITY } = {}) {
  const limits = resolveAllReferenceLimits(referenceLimits, { maxTotal });
  const grouped = Object.groupBy(artifacts, (item) => item.mediaType);
  const images = grouped.image || [];
  const videos = grouped.video || [];
  const audios = grouped.audio || [];
  if (!images.length && !videos.length) throw new ShotVideoConfigError("全能参考模式不能只上传音频；至少需要一张图片或一段视频。");
  if (limits.maxVideos === 0 && videos.length > 0) throw new ShotVideoConfigError("所选模型不支持参考视频，请断开视频参考或切换模型。");
  if (limits.maxAudios === 0 && audios.length > 0) throw new ShotVideoConfigError("所选模型不支持参考音频，请移除参考音色或切换模型。");
  if (images.length > limits.maxImages) throw new ShotVideoConfigError(`全能参考图片最多 ${limits.maxImages} 张，当前 ${images.length} 张。`);
  if (videos.length > limits.maxVideos) throw new ShotVideoConfigError(`全能参考视频最多 ${limits.maxVideos} 段，当前 ${videos.length} 段。`);
  if (audios.length > limits.maxAudios) throw new ShotVideoConfigError(`全能参考音频最多 ${limits.maxAudios} 段，当前 ${audios.length} 段。`);
  if (artifacts.length > limits.maxTotal) {
    const label = referenceLimits ? "全能参考混合参考素材总数" : "MiniMax H3 混合参考素材总数";
    throw new ShotVideoConfigError(`${label}最多 ${limits.maxTotal} 项，当前 ${artifacts.length} 项。`);
  }
  for (const item of videos) {
    if (item.durationSeconds < limits.videoMinSeconds || item.durationSeconds > limits.videoMaxSeconds) {
      throw new ShotVideoConfigError(`${item.filename} 时长必须在 ${limits.videoDisplayMinSeconds}–${limits.videoDisplayMaxSeconds} 秒之间，当前 ${formatDuration(item.durationSeconds)} 秒。`);
    }
  }
  for (const item of audios) {
    if (item.durationSeconds < limits.audioMinSeconds || item.durationSeconds > limits.audioMaxSeconds) {
      throw new ShotVideoConfigError(`${item.filename} 时长必须在 ${limits.audioDisplayMinSeconds}–${limits.audioDisplayMaxSeconds} 秒之间，当前 ${formatDuration(item.durationSeconds)} 秒。`);
    }
  }
  if (videos.some((item) => item.sizeBytes > limits.videoMaxBytes)) {
    throw new ShotVideoConfigError("单段参考视频不得超过 50MB。");
  }
  const videoDuration = videos.reduce((sum, item) => sum + item.durationSeconds, 0);
  const audioDuration = audios.reduce((sum, item) => sum + item.durationSeconds, 0);
  if (videoDuration > limits.videoTotalSeconds) throw new ShotVideoConfigError(`参考视频总时长不得超过 ${limits.videoDisplayTotalSeconds} 秒，当前 ${formatDuration(videoDuration)} 秒。`);
  if (audioDuration > limits.audioTotalSeconds) throw new ShotVideoConfigError(`参考音频总时长不得超过 ${limits.audioDisplayTotalSeconds} 秒，当前 ${formatDuration(audioDuration)} 秒。`);
}

function assertAllReferenceRequestSize(options) {
  const bytes = Buffer.byteLength(JSON.stringify(options), "utf8");
  if (bytes > ALL_REFERENCE_MAX_REQUEST_BYTES) {
    throw new ShotVideoConfigError(`全能参考请求体不得超过 64MB，当前约 ${(bytes / 1024 / 1024).toFixed(1)}MB。`);
  }
}

function summarizeReferenceArtifacts(artifacts) {
  const counts = { image: 0, video: 0, audio: 0 };
  for (const artifact of artifacts) counts[artifact.mediaType] += 1;
  return counts;
}

function normalizeReferenceMediaType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["image", "video", "audio"].includes(normalized)) return normalized;
  throw new ShotVideoConfigError(`不支持的全能参考媒体类型“${value || "空"}”。`);
}

function decodeDataUrl(dataUrl, fieldName) {
  const match = String(dataUrl || "").match(/^data:([^;,]+);base64,(.+)$/u);
  if (!match) throw new ShotVideoConfigError(`${fieldName} 不是有效的 base64 data URL。`);
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length) throw new ShotVideoConfigError(`${fieldName} 没有可用的媒体数据。`);
  return {
    mimeType: match[1].toLowerCase(),
    buffer
  };
}

async function probeMediaDuration(filePath, mediaType) {
  try {
    const { stdout } = await execFileAsync("ffprobe", [
      "-v", "error",
      "-show_entries", "format=duration:stream=codec_type,duration",
      "-of", "json",
      filePath
    ], {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      killSignal: "SIGKILL"
    });
    const metadata = JSON.parse(String(stdout || "{}"));
    const streams = Array.isArray(metadata.streams) ? metadata.streams : [];
    if (!streams.some((stream) => stream.codec_type === mediaType)) {
      throw new Error(`缺少 ${mediaType} 流`);
    }
    const streamDuration = streams
      .filter((stream) => stream.codec_type === mediaType)
      .map((stream) => Number(stream.duration))
      .find((duration) => Number.isFinite(duration) && duration > 0);
    const duration = streamDuration || Number(metadata.format?.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("时长无效");
    return duration;
  } catch {
    throw new ShotVideoConfigError(`无法读取参考${mediaType === "video" ? "视频" : "音频"}时长，请确认文件可播放并已安装 ffprobe。`);
  }
}

function safeReferenceName(name, index, mimeType) {
  const cleaned = String(name || "").trim().replace(/[\\/]+/gu, "_").slice(0, 120);
  return cleaned || `reference-${index + 1}${extensionForMime(mimeType)}`;
}

function formatDuration(value) {
  return Number(value).toFixed(2).replace(/\.00$/u, "");
}

function providerAuthConfigured(config = {}, runtime = {}) {
  return Boolean(
    config.apiKey
    || runtime.apiKey
    || runtime.authConfigured
    || config.headers?.Authorization
    || config.headers?.authorization
  );
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return {};
  }
}

function extensionForMime(mimeType) {
  return ({
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/ogg": ".ogg",
    "audio/flac": ".flac"
  })[mimeType] || ".bin";
}

function safeSegment(value) {
  return mediaFilenameSegment(value);
}

function sha256Bytes(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
