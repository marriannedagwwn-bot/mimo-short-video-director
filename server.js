import {beatForCamera} from "./public/shot-camera.js";
import {selectCanvasCameras} from "./src/canvas-camera-selection.js";
import {adaptCanvasImagePrompt} from "./src/canvas-image-prompt-adaptation.js";
import { normalizeUpscaleOptions, UPSCALE_RESOLUTIONS, UPSCALE_PRESETS, UPSCALE_ENGINE_LABELS, REAL_ESRGAN_PRESETS } from "./src/canvas-upscale.js";
import { promptImageRoles, promptReferencesDigest } from "./public/shot-prompt-images.js";
import { ALL_REFERENCE_MAX_AUDIOS, ALL_REFERENCE_MAX_VIDEOS, ALL_REFERENCE_MEDIA_MAX_SECONDS } from "./public/all-reference-limits.js";
import { DirectorPlanLibrary, planSeries } from "./src/director-plan-library.js";
import { DirectorPlanSessionStore } from "./src/director-plan-sessions.js";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { metaVideoReferenceIssue } from "./public/meta-video.js";
import { GEMINI_OMNI_REFERENCE_UNSUPPORTED_CODE, geminiOmniReferenceIssue } from "./public/gemini-omni-video.js";
import {
  VEO_CONSTRAINT_UNSUPPORTED_CODE,
  VEO_REFERENCE_UNSUPPORTED_CODE,
  veoDurationConstraintIssue,
  veoReferenceIssue
} from "./public/veo-video.js";
import { resolveVertexAccessToken } from "./workers/vertex-auth.mjs";
import { metaVideoStatus } from "./src/meta-video-client.js";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { loadEnv, getConfig, resolveDefaultLlmProvider, resolveDefaultImageProvider } from "./src/config.js";
import { initializeSystemProxy } from "./src/system-proxy.js";
import { MimoClient } from "./src/mimo-client.js";
import { QwenClient } from "./src/qwen-client.js";
import { GeminiClient, GEMINI_FILE_API_MAX_BYTES, GEMINI_INLINE_VIDEO_BYTES } from "./src/gemini-client.js";
import { DeepSeekClient } from "./src/deepseek-client.js";
import { ClaudeClient } from "./src/claude-client.js";
import { DirectorV7Client, DIRECTOR_V7_HYBRID_MODEL, DIRECTOR_V7_PROVIDER } from "./src/director-v7-client.js";
import { JimengImageClient, JimengImageConfigError, JimengImageProviderError, buildCharacterReferenceImagePrompt } from "./src/jimeng-client.js";
import {createLocalFluxClient} from "./src/local-flux-image.js";
import { GeminiImageClient, GeminiImageConfigError, GeminiImageProviderError } from "./src/gemini-image-client.js";
import { isMediaOutputAspectRatio } from "./public/animation-plan-settings.js";
import { LOCAL_FLUX_MODEL, IMAGE_GENERATION_PROVIDERS, GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS, DREAMINA_SUPPORTED_ASPECT_RATIOS, CANVAS_IMAGE_RATIOS, canvasGeminiImageSizes, canvasDreaminaImageSizes, geminiImageAspectRatioFromSize, jimengCanvasDimensions, normalizeImageGenerationProvider } from "./public/gemini-image-models.js";
import { lovartImageClient, lovartQuotes, decideLovartQuote, recoverLovartShotVideo } from "./src/lovart-media.js";
import { dreaminaImageClient, extractDreaminaVideoReceipts, recoverDreaminaShotVideo, resumeDreaminaShotVideo, dreaminaTaskHistory, dreaminaTaskStatus, withDreaminaDownload } from "./src/dreamina-media.js";
import { directModelSpec, directResolution, dreaminaPublicCatalogSpecs } from "./src/dreamina-direct-models.js";
import { quoteDreaminaVideo } from "./src/dreamina-quote.js";
import { DreaminaError } from "./src/dreamina-http.js";
import { dreaminaImageModelSpec } from "./src/dreamina-cli.js";
import { authorizeLovartGeneration, lovartConnection, dreaminaConnection, dreaminaDirectAction, canvasAccountStatus, connectLovartAccount, disconnectCanvasAccount, useLibTvDirectOnly, libTvDirectAction, libTvCatalog, libTvImageFormats, libTvVideoResolutions, localLibTvRequest, cancelDreaminaLogin, pollDreaminaLogin, startDreaminaLogin, switchCanvasAccount } from "./src/libtv-connection.js";
import { cancelLibTvTask, libTvImageClient, recoverLibTvShotVideo } from "./src/libtv-media.js";
import { WorkflowService } from "./src/workflow.js";
import { DirectorPlanGeminiSessions } from "./src/director-plan-gemini-session.js";
import { withDirectorPlanUpload } from "./src/director-plan-upload.js";
import {
  clearSavedModelStageDefaults,
  diffStageDefaults,
  mergeCustomStageDefaults,
  readSavedModelStageDefaults,
  writeSavedModelStageDefaults
} from "./src/model-stage-defaults-store.js";
import {
  ANIMATION_PLAN_VERSION_UNSUPPORTED,
  STORYBOARD_PLAN_VERSION,
  isStoryboardPlan,
  legacyAnimationPlanMessage,
  legacyAnimationPlanVersion,
  shotPromptTarget,
  storyboardPromptArtifactId
} from "./public/storyboard-plan.js";
import { CHARACTER_BOUNDARY_WARNING_PREFIX, characterPromptBoundaryMismatch, characterReferenceBoundaryMismatch, ensureCharacterPromptMatchesBoundary, ensureStoryCandidateContract, ensureStoryEntryCandidateContract, ensureThemeVariantsMatchProfile, extractFixedCharacterName, InputError, OutputContractError, requireAnimationPlanAspectRatio } from "./src/validation.js";
import { ONE_SENTENCE_EDIT_TARGETS, chosenRoleImageCount, oneSentenceEditDependents, oneSentenceEditInvalidation } from "./src/one-sentence-edit.js";
import { PREVIOUS_SHOT_REFERENCE_FRAME_COUNT } from "./public/shot-video-continuity.js";
import { matchesTailDenoiseSource } from "./public/tail-denoise.js";
import { editTailFrame } from "./src/tail-frame-denoise.js";
import { generateShotVideo, shotVideoGenerationPromptText, ShotVideoConfigError } from "./src/shot-video-generator.js";
import { synthesizeShotDialogueAudio, ttsProviderCatalog } from "./src/shot-dialogue-tts.js";
import { registeredUploadAudioCharacter, resolveAuthoritativeShotVideoInput, resolveAuthoritativeShotVideoReferenceAssets, resolvePreviousShotFrameReference, resolveTrustedGeneratedVideoPath, shotVideoCharacterBoundaryWarning, shotVideoWorkerReferenceAsset } from "./src/shot-video-continuity.js";
import {
  isShotVideoGenerationModeSupported,
  isShotVideoModelAllowed,
  LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_CODE,
  LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_MESSAGE,
  normalizeShotVideoProvider,
  resolveShotVideoRequestResolution,
  resolveShotVideoSetting,
  SHOT_VIDEO_PROVIDER_NAMES_TEXT,
  SHOT_VIDEO_PROVIDERS,
  shotVideoDefaultSetting,
  shotVideoProviderCatalog,
  shotVideoRuntimeConfig
} from "./src/shot-video-providers.js";
import { AttemptStore } from "./src/attempt-store.js";
import {
  CAST_CONFIRMATION_API_PATH,
  CAST_PROPOSAL_API_PATH,
  handleCastApiRequest
} from "./src/cast-api.js";
import { CastOrchestrationService } from "./src/cast-orchestration.js";
import { serializeServerError } from "./src/server-error.js";
import { sanitizePublicMetadata } from "./src/model-errors.js";
import { AnimationPromptCapture } from "./src/animation-prompt-capture.js";
import { PartialRepairDebugWriter } from "./src/partial-repair-debug.js";
import {
  FullModelOutputLogWriter,
  MODEL_OUTPUT_LOG_SCOPES,
  resolvePrivateModelOutputLogRoot
} from "./src/full-model-output-log.js";
import {
  resolveAnimationPlanModelOutputTrace,
  resolveFullStoryModelOutputTrace
} from "./src/full-model-output-trace.js";
import {
  assertFullStoryCandidateBindingCurrent,
  resolveFullStoryCandidateBinding
} from "./src/full-story-candidate-binding.js";
import { loadOrCreatePersistentKey } from "./src/persistent-key.js";
import { STORY_DURATION_MAX_SECONDS, STORY_DURATION_MIN_SECONDS, isValidStoryDurationSeconds } from "./public/story-duration.js";
import { CHARACTER_EXPRESSION_RULES_MAX_CHARS, isValidCharacterExpressionRules } from "./public/character-expression-rules.js";
import { CHARACTER_ART_STYLE_MAX_CHARS, isValidCharacterArtStyle } from "./public/character-art-style.js";
import { FULL_STORY_CAST_SCHEMA_VERSION } from "./public/full-story-format.js";
import {
  STORY_ENTRY_MODE,
  STORY_ENTRY_VARIANT_ID,
  STORY_MODE_CHARACTER_ONLY,
  STORY_MODE_FULL_TEXT,
  STORY_SOURCE_ARTIFACT_ID,
  STORY_SOURCE_ARTIFACT_TYPE,
  StoryEntryInputError,
  isStoryEntryMetadata,
  normalizeStoryEntryCreatorProfile,
  normalizeStorySource
} from "./public/story-entry.js";
import { storyEntryDialogueFaithfulness } from "./src/story-entry-dialogue-check.js";
import { createCanvasStore } from "./src/storyboard-canvas-store.js";
import { createTimelineEditorService, probeMediaFile } from "./src/timeline-editor-service.js";
import { ProductionStateStore } from "./src/production-state-store.js";
import { createProductionPackageDownloadHandler } from "./src/production-package-download.js";
import { BrowserWorkspaceStore, BrowserWorkspaceError } from "./src/browser-workspace-store.js";
import { createBrowserWorkspaceHandler, requiredWorkspaceGeneration, requiredWorkspacePageId } from "./src/browser-workspace-http.js";
import { BrowserWorkspaceCleanup } from "./src/browser-workspace-cleanup.js";
import { scopeBrowserWorkspaceDebugWriter, scopeBrowserWorkspacePromptCapture } from "./src/browser-workspace-debug.js";
import { ProductionStateError, contentDigest, lineageRef, normalizeArtifactId, safeIdentifier } from "./src/production-lineage.js";
import { ProductionRunCoordinator } from "./src/production-run-coordinator.js";
import { DurableTaskStore, DURABLE_TASK_TERMINAL_STATUSES } from "./src/durable-task-store.js";
import { DurableTaskManager } from "./src/durable-task-manager.js";
import { currentDurableTaskContext, durableTaskHeartbeat, runWithDurableTaskContext } from "./src/durable-task-context.js";
import {
  REFERENCE_REWRITE_DEFAULT_SETTING,
  REFERENCE_REWRITE_STAGE,
  SCRIPT_VARIANT_STEPS,
  SOURCE_TRANSCRIPT_ARTIFACT_ID,
  SOURCE_TRANSCRIPT_SCHEMA_VERSION,
  SOURCE_TRANSCRIPT_STEPS,
  isScriptVariant,
  scriptVariantStoryText
} from "./public/reference-rewrite.js";
import {
  REFERENCE_REWRITE_STEP_STALL_MS,
  buildContactSheets,
  buildSourceTranscript,
  demoContactSheets,
  demoSourceTranscript,
  prepareVerifiedNativeVideo,
  sourceTranscriptToolStatus
} from "./src/reference-rewrite-materials.js";
import { ensureScriptVariant, sealScriptThemeVariants } from "./src/reference-rewrite.js";
import { readModelUsageFromError, runWithUsageAccounting } from "./src/token-usage.js";
import { resolveBuildIdentity } from "./src/build-identity.js";
import { withProviderTokenCaps } from "./src/stage-token-caps.js";
import {
  PRODUCTION_REQUEST_HEADER_NAMES,
  productionRequestHeaders
} from "./public/production-lineage-client.js";
import { shotVideoArtifactIdFor } from "./public/shot-video-continuity.js";
import { LOCATION_REFERENCE_MAX_BYTES, locationReferenceErrors, locationReferenceImageBytes, locationReferenceSources } from "./public/location-references.js";
import { LOCATION_IMAGE_MAX_COUNT, LOCATION_IMAGE_OUTPUT_FORMAT, buildLocationReferenceImagePrompt, locationImageSize } from "./public/location-reference-prompt.js";
import { buildCanvasShotImagePrompt, normalizeImageReferenceMode } from "./public/canvas-shot-image-prompt.js";

loadEnv();
const systemProxy = await initializeSystemProxy();
const root = path.dirname(fileURLToPath(import.meta.url));
const config = getConfig();
const buildIdentity = resolveBuildIdentity({ workspaceRoot: root });
const partialRepairDebugWriter = scopeBrowserWorkspaceDebugWriter(new PartialRepairDebugWriter({
  outputRoot: process.env.PARTIAL_REPAIR_DEBUG_DIR
    || path.join(root, "debug", "partial-repairs")
}), (fallback) => browserWorkspaceDebugRoot("partial-repairs", fallback));
const fullModelOutputLogWriter = scopeBrowserWorkspaceDebugWriter(new FullModelOutputLogWriter({
  ...buildIdentity,
  outputRoot: await resolvePrivateModelOutputLogRoot({
    workspaceRoot: root,
    configuredValue: process.env.FULL_STORY_MODEL_OUTPUT_LOG_DIR,
    servedRoot: path.join(root, "public")
  })
}), (fallback) => browserWorkspaceDebugRoot("full-story", fallback));
const animationModelOutputLogWriter = scopeBrowserWorkspaceDebugWriter(new FullModelOutputLogWriter({
  ...buildIdentity,
  scope: MODEL_OUTPUT_LOG_SCOPES.ANIMATION_PLAN,
  outputRoot: await resolvePrivateModelOutputLogRoot({
    workspaceRoot: root,
    configuredValue: process.env.ANIMATION_PLAN_MODEL_OUTPUT_LOG_DIR,
    servedRoot: path.join(root, "public"),
    environmentVariableName: "ANIMATION_PLAN_MODEL_OUTPUT_LOG_DIR",
    logLabel: "Animation Plan 模型全量输出"
  })
}), (fallback) => browserWorkspaceDebugRoot("animation-plan", fallback));
// 这些阶段共用一个 root，按 stage 各建一个 writer；
// 不配置 STAGE_MODEL_OUTPUT_LOG_DIR 就完全不写。
// 普通阶段走 generateStageJson；原片来源提取复用 variants 配置但单独记日志。
const STAGE_MODEL_OUTPUT_LOG_SCOPES = [
  MODEL_OUTPUT_LOG_SCOPES.ANALYSIS,
  MODEL_OUTPUT_LOG_SCOPES.RECONSTRUCTION,
  MODEL_OUTPUT_LOG_SCOPES.BRIEF,
  MODEL_OUTPUT_LOG_SCOPES.VARIANTS,
  MODEL_OUTPUT_LOG_SCOPES.VARIANT_SOURCE_BASELINE,
  MODEL_OUTPUT_LOG_SCOPES.VISUAL_GUARDRAILS,
  MODEL_OUTPUT_LOG_SCOPES.CHARACTER_REFERENCE,
  MODEL_OUTPUT_LOG_SCOPES.STORY_CANDIDATE_REVIEW,
  MODEL_OUTPUT_LOG_SCOPES.STORY_CANDIDATE_REVISION,
  MODEL_OUTPUT_LOG_SCOPES.STORY_QUALITY_REVIEW,
  MODEL_OUTPUT_LOG_SCOPES.STORY_QUALITY_REPAIR,
  MODEL_OUTPUT_LOG_SCOPES.FULL_STORY_PROMISE_CHECK,
  // 自主分镜 4.0 的六个阶段同样走 coordinator，由 storyboard-workflow.js 接 attemptObserver。
  MODEL_OUTPUT_LOG_SCOPES.STORYBOARD_CHARACTER_FACTS,
  MODEL_OUTPUT_LOG_SCOPES.STORYBOARD_DESIGN,
  MODEL_OUTPUT_LOG_SCOPES.STORYBOARD_REVIEW,
  MODEL_OUTPUT_LOG_SCOPES.STORYBOARD_REVISION,
  MODEL_OUTPUT_LOG_SCOPES.STORYBOARD_REVIEW_FINAL,
  MODEL_OUTPUT_LOG_SCOPES.SHOT_VIDEO_PROMPT,
  // 主题变体的剧本格式（2026-10-24）同样走 coordinator，由 workflow 接 attemptObserver。
  MODEL_OUTPUT_LOG_SCOPES.REFERENCE_REWRITE,
  // 故事规划助手（2026-11-29）同样走 coordinator，由 workflow 接 attemptObserver。
  MODEL_OUTPUT_LOG_SCOPES.STORY_PLANNER,
  // 一句话修改（2026-10-11）同样走 coordinator，由 workflow 接 attemptObserver。
  MODEL_OUTPUT_LOG_SCOPES.ONE_SENTENCE_EDIT,
  // 导演助手（2026-10-09）同样走 coordinator，由 workflow 接 attemptObserver。
  MODEL_OUTPUT_LOG_SCOPES.DIRECTOR_AGENT
];
const stageModelOutputLogRoot = await resolvePrivateModelOutputLogRoot({
  workspaceRoot: root,
  configuredValue: process.env.STAGE_MODEL_OUTPUT_LOG_DIR,
  servedRoot: path.join(root, "public"),
  environmentVariableName: "STAGE_MODEL_OUTPUT_LOG_DIR",
  logLabel: "工作流阶段模型全量输出"
});
const stageModelOutputLogWriters = new Map(STAGE_MODEL_OUTPUT_LOG_SCOPES.map((scope) => [
  scope,
  scopeBrowserWorkspaceDebugWriter(new FullModelOutputLogWriter({
    ...buildIdentity,
    scope,
    outputRoot: stageModelOutputLogRoot
  }), (fallback) => browserWorkspaceDebugRoot(`stage-${scope}`, fallback))
]));
const animationPromptCapture = scopeBrowserWorkspacePromptCapture(new AnimationPromptCapture({
  outputRoot: process.env.ANIMATION_PROMPT_CAPTURE_DIR || "",
  modelOutputLogWriter: animationModelOutputLogWriter
}), (fallback) => browserWorkspaceDebugRoot("animation-prompts", fallback));
if (animationPromptCapture.active) {
  globalThis.fetch = animationPromptCapture.wrapFetch(globalThis.fetch);
}
const mimoClient = config.mimo.enabled ? new MimoClient(config.mimo) : null;
const qwenClient = config.qwen.enabled ? new QwenClient(config.qwen) : null;
const deepseekClient = config.deepseek.enabled ? new DeepSeekClient(config.deepseek) : null;
// 构造时校验 CLAUDE_API_EFFORT，写错就在这里启动失败，不回退。
const claudeClient = config.claude.enabled ? new ClaudeClient(config.claude) : null;
const directorV7Client = config.directorV7.enabled ? new DirectorV7Client(config.directorV7) : null;
const jimengClient = config.jimeng.enabled ? new JimengImageClient(config.jimeng) : null;
const geminiImageClient = config.geminiImage.enabled ? new GeminiImageClient(config.geminiImage) : null;
const localFluxClient = createLocalFluxClient();
const defaultImageProvider = resolveDefaultImageProvider(config);
useLibTvDirectOnly();
const defaultImageModel = defaultImageProvider === "Lovart" ? "" : defaultImageProvider === "Dreamina" ? "5.0" : defaultImageProvider === "LocalFlux" ? LOCAL_FLUX_MODEL : defaultImageProvider === "LibTV" ? "lib-image-2" : defaultImageProvider === "GeminiImage" ? config.geminiImage.model : config.jimeng.model;
const envStageDefaults = buildStageDefaults(config, { mimoClient, qwenClient });
const clients = {
  MiMo: mimoClient, Qwen: qwenClient, DeepSeek: deepseekClient, Claude: claudeClient,
  Gemini: config.gemini.enabled ? new GeminiClient(config.gemini) : null,
  DirectorV7: directorV7Client
};
const directorPlanSessions = new DirectorPlanGeminiSessions(clients.Gemini);
setInterval(() => directorPlanSessions.sweep(), 60_000).unref();
const hasAnyLiveLlmClient = Object.values(clients).some(Boolean);
const MEDIA_ONLY_STAGES = new Set(["analysis", "reconstruction", "visualGuardrails", "characterReference"]);
const TEXT_ONLY_PROVIDERS = new Set(["DeepSeek", "Claude", "DirectorV7"]);
function canonicalModelProvider(provider = "") {
  const value = String(provider || "").trim();
  if (!value) return "";
  if (/^directorv7$/iu.test(value)) return DIRECTOR_V7_PROVIDER;
  if (/qwen|千问|通义/iu.test(value)) return "Qwen";
  if (/mimo|小米/iu.test(value)) return "MiMo";
  if (/deepseek|深度求索/iu.test(value)) return "DeepSeek";
  if (/^gemini$/iu.test(value)) return "Gemini";
  if (/claude|anthropic/iu.test(value)) return "Claude";
  return value;
}
function isModelStageAllowed(stage, entry) {
  if (entry.provider === DIRECTOR_V7_PROVIDER) {
    return stage === "storyPlanner";
  }
  return !(TEXT_ONLY_PROVIDERS.has(entry.provider) && MEDIA_ONLY_STAGES.has(stage));
}
let savedModelDefaults = await readSavedModelStageDefaults(config.workflowRuntime.productionStateDirectory);
let stageDefaults = mergeCustomStageDefaults(envStageDefaults, savedModelDefaults.stages, {
  isProviderAvailable: (provider) => !hasAnyLiveLlmClient || Boolean(clients[provider]),
  isStageAllowed: isModelStageAllowed
});
let modelStages = buildModelStages(stageDefaults, config);
const attemptStore = new AttemptStore();
const productionRunCoordinator = new ProductionRunCoordinator();
const productionStateStore = new ProductionStateStore({
  ...buildIdentity,
  rootDir: config.workflowRuntime.productionStateDirectory,
  coordinator: productionRunCoordinator
});
const handleProductionPackageDownload = createProductionPackageDownloadHandler({ productionStore: productionStateStore });
const durableTaskStore = new DurableTaskStore({
  rootDir: config.workflowRuntime.productionStateDirectory
});
// 这两把密钥必须跨重启保持不变：落盘 Artifact 上的 groundingSeal 与 boundarySignature
// 都是用它们签的，换钥等于让用户恢复的 Run 在下一次点击时全部作废。
// 密钥材料只留在这里，不进 config 对象——/api/health 现在是逐字段挑选，
// 但把密钥放进那个对象，离一次随手的展开就只有一步。
const groundingKeyEntry = await loadOrCreatePersistentKey({
  directory: config.workflowRuntime.productionStateDirectory,
  fileName: ".grounding-key",
  byteLength: 32,
  label: "Grounding 密钥",
  envValue: process.env.WORKFLOW_GROUNDING_KEY
});
const characterBoundaryKeyEntry = await loadOrCreatePersistentKey({
  directory: config.workflowRuntime.productionStateDirectory,
  fileName: ".character-boundary-key",
  byteLength: 32,
  label: "全局角色边界密钥",
  envValue: process.env.WORKFLOW_CHARACTER_BOUNDARY_KEY
});
const directorPlanLibrary = new DirectorPlanLibrary(
  path.join(config.workflowRuntime.productionStateDirectory + "-story-library", "library.sqlite"), groundingKeyEntry.key
);
const directorPlanSessionStore = new DirectorPlanSessionStore(
  path.join(config.workflowRuntime.productionStateDirectory + "-story-library", "plan-sessions.sqlite")
);
const workflow = new WorkflowService({
  directorPlanLibrary,
  clients,
  stageDefaults,
  characterBoundarySignatureRequired: config.workflowRuntime.characterBoundarySignatureRequired,
  groundingKey: groundingKeyEntry.key,
  characterBoundaryKey: characterBoundaryKeyEntry.key,
  attemptStore,
  partialRepairDebugWriter,
  fullModelOutputLogWriter,
  stageModelOutputLogWriters
});
const durableTaskManager = new DurableTaskManager({
  productionStore: productionStateStore,
  taskStore: durableTaskStore,
  coordinator: productionRunCoordinator,
  localStallMs: config.durableTasks.localStallMs,
  providerGraceMs: config.durableTasks.providerGraceMs,
  maxQueuedBytes: config.durableTasks.maxQueuedBytes,
  pools: config.durableTasks.pools
});
const castOrchestration = new CastOrchestrationService({
  environment: config.fullStoryV2Pipeline.environment,
  audience: config.fullStoryV2Pipeline.audience,
  confirmationTtlMs: config.fullStoryV2Pipeline.castConfirmationTtlMs,
  storyProvider: workflow.storyClient
});
const publicDir = path.join(root, "public");
const browserWorkspaceRoot = `${config.workflowRuntime.productionStateDirectory}-browser-workspaces`;
const browserWorkspaceCleanup = new BrowserWorkspaceCleanup({
  productionStore: productionStateStore,
  taskManager: durableTaskManager,
  coordinator: productionRunCoordinator,
  publicDir,
  cleanupRoot: `${browserWorkspaceRoot}-cleanup`,
  outputLogRoots: [fullModelOutputLogWriter.outputRoot, animationModelOutputLogWriter.outputRoot,
    ...[...stageModelOutputLogWriters.values()].map((writer) => writer.outputRoot)].filter(Boolean)
});
const browserWorkspaceStore = new BrowserWorkspaceStore({
  rootDir: browserWorkspaceRoot,
  cleanupRun: (run) => browserWorkspaceCleanup.cleanup(run)
});
const canvasStore = createCanvasStore(
  productionStateStore,
  browserWorkspaceStore,
  (shot, input) => selectCanvasCameras(workflow, shot, input),
  (plan, input, referenceDataUrl) => adaptCanvasImagePrompt(workflow, plan, input, referenceDataUrl)
);
const timelineEditorService = createTimelineEditorService({
  store: productionStateStore,
  workspaces: browserWorkspaceStore,
  publicDir
});
const handleBrowserWorkspace = createBrowserWorkspaceHandler({ store: browserWorkspaceStore });

async function browserWorkspaceDebugRoot(kind, fallback) {
  const context = currentDurableTaskContext();
  if (!context) return fallback;
  try {
    const task = await context.getTask();
    const run = await productionStateStore.loadRun({ projectId: task.projectId, runId: task.runId, includeContent: false });
    return run.metadata?.browserWorkspaceId
      ? path.join(productionStateStore.runDirectory(run.projectId, run.runId), "debug", kind)
      : fallback;
  } catch {
    // A late observer after deletion must never fall back to an unowned log.
    return null;
  }
}

// variantId 默认取请求里的候选 id；「从剧情开始」的 Run 由调用方传故事位 V1。
async function fullStoryModelOutputTrace(request, body = {}, variantId = body?.variant?.id) {
  if (!fullModelOutputLogWriter.enabled) return null;
  const result = await resolveFullStoryModelOutputTrace({
    headers: request?.headers || {},
    variantId,
    loadRun: (input) => productionStateStore.loadRun(input)
  });
  if (result.warning) console.warn(result.warning);
  return result.context;
}

async function animationPlanModelOutputTrace(request, body = {}, variantId = body?.variant?.id) {
  if (!animationModelOutputLogWriter.enabled) return null;
  const result = await resolveAnimationPlanModelOutputTrace({
    headers: request?.headers || {},
    variantId,
    loadRun: (input) => productionStateStore.loadRun(input)
  });
  if (result.warning) console.warn(result.warning);
  return result.context;
}

const routes = {
  "/api/analyze": (body) => workflow.analyze(body),
  "/api/reconstruct": (body) => workflow.reconstruct(body),
  "/api/brief": (body) => workflow.createBrief(body),
  "/api/visual-guardrails": (body) => workflow.createVisualGuardrails(body),
  "/api/variants": (body) => {
    // 与 /api/full-story 同规格：候选的 estimatedSeconds 合计决定下游成片长度，
    // 所以目标时长必须在这一阶段就能送到。只进提示词，不写入 Artifact、不参与
    // 派生。这里只拦明显非法的值，不裁决「这个时长合不合适」。
    if (body?.targetDurationSeconds != null && !isValidStoryDurationSeconds(body.targetDurationSeconds)) {
      throw new InputError(
        `targetDurationSeconds 必须是 ${STORY_DURATION_MIN_SECONDS}-${STORY_DURATION_MAX_SECONDS} 之间的整数秒`
      );
    }
    return workflow.createVariants(body);
  },
  "/api/full-story": async (body, { request } = {}) => {
    // 用户在「设定创作宇宙」选的目标时长。只进提示词，不写入 Artifact、不参与派生——
    // Artifact 里的 targetDurationSeconds 仍由 deriveFullStoryTargetDuration 从时间轴签发。
    // 这里只拦明显非法的值，不裁决「这个时长合不合适」。
    if (body?.targetDurationSeconds != null && !isValidStoryDurationSeconds(body.targetDurationSeconds)) {
      throw new InputError(
        `targetDurationSeconds 必须是 ${STORY_DURATION_MIN_SECONDS}-${STORY_DURATION_MAX_SECONDS} 之间的整数秒`
      );
    }
    const validateBoundCandidate = (candidate) => {
      // 剧本格式的主题变体（2026-10-24）只核形状；故事候选那套严格 Schema 与原片对照不适用。
      if (isScriptVariant(candidate)) return ensureScriptVariant(candidate, { path: "selectedCandidate" });
      ensureStoryCandidateContract(candidate, { path: "selectedCandidate" });
      ensureThemeVariantsMatchProfile(
        { variants: [candidate] },
        body?.creatorProfile,
        body?.creativeBrief,
        body?.visualGuardrails
      );
      return candidate;
    };
    const candidateBinding = await resolveFullStoryCandidateBinding({
      headers: request?.headers || {},
      body,
      loadRun: (input) => productionStateStore.loadRun(input),
      validateCandidate: validateBoundCandidate
    });
    const result = await workflow.createFullStory(candidateBinding.input, {
      traceContext: await fullStoryModelOutputTrace(request, candidateBinding.input)
    });
    await assertFullStoryCandidateBindingCurrent(candidateBinding, {
      loadRun: (input) => productionStateStore.loadRun(input),
      validateCandidate: validateBoundCandidate
    });
    return result;
  },
  "/api/animation-plan": async (body, { request } = {}) => {
    // 角色表情规则：页面 2026-10-09 起不再发送（由角色画风接替），服务端照旧接受；
    // 4.0 分镜把它原样记进 productionStrategy.characterExpressionRules。
    // 这里只拦明显非法的值，不裁决「这条规则写得好不好」。
    if (body?.characterExpressionRules !== undefined && !isValidCharacterExpressionRules(body.characterExpressionRules)) {
      throw new InputError(`characterExpressionRules 必须是不超过 ${CHARACTER_EXPRESSION_RULES_MAX_CHARS} 字符的字符串`);
    }
    assertCharacterArtStyleInput(body);
    return animationPromptCapture.run({
    route: "/api/animation-plan",
    variantId: body?.variant?.id,
    provider: String(body?.modelOverrides?.animationPlan?.provider || stageDefaults.animationPlan.provider || ""),
    traceContext: await animationPlanModelOutputTrace(request, body)
  }, () => body?.includeCompilerMetadata
      ? workflow.createAnimationPlanWithMetadata(body)
      : workflow.createAnimationPlan(body));
  },
  // 剧情体检：只出报告。不签发 Artifact、不进 lineage、不 stale 任何东西、不阻断后续阶段。
  "/api/story-quality-review": (body) => workflow.createStoryQualityReview(body),
  // 按体检意见修改：只出修订稿。**不签发任何东西**——返回合并后的剧情供页面预览，
  // 用户点「采纳」时才由浏览器走既有的 fullStory 签发流程。
  "/api/story-quality-repair": (body) => workflow.createStoryQualityRepair(body),
  // 候选对照评审：同样只出报告。送审投影里剥掉候选的自我评价字段，让动作链自己说话；
  // verdict 里的 drop 只是一句话，不删候选、不改数量、不触发任何 stale。
  "/api/story-candidate-review": (body) => workflow.createStoryCandidateReview(body),
  // 命题定向修订：按对照评审报出的因果断裂只改被点名的那一个命题。**不签发任何东西**——
  // 返回合并后的整批供页面预览，用户点「采纳」时才由浏览器走既有的 themeVariants 签发流程。
  "/api/story-candidate-revision": (body) => workflow.createStoryCandidateRevision(body),
  // 完整剧情的展开前体检：原样调用候选对照评审（只送选中的这一个候选）并加一次承诺核对，
  // 确定性地给出「先修订候选」还是「直接展开」。与评审同规格，只出报告、不签发任何东西；
  // 候选要改，只能由用户在页面上采纳修订、签发新版本之后再展开。
  "/api/full-story-precheck": (body) => workflow.createFullStoryPrecheck(body),
  // 导演助手（2026-10-09）：理解对话栏里打的字。只出建议——模型从页面送来的动作清单里选一个编号，
  // 不签发任何东西、不执行任何东西；执行只在用户点卡片上的「确认执行」之后，由页面调原有按钮。
  "/api/director-agent/turn": (body) => workflow.createDirectorAgentTurn(body),
  // 故事规划助手（2026-11-29）：渐进剧作共创与成稿，同步运行并统计用量，不签发 Artifact。
  "/api/director-agent/plan/topics": (body) => workflow.createDirectorPlanTopics(body),
  "/api/director-agent/plan/library/meme-research": (body) => workflow.researchDirectorPlanMeme(body),
  "/api/director-agent/plan/engines/extract": (body, { originalVideos, planSession } = {}) => workflow.extractDirectorPlanStoryEngine(body, originalVideos, planSession),
  "/api/director-agent/plan/turn": (body, { originalVideos, planSession } = {}) => workflow.createDirectorPlanTurn(body, originalVideos, planSession),
  "/api/director-agent/plan/draft": (body, { originalVideos, planSession } = {}) => workflow.createDirectorPlanDraft(body, originalVideos, planSession),
  // 一句话修改（2026-10-11）：按用户在导演助手里说的原话写修改稿。**只出修改稿，不签发任何东西**；
  // 被改的那一份与它的上游由服务端从 Run 里读当前版本，请求里不收任何副本。采纳走
  // /api/production/one-sentence-edit/adopt，由服务端重新应用、核对摘要后签发。
  "/api/one-sentence-edit/draft": (body) => oneSentenceEditDraft(body),
  "/api/refine-character-reference": (body) => workflow.refineCharacterReference(body),
  "/api/generate-shot-video": async (body) => {
    const productionMedia = await resolveProductionMediaContext(body, { required: true });
    const authoritativeInput = resolveAuthoritativeShotVideoInput({
      planArtifactId: productionMedia.planArtifactId,
      planEntry: productionMedia.planEntry,
      currentShotId: body.shotId || body.shot?.shotId,
      promptOverride: body.promptOverride,
      requestedSchemaVersion: body.animationPromptSchemaVersion,
      selectedVariantId: body.selectedVariantId
    });
    const request = {
      ...body,
      shot: authoritativeInput.shot,
      characterReferences: authoritativeInput.characterReferences,
      referenceAssets: resolveAuthoritativeShotVideoReferenceAssets(
        body.referenceAssets,
        productionMedia.planEntry.content,
        authoritativeInput.shot
      ),
      videoPromptSource: authoritativeInput.promptSource
    };
    const visualGuardrails = verifyBoundaryForMedia(productionMedia, body);
    // 角色参考的写法偏差只提醒、照常生成（2026-10-25）；缺固定角色参考仍在这里抛错。
    const boundaryWarning = shotVideoCharacterBoundaryWarning(request.characterReferences, visualGuardrails, request.shot);
    const setting = shotVideoRequestSetting(body);
    if (Object.hasOwn(body, "localH3SkipContextIr") && body.localH3SkipContextIr !== undefined && typeof body.localH3SkipContextIr !== "boolean") {
      throw new ProductionStateError("localH3SkipContextIr 必须是布尔值。", {
        code: "SHOT_VIDEO_CONFIG_INVALID",
        httpStatus: 400
      });
    }
    if (body.localH3SkipContextIr === true && setting.provider !== "LocalH3") {
      throw new ProductionStateError("跳过 Context-IR 直出选项仅适用于本地 H3（LocalH3）。", {
        code: "SHOT_VIDEO_CONFIG_INVALID",
        httpStatus: 400
      });
    }
    ensureCharacterPromptMatchesBoundary(shotVideoGenerationPromptText(request), visualGuardrails, {
      requireRequiredTraits: false,
      promptScope: "multi_character"
    });
    if (
      String(body.aspectRatio || "").trim()
      && body.aspectRatio !== productionMedia.planAspectRatio
    ) {
      throw new ProductionStateError("视频请求画幅与当前 Animation Plan 不一致", {
        code: "MEDIA_PLAN_ASPECT_RATIO_MISMATCH",
        httpStatus: 409,
        details: [{ requested: body.aspectRatio, currentPlan: productionMedia.planAspectRatio }]
      });
    }
    const trustedPreviousShotReference = await previousVideoForMedia(productionMedia, request.shot.shotId, request);
    if (body.tailDenoiseRevision !== undefined) {
      const entry = currentTailDenoise(productionMedia.latestArtifacts, productionMedia.planArtifactId, request.shot.shotId, body.tailDenoiseRevision);
      const clean = entry.content;
      if (!matchesTailDenoiseSource(clean, trustedPreviousShotReference?.sourceArtifact)
          || clean.selectedIndex !== trustedPreviousShotReference.selectedIndex || typeof clean.filename !== "string" || path.basename(clean.filename) !== clean.filename
          || clean.url !== productionMedia.imagePublicBasePath + "/" + clean.filename) throw staleTailDenoise();
      trustedPreviousShotReference.denoised = {...clean, path:path.join(productionMedia.imageOutputRoot, clean.filename)};
    }
    const generated = await generateShotVideo({
      ...request,
      referenceAssets: request.referenceAssets.map(shotVideoWorkerReferenceAsset),
      visualGuardrails,
      aspectRatio: body.outputAspectRatio === undefined ? productionMedia.planAspectRatio : requiredVideoOutputRatio(body.outputAspectRatio, setting),
      videoProvider: setting.provider,
      videoModel: setting.model,
      ...(productionMedia ? {
        libTvRunId: productionMedia.runId,
        ...(["Lovart", "Dreamina"].includes(setting.provider) ? {runId:productionMedia.runId, accountVersion:body.accountVersion} : {}),
        outputRoot: productionMedia.videoOutputRoot,
        publicBasePath: productionMedia.videoPublicBasePath,
        filenamePrefix: productionMedia.filenamePrefix,
        ...(productionMedia.workspaceMediaLifetime || {})
      } : {}),
      trustedPreviousShotReference,
      assertProductionContextCurrent: async () => {
        const currentMedia = await resolveProductionMediaContext(body, { required: true });
        if (!trustedPreviousShotReference) return;
        if (body.tailDenoiseRevision !== undefined) {
          currentTailDenoise(currentMedia.latestArtifacts, currentMedia.planArtifactId, request.shot.shotId, body.tailDenoiseRevision);
        }
        const currentPrevious = await previousVideoForMedia(currentMedia, request.shot.shotId, request);
        if (
          currentPrevious?.sourceArtifact?.artifactId !== trustedPreviousShotReference.sourceArtifact?.artifactId
          || currentPrevious?.sourceArtifact?.revision !== trustedPreviousShotReference.sourceArtifact?.revision
          || currentPrevious?.sourceArtifact?.contentDigest !== trustedPreviousShotReference.sourceArtifact?.contentDigest
          || currentPrevious?.selectedIndex !== trustedPreviousShotReference.selectedIndex
          || currentPrevious?.sourceOutputUrl !== trustedPreviousShotReference.sourceOutputUrl
        ) {
          throw new ProductionStateError("上一镜当前候选已更新，拒绝继续使用旧的抽帧结果。", {
            code: "SHOT_VIDEO_PREVIOUS_REFERENCE_STALE",
            httpStatus: 409
          });
        }
      }
    });
    // boundaryWarning 只用于展示：镜头视频任务把它转成 notices，写 Artifact 前剥掉。
    return boundaryWarning
      ? { ...generated, boundaryWarning: `${CHARACTER_BOUNDARY_WARNING_PREFIX}${boundaryWarning}` }
      : generated;
  },
  "/api/run": (body) => workflow.run(body)
};

// AI 导演（参考视频 Run）的六步。第一步「去配乐与转写」在本机跑、不调模型（2026-10-24）；
// 它的转写稿逐字交给分析与还原（sourceTranscriptText，进封印），也交给主题变体。
// 主题变体（2026-10-24 起）由模型看接触表、读转写稿、按角色边界写 N 篇完整剧本（themeVariants 的剧本格式）。
// stage.key 是页面与进度用的名字；stage.modelStage 是模型设置的阶段名（没有就是 key；本机那一步没有模型阶段）。
const DIRECTOR_PIPELINE_STAGES = Object.freeze([
  {
    key: "sourceTranscript",
    taskKind: "sourceTranscript",
    artifactId: SOURCE_TRANSCRIPT_ARTIFACT_ID,
    artifactType: SOURCE_TRANSCRIPT_ARTIFACT_ID,
    dependencyIds: [],
    modelStage: null,
    taskDefinition: ({ projectId, runId, raw }) => sourceTranscriptTaskDefinition({ projectId, runId, raw })
  },
  {
    key: "analysis",
    taskKind: "analyze",
    artifactId: "referenceAnalysis",
    artifactType: "referenceAnalysis",
    dependencyIds: [SOURCE_TRANSCRIPT_ARTIFACT_ID],
    route: "/api/analyze",
    buildInput: (raw, artifacts) => ({
      ...pipelineMediaInput(raw),
      sourceTranscriptText: sourceTranscriptText(artifacts)
    })
  },
  {
    key: "reconstruction",
    taskKind: "reconstruct",
    artifactId: "sourceScriptReconstruction",
    artifactType: "sourceScriptReconstruction",
    dependencyIds: ["referenceAnalysis", SOURCE_TRANSCRIPT_ARTIFACT_ID],
    route: "/api/reconstruct",
    buildInput: (raw, artifacts) => ({
      ...pipelineMediaInput(raw),
      // 与分析逐字节相同（同一份 Artifact），还原核对分析封印时才对得上。
      sourceTranscriptText: sourceTranscriptText(artifacts),
      referenceAnalysis: artifacts.referenceAnalysis
    })
  },
  {
    key: "brief",
    taskKind: "brief",
    artifactId: "creativeBrief",
    artifactType: "creativeBrief",
    dependencyIds: ["referenceAnalysis", "sourceScriptReconstruction"],
    route: "/api/brief",
    buildInput: (raw, artifacts) => ({
      referenceAnalysis: artifacts.referenceAnalysis,
      sourceScriptReconstruction: artifacts.sourceScriptReconstruction,
      creatorProfile: raw.creatorProfile,
      modelOverrides: raw.modelOverrides
    })
  },
  {
    key: "visualGuardrails",
    taskKind: "visualGuardrails",
    artifactId: "visualGuardrails",
    artifactType: "visualGuardrails",
    dependencyIds: ["referenceAnalysis", "sourceScriptReconstruction", "creativeBrief"],
    route: "/api/visual-guardrails",
    buildInput: (raw, artifacts) => ({
      ...pipelineMediaInput(raw),
      referenceAnalysis: artifacts.referenceAnalysis,
      sourceScriptReconstruction: artifacts.sourceScriptReconstruction,
      creativeBrief: artifacts.creativeBrief
    })
  },
  {
    key: "variants",
    taskKind: "variants",
    artifactId: "themeVariants",
    artifactType: "themeVariants",
    // 分析、还原、简报不给模型看，只用来验角色边界的签名（sourceDigest 包含它们），所以仍是依赖。
    dependencyIds: ["referenceAnalysis", "sourceScriptReconstruction", "creativeBrief", "visualGuardrails", SOURCE_TRANSCRIPT_ARTIFACT_ID],
    modelStage: REFERENCE_REWRITE_STAGE,
    invoke: (trustedInput) => runScriptVariants(trustedInput),
    // 「换一批」也走这一项（standaloneVariantsTaskDefinition），所以副本与模型设置在这里再查一次。
    buildInput: async (raw, artifacts, run, ids) => {
      await assertWorkspaceSourceReadable(run);
      assertScriptVariantsStageReady(raw);
      return scriptVariantsStageInput(raw, artifacts, run, ids);
    }
  }
]);

function scriptVariantsStageInput(raw, artifacts, run, ids) {
  return {
    ...trustedWorkspaceSource(run, ids),
    referenceAnalysis: artifacts.referenceAnalysis,
    sourceScriptReconstruction: artifacts.sourceScriptReconstruction,
    creativeBrief: artifacts.creativeBrief,
    visualGuardrails: artifacts.visualGuardrails,
    transcriptText: sourceTranscriptText(artifacts),
    creatorProfile: raw.creatorProfile,
    count: raw.count,
    // 白名单是显式构造：漏掉这个键会让 Durable 路径静默丢弃目标时长，
    // 表现为「浏览器直调有效、走任务队列无效」。
    targetDurationSeconds: raw.targetDurationSeconds,
    modelOverrides: raw.modelOverrides
  };
}

const DIRECTOR_PIPELINE_MODEL_STAGES = DIRECTOR_PIPELINE_STAGES
  .map((stage) => pipelineModelStage(stage))
  .filter(Boolean);

function pipelineModelStage(stage) {
  return Object.prototype.hasOwnProperty.call(stage, "modelStage") ? stage.modelStage : stage.key;
}

function sourceTranscriptText(artifacts = {}) {
  const transcript = artifacts[SOURCE_TRANSCRIPT_ARTIFACT_ID];
  if (!transcript || typeof transcript.text !== "string" || !transcript.text.trim()) {
    throw new ProductionStateError("这个 Run 还没有去配乐与转写的结果，请重新运行 AI 导演。", {
      code: "SOURCE_TRANSCRIPT_REQUIRED",
      httpStatus: 409
    });
  }
  return transcript.text;
}

function taskDefinitionForRequest(body = {}) {
  const projectId = safeIdentifier(body.projectId, "projectId");
  const runId = safeIdentifier(body.runId, "runId");
  const kind = String(body.kind || "").trim();
  const input = plainObject(body.input);
  if (kind === "directorPipeline") {
    const forbiddenResumeKeys = ["resumeFromStage", "startStage", "stageIndex", "resumeStage"]
      .filter((key) => Object.prototype.hasOwnProperty.call(input, key));
    if (forbiddenResumeKeys.length) {
      throw new ProductionStateError("Pipeline 续跑阶段只能由服务端根据 current Artifact 链决定。", {
        code: "TASK_RESUME_HINT_FORBIDDEN",
        httpStatus: 400,
        details: forbiddenResumeKeys.map((key) => ({ key }))
      });
    }
    return directorPipelineTaskDefinition({ projectId, runId, input });
  }
  if (kind === "storyPipeline") return storyPipelineTaskDefinition({ projectId, runId, input });
  if (["analyze", "reconstruct", "brief", "visualGuardrails"].includes(kind)) {
    const stage = DIRECTOR_PIPELINE_STAGES.find((item) => item.taskKind === kind);
    return pipelineStageTaskDefinition({ projectId, runId, raw: input, stage });
  }
  if (kind === "variants") return standaloneVariantsTaskDefinition({ projectId, runId, input });
  if (kind === "fullStory") return fullStoryTaskDefinition({ projectId, runId, input });
  if (kind === "animationPlan") return animationPlanTaskDefinition({ projectId, runId, input });
  if (kind === "shotVideoPrompt") return shotVideoPromptTaskDefinition({ projectId, runId, input });
  if (kind === "characterReferenceRefine") return characterReferenceRefineTaskDefinition({ projectId, runId, input });
  if (kind === "characterReferenceImages") return characterReferenceImagesTaskDefinition({ projectId, runId, input });
  if (kind === "locationReferenceImages") return locationReferenceImagesTaskDefinition({ projectId, runId, input });
  if (kind === "canvasShotImage") return canvasShotImageTaskDefinition({ projectId, runId, input });
  if (kind === "canvasPanorama" || kind === "canvasCameraImage") return canvasImageTaskDefinition({projectId,runId,kind,input});
  if (kind === "tailDenoise") return tailDenoiseTaskDefinition({ projectId, runId, input });
  if (kind === "shotVideo") return shotVideoTaskDefinition({ projectId, runId, input });
  // 旧的 shotVideoBatch / shotFrameImage / animationPromptRewrite 已于 2026-10-11 随旧 2.0/3.0 分镜删除：
  // 建新任务一律落到下面的 TASK_KIND_UNSUPPORTED；Task Store 不校验 kind，旧任务记录照常读出。
  throw new ProductionStateError(`不支持 Durable Task kind：${kind || "(空)"}`, {
    code: "TASK_KIND_UNSUPPORTED",
    httpStatus: 400
  });
}

function directorPipelineTaskDefinition({ projectId, runId, input }) {
  const inputDigest = contentDigest(nonArtifactInputDigestSource(input));
  const totalStages = DIRECTOR_PIPELINE_STAGES.length;
  return {
    projectId,
    runId,
    kind: "directorPipeline",
    pool: "workflow",
    targetArtifactIds: DIRECTOR_PIPELINE_STAGES.map((stage) => stage.artifactId),
    modelSnapshot: modelSnapshotFor(input, DIRECTOR_PIPELINE_MODEL_STAGES),
    prepare: async ({ run }) => {
      assertRunEntryMode(run, "video");
      const expectedSourceDigest = String(run.metadata?.sourceVideoDigest || "").trim().toLowerCase();
      const actualSourceDigest = String(input.sourceVideoDigest || "").trim().toLowerCase();
      const requiresSourceMedia = ["referenceAnalysis", "sourceScriptReconstruction", "visualGuardrails"]
        .some((artifactId) => !pipelineArtifactReusable(run, stageForArtifact(artifactId)));
      if (requiresSourceMedia && expectedSourceDigest && actualSourceDigest !== expectedSourceDigest) {
        throw new ProductionStateError("重新上传的视频与当前 Run 的原始文件 SHA-256 不一致。", {
          code: "TASK_SOURCE_VIDEO_DIGEST_MISMATCH",
          httpStatus: 409,
          details: [{ expectedSourceDigest, actualSourceDigest: actualSourceDigest || null }]
        });
      }
      // 转写与主题变体都在服务端读页面工作区里的副本：建任务之前就把能确定的条件查完，不满足 4xx、不建任务。
      const needsTranscript = !pipelineArtifactReusable(run, stageForArtifact(SOURCE_TRANSCRIPT_ARTIFACT_ID));
      const needsVariants = !pipelineArtifactReusable(run, stageForArtifact("themeVariants"));
      if (needsTranscript || needsVariants) {
        await assertWorkspaceSourceReadable(run);
        if (needsTranscript) await assertSourceTranscriptToolsAvailable();
        if (needsVariants) assertScriptVariantsStageReady(input);
      }
      return {
        input: structuredClone(input),
        inputDigest,
        targetArtifactIds: DIRECTOR_PIPELINE_STAGES.map((stage) => stage.artifactId),
        modelSnapshot: modelSnapshotFor(input, DIRECTOR_PIPELINE_MODEL_STAGES),
        progress: { completedStages: 0, totalStages, controlState: "running" }
      };
    },
    execute: async (raw, context) => {
      const completed = [];
      const usages = [];
      let reusedStages = 0;
      for (const stage of DIRECTOR_PIPELINE_STAGES) {
        const snapshot = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
        const existing = snapshot.latestArtifacts?.[stage.artifactId];
        if (pipelineArtifactReusable(snapshot, stage)) {
          completed.push(lineageRef(existing.lineage));
          reusedStages += 1;
          await context.heartbeat({
            reusedStages,
            completedStages: completed.length,
            totalStages,
            currentStage: stage.artifactId,
            reusedCurrentArtifact: true
          });
          continue;
        }
        assertPipelineMediaAvailable(stage, raw);
        await context.heartbeat({
          completedStages: completed.length,
          totalStages,
          currentStage: stage.artifactId
        });
        const child = await context.runChild(pipelineStageTaskDefinition({ projectId, runId, raw, stage }));
        completed.push(...(child.resultArtifactRefs || []));
        if (child.usage) usages.push(child.usage);
        await context.heartbeat({
          completedStages: completed.length,
          totalStages,
          currentStage: stage.artifactId
        });
      }
      const run = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
      return {
        resultArtifactRefs: completed,
        usage: mergeTaskUsages(usages),
        progress: { completedStages: totalStages, totalStages, reusedStages },
        compatibilityResult: Object.fromEntries(DIRECTOR_PIPELINE_STAGES.map((stage) => [
          stage.artifactId,
          run.latestArtifacts?.[stage.artifactId]?.content
        ]))
      };
    }
  };
}

function stageForArtifact(artifactId) {
  return DIRECTOR_PIPELINE_STAGES.find((stage) => stage.artifactId === artifactId);
}

// 复用某一步的 current 产物时，要求它的依赖包含这一步现在的全部依赖（2026-10-24）。
// 只看状态的话，加了转写这一步以后旧 Run 会拿没听过台词稿的旧分析接着用。
function pipelineArtifactReusable(run, stage) {
  const existing = run?.latestArtifacts?.[stage.artifactId];
  if (existing?.lineage?.status !== "current") return false;
  const recorded = new Set((existing.lineage.dependencies || []).map((dependency) => dependency?.artifactId));
  return stage.dependencyIds.every((artifactId) => recorded.has(artifactId));
}

function pipelineStageTaskDefinition({ projectId, runId, raw, stage }) {
  if (stage.taskDefinition) return stage.taskDefinition({ projectId, runId, raw });
  const modelStage = pipelineModelStage(stage);
  return artifactRouteTaskDefinition({
    projectId,
    runId,
    kind: stage.taskKind,
    pool: "workflow",
    artifactId: stage.artifactId,
    artifactType: stage.artifactType,
    dependencyIds: stage.dependencyIds,
    modelStages: modelStage ? [modelStage] : [],
    rawInput: raw,
    prepareInput: (run) => {
      assertRunEntryMode(run, "video");
      assertCompatibleArtifactCopies(run, raw, [
        ["referenceAnalysis", "referenceAnalysis"],
        ["sourceScriptReconstruction", "sourceScriptReconstruction"],
        ["creativeBrief", "creativeBrief"],
        ["visualGuardrails", "visualGuardrails"]
      ]);
      return stage.buildInput(raw, currentArtifactContents(run), run, { projectId, runId });
    },
    invoke: stage.invoke || ((trustedInput, request) => routes[stage.route](trustedInput, { request }))
  });
}

// AI 导演第一步「去配乐与转写」（2026-10-24）：读页面工作区里的参考视频副本，在本机用 Bandit 分轨、whisper 转写，
// 提交 Artifact sourceTranscript。不调模型；没有上游依赖，靠 sourceVideoDigest 绑定这支视频。
function sourceTranscriptTaskDefinition({ projectId, runId, raw }) {
  return artifactRouteTaskDefinition({
    projectId,
    runId,
    kind: "sourceTranscript",
    pool: "workflow",
    artifactId: SOURCE_TRANSCRIPT_ARTIFACT_ID,
    artifactType: SOURCE_TRANSCRIPT_ARTIFACT_ID,
    dependencyIds: [],
    modelStages: [],
    rawInput: raw,
    prepareInput: async (run) => {
      assertRunEntryMode(run, "video");
      const source = trustedWorkspaceSource(run, { projectId, runId });
      await assertWorkspaceSourceReadable(run);
      await assertSourceTranscriptToolsAvailable();
      return source;
    },
    invoke: (trustedInput) => runSourceTranscript(trustedInput)
  });
}

// 只从 Run 元数据取：工作区 id、源视频摘要、文件名与时长。读副本、查工具另做（要等待）。
function trustedWorkspaceSource(run, { projectId, runId } = {}) {
  const workspaceId = String(run?.metadata?.browserWorkspaceId || "");
  const sourceVideoDigest = String(run?.metadata?.sourceVideoDigest || "").toLowerCase();
  if (!workspaceId || !sourceVideoDigest) {
    throw new ProductionStateError("去配乐、转写和主题变体都要用页面上传的参考视频；这个 Run 没有绑定页面工作区或参考视频。请重新上传同一支视频。", {
      code: "TASK_SOURCE_MEDIA_REQUIRED", httpStatus: 409
    });
  }
  const videoName = String(run.metadata?.sourceVideo?.name || "");
  return {
    projectId: projectId || run.projectId,
    runId: runId || run.runId,
    workspaceId,
    sourceVideoDigest,
    videoTitle: videoName.replace(/\.[A-Za-z0-9]{1,5}$/u, ""),
    demoDurationSeconds: Number(run.metadata?.sourceVideo?.duration) || 45
  };
}

async function assertWorkspaceSourceReadable(run) {
  const { workspaceId } = trustedWorkspaceSource(run);
  if (workflow.mode !== "live") return;
  await browserWorkspaceStore.getSource(workspaceId).catch((error) => {
    throw new ProductionStateError("参考视频副本不在了，请重新上传同一支视频。", {
      code: "TASK_SOURCE_MEDIA_REQUIRED", httpStatus: 409, cause: error
    });
  });
}

async function assertSourceTranscriptToolsAvailable() {
  const tools = await sourceTranscriptHealth();
  if (!tools.available) {
    throw new ProductionStateError(tools.reason, { code: "SOURCE_TRANSCRIPT_TOOLS_UNAVAILABLE", httpStatus: 409 });
  }
}

// 主题变体所选的供应商必须能看图、而且配置好了；在建任务之前就说清楚，不等跑完前五步才报错。
function assertScriptVariantsStageReady(input) {
  if (workflow.mode !== "live") return;
  const settings = workflow.resolveStage(REFERENCE_REWRITE_STAGE, input);
  try {
    workflow.assertScriptVariantsStage(settings);
  } catch (error) {
    throw new ProductionStateError(error.message, { code: "SCRIPT_VARIANTS_STAGE_UNAVAILABLE", httpStatus: 409, cause: error });
  }
}

function sourceWorkDirectory(trusted) {
  return {
    workRoot: path.join(productionStateStore.runDirectory(trusted.projectId, trusted.runId), "media-work"),
    lifetimeFile: productionStateStore.manifestPath(trusted.projectId, trusted.runId)
  };
}

async function runSourceTranscript(trusted) {
  const stepMax = SOURCE_TRANSCRIPT_STEPS.length;
  const onStep = async (step) => {
    const stepIndex = SOURCE_TRANSCRIPT_STEPS.findIndex((item) => item.key === step) + 1;
    await durableTaskHeartbeat({ step, stepIndex, stepMax }, { stallMs: REFERENCE_REWRITE_STEP_STALL_MS });
  };
  await onStep("separate");
  const result = workflow.mode === "live"
    ? await buildSourceTranscript({
      sourcePath: (await browserWorkspaceStore.getSource(trusted.workspaceId)).path,
      expectedDigest: trusted.sourceVideoDigest,
      ...sourceWorkDirectory(trusted),
      tools: config.referenceRewrite,
      onStep: async (step) => { if (step !== "separate") await onStep(step); },
      heartbeat: () => durableTaskHeartbeat({}, { stallMs: REFERENCE_REWRITE_STEP_STALL_MS })
    })
    : demoSourceTranscript(trusted.demoDurationSeconds);
  return {
    schemaVersion: SOURCE_TRANSCRIPT_SCHEMA_VERSION,
    text: result.text,
    sourceVideoDigest: trusted.sourceVideoDigest,
    durationSeconds: result.durationSeconds,
    hasAudio: result.hasAudio,
    separator: result.separator,
    ...(result.voiceRecovery ? { voiceRecovery: result.voiceRecovery } : {}),
    ...(result.whisperEngine ? { whisperEngine: result.whisperEngine } : {}),
    whisperModel: result.whisperModel,
    ...(result.demo ? { demo: true } : {})
  };
}

// 主题变体（剧本格式）：从服务端副本现切接触表；Gemini 时同时准备已验签的原视频
// （≤12MB 内联直传，>12MB 且 <2GB 经 Gemini Files API 上传并在解析完成后清理云端临时文件），
// 交给模型写 N 篇剧本，再由服务端发 id 与 format。
async function runScriptVariants(trusted) {
  const stepMax = SCRIPT_VARIANT_STEPS.length;
  const onStep = async (step) => {
    const stepIndex = SCRIPT_VARIANT_STEPS.findIndex((item) => item.key === step) + 1;
    await durableTaskHeartbeat({ step, stepIndex, stepMax, streamedChars: 0, reasoningChars: 0 }, { stallMs: REFERENCE_REWRITE_STEP_STALL_MS });
  };
  await onStep("frames");
  const sourceRecord = workflow.mode === "live"
    ? await browserWorkspaceStore.getSource(trusted.workspaceId)
    : null;
  const workDirs = sourceWorkDirectory(trusted);
  const sheets = workflow.mode === "live"
    ? await buildContactSheets({
      sourcePath: sourceRecord.path,
      expectedDigest: trusted.sourceVideoDigest,
      ...workDirs,
      heartbeat: () => durableTaskHeartbeat({}, { stallMs: REFERENCE_REWRITE_STEP_STALL_MS })
    })
    : demoContactSheets(trusted.demoDurationSeconds);
  let preparedVideo = null;
  let nativeVideo = null;
  if (workflow.mode === "live") {
    const plannedStage = workflow.resolveStage(REFERENCE_REWRITE_STAGE, { modelOverrides: trusted.modelOverrides });
    if (plannedStage.provider === "Gemini") {
      preparedVideo = await prepareVerifiedNativeVideo({
        sourcePath: sourceRecord.path,
        expectedDigest: trusted.sourceVideoDigest,
        mimeType: sourceRecord.metadata?.type || "",
        fileName: sourceRecord.metadata?.name || "",
        inlineMaxBytes: GEMINI_INLINE_VIDEO_BYTES,
        fileUploadMaxBytes: GEMINI_FILE_API_MAX_BYTES,
        workRoot: workDirs.workRoot,
        lifetimeFile: workDirs.lifetimeFile
      });
      if (preparedVideo.included) {
        nativeVideo = preparedVideo.mode === "fileUpload"
          ? { filePath: preparedVideo.filePath, mimeType: preparedVideo.mimeType, displayName: preparedVideo.displayName }
          : { dataUrl: preparedVideo.dataUrl };
      }
    }
  }
  let rewrite;
  try {
    await onStep("write");
    rewrite = await workflow.createScriptVariants({
      frames: sheets.images,
      video: nativeVideo,
      contactSheets: sheets.layout,
      transcriptText: trusted.transcriptText,
      durationSeconds: sheets.durationSeconds,
      targetDurationSeconds: trusted.targetDurationSeconds,
      videoTitle: trusted.videoTitle,
      creatorProfile: trusted.creatorProfile,
      count: trusted.count,
      referenceAnalysis: trusted.referenceAnalysis,
      sourceScriptReconstruction: trusted.sourceScriptReconstruction,
      creativeBrief: trusted.creativeBrief,
      visualGuardrails: trusted.visualGuardrails,
      modelOverrides: trusted.modelOverrides
    });
  } finally {
    await preparedVideo?.cleanup?.();
  }
  const { result, metadata, settings, targetDurationSeconds, mediaMode, videoTransport } = rewrite;
  const call = metadata?.[REFERENCE_REWRITE_STAGE] || {};
  return sealScriptThemeVariants(result, {
    materials: {
      fps: sheets.layout.fps,
      frameCount: sheets.frameCount,
      sheetCount: sheets.images.length,
      durationSeconds: sheets.durationSeconds,
      targetDurationSeconds,
      ...(mediaMode ? { mediaMode } : {}),
      ...(videoTransport ? { videoTransport } : {}),
      ...(sheets.demo ? { demo: true } : {})
    },
    model: {
      provider: settings.provider,
      model: settings.model,
      effort: settings.effort,
      ...(settings.thinkingLevel ? { thinkingLevel: settings.thinkingLevel } : {}),
      providerCalls: Number(call.providerCalls) || 0,
      rejectedAttempts: Array.isArray(call.rejections) ? call.rejections.length : 0
    }
  });
}

// 本机工具状态缓存 30 秒：健康检查轮询时不必每次都跑 ffmpeg -version。
let sourceTranscriptHealthCache = null;
async function sourceTranscriptHealth() {
  if (workflow.mode !== "live") return { available: true, demo: true, reason: "", missing: [] };
  const now = Date.now();
  if (sourceTranscriptHealthCache && now - sourceTranscriptHealthCache.at < 30_000) return sourceTranscriptHealthCache.value;
  const value = await sourceTranscriptToolStatus(config.referenceRewrite);
  sourceTranscriptHealthCache = { at: now, value };
  return value;
}

// 「从剧情开始」的两步，按 Run 元数据里的 storyMode 选：
// - 只给角色设定：角色边界 → 单个故事候选，之后由父任务签发选中记录 variant:V1；
// - 粘贴完整故事：角色边界 → 可翻拍镜头（原文直接拆场，写 fullStory:V1），没有候选这一步。
// 与 DIRECTOR_PIPELINE_STAGES 并列、互不复用：AI 导演那条链的六个目标、「n/6」进度、
// 需要源视频的判断和 standaloneVariantsTaskDefinition 取最后一项的写法都保持原样。
// 子任务只能经由父任务创建，taskDefinitionForRequest 不接受它们的 kind。
const STORY_PIPELINE_GUARDRAILS_STAGE = Object.freeze({
  key: "visualGuardrails",
  taskKind: "storyVisualGuardrails",
  artifactId: "visualGuardrails",
  artifactType: "visualGuardrails",
  dependencyIds: [STORY_SOURCE_ARTIFACT_ID],
  buildInput: (raw, entry) => ({
    creatorProfile: entry.creatorProfile,
    modelOverrides: raw.modelOverrides
  }),
  invoke: (input, storyEntry) => workflow.createStoryEntryVisualGuardrails(input, { storyEntry })
});
const STORY_PIPELINE_CANDIDATE_STAGE = Object.freeze({
  key: "variants",
  taskKind: "storyCandidate",
  artifactId: "themeVariants",
  artifactType: "themeVariants",
  dependencyIds: [STORY_SOURCE_ARTIFACT_ID, "visualGuardrails"],
  buildInput: (raw, entry, artifacts) => ({
    creatorProfile: entry.creatorProfile,
    visualGuardrails: artifacts.visualGuardrails,
    targetDurationSeconds: raw.targetDurationSeconds,
    modelOverrides: raw.modelOverrides
  }),
  invoke: (input, storyEntry) => workflow.createStoryEntryCandidate(input, { storyEntry })
});
// 与分场页「重新拆分」（独立的 fullStory 任务）调同一个函数，只有一份实现。
const STORY_PIPELINE_SCENE_SCRIPT_STAGE = Object.freeze({
  key: "fullStory",
  taskKind: "storySceneScript",
  artifactId: `fullStory:${STORY_ENTRY_VARIANT_ID}`,
  artifactType: "fullStory",
  dependencyIds: [STORY_SOURCE_ARTIFACT_ID, "visualGuardrails"],
  buildInput: (raw, entry, artifacts) => ({
    creatorProfile: entry.creatorProfile,
    visualGuardrails: artifacts.visualGuardrails,
    targetDurationSeconds: raw.targetDurationSeconds,
    // 与页面「生成完整剧情」请求同一个版本：带完整角色表。
    fullStorySchemaVersion: FULL_STORY_CAST_SCHEMA_VERSION,
    modelOverrides: raw.modelOverrides
  }),
  invoke: (input, storyEntry, request) => storyEntrySourceFullStory(input, { request, storyEntry })
});
const STORY_PIPELINE_SELECTION_ARTIFACT_ID = `variant:${STORY_ENTRY_VARIANT_ID}`;

function storyPipelinePlan(storyMode) {
  const fromStorySource = storyMode === STORY_MODE_FULL_TEXT;
  const stages = fromStorySource
    ? [STORY_PIPELINE_GUARDRAILS_STAGE, STORY_PIPELINE_SCENE_SCRIPT_STAGE]
    : [STORY_PIPELINE_GUARDRAILS_STAGE, STORY_PIPELINE_CANDIDATE_STAGE];
  return {
    stages,
    // 只有「只给角色设定」有候选，才需要签发选中记录。
    signsSelection: !fromStorySource,
    targetArtifactIds: [
      ...stages.map((stage) => stage.artifactId),
      ...(fromStorySource ? [] : [STORY_PIPELINE_SELECTION_ARTIFACT_ID])
    ],
    modelStages: stages.map((stage) => stage.key)
  };
}

function storyPipelineTaskDefinition({ projectId, runId, input }) {
  const inputDigest = contentDigest(nonArtifactInputDigestSource(input));
  // 建任务时还没读 Run；真正的步骤、目标与模型快照在 prepare 里按 Run 元数据决定，
  // 任务管理器以 prepare 返回的为准。这里先按「只给角色设定」填一份占位。
  const placeholder = storyPipelinePlan(STORY_MODE_CHARACTER_ONLY);
  return {
    projectId,
    runId,
    kind: "storyPipeline",
    pool: "workflow",
    targetArtifactIds: [...placeholder.targetArtifactIds],
    dependencyIds: [STORY_SOURCE_ARTIFACT_ID],
    modelSnapshot: modelSnapshotFor(input, placeholder.modelStages),
    prepare: async ({ run }) => {
      const entry = trustedStoryEntryContext(run);
      assertStoryEntryProfileCopy(input, entry);
      if (input.targetDurationSeconds != null && !isValidStoryDurationSeconds(input.targetDurationSeconds)) {
        throw new InputError(`targetDurationSeconds 必须是 ${STORY_DURATION_MIN_SECONDS}-${STORY_DURATION_MAX_SECONDS} 之间的整数秒`);
      }
      const plan = storyPipelinePlan(entry.storyMode);
      return {
        input: structuredClone(input),
        inputDigest,
        targetArtifactIds: [...plan.targetArtifactIds],
        dependencyIds: [STORY_SOURCE_ARTIFACT_ID],
        modelSnapshot: modelSnapshotFor(input, plan.modelStages),
        progress: { completedStages: 0, totalStages: plan.stages.length }
      };
    },
    execute: async (raw, context) => {
      const initialRun = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
      const plan = storyPipelinePlan(trustedStoryEntryContext(initialRun).storyMode);
      const totalStages = plan.stages.length;
      const completed = [];
      const usages = [];
      let reusedStages = 0;
      for (const stage of plan.stages) {
        const snapshot = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
        const existing = snapshot.latestArtifacts?.[stage.artifactId];
        if (existing?.lineage?.status === "current") {
          completed.push(lineageRef(existing.lineage));
          reusedStages += 1;
          await context.heartbeat({
            reusedStages,
            completedStages: completed.length,
            totalStages,
            currentStage: stage.artifactId,
            reusedCurrentArtifact: true
          });
          continue;
        }
        await context.heartbeat({ completedStages: completed.length, totalStages, currentStage: stage.artifactId });
        const child = await context.runChild(storyPipelineStageTaskDefinition({ projectId, runId, raw, stage }));
        completed.push(...(child.resultArtifactRefs || []));
        if (child.usage) usages.push(child.usage);
        await context.heartbeat({ completedStages: completed.length, totalStages, currentStage: stage.artifactId });
      }
      if (plan.signsSelection) {
        // 「只给角色设定」只有一个候选：由服务端直接签发选中记录，浏览器不再提交 variant:V1。
        // 已经是同一份内容、同一个上游时不重复提交，免得把已经展开的完整剧情无故标成过期。
        const run = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
        const variants = requireCurrentArtifact(run, "themeVariants");
        const candidates = variants.content?.variants;
        const candidate = Array.isArray(candidates) && candidates.length === 1 ? candidates[0] : null;
        if (!candidate || candidate.id !== STORY_ENTRY_VARIANT_ID) {
          throw new ProductionStateError(`剧情入口的故事候选必须恰好一个、id 为 ${STORY_ENTRY_VARIANT_ID}。`, {
            code: "STORY_ENTRY_CANDIDATE_INVALID",
            httpStatus: 409
          });
        }
        const variantsRef = lineageRef(variants.lineage);
        const selection = run.latestArtifacts?.[STORY_PIPELINE_SELECTION_ARTIFACT_ID];
        const selectionCurrent = selection?.lineage?.status === "current"
          && selection.lineage.contentDigest === contentDigest(candidate)
          && sameLineageRefs(selection.lineage.dependencies, [variantsRef]);
        if (selectionCurrent) {
          completed.push(lineageRef(selection.lineage));
        } else {
          // 不调 assertFrozenContextCurrent：它会核对父任务的全部目标，而 visualGuardrails 与
          // themeVariants 刚被本任务自己的子步骤提交过。提交口在 Run 锁内只核对 variant:V1 这一个
          // 目标与冻结依赖（storySource），并要求 themeVariants 仍是上面读到的这一版。
          const committed = await context.commitArtifact({
            artifactId: STORY_PIPELINE_SELECTION_ARTIFACT_ID,
            artifactType: "selectedVariant",
            content: candidate,
            dependencies: [variantsRef]
          });
          completed.push(lineageRef(committed.lineage));
        }
      }
      const finalRun = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
      return {
        resultArtifactRefs: completed,
        usage: mergeTaskUsages(usages),
        progress: { completedStages: totalStages, totalStages, reusedStages },
        compatibilityResult: Object.fromEntries(plan.targetArtifactIds.map((artifactId) => [
          artifactId,
          finalRun.latestArtifacts?.[artifactId]?.content
        ]))
      };
    }
  };
}

function storyPipelineStageTaskDefinition({ projectId, runId, raw, stage }) {
  return artifactRouteTaskDefinition({
    projectId,
    runId,
    kind: stage.taskKind,
    pool: "workflow",
    artifactId: stage.artifactId,
    artifactType: stage.artifactType,
    dependencyIds: stage.dependencyIds,
    modelStages: [stage.key],
    rawInput: raw,
    prepareInput: (run) => {
      const entry = trustedStoryEntryContext(run);
      const artifacts = currentArtifactContents(run, stage.dependencyIds);
      return {
        ...stage.buildInput(raw, entry, artifacts),
        __storyEntry: { storyMode: entry.storyMode, storySource: entry.storySource }
      };
    },
    invoke: (trustedInput, request) => {
      const { __storyEntry, ...input } = trustedInput;
      return stage.invoke(input, __storyEntry, request);
    }
  });
}

function standaloneVariantsTaskDefinition({ projectId, runId, input }) {
  const stage = DIRECTOR_PIPELINE_STAGES.at(-1);
  return pipelineStageTaskDefinition({ projectId, runId, raw: input, stage });
}

function fullStoryTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId || input.variant?.id, "variantId");
  const artifactId = `fullStory:${variantId}`;
  const dependencyIds = [
    "referenceAnalysis",
    "sourceScriptReconstruction",
    "creativeBrief",
    "visualGuardrails",
    "themeVariants",
    `variant:${variantId}`
  ];
  return artifactRouteTaskDefinition({
    projectId,
    runId,
    kind: "fullStory",
    pool: "workflow",
    artifactId,
    artifactType: "fullStory",
    dependencyIds,
    modelStages: ["fullStory"],
    rawInput: input,
    prepareInput: (run) => {
      if (isStoryEntryRun(run)) return storyEntryFullStoryInput(run, input, variantId);
      assertCompatibleArtifactCopies(run, input, [
        ["referenceAnalysis", "referenceAnalysis"],
        ["sourceScriptReconstruction", "sourceScriptReconstruction"],
        ["creativeBrief", "creativeBrief"],
        ["visualGuardrails", "visualGuardrails"],
        ["themeVariants", "themeVariants"],
        ["variant", `variant:${variantId}`]
      ]);
      assertCompatibleLineageCopy(run, `variant:${variantId}`, input.candidateBinding, "candidateBinding");
      const artifacts = currentArtifactContents(run, dependencyIds);
      const candidateLineage = requireCurrentArtifact(run, `variant:${variantId}`).lineage;
      return {
        referenceAnalysis: artifacts.referenceAnalysis,
        sourceScriptReconstruction: artifacts.sourceScriptReconstruction,
        creativeBrief: artifacts.creativeBrief,
        visualGuardrails: artifacts.visualGuardrails,
        themeVariants: artifacts.themeVariants,
        variant: artifacts[`variant:${variantId}`],
        candidateBinding: lineageRef(candidateLineage),
        creatorProfile: input.creatorProfile,
        targetDurationSeconds: input.targetDurationSeconds,
        fullStorySchemaVersion: input.fullStorySchemaVersion,
        modelOverrides: input.modelOverrides
      };
    },
    // 剧情 Run 的依赖由 prepare 从 Run 元数据决定（storySource 链）；视频 Run 返回 null，
    // 仍按上面的 dependencyIds 冻结，行为不变。
    resolveDependencies: (trustedInput) => trustedInput.__storyEntry ? trustedInput.__dependencies : null,
    invoke: (trustedInput, request) => {
      if (trustedInput.__storyEntry) {
        const { __storyEntry, __dependencies: _dependencies, ...routeInput } = trustedInput;
        return __storyEntry.storyMode === STORY_MODE_FULL_TEXT
          ? storyEntrySourceFullStory(routeInput, { request, storyEntry: __storyEntry })
          : storyEntryFullStory(routeInput, { request, storyEntry: __storyEntry });
      }
      return routes["/api/full-story"](trustedInput, { request });
    }
  });
}

function animationPlanTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId || input.variant?.id, "variantId");
  const artifactId = `animationPlan:${variantId}`;
  const dependencyIds = [
    "referenceAnalysis",
    "sourceScriptReconstruction",
    "creativeBrief",
    "visualGuardrails",
    `variant:${variantId}`,
    `fullStory:${variantId}`
  ];
  return artifactRouteTaskDefinition({
    projectId,
    runId,
    kind: "animationPlan",
    pool: "workflow",
    artifactId,
    artifactType: "animationPlan",
    dependencyIds,
    modelStages: ["animationPlan", "storyboardEditorial"],
    rawInput: input,
    createMediaNamespace: true,
    contentForArtifact: (value) => normalizeAnimationPlanTaskResponse(value).animationPlan,
    prepareInput: (run) => {
      if (isStoryEntryRun(run)) return storyEntryAnimationPlanInput(run, input, variantId);
      assertCompatibleArtifactCopies(run, input, [
        ["referenceAnalysis", "referenceAnalysis"],
        ["sourceScriptReconstruction", "sourceScriptReconstruction"],
        ["creativeBrief", "creativeBrief"],
        ["visualGuardrails", "visualGuardrails"],
        ["variant", `variant:${variantId}`],
        ["fullStory", `fullStory:${variantId}`]
      ]);
      const artifacts = currentArtifactContents(run, dependencyIds);
      return {
        referenceAnalysis: artifacts.referenceAnalysis,
        sourceScriptReconstruction: artifacts.sourceScriptReconstruction,
        creativeBrief: artifacts.creativeBrief,
        visualGuardrails: artifacts.visualGuardrails,
        variant: artifacts[`variant:${variantId}`],
        fullStory: artifacts[`fullStory:${variantId}`],
        creatorProfile: input.creatorProfile,
        characterExpressionRules: input.characterExpressionRules,
        artStyle: input.artStyle,
        animationPlanVersion: input.animationPlanVersion,
        targetAspectRatio: input.targetAspectRatio,
        backgroundMusicEnabled: input.backgroundMusicEnabled,
        includeCompilerMetadata: input.includeCompilerMetadata !== false,
        modelOverrides: input.modelOverrides
      };
    },
    resolveDependencies: (trustedInput) => trustedInput.__storyEntry ? trustedInput.__dependencies : null,
    invoke: (trustedInput, request) => {
      if (trustedInput.__storyEntry) {
        const { __storyEntry, __dependencies: _dependencies, ...routeInput } = trustedInput;
        return storyEntryAnimationPlan(routeInput, { request, storyEntry: __storyEntry });
      }
      return routes["/api/animation-plan"](trustedInput, { request });
    }
  });
}

function characterReferenceRefineTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId || input.selectedVariantId, "variantId");
  const roleIndex = requireNonNegativeInteger(input.roleIndex, "roleIndex");
  const artifactId = `animationPlan:${variantId}`;
  return artifactRouteTaskDefinition({
    projectId,
    runId,
    kind: "characterReferenceRefine",
    pool: "media",
    artifactId,
    artifactType: "animationPlan",
    dependencyIds: [],
    modelStages: ["characterReference"],
    rawInput: input,
    createMediaNamespace: true,
    prepareInput: (run) => {
      // 剧情 Run 没有原片分析、脚本还原和创意简报；角色边界按剧情入口的摘要验，固定角色设定取 Run 元数据。
      // 粘贴完整故事的 Run 也没有候选，下面的 selectedVariant 取不到，精修提示词里那一行是 {}。
      const entry = isStoryEntryRun(run) ? trustedStoryEntryContext(run) : null;
      if (entry) assertNoVideoUpstreamCopies(input);
      if (isStorySourceDirectEntry(entry)) assertNoCandidateCopies(input);
      const planEntry = requireCurrentArtifact(run, artifactId);
      assertSupportedAnimationPlan(planEntry.content);
      const plan = structuredClone(planEntry.content);
      const characterReference = plan.characterReferencePrompts?.[roleIndex];
      if (!characterReference) {
        throw new ProductionStateError("Animation Plan 中没有对应角色参考项", {
          code: "TASK_CHARACTER_REFERENCE_MISSING",
          httpStatus: 409
        });
      }
      assertCompatibleArtifactCopies(run, input, [
        ["referenceAnalysis", "referenceAnalysis"],
        ["sourceScriptReconstruction", "sourceScriptReconstruction"],
        ["creativeBrief", "creativeBrief"],
        ["visualGuardrails", "visualGuardrails"],
        ["selectedVariant", `variant:${variantId}`],
        ["fullStory", `fullStory:${variantId}`]
      ]);
      if (Object.prototype.hasOwnProperty.call(input, "characterReference")) {
        assertCompatibleValueCopy(
          stripReferenceImageData(characterReference),
          input.characterReference,
          "characterReference"
        );
      }
      if (Object.prototype.hasOwnProperty.call(input, "animationPlan")) {
        assertCompatibleValueCopy({
          title: plan.title,
          productionStrategy: plan.productionStrategy
        }, input.animationPlan, "animationPlan partial copy");
      }
      const artifacts = currentArtifactContents(run);
      const { referenceImageDataUrl: _oldImage, ...safeCharacterReference } = characterReference;
      return {
        imageName: String(input.imageName || "reference.png"),
        imageDataUrl: input.imageDataUrl,
        characterReference: safeCharacterReference,
        creatorProfile: entry ? entry.creatorProfile : input.creatorProfile,
        referenceAnalysis: artifacts.referenceAnalysis,
        sourceScriptReconstruction: artifacts.sourceScriptReconstruction,
        creativeBrief: artifacts.creativeBrief,
        visualGuardrails: artifacts.visualGuardrails,
        selectedVariant: artifacts[`variant:${variantId}`],
        fullStory: artifacts[`fullStory:${variantId}`],
        animationPlan: {
          title: plan.title,
          productionStrategy: plan.productionStrategy
        },
        modelOverrides: input.modelOverrides,
        ...(entry ? { __storyEntry: { storyMode: entry.storyMode, storySource: entry.storySource } } : {}),
        __plan: plan,
        __roleIndex: roleIndex,
        __dependencies: planEntry.lineage.dependencies || []
      };
    },
    resolveDependencies: (trustedInput) => trustedInput.__dependencies,
    noticesForResult: (refined) => [
      refined?.referenceImageOverrideNotice,
      refined?.boundaryRestoreNotice,
      refined?.boundaryWarning
    ].filter(Boolean),
    contentForArtifact: (refined, trustedInput) => {
      const {
        boundaryWarning: _boundaryWarning,
        boundaryRestoreNotice: _boundaryRestoreNotice,
        referenceImageOverrideNotice: _referenceImageOverrideNotice,
        ...refinedFields
      } = refined || {};
      const updatedPlan = structuredClone(trustedInput.__plan);
      const previous = updatedPlan.characterReferencePrompts[trustedInput.__roleIndex];
      // 原来这里还把新外观同步进各镜的 startFramePrompt/endFramePrompt/videoPrompt/characterAction/
      // continuityNotes（syncShotCharacterReference，模块已删）。4.0 分镜的镜头行受严格 Schema 约束，
      // 没有这五个键，那次同步对 4.0 一直是空操作；旧 Plan 在上面 prepareInput 就已 409。
      updatedPlan.characterReferencePrompts[trustedInput.__roleIndex] = {
        ...previous,
        ...refinedFields,
        referenceImageAdded: true,
        referenceImageName: trustedInput.imageName,
        referenceImageDataUrl: trustedInput.imageDataUrl
      };
      return updatedPlan;
    },
    invoke: (trustedInput) => {
      const { __plan, __roleIndex, __dependencies, __storyEntry, ...routeInput } = trustedInput;
      if (__storyEntry) return workflow.refineCharacterReference(routeInput, { storyEntry: __storyEntry });
      return routes["/api/refine-character-reference"](routeInput);
    }
  });
}

function characterReferenceImagesTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId || input.selectedVariantId, "variantId");
  const roleIndex = requireNonNegativeInteger(input.roleIndex, "roleIndex");
  const artifactId = `characterImages:${variantId}:${roleIndex}`;
  const planArtifactId = `animationPlan:${variantId}`;
  const imageSetting = resolveImageGenerationSetting(input);
  const sizeOverride = canvasImageOutput(input, imageSetting, config.jimeng.size);
  return {
    projectId,
    runId,
    kind: "characterReferenceImages",
    pool: "media",
    targetArtifactIds: [artifactId],
    dependencyIds: [planArtifactId],
    modelSnapshot: { imageGeneration: { provider: imageSetting.provider, model: imageSetting.model } },
    prepare: async ({ run }) => {
      const entry = isStoryEntryRun(run) ? trustedStoryEntryContext(run) : null;
      if (entry) assertNoVideoUpstreamCopies(input);
      if (isStorySourceDirectEntry(entry)) assertNoCandidateCopies(input);
      const planEntry = requireCurrentArtifact(run, planArtifactId);
      assertSupportedAnimationPlan(planEntry.content);
      const characterReference = planEntry.content?.characterReferencePrompts?.[roleIndex];
      if (!characterReference) {
        throw new ProductionStateError("Animation Plan 中没有对应角色参考项", {
          code: "TASK_CHARACTER_REFERENCE_MISSING",
          httpStatus: 409
        });
      }
      assertCompatibleArtifactCopies(run, input, [
        ["referenceAnalysis", "referenceAnalysis"],
        ["sourceScriptReconstruction", "sourceScriptReconstruction"],
        ["creativeBrief", "creativeBrief"],
        ["visualGuardrails", "visualGuardrails"],
        ["selectedVariant", `variant:${variantId}`]
      ]);
      if (Object.prototype.hasOwnProperty.call(input, "characterReference")) {
        assertCompatibleValueCopy(
          stripReferenceImageData(characterReference),
          input.characterReference,
          "characterReference"
        );
      }
      assertCompatibleProductionContext(input.productionContext, { projectId, runId, entry: planEntry });
      const referenceImageDataUrl = validateOptionalCanvasReferenceImageDataUrl(input.referenceImageDataUrl, "角色参考图");
      const referenceMode = input.referenceMode === "style" || input.referenceMode === "content"
        ? input.referenceMode
        : "content";
      const count = Math.max(1, Math.min(imageSetting.maxImages, Math.round(Number(input.count) || 1)));
      const prompt = String(input.prompt || "").trim()
        || buildCharacterReferenceImagePrompt(characterReference, count, {
          withReferenceImage: Boolean(referenceImageDataUrl),
          referenceMode,
          artStyle: planEntry.content?.productionStrategy?.artStyle
        });
      return {
        input: {
          ...sizeOverride,
          count,
          prompt,
          promptDigest: contentDigest(prompt),
          referenceImageDataUrl: referenceImageDataUrl || undefined,
          referenceMode,
          characterReference: stripReferenceImageData(characterReference),
          creatorProfile: entry ? entry.creatorProfile : input.creatorProfile,
          ...(entry ? {} : {
            referenceAnalysis: requireCurrentArtifact(run, "referenceAnalysis").content,
            sourceScriptReconstruction: requireCurrentArtifact(run, "sourceScriptReconstruction").content,
            creativeBrief: requireCurrentArtifact(run, "creativeBrief").content
          }),
          visualGuardrails: requireCurrentArtifact(run, "visualGuardrails").content,
          // 出图时用不到候选内容；粘贴完整故事的 Run 没有候选，其余 Run 照旧要求它存在。
          ...(isStorySourceDirectEntry(entry) ? {} : {
            selectedVariant: requireCurrentArtifact(run, `variant:${variantId}`).content
          }),
          productionContext: productionContextForLineage(projectId, runId, planEntry.lineage),
          ...(["Lovart", "Dreamina"].includes(imageSetting.provider) ? {accountVersion:input.accountVersion} : {}),
          imageProvider: imageSetting.provider,
          imageModel: imageSetting.model,
          artifactId,
          roleIndex
        },
        idempotencyInput: {
          ...sizeOverride,
          count,
          promptDigest: contentDigest(prompt),
          referenceImageDigest: contentDigest(referenceImageDataUrl),
          ...(["Lovart", "Dreamina"].includes(imageSetting.provider) ? {accountVersion:input.accountVersion} : {}),
          provider: imageSetting.provider,
          model: imageSetting.model
        },
        targetArtifactIds: [artifactId],
        dependencyIds: [planArtifactId],
        modelSnapshot: { imageGeneration: { provider: imageSetting.provider, model: imageSetting.model } },
        progress: { expectedCount: count, readyCount: 0, results: [], promptDigest: contentDigest(prompt) }
      };
    },
    execute: (trustedInput, context) => executeCharacterReferenceImagesTask(trustedInput, context)
  };
}

// 场景参考图（空景）任务：照 characterReferenceImages 的规格。地点按序号从冻结的分镜里取，同名地点拒绝；
// 提示词由页面传来（预览框可编辑），没传就用 public/location-reference-prompt.js 那一份；不带角色。
// 可选的 referenceLocationIndex（2026-10-26）指定另一个已设场景参考图的地点，那张图由这里从冻结的分镜里取、
// 随请求发给生图模型；页面只传序号、不传图。不传时与原来一样不带参考图。
function validateOptionalCanvasReferenceImageDataUrl(raw, label = "参考图") {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string") {
    throw new InputError(`${label}格式无效，须为 PNG、JPEG 或 WebP 的 Base64 数据。`);
  }
  const bytes = locationReferenceImageBytes(raw);
  if (bytes < 0) {
    throw new InputError(`${label}须为 PNG、JPEG 或 WebP 的 Base64 数据。`);
  }
  if (bytes > LOCATION_REFERENCE_MAX_BYTES) {
    throw new InputError(`${label}不能超过 ${LOCATION_REFERENCE_MAX_BYTES / 1024 / 1024}MB。`);
  }
  return raw;
}

function locationReferenceImagesTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId || input.selectedVariantId, "variantId");
  const locationIndex = requireNonNegativeInteger(input.locationIndex, "locationIndex");
  const referenceLocationIndex = input.referenceLocationIndex === undefined || input.referenceLocationIndex === null
    ? null
    : requireNonNegativeInteger(input.referenceLocationIndex, "referenceLocationIndex");
  const explicitReferenceImageDataUrl = validateOptionalCanvasReferenceImageDataUrl(input.referenceImageDataUrl, "场景参考图");
  if (referenceLocationIndex !== null && explicitReferenceImageDataUrl) {
    throw new InputError("场景参考图不能同时指定参照地点和外部参考图。");
  }
  const referenceMode = normalizeImageReferenceMode(input.referenceMode);
  const artifactId = `locationImages:${variantId}:${locationIndex}`;
  const planArtifactId = `animationPlan:${variantId}`;
  const imageSetting = resolveImageGenerationSetting(input);
  return {
    projectId,
    runId,
    kind: "locationReferenceImages",
    pool: "media",
    targetArtifactIds: [artifactId],
    dependencyIds: [planArtifactId],
    modelSnapshot: { imageGeneration: { provider: imageSetting.provider, model: imageSetting.model } },
    prepare: async ({ run }) => {
      const planEntry = requireCurrentArtifact(run, planArtifactId);
      assertSupportedAnimationPlan(planEntry.content);
      const plan = planEntry.content;
      const locations = Array.isArray(plan?.visualDesign?.locations) ? plan.visualDesign.locations : [];
      const location = locations[locationIndex];
      if (!location) {
        throw new ProductionStateError("分镜里没有这个地点。", { code: "TASK_LOCATION_MISSING", httpStatus: 409 });
      }
      if (locations.filter((row) => row?.name === location.name).length > 1) {
        throw new ProductionStateError(`分镜里有同名地点「${location.name}」，对不上是哪一个。`, {
          code: "TASK_LOCATION_AMBIGUOUS",
          httpStatus: 409
        });
      }
      const size = locationImageSize(plan.productionStrategy?.targetAspectRatio);
      if (!size) {
        throw new ProductionStateError("分镜画幅不是 16:9 或 9:16，定不了场景图尺寸。", { code: "TASK_LOCATION_ASPECT_RATIO_INVALID", httpStatus: 409 });
      }
      const sizeOverride = canvasImageOutput(input, imageSetting, size);
      const referenceSource = referenceLocationIndex === null ? null : requireLocationReferenceSource(plan, locationIndex, referenceLocationIndex);
      assertCompatibleProductionContext(input.productionContext, { projectId, runId, entry: planEntry });
      const count = Math.max(1, Math.min(LOCATION_IMAGE_MAX_COUNT, imageSetting.maxImages, Math.round(Number(input.count) || 1)));
      const prompt = String(input.prompt || "").trim() || buildLocationReferenceImagePrompt({
        location,
        characterNames: plan.productionStrategy?.characterNames,
        props: plan.visualDesign?.props,
        artStyle: plan.productionStrategy?.artStyle,
        count,
        referenceLocationName: referenceSource?.location.name || "",
        withReferenceImage: Boolean(explicitReferenceImageDataUrl),
        referenceMode
      });
      const referenceImageDataUrl = explicitReferenceImageDataUrl || referenceSource?.reference.referenceImageDataUrl || "";
      return {
        input: {
          count,
          prompt,
          promptDigest: contentDigest(prompt),
          locationIndex,
          locationName: location.name,
          ...(referenceSource ? { referenceLocationName: referenceSource.location.name } : {}),
          ...(referenceImageDataUrl ? { referenceImageDataUrl, referenceMode } : {}),
          size,
          ...sizeOverride,
          productionContext: productionContextForLineage(projectId, runId, planEntry.lineage),
          ...(["Lovart", "Dreamina"].includes(imageSetting.provider) ? {accountVersion:input.accountVersion} : {}),
          imageProvider: imageSetting.provider,
          imageModel: imageSetting.model,
          artifactId
        },
        idempotencyInput: {
          count,
          promptDigest: contentDigest(prompt),
          size,
          ...sizeOverride,
          ...(["Lovart", "Dreamina"].includes(imageSetting.provider) ? {accountVersion:input.accountVersion} : {}),
          provider: imageSetting.provider,
          model: imageSetting.model,
          ...(referenceImageDataUrl ? { referenceImageDigest: contentDigest(referenceImageDataUrl) } : {})
        },
        targetArtifactIds: [artifactId],
        dependencyIds: [planArtifactId],
        modelSnapshot: { imageGeneration: { provider: imageSetting.provider, model: imageSetting.model } },
        progress: { expectedCount: count, readyCount: 0, results: [], promptDigest: contentDigest(prompt) }
      };
    },
    execute: (trustedInput, context) => executeLocationReferenceImagesTask(trustedInput, context)
  };
}

// 参照地点必须在冻结的分镜里、名字唯一、不是目标地点本身、且已设场景参考图（判定在 public/location-references.js）。
// 对不上就拒绝，不悄悄改成不带参考图。
function requireLocationReferenceSource(plan, locationIndex, referenceLocationIndex) {
  const locations = Array.isArray(plan?.visualDesign?.locations) ? plan.visualDesign.locations : [];
  const location = locations[referenceLocationIndex];
  if (!location) {
    throw new ProductionStateError("分镜里没有这个参照地点。", { code: "TASK_LOCATION_REFERENCE_MISSING", httpStatus: 409 });
  }
  if (referenceLocationIndex === locationIndex) {
    throw new ProductionStateError("参照地点不能是正在生成的这个地点。", { code: "TASK_LOCATION_REFERENCE_INVALID", httpStatus: 409 });
  }
  if (locations.filter((row) => row?.name === location.name).length > 1) {
    throw new ProductionStateError(`分镜里有同名地点「${location.name}」，对不上是哪一个。`, { code: "TASK_LOCATION_REFERENCE_INVALID", httpStatus: 409 });
  }
  const source = locationReferenceSources(plan, locationIndex).find((row) => row.index === referenceLocationIndex);
  if (!source) {
    throw new ProductionStateError(`「${location.name}」还没有设场景参考图，没有图可以参照。`, { code: "TASK_LOCATION_REFERENCE_MISSING", httpStatus: 409 });
  }
  return source;
}

function resolveImageGenerationSetting(body = {}) {
  const rawOverride = body?.modelOverrides?.imageGeneration;
  if (rawOverride !== undefined && (!rawOverride || typeof rawOverride !== "object" || Array.isArray(rawOverride))) {
    throw new JimengImageConfigError("图片生成模型覆盖格式无效。");
  }
  const requestedProvider = String(rawOverride?.provider || "").trim();
  const provider = requestedProvider ? normalizeImageGenerationProvider(requestedProvider) : defaultImageProvider;
  if (requestedProvider && !provider) {
    throw new JimengImageConfigError(`不支持的图片生成供应商「${requestedProvider}」，只支持 ${IMAGE_GENERATION_PROVIDERS.join("、")}。`);
  }
  const overrideModel = String(rawOverride?.model || "").trim();
  if (provider === "LocalFlux") {
    if (overrideModel && overrideModel !== LOCAL_FLUX_MODEL) throw new InputError("本地 FLUX 型号无效。");
    return {provider, model:LOCAL_FLUX_MODEL, maxImages:4};
  }
  if (provider === "Lovart") {
    if (!/^generate_image_[a-z0-9_]{1,120}$/.test(overrideModel)) throw new InputError("请选择 Lovart 图片模型。");
    return {provider, model:overrideModel, maxImages:4};
  }
  if (provider === "Dreamina") {
    const model = overrideModel || "5.0";
    const directSpec = directRequestSpecs.get(body);
    if (directSpec) return {provider,model,maxImages:4,directSpec};
    if (!dreaminaImageModelSpec(model)) throw new InputError("请选择即梦官网支持的图片模型。");
    return { provider, model, maxImages: 4 };
  }
  if (provider === "LibTV") return { provider, model: overrideModel || "lib-image-2", maxImages: 4 };
  if (provider === "GeminiImage") {
    return {
      provider: "GeminiImage",
      model: overrideModel || config.geminiImage.model,
      maxImages: config.geminiImage.maxImages
    };
  }
  return {
    provider: "Jimeng",
    model: overrideModel || config.jimeng.model,
    maxImages: config.jimeng.maxImages
  };
}

function canvasImageOutput(input, setting, defaultPixels) {
  const { outputAspectRatio:ratio, imageSize:tier } = input;
  if (setting.directSpec) {
    const resolution = directResolution(setting.directSpec,tier);
    if (ratio !== undefined && !Object.hasOwn(setting.directSpec.ratioSizes[resolution],ratio)) {
      throw new InputError("所选即梦图片分辨率不支持这个画幅。");
    }
    return {imageSize:resolution,...(ratio && {size:ratio})};
  }
  if (ratio === undefined && tier === undefined) return {};
  const ratios = setting.provider === "GeminiImage"
    ? GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS
    : setting.provider === "Dreamina"
      ? DREAMINA_SUPPORTED_ASPECT_RATIOS
      : CANVAS_IMAGE_RATIOS;
  if (ratio !== undefined && !(setting.provider === "LibTV" ? isMediaOutputAspectRatio(ratio) : ratios.includes(ratio))) {
    throw new ProductionStateError("图片输出画幅无效。", {code:"IMAGE_RATIO_INVALID", httpStatus:400});
  }
  if (setting.provider === "Lovart" && tier !== undefined) throw new InputError("Lovart 使用所选模型的默认分辨率。");
  if (setting.provider === "LocalFlux" && tier !== undefined) throw new InputError("本地 FLUX 使用固定机位分辨率。");
  if (setting.provider === "Jimeng") {
    const size = jimengCanvasDimensions(ratio || geminiImageAspectRatioFromSize(defaultPixels), tier ?? "2K");
    if (size) return {size};
  } else if (tier === undefined || (typeof tier === "string" && tier.length > 0 && tier.length <= 24 &&
      (setting.provider === "LibTV"
        || (setting.provider === "Dreamina" && canvasDreaminaImageSizes(setting.model).includes(tier.toUpperCase()))
        || (setting.provider === "GeminiImage" && canvasGeminiImageSizes(setting.model).includes(tier))))) {
    return {...(ratio ? {size:ratio} : {}), ...(tier ? {imageSize:setting.provider === "Dreamina" ? tier.toUpperCase() : tier} : {})};
  }
  throw new ProductionStateError("所选生图模型不支持这个分辨率。", {code:"IMAGE_SIZE_INVALID", httpStatus:400});
}

function requireConfiguredImageClient(provider = defaultImageProvider) {
  if (provider === "LocalFlux") return localFluxClient;
  if (provider === "LibTV") return libTvImageClient;
  if (provider === "Lovart") return lovartImageClient;
  if (provider === "Dreamina") return dreaminaImageClient;
  if (provider === "GeminiImage") {
    if (!geminiImageClient) {
      throw new GeminiImageConfigError("未配置 Google 生图服务（GEMINI_API_KEY）。请在 .env 中设置 GEMINI_API_KEY。");
    }
    return geminiImageClient;
  }
  if (!jimengClient) {
    throw new JimengImageConfigError("未配置即梦文生图服务。请在 .env 中设置 JIMENG_API_KEY。");
  }
  return jimengClient;
}

async function executeCharacterReferenceImagesTask(input, context) {
  const imageProvider = input.imageProvider || defaultImageProvider;
  const client = requireConfiguredImageClient(imageProvider);
  const productionMedia = await resolveProductionMediaContext({ productionContext: input.productionContext }, { required: true });
  const visualGuardrails = verifyBoundaryForMedia(productionMedia, input);
  const boundaryWarnings = [
    characterReferenceBoundaryMismatch(input.characterReference, visualGuardrails),
    characterPromptBoundaryMismatch(input.prompt, visualGuardrails, {
      characterName: input.characterReference?.characterName || ""
    })
  ].filter(Boolean);
  const { ready, failed, usage } = await streamImageGenerationIntoTask({
    client,
    imageProvider,
    input,
    context,
    productionMedia,
    request: {
      ...(input.imageSize ? { imageSize:input.imageSize } : {}),
      referenceImageDataUrl: input.referenceImageDataUrl,
      characterReference: input.characterReference,
      ...(input.size ? {size:input.size} : {}),
      count: input.count,
      prompt: input.prompt,
      model: input.imageModel
    },
    fileLabel: input.characterReference?.characterName || "",
    resultFields: { characterName: input.characterReference?.characterName || "" },
    codes: { streamFailed: "CHARACTER_IMAGE_STREAM_FAILED", empty: "CHARACTER_IMAGES_EMPTY" }
  });
  await context.assertFrozenContextCurrent();
  const content = {
    characterName: input.characterReference?.characterName || "",
    // Artifact 保持旧浏览器提交的精确业务形状；status 只属于 Task progress。
    results: ready.map(({ status: _status, ...result }) => result)
  };
  const committed = await context.commitArtifact({
    artifactId: input.artifactId,
    artifactType: "characterImages",
    content
  });
  return {
    compatibilityResult: {
      ...content,
      partialSuccess: ready.length < input.count,
      failedCount: failed.length,
      boundaryWarnings
    },
    usage,
    notices: boundaryWarnings.map((warning) => `${CHARACTER_BOUNDARY_WARNING_PREFIX}${warning}`),
    progress: {
      expectedCount: input.count,
      readyCount: ready.length,
      failedCount: failed.length,
      partialSuccess: ready.length < input.count,
      results: [...ready, ...failed]
    },
    resultArtifactRefs: [lineageRef(committed.lineage)]
  };
}

// 场景参考图（空景，2026-10-25）：按分镜里的地点设计生成没有人的空景，结果存进
// locationImages:<variantId>:<地点序号>；用户在页面上挑一张「设为场景参考图」才写进分镜。
async function executeLocationReferenceImagesTask(input, context) {
  const imageProvider = input.imageProvider || defaultImageProvider;
  const client = requireConfiguredImageClient(imageProvider);
  const productionMedia = await resolveProductionMediaContext({ productionContext: input.productionContext }, { required: true });
  const { ready, failed, usage } = await streamImageGenerationIntoTask({
    client,
    imageProvider,
    input,
    context,
    productionMedia,
    request: {
      ...(input.imageSize ? { imageSize:input.imageSize } : {}),
      count: input.count,
      prompt: input.prompt,
      model: input.imageModel,
      size: input.size,
      outputFormat: LOCATION_IMAGE_OUTPUT_FORMAT,
      ...(input.referenceImageDataUrl ? { referenceImageDataUrl: input.referenceImageDataUrl } : {})
    },
    fileLabel: `scene-${input.locationIndex + 1}`,
    outputFormat: LOCATION_IMAGE_OUTPUT_FORMAT,
    resultFields: {
      locationName: input.locationName,
      ...(input.referenceLocationName ? { referenceLocationName: input.referenceLocationName } : {})
    },
    codes: { streamFailed: "LOCATION_IMAGE_STREAM_FAILED", empty: "LOCATION_IMAGES_EMPTY" }
  });
  await context.assertFrozenContextCurrent();
  const content = {
    locationName: input.locationName,
    results: ready.map(({ status: _status, ...result }) => result)
  };
  const committed = await context.commitArtifact({
    artifactId: input.artifactId,
    artifactType: "locationImages",
    content
  });
  return {
    compatibilityResult: { ...content, partialSuccess: ready.length < input.count, failedCount: failed.length },
    usage,
    notices: [],
    progress: {
      expectedCount: input.count,
      readyCount: ready.length,
      failedCount: failed.length,
      partialSuccess: ready.length < input.count,
      results: [...ready, ...failed]
    },
    resultArtifactRefs: [lineageRef(committed.lineage)]
  };
}

// 流式/并发出图：收图 → 落盘 → 心跳。角色参考图与场景参考图共用，支持 Jimeng 与 GeminiImage。
async function streamImageGenerationIntoTask({ client, imageProvider, input, context, productionMedia, request, fileLabel, outputFormat = "", resultFields, codes }) {
  if (["Lovart", "Dreamina"].includes(imageProvider)) Object.assign(request, {runId:productionMedia.runId, label:fileLabel, accountVersion:input.accountVersion});
  if (imageProvider === "LibTV") request.libTvRunId = productionMedia.runId;
  const ready = [];
  const failed = [];
  const { usage } = await runWithUsageAccounting(
    () => runWithDurableTaskContext(context, () => client.generateImagesStream(request, async (event) => {
      if (event.type === "image_generation.partial_succeeded") {
        const image = await persistGeneratedImage(event, { characterName: fileLabel }, productionMedia, { outputFormat });
        const result = {
          type: "image",
          status: "ready",
          imageIndex: Number(event.image_index) || 0,
          ...resultFields,
          provider: event.provider || imageProvider,
          model: event.model || input.imageModel,
          created: event.created || Math.round(Date.now() / 1000),
          size: event.size || image.size || "",
          url: image.url,
          filename: image.filename,
          prompt: input.prompt
        };
        ready.push(result);
        await context.heartbeat({
          expectedCount: input.count,
          readyCount: ready.length,
          failedCount: failed.length,
          results: [...ready, ...failed]
        });
        return;
      }
      if (event.type === "image_generation.partial_failed") {
        failed.push({
          type: "image-error",
          status: "error",
          imageIndex: Number(event.image_index) || 0,
          code: String(event.error?.code || ""),
          error: String(event.error?.message || "单张图片生成失败")
        });
        await context.heartbeat({
          expectedCount: input.count,
          readyCount: ready.length,
          failedCount: failed.length,
          results: [...ready, ...failed]
        });
        return;
      }
      if (event.error) {
        throw new ProductionStateError(String(event.error.message || "图片生成失败"), {
          code: String(event.error.code || codes.streamFailed),
          category: "provider"
        });
      }
    })),
    { prices: config.modelPrices }
  );
  if (usage) await context.updateUsage(usage);
  if (!ready.length) {
    throw new ProductionStateError("生成结束，但没有返回可用图片。", {
      code: codes.empty,
      category: "provider"
    });
  }
  return { ready, failed, usage };
}

function shotPromptReferenceImages(value = []) {
  if (!Array.isArray(value)) throw new InputError("本镜参考图列表格式无效。");
  return value.map(image => {
    if (!image || typeof image.role !== "string" || !Object.hasOwn(promptImageRoles, image.role) || typeof image.name !== "string"
        || !image.name.trim() || image.name.length > 160 || typeof image.dataUrl !== "string"
        || image.dataUrl.length > 6 * 1024 * 1024
        || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image.dataUrl)) {
      throw new InputError("写提示词的参考图需要有效的图片用途、名称和 JPEG 图像。");
    }
    return {role:image.role, name:image.name, dataUrl:image.dataUrl,
      ...(image.cameraBeat !== undefined ? {cameraBeat:image.cameraBeat} : {})};
  });
}

function shotPromptReferenceVideos(value = []) {
  if (!Array.isArray(value)) throw new InputError("本镜参考视频列表格式无效。");
  if (value.length > ALL_REFERENCE_MAX_VIDEOS) {
    throw new InputError(`单镜参考视频最多 ${ALL_REFERENCE_MAX_VIDEOS} 段。`);
  }
  return value.map(video => {
    if (!video || typeof video.name !== "string" || !video.name.trim() || video.name.length > 160) {
      throw new InputError("写提示词的参考视频需要有效的视频名称。");
    }
    const durationSeconds = Number(video.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > ALL_REFERENCE_MEDIA_MAX_SECONDS + 0.5) {
      throw new InputError(`参考视频「${video.name}」的时长无效。`);
    }
    if (!Array.isArray(video.frames) || !video.frames.length || video.frames.length > 6) {
      throw new InputError(`参考视频「${video.name}」需要 1–6 张关键帧 JPEG 图像。`);
    }
    const frames = video.frames.map(frame => {
      const timestampSeconds = Number(frame?.timestampSeconds);
      if (!frame || !Number.isFinite(timestampSeconds) || timestampSeconds < 0
        || typeof frame.dataUrl !== "string" || frame.dataUrl.length > 4 * 1024 * 1024
        || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(frame.dataUrl)) {
        throw new InputError(`参考视频「${video.name}」的关键帧格式无效。`);
      }
      return { timestampSeconds, dataUrl: frame.dataUrl };
    });
    return { name: video.name, durationSeconds, frames };
  });
}

function shotPromptReferenceAudios(value = [], setting = null) {
  if (!Array.isArray(value)) throw new InputError("本镜参考音频列表格式无效。");
  const maxAudios = Math.max(ALL_REFERENCE_MAX_AUDIOS, Number(setting?.directSpec?.referenceLimits?.maxAudios) || 10);
  if (value.length > maxAudios) {
    throw new InputError(`单镜参考音频最多 ${maxAudios} 段。`);
  }
  const maxSeconds = Math.max(ALL_REFERENCE_MEDIA_MAX_SECONDS, Number(setting?.directSpec?.referenceLimits?.audioMaxSeconds) || 45) + 0.5;
  const seenIndices = new Set();
  return value.map(audio => {
    if (!audio || typeof audio.name !== "string" || !audio.name.trim() || audio.name.length > 160) {
      throw new InputError("写提示词的参考音频需要有效的音频名称。");
    }
    const index = Number(audio.index);
    if (!Number.isInteger(index) || index < 1 || index > 20 || seenIndices.has(index)) {
      throw new InputError(`参考音频「${audio.name}」的素材编号无效。`);
    }
    seenIndices.add(index);
    const durationSeconds = Number(audio.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > maxSeconds) {
      throw new InputError(`参考音频「${audio.name}」的时长无效。`);
    }
    if (typeof audio.dataUrl !== "string" || audio.dataUrl.length > 24 * 1024 * 1024
      || !/^data:audio\/(?:mpeg|mp4|wav|x-wav|ogg|flac);base64,[A-Za-z0-9+/]+=*$/iu.test(audio.dataUrl)) {
      throw new InputError(`参考音频「${audio.name}」需要有效的音频数据（MP3/WAV/M4A/OGG/FLAC）。`);
    }
    const note = typeof audio.note === "string" ? audio.note.trim().slice(0, 240) : "";
    let replacesDialogue;
    if (audio.replacesDialogue !== undefined && audio.replacesDialogue !== null) {
      const rd = audio.replacesDialogue;
      if (!rd || typeof rd !== "object" || typeof rd.speaker !== "string" || !rd.speaker.trim() || rd.speaker.length > 80
        || typeof rd.text !== "string" || !rd.text.trim() || rd.text.length > 400) {
        throw new InputError(`参考音频「${audio.name}」指定的替换台词格式无效。`);
      }
      replacesDialogue = { speaker: rd.speaker.trim(), text: rd.text };
    }
    return {
      index,
      name: audio.name.trim(),
      durationSeconds,
      dataUrl: audio.dataUrl,
      ...(note ? { note } : {}),
      ...(replacesDialogue ? { replacesDialogue } : {})
    };
  });
}

function assertPromptAudiosMatchShot(referenceAudios = [], shot = null) {
  if (!referenceAudios.length) return;
  const dialogues = (shot?.beats || []).flatMap(b => b.dialogue || []);
  for (const audio of referenceAudios) {
    if (!audio.replacesDialogue) continue;
    const matched = dialogues.some(d => d.speaker === audio.replacesDialogue.speaker && d.text === audio.replacesDialogue.text);
    if (!matched) {
      throw new InputError(`参考音频「${audio.name}」指定的替换台词不在当前镜头的分镜中。`);
    }
  }
}

function shotVideoPromptTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId, "variantId");
  const shotId = safeIdentifier(input.shotId, "shotId");
  const planArtifactId = `animationPlan:${variantId}`;
  const target = shotVideoRequestSetting(input);
  if (!isShotVideoGenerationModeSupported(target.provider, "all_reference")) throw new InputError("新版单镜提示词需要受支持的全能参考视频模型");
  const referenceImages = shotPromptReferenceImages(input.referenceImages);
  const referenceVideos = shotPromptReferenceVideos(input.referenceVideos);
  const referenceAudios = shotPromptReferenceAudios(input.referenceAudios, target);
  return artifactRouteTaskDefinition({
    projectId, runId, kind: "shotVideoPrompt", pool: "workflow",
    artifactId: storyboardPromptArtifactId(variantId, shotId), artifactType: "shotVideoPrompt",
    dependencyIds: [planArtifactId],
    modelStages: input.enableFinalReview === true ? ["shotVideoPrompt", "shotVideoPromptReview"] : ["shotVideoPrompt"],
    rawInput: input,
    prepareInput: async (run) => {
      const entry = requireCurrentArtifact(run, planArtifactId);
      assertCompatibleProductionContext(input.productionContext, { projectId, runId, entry });
      assertSupportedAnimationPlan(entry.content);
      if (!isStoryboardPlan(entry.content)) throw new InputError("只有新版自主分镜需要单独生成镜头提示词");
      const shot = entry.content.shotPlan.find(s=>s.shotId===shotId);
      if (referenceImages.some(i=>i.cameraBeat !== undefined && (i.role!=="view" || !beatForCamera(shot,i.cameraBeat)))) throw new InputError("机位图的时间段与当前分镜不符。");
      assertPromptAudiosMatchShot(referenceAudios, shot);
      // The current Plan already depends on the immutable storySource. Never take its bible from the shot request.
      const styleBible = isStoryEntryRun(run) ? trustedStoryEntryContext(run).storySource.styleBible : undefined;
      const hasReferences = referenceImages.length > 0 || referenceVideos.length > 0 || referenceAudios.length > 0;
      // 本地 H3 与云端 H3 共用一份单镜提示词：目标统一记成云端 H3（shotPromptTarget，页面同一份判定）。
      return { plan: structuredClone(entry.content), shotId, planDigest: entry.lineage.contentDigest,
        ...(styleBible ? { styleBible } : {}),
        ...(referenceImages.length ? { referenceImages } : {}),
        ...(referenceVideos.length ? { referenceVideos } : {}),
        ...(referenceAudios.length ? { referenceAudios } : {}),
        ...(hasReferences ? { referenceImagesDigest: await promptReferencesDigest(referenceImages, referenceVideos, referenceAudios) } : {}),
        ...(input.enableFinalReview === true ? { enableFinalReview: true } : {}),
        target: shotPromptTarget(target), modelOverrides: input.modelOverrides };
    },
    invoke: (trustedInput) => animationPromptCapture.run({ route: "shotVideoPrompt", variantId, provider: "" }, () => workflow.createShotVideoPrompt(trustedInput))
  });
}

function requiredVideoOutputRatio(ratio, setting) {
  // LibTV checks the exact enum in get_model for the requested generation mode.
  if (setting.directSpec) {
    if (!setting.directSpec.ratios.includes(ratio)) throw new InputError("所选即梦视频模型不支持这个画幅。");
    return ratio;
  }
  if (setting.provider === "LibTV" && isMediaOutputAspectRatio(ratio)) return ratio;
  return requireAnimationPlanAspectRatio(ratio, "outputAspectRatio");
}

function previousVideoForMedia(media, shotId, request) {
  return resolvePreviousShotFrameReference({
    ...media, currentShotId:shotId, generationMode:request.generationMode, continuityReferenceMode:request.continuityReferenceMode
  });
}

function staleTailDenoise() {
  return new ProductionStateError("尾帧降噪图已失效，请重新处理上一镜尾帧。", {code:"TAIL_DENOISE_STALE", httpStatus:409});
}

function currentTailDenoise(artifacts, planId, shotId, revision) {
  const entry = artifacts[`tailDenoise:${planId.slice("animationPlan:".length)}:${shotId}`];
  if (!revision || entry?.lineage.status !== "current" || entry.lineage.revision !== revision) throw staleTailDenoise();
  return entry;
}

function canvasShotImageTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId || input.selectedVariantId, "variantId");
  const shotId = safeIdentifier(input.shotId, "shotId");
  if (typeof input.nodeId !== "string" || !input.nodeId || input.nodeId.length > 600) {
    throw new InputError("画布图片节点标识无效。");
  }
  const nodeHash = contentDigest(input.nodeId).slice(0, 24);
  const artifactId = `canvasShotImage:${variantId}:${nodeHash}`;
  const planArtifactId = `animationPlan:${variantId}`;
  const imageSetting = resolveImageGenerationSetting(input);
  const referenceImageDataUrl = validateOptionalCanvasReferenceImageDataUrl(input.referenceImageDataUrl, "镜头画面参考图");
  const referenceMode = normalizeImageReferenceMode(input.referenceMode);
  return {
    projectId,
    runId,
    kind: "canvasShotImage",
    pool: "media",
    targetArtifactIds: [artifactId],
    dependencyIds: [planArtifactId],
    modelSnapshot: { imageGeneration: { provider: imageSetting.provider, model: imageSetting.model } },
    prepare: async ({ run }) => {
      const planEntry = requireCurrentArtifact(run, planArtifactId);
      assertSupportedAnimationPlan(planEntry.content);
      const plan = planEntry.content;
      const shot = Array.isArray(plan?.shotPlan) ? plan.shotPlan.find((row) => row?.shotId === shotId) : null;
      if (!shot) {
        throw new ProductionStateError(`当前分镜中找不到镜头 ${shotId}。`, {
          code: "TASK_SHOT_MISSING",
          httpStatus: 409
        });
      }
      const size = locationImageSize(plan.productionStrategy?.targetAspectRatio) || "2560x1440";
      const sizeOverride = canvasImageOutput(input, imageSetting, size);
      assertCompatibleProductionContext(input.productionContext, { projectId, runId, entry: planEntry });
      const count = Math.max(1, Math.min(LOCATION_IMAGE_MAX_COUNT, imageSetting.maxImages, Math.round(Number(input.count) || 1)));
      const prompt = String(input.prompt || "").trim() || buildCanvasShotImagePrompt({
        plan,
        shot,
        count,
        withReferenceImage: Boolean(referenceImageDataUrl),
        referenceMode
      });
      if (!prompt) {
        throw new InputError("镜头画面提示词为空，无法生成图片。");
      }
      return {
        input: {
          count,
          prompt,
          promptDigest: contentDigest(prompt),
          shotId,
          size,
          ...sizeOverride,
          ...(referenceImageDataUrl ? { referenceImageDataUrl, referenceMode } : {}),
          productionContext: productionContextForLineage(projectId, runId, planEntry.lineage),
          ...(["Lovart", "Dreamina"].includes(imageSetting.provider) ? { accountVersion: input.accountVersion } : {}),
          imageProvider: imageSetting.provider,
          imageModel: imageSetting.model,
          artifactId
        },
        idempotencyInput: {
          count,
          shotId,
          promptDigest: contentDigest(prompt),
          size,
          ...sizeOverride,
          ...(referenceImageDataUrl ? { referenceImageDigest: contentDigest(referenceImageDataUrl) } : {}),
          ...(["Lovart", "Dreamina"].includes(imageSetting.provider) ? { accountVersion: input.accountVersion } : {}),
          provider: imageSetting.provider,
          model: imageSetting.model
        },
        targetArtifactIds: [artifactId],
        dependencyIds: [planArtifactId],
        modelSnapshot: { imageGeneration: { provider: imageSetting.provider, model: imageSetting.model } },
        progress: { expectedCount: count, readyCount: 0, results: [], promptDigest: contentDigest(prompt) }
      };
    },
    execute: async (trustedInput, context) => {
      const imageProvider = trustedInput.imageProvider || defaultImageProvider;
      const client = requireConfiguredImageClient(imageProvider);
      const productionMedia = await resolveProductionMediaContext({ productionContext: trustedInput.productionContext }, { required: true });
      const { ready, failed, usage } = await streamImageGenerationIntoTask({
        client,
        imageProvider,
        input: trustedInput,
        context,
        productionMedia,
        request: {
          ...(trustedInput.imageSize ? { imageSize: trustedInput.imageSize } : {}),
          count: trustedInput.count,
          prompt: trustedInput.prompt,
          model: trustedInput.imageModel,
          size: trustedInput.size,
          ...(trustedInput.referenceImageDataUrl ? { referenceImageDataUrl: trustedInput.referenceImageDataUrl } : {})
        },
        fileLabel: `shot-${trustedInput.shotId}`,
        resultFields: { shotId: trustedInput.shotId },
        codes: { streamFailed: "CANVAS_SHOT_IMAGE_STREAM_FAILED", empty: "CANVAS_SHOT_IMAGES_EMPTY" }
      });
      await context.assertFrozenContextCurrent();
      const content = {
        shotId: trustedInput.shotId,
        results: ready.map(({ status: _status, ...result }) => result)
      };
      const committed = await context.commitArtifact({
        artifactId: trustedInput.artifactId,
        artifactType: "canvasShotImage",
        content
      });
      return {
        compatibilityResult: { ...content, partialSuccess: ready.length < trustedInput.count, failedCount: failed.length },
        usage,
        notices: [],
        progress: {
          expectedCount: trustedInput.count,
          readyCount: ready.length,
          failedCount: failed.length,
          partialSuccess: ready.length < trustedInput.count,
          results: [...ready, ...failed]
        },
        resultArtifactRefs: [lineageRef(committed.lineage)]
      };
    }
  };
}

function canvasImageTaskDefinition({projectId,runId,kind,input}) {
  const variantId = safeIdentifier(input.variantId,"variantId");
  const camera = kind === "canvasCameraImage";
  if (camera && (typeof input.nodeId !== "string" || !input.nodeId || input.nodeId.length > 600)) throw new InputError("机位来源节点无效。");
  const nodeId = camera ? contentDigest(input.nodeId).slice(0,24) : safeIdentifier(input.nodeId,"nodeId");
  const planId = "animationPlan:" + variantId;
  const shotId = camera ? safeIdentifier(input.shotId, "shotId") : null;
  if (camera && (!Number.isFinite(input.startSeconds) || input.startSeconds < 0 ||
      typeof input.requirement !== "string" || input.requirement.length > 500)) throw new InputError("机位时段或取景要求无效。");
  const artifactId = camera ? `${kind}:${variantId}:${nodeId}:${shotId}:${input.startSeconds}` : `${kind}:${variantId}:${nodeId}`;
  const setting = resolveImageGenerationSetting(input);
  const reference = input.referenceImageDataUrl;
  if (typeof reference !== "string" || !/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(reference)) {
    throw new InputError("生成需要一张 PNG、JPEG 或 WebP 参考图。");
  }
  const panoramaPrompt = "根据参考图，从同一固定相机位置补全镜头外的环境，生成可用于球形查看器的完整等距柱状投影（equirectangular）纹理。横轴覆盖 360°，纵轴从天顶到地底覆盖 180°，地平线居中。保留正前方中央的原场景、主体位置、画风、光线和材质，合理延伸左右和身后空间。两端无缝相接，极点具有正确投影变形。让纹理铺满整张图，不加边框、文字、拼贴、球体外观或重复主体。";
  return {
    projectId,runId,kind,pool:"media",targetArtifactIds:[artifactId],dependencyIds:[planId],
    modelSnapshot:{imageGeneration:setting},
    prepare:async ({run}) => {
      const entry = requireCurrentArtifact(run,planId);
      assertSupportedAnimationPlan(entry.content);
      assertCompatibleProductionContext(input.productionContext,{projectId,runId,entry});
      let prompt = panoramaPrompt;
      let size = setting.provider === "LocalFlux" ? "2:1" : setting.provider === "Jimeng" ? "3072x1536" : "16:9";
      if (camera) {
        const shot = entry.content.shotPlan.find(row => row.shotId === shotId);
        const beat = shot?.beats.find(row => row.startSeconds === input.startSeconds);
        if (!beat) throw new InputError("机位时段与当前分镜不符。");
        const ratio = input.outputAspectRatio;
        size = canvasImageOutput({outputAspectRatio:ratio},setting,"").size;
        if (!size) throw new InputError("机位重绘需要指定画幅。");
        prompt = ["以参考图为该分镜的取景底图，绘制一张独立的场景机位参考图。保留环境布局、物件位置、光线和原图画风，留出演员表演空间。不要画文字、编号、人物或拼图。",
          beat.framing, beat.camera, input.requirement].filter(Boolean).join("\n");
      }
      return {input:{...(["Lovart", "Dreamina"].includes(setting.provider) ? {accountVersion:input.accountVersion} : {}),productionContext:productionContextForLineage(projectId,runId,entry.lineage),imageModel:setting.model,count:1,prompt,size},
        idempotencyInput:{reference:contentDigest(reference),model:setting.model,provider:setting.provider,...(["Lovart", "Dreamina"].includes(setting.provider) ? {accountVersion:input.accountVersion} : {}),...(camera ? {prompt,size} : {})}};
    },
    execute:async (trusted,context) => {
      const media = await resolveProductionMediaContext(trusted,{required:true});
      const {ready,usage} = await streamImageGenerationIntoTask({
        client:requireConfiguredImageClient(setting.provider),imageProvider:setting.provider,input:trusted,context,productionMedia:media,
        request:{model:setting.model,count:1,referenceImageDataUrl:reference,prompt:trusted.prompt,size:trusted.size,
          ...(camera ? {requireReferenceEdit:true} : {})},
        fileLabel:camera ? "camera" : "panorama",codes:camera ? {empty:"CAMERA_IMAGE_EMPTY",streamFailed:"CAMERA_IMAGE_FAILED"} : {empty:"PANORAMA_EMPTY",streamFailed:"PANORAMA_FAILED"}
      });
      await context.assertFrozenContextCurrent();
      const committed = await context.commitArtifact({artifactId,artifactType:kind,content:{results:ready}});
      return {usage,progress:{results:ready,readyCount:ready.length,expectedCount:1},resultArtifactRefs:[lineageRef(committed.lineage)]};
    }
  };
}

function tailDenoiseTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId, "variantId");
  const shotId = safeIdentifier(input.shotId, "shotId");
  const planId = "animationPlan:" + variantId;
  const setting = resolveImageGenerationSetting(input);
  const artifactId = `tailDenoise:${variantId}:${shotId}`;
  return artifactRouteTaskDefinition({
    projectId, runId, kind: "tailDenoise", pool: "media", artifactId,
    artifactType: "tailDenoise", dependencyIds: [], modelStages: [], rawInput: input,
    modelSnapshot: { imageGeneration: { provider: setting.provider, model: setting.model } },
    prepareInput(run) {
      const plan = requireCurrentArtifact(run, planId);
      assertSupportedAnimationPlan(plan.content);
      assertCompatibleProductionContext(input.productionContext, { projectId, runId, entry: plan });
      const shots = plan.content.shotPlan;
      const index = shots.findIndex(shot => shot.shotId === shotId);
      if (index < 1) throw new InputError("当前镜头没有可用的上一镜。");
      const source = requireCurrentArtifact(run, shotVideoArtifactIdFor(variantId, shots[index - 1].shotId));
      if (source.lineage.revision !== input.sourceRevision) throw staleTailDenoise();
      const existing = run.latestArtifacts[artifactId];
      if (existing?.lineage.status === "current" && matchesTailDenoiseSource(existing.content, source.lineage)
          && existing.content.provider === setting.provider && existing.content.model === setting.model) {
        throw new ProductionStateError("这张尾帧已有当前模型的降噪图。", {
          code: "TAIL_DENOISE_ALREADY_READY", httpStatus: 409
        });
      }
      return {
        productionContext: productionContextForLineage(projectId, runId, plan.lineage),
        dependencies: [lineageRef(plan.lineage), lineageRef(source.lineage)]
      };
    },
    resolveDependencies: trusted => trusted.dependencies,
    async invoke(trusted) {
      const media = await resolveProductionMediaContext(trusted, { required: true });
      const reference = await previousVideoForMedia(media, shotId, {
        generationMode: "all_reference", continuityReferenceMode: "previous_shot_frames"
      });
      if (reference.sourceArtifact.revision !== input.sourceRevision) throw staleTailDenoise();
      const context = currentDurableTaskContext();
      return editTailFrame({
        reference, client: requireConfiguredImageClient(setting.provider), setting, runId, accountVersion:input.accountVersion,
        assertCurrent: () => context.assertFrozenContextCurrent(),
        persist: event => persistGeneratedImage(event, { characterName: shotId + "-tail-denoise" }, media)
      });
    }
  });
}

function shotVideoTaskDefinition({ projectId, runId, input }) {
  const variantId = safeIdentifier(input.variantId || input.selectedVariantId, "variantId");
  const shotId = safeIdentifier(input.shotId || input.shot?.shotId, "shotId");
  const artifactId = shotVideoArtifactIdFor(variantId, shotId);
  const planArtifactId = `animationPlan:${variantId}`;
  const setting = shotVideoRequestSetting(input);
  if (input.outputAspectRatio !== undefined) requiredVideoOutputRatio(input.outputAspectRatio, setting);
  const resolution = shotVideoRequestResolution(input, setting);
  // 本地 H3 第一版不接参考视频：建任务之前就 400，不建任务、不调 Context-IR。
  if (setting.provider === "MetaAI") {
    const issue = metaVideoReferenceIssue(input.referenceAssets || []);
    if (issue) throw new ProductionStateError(issue, { code: "META_VIDEO_REFERENCE_UNSUPPORTED", httpStatus: 400 });
  }
  if (setting.provider === "GeminiOmni") {
    const extraImageCount = input.continuityReferenceMode === "previous_shot_frames"
      ? PREVIOUS_SHOT_REFERENCE_FRAME_COUNT
      : 0;
    const issue = geminiOmniReferenceIssue(input.referenceAssets || [], { extraImageCount });
    if (issue) throw new ProductionStateError(issue, { code: GEMINI_OMNI_REFERENCE_UNSUPPORTED_CODE, httpStatus: 400 });
  }
  if (setting.provider === "Veo") {
    const extraImageCount = input.continuityReferenceMode === "previous_shot_frames"
      ? PREVIOUS_SHOT_REFERENCE_FRAME_COUNT
      : 0;
    const issue = veoReferenceIssue(input.referenceAssets || [], { model: setting.model, extraImageCount });
    if (issue) throw new ProductionStateError(issue, { code: VEO_REFERENCE_UNSUPPORTED_CODE, httpStatus: 400 });
  }
  if (setting.provider === "LocalH3" && (input.referenceAssets || []).some((asset) => String(asset?.mediaType || "").toLowerCase() === "video")) {
    throw new ProductionStateError(LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_MESSAGE, {
      code: LOCAL_H3_VIDEO_REFERENCE_UNSUPPORTED_CODE,
      httpStatus: 400
    });
  }
  if (Object.hasOwn(input, "localH3SkipContextIr") && input.localH3SkipContextIr !== undefined && typeof input.localH3SkipContextIr !== "boolean") {
    throw new ProductionStateError("localH3SkipContextIr 必须是布尔值。", {
      code: "SHOT_VIDEO_CONFIG_INVALID",
      httpStatus: 400
    });
  }
  if (input.localH3SkipContextIr === true && setting.provider !== "LocalH3") {
    throw new ProductionStateError("跳过 Context-IR 直出选项仅适用于本地 H3（LocalH3）。", {
      code: "SHOT_VIDEO_CONFIG_INVALID",
      httpStatus: 400
    });
  }
  return artifactRouteTaskDefinition({
    projectId,
    runId,
    kind: "shotVideo",
    pool: "media",
    artifactId,
    artifactType: "shotVideo",
    dependencyIds: [],
    modelStages: [],
    modelSnapshot: shotVideoModelSnapshot(setting, resolution, input.outputAspectRatio),
    rawInput: input,
    prepareInput: (run) => {
      const planEntry = requireCurrentArtifact(run, planArtifactId);
      assertSupportedAnimationPlan(planEntry.content);
      assertCompatibleArtifactCopies(run, input, [
        ["referenceAnalysis", "referenceAnalysis"],
        ["sourceScriptReconstruction", "sourceScriptReconstruction"],
        ["creativeBrief", "creativeBrief"],
        ["visualGuardrails", "visualGuardrails"]
      ]);
      assertCompatibleProductionContext(input.productionContext, { projectId, runId, entry: planEntry });
      const planShots = planEntry.content?.shotPlan || [];
      if (Array.isArray(input.referenceAssets)) {
        input.referenceAssets.forEach((asset, index) => registeredUploadAudioCharacter(asset, index, planEntry.content));
      }
      if (setting.provider === "Veo") {
        const targetShot = planShots.find((shot) => String(shot?.shotId || "") === shotId);
        if (targetShot) {
          const hasImages = (Array.isArray(input.referenceAssets) && input.referenceAssets.length > 0)
            || input.continuityReferenceMode === "previous_shot_frames";
          const durationIssue = veoDurationConstraintIssue({
            durationSeconds: targetShot.durationSeconds,
            resolution: resolution.value,
            hasReferenceImages: hasImages
          });
          if (durationIssue) {
            throw new ProductionStateError(durationIssue, {
              code: VEO_CONSTRAINT_UNSUPPORTED_CODE,
              httpStatus: 400
            });
          }
        }
      }
      const dependencies = [lineageRef(planEntry.lineage)];
      if (input.tailDenoiseRevision !== undefined) {
        if (input.continuityReferenceMode !== "previous_shot_frames") throw staleTailDenoise();
        dependencies.push(lineageRef(currentTailDenoise(run.latestArtifacts, planArtifactId, shotId, input.tailDenoiseRevision).lineage));
      }
      if (input.continuityReferenceMode === "previous_shot_frames") {
        const index = planShots.findIndex((shot) => String(shot.shotId) === shotId);
        if (index > 0) {
          const previousId = shotVideoArtifactIdFor(variantId, planShots[index - 1].shotId);
          dependencies.push(lineageRef(requireCurrentArtifact(run, previousId).lineage));
        }
      }
      return {
        ...input,
        selectedVariantId: variantId,
        shotId,
        productionContext: productionContextForLineage(projectId, runId, planEntry.lineage),
        __dependencies: dependencies
      };
    },
    resolveDependencies: (trustedInput) => trustedInput.__dependencies,
    noticesForResult: (generated) => [generated?.boundaryWarning].filter(Boolean),
    contentForArtifact: (generated) => {
      // 角色边界提醒只用于展示，不进 Artifact（§2.8）。
      const { boundaryWarning: _boundaryWarning, ...result } = generated || {};
      const videos = Array.isArray(result?.videos) && result.videos.length
        ? result.videos
        : result?.outputUrl ? [result] : [];
      const expected = Math.max(1, Math.min(4, Number(input.count) || 1));
      if (videos.length !== expected) {
        throw new ProductionStateError(`视频数量不足：请求 ${expected} 条，实际返回 ${videos.length} 条。`, {
          code: "SHOT_VIDEO_COUNT_MISMATCH"
        });
      }
      const selectedIndex = 0;
      return {
        status: "ready",
        result: {
          ...result,
          videos,
          selectedIndex,
          outputUrl: videos[selectedIndex]?.outputUrl || result.outputUrl || ""
        },
        selectedIndex
      };
    },
    invoke: (trustedInput) => {
      const { __dependencies, ...routeInput } = trustedInput;
      if (setting.directSpec) directRequestSpecs.set(routeInput,setting.directSpec);
      return routes["/api/generate-shot-video"](routeInput);
    }
  });
}

function artifactRouteTaskDefinition({
  projectId,
  runId,
  kind,
  pool,
  artifactId,
  artifactType,
  dependencyIds,
  modelStages,
  rawInput,
  prepareInput,
  invoke,
  contentForArtifact = (value) => value,
  createMediaNamespace = false,
  resolveDependencies = null,
  modelSnapshot = null,
  initialProgress = null,
  noticesForResult = null
}) {
  const frozenModelSnapshot = modelSnapshot || modelSnapshotFor(rawInput, modelStages);
  const frozenInputDigest = contentDigest(nonArtifactInputDigestSource(rawInput));
  return {
    projectId,
    runId,
    kind,
    pool,
    targetArtifactIds: [artifactId],
    dependencyIds,
    modelSnapshot: frozenModelSnapshot,
    prepare: async ({ run }) => {
      const trustedInput = await prepareInput(run);
      const resolvedDependencies = resolveDependencies ? resolveDependencies(trustedInput, run) : null;
      return {
        input: trustedInput,
        inputDigest: frozenInputDigest,
        targetArtifactIds: [artifactId],
        ...(resolvedDependencies ? { frozenDependencies: resolvedDependencies } : { dependencyIds }),
        modelSnapshot: frozenModelSnapshot,
        ...(initialProgress ? { progress: initialProgress } : {})
      };
    },
    execute: (trustedInput, context) => executeArtifactRouteTask({
      trustedInput,
      context,
      artifactId,
      artifactType,
      invoke,
      contentForArtifact,
      createMediaNamespace,
      dependencies: resolveDependencies ? resolveDependencies(trustedInput) : null,
      noticesForResult
    })
  };
}

async function executeArtifactRouteTask({
  trustedInput,
  context,
  artifactId,
  artifactType,
  invoke,
  contentForArtifact,
  createMediaNamespace,
  dependencies,
  noticesForResult
}) {
  await context.assertFrozenContextCurrent();
  const task = await context.getTask();
  const headers = productionRequestHeaders({
    projectId: task.projectId,
    runId: task.runId,
    artifactId,
    requestId: task.requestId,
    expectedCurrentRevision: task.targetExpectedRevisions?.[artifactId] || null
  });
  const { result, usage } = await runWithUsageAccounting(
    () => runWithDurableTaskContext(context, () => invoke(trustedInput, { headers })),
    { prices: config.modelPrices, onUsage: context.captureUsage }
  );
  if (usage) await context.updateUsage(usage);
  await context.assertFrozenContextCurrent();
  const committed = await context.commitArtifact({
    artifactId,
    artifactType,
    content: await contentForArtifact(result, trustedInput),
    ...(dependencies ? { dependencies } : {}),
    createMediaNamespace
  });
  return {
    compatibilityResult: result,
    usage,
    notices: noticesForResult ? noticesForResult(result, trustedInput) : [],
    resultArtifactRefs: [lineageRef(committed.lineage)],
    progress: { committedArtifactId: artifactId }
  };
}

function pipelineMediaInput(raw = {}) {
  return {
    frames: raw.frames,
    ...(raw.video ? { video: raw.video } : {}),
    metadata: raw.metadata,
    transcript: raw.transcript,
    creatorProfile: raw.creatorProfile,
    modelOverrides: raw.modelOverrides
  };
}

function assertPipelineMediaAvailable(stage, raw) {
  if (!["analysis", "reconstruction", "visualGuardrails"].includes(stage.key)) return;
  if (Array.isArray(raw.frames) && raw.frames.length >= 3) return;
  throw new ProductionStateError("继续该阶段需要当前参考视频素材，请刷新页面恢复视频，或重新上传同一原文件。", {
    code: "TASK_SOURCE_MEDIA_REQUIRED",
    httpStatus: 409,
    details: [{ sourceVideoDigest: String(raw.sourceVideoDigest || "") }]
  });
}

function currentArtifactContents(run, requiredIds = []) {
  for (const artifactId of requiredIds) requireCurrentArtifact(run, artifactId);
  return Object.fromEntries(Object.entries(run.latestArtifacts || {})
    .filter(([, entry]) => entry?.lineage?.status === "current")
    .map(([artifactId, entry]) => [artifactId, structuredClone(entry.content)]));
}

function requireCurrentArtifact(run, artifactId) {
  const safeArtifactId = normalizeArtifactId(artifactId);
  const entry = run.latestArtifacts?.[safeArtifactId];
  if (!entry?.lineage || entry.lineage.status !== "current") {
    throw new ProductionStateError(`缺少 current Artifact：${safeArtifactId}`, {
      code: "TASK_DEPENDENCY_MISSING",
      httpStatus: 409
    });
  }
  return entry;
}

function assertCompatibleArtifactCopies(run, input, mappings = []) {
  for (const [inputKey, artifactId] of mappings) {
    if (!Object.prototype.hasOwnProperty.call(input || {}, inputKey)) continue;
    const entry = requireCurrentArtifact(run, artifactId);
    assertCompatibleValueCopy(entry.content, input[inputKey], inputKey, {
      artifactId: entry.lineage.artifactId,
      expectedDigest: entry.lineage.contentDigest
    });
  }
}

function assertCompatibleValueCopy(expected, actual, label, details = {}) {
  const expectedDigest = details.expectedDigest || contentDigest(expected);
  const actualDigest = contentDigest(actual);
  if (actualDigest === expectedDigest) return true;
  throw new ProductionStateError(`浏览器携带的 ${label} 与服务端 current Artifact 不一致。`, {
    code: "TASK_BROWSER_ARTIFACT_MISMATCH",
    httpStatus: 409,
    details: [{
      ...(details.artifactId ? { artifactId: details.artifactId } : {}),
      expectedDigest,
      actualDigest
    }]
  });
}

function assertCompatibleLineageCopy(run, artifactId, copy, label) {
  if (copy === undefined || copy === null) return true;
  const entry = requireCurrentArtifact(run, artifactId);
  const expected = lineageRef(entry.lineage);
  const actual = {
    artifactId: String(copy.artifactId || ""),
    revision: String(copy.revision || ""),
    contentDigest: String(copy.contentDigest || "").trim().toLowerCase()
  };
  if (
    actual.artifactId === expected.artifactId
    && actual.revision === expected.revision
    && actual.contentDigest === expected.contentDigest
  ) return true;
  throw new ProductionStateError(`浏览器携带的 ${label} 与服务端 current lineage 不一致。`, {
    code: "TASK_BROWSER_ARTIFACT_MISMATCH",
    httpStatus: 409,
    details: [{ artifactId: expected.artifactId, expectedRevision: expected.revision, actualRevision: actual.revision || null }]
  });
}

function assertCompatibleProductionContext(context, { projectId, runId, entry }) {
  if (context === undefined || context === null) return true;
  const expected = productionContextForLineage(projectId, runId, entry.lineage);
  const actual = context && typeof context === "object" && !Array.isArray(context) ? context : {};
  if (
    String(actual.projectId || "") === expected.projectId
    && String(actual.runId || "") === expected.runId
    && String(actual.planArtifactId || "") === expected.planArtifactId
    && String(actual.planRevision || "") === expected.planRevision
    && String(actual.planDigest || "").trim().toLowerCase() === expected.planDigest
    && String(actual.mediaNamespace || "") === String(expected.mediaNamespace || "")
  ) return true;
  throw new ProductionStateError("浏览器携带的 Animation Plan productionContext 已不是服务端 current lineage。", {
    code: "TASK_BROWSER_ARTIFACT_MISMATCH",
    httpStatus: 409,
    details: [{
      artifactId: expected.planArtifactId,
      expectedRevision: expected.planRevision,
      actualRevision: String(actual.planRevision || "") || null
    }]
  });
}

function modelSnapshotFor(input, stages = []) {
  return Object.fromEntries(stages.map((stage) => {
    const settings = workflow.resolveStage(stage, input);
    return [stage, {
      provider: settings.provider,
      model: settings.model,
      maxCompletionTokens: settings.maxCompletionTokens,
      requestTimeoutMs: settings.requestTimeoutMs,
      ...(settings.thinkingLevel ? { thinkingLevel: settings.thinkingLevel } : {})
    }];
  }));
}

function nonArtifactInputDigestSource(input = {}) {
  const copy = structuredClone(input);
  for (const key of [
    "referenceAnalysis",
    "sourceScriptReconstruction",
    "creativeBrief",
    "visualGuardrails",
    "themeVariants",
    "variant",
    "fullStory",
    "animationPlan",
    "candidateBinding",
    "productionContext"
  ]) delete copy[key];
  return copy;
}

function normalizeAnimationPlanTaskResponse(value) {
  if (value?.animationPlan && typeof value.animationPlan === "object") {
    return { animationPlan: value.animationPlan, metadata: value.metadata || null };
  }
  return { animationPlan: value, metadata: null };
}

function productionContextForLineage(projectId, runId, lineage) {
  return {
    projectId,
    runId,
    planArtifactId: lineage.artifactId,
    planRevision: lineage.revision,
    planDigest: lineage.contentDigest,
    mediaNamespace: lineage.mediaNamespace
  };
}

function mergeTaskUsages(usages = []) {
  const list = usages.filter(Boolean);
  if (!list.length) return null;
  const byModel = new Map();
  const result = {
    calls: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costCny: 0,
    costKnown: true,
    byModel: []
  };
  for (const usage of list) {
    result.calls += Number(usage.calls) || 0;
    result.promptTokens += Number(usage.promptTokens) || 0;
    result.completionTokens += Number(usage.completionTokens) || 0;
    result.totalTokens += Number(usage.totalTokens) || 0;
    if (usage.costCny === null || usage.costCny === undefined) result.costKnown = false;
    else result.costCny += Number(usage.costCny) || 0;
    for (const item of usage.byModel || []) {
      const key = `${item.provider || ""}\u0000${item.model || ""}`;
      const entry = byModel.get(key) || { ...item, calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, costCny: 0 };
      entry.calls += Number(item.calls) || 0;
      entry.promptTokens += Number(item.promptTokens) || 0;
      entry.completionTokens += Number(item.completionTokens) || 0;
      entry.totalTokens += Number(item.totalTokens) || 0;
      if (item.costCny === null || item.costCny === undefined) entry.costCny = null;
      else if (entry.costCny !== null) entry.costCny += Number(item.costCny) || 0;
      byModel.set(key, entry);
    }
  }
  result.costCny = result.costKnown ? Math.round(result.costCny * 100) / 100 : null;
  result.byModel = [...byModel.values()].map((item) => ({
    ...item,
    costCny: item.costCny === null ? null : Math.round(item.costCny * 100) / 100
  }));
  return result;
}

function legacyTaskRequest(pathname, body, request) {
  const coordinates = productionCoordinates(request, body);
  if (!coordinates) return null;
  const kindByPath = {
    "/api/analyze": "analyze",
    "/api/reconstruct": "reconstruct",
    "/api/brief": "brief",
    "/api/visual-guardrails": "visualGuardrails",
    "/api/variants": "variants",
    "/api/full-story": "fullStory",
    "/api/animation-plan": "animationPlan",
    "/api/refine-character-reference": "characterReferenceRefine",
    "/api/generate-shot-video": "shotVideo"
  };
  const kind = kindByPath[pathname];
  if (!kind) return null;
  return {
    ...coordinates,
    kind,
    input: {
      ...body,
      ...(body.variant?.id ? { variantId: body.variant.id } : {}),
      ...(body.selectedVariantId ? { variantId: body.selectedVariantId } : {})
    }
  };
}

function productionCoordinates(request, body = {}) {
  const projectId = String(request?.headers?.["x-mimo-project-id"] || body.productionContext?.projectId || "").trim();
  const runId = String(request?.headers?.["x-mimo-run-id"] || body.productionContext?.runId || "").trim();
  if (!projectId || !runId) return null;
  return { projectId, runId };
}

function compatibilityProductionRequestToken(request) {
  const artifactId = String(request?.headers?.[PRODUCTION_REQUEST_HEADER_NAMES.artifactId] || "").trim();
  const requestId = String(request?.headers?.[PRODUCTION_REQUEST_HEADER_NAMES.requestId] || "").trim();
  if (!artifactId || !requestId) return null;
  return {
    artifactId,
    requestId,
    expectedCurrentRevision: String(
      request?.headers?.[PRODUCTION_REQUEST_HEADER_NAMES.expectedCurrentRevision] || ""
    ).trim() || null
  };
}

async function runLegacyDurableTask(pathname, body, request) {
  const taskRequest = legacyTaskRequest(pathname, body, request);
  if (!taskRequest) return null;
  const productionRequestToken = compatibilityProductionRequestToken(request);
  const created = await durableTaskManager.createTask({
    ...taskDefinitionForRequest(taskRequest),
    ...(productionRequestToken ? { productionRequestToken } : {}),
    requestBytes: Buffer.byteLength(JSON.stringify(body || {}), "utf8")
  });
  const outcome = await durableTaskManager.waitForTask({
    projectId: created.task.projectId,
    runId: created.task.runId,
    taskId: created.task.taskId
  });
  if (outcome.task.status !== "completed") throw taskTerminalError(outcome.task);
  let result = outcome.compatibilityResult;
  if (result === undefined && outcome.task.resultArtifactRefs?.length === 1) {
    const run = await productionStateStore.loadRun({
      projectId: outcome.task.projectId,
      runId: outcome.task.runId,
      includeContent: true
    });
    result = run.latestArtifacts?.[outcome.task.resultArtifactRefs[0].artifactId]?.content;
  }
  return { result, usage: outcome.task.usage || null, task: outcome.task };
}

function taskTerminalError(task) {
  const error = new ProductionStateError(task.error?.message || `任务以 ${task.status} 结束`, {
    code: task.error?.code || `TASK_${String(task.status || "failed").toUpperCase()}`,
    httpStatus: task.status === "conflicted" ? 409 : 500,
    details: task.error?.details || []
  });
  error.category = task.error?.category || "task";
  return error;
}

function clientAbortedError() {
  return Object.assign(new Error("请求已被用户停止"), {
    name: "AbortError",
    code: "CLIENT_REQUEST_ABORTED",
    category: "control-plane"
  });
}

async function runWithRequestAbort(request, response, operation) {
  const controller = new AbortController();
  const onDisconnect = () => {
    if (!response.writableEnded && !response.writableFinished && !controller.signal.aborted) {
      controller.abort(clientAbortedError());
    }
  };
  response.on("close", onDisconnect);
  request.on("aborted", onDisconnect);
  try {
    if (response.destroyed || request.socket?.destroyed) onDisconnect();
    return await runWithDurableTaskContext({ signal: controller.signal }, operation);
  } finally {
    response.off("close", onDisconnect);
    request.off("aborted", onDisconnect);
  }
}

// Bind the verified spec to the parsed request only. Never trust or persist a client-supplied catalogue.
const directRequestSpecs = new WeakMap();
let resolveStartupReady;
const startupReady = new Promise((resolve) => {
  resolveStartupReady = resolve;
});
const server = http.createServer(async (request, response) => {
  try {
    await startupReady;
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (url.pathname === "/api/canvas-account" || url.pathname.startsWith("/api/canvas-account/")) {
      if (!localLibTvRequest(request)) return json(response, 403, {error:"请在本机分镜画布管理账号。"});
      response.setHeader("Cache-Control", "no-store");
      if (request.method === "GET" && url.pathname === "/api/canvas-account") return json(response, 200, {
        ...await canvasAccountStatus(), supportsDreaminaDirect: true
      });
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/quote") {
        const body = await readJson(request, {limit:4096});
        try {
          return json(response, 200, await quoteDreaminaVideo(await dreaminaConnection(body?.version), body?.spec));
        } catch (error) {
          if (error instanceof DreaminaError) throw new InputError(error.message);
          throw error;
        }
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/direct") {
        const body = await readJson(request, { limit: 1024 });
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new InputError("即梦直连请求格式无效。");
        return json(response, 200, await dreaminaDirectAction(body));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/lovart") {
        return json(response, 200, await connectLovartAccount(await readJson(request, {limit:2048})));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/lovart/authorize") {
        return json(response, 200, await authorizeLovartGeneration(await readJson(request, {limit:2048})));
      }
      if (request.method === "GET" && url.pathname === "/api/canvas-account/lovart/quotes") {
        const version = url.searchParams.get("version");
        await lovartConnection(version);
        return json(response, 200, {quotes:lovartQuotes(version, url.searchParams.get("runId"))});
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/lovart/quote") {
        decideLovartQuote(await readJson(request, {limit:1024}));
        return json(response, 200, {ok:true});
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/history") {
        return json(response, 200, await dreaminaTaskHistory(await readJson(request, {limit:1024})));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/task") {
        return json(response, 200, await dreaminaTaskStatus(await readJson(request, {limit:1024})));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/download") {
        await withDreaminaDownload(await readJson(request, {limit:1024}), async ({handle,type,size,signal}) => {
          response.writeHead(200, {"Content-Type":type, "Content-Length":size, "Content-Disposition":"attachment",
            "X-Content-Type-Options":"nosniff"});
          try {
            await pipeline(handle.createReadStream({start:0,autoClose:false}),response,{signal});
          } catch (error) {
            if (!response.destroyed) response.destroy(error);
          }
        });
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/connect") {
        return json(response, 200, await startDreaminaLogin(await readJson(request, {limit:1024})));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/cancel") {
        return json(response, 200, cancelDreaminaLogin(await readJson(request, {limit:1024})));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/dreamina/poll") {
        return json(response, 200, await pollDreaminaLogin(await readJson(request, {limit:1024})));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/switch") {
        return json(response, 200, await switchCanvasAccount(await readJson(request, {limit:1024})));
      }
      if (request.method === "POST" && url.pathname === "/api/canvas-account/logout") {
        const {version, provider} = await readJson(request, {limit:1024});
        return json(response, 200, await disconnectCanvasAccount(version, provider));
      }
      return json(response, 404, {error:"接口不存在"});
    }
    if (url.pathname.startsWith("/api/libtv/")) {
      if (!localLibTvRequest(request)) return json(response, 403, { error: "请在本机打开导演项目连接 LibTV。" });
      response.setHeader("Cache-Control", "no-store");
      if (url.pathname.startsWith("/api/libtv/direct/") && request.method === "POST") {
        if (!request.headers["content-type"]?.startsWith("application/json")) return json(response,415,{error:"需要 JSON 请求。"});
        const action = url.pathname.slice("/api/libtv/direct/".length);
        return json(response,200,await libTvDirectAction(action,await readJson(request,{limit:16384})));
      }
      if (url.pathname === "/api/libtv/status" && request.method === "GET") return json(response, 200, await libTvCatalog());
      if (url.pathname === "/api/libtv/image-formats" && request.method === "GET") {
        return json(response, 200, await libTvImageFormats(url.searchParams.get("model"), url.searchParams.get("reference") === "1"));
      }
      if (url.pathname === "/api/libtv/video-resolutions" && request.method === "GET") {
        return json(response, 200, await libTvVideoResolutions(url.searchParams.get("model")));
      }
      return json(response, 404, { error: "接口不存在" });
    }
    if (await handleBrowserWorkspace(request, response, url)) return;
    if (await handleProductionPackageDownload(request, response, url)) return;
    if (request.method === "GET" && url.pathname === "/api/health") {
      const [providerHealth, stageHealth] = await Promise.all([
        healthByProvider(clients, config, localLibTvRequest(request)),
        healthByStage(clients, stageDefaults)
      ]);
      const imageProviderHealth = providerHealth[defaultImageProvider] || { configured: false, reachable: false, modelAvailable: false, status: 0 };
      const analysisStage = stageDefaults.analysis || {};
      const storyStage = stageDefaults.fullStory || {};
      const animationStage = stageDefaults.animationPlan || {};
      const analysisHealth = stageHealth.analysis || { reachable: false, modelAvailable: false, status: 0 };
      const storyHealth = stageHealth.fullStory || { reachable: false, modelAvailable: false, status: 0 };
      const animationHealth = stageHealth.animationPlan || { reachable: false, modelAvailable: false, status: 0 };
      const analysisMedia = mediaSettingsForProvider(analysisStage.provider, config);
      const shotVideoStage = modelStages.shotVideo || {};
      const shotVideoHealth = providerHealth[shotVideoStage.provider] || {};
      const fullStageHealth = {
        ...stageHealth,
        imageGeneration: compactHealth(imageProviderHealth),
        shotVideo: {
          reachable: Boolean(shotVideoHealth.reachable),
          modelAvailable: Boolean(
            shotVideoHealth.modelAvailable
            && isShotVideoModelAllowed(shotVideoStage.provider, shotVideoStage.model)
          ),
          status: Number(shotVideoHealth.status) || 0
        }
      };
      return json(response, 200, {
        ok: true,
        mode: workflow.mode,
        networkProxy: systemProxy.status(),
        model: analysisStage.model,
        analysisModel: analysisStage.model,
        storyModel: storyStage.model,
        animationModel: animationStage.model,
        baseProvider: analysisStage.provider,
        analysisProvider: analysisStage.provider,
        storyProvider: storyStage.provider,
        animationProvider: animationStage.provider,
        providerConfigured: Boolean(clients[analysisStage.provider]),
        providerReachable: analysisHealth.reachable,
        modelAvailable: analysisHealth.modelAvailable,
        analysisModelAvailable: analysisHealth.modelAvailable,
        storyModelAvailable: storyHealth.modelAvailable,
        animationModelAvailable: animationHealth.modelAvailable,
        analysisProviderReachable: analysisHealth.reachable,
        storyProviderReachable: storyHealth.reachable,
        animationProviderReachable: animationHealth.reachable,
        providers: providerHealth,
        modelStages,
        hasCustomModelDefaults: Object.keys(savedModelDefaults.stages).length > 0,
        stageHealth: fullStageHealth,
        // AI 导演第一步「去配乐与转写」的本机工具（Bandit、whisper、ffmpeg）是否齐全；缺什么写在 reason 里，页面照抄。
        sourceTranscript: await sourceTranscriptHealth(),
        tts: ttsProviderCatalog(process.env),
        imageProvider: defaultImageProvider,
        imageModel: defaultImageModel,
        imageProviderConfigured: Boolean(imageProviderHealth.configured),
        imageProviderReachable: Boolean(imageProviderHealth.reachable),
        imageModelAvailable: Boolean(imageProviderHealth.modelAvailable),
        mediaMode: analysisMedia.mediaMode,
        nativeVideoMaxBytes: analysisMedia.nativeVideoMaxBytes,
        productionState: {
          schemaVersion: "1.0",
          persistent: true
        },
        timeouts: {
          serverRequestMs: config.serverRequestTimeoutMs,
          qwenGenerationMs: config.qwen.requestTimeoutMs,
          mimoGenerationMs: config.mimo.requestTimeoutMs,
          deepseekGenerationMs: config.deepseek.requestTimeoutMs,
          // Claude 流式、不设总时长，这里报的是空闲超时。
          claudeStreamIdleMs: config.claude.streamIdleTimeoutMs,
          geminiStreamIdleMs: config.gemini.streamIdleTimeoutMs
        }
      });
    }
    if (request.method === "POST" && url.pathname === "/api/model-defaults") {
      const body = await readJson(request);
      if (body?.reset === true) {
        await clearSavedModelStageDefaults(config.workflowRuntime.productionStateDirectory);
        savedModelDefaults = { stages: {}, updatedAt: null };
        stageDefaults = mergeCustomStageDefaults(envStageDefaults, {});
        modelStages = buildModelStages(stageDefaults, config);
        workflow.updateStageDefaults(stageDefaults);
        return json(response, 200, {
          ok: true,
          mode: workflow.mode,
          result: { modelStages, hasCustomModelDefaults: false, updatedAt: null }
        });
      }
      const rawStages = body?.stages;
      if (!rawStages || typeof rawStages !== "object" || Array.isArray(rawStages)) {
        throw new InputError("请提供要设为默认的阶段模型配置 stages。");
      }
      const normalizedStages = {};
      for (const [stage, raw] of Object.entries(rawStages)) {
        if (!Object.hasOwn(envStageDefaults, stage)) {
          throw new InputError(`不支持配置默认模型的阶段：${stage}`);
        }
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          throw new InputError(`阶段 ${stage} 的模型配置格式不正确。`);
        }
        const provider = canonicalModelProvider(raw.provider);
        const model = String(raw.model || "").trim();
        if (!provider || !model) {
          throw new InputError(`阶段 ${stage} 必须指定供应商和模型。`);
        }
        if (hasAnyLiveLlmClient && !clients[provider]) {
          throw new InputError(`供应商 ${provider} 未在服务端配置，不能设为默认模型。`);
        }
        if (!isModelStageAllowed(stage, { provider })) {
          if (provider === DIRECTOR_V7_PROVIDER) {
            throw new InputError(`阶段 ${stage} 不支持 ${provider}（双脑导演微调服务专用于故事规划助手初稿，剧情终审精修请选择独立通用文本导演模型）。`);
          }
          throw new InputError(`阶段 ${stage} 需要多模态能力，不支持 ${provider}。`);
        }
        const thinkingLevel = provider === "Gemini" ? String(raw.thinkingLevel || "").trim().toLowerCase() : "";
        const candidate = { provider, model, ...(thinkingLevel ? { thinkingLevel } : {}) };
        workflow.resolveStage(stage, { modelOverrides: { [stage]: candidate } });
        normalizedStages[stage] = candidate;
      }
      const diff = diffStageDefaults(envStageDefaults, normalizedStages);
      savedModelDefaults = await writeSavedModelStageDefaults(config.workflowRuntime.productionStateDirectory, diff);
      stageDefaults = mergeCustomStageDefaults(envStageDefaults, savedModelDefaults.stages, {
        isProviderAvailable: (provider) => !hasAnyLiveLlmClient || Boolean(clients[provider]),
        isStageAllowed: isModelStageAllowed
      });
      modelStages = buildModelStages(stageDefaults, config);
      workflow.updateStageDefaults(stageDefaults);
      return json(response, 200, {
        ok: true,
        mode: workflow.mode,
        result: {
          modelStages,
          hasCustomModelDefaults: Object.keys(savedModelDefaults.stages).length > 0,
          updatedAt: savedModelDefaults.updatedAt
        }
      });
    }
    if (request.method === "GET" && url.pathname === "/api/tasks") {
      const tasks = await durableTaskStore.listTasks({
        projectId: url.searchParams.get("projectId"),
        runId: url.searchParams.get("runId"),
        activeOnly: url.searchParams.get("active") === "1"
      });
      return json(response, 200, { ok: true, mode: workflow.mode, tasks, result: tasks });
    }
    const taskPath = /^\/api\/tasks\/([^/]+)$/u.exec(url.pathname);
    if (request.method === "GET" && taskPath) {
      const task = await durableTaskStore.getTask({
        projectId: url.searchParams.get("projectId"),
        runId: url.searchParams.get("runId"),
        taskId: decodeURIComponent(taskPath[1])
      });
      return json(response, 200, { ok: true, mode: workflow.mode, task, result: task });
    }
    if (request.method === "POST" && url.pathname === "/api/tasks/create") {
      const body = await readJson(request, { limit: 70 * 1024 * 1024 });
      const requestBytes = Buffer.byteLength(JSON.stringify(body), "utf8");
      const limit = taskRequestBodyLimit(body.kind);
      if (requestBytes > limit) throw new InputError("任务请求过大，请减少参考素材数量或尺寸");
      const created = await durableTaskManager.createTask({
        ...taskDefinitionForRequest(body),
        requestBytes
      });
      return json(response, 202, {
        ok: true,
        mode: workflow.mode,
        task: created.task,
        reused: created.reused,
        result: created
      });
    }
    const releasePath = /^\/api\/tasks\/([^/]+)\/release$/u.exec(url.pathname);
    if (request.method === "POST" && releasePath) {
      const body = await readJson(request);
      const task = await durableTaskManager.releaseTask({
        projectId: body.projectId,
        runId: body.runId,
        taskId: decodeURIComponent(releasePath[1])
      });
      let remoteCancel = null;
      const libTvCancelableKinds = ["shotVideo", "characterReferenceImages", "locationReferenceImages", "canvasShotImage", "canvasPanorama", "canvasCameraImage", "tailDenoise"];
      if (body.requestRemoteCancel === true
        && libTvCancelableKinds.includes(task?.kind)
        && task?.progress?.libTvProjectId) {
        const remoteTaskId = String(task.progress.remoteTaskId || "").trim();
        const targetId = String(task.targetArtifactIds?.[0] || "");
        const shotMatch = task.kind === "shotVideo" ? /^shotVideo:[^:]+:(.+)$/u.exec(targetId) : null;
        const shotId = shotMatch ? shotMatch[1] : "";
        if (remoteTaskId || (task.kind === "shotVideo" && task.progress.progressStage !== "uploading" && shotId)) {
          try {
            remoteCancel = await cancelLibTvTask(task.progress.libTvProjectId, remoteTaskId, {
              localTaskId: task.taskId,
              shotId
            });
          } catch (error) {
            remoteCancel = { requested: true, ok: false, error: String(error?.message || "远端取消请求未确认").slice(0, 200) };
          }
        }
      }
      return json(response, 200, { ok: true, mode: workflow.mode, task, result: task, ...(remoteCancel ? { remoteCancel } : {}) });
    }
    const controlPath = /^\/api\/tasks\/([^/]+)\/control$/u.exec(url.pathname);
    if (request.method === "POST" && controlPath) {
      const body = await readJson(request);
      const task = await durableTaskManager.controlTask({
        projectId: body.projectId,
        runId: body.runId,
        taskId: decodeURIComponent(controlPath[1]),
        action: body.action
      });
      return json(response, 200, { ok: true, mode: workflow.mode, task, result: task });
    }
    if (request.method === "POST" && url.pathname === "/api/generate-character-reference-images") {
      return streamCharacterReferenceImages(request, response);
    }
    if (request.method === "POST" && (url.pathname.startsWith("/api/production/") || url.pathname === "/api/production-runs/story")) {
      const body = await readJson(request, { limit: 70 * 1024 * 1024 });
      const result = await handleProductionStateRequest(url.pathname, body, request);
      return json(response, 200, { ok: true, mode: workflow.mode, result });
    }
    if (request.method === "POST"
      && [CAST_PROPOSAL_API_PATH, CAST_CONFIRMATION_API_PATH].includes(url.pathname)) {
      const body = await readJson(request);
      const outcome = handleCastApiRequest({
        enabled: config.fullStoryV2Pipeline.enabled,
        path: url.pathname,
        body,
        service: castOrchestration
      });
      return json(response, outcome.httpStatus, {
        ok: true,
        mode: workflow.mode,
        result: outcome.result
      });
    }
    if (request.method === "POST" && url.pathname === "/api/shot-video/synthesize-dialogue-audio") {
      const body = await readJson(request, { limit: 30 * 1024 * 1024 });
      const productionMedia = await resolveProductionMediaContext(body, { required: true });
      const authoritativeInput = resolveAuthoritativeShotVideoInput({
        planArtifactId: productionMedia.planArtifactId,
        planEntry: productionMedia.planEntry,
        currentShotId: body.shotId || body.shot?.shotId,
        promptOverride: body.promptOverride,
        requestedSchemaVersion: body.animationPromptSchemaVersion,
        selectedVariantId: body.selectedVariantId,
        requirePromptOverride: false
      });
      const fullStory = productionMedia.latestArtifacts?.[`fullStory:${authoritativeInput.planVariantId}`]?.content || null;
      const audio = await synthesizeShotDialogueAudio({
        shot: authoritativeInput.shot,
        fullStory,
        characterReferences: authoritativeInput.characterReferences,
        provider: body.provider,
        model: body.model,
        voice: body.voice,
        voiceBySpeaker: body.voiceBySpeaker,
        speed: body.speed,
        emotion: body.emotion,
        stylePrompt: body.stylePrompt,
        useCharacterVoiceClone: body.useCharacterVoiceClone !== false,
        linesOverride: body.linesOverride
      });
      return json(response, 200, {
        ok: true,
        mode: workflow.mode,
        audio,
        result: { audio },
        usage: null
      });
    }
    if (request.method === "POST" && url.pathname === "/api/shot-video-prompt/review") {
      const body = await readJson(request, { limit: 30 * 1024 * 1024 });
      const variantId = safeIdentifier(body.variantId, "variantId");
      const shotId = safeIdentifier(body.shotId, "shotId");
      const target = shotVideoRequestSetting(body);
      if (!isShotVideoGenerationModeSupported(target.provider, "all_reference")) {
        throw new InputError("新版单镜提示词需要受支持的全能参考视频模型");
      }
      const referenceImages = shotPromptReferenceImages(body.referenceImages);
      const referenceVideos = shotPromptReferenceVideos(body.referenceVideos);
      const referenceAudios = shotPromptReferenceAudios(body.referenceAudios, target);
      const context = body.productionContext || {};
      const projectId = safeIdentifier(context.projectId, "productionContext.projectId");
      const runId = safeIdentifier(context.runId, "productionContext.runId");
      const planArtifactId = `animationPlan:${variantId}`;
      const run = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
      const entry = requireCurrentArtifact(run, planArtifactId);
      assertCompatibleProductionContext(context, { projectId, runId, entry });
      assertSupportedAnimationPlan(entry.content);
      if (!isStoryboardPlan(entry.content)) throw new InputError("只有新版自主分镜支持单镜提示词终审");
      const shot = entry.content.shotPlan.find(s => s.shotId === shotId);
      if (!shot) throw new InputError("镜头不在当前分镜中");
      if (referenceImages.some(i => i.cameraBeat !== undefined && (i.role !== "view" || !beatForCamera(shot, i.cameraBeat)))) {
        throw new InputError("机位图的时间段与当前分镜不符。");
      }
      assertPromptAudiosMatchShot(referenceAudios, shot);
      const styleBible = isStoryEntryRun(run) ? trustedStoryEntryContext(run).storySource.styleBible : undefined;
      const hasReferences = referenceImages.length > 0 || referenceVideos.length > 0 || referenceAudios.length > 0;
      const trustedInput = {
        plan: structuredClone(entry.content),
        shotId,
        planDigest: entry.lineage.contentDigest,
        draftPrompt: body.draftPrompt,
        ...(styleBible ? { styleBible } : {}),
        ...(referenceImages.length ? { referenceImages } : {}),
        ...(referenceVideos.length ? { referenceVideos } : {}),
        ...(referenceAudios.length ? { referenceAudios } : {}),
        ...(hasReferences ? { referenceImagesDigest: await promptReferencesDigest(referenceImages, referenceVideos, referenceAudios) } : {}),
        target: shotPromptTarget(target),
        modelOverrides: body.modelOverrides
      };
      const { result, usage } = await runWithRequestAbort(request, response, () =>
        runWithUsageAccounting(
          () => animationPromptCapture.run({ route: "shotVideoPromptReview", variantId, provider: "" }, () => workflow.reviewShotVideoPrompt(trustedInput)),
          { prices: config.modelPrices }
        )
      );
      return json(response, 200, { ok: true, mode: workflow.mode, result, usage });
    }
    if (url.pathname === "/api/director-agent/plan/series") {
      if (request.method === "GET") return json(response, 200, { ok: true, ...directorPlanLibrary.seriesInfo() });
      if (request.method === "POST") {
        const body = await readJson(request);
        return json(response, 200, { ok: true, name: directorPlanLibrary.addSeries(body.name) });
      }
    }
    if (url.pathname === "/api/director-agent/plan/series/profile" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.setProfile(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/series/style-bible" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.setStyleBible(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/engines" && request.method === "GET") {
      const series = planSeries(url.searchParams.get("series") || "默认系列");
      const includeArchived = url.searchParams.get("includeArchived") === "1";
      const engines = directorPlanLibrary.storyEngines(series, { includeArchived });
      return json(response, 200, { ok: true, series, engines });
    }
    if (url.pathname === "/api/director-agent/plan/engines/save" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.saveStoryEngine(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/engines/status" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.setStoryEngineStatus(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/engines/delete" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.deleteStoryEngine(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/engines/restore-seeds" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.restoreSeedStoryEngines() });
    }
    if (url.pathname === "/api/director-agent/plan/library/items" && request.method === "GET") {
      const series = planSeries(url.searchParams.get("series"));
      const items = directorPlanLibrary.items(series, url.searchParams.get("includeArchived") === "1", {
        withImage: url.searchParams.get("withImage") === "1",
        withAudio: url.searchParams.get("withAudio") === "1"
      });
      return json(response, 200, { ok: true, series, items });
    }
    if (url.pathname === "/api/director-agent/plan/library/save" && request.method === "POST") {
      return json(response, 200, { ok: true, ...await directorPlanLibrary.save(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/library/delete" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.delete(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/library/restore" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.restore(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/library/meme-used" && request.method === "POST") {
      return json(response, 200, { ok: true, ...directorPlanLibrary.recordMemeUse(await readJson(request)) });
    }
    if (url.pathname === "/api/director-agent/plan/library/accept" && request.method === "POST") {
      const body = await readJson(request);
      return json(response, 200, { ok: true, ...directorPlanLibrary.accept(body.ticket, body.dataUrl) });
    }
    if (url.pathname.startsWith("/api/director-agent/plan/library/audio/") && request.method === "GET") {
      const audio = directorPlanLibrary.audio(planSeries(url.searchParams.get("series")), url.pathname.split("/").at(-1));
      if (!audio) return json(response, 404, { ok: false, error: "未找到这版参考音色" });
      const size = audio.bytes.length;
      const header = request.headers.range;
      const range = header === undefined ? null : parseStaticRange(header, size) || false;
      const headers = { "Content-Type": audio.mime, "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=86400, immutable" };
      if (range === false) {
        response.writeHead(416, { ...headers, "Content-Range": `bytes */${size}`, "Content-Length": 0 });
        return response.end();
      }
      const bytes = range ? audio.bytes.subarray(range.start, range.end + 1) : audio.bytes;
      if (range) headers["Content-Range"] = `bytes ${range.start}-${range.end}/${size}`;
      response.writeHead(range ? 206 : 200, { ...headers, "Content-Length": bytes.length });
      return response.end(bytes);
    }
    if (url.pathname.startsWith("/api/director-agent/plan/library/image/") && request.method === "GET") {
      const pic = directorPlanLibrary.picture(planSeries(url.searchParams.get("series")), url.pathname.split("/").at(-1));
      if (!pic) return json(response, 404, { ok: false, error: "未找到这版资料图片" });
      response.writeHead(200, { "Content-Type": pic.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400, immutable" });
      return response.end(pic.bytes);
    }
    if (url.pathname.startsWith("/api/director-agent/plan/sessions/media/") && request.method === "GET") {
      const hash = decodeURIComponent(url.pathname.slice("/api/director-agent/plan/sessions/media/".length));
      const media = directorPlanSessionStore.media(hash);
      if (!media) return json(response, 404, { ok: false, error: "未找到该会话参考图" });
      response.writeHead(200, { "Content-Type": media.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400, immutable" });
      return response.end(media.bytes);
    }
    if (url.pathname === "/api/director-agent/plan/sessions") {
      if (request.method === "GET") {
        const result = directorPlanSessionStore.list({
          series: url.searchParams.get("series") || undefined,
          allSeries: url.searchParams.get("all") === "1",
          q: url.searchParams.get("q") || "",
          runId: url.searchParams.get("runId") || "",
          storyDigest: url.searchParams.get("storyDigest") || "",
          limit: url.searchParams.get("limit") || 80
        });
        return json(response, 200, { ok: true, ...result });
      }
      if (request.method === "POST") {
        return json(response, 200, { ok: true, ...directorPlanSessionStore.save(await readJson(request)) });
      }
    }
    if (url.pathname.startsWith("/api/director-agent/plan/sessions/")) {
      const rest = url.pathname.slice("/api/director-agent/plan/sessions/".length);
      if (rest.endsWith("/clone") && request.method === "POST") {
        const sessionId = decodeURIComponent(rest.slice(0, -"/clone".length));
        const body = await readJson(request);
        const cloned = directorPlanSessionStore.clone(sessionId, { titleSuffix: body?.titleSuffix });
        if (!cloned) return json(response, 404, { ok: false, error: "未找到要复制的历史规划" });
        return json(response, 200, { ok: true, ...cloned });
      }
      if (!rest.includes("/")) {
        const sessionId = decodeURIComponent(rest);
        if (request.method === "GET") {
          const found = directorPlanSessionStore.get(sessionId);
          if (!found) return json(response, 404, { ok: false, error: "未找到这条历史规划" });
          return json(response, 200, { ok: true, ...found });
        }
        if (request.method === "PATCH") {
          const updated = directorPlanSessionStore.patch(sessionId, await readJson(request));
          if (!updated) return json(response, 404, { ok: false, error: "未找到要更新的历史规划" });
          return json(response, 200, { ok: true, ...updated });
        }
        if (request.method === "DELETE") {
          return json(response, 200, { ok: true, ...directorPlanSessionStore.delete(sessionId) });
        }
      }
    }
    if (url.pathname === "/api/director-agent/plan/videos" && ["POST", "DELETE"].includes(request.method)) {
      const ref = request.headers["x-director-plan-video"];
      await directorPlanSessions.use(request.headers["x-director-plan-session"], async session => {
        if (request.method === "DELETE") return session.release(ref);
        await withDirectorPlanUpload(request, async (body, originals) => {
          const plannerStage = workflow.resolveStage("storyPlanner", body);
          const allowsGeminiVideo = plannerStage.provider === "Gemini"
            || (plannerStage.provider === DIRECTOR_V7_PROVIDER && plannerStage.model === DIRECTOR_V7_HYBRID_MODEL && Boolean(clients.Gemini));
          if (originals.size !== 1 || !allowsGeminiVideo) {
            throw new InputError("请选择 Gemini 并逐个添加故事规划视频");
          }
          await session.upload(ref, originals.values().next().value);
        });
      });
      return json(response, 200, { ok: true });
    }
    if (request.method === "POST" && ["/api/director-agent/plan/turn", "/api/director-agent/plan/draft", "/api/director-agent/plan/engines/extract"].includes(url.pathname)
        && request.headers["x-director-plan-session"]) {
      const input = await readJson(request);
      if (!Array.isArray(input?.media)) throw new InputError("缺少故事规划附件清单");
      const { result, usage } = await runWithRequestAbort(request, response, () =>
        directorPlanSessions.use(request.headers["x-director-plan-session"], session => {
          const { body, originals } = session.resolve(input);
          return runWithUsageAccounting(() => routes[url.pathname](body, { originalVideos: originals, planSession: session }),
            { prices: config.modelPrices });
        })
      );
      return json(response, 200, { ok: true, mode: workflow.mode, result, usage });
    }
    if (request.method === "POST" && ["/api/director-agent/plan/turn", "/api/director-agent/plan/draft", "/api/director-agent/plan/engines/extract"].includes(url.pathname)
        && /^multipart\/form-data(?:;|$)/i.test(request.headers["content-type"] || "")) {
      const { result, usage } = await withDirectorPlanUpload(request, (body, originalVideos) =>
        runWithRequestAbort(request, response, () =>
          runWithUsageAccounting(() => routes[url.pathname](body, { originalVideos }), { prices: config.modelPrices })
        ));
      return json(response, 200, { ok: true, mode: workflow.mode, result, usage });
    }
    if (request.method === "POST" && routes[url.pathname]) {
      const body = await readJson(request, {
        limit: url.pathname === "/api/generate-shot-video" ? 70 * 1024 * 1024 : undefined
      });
      const durable = await runLegacyDurableTask(url.pathname, body, request);
      if (durable) {
        return json(response, 200, {
          ok: true,
          mode: workflow.mode,
          result: durable.result,
          usage: durable.usage
        });
      }
      // 没有 Production Run 的旧测试/诊断调用保持原同步执行；浏览器主路径均由 Durable Task 接管。
      // 同步流式接口（如导演台对话/选题/成稿/查梗、导演助手）挂载客户端断连 AbortSignal，前端点停止时立即掐断上游 SSE。
      const { result, usage } = await runWithRequestAbort(request, response, () =>
        runWithUsageAccounting(
          () => routes[url.pathname](body, { request }),
          { prices: config.modelPrices }
        )
      );
      return json(response, 200, { ok: true, mode: workflow.mode, result, usage });
    }
    if (request.method === "GET" || request.method === "HEAD") return serveStatic(url.pathname, request, response, request.method === "HEAD");
    return json(response, 404, { ok: false, error: "接口不存在" });
  } catch (error) {
    if (error?.code === "CLIENT_REQUEST_ABORTED" || response.destroyed || response.writableEnded) {
      if (!response.writableEnded && !response.destroyed) response.end();
      return;
    }
    const publicError = error instanceof BrowserWorkspaceError
      ? new ProductionStateError(error.message, { code: error.code, httpStatus: error.httpStatus })
      : error;
    const serialized = serializeServerError(publicError, { attemptStore });
    if (serialized.log) console.error(serialized.log);
    // 失败前已经花掉的 token 照样如实回报，挂在信封上不进 body 的任何业务字段。
    const usage = readModelUsageFromError(error);
    return json(response, serialized.status, usage ? { ...serialized.body, usage } : serialized.body);
  }
});

server.requestTimeout = config.serverRequestTimeoutMs;

// 先独占绑定监听端口，再执行磁盘任务对账与孤立工作区清理：
// 防止另一个终端误起的重复进程（如残留 node --watch）在 EADDRINUSE 退出前先把在跑任务标为 TASK_INTERRUPTED。
await new Promise((resolve, reject) => {
  const onError = (error) => {
    server.off("listening", onListening);
    reject(error);
  };
  const onListening = () => {
    server.off("error", onError);
    resolve();
  };
  server.once("error", onError);
  server.once("listening", onListening);
  server.listen(config.port);
  if (!server.listening && server.listen?.mock) {
    server.off("error", onError);
    server.off("listening", onListening);
    resolve();
  }
});

try {
  const reconciledTasks = await durableTaskManager.reconcileInterruptedTasks();
  try {
    await resumeSubmittedDreaminaShotVideoTasks(reconciledTasks);
  } catch (error) {
    console.warn("部分已提交的即梦视频任务未能自动续接轮询：", error?.message || error);
  }
  // Startup only: requests await startupReady so none can slip between create/import and attach
  // while we remove owned Runs orphaned by a previous process exit at that boundary.
  try {
    await browserWorkspaceCleanup.reconcileOrphanedRuns({
      hasWorkspaceRunReference: async ({ projectId, runId, workspaceId }) => {
        let session;
        try { session = await browserWorkspaceStore.read(workspaceId); }
        catch (error) {
          if (error.code === "BROWSER_WORKSPACE_NOT_FOUND") return false;
          throw error;
        }
        return [session.run, ...session.pendingCleanup.map((item) => item.run)]
          .some((run) => run?.projectId === projectId && run?.runId === runId);
      }
    });
  } catch {
    console.warn("部分页面孤立数据暂未清理完成，下次启动将重试。");
  }
  async function sweepBrowserWorkspaces() {
    for (const sweep of [() => browserWorkspaceStore.sweepExpired(), () => browserWorkspaceCleanup.sweepPending()]) {
      try { await sweep(); }
      catch { console.warn("页面工作数据暂未清理完成，将自动重试。"); }
    }
  }
  await sweepBrowserWorkspaces();
  let browserWorkspaceSweepRunning = false;
  const browserWorkspaceSweep = setInterval(async () => {
    if (browserWorkspaceSweepRunning) return;
    browserWorkspaceSweepRunning = true;
    try { await sweepBrowserWorkspaces(); }
    finally { browserWorkspaceSweepRunning = false; }
  }, 5_000);
  browserWorkspaceSweep.unref();
  server.on("close", () => clearInterval(browserWorkspaceSweep));
  server.on("close", () => { void systemProxy.close(); });
} finally {
  resolveStartupReady();
}

console.log(`AI 短视频导演：http://localhost:${config.port}`);
console.log(`Build identity：gitCommit=${buildIdentity.gitCommit} buildId=${buildIdentity.buildId}`);
console.log(`Production Lineage 状态目录：${config.workflowRuntime.productionStateDirectory}`);
// 只报来源，永远不打印密钥本身。
console.log(`签名密钥来源：Grounding ${groundingKeyEntry.source} / 全局角色边界 ${characterBoundaryKeyEntry.source}`);
console.log(`局部纠错 Debug 目录：${partialRepairDebugWriter.outputRoot}`);
if (fullModelOutputLogWriter.enabled) {
  console.log(`Full Story 全量模型输出日志已开启：${fullModelOutputLogWriter.outputRoot}`);
}
if (animationModelOutputLogWriter.enabled) {
  console.log(`Animation Plan 全量模型输出日志已开启：${animationModelOutputLogWriter.outputRoot}`);
}
if (stageModelOutputLogRoot) {
  console.log(`工作流阶段全量模型输出日志已开启：${stageModelOutputLogRoot}`);
}
if (animationPromptCapture.enabled) {
  console.log(`动画 AI Prompt 抓取已开启：${animationPromptCapture.outputRoot}`);
}
if (!config.workflowRuntime.characterBoundarySignatureRequired) {
  console.log("全局角色边界签名：测试包模式（保留 sourceDigest / boundaryDigest 校验）");
}
console.log(`运行模式：${workflow.mode === "live" ? `${stageDefaults.analysis.provider} (${stageDefaults.analysis.model}) / 剧情 ${stageDefaults.fullStory.provider} ${stageDefaults.fullStory.model} / 动画 ${stageDefaults.animationPlan.provider} ${stageDefaults.animationPlan.model}` : "演示数据（配置 .env 后接入模型服务）"}`);
// Qwen、MiMo、Claude 与 Gemini 是流式，只判空闲、不设总时长；只有非流式的 DeepSeek 有总超时。
console.log(`生成请求超时：连续 ${Math.round(config.qwen.streamIdleTimeoutMs / 1000)} 秒无数据（Qwen）/ 连续 ${Math.round(config.mimo.streamIdleTimeoutMs / 1000)} 秒无数据（MiMo）/ 总时长 ${Math.round(config.deepseek.requestTimeoutMs / 60000)} 分钟（DeepSeek）/ 连续 ${Math.round(config.claude.streamIdleTimeoutMs / 1000)} 秒无数据（Claude）/ 连续 ${Math.round(config.gemini.streamIdleTimeoutMs / 1000)} 秒无数据（Gemini）`);

function buildStageDefaults(config, { mimoClient = null, qwenClient = null } = {}) {
  const provider = resolveDefaultLlmProvider(config);
  // 按阶段换成别家时，上限取那一家自己的阶段配置，不沿用默认供应商这一档（src/stage-token-caps.js）。
  // 同一张阶段表给每家各算一次，只取上限；模型名等其余字段仍只用默认供应商那份。
  return withStoryPlannerDefault(withDirectorAgentDefault(withReferenceRewriteDefault(withProviderTokenCaps(stageDefaultsFor(provider, config), {
    Qwen: stageDefaultsFor("Qwen", config),
    MiMo: stageDefaultsFor("MiMo", config),
    DeepSeek: stageDefaultsFor("DeepSeek", config),
    Claude: stageDefaultsFor("Claude", config),
    Gemini: stageDefaultsFor("Gemini", config),
    DirectorV7: {
      storyPlanner: { maxCompletionTokens: config.directorV7.maxCompletionTokens },
      storyPlannerReview: { maxCompletionTokens: config.directorV7.maxCompletionTokens }
    }
  }), provider, config), provider, config), provider, config);
}

function stageDefaultsFor(provider, config) {
  const source = config[provider.toLowerCase()];
  const geminiStage = (stage) => (provider === "Gemini" ? source?.stages?.[stage] : null);
  const pickModel = (stage, fallbackModel) => geminiStage(stage)?.model || fallbackModel;
  const pickExtra = (stage) => {
    const level = geminiStage(stage)?.thinkingLevel;
    return level ? { thinkingLevel: level } : {};
  };
  return {
    analysis: stageSetting(provider, pickModel("analysis", source.analysisModel || source.videoModel || source.model), source.analysisMaxCompletionTokens || source.maxCompletionTokens, pickExtra("analysis")),
    reconstruction: stageSetting(provider, pickModel("reconstruction", source.reconstructionModel || source.videoModel || source.model), source.reconstructionMaxCompletionTokens || source.maxCompletionTokens, pickExtra("reconstruction")),
    brief: stageSetting(provider, pickModel("brief", source.briefModel || source.model), source.briefMaxCompletionTokens || source.maxCompletionTokens, pickExtra("brief")),
    visualGuardrails: stageSetting(provider, pickModel("visualGuardrails", source.visualModel || source.videoModel || source.model), source.visualMaxCompletionTokens || source.maxCompletionTokens, pickExtra("visualGuardrails")),
    variants: stageSetting(provider, pickModel("variants", source.variantsModel || source.model), source.variantsMaxCompletionTokens || source.maxCompletionTokens, pickExtra("variants")),
    // 候选对照评审沿用候选阶段的 provider/model，也就是**写这些候选的那个模型**。
    // 自己批自己会偏松——§2.13 在剧情体检上实测过同一现象（同一份剧情自评
    // 「AI 可执行性 8.0 / 物理可信度 8.0」，外部模型读同一份给 6.8 / 6.8）。
    // 这里如实记下这个已知偏差，不靠静默换一家掩盖：它是纯文本阶段，
    // 需要外部视角时按阶段 override 换 provider 即可。
    // **必须单独放宽 token 预算**（2026-09-12）：这一档现在是 4 个候选 × 11 个维度
    // 加逐候选的建议与批次块，输出体量远超其它文本阶段。全局默认 16384 实测
    // 在只有 2 个占位候选时就烧掉 3.4k–4.0k，真候选很容易撞上限——表现是
    // finish=length、JSON 不完整、整份报告作废（与 §2.10 记过的截断同型代价）。
    // 只动这一个阶段，不碰全局默认（原分镜终审单独放宽 requestTimeoutMs 也是这个做法，该阶段已删除）。
    storyCandidateReview: stageSetting(
      provider,
      pickModel("storyCandidateReview", source.variantsModel || source.model),
      Math.max(Number(source.variantsMaxCompletionTokens || source.maxCompletionTokens) || 0, 32768),
      pickExtra("storyCandidateReview")
    ),
    // 命题定向修订沿用候选阶段的 provider/model，与对照评审同规格。
    storyCandidateRevision: stageSetting(provider, pickModel("storyCandidateRevision", source.variantsModel || source.model), source.variantsMaxCompletionTokens || source.maxCompletionTokens, pickExtra("storyCandidateRevision")),
    fullStory: stageSetting(provider, pickModel("fullStory", source.storyModel || source.model), source.storyMaxCompletionTokens || source.maxCompletionTokens, pickExtra("fullStory")),
    animationPlan: stageSetting(provider, pickModel("animationPlan", source.animationModel || source.storyModel || source.model), source.animationMaxCompletionTokens || source.maxCompletionTokens, pickExtra("animationPlan")),
    storyboardEditorial: stageSetting(provider, pickModel("storyboardEditorial", source.animationModel || source.storyModel || source.model), source.animationMaxCompletionTokens || source.maxCompletionTokens, pickExtra("storyboardEditorial")),
    shotVideoPrompt: stageSetting(provider, pickModel("shotVideoPrompt", source.animationModel || source.storyModel || source.model), source.animationMaxCompletionTokens || source.maxCompletionTokens, pickExtra("shotVideoPrompt")),
    shotVideoPromptReview: stageSetting(provider, pickModel("shotVideoPromptReview", source.animationModel || source.storyModel || source.model), source.animationMaxCompletionTokens || source.maxCompletionTokens, pickExtra("shotVideoPromptReview")),
    characterReference: stageSetting(provider, pickModel("characterReference", source.characterReferenceModel || source.videoModel || source.model), source.characterReferenceMaxCompletionTokens || source.maxCompletionTokens, pickExtra("characterReference")),
    // 剧情体检沿用剧情阶段的 provider。它是纯文本阶段（不在 requiresMediaModel 里），
    // 用户随时可以按阶段 override 换成别家。
    //
    // 本来想默认换一个模型——写剧情的模型给自己批改作业会偏松（实测同一份剧情，
    // 作者模型自评「AI 可执行性 8.0 / 物理可信度 8.0」，外部模型读同一份给 6.8 / 6.8）。
    // 但把三家放在同一批 10 份剧情上实测之后，现有备选没有一个能胜任：
    //   Qwen  qwen3.7-max   10/10 成功，标出 13/91 处声明未兑现、26 条硬伤
    //   MiMo  mimo-v2.5-pro  7/10 成功，只标出 2/62 处、4 条硬伤——太松，且有一次输出本身不合 schema
    //   DeepSeek v4-flash    5/10 成功，反复产不出严格 JSON；v4-pro 连接中断
    // 一个查不出问题的评审比偏松的评审更没用，稳定性也是硬要求（输出必须过递归 strict schema）。
    // 所以先用能干活的那个，**并如实记下它自评偏松这个已知偏差**——
    // 换更合适的评审模型是后续的事，不靠静默降级掩盖。
    // 剧情体检是两次调用（编辑诊断 + 承诺核对），实测各 12k–23k token，
    // 所以与候选对照评审同规格把上限抬到 ≥32768，只动这一个阶段、不碰全局默认。
    // **不动 requestTimeoutMs**：实测单次 70–139 秒，全局 900000 有足够余量。
    storyQualityReview: stageSetting(
      provider,
      pickModel("storyQualityReview", source.storyModel || source.model),
      Math.max(Number(source.storyMaxCompletionTokens || source.maxCompletionTokens) || 0, 32768),
      pickExtra("storyQualityReview")
    ),
    // 按问题修改沿用剧情 provider，token 上限与体检同规格：输出本身不长（实测单次 20–70 秒），
    // 但思考段可能很长，截断会让整份修改作废。
    storyQualityRepair: stageSetting(
      provider,
      pickModel("storyQualityRepair", source.storyModel || source.model),
      Math.max(Number(source.storyMaxCompletionTokens || source.maxCompletionTokens) || 0, 32768),
      pickExtra("storyQualityRepair")
    ),
    // 一句话修改（2026-10-11）：沿用默认文本模型，不改思考设置。输出只有几处替换，
    // 但开思考的模型推理段可能很长，与按问题修改同规格把上限抬到 ≥32768，截断会让整份修改稿作废。
    oneSentenceEdit: stageSetting(
      provider,
      pickModel("oneSentenceEdit", source.model),
      Math.max(Number(source.maxCompletionTokens) || 0, 32768),
      pickExtra("oneSentenceEdit")
    ),
    // 导演助手（2026-10-09）：沿用默认文本模型。输出只有一个动作编号加一两句话，
    // 调用时一律关闭思考（src/thinking-override.js），8192 足够。
    directorAgent: stageSetting(provider, source.model, 8192),
    // 故事规划助手（2026-11-29）：渐进规划与完整故事成稿，保留模型思考能力，上限抬到 ≥32768。
    storyPlanner: stageSetting(
      provider,
      pickModel("storyPlanner", source.model),
      Math.max(Number(source.maxCompletionTokens) || 0, 32768),
      pickExtra("storyPlanner")
    ),
    // 剧情终审精修（2026-12-09）：默认与故事规划初稿同级强模型，支持在模型设置中独立覆盖。
    storyPlannerReview: stageSetting(
      provider,
      pickModel("storyPlannerReview", source.model),
      Math.max(Number(source.maxCompletionTokens) || 0, 32768),
      pickExtra("storyPlannerReview")
    ),
    // 参考片仿写（2026-10-24）：这里只为了让每家各算一份上限（Claude 128000、MiMo 131072）；
    // 非 Gemini 默认路由下固定成 Claude Opus 5.5 xhigh；DEFAULT_LLM_PROVIDER=Gemini 时按规划用 Gemini 4 Argon High。
    referenceRewrite: stageSetting(provider, pickModel("referenceRewrite", source.model), source.maxCompletionTokens, pickExtra("referenceRewrite"))
  };
}

// 参考片仿写的默认设置：非 Gemini 默认路由下固定为 Claude Opus 5.5 xhigh；
// 当 DEFAULT_LLM_PROVIDER=Gemini 且 Gemini 已配置时，使用 Gemini 4 Argon High（用户确认）。
function withReferenceRewriteDefault(defaults, defaultProvider = "", config = {}) {
  const current = defaults[REFERENCE_REWRITE_STAGE] || {};
  if (defaultProvider === "Gemini" && config.gemini?.enabled) {
    return defaults;
  }
  const capByProvider = current.maxCompletionTokensByProvider || {};
  return {
    ...defaults,
    [REFERENCE_REWRITE_STAGE]: {
      ...current,
      provider: REFERENCE_REWRITE_DEFAULT_SETTING.provider,
      model: REFERENCE_REWRITE_DEFAULT_SETTING.model,
      effort: REFERENCE_REWRITE_DEFAULT_SETTING.effort,
      maxCompletionTokens: capByProvider[REFERENCE_REWRITE_DEFAULT_SETTING.provider] ?? current.maxCompletionTokens
    }
  };
}

// 故事规划（storyPlanner）开箱默认：配置 Gemini 时默认启用 DirectorV7 极速混合直出管线（一次直出 2 条选题，无 6 进 2 盲评）。
function withStoryPlannerDefault(defaults, defaultProvider = "", config = {}) {
  if (defaultProvider !== "Gemini" || !config.gemini?.enabled || !config.directorV7?.enabled) {
    return defaults;
  }
  const current = defaults.storyPlanner || {};
  const capByProvider = current.maxCompletionTokensByProvider || {};
  const model = config.directorV7.model || DIRECTOR_V7_HYBRID_MODEL;
  const { thinkingLevel: _ignored, ...rest } = current;
  return {
    ...defaults,
    storyPlanner: {
      ...rest,
      provider: DIRECTOR_V7_PROVIDER,
      model,
      maxCompletionTokens: capByProvider[DIRECTOR_V7_PROVIDER] ?? config.directorV7.maxCompletionTokens ?? current.maxCompletionTokens
    }
  };
}

// 导演助手要求强制关闭思考，Gemini 4 暂不支持；当默认供应商为 Gemini 时回落到已配置的可关闭思考供应商。
function withDirectorAgentDefault(defaults, defaultProvider = "", config = {}) {
  if (defaultProvider !== "Gemini") return defaults;
  const fallbackProvider = config.mimo?.enabled
    ? "MiMo"
    : config.qwen?.enabled
      ? "Qwen"
      : config.deepseek?.enabled
        ? "DeepSeek"
        : "MiMo";
  const fallbackModel = config[fallbackProvider.toLowerCase()]?.model || "";
  const current = defaults.directorAgent || {};
  const capByProvider = current.maxCompletionTokensByProvider || {};
  return {
    ...defaults,
    directorAgent: {
      ...current,
      provider: fallbackProvider,
      model: fallbackModel,
      maxCompletionTokens: capByProvider[fallbackProvider] ?? current.maxCompletionTokens
    }
  };
}

function buildModelStages(stageDefaults, config) {
  const shotVideo = shotVideoDefaultSetting();
  return {
    ...stageDefaults,
    imageGeneration: stageSetting(defaultImageProvider, defaultImageModel, null),
    shotVideo: stageSetting(shotVideo.provider, shotVideo.model, null)
  };
}

function modelOverrideFor(body = {}, stage) {
  const value = body.modelOverrides?.[stage] || {};
  return typeof value === "object" ? String(value.model || "").trim() : "";
}

// 镜头视频的分辨率（2026-10-10）：在建任务之前校验，不合法就 400、不建任务、不调供应商。
// 只知道供应商配置文件路径时默认值要等生成时读到文件才知道，由生成器再核对一次。
function shotVideoRequestResolution(input = {}, setting = {}) {
  const configPath = String(input.configPath || "").trim()
    || (setting.provider ? shotVideoRuntimeConfig(setting.provider, process.env, setting.model).configPath : "");
  return resolveShotVideoRequestResolution({
    directSpec: setting.directSpec,
    provider: setting.provider,
    model: setting.model,
    input,
    configPath,
    createError: (message, details) => new ProductionStateError(message, details)
  });
}

// 任务的模型快照：创建时的供应商、模型，以及这次会用的分辨率（选了的，或已知的默认值）。
function shotVideoModelSnapshot(setting, resolution, aspectRatio) {
  return {
    shotVideo: {
      provider: setting.provider,
      model: setting.model,
      ...(setting.directSpec && aspectRatio ? {aspectRatio} : {}),
      ...(resolution?.value ? { resolution: resolution.value } : {})
    }
  };
}

function shotVideoRequestSetting(body = {}) {
  const rawOverride = body.modelOverrides?.shotVideo;
  if (rawOverride !== undefined && (!rawOverride || typeof rawOverride !== "object" || Array.isArray(rawOverride))) {
    throw new ShotVideoConfigError("镜头视频模型覆盖必须同时包含 provider 和 model。");
  }
  const overrideProvider = String(rawOverride?.provider || "").trim();
  const overrideModel = String(rawOverride?.model || "").trim();
  if (rawOverride !== undefined && (!overrideProvider || !overrideModel)) {
    throw new ShotVideoConfigError("镜头视频模型覆盖必须同时包含 provider 和 model。");
  }

  const requestedProvider = overrideProvider || String(body.videoProvider || "").trim();
  const requestedModel = overrideModel || String(body.videoModel || "").trim();
  const normalizedProvider = normalizeShotVideoProvider(requestedProvider);
  if (requestedProvider && !normalizedProvider) {
    throw new ShotVideoConfigError(`不支持镜头视频供应商“${requestedProvider}”：只支持 ${SHOT_VIDEO_PROVIDER_NAMES_TEXT}（可灵与自定义 VideoHTTP 已于 2026-10-11 删除）。`);
  }
  // 原来「只给 configPath、不给供应商」会走按配置文件推断的通用 worker 路由（只服务自定义 VideoHTTP），
  // 已随 VideoHTTP 删除。这里明确拒绝，不悄悄改用默认供应商去读那份配置文件。
  if (String(body.configPath || "").trim() && !requestedProvider) {
    throw new ShotVideoConfigError(`指定供应商配置文件（configPath）时必须同时指定镜头视频供应商（${SHOT_VIDEO_PROVIDER_NAMES_TEXT}）。`);
  }

  const setting = resolveShotVideoSetting({
    provider: requestedProvider,
    model: requestedModel
  });
  if (!SHOT_VIDEO_PROVIDERS.includes(setting.provider)) {
    throw new ShotVideoConfigError(`不支持镜头视频供应商“${setting.provider || requestedProvider}”：只支持 ${SHOT_VIDEO_PROVIDER_NAMES_TEXT}。`);
  }
  const directSpec = directRequestSpecs.get(body);
  if (directSpec) setting.directSpec = directSpec;
  if (!isShotVideoModelAllowed(setting.provider, setting.model, directSpec)) {
    throw new ShotVideoConfigError(`${setting.provider} 不支持镜头视频模型“${setting.model}”。`);
  }
  return setting;
}

// requestTimeoutMs 恒为 null：原来只有已删除的静态帧编译器、分镜终审与定向修订三个阶段单独放宽过它。
// 字段保留，workflow 读 override.requestTimeoutMs 的通路不变。
function stageSetting(provider, model, maxCompletionTokens, extra = {}) {
  const tokenNumber = maxCompletionTokens === null || maxCompletionTokens === undefined || maxCompletionTokens === ""
    ? null
    : Number(maxCompletionTokens);
  const thinkingLevel = String(extra?.thinkingLevel || "").trim().toLowerCase();
  return {
    provider,
    model,
    maxCompletionTokens: Number.isFinite(tokenNumber) ? Math.round(tokenNumber) : null,
    requestTimeoutMs: null,
    ...(thinkingLevel ? { thinkingLevel } : {})
  };
}

async function healthByProvider(clients, config, localAccountAccess = false) {
  const entries = await Promise.all(Object.entries({
    MiMo: { client: clients.MiMo, model: config.mimo.model, media: mediaSettingsForProvider("MiMo", config) },
    Qwen: { client: clients.Qwen, model: config.qwen.model, media: mediaSettingsForProvider("Qwen", config) },
    DeepSeek: { client: clients.DeepSeek, model: config.deepseek.model, media: mediaSettingsForProvider("DeepSeek", config) },
    Gemini: { client: clients.Gemini, model: config.gemini.model, media: mediaSettingsForProvider("Gemini", config) },
    Claude: { client: clients.Claude, model: config.claude.model, media: mediaSettingsForProvider("Claude", config) },
    DirectorV7: { client: clients.DirectorV7, model: config.directorV7.model, media: mediaSettingsForProvider("DirectorV7", config) }
  }).map(async ([provider, value]) => {
    const health = value.client
      ? await value.client.checkHealth(value.model)
      : { reachable: false, modelAvailable: false, status: 0 };
    return [provider, {
      configured: Boolean(value.client),
      defaultModel: value.model,
      ...value.media,
      reachable: health.reachable,
      modelAvailable: health.modelAvailable,
      status: health.status,
      modelIds: Array.isArray(health.modelIds) ? health.modelIds : []
    }];
  }));
  const videoCatalog = shotVideoProviderCatalog();
  if (localAccountAccess) {
    try {
      const account = await canvasAccountStatus();
      if (account.provider === "Lovart") {
        const info = account.lovartCatalog || {connected:false};
        Object.assign(videoCatalog.Lovart, info, {version:account.version, configured:!!account.generationAuthorized, reachable:info.connected, modelAvailable:info.connected});
      }
      if (account.provider === "Dreamina") {
        const info = account.dreaminaCatalog || {connected:false};
        Object.assign(videoCatalog.Dreamina, info, {version:account.version, configured:!!account.generationAuthorized, reachable:info.connected, modelAvailable:info.connected});
      }
      const catalog = account.catalog || {connected:false,images:[],videos:[]};
      Object.assign(videoCatalog.LibTV, catalog, { configured: catalog.connected, reachable: catalog.connected, modelAvailable: catalog.connected });
    } catch (error) { videoCatalog.LibTV.reason = error.message; }
  }
  if (videoCatalog.MetaAI.configured) {
    try {
      await metaVideoStatus();
      Object.assign(videoCatalog.MetaAI, { reachable: true, status: 200 });
    } catch (error) {
      videoCatalog.MetaAI.reason = error.message;
    }
  }
  if (videoCatalog.GeminiOmni.configured) {
    const geminiOmniRuntime = shotVideoRuntimeConfig("GeminiOmni");
    try {
      const probeUrl = `${new URL(geminiOmniRuntime.endpoint).origin}/v1beta/models/${encodeURIComponent(geminiOmniRuntime.model)}`;
      const probeResponse = await fetch(probeUrl, {
        headers: { "x-goog-api-key": geminiOmniRuntime.apiKey },
        signal: AbortSignal.timeout(5000),
        redirect: "error"
      });
      await probeResponse.arrayBuffer().catch(() => {});
      Object.assign(videoCatalog.GeminiOmni, {
        reachable: probeResponse.ok,
        modelAvailable: probeResponse.ok,
        status: probeResponse.status
      });
    } catch {
      Object.assign(videoCatalog.GeminiOmni, {
        reachable: false,
        modelAvailable: false,
        status: 0
      });
    }
  }
  if (videoCatalog.Veo.configured) {
    try {
      await resolveVertexAccessToken(shotVideoRuntimeConfig("Veo"));
      Object.assign(videoCatalog.Veo, { reachable: true, status: 200 });
    } catch (error) {
      const statusMatch = /^HTTP\s+(\d{3})\b/u.exec(String(error?.message || ""));
      Object.assign(videoCatalog.Veo, {
        reachable: false,
        status: Number(error?.httpStatus) || (statusMatch ? Number(statusMatch[1]) : 0),
        reason: error?.message || "Vertex AI 凭据校验失败"
      });
    }
  }
  const [jimengHealth, geminiImageHealth] = await Promise.all([
    jimengClient ? jimengClient.checkHealth(config.jimeng.model) : { reachable: false, modelAvailable: false, status: 0, modelIds: [] },
    geminiImageClient ? geminiImageClient.checkHealth(config.geminiImage.model) : { reachable: false, modelAvailable: false, status: 0, modelIds: [] }
  ]);
  return {
    ...Object.fromEntries(entries),
    LocalFlux: {...await localFluxClient.checkHealth(), defaultModel:LOCAL_FLUX_MODEL, modelIds:[LOCAL_FLUX_MODEL], maxImages:4, roleImageSize:"768x1024"},
    Jimeng: {
      configured: config.jimeng.enabled,
      roleImageSize: config.jimeng.size,
      maxImages: config.jimeng.maxImages,
      defaultModel: config.jimeng.model,
      reachable: Boolean(jimengHealth.reachable),
      modelAvailable: Boolean(jimengHealth.modelAvailable),
      status: Number(jimengHealth.status) || 0,
      modelIds: Array.isArray(jimengHealth.modelIds) ? jimengHealth.modelIds : []
    },
    GeminiImage: {
      configured: config.geminiImage.enabled,
      imageSize: config.geminiImage.imageSize,
      maxImages: config.geminiImage.maxImages,
      defaultModel: config.geminiImage.model,
      reachable: Boolean(geminiImageHealth.reachable),
      modelAvailable: Boolean(geminiImageHealth.modelAvailable),
      status: Number(geminiImageHealth.status) || 0,
      modelIds: Array.isArray(geminiImageHealth.modelIds) ? geminiImageHealth.modelIds : []
    },
    ...videoCatalog
  };
}

async function healthByStage(clients, stageDefaults) {
  const cache = new Map();
  const entries = await Promise.all(Object.entries(stageDefaults).map(async ([stage, setting]) => {
    const key = `${setting.provider}:${setting.model}`;
    if (!cache.has(key)) {
      const client = clients[setting.provider];
      cache.set(key, client
        ? client.checkHealth(setting.model)
        : Promise.resolve({ reachable: false, modelAvailable: false, status: 0 }));
    }
    return [stage, compactHealth(await cache.get(key))];
  }));
  return Object.fromEntries(entries);
}

function compactHealth(health = {}) {
  return {
    reachable: Boolean(health.reachable),
    modelAvailable: Boolean(health.modelAvailable),
    status: Number(health.status) || 0
  };
}

function mediaSettingsForProvider(provider, config) {
  if (provider === "Gemini") return { mediaMode: config.gemini.mediaMode, nativeVideoMaxBytes: config.gemini.nativeVideoMaxBytes };
  if (provider === "DeepSeek" || provider === "Claude" || provider === "DirectorV7") {
    return {
      mediaMode: "text-only",
      nativeVideoMaxBytes: 0,
      videoFps: 0
    };
  }
  if (provider === "Qwen") {
    return {
      mediaMode: config.qwen.mediaMode,
      nativeVideoMaxBytes: config.qwen.nativeVideoMaxBytes,
      videoFps: config.qwen.videoFps
    };
  }
  return {
    mediaMode: config.mimo.mediaMode,
    nativeVideoMaxBytes: config.mimo.nativeVideoMaxBytes,
    videoFps: config.mimo.videoFps
  };
}

async function readJson(request, options = {}) {
  const chunks = [];
  let size = 0;
  const limit = Number(options.limit) || 32 * 1024 * 1024;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new InputError("请求过大，请减少参考素材数量或尺寸");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new InputError("请求 JSON 格式无效");
  }
  const route = request.url?.split("?")[0];
  const task = route === "/api/tasks/create";
  const input = (task ? body?.input : body) || {};
  const kind = task ? String(body?.kind || "").trim() : "";
  const video = route === "/api/generate-shot-video" || kind === "shotVideo";
  const image = route === "/api/generate-character-reference-images" || (task && ["characterReferenceImages","locationReferenceImages","canvasShotImage","tailDenoise","canvasPanorama","canvasCameraImage"].includes(kind));
  const stage = video ? "shotVideo" : "imageGeneration";
  const selected = request.headers[video ? "x-mimo-dreamina-video-model" : "x-mimo-dreamina-image-model"];
  if ((video || image) && input.accountVersion && selected) {
    if (!localLibTvRequest(request)) throw new ProductionStateError("请在本机使用即梦直连。",{httpStatus:403});
    const explicit = input.modelOverrides?.[stage];
    if (!/^[\w.:-]{1,160}$/.test(selected) || (explicit !== undefined && (explicit?.model !== selected || explicit.provider !== "Dreamina")) ||
        (video && ((input.videoProvider && input.videoProvider !== "Dreamina") || (input.videoModel && input.videoModel !== selected)))) {
      throw new InputError("即梦直连型号冲突，请重新选择模型。");
    }
    input.modelOverrides = {...input.modelOverrides,[stage]:{provider:"Dreamina",model:selected}};
  }
  let mediaProvider;
  if (video) {
    mediaProvider = input.modelOverrides?.shotVideo?.provider || input.videoProvider || shotVideoDefaultSetting().provider;
  } else if (image) {
    mediaProvider = input.modelOverrides?.imageGeneration?.provider || defaultImageProvider;
    if (input.accountVersion && !input.modelOverrides?.imageGeneration && !["Lovart","Dreamina"].includes(mediaProvider)) {
      throw new InputError("缺少画布账号对应的图片型号，请重新选择模型。");
    }
  }
  if (String(mediaProvider || "").trim().toLowerCase() === "lovart") {
    if (!localLibTvRequest(request)) throw new ProductionStateError("请在本机使用已授权的 Lovart 账号。", {httpStatus:403});
    await lovartConnection(input.accountVersion);
  }
  if (["dreamina", "jimengweb", "jimeng-web", "jimeng_web", "即梦官网"].includes(String(mediaProvider || "").trim().toLowerCase())) {
    if (!localLibTvRequest(request)) throw new ProductionStateError("请在本机使用已授权的即梦官网账号。", {httpStatus:403});
    const connection = await dreaminaConnection(input.accountVersion);
    if (connection.mode === "direct") {
      const model = input.modelOverrides?.[stage]?.model ?? (video ? input.videoModel : undefined);
      if (!model) throw new InputError("请明确选择即梦直连型号。");
      try {
        const catalog = await dreaminaPublicCatalogSpecs(connection);
        connection.assertCurrent();
        const spec = directModelSpec(catalog,video ? "video" : "image",model);
        directRequestSpecs.set(input,spec);
        if (video) input.resolution = directResolution(spec,input.resolution);
        else input.imageSize = directResolution(spec,input.imageSize);
      } catch (error) {
        if (error instanceof DreaminaError) throw new InputError(error.message);
        throw error;
      }
    } else if (selected) throw new InputError("请先激活即梦抖音扫码直连。");
  }
  if (kind === "shotVideoPrompt" || route === "/api/shot-video-prompt/review") {
    const target = input.modelOverrides?.shotVideo;
    const model = target?.model ?? input.videoModel;
    if ((target?.provider ?? input.videoProvider) === "Dreamina" && model && !isShotVideoModelAllowed("Dreamina",model)) {
      if (!localLibTvRequest(request)) throw new InputError("请在本机使用即梦直连。");
      try { directRequestSpecs.set(input,directModelSpec(await dreaminaPublicCatalogSpecs(),"video",model)); }
      catch (error) { if (error instanceof DreaminaError) throw new InputError(error.message); throw error; }
    }
  }
  if (String(mediaProvider || "").trim().toLowerCase() === "libtv" && !localLibTvRequest(request)) {
    throw new ProductionStateError("请在本机使用已授权的 LibTV 账户。", { code: "LIBTV_LOCAL_ONLY", httpStatus: 403 });
  }
  return body;
}

function taskRequestBodyLimit(kind) {
  return [
    "directorPipeline",
    "characterReferenceImages",
    "locationReferenceImages",
    "canvasShotImage",
    "characterReferenceRefine",
    "shotVideo"
  ].includes(String(kind || "").trim())
    ? 70 * 1024 * 1024
    : 32 * 1024 * 1024;
}

async function handleProductionStateRequest(pathname, body = {}, request = null) {
  if (pathname.startsWith("/api/production/canvas/timeline/")) {
    return timelineEditorService.request(pathname.slice("/api/production/canvas/timeline/".length), body);
  }
  if (pathname.startsWith("/api/production/canvas/")) return canvasStore.request(pathname.slice("/api/production/canvas/".length),body);
  if (pathname === "/api/production/run/start") {
    const workspace = body.workspaceId
      ? await browserWorkspaceStore.inspect(body.workspaceId, {
        expectedGeneration: requiredWorkspaceGeneration(body.workspaceGeneration),
        pageId: requiredWorkspacePageId(body.workspacePageId)
      })
      : null;
    if (workspace && (!workspace.source || workspace.source.digest !== body.metadata?.sourceVideoDigest)) {
      throw new ProductionStateError("当前参考视频尚未保存或已经更换，请重新选择视频。", {
        code: "BROWSER_WORKSPACE_SOURCE_MISMATCH", httpStatus: 409
      });
    }
    const run = await productionStateStore.createRun({
      projectId: body.projectId,
      metadata: {
        sourceVideo: {
          ...plainObject(body.metadata?.sourceVideo),
          ...(workspace?.source || {})
        },
        sourceVideoDigest: workspace?.source?.digest || String(body.metadata?.sourceVideoDigest || "").trim().toLowerCase(),
        creatorProfile: plainObject(body.metadata?.creatorProfile),
        transcript: String(body.metadata?.transcript || ""),
        ...(workspace ? { browserWorkspaceId: workspace.id } : {}),
        startedBy: "browser-workflow"
      }
    });
    if (workspace) await attachBrowserWorkspaceRun(workspace, run, body.workspacePageId);
    return run;
  }
  if (pathname === "/api/production/run/story/start" || pathname === "/api/production-runs/story") {
    return startStoryEntryRun(body);
  }
  if (pathname === "/api/production/story-entry/dialogue-check") {
    return storyEntryDialogueCheck(body);
  }
  if (pathname === "/api/production/shot-video/history") {
    return shotVideoHistory(body);
  }
  if (pathname === "/api/production/shot-video/restore") {
    return restoreShotVideo(body);
  }
  if (pathname === "/api/production/shot-video/adopt-upscaled") {
    return adoptUpscaledShotVideo(body);
  }
  if (pathname === "/api/production/shot-video/libtv-recover" || pathname === "/api/production/shot-video/lovart-recover" || pathname === "/api/production/shot-video/dreamina-recover") {
    const provider = pathname.endsWith("/lovart-recover") ? "Lovart" : pathname.endsWith("/dreamina-recover") ? "Dreamina" : "LibTV";
    if (request && !localLibTvRequest(request)) {
      throw new ProductionStateError(`请在本机使用已授权的 ${provider} 账户。`, { code: `${provider.toUpperCase()}_LOCAL_ONLY`, httpStatus: 403 });
    }
    return recoverProviderShotVideoRoute(body, provider);
  }
  if (pathname === "/api/production/one-sentence-edit/adopt") {
    return adoptOneSentenceEdit(body);
  }
  if (pathname === "/api/production/run/load") {
    return productionStateStore.loadRun({
      projectId: body.projectId,
      runId: body.runId,
      includeContent: body.includeContent !== false
    });
  }
  if (pathname === "/api/production/stage/update") {
    return productionStateStore.recordStage(body);
  }
  if (pathname === "/api/production/artifact/commit") {
    // 用户故事原文只能由服务端在开 Run 时写入；浏览器的通用提交口不能改它，否则
    // 签发过的角色边界和整条剧情链会被一份没校验过的文本顶掉。
    if (normalizeArtifactId(body.artifactId) === STORY_SOURCE_ARTIFACT_ID) {
      throw new ProductionStateError("storySource 只能由服务端在开始剧情入口时写入。", {
        code: "STORY_SOURCE_SERVER_ONLY",
        httpStatus: 403
      });
    }
    assertBrowserCommittableArtifact(body);
    return productionStateStore.commitArtifact(body);
  }
  if (pathname === "/api/production/package/seal") {
    return productionStateStore.sealPackage({
      projectId: body.projectId,
      runId: body.runId,
      payload: body.payload
    });
  }
  if (pathname === "/api/production/package/import") {
    let workspace = body.workspaceId
      ? await browserWorkspaceStore.inspect(body.workspaceId, {
        expectedGeneration: requiredWorkspaceGeneration(body.workspaceGeneration),
        pageId: requiredWorkspacePageId(body.workspacePageId)
      })
      : null;
    if (workspace) {
      // Reject invalid packages before clearing any existing work. A package
      // does not contain the source bytes, so never pair it with another video.
      await productionStateStore.validatePackage(body.package);
      workspace = await browserWorkspaceStore.resetSource(workspace.id, {
        expectedGeneration: workspace.generation, pageId: body.workspacePageId
      });
    }
    let createdImportRun = null;
    let imported;
    try {
      imported = await productionStateStore.importPackage(body.package, {
        browserWorkspaceId: workspace?.id,
        onRunCreated: (run) => { createdImportRun = run; }
      });
    } catch (error) {
      if (workspace && createdImportRun) {
        await browserWorkspaceCleanup.cleanup({
          projectId: createdImportRun.projectId, runId: createdImportRun.runId, workspaceId: workspace.id
        });
      }
      throw error;
    }
    if (workspace) {
      const run = imported.production;
      await attachBrowserWorkspaceRun(workspace, run, body.workspacePageId);
      imported.workspace = await browserWorkspaceStore.inspect(workspace.id, {
        expectedGeneration: workspace.generation, pageId: body.workspacePageId
      });
    }
    return imported;
  }
  throw new ProductionStateError("生产状态接口不存在", {
    code: "PRODUCTION_ROUTE_NOT_FOUND",
    httpStatus: 404
  });
}

// 「从剧情开始」：没有参考视频。顺序照 v3 导入——先把输入校验完，再清空当前页面的视频
// 和旧 Run，然后建 Run、由服务端提交 storySource、绑定工作区；建好 Run 之后任何一步
// 失败都清掉它，不留半个剧情 Run。Run 元数据只写一次，之后所有任务都从这里判断入口。
async function startStoryEntryRun(body = {}) {
  let creatorProfile;
  let storySource;
  try {
    creatorProfile = normalizeStoryEntryCreatorProfile(body.metadata?.creatorProfile);
    storySource = normalizeStorySource(body.storySource);
  } catch (error) {
    if (error instanceof StoryEntryInputError) {
      throw new ProductionStateError(error.message, { code: error.code, httpStatus: 400, details: error.details });
    }
    throw error;
  }
  // 粘贴完整故事时，原文里应能找到固定角色的名字。找不到就先问用户：确认后系统把故事主角
  // 当作固定角色（候选会改用固定角色的名字），这是「严格按原文」唯一允许的改动。
  if (storySource.storyMode === STORY_MODE_FULL_TEXT && body.acknowledgeProtagonistName !== true) {
    const fixedName = extractFixedCharacterName(creatorProfile.fixedCharacter);
    if (fixedName && !storySource.storyText.includes(fixedName)) {
      throw new ProductionStateError(
        `故事原文里没有出现固定角色「${fixedName}」。继续的话，系统会把故事主角当作${fixedName}，主角在原文里的其他称呼会改成「${fixedName}」。`,
        { code: "STORY_ENTRY_PROTAGONIST_NAME_MISSING", httpStatus: 409, details: [{ characterName: fixedName }] }
      );
    }
  }
  let workspace = body.workspaceId
    ? await browserWorkspaceStore.inspect(body.workspaceId, {
      expectedGeneration: requiredWorkspaceGeneration(body.workspaceGeneration),
      pageId: requiredWorkspacePageId(body.workspacePageId)
    })
    : null;
  if (workspace) {
    workspace = await browserWorkspaceStore.resetSource(workspace.id, {
      expectedGeneration: workspace.generation, pageId: body.workspacePageId
    });
  }
  let createdRun = null;
  let committed;
  try {
    createdRun = await productionStateStore.createRun({
      projectId: body.projectId,
      metadata: {
        entryMode: STORY_ENTRY_MODE,
        storyMode: storySource.storyMode,
        storySourceDigest: contentDigest(storySource),
        creatorProfile,
        ...(workspace ? { browserWorkspaceId: workspace.id } : {}),
        startedBy: "browser-story-entry"
      }
    });
    committed = await productionStateStore.commitArtifact({
      projectId: createdRun.projectId,
      runId: createdRun.runId,
      artifactId: STORY_SOURCE_ARTIFACT_ID,
      artifactType: STORY_SOURCE_ARTIFACT_TYPE,
      content: storySource,
      dependencies: [],
      requestId: `story-start-${randomUUID()}`,
      expectedCurrentRevision: null
    });
  } catch (error) {
    if (workspace && createdRun) {
      await browserWorkspaceCleanup.cleanup({ projectId: createdRun.projectId, runId: createdRun.runId, workspaceId: workspace.id });
    }
    throw error;
  }
  const run = await productionStateStore.loadRun({ projectId: createdRun.projectId, runId: createdRun.runId, includeContent: false });
  const result = {
    production: {
      ...run,
      latestArtifacts: undefined,
      artifacts: { [STORY_SOURCE_ARTIFACT_ID]: committed.lineage }
    },
    storySource
  };
  if (!workspace) return result;
  await attachBrowserWorkspaceRun(workspace, createdRun, body.workspacePageId);
  result.workspace = await browserWorkspaceStore.inspect(workspace.id, {
    expectedGeneration: workspace.generation, pageId: body.workspacePageId
  });
  return result;
}

// 只读的台词核对：现算现给，不写 Artifact、不进 Task Store、不落盘。
// ---- 镜头视频「之前生成的版本」（2026-10-24）----
// 每生成一次，这一镜的 shotVideo 就整份换成新的一批候选，旧的只留在 superseded 修订里（文件还在磁盘上）。
// 历史只列当前分镜版本下生成的（换过分镜的旧视频属于另一份分镜，不列）；内容与依赖都从 Run 读，不收页面副本。
// 换回 = 把那一版原样重新签发：依赖必须仍是当前有效版本（上一镜换过视频就接不上，不能换），
// 选中的那条视频文件必须还在当前分镜的媒体目录里。换回后，依赖原当前版本的下一镜照常递归作废。
function shotVideoHistoryVideos(content) {
  const result = content?.result || {};
  return Array.isArray(result.videos) && result.videos.length ? result.videos : result.outputUrl ? [result] : [];
}

async function shotVideoFileInfo(outputUrl, planLineage) {
  if (!outputUrl || !planLineage?.mediaNamespace || !planLineage.contentDigest) return { available: false, sizeBytes: 0 };
  try {
    const segments = planLineage.mediaNamespace.split("/").map((segment) => safeIdentifier(segment, "mediaNamespace"));
    const resolvedPath = await resolveTrustedGeneratedVideoPath({
      outputUrl,
      videoOutputRoot: path.join(publicDir, "generated-videos", ...segments),
      videoPublicBasePath: `/generated-videos/${segments.join("/")}`,
      expectedFilenamePrefix: `${safeIdentifier(planLineage.revision, "planRevision")}-${planLineage.contentDigest.slice(0, 12)}`
    });
    const stat = await fs.stat(resolvedPath);
    return { available: true, sizeBytes: Number(stat.size) || 0 };
  } catch {
    return { available: false, sizeBytes: 0 };
  }
}

async function shotVideoFileAvailable(outputUrl, planLineage) {
  return (await shotVideoFileInfo(outputUrl, planLineage)).available;
}

function shotVideoRestoreReason(blocker, variantId) {
  if (!blocker) return "";
  if (blocker.code === "ARTIFACT_RESTORE_ALREADY_LATEST") return "这一版已经是当前版本。";
  const prefix = `shotVideo:${variantId}:`;
  if (String(blocker.artifactId || "").startsWith(prefix)) {
    const upstreamShot = blocker.artifactId.slice(prefix.length);
    return `这一版用了 ${upstreamShot} 当时那条视频的抽帧，${upstreamShot} 后来换过视频，接不上了，不能换回。`;
  }
  if (String(blocker.artifactId || "").startsWith("animationPlan:")) return "这一版是用旧分镜生成的，分镜已经重新生成过，不能换回。";
  return `这一版依赖的 ${blocker.artifactId} 已经变了，不能换回。`;
}

async function shotVideoHistoryContext(body = {}) {
  const projectId = safeIdentifier(body.projectId, "projectId");
  const runId = safeIdentifier(body.runId, "runId");
  const variantId = safeIdentifier(body.variantId, "variantId");
  const run = await productionStateStore.loadRun({ projectId, runId, includeContent: false });
  const planLineage = run.latestArtifacts?.[`animationPlan:${variantId}`]?.lineage || null;
  return { projectId, runId, variantId, planLineage };
}

async function shotVideoHistory(body = {}) {
  const { projectId, runId, variantId, planLineage } = await shotVideoHistoryContext(body);
  const shots = {};
  if (!planLineage || planLineage.status !== "current") return { variantId, shots };
  const prefix = `shotVideo:${variantId}:`;
  const planId = `animationPlan:${variantId}`;
  const revisions = await productionStateStore.listArtifactRevisions({ projectId, runId, artifactIdPrefix: prefix });
  for (const entry of revisions) {
    const shotId = entry.lineage.artifactId.slice(prefix.length);
    const shot = shots[shotId] ||= { currentRevision: null, dependents: [], versions: [] };
    if (entry.latest) {
      shot.currentRevision = entry.lineage.revision;
      shot.dependents = entry.dependents.filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
      if (entry.content?.status === "ready") {
        const selectedIndex = Number.isInteger(Number(entry.content.selectedIndex)) ? Number(entry.content.selectedIndex) : 0;
        const latestVideos = [];
        for (const [index, video] of shotVideoHistoryVideos(entry.content).entries()) {
          const outputUrl = String(video?.outputUrl || video?.url || "");
          if (!outputUrl) continue;
          const fileInfo = await shotVideoFileInfo(outputUrl, planLineage);
          if (!fileInfo.available) continue;
          latestVideos.push({
            index,
            outputUrl,
            provider: video.provider || entry.content.result?.provider || "",
            model: video.model || entry.content.result?.model || "",
            resolution: typeof video.resolution === "string" ? video.resolution : (typeof entry.content.result?.resolution === "string" ? entry.content.result.resolution : ""),
            ...(video.aspectRatio ? { aspectRatio: video.aspectRatio } : {}),
            measuredWidth: Number(video.measuredWidth) || 0,
            measuredHeight: Number(video.measuredHeight) || 0,
            measuredDurationSeconds: Number(video.measuredDurationSeconds) || 0,
            sizeBytes: Number(video.sizeBytes) || fileInfo.sizeBytes,
            generatedAt: video.generatedAt || entry.content.result?.generatedAt || "",
            ...(video.upscale ? { upscale: video.upscale } : {}),
            available: true
          });
        }
        if (latestVideos.length) {
          shot.latest = {
            revision: entry.lineage.revision,
            createdAt: entry.lineage.createdAt,
            selectedIndex,
            videos: latestVideos
          };
        }
      }
      continue;
    }
    if (!entry.lineage.dependencies.some((dependency) => dependency.artifactId === planId && dependency.revision === planLineage.revision)) continue;
    if (entry.content?.status !== "ready") continue;
    const selectedIndex = Number.isInteger(Number(entry.content.selectedIndex)) ? Number(entry.content.selectedIndex) : 0;
    const videos = [];
    for (const [index, video] of shotVideoHistoryVideos(entry.content).entries()) {
      const outputUrl = String(video?.outputUrl || video?.url || "");
      if (!outputUrl) continue;
      const fileInfo = await shotVideoFileInfo(outputUrl, planLineage);
      videos.push({
        index,
        outputUrl,
        provider: video.provider || entry.content.result?.provider || "",
        model: video.model || entry.content.result?.model || "",
        resolution: typeof video.resolution === "string" ? video.resolution : (typeof entry.content.result?.resolution === "string" ? entry.content.result.resolution : ""),
        ...(video.aspectRatio ? {aspectRatio:video.aspectRatio} : {}),
        measuredWidth: Number(video.measuredWidth) || 0,
        measuredHeight: Number(video.measuredHeight) || 0,
        measuredDurationSeconds: Number(video.measuredDurationSeconds) || 0,
        sizeBytes: Number(video.sizeBytes) || fileInfo.sizeBytes,
        generatedAt: video.generatedAt || entry.content.result?.generatedAt || "",
        ...(video.upscale ? { upscale: video.upscale } : {}),
        available: fileInfo.available
      });
    }
    if (!videos.some((video) => video.available)) continue;
    const selectedAvailable = videos.some((video) => video.index === selectedIndex && video.available);
    const reason = shotVideoRestoreReason(entry.restoreBlocker, variantId) || (selectedAvailable ? "" : "这一版选中的那条视频文件已经不在了，不能换回。");
    const receipt = entry.content.result?.continuityReferenceReceipt;
    shot.versions.push({
      revision: entry.lineage.revision,
      createdAt: entry.lineage.createdAt,
      selectedIndex,
      continuitySourceShotId: receipt?.mode === "previous_shot_frames" ? String(receipt.sourceShotId || "") : "",
      videos: videos.filter((video) => video.available),
      restorable: !reason,
      reason
    });
  }
  for (const shot of Object.values(shots)) shot.versions.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
  return { variantId, shots };
}

async function restoreShotVideo(body = {}) {
  const { projectId, runId, variantId, planLineage } = await shotVideoHistoryContext(body);
  const shotId = safeIdentifier(body.shotId, "shotId");
  if (!planLineage || planLineage.status !== "current") {
    throw new ProductionStateError("当前分镜已经失效，不能换回旧的镜头视频。", { code: "SHOT_VIDEO_RESTORE_PLAN_STALE", httpStatus: 409 });
  }
  const planId = `animationPlan:${variantId}`;
  try {
    return await productionStateStore.restoreArtifactRevision({
      projectId,
      runId,
      artifactId: shotVideoArtifactIdFor(variantId, shotId),
      revision: body.revision,
      requestId: body.requestId,
      expectedCurrentRevision: body.expectedCurrentRevision,
      validateContent: async (content, lineage) => {
        if (!lineage.dependencies.some((dependency) => dependency.artifactId === planId && dependency.revision === planLineage.revision)) {
          throw new ProductionStateError("这一版是用旧分镜生成的，分镜已经重新生成过，不能换回。", { code: "SHOT_VIDEO_RESTORE_PLAN_CHANGED", httpStatus: 409 });
        }
        const selectedIndex = Number.isInteger(Number(content?.selectedIndex)) ? Number(content.selectedIndex) : 0;
        const selected = shotVideoHistoryVideos(content)[selectedIndex];
        if (content?.status !== "ready" || !(await shotVideoFileAvailable(selected?.outputUrl || selected?.url, planLineage))) {
          throw new ProductionStateError("这一版选中的那条视频文件已经不在了，不能换回。", { code: "SHOT_VIDEO_RESTORE_FILE_MISSING", httpStatus: 409 });
        }
      }
    });
  } catch (error) {
    if (error instanceof ProductionStateError && error.code === "ARTIFACT_RESTORE_DEPENDENCY_CHANGED") {
      throw new ProductionStateError(shotVideoRestoreReason(error.details?.[0], variantId), { code: error.code, httpStatus: 409, details: error.details });
    }
    throw error;
  }
}

async function adoptUpscaledShotVideo(body = {}) {
  const { projectId, runId, variantId, planLineage } = await shotVideoHistoryContext(body);
  const shotId = safeIdentifier(body.shotId, "shotId");
  if (!planLineage || planLineage.status !== "current") {
    throw new ProductionStateError("当前分镜已经失效，无法应用超清视频。", {
      code: "SHOT_VIDEO_UPSCALE_PLAN_STALE",
      httpStatus: 409
    });
  }
  const options = normalizeUpscaleOptions(body);
  const artifactId = shotVideoArtifactIdFor(variantId, shotId);
  const run = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
  const currentEntry = run.latestArtifacts?.[artifactId];
  if (!currentEntry || currentEntry.lineage?.status !== "current" || currentEntry.content?.status !== "ready") {
    throw new ProductionStateError("当前镜头还没有可替换的视频版本。", {
      code: "SHOT_VIDEO_UPSCALE_SOURCE_MISSING",
      httpStatus: 409
    });
  }
  const productionMedia = await resolveProductionMediaContext({
    productionContext: productionContextForLineage(projectId, runId, planLineage)
  }, { required: true });
  const outputUrl = String(body.outputUrl || "").trim();
  const resolvedPath = await resolveTrustedGeneratedVideoPath({
    outputUrl,
    videoOutputRoot: productionMedia.videoOutputRoot,
    videoPublicBasePath: productionMedia.videoPublicBasePath,
    expectedFilenamePrefix: productionMedia.filenamePrefix
  });
  const [stat, info] = await Promise.all([fs.stat(resolvedPath), probeMediaFile(resolvedPath)]);
  if (!info.hasVideo || !(info.duration > 0)) {
    throw new ProductionStateError("超清视频文件不可播放。", {
      code: "SHOT_VIDEO_UPSCALE_UNPLAYABLE",
      httpStatus: 422
    });
  }
  const previousContent = structuredClone(currentEntry.content);
  const prevResult = previousContent.result || {};
  const existingVideos = Array.isArray(prevResult.videos) && prevResult.videos.length
    ? prevResult.videos
    : prevResult.outputUrl ? [prevResult] : [];
  const sourceCandidate = existingVideos[Number(previousContent.selectedIndex) || 0] || existingVideos[0] || {};
  const resolutionLabel = UPSCALE_RESOLUTIONS[options.resolution].label;
  const generatedAt = new Date().toISOString();
  const newIndex = existingVideos.length;
  const upscaledCandidate = {
    candidateIndex: newIndex,
    plannedDurationSeconds: Number(sourceCandidate.plannedDurationSeconds) || 0,
    measuredDurationSeconds: info.duration,
    resolution: resolutionLabel,
    aspectRatio: sourceCandidate.aspectRatio || productionMedia.planAspectRatio || "16:9",
    measuredWidth: info.width,
    measuredHeight: info.height,
    sizeBytes: Number(stat.size) || 0,
    provider: "LocalUpscale",
    model: options.engine === "local-realesrgan"
      ? `${UPSCALE_ENGINE_LABELS["local-realesrgan"]}（${REAL_ESRGAN_PRESETS[options.preset].label}）`
      : `本地超清（${UPSCALE_PRESETS[options.preset].label}）`,
    taskId: `${shotId}-VIDEO-UPSCALE`,
    outputUrl,
    outputPath: resolvedPath,
    upscale: {
      engine: options.engine,
      resolution: options.resolution,
      preset: options.preset,
      sourceUrl: sourceCandidate.outputUrl || sourceCandidate.url || ""
    },
    generatedAt
  };
  const videos = [...existingVideos, upscaledCandidate];
  const content = {
    ...previousContent,
    status: "ready",
    selectedIndex: newIndex,
    result: {
      ...prevResult,
      resolution: resolutionLabel,
      outputUrl,
      outputPath: resolvedPath,
      count: videos.length,
      actualCount: videos.length,
      videos,
      selectedIndex: newIndex,
      generatedAt
    }
  };
  const dependencies = currentEntry.lineage.dependencies?.length
    ? currentEntry.lineage.dependencies
    : [lineageRef(planLineage)];
  const committed = await productionStateStore.commitArtifact({
    projectId,
    runId,
    artifactId,
    artifactType: "shotVideo",
    content,
    dependencies,
    expectedCurrentRevision: body.expectedCurrentRevision ?? currentEntry.lineage.revision,
    requestId: body.requestId || `upscale-adopt-${randomUUID()}`
  });
  return {
    ...committed,
    content,
    ok: true,
    shotId,
    variantId
  };
}

function matchesFrozenPlanLineage(task, planLineage) {
  return Boolean(
    planLineage
    && task?.frozenDependencies?.some(
      (ref) => ref.artifactId === planLineage.artifactId
        && ref.revision === planLineage.revision
        && ref.contentDigest === planLineage.contentDigest
    )
  );
}

// 若上一次自动续接任务在首次心跳前就被中断（requestBytes <= 2 且 progress 为空，未发起任何新提交），
// 仅在紧邻上一条同分镜依赖、同目标版本、同型号规格的 TASK_INTERRUPTED 即梦任务存在唯一回执时精确继承该回执。
function resolveUniquelyInheritedDreaminaProgress(targetTask, sortedArtifactTasks, artifactId, planLineage) {
  const modelName = targetTask?.modelSnapshot?.shotVideo?.model || "";
  if (extractDreaminaVideoReceipts(targetTask?.progress, modelName).length > 0) {
    return targetTask.progress;
  }
  const bytes = Number(targetTask?.requestBytes);
  const progressKeys = Object.keys(targetTask?.progress || {});
  if (!Number.isFinite(bytes) || bytes > 2 || progressKeys.length > 0) {
    return targetTask?.progress || {};
  }
  const idx = sortedArtifactTasks.findIndex((t) => t?.taskId === targetTask?.taskId);
  if (idx < 0) return targetTask?.progress || {};
  const expectedRev = targetTask?.targetExpectedRevisions?.[artifactId] ?? null;
  const expectedRes = targetTask?.modelSnapshot?.shotVideo?.resolution || "";
  for (let i = idx + 1; i < sortedArtifactTasks.length; i += 1) {
    const older = sortedArtifactTasks[i];
    if (!older || older.kind !== "shotVideo") continue;
    if (older.status !== "interrupted" || older.error?.code !== "TASK_INTERRUPTED") break;
    if (older.modelSnapshot?.shotVideo?.provider !== "Dreamina") break;
    if ((older.modelSnapshot?.shotVideo?.model || "") !== modelName) break;
    if ((older.modelSnapshot?.shotVideo?.resolution || "") !== expectedRes) break;
    if ((older.targetExpectedRevisions?.[artifactId] ?? null) !== expectedRev) break;
    if (!matchesFrozenPlanLineage(older, planLineage)) break;
    if (extractDreaminaVideoReceipts(older.progress, modelName).length > 0) {
      return older.progress;
    }
    const olderBytes = Number(older.requestBytes);
    if (!Number.isFinite(olderBytes) || olderBytes > 2 || Object.keys(older.progress || {}).length > 0) {
      break;
    }
  }
  return targetTask?.progress || {};
}

async function resumeSubmittedDreaminaShotVideoTasks(reconciled = []) {
  const reconciledList = Array.isArray(reconciled) ? reconciled : [];
  let account;
  try {
    account = await canvasAccountStatus();
  } catch {
    return [];
  }
  const dreaminaVersion = account?.provider === "Dreamina" && account?.version ? account.version : "";
  if (!dreaminaVersion) return [];
  const candidateRuns = new Map();
  for (const entry of reconciledList) {
    if (!entry?.projectId || !entry?.runId) continue;
    const key = `${entry.projectId}::${entry.runId}`;
    const set = candidateRuns.get(key) || { projectId: entry.projectId, runId: entry.runId, ids: new Set() };
    for (const id of Array.isArray(entry.interruptedTaskIds) ? entry.interruptedTaskIds : []) set.ids.add(id);
    candidateRuns.set(key, set);
  }
  // Also pick up any Dreamina shotVideo task interrupted in the last 30 minutes (e.g. across consecutive restarts)
  // that still has no newer task for its artifactId.
  const recentCutoffMs = Date.now() - 30 * 60_000;
  for (const { projectId, runId } of await durableTaskStore.scanRunIndexes()) {
    const tasks = await durableTaskStore.listTasks({ projectId, runId });
    const latestByArtifact = new Map();
    for (const t of tasks) {
      if (t?.kind !== "shotVideo" || t.targetArtifactIds?.length !== 1) continue;
      const aid = t.targetArtifactIds[0];
      const prev = latestByArtifact.get(aid);
      if (!prev || String(t.createdAt || "").localeCompare(String(prev.createdAt || "")) > 0) {
        latestByArtifact.set(aid, t);
      }
    }
    for (const t of latestByArtifact.values()) {
      if (t.status !== "interrupted" || t.error?.code !== "TASK_INTERRUPTED") continue;
      if (t.modelSnapshot?.shotVideo?.provider !== "Dreamina") continue;
      const updatedMs = Date.parse(t.updatedAt || t.createdAt || "");
      if (!Number.isFinite(updatedMs) || updatedMs < recentCutoffMs) continue;
      const key = `${projectId}::${runId}`;
      const set = candidateRuns.get(key) || { projectId, runId, ids: new Set() };
      set.ids.add(t.taskId);
      candidateRuns.set(key, set);
    }
  }
  const resumed = [];
  for (const { projectId, runId, ids } of candidateRuns.values()) {
    if (!ids.size) continue;
    const rawIndex = await durableTaskStore.readIndex(projectId, runId);
    const allRunTasks = Object.values(rawIndex.tasks || {});
    for (const taskId of ids) {
      try {
        const task = rawIndex.tasks?.[taskId];
        if (!task || task.kind !== "shotVideo" || task.status !== "interrupted" || task.error?.code !== "TASK_INTERRUPTED") continue;
        if (task.modelSnapshot?.shotVideo?.provider !== "Dreamina") continue;
        const artifactId = task.targetArtifactIds?.length === 1 ? String(task.targetArtifactIds[0] || "") : "";
        const match = /^shotVideo:([^:]+):(.+)$/u.exec(artifactId);
        if (!match) continue;
        const sortedForArtifact = allRunTasks
          .filter((t) => t?.kind === "shotVideo" && Array.isArray(t.targetArtifactIds) && t.targetArtifactIds.includes(artifactId))
          .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
        if (sortedForArtifact[0]?.taskId !== task.taskId) continue;
        const variantId = safeIdentifier(match[1], "variantId");
        const shotId = safeIdentifier(match[2], "shotId");
        const planArtifactId = `animationPlan:${variantId}`;
        const run = await productionStateStore.loadRun({ projectId, runId, includeContent: false });
        const planLineage = run?.latestArtifacts?.[planArtifactId]?.lineage || null;
        if (!planLineage || planLineage.status !== "current") continue;
        if (!matchesFrozenPlanLineage(task, planLineage)) continue;
        const modelName = task.modelSnapshot?.shotVideo?.model || "";
        const inheritedProgress = resolveUniquelyInheritedDreaminaProgress(task, sortedForArtifact, artifactId, planLineage);
        const receipts = extractDreaminaVideoReceipts(inheritedProgress, modelName);
        if (!receipts.length) continue;
        const initialProgress = {
          ...inheritedProgress,
          progressStage: inheritedProgress?.progressStage || "generating"
        };
        const definition = artifactRouteTaskDefinition({
          projectId,
          runId,
          kind: "shotVideo",
          pool: "media",
          artifactId,
          artifactType: "shotVideo",
          dependencyIds: [],
          modelStages: [],
          modelSnapshot: task.modelSnapshot,
          initialProgress,
          rawInput: {
            resumedFromTaskId: task.taskId,
            variantId,
            shotId,
            receipts: receipts.map(r => r.submitId || r.taskId)
          },
          resolveDependencies: () => [lineageRef(planLineage)],
          prepareInput: async () => ({
            projectId,
            runId,
            variantId,
            shotId,
            planLineage,
            modelName,
            progress: initialProgress,
            accountVersion: dreaminaVersion
          }),
          invoke: async (trusted) => {
            const productionMedia = await resolveProductionMediaContext({
              productionContext: productionContextForLineage(trusted.projectId, trusted.runId, trusted.planLineage)
            }, { required: true });
            const shot = productionMedia.planEntry?.content?.shotPlan?.find((s) => String(s?.shotId || "") === trusted.shotId) || null;
            await fs.mkdir(productionMedia.videoOutputRoot, { recursive: true });
            const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 17);
            const candidateNames = new Map();
            const outputPathForCandidate = candidateIndex => {
              const filename = `${productionMedia.filenamePrefix}-${safeIdentifier(trusted.shotId, "shot")}-${stamp}-${randomUUID()}.mp4`;
              candidateNames.set(candidateIndex, filename);
              return path.join(productionMedia.videoOutputRoot, filename);
            };
            try {
              const aspectRatio = task.modelSnapshot.shotVideo.aspectRatio ?? productionMedia.planAspectRatio;
              const recovered = await resumeDreaminaShotVideo({
                accountVersion: trusted.accountVersion,
                progress: trusted.progress,
                model: trusted.modelName,
                parameters:{aspectRatio,durationSeconds:shot?.durationSeconds,resolution:task.modelSnapshot.shotVideo.resolution},
                outputPathForCandidate
              });
              const generatedAt = new Date().toISOString();
              const videos = [];
              for (const item of recovered.videos) {
                const filename = candidateNames.get(item.candidateIndex);
                const outputUrl = `${productionMedia.videoPublicBasePath}/${encodeURIComponent(filename)}`;
                const [stat, info] = await Promise.all([fs.stat(item.outputPath), probeMediaFile(item.outputPath)]);
                if (!info.hasVideo || !(info.duration > 0)) {
                  throw new ProductionStateError("取回的文件不含可播放的视频。", { httpStatus: 422 });
                }
                videos.push({
                  candidateIndex: item.candidateIndex,
                  plannedDurationSeconds: shot?.durationSeconds || 0,
                  measuredDurationSeconds: info.duration,
                  resolution: item.receipt.resolution || "",
                  aspectRatio:aspectRatio || "16:9",
                  measuredWidth: info.width,
                  measuredHeight: info.height,
                  sizeBytes: Number(stat.size) || 0,
                  provider: "Dreamina",
                  model: trusted.modelName,
                  taskId: `${trusted.shotId}-VIDEO-PREVIEW`,
                  outputUrl,
                  outputPath: item.outputPath,
                  receipt: item.receipt,
                  generatedAt
                });
              }
              const primary = videos[0];
              return {
                status: "ready",
                result: {
                  taskId: `${trusted.shotId}-VIDEO-PREVIEW`,
                  shotId: trusted.shotId,
                  provider: "Dreamina",
                  model: trusted.modelName,
                  generationMode: "all_reference",
                  resolution: primary.resolution,
                  continuityReferenceReceipt: null,
                  outputUrl: primary.outputUrl,
                  outputPath: primary.outputPath,
                  count: videos.length,
                  actualCount: videos.length,
                  videos,
                  receipt: primary.receipt,
                  generatedAt,
                  selectedIndex: 0
                },
                selectedIndex: 0
              };
            } catch (error) {
              await Promise.allSettled([...candidateNames.values()].map(name => fs.unlink(path.join(productionMedia.videoOutputRoot, name))));
              throw error;
            }
          }
        });
        const created = await durableTaskManager.createTask(definition);
        resumed.push({ fromTaskId: task.taskId, taskId: created.task.taskId, artifactId });
      } catch (error) {
        console.warn(`未能自动续接已中断的视频任务 ${taskId}：`, error?.message || error);
      }
    }
  }
  return resumed;
}

async function recoverProviderShotVideoRoute(body, provider) {
  const { projectId, runId, variantId, planLineage } = await shotVideoHistoryContext(body);
  const shotId = safeIdentifier(body.shotId, "shotId");
  if (!planLineage || planLineage.status !== "current") {
    throw new ProductionStateError("当前分镜已经失效或尚未生成，无法重新获取镜头视频。", {
      code: `${provider.toUpperCase()}_RECOVER_PLAN_MISSING`,
      httpStatus: 409
    });
  }

  const productionMedia = await resolveProductionMediaContext({
    productionContext: productionContextForLineage(projectId, runId, planLineage)
  }, { required: true });

  const artifactId = shotVideoArtifactIdFor(variantId, shotId);
  const rawIndex = await durableTaskStore.readIndex(projectId, runId);
  const candidateTasks = Object.values(rawIndex.tasks || {})
    .filter((t) =>
      t?.kind === "shotVideo"
      && Array.isArray(t.targetArtifactIds)
      && t.targetArtifactIds.includes(artifactId)
    )
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

  const targetTask = candidateTasks[0];
  if (targetTask?.modelSnapshot?.shotVideo?.provider !== provider ||
      (body.taskId !== undefined && targetTask.taskId !== body.taskId) ||
      !targetTask.frozenDependencies?.some(ref => ref.artifactId === planLineage.artifactId && ref.contentDigest === planLineage.contentDigest && ref.revision === planLineage.revision)) {
    throw new ProductionStateError(`没有找到 ${shotId} 的 ${provider} 生成任务记录，无法重新获取。`, {
      code: `${provider.toUpperCase()}_RECOVER_TASK_NOT_FOUND`,
      httpStatus: 404
    });
  }

  const shot = productionMedia.planEntry?.content?.shotPlan?.find((s) => String(s?.shotId || "") === shotId) || null;
  await fs.mkdir(productionMedia.videoOutputRoot, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 17);
  const candidateNames = new Map();

  const outputPathForCandidate = candidateIndex => {
    const filename = `${productionMedia.filenamePrefix}-${safeIdentifier(shotId, "shot")}-${stamp}-${randomUUID()}.mp4`;
    candidateNames.set(candidateIndex, filename);
    return path.join(productionMedia.videoOutputRoot, filename);
  };
  const modelName = targetTask.modelSnapshot.shotVideo.model;
  const effectiveProgress = provider === "Dreamina"
    ? resolveUniquelyInheritedDreaminaProgress(targetTask, candidateTasks, artifactId, planLineage)
    : targetTask.progress;
  const originalRatio = provider === "Dreamina" ? targetTask.modelSnapshot.shotVideo.aspectRatio ?? productionMedia.planAspectRatio : productionMedia.planAspectRatio;
  try {
    const recovered = provider === "Lovart"
      ? await recoverLovartShotVideo({accountVersion:body.accountVersion, progress:targetTask.progress, model:modelName, outputPathForCandidate})
      : provider === "Dreamina"
        ? await recoverDreaminaShotVideo({accountVersion:body.accountVersion, progress:effectiveProgress, model:modelName,
          parameters:{aspectRatio:originalRatio,durationSeconds:shot?.durationSeconds,resolution:targetTask.modelSnapshot.shotVideo.resolution},
          outputPathForCandidate})
        : await recoverLibTvShotVideo({runId, projectId:targetTask.progress?.libTvProjectId, taskId:targetTask.taskId,
          shotId, candidateCount:targetTask.progress?.libTvProjectId?.startsWith("direct-") ? targetTask.progress?.candidateCount : 1, outputPathForCandidate});
    const aspectRatio = originalRatio || "16:9";
    const generatedAt = new Date().toISOString();
    const videos = [];

    for (const item of recovered.videos) {
      const filename = candidateNames.get(item.candidateIndex);
      const outputUrl = `${productionMedia.videoPublicBasePath}/${encodeURIComponent(filename)}`;
      const [stat, info] = await Promise.all([fs.stat(item.outputPath), probeMediaFile(item.outputPath)]);
      if (!info.hasVideo || !(info.duration > 0)) throw new ProductionStateError("取回的文件不含可播放的视频。", {httpStatus:422});
      videos.push({
        candidateIndex: item.candidateIndex,
        plannedDurationSeconds: shot?.durationSeconds || 0,
        measuredDurationSeconds: info.duration,
        resolution: item.receipt.resolution || (provider === "LibTV" ? "1080p" : ""),
        aspectRatio,
        measuredWidth: info.width,
        measuredHeight: info.height,
        sizeBytes: Number(stat.size) || 0,
        provider,
        model: modelName,
        taskId: `${shotId}-VIDEO-PREVIEW`,
        outputUrl,
        outputPath: item.outputPath,
        receipt: item.receipt,
        generatedAt
      });
    }

    const primary = videos[0];
    const content = {
      status: "ready",
      result: {
        taskId: `${shotId}-VIDEO-PREVIEW`,
        shotId,
        provider,
        model: modelName,
        generationMode: "all_reference",
        resolution: primary.resolution,
        continuityReferenceReceipt: null,
        outputUrl: primary.outputUrl,
        outputPath: primary.outputPath,
        count: videos.length,
        actualCount: videos.length,
        videos,
        receipt: primary.receipt,
        generatedAt,
        selectedIndex: 0
      },
      selectedIndex: 0
    };

    const committed = await productionStateStore.commitArtifact({
      projectId,
      runId,
      artifactId,
      artifactType: "shotVideo",
      content,
      dependencies: [lineageRef(productionMedia.planEntry.lineage)],
      expectedCurrentRevision: targetTask.targetExpectedRevisions?.[artifactId] ?? null,
      requestId: `${provider.toLowerCase()}-recover-${targetTask.taskId}`
    });

    return {
      ...committed,
      content,
      ok: true,
      shotId,
      variantId
    };
  } catch (error) {
    await Promise.allSettled([...candidateNames.values()].map(name => fs.unlink(path.join(productionMedia.videoOutputRoot, name))));
    throw error;
  }
}

async function storyEntryDialogueCheck(body = {}) {
  const run = await productionStateStore.loadRun({ projectId: body.projectId, runId: body.runId, includeContent: true });
  const currentContent = (artifactId) => {
    const item = run.latestArtifacts?.[artifactId];
    return item?.lineage?.status === "current" ? item.content : null;
  };
  // 参考视频的 Run：选中的是剧本格式的主题变体时（2026-10-24），原文就是这篇的「标题＋剧本」。
  // 与粘贴故事同一个判据，只提示、不拦截。选中记录必须是服务端 Run 里 current 的那一份，不收页面副本。
  if (!isStoryEntryRun(run)) {
    const variantId = safeIdentifier(body.variantId, "variantId");
    const variant = currentContent(`variant:${variantId}`);
    if (!isScriptVariant(variant)) {
      throw new ProductionStateError("台词核对只用于按原文拆场的剧情：粘贴完整故事，或剧本格式的主题变体。", {
        code: "DIALOGUE_CHECK_SOURCE_UNSUPPORTED", httpStatus: 409
      });
    }
    return storyEntryDialogueFaithfulness({
      storySource: { storyMode: STORY_MODE_FULL_TEXT, storyText: scriptVariantStoryText(variant) },
      fullStory: currentContent(`fullStory:${variantId}`),
      animationPlan: currentContent(`animationPlan:${variantId}`)
    });
  }
  const entry = trustedStoryEntryContext(run);
  const variantId = safeIdentifier(body.variantId || STORY_ENTRY_VARIANT_ID, "variantId");
  return storyEntryDialogueFaithfulness({
    storySource: entry.storySource,
    fullStory: currentContent(`fullStory:${variantId}`),
    animationPlan: currentContent(`animationPlan:${variantId}`)
  });
}

// 2026-10-11 起只支持 4.0 自主分镜。读 Plan 的任务与路由遇到旧 2.0（首尾帧）/3.0（direct_shot）
// Plan 一律 409，照实报出版本，不当成 4.0 读取、不静默降级；重新生成 4.0 分镜（animationPlan 任务）
// 不读当前 Plan，不受这道守卫影响。判定只有一份，在 public/storyboard-plan.js。
function assertSupportedAnimationPlan(plan) {
  const version = legacyAnimationPlanVersion(plan);
  if (!version) return plan;
  throw new ProductionStateError(legacyAnimationPlanMessage(version), {
    code: ANIMATION_PLAN_VERSION_UNSUPPORTED,
    httpStatus: 409,
    details: [{ promptSchemaVersion: version }]
  });
}

// 浏览器通用提交口：拒收旧版 Animation Plan（与上面的消费守卫同一口径），也拒收新的首尾帧
// 出图产物 shotFrame:*（首尾帧出图已删除；磁盘上已有的旧产物不动、不读）。
function assertBrowserCommittableArtifact(body = {}) {
  const artifactId = normalizeArtifactId(body.artifactId);
  const artifactType = String(body.artifactType || "").trim();
  if (artifactId.startsWith("canvasShotImage:") || artifactType === "canvasShotImage") {
    throw new ProductionStateError("镜头画面生图结果由画布图片任务写入。", {code:"CANVAS_SHOT_IMAGE_SERVER_ONLY", httpStatus:403});
  }
  if (artifactId.startsWith("canvasCameraImage:") || artifactType === "canvasCameraImage") {
    throw new ProductionStateError("机位重绘结果由画布图片任务写入。", {code:"CANVAS_CAMERA_SERVER_ONLY", httpStatus:403});
  }
  if (artifactId.startsWith("canvasPanorama:") || artifactType === "canvasPanorama") {
    throw new ProductionStateError("全景图结果由画布生图任务写入。", {code:"CANVAS_PANORAMA_SERVER_ONLY", httpStatus:403});
  }
  if (artifactId.startsWith("tailDenoise:") || artifactType === "tailDenoise") {
    throw new ProductionStateError("尾帧降噪结果只能由图片任务写入。", {code:"TAIL_DENOISE_SERVER_ONLY", httpStatus:403});
  }
  if (artifactId.startsWith("shotFrame:") || artifactType === "shotFrame") {
    throw new ProductionStateError("首尾帧出图已于 2026-10-11 删除，不再接受 shotFrame 产物。", {
      code: "SHOT_FRAME_ARTIFACT_UNSUPPORTED",
      httpStatus: 400,
      details: [{ artifactId, artifactType }]
    });
  }
  if (artifactType !== "animationPlan" && !artifactId.startsWith("animationPlan:")) return true;
  const content = body.content;
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    throw new ProductionStateError(`Animation Plan 内容必须是 ${STORYBOARD_PLAN_VERSION} 自主分镜对象。`, {
      code: ANIMATION_PLAN_VERSION_UNSUPPORTED,
      httpStatus: 400,
      details: [{ artifactId }]
    });
  }
  assertSupportedAnimationPlan(content);
  // 场景参考图由页面写进分镜（同「设为人物参考图」）。提交口原来只查版本，这里不拦，坏数据会留到
  // 写单镜提示词、生成视频时才炸。只在带这个键时查，其余分镜内容的处理不变。
  const locationErrors = locationReferenceErrors(content);
  if (locationErrors.length) {
    throw new ProductionStateError(`场景参考图无效：${locationErrors.join("；")}`, {
      code: "LOCATION_REFERENCE_INVALID",
      httpStatus: 400,
      details: locationErrors.map((reason) => ({ artifactId, reason }))
    });
  }
  return true;
}

function isStoryEntryRun(run) {
  return isStoryEntryMetadata(run?.metadata);
}

// 视频入口的任务在剧情 Run 上调用（或反过来）一律明确拒绝，不让它们拿着缺失的上游去碰运气。
function assertRunEntryMode(run, expected) {
  const actual = isStoryEntryRun(run) ? STORY_ENTRY_MODE : "video";
  if (actual === expected) return true;
  throw new ProductionStateError(actual === STORY_ENTRY_MODE
    ? "这是「从剧情开始」的 Run，没有参考视频，不能运行参考视频专用的步骤。"
    : "这个 Run 是从参考视频开始的，不能运行「从剧情开始」的步骤。", {
    code: "TASK_ENTRY_MODE_MISMATCH",
    httpStatus: 409,
    details: [{ expected, actual }]
  });
}

// 剧情入口的可信上下文：故事原文只取服务端在开 Run 时提交的 storySource，并核对它与
// Run 元数据里一次写定的摘要一致；固定角色设定也取元数据里那一份，不取请求体。
function trustedStoryEntryContext(run) {
  assertRunEntryMode(run, STORY_ENTRY_MODE);
  const entry = run.latestArtifacts?.[STORY_SOURCE_ARTIFACT_ID];
  if (!entry?.lineage || entry.lineage.status !== "current") {
    throw new ProductionStateError("剧情入口缺少 current storySource。", { code: "TASK_DEPENDENCY_MISSING", httpStatus: 409 });
  }
  let storySource;
  try {
    storySource = normalizeStorySource(entry.content);
  } catch (error) {
    throw new ProductionStateError(`storySource 内容无效：${error.message}`, { code: "STORY_SOURCE_INVALID", httpStatus: 409 });
  }
  if (entry.lineage.contentDigest !== String(run.metadata?.storySourceDigest || "")) {
    throw new ProductionStateError("storySource 与 Run 创建时记录的摘要不一致。", { code: "STORY_SOURCE_TAMPERED", httpStatus: 409 });
  }
  return {
    storyMode: storySource.storyMode,
    storySource,
    creatorProfile: normalizeStoryEntryCreatorProfile(run.metadata?.creatorProfile)
  };
}

// 剧情 Run 的请求体不该带参考视频那三份上游；页面给了非空副本说明它拿错了 Run，直接拒绝。
// null 视为没给（旧页面状态里缺失的上游就是 null）。
function assertNoVideoUpstreamCopies(input = {}) {
  const present = ["referenceAnalysis", "sourceScriptReconstruction", "creativeBrief"]
    .filter((key) => input?.[key] !== undefined && input?.[key] !== null);
  if (!present.length) return true;
  throw new ProductionStateError(`「从剧情开始」的 Run 没有参考视频上游，请求不应携带：${present.join("、")}`, {
    code: "STORY_ENTRY_INPUT_INVALID",
    httpStatus: 400,
    details: present.map((key) => ({ key }))
  });
}

// 「粘贴完整故事」的 Run 没有故事候选，原文直接拆成可翻拍镜头。只认可信的 Run 元数据。
function isStorySourceDirectEntry(entry) {
  return entry?.storyMode === STORY_MODE_FULL_TEXT;
}

// 这类 Run 的请求里出现任何候选副本，说明页面拿错了 Run；直接拒绝，也不让页面伪造一个候选来凑依赖。
function assertNoCandidateCopies(input = {}) {
  const present = ["variant", "themeVariants", "candidateBinding", "selectedVariant"]
    .filter((key) => input?.[key] !== undefined && input?.[key] !== null);
  if (!present.length) return true;
  throw new ProductionStateError(`「粘贴完整故事」的 Run 没有故事候选，请求不应携带：${present.join("、")}`, {
    code: "STORY_ENTRY_INPUT_INVALID",
    httpStatus: 400,
    details: present.map((key) => ({ key }))
  });
}

// 角色画风（2026-10-09）：分镜请求里的 artStyle。只拦类型错误与超长，不裁决画风写得好不好；
// 空串表示不指定。视频入口与剧情入口的分镜路由共用这一处。
function assertCharacterArtStyleInput(body) {
  if (body?.artStyle !== undefined && !isValidCharacterArtStyle(body.artStyle)) {
    throw new InputError(`artStyle 必须是不超过 ${CHARACTER_ART_STYLE_MAX_CHARS} 字符的字符串`);
  }
  return true;
}

// 剧情 Run 只有 V1 这一个故事位，fullStory / animationPlan 都挂在它上面。
function assertStoryEntrySlot(variantId) {
  if (variantId === STORY_ENTRY_VARIANT_ID) return true;
  throw new ProductionStateError(`「从剧情开始」的 Run 只有故事位 ${STORY_ENTRY_VARIANT_ID}，收到 ${variantId}。`, {
    code: "STORY_ENTRY_INPUT_INVALID",
    httpStatus: 400,
    details: [{ key: "variantId", value: variantId }]
  });
}

// 页面带了 creatorProfile 时，它必须就是开 Run 时写进元数据的那一份；剧情 Run 的
// 下游一律用元数据里的设定，不用请求体。
function assertStoryEntryProfileCopy(input = {}, entry) {
  if (!Object.prototype.hasOwnProperty.call(input || {}, "creatorProfile")) return true;
  let copy;
  try {
    copy = normalizeStoryEntryCreatorProfile(input.creatorProfile);
  } catch (error) {
    throw new ProductionStateError(`creatorProfile 无效：${error.message}`, { code: "STORY_ENTRY_INPUT_INVALID", httpStatus: 400 });
  }
  return assertCompatibleValueCopy(entry.creatorProfile, copy, "creatorProfile");
}

function storyEntryDependencyRefs(run, artifactIds) {
  return artifactIds.map((artifactId) => lineageRef(requireCurrentArtifact(run, artifactId).lineage));
}

function storyEntryContextPayload(entry) {
  return { storyMode: entry.storyMode, storySource: entry.storySource };
}

function storyEntryFullStoryInput(run, input, variantId) {
  const entry = trustedStoryEntryContext(run);
  assertNoVideoUpstreamCopies(input);
  assertStoryEntryProfileCopy(input, entry);
  assertStoryEntrySlot(variantId);
  if (isStorySourceDirectEntry(entry)) {
    // 粘贴完整故事：没有候选，原文直接拆成可翻拍镜头，只依赖原文与角色边界。
    assertNoCandidateCopies(input);
    const sourceDependencyIds = [STORY_SOURCE_ARTIFACT_ID, "visualGuardrails"];
    assertCompatibleArtifactCopies(run, input, [["visualGuardrails", "visualGuardrails"]]);
    return {
      visualGuardrails: currentArtifactContents(run, sourceDependencyIds).visualGuardrails,
      creatorProfile: entry.creatorProfile,
      targetDurationSeconds: input.targetDurationSeconds,
      fullStorySchemaVersion: input.fullStorySchemaVersion,
      modelOverrides: input.modelOverrides,
      __storyEntry: storyEntryContextPayload(entry),
      __dependencies: storyEntryDependencyRefs(run, sourceDependencyIds)
    };
  }
  const dependencyIds = [STORY_SOURCE_ARTIFACT_ID, "visualGuardrails", "themeVariants", `variant:${variantId}`];
  assertCompatibleArtifactCopies(run, input, [
    ["visualGuardrails", "visualGuardrails"],
    ["themeVariants", "themeVariants"],
    ["variant", `variant:${variantId}`]
  ]);
  assertCompatibleLineageCopy(run, `variant:${variantId}`, input.candidateBinding, "candidateBinding");
  const artifacts = currentArtifactContents(run, dependencyIds);
  return {
    visualGuardrails: artifacts.visualGuardrails,
    themeVariants: artifacts.themeVariants,
    variant: artifacts[`variant:${variantId}`],
    candidateBinding: lineageRef(requireCurrentArtifact(run, `variant:${variantId}`).lineage),
    creatorProfile: entry.creatorProfile,
    targetDurationSeconds: input.targetDurationSeconds,
    fullStorySchemaVersion: input.fullStorySchemaVersion,
    modelOverrides: input.modelOverrides,
    __storyEntry: storyEntryContextPayload(entry),
    __dependencies: storyEntryDependencyRefs(run, dependencyIds)
  };
}

function storyEntryAnimationPlanInput(run, input, variantId) {
  const entry = trustedStoryEntryContext(run);
  assertNoVideoUpstreamCopies(input);
  assertStoryEntryProfileCopy(input, entry);
  if (input.animationPlanVersion !== STORYBOARD_PLAN_VERSION) {
    throw new ProductionStateError("「从剧情开始」的 Run 只支持 4.0 自主分镜。", {
      code: "STORY_ENTRY_PLAN_VERSION_UNSUPPORTED",
      httpStatus: 400
    });
  }
  assertStoryEntrySlot(variantId);
  // 粘贴完整故事没有候选：分镜只依赖原文、角色边界和可翻拍镜头。
  const fromStorySource = isStorySourceDirectEntry(entry);
  if (fromStorySource) assertNoCandidateCopies(input);
  const dependencyIds = fromStorySource
    ? [STORY_SOURCE_ARTIFACT_ID, "visualGuardrails", `fullStory:${variantId}`]
    : [STORY_SOURCE_ARTIFACT_ID, "visualGuardrails", `variant:${variantId}`, `fullStory:${variantId}`];
  assertCompatibleArtifactCopies(run, input, [
    ["visualGuardrails", "visualGuardrails"],
    ...(fromStorySource ? [] : [["variant", `variant:${variantId}`]]),
    ["fullStory", `fullStory:${variantId}`]
  ]);
  const artifacts = currentArtifactContents(run, dependencyIds);
  return {
    visualGuardrails: artifacts.visualGuardrails,
    ...(fromStorySource ? {} : { variant: artifacts[`variant:${variantId}`] }),
    fullStory: artifacts[`fullStory:${variantId}`],
    creatorProfile: entry.creatorProfile,
    characterExpressionRules: input.characterExpressionRules,
    artStyle: input.artStyle,
    animationPlanVersion: input.animationPlanVersion,
    targetAspectRatio: input.targetAspectRatio,
    backgroundMusicEnabled: input.backgroundMusicEnabled,
    includeCompilerMetadata: input.includeCompilerMetadata !== false,
    modelOverrides: input.modelOverrides,
    __storyEntry: storyEntryContextPayload(entry),
    __dependencies: storyEntryDependencyRefs(run, dependencyIds)
  };
}

// ---- 一句话修改（2026-10-11，导演 Agent 第三期）----
// 修改稿（/api/one-sentence-edit/draft）与采纳（/api/production/one-sentence-edit/adopt）共用一份上下文：
// 被改的那一份与它的上游一律由服务端从 Run 里读当前版本。请求里只收坐标、修改对象、基准版本，
// 以及参考视频 Run 的固定角色设定（核对角色边界签名要用）；出现剧情、分镜、提示词或任何上游副本就 400，
// 不让借修改把一份没签过的内容带进来。
const ONE_SENTENCE_EDIT_REQUEST_KEYS = Object.freeze({
  draft: ["projectId", "runId", "target", "variantId", "shotId", "baseRevision", "instruction", "creatorProfile", "modelOverrides"],
  adopt: ["projectId", "runId", "target", "variantId", "shotId", "baseRevision", "patches", "resultDigest", "creatorProfile"]
});
const ONE_SENTENCE_EDIT_LABELS = Object.freeze({ story: "剧情", storyboard: "分镜" });
// 改剧情或分镜时，这些下游正在生成也算「正忙」：它们还没有当前版本，不在作废清单里，
// 但写出来就是基于旧版本的，采纳会让它们白跑。
const ONE_SENTENCE_EDIT_DOWNSTREAM_KINDS = Object.freeze(["animationPlan", "shotVideoPrompt", "shotVideo", "characterImages"]);

function oneSentenceEditInputError(message, details = []) {
  return new ProductionStateError(message, { code: "ONE_SENTENCE_EDIT_INPUT_INVALID", httpStatus: 400, details });
}

function oneSentenceEditBaseChanged(message, details = []) {
  return new ProductionStateError(message, { code: "ONE_SENTENCE_EDIT_BASE_CHANGED", httpStatus: 409, details });
}

function oneSentenceEditArtifactId(target, variantId, shotId) {
  if (target === "story") return `fullStory:${variantId}`;
  if (target === "storyboard") return `animationPlan:${variantId}`;
  return storyboardPromptArtifactId(variantId, shotId);
}

async function assertNoActiveOneSentenceEditTasks({ projectId, runId, run, target, artifactId, variantId, shotId }) {
  const related = new Set([artifactId, ...oneSentenceEditDependents(run.latestArtifacts, artifactId)]);
  if (target === "shotPrompt") {
    related.add(shotVideoArtifactIdFor(variantId, shotId));
    related.add(`animationPlan:${variantId}`);
  }
  const downstream = (id) => {
    if (target === "shotPrompt") return false;
    const [kind, owner] = String(id).split(":");
    return ONE_SENTENCE_EDIT_DOWNSTREAM_KINDS.includes(kind) && owner === variantId;
  };
  const tasks = await durableTaskStore.listTasks({ projectId, runId, activeOnly: true });
  const busy = tasks.find((task) => (task.targetArtifactIds || []).some((id) => related.has(id) || downstream(id)));
  if (busy) {
    throw new ProductionStateError(`有相关的步骤正在进行（${busy.kind}），等它结束再改`, {
      code: "ONE_SENTENCE_EDIT_TASK_ACTIVE",
      httpStatus: 409,
      details: [{ taskId: busy.taskId, kind: busy.kind }]
    });
  }
}

async function prepareOneSentenceEdit(body, mode) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw oneSentenceEditInputError("请求必须是对象");
  const allowed = ONE_SENTENCE_EDIT_REQUEST_KEYS[mode];
  const unexpected = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unexpected.length) {
    throw oneSentenceEditInputError(
      `一句话修改的请求不能带 ${unexpected.join("、")}：剧情、分镜与提示词都由服务端从 Run 里读当前版本`,
      unexpected.map((key) => ({ key }))
    );
  }
  const target = body.target;
  if (!ONE_SENTENCE_EDIT_TARGETS.includes(target)) {
    throw oneSentenceEditInputError(`target 只能是 ${ONE_SENTENCE_EDIT_TARGETS.join("、")}`);
  }
  if (target !== "shotPrompt" && body.shotId !== undefined) throw oneSentenceEditInputError("只有改单镜提示词时才带 shotId");
  const projectId = safeIdentifier(body.projectId, "projectId");
  const runId = safeIdentifier(body.runId, "runId");
  const variantId = safeIdentifier(body.variantId, "variantId");
  const shotId = target === "shotPrompt" ? safeIdentifier(body.shotId, "shotId") : "";
  const baseRevision = safeIdentifier(body.baseRevision, "baseRevision");
  const artifactId = oneSentenceEditArtifactId(target, variantId, shotId);
  const label = target === "shotPrompt" ? `${shotId} 的提示词` : ONE_SENTENCE_EDIT_LABELS[target];
  const run = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
  const current = run.latestArtifacts?.[artifactId];
  if (!current?.lineage || current.lineage.status !== "current") {
    throw oneSentenceEditBaseChanged(`${label}没有当前版本，不能修改`, [{ artifactId }]);
  }
  if (current.lineage.revision !== baseRevision) {
    throw oneSentenceEditBaseChanged(`${label}已经更新（${baseRevision} → ${current.lineage.revision}），这份修改稿作废，请重新说一次`, [{
      artifactId, expectedRevision: baseRevision, actualRevision: current.lineage.revision
    }]);
  }
  // 改分镜读的就是当前 Plan：与其它读 Plan 的路由同一道版本守卫，旧 2.0/3.0 Plan 在这里 409。
  // 改剧情不读 Plan（只会让它过期），与重新生成分镜一样不受这道守卫影响。
  if (target === "storyboard") assertSupportedAnimationPlan(current.content);
  await assertNoActiveOneSentenceEditTasks({ projectId, runId, run, target, artifactId, variantId, shotId });

  const planId = `animationPlan:${variantId}`;
  const storyId = `fullStory:${variantId}`;
  let workflowInput;
  let storyEntry = null;
  if (target === "shotPrompt") {
    // 提示词的校验只看分镜与这一镜（与写提示词时同一套），不涉及剧情和角色边界。
    const plan = requireCurrentArtifact(run, planId);
    assertSupportedAnimationPlan(plan.content);
    if (current.content?.planDigest !== plan.lineage.contentDigest) {
      throw oneSentenceEditBaseChanged(`${label}对应的不是当前分镜，请先在镜头视频弹窗里重新写提示词`, [{ artifactId }]);
    }
    workflowInput = { target, shotId, animationPlan: plan.content, shotPrompt: current.content };
  } else if (isStoryEntryRun(run)) {
    const entry = trustedStoryEntryContext(run);
    assertStoryEntrySlot(variantId);
    assertStoryEntryProfileCopy(body, entry);
    const fromStorySource = isStorySourceDirectEntry(entry);
    const ids = ["visualGuardrails", storyId, ...(fromStorySource ? [] : [`variant:${variantId}`]), ...(target === "storyboard" ? [planId] : [])];
    const artifacts = currentArtifactContents(run, ids);
    workflowInput = {
      target,
      creatorProfile: entry.creatorProfile,
      visualGuardrails: artifacts.visualGuardrails,
      fullStory: artifacts[storyId],
      ...(fromStorySource ? {} : { variant: artifacts[`variant:${variantId}`] }),
      ...(target === "storyboard" ? { animationPlan: artifacts[planId] } : {})
    };
    storyEntry = storyEntryContextPayload(entry);
  } else {
    assertRunEntryMode(run, "video");
    if (!body.creatorProfile || typeof body.creatorProfile !== "object" || Array.isArray(body.creatorProfile)) {
      throw oneSentenceEditInputError("参考视频的 Run 改剧情或分镜时要带 creatorProfile，用来核对角色边界的签名");
    }
    const ids = ["referenceAnalysis", "sourceScriptReconstruction", "creativeBrief", "visualGuardrails", `variant:${variantId}`, storyId,
      ...(target === "storyboard" ? [planId] : [])];
    const artifacts = currentArtifactContents(run, ids);
    workflowInput = {
      target,
      creatorProfile: body.creatorProfile,
      referenceAnalysis: artifacts.referenceAnalysis,
      sourceScriptReconstruction: artifacts.sourceScriptReconstruction,
      creativeBrief: artifacts.creativeBrief,
      visualGuardrails: artifacts.visualGuardrails,
      variant: artifacts[`variant:${variantId}`],
      fullStory: artifacts[storyId],
      ...(target === "storyboard" ? { animationPlan: artifacts[planId] } : {})
    };
  }
  if (target === "storyboard") {
    // 分镜是当前版本时它依赖的剧情必然也是当前版本（新剧情会把分镜标成过期），这里再核对一次精确版本。
    const storyRevision = requireCurrentArtifact(run, storyId).lineage.revision;
    const dependency = (current.lineage.dependencies || []).find((ref) => ref?.artifactId === storyId);
    if (dependency?.revision !== storyRevision) {
      throw oneSentenceEditBaseChanged("分镜对应的不是当前剧情，请先重新生成分镜", [{ artifactId, storyRevision }]);
    }
  }
  return { projectId, runId, target, variantId, shotId, artifactId, label, current, run, workflowInput, storyEntry };
}

function oneSentenceEditInvalidationFor({ run, target, variantId, artifactId }) {
  const plan = run.latestArtifacts?.[`animationPlan:${variantId}`];
  const roleImages = plan?.lineage?.status === "current" ? chosenRoleImageCount(plan.content) : 0;
  return oneSentenceEditInvalidation(run.latestArtifacts, artifactId, {
    roleImagesLost: target === "story" ? roleImages : 0,
    roleImagesKept: target === "storyboard" ? roleImages : 0
  });
}

// 只出修改稿，不签发任何东西。用户的原话只进这一次模型调用的提示词，不写进 Run、任务记录或日志以外的地方。
async function oneSentenceEditDraft(body) {
  const prepared = await prepareOneSentenceEdit(body, "draft");
  const draft = await workflow.createOneSentenceEdit({
    ...prepared.workflowInput,
    instruction: body.instruction,
    modelOverrides: body.modelOverrides
  }, { storyEntry: prepared.storyEntry });
  // 写稿可能要一两分钟：写完再核对一次基准版本，免得交出一份已经过期的修改稿。
  const latest = await productionStateStore.loadRun({ projectId: prepared.projectId, runId: prepared.runId, includeContent: false });
  const now = latest.latestArtifacts?.[prepared.artifactId]?.lineage;
  if (now?.revision !== prepared.current.lineage.revision || now?.status !== "current") {
    throw oneSentenceEditBaseChanged(`写修改稿期间${prepared.label}已经更新，这份修改稿作废，请重新说一次`, [{ artifactId: prepared.artifactId }]);
  }
  return {
    ...draft,
    artifactId: prepared.artifactId,
    variantId: prepared.variantId,
    baseRevision: prepared.current.lineage.revision,
    invalidation: draft.decision === "edit" ? oneSentenceEditInvalidationFor(prepared) : null
  };
}

// 采纳：服务端拿当前版本把同一组修改重新应用一遍、重新走签发校验，结果摘要必须等于修改稿上的那个，
// 才以与上一版完全相同的依赖签发新版本（剧情 Run 因此仍能导出 3.1 测试包）。分镜签发新的媒体命名空间。
async function adoptOneSentenceEdit(body) {
  const prepared = await prepareOneSentenceEdit(body, "adopt");
  const resultDigest = String(body.resultDigest || "");
  if (!/^[0-9a-f]{64}$/u.test(resultDigest)) throw oneSentenceEditInputError("resultDigest 必须是修改稿上的 64 位摘要");
  let applied;
  try {
    applied = workflow.applyOneSentenceEditPatches({ ...prepared.workflowInput, patches: body.patches }, { storyEntry: prepared.storyEntry });
  } catch (error) {
    if (!(error instanceof OutputContractError)) throw error;
    throw new ProductionStateError(`这份修改稿在当前版本上执行不了：${error.message}`, {
      code: "ONE_SENTENCE_EDIT_RESULT_MISMATCH", httpStatus: 409, details: error.details
    });
  }
  if (applied.resultDigest !== resultDigest) {
    throw new ProductionStateError("重新应用修改得到的结果与修改稿不一致，这份修改稿作废，请重新说一次", {
      code: "ONE_SENTENCE_EDIT_RESULT_MISMATCH", httpStatus: 409,
      details: [{ artifactId: prepared.artifactId, expectedDigest: resultDigest, actualDigest: applied.resultDigest }]
    });
  }
  const committed = await productionStateStore.commitArtifact({
    projectId: prepared.projectId,
    runId: prepared.runId,
    artifactId: prepared.artifactId,
    artifactType: prepared.current.lineage.artifactType,
    requestId: `one-sentence-edit-${randomUUID()}`,
    content: applied.content,
    dependencies: prepared.current.lineage.dependencies || [],
    expectedCurrentRevision: prepared.current.lineage.revision,
    ...(prepared.target === "storyboard" ? { createMediaNamespace: true } : {})
  });
  return {
    target: prepared.target,
    artifactId: prepared.artifactId,
    lineage: committed.lineage,
    staleArtifactIds: committed.staleArtifactIds || []
  };
}

// 剧情入口的完整剧情。与 /api/full-story 路由同一套候选绑定与前后复核，只是候选按剧情入口
// 的严格 Schema 校验，并把 storyEntry 交给 workflow（它决定提示词与角色边界摘要）。
// 不注册成 HTTP 路由：只能经由 fullStory 任务、在服务端确认是剧情 Run 之后调用。
async function storyEntryFullStory(body, { request, storyEntry }) {
  if (body?.targetDurationSeconds !== undefined && !isValidStoryDurationSeconds(body.targetDurationSeconds)) {
    throw new InputError(
      `targetDurationSeconds 必须是 ${STORY_DURATION_MIN_SECONDS}-${STORY_DURATION_MAX_SECONDS} 之间的整数秒`
    );
  }
  const validateBoundCandidate = (candidate) => {
    ensureStoryEntryCandidateContract(candidate, { path: "selectedCandidate" });
    ensureThemeVariantsMatchProfile({ variants: [candidate] }, body?.creatorProfile, null, body?.visualGuardrails);
    return candidate;
  };
  const candidateBinding = await resolveFullStoryCandidateBinding({
    headers: request?.headers || {},
    body,
    loadRun: (input) => productionStateStore.loadRun(input),
    validateCandidate: validateBoundCandidate
  });
  const result = await workflow.createFullStory(candidateBinding.input, {
    traceContext: await fullStoryModelOutputTrace(request, candidateBinding.input),
    storyEntry
  });
  await assertFullStoryCandidateBindingCurrent(candidateBinding, {
    loadRun: (input) => productionStateStore.loadRun(input),
    validateCandidate: validateBoundCandidate
  });
  return result;
}

// 「粘贴完整故事」的可翻拍镜头（fullStory:V1）：原文直接拆场。没有候选，所以没有候选绑定的
// 前后复核；storySource 与 visualGuardrails 由任务管理器按冻结依赖在调用前后复检。
// 剧情准备的第 ② 步与分场页「重新拆分」用的独立 fullStory 任务都走这一个函数。
async function storyEntrySourceFullStory(body, { request, storyEntry }) {
  if (body?.targetDurationSeconds !== undefined && !isValidStoryDurationSeconds(body.targetDurationSeconds)) {
    throw new InputError(
      `targetDurationSeconds 必须是 ${STORY_DURATION_MIN_SECONDS}-${STORY_DURATION_MAX_SECONDS} 之间的整数秒`
    );
  }
  return workflow.createFullStory(body, {
    traceContext: await fullStoryModelOutputTrace(request, body, STORY_ENTRY_VARIANT_ID),
    storyEntry
  });
}

// 剧情入口的 4.0 分镜。与 /api/animation-plan 路由同一份输入检查与提示词采集外壳。
// 剧情 Run 只有 V1 这一个故事位，采集与调试侧车的标签都用它（粘贴原文的 Run 没有候选可取 id）。
async function storyEntryAnimationPlan(body, { request, storyEntry }) {
  if (body?.characterExpressionRules !== undefined && !isValidCharacterExpressionRules(body.characterExpressionRules)) {
    throw new InputError(`characterExpressionRules 必须是不超过 ${CHARACTER_EXPRESSION_RULES_MAX_CHARS} 字符的字符串`);
  }
  assertCharacterArtStyleInput(body);
  return animationPromptCapture.run({
    route: "/api/animation-plan",
    variantId: STORY_ENTRY_VARIANT_ID,
    provider: String(body?.modelOverrides?.animationPlan?.provider || stageDefaults.animationPlan.provider || ""),
    traceContext: await animationPlanModelOutputTrace(request, body, STORY_ENTRY_VARIANT_ID)
  }, () => workflow.createAnimationPlanWithMetadata(body, { storyEntry }));
}

// 媒体阶段的角色边界校验。参考视频 Run 逐字沿用原来的调用（请求体里经过 digest 复核的副本）；
// 剧情 Run 一律取服务端 Run 里的固定角色设定与 current visualGuardrails，按剧情入口的摘要验。
function verifyBoundaryForMedia(productionMedia, body) {
  if (!productionMedia?.storyEntry) return workflow.assertGlobalCharacterBoundary(body);
  const guardrails = productionMedia.latestArtifacts?.visualGuardrails;
  if (guardrails?.lineage?.status !== "current") {
    throw new ProductionStateError("缺少 current Artifact：visualGuardrails", { code: "TASK_DEPENDENCY_MISSING", httpStatus: 409 });
  }
  return workflow.assertGlobalCharacterBoundary(
    { creatorProfile: productionMedia.storyEntry.creatorProfile, visualGuardrails: guardrails.content },
    { storyEntry: storyEntryContextPayload(productionMedia.storyEntry) }
  );
}

function sameLineageRefs(left, right) {
  const normalize = (items) => (Array.isArray(items) ? items : [])
    .map((item) => ({
      artifactId: String(item?.artifactId || ""),
      revision: String(item?.revision || ""),
      contentDigest: String(item?.contentDigest || "")
    }))
    .sort((a, b) => a.artifactId.localeCompare(b.artifactId));
  return contentDigest(normalize(left)) === contentDigest(normalize(right));
}

async function attachBrowserWorkspaceRun(workspace, run, pageId) {
  try {
    await browserWorkspaceStore.attachRun(workspace.id, {
      projectId: run.projectId,
      runId: run.runId,
      expectedGeneration: workspace.generation,
      pageId,
      replaceExisting: true
    });
  } catch (error) {
    // A file switch while create/import was pending must not leave an orphan
    // Run or let its response attach to the new video's page.
    await browserWorkspaceCleanup.cleanup({ projectId: run.projectId, runId: run.runId, workspaceId: workspace.id });
    throw error;
  }
}

async function resolveProductionMediaContext(body = {}, { required = false } = {}) {
  const context = body.productionContext;
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    if (!required) return null;
    throw new ProductionStateError("当前媒体生成请求缺少 Animation Plan lineage", {
      code: "MEDIA_LINEAGE_REQUIRED",
      httpStatus: 409
    });
  }
  const projectId = safeIdentifier(context.projectId, "productionContext.projectId");
  const runId = safeIdentifier(context.runId, "productionContext.runId");
  const planArtifactId = normalizeArtifactId(context.planArtifactId);
  const planRevision = safeIdentifier(context.planRevision, "productionContext.planRevision");
  const planDigest = String(context.planDigest || "").trim().toLowerCase();
  const mediaNamespace = String(context.mediaNamespace || "").trim();
  const run = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
  const currentEntry = run.latestArtifacts?.[planArtifactId];
  const current = currentEntry?.lineage;
  if (
    !current
    || current.artifactType !== "animationPlan"
    || !planArtifactId.startsWith("animationPlan:")
    || current.status !== "current"
    || current.revision !== planRevision
    || current.contentDigest !== planDigest
    || current.mediaNamespace !== mediaNamespace
  ) {
    throw new ProductionStateError("Animation Plan 已更新，拒绝把媒体写入旧版本", {
      code: "MEDIA_PLAN_LINEAGE_STALE",
      httpStatus: 409,
      details: [{
        artifactId: planArtifactId,
        expectedRevision: planRevision,
        actualRevision: current?.revision || null
      }]
    });
  }
  // 镜头视频与角色参考图都从这里取 Plan：旧 2.0/3.0 Plan 在动任何媒体之前就 409。
  assertSupportedAnimationPlan(currentEntry.content);
  const namespaceSegments = mediaNamespace.split("/").map((segment) => safeIdentifier(segment, "mediaNamespace"));
  if (namespaceSegments.length !== 3) {
    throw new ProductionStateError("mediaNamespace 格式无效", {
      code: "MEDIA_NAMESPACE_INVALID"
    });
  }
  const publicNamespace = namespaceSegments.join("/");
  const planAspectRatio = requireAnimationPlanAspectRatio(
    currentEntry?.content?.productionStrategy?.targetAspectRatio,
    "当前 Animation Plan productionStrategy.targetAspectRatio"
  );
  const videoOutputRoot = path.join(publicDir, "generated-videos", ...namespaceSegments);
  let workspaceMediaLifetime = null;
  if (run.metadata?.browserWorkspaceId) {
    // The worker may outlive this Node process. Its local lifetime file guards
    // final writes; create the output directory while the Run is still locked.
    await productionRunCoordinator.withRunLock(projectId, runId, async () => {
      await productionStateStore.readManifest(projectId, runId);
      await fs.mkdir(videoOutputRoot, { recursive: true });
    });
    workspaceMediaLifetime = {
      workRoot: path.join(productionStateStore.runDirectory(projectId, runId), "media-work"),
      lifetimeFile: productionStateStore.manifestPath(projectId, runId)
    };
  }
  return {
    projectId,
    runId,
    planArtifactId,
    planEntry: currentEntry,
    latestArtifacts: run.latestArtifacts || {},
    imageOutputRoot: path.join(publicDir, "generated-images", ...namespaceSegments),
    imagePublicBasePath: `/generated-images/${publicNamespace}`,
    videoOutputRoot,
    workspaceMediaLifetime,
    videoPublicBasePath: `/generated-videos/${publicNamespace}`,
    filenamePrefix: `${safeIdentifier(planRevision, "planRevision")}-${planDigest.slice(0, 12)}`,
    planAspectRatio,
    // 剧情 Run 才有；媒体阶段据此按剧情入口的摘要验角色边界（verifyBoundaryForMedia）。
    storyEntry: isStoryEntryRun(run) ? trustedStoryEntryContext(run) : null
  };
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function requireNonNegativeInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new ProductionStateError(`${label} 必须是非负整数`, {
      code: "TASK_INPUT_INVALID",
      httpStatus: 400
    });
  }
  return number;
}

function stripReferenceImageData(value = {}) {
  const copy = structuredClone(value && typeof value === "object" ? value : {});
  delete copy.referenceImageDataUrl;
  delete copy.referenceAudioClips;
  return copy;
}

async function streamCharacterReferenceImages(request, response) {
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive"
  });
  const send = (event, data) => {
    response.write(`event: ${event}\n`);
    response.write(`data: ${JSON.stringify(data)}\n\n`);
  };
  const streamAbort = new AbortController();
  try {
    const body = await readJson(request);
    if (body.productionContext?.projectId && body.productionContext?.runId) {
      const durableInput = await legacyCharacterImageTaskInput(body);
      if (directRequestSpecs.has(body)) directRequestSpecs.set(durableInput,directRequestSpecs.get(body));
      const created = await durableTaskManager.createTask({
        ...taskDefinitionForRequest({
          projectId: body.productionContext.projectId,
          runId: body.productionContext.runId,
          kind: "characterReferenceImages",
          input: durableInput
        }),
        requestBytes: Buffer.byteLength(JSON.stringify(body || {}), "utf8")
      });
      send("progress", {
        type: "start",
        message: `角色参考图任务${created.reused ? "已重新接管" : "已创建"}…`,
        provider: created.task.modelSnapshot?.imageGeneration?.provider || defaultImageProvider,
        model: created.task.modelSnapshot?.imageGeneration?.model || defaultImageModel,
        count: durableInput.count,
        prompt: durableInput.prompt
      });
      await streamDurableCharacterImageTask(created.task, send, response, durableInput.prompt);
      return;
    }
    const productionMedia = await resolveProductionMediaContext(body, { required: true });
    const visualGuardrails = workflow.assertGlobalCharacterBoundary(body);
    const imageSetting = resolveImageGenerationSetting(body);
    const client = requireConfiguredImageClient(imageSetting.provider);
    const count = Math.max(1, Math.min(imageSetting.maxImages, Math.round(Number(body.count) || 1)));
    const imageModel = imageSetting.model;
    // 浏览器正常总会送 prompt（用户可编辑）；这里是它为空时的回退，画风取 4.0 分镜签发的
    // productionStrategy.artStyle（与浏览器预览同一份模板）。
    const prompt = String(body.prompt || "").trim()
      || buildCharacterReferenceImagePrompt(
        body.characterReference,
        count,
        {
          withReferenceImage: Boolean(body.referenceImageDataUrl),
          artStyle: body.animationPlan?.productionStrategy?.artStyle
        }
      );
    // 角色参考图是用户可改写提示词的环节：边界偏差只提醒，不阻断本次生成。
    // 镜头视频（/api/generate-shot-video）自 2026-10-25 起同样只提醒。
    const boundaryWarnings = [
      characterReferenceBoundaryMismatch(body.characterReference, visualGuardrails),
      characterPromptBoundaryMismatch(prompt, visualGuardrails, {
        characterName: body.characterReference?.characterName || ""
      })
    ].filter(Boolean);
    send("progress", {
      type: "start",
      message: `正在调用 ${imageSetting.provider} ${imageModel} 生成 ${count} 张角色参考图…`,
      provider: imageSetting.provider,
      model: imageModel,
      count,
      prompt
    });
    if (boundaryWarnings.length) {
      send("progress", {
        type: "boundary-warning",
        characterName: body.characterReference?.characterName || "",
        message: `${CHARACTER_BOUNDARY_WARNING_PREFIX}${boundaryWarnings.join("；")}`
      });
    }
    const onDisconnect = () => {
      if (!response.writableEnded) {
        streamAbort.abort(Object.assign(new Error("客户端已断开连接，已中止图片生成。"), { code: "CLIENT_DISCONNECTED" }));
      }
    };
    response.on("close", onDisconnect);
    if (response.destroyed && !response.writableEnded) onDisconnect();
    try {
      await runWithDurableTaskContext(
        { taskId: `stream-image-${randomUUID()}`, signal: streamAbort.signal },
        () => client.generateImagesStream({
          ...(imageSetting.provider === "LibTV" ? { libTvRunId: productionMedia.runId } : {}),
          ...(["Lovart", "Dreamina"].includes(imageSetting.provider) ? {runId:productionMedia.runId, accountVersion:body.accountVersion} : {}),
          referenceImageDataUrl: body.referenceImageDataUrl,
          characterReference: body.characterReference,
          count,
          prompt,
          model: imageModel
        }, async (event) => {
          if (streamAbort.signal.aborted) return;
          if (event.type === "image_generation.partial_succeeded") {
            const image = await persistGeneratedImage(event, body.characterReference, productionMedia);
            send("image", {
              type: "image",
              imageIndex: Number(event.image_index) || 0,
              characterName: body.characterReference?.characterName || "",
              provider: event.provider || imageSetting.provider,
              model: event.model || imageModel,
              created: event.created || Math.round(Date.now() / 1000),
              size: event.size || image.size || "",
              url: image.url,
              filename: image.filename,
              prompt
            });
            return;
          }
          if (event.type === "image_generation.partial_failed") {
            send("image-error", streamErrorPayload(event.error, "单张图片生成失败", {
              type: "image-error",
              imageIndex: Number(event.image_index) || 0,
              code: event.error?.code || ""
            }));
            return;
          }
          if (event.type === "image_generation.completed") {
            send("completed", {
              type: "completed",
              usage: event.usage || {},
              provider: event.provider || imageSetting.provider,
              model: event.model || imageModel
            });
            return;
          }
          if (event.error) {
            send("error", streamErrorPayload(event.error, "图片生成失败"));
          }
        })
      );
      if (!streamAbort.signal.aborted) send("done", { type: "done" });
    } finally {
      response.off("close", onDisconnect);
    }
  } catch (error) {
    if (!response.writableEnded && !response.destroyed && !streamAbort.signal.aborted) {
      send("error", streamErrorPayload(error, "角色参考图生成失败"));
    }
  } finally {
    response.end();
  }
}

async function legacyCharacterImageTaskInput(body) {
  const projectId = safeIdentifier(body.productionContext.projectId, "projectId");
  const runId = safeIdentifier(body.productionContext.runId, "runId");
  const planArtifactId = normalizeArtifactId(body.productionContext.planArtifactId);
  const variantId = safeIdentifier(
    body.selectedVariant?.id || planArtifactId.slice("animationPlan:".length),
    "variantId"
  );
  const run = await productionStateStore.loadRun({ projectId, runId, includeContent: true });
  // 读任何 Plan 字段（角色参考项、画风）之前先拦旧版分镜：旧 Plan 一律 409，不因角色对不上先报 400。
  const plan = assertSupportedAnimationPlan(requireCurrentArtifact(run, planArtifactId).content);
  let roleIndex = Number(body.roleIndex);
  if (!Number.isInteger(roleIndex) || roleIndex < 0) {
    const characterName = String(body.characterReference?.characterName || "").trim();
    roleIndex = (plan.characterReferencePrompts || []).findIndex((item) => (
      String(item.characterName || "").trim() === characterName
    ));
  }
  roleIndex = requireNonNegativeInteger(roleIndex, "roleIndex");
  const imageSetting = resolveImageGenerationSetting(body);
  const count = Math.max(1, Math.min(imageSetting.maxImages, Math.round(Number(body.count) || 1)));
  const characterReference = plan.characterReferencePrompts?.[roleIndex] || body.characterReference;
  return {
    ...body,
    variantId,
    roleIndex,
    count,
    prompt: String(body.prompt || "").trim()
      || buildCharacterReferenceImagePrompt(characterReference, count, {
        withReferenceImage: Boolean(body.referenceImageDataUrl),
        artStyle: plan.productionStrategy?.artStyle
      })
  };
}

async function streamDurableCharacterImageTask(initialTask, send, response, prompt) {
  let task = initialTask;
  const delivered = new Set();
  while (["queued", "running"].includes(task.status)) {
    for (const result of task.progress?.results || []) {
      const key = `${result.status}:${result.imageIndex}`;
      if (delivered.has(key)) continue;
      delivered.add(key);
      if (result.status === "ready") send("image", { ...result, type: "image", prompt });
      else if (result.status === "error") send("image-error", { ...result, type: "image-error" });
    }
    if (response.destroyed || response.writableEnded) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
    task = await durableTaskStore.getTask({
      projectId: task.projectId,
      runId: task.runId,
      taskId: task.taskId
    });
  }
  for (const result of task.progress?.results || []) {
    const key = `${result.status}:${result.imageIndex}`;
    if (delivered.has(key)) continue;
    delivered.add(key);
    if (result.status === "ready") send("image", { ...result, type: "image", prompt });
    else if (result.status === "error") send("image-error", { ...result, type: "image-error" });
  }
  if (task.status === "completed") {
    for (const notice of task.notices || []) send("progress", { type: "boundary-warning", message: notice });
    send("completed", {
      type: "completed",
      usage: task.usage || {},
      provider: task.modelSnapshot?.imageGeneration?.provider || defaultImageProvider,
      model: task.modelSnapshot?.imageGeneration?.model || defaultImageModel,
      partialSuccess: Boolean(task.progress?.partialSuccess)
    });
    send("done", { type: "done" });
    return;
  }
  send("error", {
    type: "error",
    code: task.error?.code || "TASK_FAILED",
    error: task.error?.message || `任务以 ${task.status} 结束`
  });
}

// outputFormat：这次请求的图片格式（场景图用 JPEG）；若事件自带 mime_type 则以真实返回格式为准。
async function persistGeneratedImage(event, characterReference = {}, productionMedia = null, { outputFormat = "" } = {}) {
  const outputRoot = productionMedia?.imageOutputRoot || path.join(publicDir, "generated-images");
  const stamp = new Date().toISOString().replace(/[-:.]/gu, "").replace(/Z$/u, "");
  const name = safeSegment(characterReference.characterName || "character");
  const index = Number(event.image_index) || 0;
  const extension = extensionForImage(extensionFromMimeType(event.mime_type) || outputFormat || config.jimeng.outputFormat || "png");
  const prefix = productionMedia?.filenamePrefix ? `${productionMedia.filenamePrefix}-` : "";
  const filename = `${prefix}${name}-reference-${stamp}-${index + 1}${extension}`;
  const file = path.join(outputRoot, filename);
  let bytes;
  if (event.b64_json) {
    bytes = Buffer.from(stripDataUrlPrefix(event.b64_json), "base64");
  } else if (event.url) {
    const imageResponse = await fetch(event.url, { signal: AbortSignal.timeout(60_000) });
    if (!imageResponse.ok) throw new JimengImageProviderError(`下载生成图片失败（${imageResponse.status}）`);
    bytes = Buffer.from(await imageResponse.arrayBuffer());
  } else {
    throw new JimengImageProviderError("图片生成事件没有返回图片数据");
  }
  const write = async () => {
    await fs.mkdir(outputRoot, { recursive: true });
    await fs.writeFile(file, bytes);
  };
  if (productionMedia) {
    // Downloading is outside the lock. A page close may remove the Run while
    // the provider is returning an image; it must not recreate deleted files.
    await productionRunCoordinator.withRunLock(productionMedia.projectId, productionMedia.runId, async () => {
      await productionStateStore.readManifest(productionMedia.projectId, productionMedia.runId);
      await write();
    });
  } else await write();
  return {
    filename,
    url: `${productionMedia?.imagePublicBasePath || "/generated-images"}/${filename}`,
    path: file,
    size: event.size || ""
  };
}

function parseStaticRange(header, size) {
  if (!header) return null;
  if (size <= 0) return false;
  const match = /^bytes=(\d*)-(\d*)$/u.exec(String(header).trim());
  if (!match || (!match[1] && !match[2])) return false;
  const suffix = !match[1];
  const start = suffix ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = suffix || !match[2] ? size - 1 : Math.min(size - 1, Number(match[2]));
  if (suffix && Number(match[2]) === 0) return false;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return false;
  return { start, end };
}

async function serveStatic(pathname, request, response, headOnly) {
  let decodedPath;
  try {
    decodedPath = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  } catch {
    return json(response, 400, { ok: false, error: "请求路径编码无效" });
  }
  const file = path.resolve(publicDir, decodedPath);
  if (!file.startsWith(`${publicDir}${path.sep}`) && file !== path.join(publicDir, "index.html")) return json(response, 403, { ok: false, error: "禁止访问" });
  let stat = null;
  try {
    stat = await fs.stat(file);
  } catch {
    stat = null;
  }
  if (!stat?.isFile()) {
    if (
      path.extname(decodedPath)
      || decodedPath.startsWith("generated-videos/")
      || decodedPath.startsWith("generated-images/")
    ) {
      return json(response, 404, { ok: false, error: "文件不存在" });
    }
    try {
      const body = await fs.readFile(path.join(publicDir, "index.html"));
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-length": body.length
      });
      response.end(headOnly ? undefined : body);
    } catch {
      json(response, 404, { ok: false, error: "页面不存在" });
    }
    return;
  }

  let handle = null;
  try {
    handle = await fs.open(file, "r");
    const size = stat.size;
    const rangeHeader = request?.headers?.range;
    const range = parseStaticRange(rangeHeader, size);
    if (range === false) {
      response.writeHead(416, {
        "content-range": `bytes */${size}`,
        "accept-ranges": "bytes",
        "cache-control": "no-cache"
      });
      response.end();
      return;
    }
    const contentType = mime(path.extname(file));
    if (size === 0) {
      response.writeHead(200, {
        "content-type": contentType,
        "content-length": 0,
        "accept-ranges": "bytes",
        "cache-control": "no-cache"
      });
      response.end();
      return;
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? size - 1;
    const length = end - start + 1;
    response.writeHead(range ? 206 : 200, {
      "content-type": contentType,
      "content-length": length,
      "accept-ranges": "bytes",
      "cache-control": "no-cache",
      ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {})
    });
    if (headOnly) {
      response.end();
      return;
    }
    await pipeline(handle.createReadStream({ start, end, autoClose: false }), response);
  } catch (error) {
    const code = error?.code;
    if (code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET" || code === "EPIPE") {
      if (!response.destroyed) response.destroy();
      return;
    }
    if (response.headersSent) response.destroy(error);
    else json(response, 500, { ok: false, error: "读取静态资源失败" });
  } finally {
    await handle?.close().catch(() => {});
  }
}

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function streamErrorPayload(error = {}, fallbackMessage, extra = {}) {
  const source = error && typeof error === "object" ? error : {};
  // 原来先用 inferCompilerErrorStage 识别编译器错误；三个编译器已删除，能走到这里的错误都只剩
  // 自带的 stage。状态码与 metadata 的判定照搬原来 server-error.js 里那两个函数，逐字不变。
  const stage = String(source.stage || "");
  const status = streamErrorStatus(source, stage);
  const metadata = streamErrorMetadata(source);
  return {
    type: "error",
    ...extra,
    error: source.message || source.code || fallbackMessage,
    ...(status ? { status } : {}),
    ...(stage ? { stage } : {}),
    ...(source.category ? { category: String(source.category) } : {}),
    ...(metadata ? { metadata } : {}),
    ...(source.code ? { code: String(source.code) } : {})
  };
}

function streamErrorStatus(error = {}, stage = "") {
  const explicitStatus = Number(error.status || error.statusCode);
  if (Number.isInteger(explicitStatus) && explicitStatus >= 400 && explicitStatus <= 599) return explicitStatus;
  if (error instanceof ProductionStateError) return error.httpStatus;
  if (stage) {
    const category = String(error.category || error.details?.category || error.metadata?.category || "protocol").toLowerCase();
    if (category === "config" || category === "input") return 400;
    if (category === "timeout") return 504;
    return 502;
  }
  if (
    error instanceof InputError
    || error instanceof JimengImageConfigError
    || error instanceof GeminiImageConfigError
    || error instanceof ShotVideoConfigError
  ) return 400;
  if (error.name === "AbortError" || error.name === "TimeoutError") return 504;
  return 502;
}

function streamErrorMetadata(error = {}) {
  if (error.metadata && typeof error.metadata === "object" && !Array.isArray(error.metadata)) {
    return sanitizePublicMetadata(error.metadata);
  }
  if (error.details?.metadata && typeof error.details.metadata === "object" && !Array.isArray(error.details.metadata)) {
    return sanitizePublicMetadata(error.details.metadata);
  }
  return null;
}

function mime(extension) {
  return ({
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg"
  })[String(extension || "").toLowerCase()] || "application/octet-stream";
}

function safeSegment(value) {
  return String(value || "item")
    .trim()
    .replace(/\s+/gu, "-")
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 48) || "item";
}

function stripDataUrlPrefix(value) {
  return String(value || "").replace(/^data:[^;,]+;base64,/u, "");
}

function extensionFromMimeType(mimeType) {
  const normalized = String(mimeType || "").trim().toLowerCase().split(";")[0].trim();
  if (normalized === "image/jpeg" || normalized === "image/jpg") return "jpeg";
  if (normalized === "image/webp") return "webp";
  if (normalized === "image/png") return "png";
  return "";
}

function extensionForImage(format) {
  const normalized = String(format || "png").toLowerCase().replace(/^\./u, "");
  if (normalized === "jpg" || normalized === "jpeg") return ".jpg";
  if (normalized === "webp") return ".webp";
  return ".png";
}
