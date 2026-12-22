import { setNodeImage } from "./material-history.js";
import { cameraSource, panoramaAsset, loadCanvasImage } from "./canvas-panorama.js";
import { lastVideoFrameAsset } from "./storyboard-media-toolbar.js";
import { canvasCreditCheck, creditDecision, queryLibTvCredits } from "./libtv-credits.js";
import { mountCanvasAccount, answerLovartQuote } from "./canvas-account.js";
import { classifyShotVideoToast, createCanvasToastController, formatSlotSyncToast } from "./canvas-toast.js";
import { canvasParameterSummary, closeCanvasModelMenu, mediaModelIcon, refreshCanvasParameterMenu, showCanvasModelMenu, showCanvasParameterMenu } from "./canvas-model-menu.js";
import {
  isStoryboardPlan, legacyAnimationPlanMessage, legacyAnimationPlanVersion, shotPromptTarget, STORYBOARD_PLAN_VERSION,
  storyboardPromptArtifactId, storyboardPromptMatches
} from "./storyboard-plan.js";
import { canvasRequest, canvasWriter, captureCanvas, mergeCanvasVideoParameters, restoreCanvas } from "./storyboard-canvas-draft.js";
import { canvasDefaultNodes } from "./storyboard-canvas.js";
import {
  connectedPromptImages,
  preparePromptImages,
  preparePromptVideos,
  promptImageRoles,
  promptImagesDigest,
  promptReferencesDigest,
  samePromptAudios,
  samePromptImages,
  samePromptVideos
} from "./shot-prompt-images.js";
import { inspectReferenceVideo } from "./canvas-reference-video.js";
import { inspectReferenceAudio, normalizeReferenceAudioDataUrl } from "./canvas-reference-audio.js";
import { composedShotPrompt, shotNodeInputs } from "./storyboard-material-nodes.js";
import { buildCanvasShotImagePrompt, normalizeImageReferenceMode } from "./canvas-shot-image-prompt.js";
import { storyboardCanvasHtml, mountStoryboardCanvas } from "./storyboard-canvas.js";
import { renderStoryboard } from "./storyboard-render.js";
import { dotList, factSheet } from "./fact-sheet.js";
const storyboardPromptRequests = new Map();
const pendingTailFrames = new WeakMap();
import { formatStageUsageSuffix, mergeStageUsage } from "./token-usage-format.js";
import { storyPackageFilename } from "./export-filename.js";
import { isNarrativeFullStory } from "./full-story-format.js";
import { downloadProductionPackage } from "./production-package-download.js";
import {
  CANDIDATE_REVIEW_CONFIDENCE_LABELS,
  CANDIDATE_REVIEW_DIMENSION_LABELS,
  CANDIDATE_REVIEW_LITERAL_DEPENDENCY_LABELS,
  CANDIDATE_REVIEW_OVERRIDE_LABELS,
  CANDIDATE_REVIEW_SPECIAL_DEFECT_LABELS,
  CANDIDATE_REVIEW_TIERS,
  FULL_STORY_PRECHECK_REASON_LABELS,
  PROMISE_CHECK_STATUS_LABELS,
  PROMISE_SOURCE_LABELS,
  SOURCE_SCAFFOLD_COPY_SCORE,
  STORY_QUALITY_ISSUE_TYPE_LABELS,
  candidateReviewHeadline,
  storyQualityRepairableItems,
  storyReviewHeadline,
  storyReviewMetrics
} from "./story-review-metrics.js";
import {
  createDirectorArtifactSynchronizer,
  directorControlView,
  directorTaskView,
  storyPipelineTaskView
} from "./director-pipeline-ui.js";
import {
  STORY_ENTRY_MODE,
  STORY_ENTRY_VARIANT_ID,
  STORY_MODE_CHARACTER_ONLY,
  STORY_MODE_FULL_TEXT,
  STORY_SOURCE_TEXT_MAX_CHARS,
  normalizeStorySource,
  normalizeStoryText,
  storyTextLength
} from "./story-entry.js";
import { fullStoryControlView, fullStoryTaskView } from "./full-story-control-ui.js";
import { fullStoryDossierHtml, switchFullStoryDossierTab } from "./full-story-dossier-ui.js";
import {
  REFERENCE_REWRITE_PROVIDERS,
  REFERENCE_REWRITE_STAGE,
  SOURCE_TRANSCRIPT_ARTIFACT_ID,
  estimatedContactSheetFrameCount,
  isScriptThemeVariants,
  isScriptVariant,
  scriptVariantsMarkdown
} from "./reference-rewrite.js";
import {
  frameStripMoreHtml,
  scriptVariantCardsHtml,
  scriptVariantOriginalHtml,
  scriptVariantSummaryHtml,
  sourceTranscriptCardHtml,
  toggleScriptVariantSummaryFold
} from "./reference-rewrite-ui.js";
import {
  isActiveTask, latestTaskForTarget, rememberTaskSnapshot, taskStatusView, taskErrorMessage
} from "./task-status-ui.js";
import { buildCharacterReferenceImagePrompt } from "./character-reference-prompt.js";
import {
  CHARACTER_REFERENCE_AUDIO_MAX_SECONDS,
  CHARACTER_REFERENCE_AUDIO_MIN_SECONDS,
  characterReferenceAudioClips,
  shotRelatedCharacterAudioClips,
  validateCharacterReferenceAudioClips
} from "./character-reference-audio.js";
import {
  ALL_REFERENCE_MAX_AUDIOS,
  ALL_REFERENCE_MAX_IMAGES,
  ALL_REFERENCE_MAX_VIDEO_BYTES,
  ALL_REFERENCE_MAX_REQUEST_BYTES,
  ALL_REFERENCE_MAX_VIDEOS,
  ALL_REFERENCE_MEDIA_MAX_SECONDS,
  ALL_REFERENCE_MEDIA_MIN_SECONDS,
  ALL_REFERENCE_MEDIA_TOTAL_SECONDS,
  resolveAllReferenceLimits
} from "./all-reference-limits.js";
import {
  SHOT_VIDEO_RESOLUTION_STORAGE_KEY,
  dreaminaDirectVideoReferenceLimits,
  shotVideoResolutionOptions
} from "./shot-video-resolutions.js";
import { META_VIDEO_MODEL, metaVideoReferenceIssue } from "./meta-video.js";
import {
  GEMINI_MODELS,
  geminiDefaultThinkingLevel,
  geminiSupportedThinkingLevels,
  geminiThinkingLevelLabel,
  normalizeGeminiThinkingLevel
} from "./gemini-models.js";
import {
  GEMINI_IMAGE_MODELS,
  CANVAS_IMAGE_RATIOS, GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS, DREAMINA_SUPPORTED_ASPECT_RATIOS, canvasGeminiImageSizes, canvasDreaminaImageSizes, geminiImageAspectRatioFromSize, jimengCanvasDimensions,
  GEMINI_IMAGE_MODEL_LABELS,
  GEMINI_IMAGE_PROVIDER,
  IMAGE_GENERATION_PROVIDERS, LOCAL_FLUX_MODEL, localFluxDimensions,
  imageGenerationProviderLabel,
  imageGenerationProviderShortLabel
} from "./gemini-image-models.js";
import { GEMINI_OMNI_VIDEO_MODELS, geminiOmniReferenceIssue } from "./gemini-omni-video.js";
import { VEO_VIDEO_MODELS, veoDurationConstraintIssue, veoReferenceIssue } from "./veo-video.js";
import { LOCAL_H3_VIDEO_MODELS, localH3ModelPreset } from "./local-h3-models.js";
import { DASHSCOPE_MINIMAX_M4 } from "./qwen-models.js";
import { missingShotCharacterReferenceNames, shotRelatedCharacterReferences } from "./shot-reference-images.js";
import { fullStoryShapeWarnings } from "./full-story-shape-metrics.js";
import {
  STORY_DURATION_PRESETS,
  STORY_DURATION_SOURCE,
  resolveStoryDurationTarget,
  storyDurationOptions,
  storyDurationWindow,
  storyOutlineTotalSeconds
} from "./story-duration.js";
import { CHARACTER_EXPRESSION_RULES_STORAGE_KEY } from "./character-expression-rules.js";
import { CHARACTER_ART_STYLE_PRESETS, CHARACTER_ART_STYLE_STORAGE_KEY, DEFAULT_CHARACTER_ART_STYLE, normalizeCharacterArtStyle } from "./character-art-style.js";
import { deriveDirectorProgress, directorAgentChosenVariant } from "./director-agent-progress.js";
import { createDirectorAgentController } from "./director-agent-controller.js";
import { renderDirectorAgentMessages, renderDirectorAgentStatus } from "./director-agent-panel.js";
import { directorAgentEditTarget } from "./director-agent-actions.js";
import { DIRECTOR_PLAN_LIMITS, DIRECTOR_PLAN_TOPICS_LIMITS, formatDirectorPlanMarkdown } from "./director-plan-state.js";
import { createDirectorPlanVideoSession, classifyDirectorPlanMediaFile, directorPlanRequestOptions, prepareDirectorPlanMediaFile } from "./director-plan-media.js";
import { createPlanLibraryUi } from "./director-plan-library-ui.js";
import { createPlanHistoryUi } from "./director-plan-history-ui.js";
import { openLibraryImagePicker } from "./library-image-picker.js";
import { openLibraryAudioPicker } from "./library-audio-picker.js";
import { createDirectorPlanController } from "./director-plan-controller.js";
import {
  renderDirectorPlanAttachments,
  renderDirectorPlanDraftQuotes,
  renderDirectorPlanDraftView,
  renderDirectorPlanMessages,
  renderDirectorPlanSheet,
  renderDirectorPlanUniverseBar,
  summarizeDirectorPlanSheetTrigger,
  extractDisplayFixedName
} from "./director-plan-ui.js";
import { createDraftSelectionPopoverController } from "./director-plan-draft-canvas.js";
import { oneSentenceEditConfirmText, oneSentenceEditTargetLabel, oneSentenceEditWhere, renderOneSentenceEditPreview } from "./one-sentence-edit-ui.js";
import {
  createBrowserWorkspaceClient, creationPreferences, CREATION_PREFERENCES_STORAGE_KEY
} from "./browser-workspace-client.js";
import { createApiRequestError } from "./compiler-observability.js";
import {
  ACTIVE_PRODUCTION_RUN_STORAGE_KEY,
  beginArtifactRequest,
  durableTaskTargetContext,
  emptyProductionState,
  finishArtifactRequest,
  isArtifactRequestCurrent,
  lineageDependency,
  matchingCurrentArtifactLineage,
  planProductionContext,
  productionRequestHeaders,
  productionStateFromRun,
  taskResultIsCurrent
} from "./production-lineage-client.js";
import { isMediaOutputAspectRatio, normalizeAnimationPlanAspectRatio } from "./animation-plan-settings.js";
import {
  LOCATION_REFERENCE_MAX_BYTES,
  locationReferenceErrors,
  locationReferenceSources,
  locationShotIds,
  planLocationReferences,
  shotLocationReferences,
  withLocationReference,
  withoutLocationReference
} from "./location-references.js";
import { LOCATION_IMAGE_MAX_COUNT, buildLocationReferenceImagePrompt, defaultReferenceLocation, locationImageSize } from "./location-reference-prompt.js";
import {
  dropStaleMediaResults,
  previousShotInPlan,
  selectedShotVideoCandidate,
  SHOT_VIDEO_CONTINUITY_NONE,
  SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES,
  shotVideoArtifactIdFor,
  shotVideoContinuityWarnings,
  shotVideoResultKey
} from "./shot-video-continuity.js";
import {
  resolveImportedVariant,
  resolveRestoredVariantId
} from "./variant-restore.js";
import { runtimePromptOverride } from "./video-prompt-profile-ui.js";

const state = {
  // 「从剧情开始」还是「从参考视频开始」。没有 Run 时由首页切换决定；有 Run 时与 Run 元数据一致
  // （切换入口会先清掉当前 Run）。故事草稿只留在输入框里，不进任何浏览器存储。
  entryMode: "video",
  storyMode: STORY_MODE_FULL_TEXT,
  storyDraftStyleBible: null,
  storyDraftStyleBibleManual: false,
  // AI 导演第一步「去配乐与转写」的本机工具状态（/api/health 的 sourceTranscript）。
  sourceTranscriptHealth: { available: false, reason: "正在检查去配乐与转写要用的本机工具…" },
  file: null,
  previewUrl: null,
  videoDataUrl: null,
  frames: [],
  metadata: null,
  output: {},
  characterBoundaryProfile: null,
  variantsRegenerating: false,
  selectedVariantId: null,
  fullStories: {},
  animationPlans: {},
  animationPlanMetadata: {},
  animationAspectRatioDrafts: {},
  animationAspectRatioDefault: "16:9",
  storyDurationTarget: STORY_DURATION_SOURCE,
  backgroundMusicDrafts: {},
  shotVideoResults: {},
  // 镜头视频「之前生成的版本」（2026-10-24）：服务端按当前 Run、当前分镜读回，只在页面内存里；折叠框开没开按镜头记。
  shotVideoHistory: null,
  shotVideoHistoryOpen: {},
  characterReferenceStatuses: {},
  characterAudioStatuses: {},
  locationReferenceStatuses: {},
  taskSnapshots: {},
  directorTaskId: "",
  detachedDirectorTaskId: "",
  directorControlRequest: null,
  storyGenerationRequest: null,
  storyControlRequests: {},
  animationGenerationRequest: null,
  animationControlRequests: {},
  storyTaskStatusVisible: false,
  production: emptyProductionState(),
  characterImageGeneration: {
    open: false,
    running: false,
    selectedIndex: 0,
    resultsTarget: "",
    count: 1,
    referenceImageDataUrl: "",
    referenceImageName: "",
    boundaryWarning: "",
    results: []
  },
  // 场景参考图（空景）弹窗（2026-10-25）：结果只在页面内存里，刷新后不接管生成中的任务。
  locationImageGeneration: {
    open: false,
    running: false,
    locationIndex: 0,
    // 参照地点的序号（字符串，"" 表示不带）。换地点时按同场重算默认值。
    referenceIndex: "",
    resultsTarget: "",
    count: 2,
    results: []
  },
  shotVideoGeneration: {
    open: false,
    running: false,
    shotId: "",
    count: 1,
    validationRevision: 0,
    localH3SkipContextIr: false,
    ttsProvider: "",
    ttsVoice: "",
    ttsSpeed: 1,
    ttsVoiceClone: true,
    ttsLineOverrides: {},
    ttsSynthesizing: false,
    dialogueDriveAudio: null,
    referenceAssets: []
  },
  ttsCatalog: {
    MiniMax: { provider: "MiniMax", label: "MiniMax Speech（去电音云端合成）", configured: false, voices: [{ id: "female-shaonv", label: "少女音色（female-shaonv）" }], defaultVoice: "female-shaonv" },
    MiMo: { provider: "MiMo", label: "MiMo TTS（支持短样音即时克隆）", configured: false, voices: [{ id: "茉莉", label: "茉莉（温柔女声）" }], defaultVoice: "茉莉" },
    LocalTTS: { provider: "LocalTTS", label: "本地 TTS（自定义 HTTP / CLI）", configured: false, voices: [{ id: "default", label: "默认音色" }], defaultVoice: "default" }
  },
  mode: "demo",
  mediaMode: "auto",
  storyModel: "mimo-v2.5-pro",
  animationModel: "mimo-v2.5-pro",
  storyProvider: "MiMo",
  animationProvider: "MiMo",
  analysisProvider: "MiMo",
  analysisModel: "mimo-v2.5",
  modelStages: {},
  hasCustomModelDefaults: false,
  stageHealth: {},
  providers: {},
  modelOverrides: {},
  imageModel: "doubao-seedream-5-0-260128",
  imageProvider: "Jimeng",
  imageProviderConfigured: false,
  nativeVideoMaxBytes: 0,
  running: false,
  storyRunning: false,
  // 展开前体检占用的是「生成完整剧情」这个按钮，但它不是 durable task，
  // 所以与 storyRunning 分开记——混用会让终止/暂停那组控件误以为有任务在跑。
  storyPrecheckRunning: false,
  animationRunning: false
};

const emptyMediaDialogs = Object.fromEntries(
  ["characterImageGeneration", "locationImageGeneration", "shotVideoGeneration"].map((key) => [key, structuredClone(state[key])])
);
const browserWorkspace = createBrowserWorkspaceClient({
  storage: sessionStorage,
  fetch: (...args) => fetch(...args),
  sendBeacon: (...args) => navigator.sendBeacon(...args)
});
let sourceLoading = true;
const STORY_PACKAGE_HELP = "可导入/导出完整剧情与动画镜头生产包，避免重复请求模型。";
let storyPackageFeedbackRevision = 0;
let storyPackageFeedbackContext = "";

function assertWorkspaceCurrent(epoch) {
  if (browserWorkspace.isCurrent(epoch)) return;
  const error = new Error("参考视频已切换，已忽略旧页面数据的迟到响应。");
  error.code = "BROWSER_WORKSPACE_STALE";
  throw error;
}

const $ = (selector) => document.querySelector(selector);
const elements = {
  input: $("#videoInput"), dropzone: $("#dropzone"), uploadTitle: $("#uploadTitle"), uploadHint: $("#uploadHint"),
  videoInfo: $("#videoInfo"), preview: $("#videoPreview"), fileName: $("#fileName"), fileMeta: $("#fileMeta"),
  frames: $("#frames"), frameStatus: $("#frameStatus"), replace: $("#replaceVideo"), transcript: $("#transcript"),
  fixedCharacter: $("#fixedCharacter"), vertical: $("#vertical"), constraints: $("#constraints"), characterArtStyle: $("#characterArtStyle"), characterArtStylePresets: $("#characterArtStylePresets"), variantCount: $("#variantCount"),
  run: $("#runWorkflow"), error: $("#errorMessage"), modelState: $("#modelState"),
  runHint: $("#runWorkflowHint"),
  entryModeVideo: $("#entryModeVideo"), entryModeStory: $("#entryModeStory"),
  storyModeFullText: $("#storyModeFullText"), storyModeCharacterOnly: $("#storyModeCharacterOnly"),
  storySourceField: $("#storySourceField"), storySourceText: $("#storySourceText"), storySourceCounter: $("#storySourceCounter"),
  storySourceStyleBibleRow: $("#storySourceStyleBibleRow"),
  storySourceStyleBibleToggle: $("#storySourceStyleBibleToggle"),
  storySourceStyleBibleLabel: $("#storySourceStyleBibleLabel"),
  storyDialogueCheck: $("#storyDialogueCheck"),
  directorControls: $("#directorControls"), directorStartArrow: $("#directorStartArrow"),
  terminateDirector: $("#terminateDirector"), pauseDirector: $("#pauseDirector"), directorControlHint: $("#directorControlHint"),
  openModelSettings: $("#openModelSettings"), modelSettingsModal: $("#modelSettingsModal"), closeModelSettings: $("#closeModelSettings"),
  directorAgentPanel: $("#directorAgentPanel"), directorAgentModal: $("#directorAgentModal"),
  directorAgentToggle: $("#directorAgentToggle"), closeDirectorAgent: $("#closeDirectorAgent"),
  directorPlanPane: $("#directorPlanPane"), directorEditPane: $("#directorEditPane"),
  directorPlanUniverseBar: $("#directorPlanUniverseBar"), directorPlanBody: $("#directorPlanBody"),
  directorPlanMessages: $("#directorPlanMessages"), directorPlanSheet: $("#directorPlanSheet"),
  directorPlanSheetBackdrop: $("#directorPlanSheetBackdrop"),
  directorPlanMobileSheetBtn: $("#directorPlanMobileSheetBtn"),
  directorPlanMobileSheetLabel: $("#directorPlanMobileSheetLabel"),
  directorPlanMoreWrap: $("#directorPlanMoreWrap"),
  directorPlanMoreBtn: $("#directorPlanMoreBtn"),
  directorPlanMoreMenu: $("#directorPlanMoreMenu"),
  directorPlanDraftView: $("#directorPlanDraftView"), directorPlanComposer: $("#directorPlanComposer"),
  directorPlanAttachments: $("#directorPlanAttachments"), directorPlanMediaStatus: $("#directorPlanMediaStatus"),
  directorPlanInput: $("#directorPlanInput"), directorPlanSend: $("#directorPlanSend"),
  directorPlanSuggestTopics: $("#directorPlanSuggestTopics"), directorPlanStyleBibleToggle: $("#directorPlanStyleBibleToggle"),
  directorPlanFinalReviewToggle: $("#directorPlanFinalReviewToggle"),
  directorPlanBringLeft: $("#directorPlanBringLeft"),
  directorPlanReset: $("#directorPlanReset"), directorPlanCopy: $("#directorPlanCopy"),
  directorAgentEntry: $("#directorAgentEntry"), directorAgentSteps: $("#directorAgentSteps"), directorAgentBusy: $("#directorAgentBusy"),
  directorAgentMessages: $("#directorAgentMessages"), directorAgentComposer: $("#directorAgentComposer"),
  directorAgentInput: $("#directorAgentInput"), directorAgentSend: $("#directorAgentSend"),
  storyEditPreview: $("#storyEditPreview"), storyboardEditPreview: $("#storyboardEditPreview"), shotPromptEditPreview: $("#shotPromptEditPreview"),
  modelStageList: $("#modelStageList"), resetModelSettings: $("#resetModelSettings"), saveModelSettings: $("#saveModelSettings"),
  setDefaultModelSettings: $("#setDefaultModelSettings"),
  modelSettingsSummaryPill: $("#modelSettingsSummaryPill"),
  modelSettingsFilterBar: $("#modelSettingsFilterBar"),
  modelSettingsGroupTabs: $("#modelSettingsGroupTabs"),
  modelStageSearch: $("#modelStageSearch"),
  modelSettingsStatus: $("#modelSettingsStatus"),
  empty: $("#emptyResults"), resultStack: $("#resultStack"), export: $("#exportButton"),
  sourceTranscript: $("#transcriptResult"), analysis: $("#analysisResult"), script: $("#scriptResult"), brief: $("#briefResult"), guardrails: $("#guardrailsResult"), variants: $("#variantsResult"),
  mainPage: $("#top"), storyPage: $("#storyPage"), storyModelName: $("#storyModelName"),
  selectedVariantSummary: $("#selectedVariantSummary"), storyStatus: $("#storyStatus"),
  storyStepFullStory: $("#storyStepFullStory"), storyStepFullStoryTitle: $("#storyStepFullStoryTitle"),
  rerunFullStory: $("#rerunFullStory"), fullStoryButtonSub: $("#fullStoryButtonSub"),
  storyGenerate: $("#generateFullStory"), fullStory: $("#fullStoryResult"), backToResults: $("#backToResults"),
  fullStoryPrecheck: $("#fullStoryPrecheckPanel"),
  fullStoryControls: $("#fullStoryControls"), fullStoryStartArrow: $("#fullStoryStartArrow"),
  terminateFullStory: $("#terminateFullStory"), pauseFullStory: $("#pauseFullStory"), fullStoryControlHint: $("#fullStoryControlHint"),
  storyStepAnimation: $("#storyStepAnimation"), storyStepAnimationTitle: $("#storyStepAnimationTitle"),
  storyStepAnimationLockedHint: $("#storyStepAnimationLockedHint"), rerunAnimationPlan: $("#rerunAnimationPlan"),
  animationControls: $("#animationControls"), terminateAnimationPlan: $("#terminateAnimationPlan"),
  animationGenerate: $("#generateAnimationPlan"), animationStatus: $("#animationStatus"), animationPlan: $("#animationPlanResult"),
  canvasPage: $("#storyboardCanvasPage"), canvasHost: $("#storyboardCanvasHost"),
  storyStepCanvas: $("#storyStepCanvas"),
  openCanvas: $("#openStoryboardCanvas"), canvasNotice: $("#canvasNotice"), canvasToastStack: $("#canvasToastStack"),
  storyMusicControl: $("#storyMusicControl"),
  animationAspectRatio: $("#animationAspectRatio"),
  storyDurationTarget: $("#storyDurationTarget"),
  storyExportFooter: $("#storyExportFooter"), storyFooterSummary: $("#storyFooterSummary"),
  exportStoryPackage: $("#exportStoryPackage"),
  importStoryPackage: $("#importStoryPackage"), exportStoryTestPackage: $("#exportStoryTestPackage"),
  storyPackageFile: $("#storyPackageFile"), storyPackageStatus: $("#storyPackageStatus"),
  characterImageModal: $("#characterImageModal"), closeCharacterImageModal: $("#closeCharacterImageModal"),
  characterImageEyebrow: $("#characterImageEyebrow"),
  characterImageRole: $("#characterImageRole"), characterImageCount: $("#characterImageCount"),
  characterImageDrop: $("#characterImageDrop"), characterImageInput: $("#characterImageInput"),
  characterImageDropTitle: $("#characterImageDropTitle"), characterImageDropHint: $("#characterImageDropHint"),
  characterImagePreviewWrap: $("#characterImagePreviewWrap"), characterImagePreview: $("#characterImagePreview"),
  replaceCharacterImage: $("#replaceCharacterImage"), removeCharacterImage: $("#removeCharacterImage"), characterImagePromptPreview: $("#characterImagePromptPreview"),
  characterImageStatus: $("#characterImageStatus"), generateCharacterImages: $("#generateCharacterImages"),
  characterImageResults: $("#characterImageResults"),
  locationImageModal: $("#locationImageModal"), closeLocationImageModal: $("#closeLocationImageModal"),
  locationImageEyebrow: $("#locationImageEyebrow"),
  locationImageLocation: $("#locationImageLocation"), locationImageCount: $("#locationImageCount"),
  locationImageReference: $("#locationImageReference"), locationImageReferenceThumb: $("#locationImageReferenceThumb"),
  locationImagePromptPreview: $("#locationImagePromptPreview"), locationImageStatus: $("#locationImageStatus"),
  generateLocationImages: $("#generateLocationImages"), locationImageResults: $("#locationImageResults"),
  shotVideoModal: $("#shotVideoModal"), closeShotVideoModal: $("#closeShotVideoModal"),
  shotVideoEyebrow: $("#shotVideoModal .eyebrow"),
  shotVideoModalTitle: $("#shotVideoModalTitle"),
  shotVideoReferenceList: $("#shotVideoReferenceList"), shotVideoCount: $("#shotVideoCount"),
  shotVideoResolutionField: $("#shotVideoResolutionField"), shotVideoResolution: $("#shotVideoResolution"),
  shotVideoResolutionHint: $("#shotVideoResolutionHint"),
  shotVideoInsertTailFrame: $("#shotVideoInsertTailFrame"),
  shotVideoH3Controls: $("#shotVideoH3Controls"),
  shotVideoLocalH3SkipContextIrRow: $("#shotVideoLocalH3SkipContextIrRow"),
  shotVideoLocalH3SkipContextIr: $("#shotVideoLocalH3SkipContextIr"),
  shotVideoTtsProvider: $("#shotVideoTtsProvider"),
  shotVideoTtsVoice: $("#shotVideoTtsVoice"),
  shotVideoTtsSpeed: $("#shotVideoTtsSpeed"),
  shotVideoTtsVoiceClone: $("#shotVideoTtsVoiceClone"),
  shotVideoTtsLines: $("#shotVideoTtsLines"),
  synthesizeShotDialogueAudio: $("#synthesizeShotDialogueAudio"),
  clearShotDialogueDriveAudio: $("#clearShotDialogueDriveAudio"),
  shotVideoDialogueDrivePlayer: $("#shotVideoDialogueDrivePlayer"),
  shotVideoTtsStatus: $("#shotVideoTtsStatus"),
  shotVideoLibraryAudioButton: $("#shotVideoLibraryAudioButton"),
  shotVideoUploadShortcut: $("#shotVideoUploadShortcut"), shotVideoReferenceInput: $("#shotVideoReferenceInput"),
  shotVideoPromptPreview: $("#shotVideoPromptPreview"), shotVideoStatus: $("#shotVideoStatus"),
  reviewShotVideoPrompt: $("#reviewShotVideoPrompt"),
  shotVideoAutoReview: $("#shotVideoAutoReview"),
  shotPromptFinalReviewPanel: $("#shotPromptFinalReviewPanel"),
  confirmGenerateShotVideo: $("#confirmGenerateShotVideo"), shotVideoResults: $("#shotVideoResults"),
  generatedImagePreview: $("#generatedImagePreview"), generatedImagePreviewImage: $("#generatedImagePreviewImage"),
  shotVideoPreview: $("#shotVideoPreview"), shotVideoPreviewCard: $("#shotVideoPreviewCard"), shotVideoPreviewVideo: $("#shotVideoPreviewVideo"),
  shotVideoPreviewMeta: $("#shotVideoPreviewMeta"), closeShotVideoPreview: $("#closeShotVideoPreview"),
  generatedImagePreviewCaption: $("#generatedImagePreviewCaption"), closeGeneratedImagePreview: $("#closeGeneratedImagePreview")
};

const directorArtifactSynchronizer = createDirectorArtifactSynchronizer({
  reloadRun: (task) => reloadActiveProductionRun(task),
  renderCompletedStages: ({ previousCompletedStages, completedStages }) => {
    renderRestoredDirectorArtifacts({
      fromStage: previousCompletedStages,
      toStage: completedStages
    });
  },
  onReloadError: (error) => {
    // 一次临时 fetch 失败不应打断 Durable Task attach；checkpoint 不前移，
    // 下一次轮询会对同一个 completedStages 再尝试一次。
    console.warn("已完成阶段暂时无法同步，等待下一次任务轮询重试", error);
  }
});

const MODEL_STAGE_DEFS = [
  { key: "analysis", label: "参考片分析", hint: "视频解析、定位、人物、节奏", capability: "视觉模型", capabilityKind: "vision" },
  { key: "reconstruction", label: "脚本还原", hint: "分场、动作、镜头、转折", capability: "视觉模型", capabilityKind: "vision" },
  { key: "brief", label: "创意简报", hint: "原片驱动结构、换角测试", capability: "文本模型", capabilityKind: "text" },
  { key: "visualGuardrails", label: "视觉规则", hint: "角色边界、原片来源记录、台词规则", capability: "视觉模型", capabilityKind: "vision" },
  // 2026-10-24 起参考视频的主题变体改由下面的「主题变体」（referenceRewrite）写；这一栏只剩「从剧情开始 · 只给角色设定」的故事候选。
  { key: "variants", label: "故事候选（从剧情开始）", hint: "只给角色设定时写的故事候选", capability: "文本模型", capabilityKind: "text", optional: true },
  { key: "storyCandidateReview", label: "候选对照评审", hint: "横向比对候选动作链，只出报告", capability: "文本模型", capabilityKind: "text", optional: true },
  { key: "storyCandidateRevision", label: "命题定向修订", hint: "按评审报出的因果断裂只改一个命题，只出修订稿", capability: "文本模型", capabilityKind: "text", optional: true },
  { key: "fullStory", label: "完整剧情", hint: "可拍分场剧本", capability: "文本模型", capabilityKind: "text" },
  // 四个验收阶段。服务端从一开始就在 modelStages / stageHealth 里上报它们，
  // 只是这张表漏了登记，于是面板选不到、sanitizedModelOverrides 也会把覆盖过滤掉——
  // 这张表就是 override 白名单。都是纯文本阶段（不在 requiresMediaModel 里）。
  // optional：它们由用户手动触发、不属于必经链路，不该参与 modelStagesReady 的就绪判定。
  { key: "storyQualityReview", label: "剧情体检", hint: "核对候选承诺 + 编辑诊断，只出报告", capability: "文本模型", capabilityKind: "text", optional: true },
  { key: "storyQualityRepair", label: "剧情按问题修改", hint: "按体检里选中的问题写局部修改，只出修订稿", capability: "文本模型", capabilityKind: "text", optional: true },
  { key: "animationPlan", label: "动画生产包", hint: "4.0 视觉分镜初稿设计", capability: "文本模型", capabilityKind: "text" },
  { key: "storyboardEditorial", label: "分镜审阅与修订", hint: "4.0 分镜初稿后的自动审阅、局部修补与终审", capability: "文本模型", capabilityKind: "text", optional: true },
  { key: "shotVideoPrompt", label: "单镜视频提示词", hint: "按分镜批量或单镜起草视频提示词", capability: "文本模型", capabilityKind: "text" },
  { key: "shotVideoPromptReview", label: "单镜提示词终审", hint: "单镜视频提示词起草后的看图排雷与终审精修", capability: "文本模型", capabilityKind: "text", optional: true },
  // 一句话修改（2026-10-11）：按你在导演助手里说的话写修改稿，只出修改稿，点「采纳」才生效。
  { key: "oneSentenceEdit", label: "一句话修改", hint: "按你在导演助手里说的话写修改稿，只出修改稿", capability: "文本模型", capabilityKind: "text", optional: true },
  // 故事规划助手（2026-11-29）：渐进式剧作共创与完整成稿，支持全纯文本供应商。
  { key: "storyPlanner", label: "故事规划", hint: "导演助手里的渐进式故事策划与完整成稿", capability: "文本模型", capabilityKind: "text", optional: true },
  // 剧情终审精修（2026-12-07）：与故事规划初稿解耦，独立路由轻量模型做防穿帮清单终审。
  { key: "storyPlannerReview", label: "剧情终审精修", hint: "精修剧本初稿。选择 Gemini 时，DirectorV7 混合模式的选题与规划也使用此型号，除非已单独配置规划型号。", capability: "文本模型", capabilityKind: "text", optional: true },
  // 导演助手（2026-10-09）：理解对话栏里打的字，只提议下一步；每次调用都关闭思考。用户点对话栏才调用。
  { key: "directorAgent", label: "导演助手", hint: "理解对话栏里打的字，只提议下一步（思考关闭）", capability: "文本模型", capabilityKind: "text", optional: true },
  // 主题变体是 AI 导演的第六步，供应商选项与服务端共用 REFERENCE_REWRITE_PROVIDERS。
  // 标 optional 只是不让「从剧情开始」的用户因为没配 Claude 看到模型未就绪；AI 导演开跑前服务端会查。
  { key: REFERENCE_REWRITE_STAGE, label: "主题变体", hint: "看抽帧图和去配乐后的台词，写原片拆解和几篇完整剧本", capability: "看图写稿", capabilityKind: "vision", optional: true },
  { key: "characterReference", label: "人物图修正", hint: "根据上传图片修正角色描述", capability: "视觉模型", capabilityKind: "vision" },
  { key: "imageGeneration", label: "图片生成", hint: "角色参考图、场景空景图", capability: "图片生成", capabilityKind: "image", providers: [...IMAGE_GENERATION_PROVIDERS], optional: true },
  { key: "shotVideo", label: "镜头视频", hint: "全能参考单镜头视频候选", capability: "视频生成", capabilityKind: "video", providers: ["Seedance", "MiniMax", "LocalH3", "MetaAI", "GeminiOmni", "Veo", "LibTV", "Lovart", "Dreamina"], optional: true }
];
const mediaModelStages = MODEL_STAGE_DEFS.filter(stage => ["imageGeneration", "shotVideo"].includes(stage.key));
const globalModelStages = MODEL_STAGE_DEFS.filter(stage => !mediaModelStages.includes(stage));
const MEDIA_INPUT_MODEL_STAGES = new Set(["analysis", "reconstruction", "visualGuardrails", "characterReference"]);
// 在本工作流只接纯文本的文本供应商：要看图或视频的阶段不列出它们（服务端与客户端各有一道同样的关）。
const TEXT_ONLY_MODEL_PROVIDERS = new Set(["DeepSeek", "Claude", "DirectorV7"]);
const SHOT_VIDEO_PROVIDER_LABELS = {
  Seedance: "Seedance 2.0",
  MiniMax: "MiniMax H3",
  MetaAI: "Meta AI",
  GeminiOmni: "Google Gemini Omni",
  Veo: "Google Veo 3.1",
  LocalH3: "本地 H3（ComfyUI）",
  Dreamina: "即梦官网",
  LocalUpscale: "本地超清"
};
const SHOT_VIDEO_PROVIDER_EYEBROWS = {
  Seedance: "SEEDANCE 2.0",
  MiniMax: "MINIMAX H3",
  MetaAI: "META AI",
  GeminiOmni: "GEMINI OMNI",
  Veo: "GOOGLE VEO 3.1",
  LocalH3: "本地 H3",
  Dreamina: "DREAMINA · 即梦",
  LocalUpscale: "LOCAL UPSCALE"
};
const MODEL_OPTION_CATALOG = {
  Qwen: {
    media: ["qwen3.7-plus", "qwen-vl-max-latest", "qwen-vl-plus-latest", "qwen-omni-turbo-latest", DASHSCOPE_MINIMAX_M4],
    text: ["qwen3.7-max", "qwen3.7-plus", "qwen-max-latest", "qwen-plus-latest", "qwen-turbo-latest", DASHSCOPE_MINIMAX_M4]
  },
  MiMo: {
    // Official Chat Completions IDs; all three V2.6 models accept image/video input.
    // https://mimo.mi.com/docs/en-US/api/chat/openai-api (verified 2026-09-22)
    media: ["mimo-v2.5", "mimo-v2.5-pro", "mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.6-pro-ultraspeed"],
    text: ["mimo-v2.5", "mimo-v2.5-pro", "mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.6-pro-ultraspeed"]
  },
  DeepSeek: {
    text: ["deepseek-v4-flash", "deepseek-v4-pro"]
  },
  Claude: {
    // 只登记这四个型号（src/claude-client.js 的 CLAUDE_MODELS）；第一个是选 Claude 时的默认型号。
    // https://platform.claude.com/docs/en/about-claude/models/overview（2026-10-19 核对）
    text: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "claude-fable-5-1"]
  },
  Gemini: {
    media: [...GEMINI_MODELS],
    text: [...GEMINI_MODELS]
  },
  DirectorV7: {
    storyPlanner: ["qwen4-director-v7-gemini4-hybrid", "qwen4-director-v7-dual-brain"],
    text: ["qwen4-director-v7-gemini4-hybrid", "qwen4-director-v7-dual-brain"]
  },
  Jimeng: {
    imageGeneration: ["doubao-seedream-5-0-260128", "seedream-5-0-lite-260128"]
  },
  LocalFlux: {imageGeneration:[LOCAL_FLUX_MODEL]},
  GeminiImage: {
    imageGeneration: [...GEMINI_IMAGE_MODELS]
  },
  Seedance: {
    shotVideo: [
      "doubao-seedance-2-0-260128",
      "doubao-seedance-2-0-fast-260128",
      "doubao-seedance-2-0-mini-260615"
    ]
  },
  MiniMax: {
    shotVideo: ["MiniMax-H3"]
  },
  // 本地 H3（2026-10-25）：每个型号是一档出片方式（20 步、加速 LoRA 8 步），清单取自 public/local-h3-models.js。
  MetaAI: { shotVideo: [META_VIDEO_MODEL] },
  GeminiOmni: { shotVideo: [...GEMINI_OMNI_VIDEO_MODELS] },
  Veo: { shotVideo: [...VEO_VIDEO_MODELS] },
  LocalH3: {
    shotVideo: [...LOCAL_H3_VIDEO_MODELS]
  }
};

// 导演助手（2026-10-09）的对话状态。必须声明在 init() 调用之前：init 的同步部分会经由
// resetDirectorClientState 等钩子用到它们，声明在后面就是暂时性死区。对话只在页面内存里，刷新即清空。
const directorAgent = createDirectorAgentController();
const directorPlan = createDirectorPlanController({ enableFinalReview: true });
let directorPlanAbortController = null;
let directorAgentAbortController = null;
const directorPlanVideoSession = createDirectorPlanVideoSession();
const planLibraryUi = createPlanLibraryUi({
  find: $,
  plan: directorPlan,
  canReset: canResetDirectorPlan,
  resetPlan: resetDirectorPlan,
  render: renderDirectorPlan,
  getCreatorContext: () => directorPlanCreatorContext(),
  applyCreatorProfile: (seriesProfile) => applyDirectorPlanSeriesProfile(seriesProfile),
  onSeriesChange: () => planHistoryUi.onSeriesChanged(),
  confirm: (msg) => window.confirm(msg),
  prompt: (msg) => (typeof window.prompt === "function" ? window.prompt(msg) : ""),
  prepareImageFile: (file) => prepareLibraryImageFile(file),
  prepareAudioFile: (file) => prepareLibraryAudioFile(file),
  extractEngineFromFile: (file) => extractDirectorPlanEngineFromFile(file),
  withModelOverrides: (body) => withModelOverrides(body),
  fetcher: (...args) => fetch(...args)
});
const planHistoryUi = createPlanHistoryUi({
  find: $,
  plan: directorPlan,
  getSeries: () => planLibraryUi.series,
  setSeries: (nextSeries) => planLibraryUi.setSeries(nextSeries),
  getCurrentStoryContext: () => directorPlanCurrentStoryContext(),
  onBeforeSwitch: () => {
    stopDirectorPlanPending();
    directorPlanVideoSession.reset();
    planLibraryUi.clear();
    if (elements.directorPlanMediaStatus) elements.directorPlanMediaStatus.textContent = "";
    if (elements.directorPlanInput) elements.directorPlanInput.value = "";
  },
  onResetToNew: () => {
    resetDirectorPlan();
  },
  render: (options) => renderDirectorPlan(options),
  confirm: (msg) => window.confirm(msg),
  prompt: (msg, def) => (typeof window.prompt === "function" ? window.prompt(msg, def) : ""),
  fetcher: (...args) => fetch(...args)
});
let directorAgentTab = "plan";
let directorAgentRefreshTimer = null;
let directorAgentStarted = false;
// 导入剧情包（2026-10-10）先设上新 Run、再从服务端读回内容；读回之前页面是半截的（新 Run 已设上，
// 原文和剧情还没读回）。这段时间导演助手不观察，免得把半截状态报成「原文改过了」「刚拆好」。
let storyRunImporting = false;
let directorAgentMessagesSignature = "";
let directorAgentLastMessageId = "";
let directorPlanMessagesSignature = "";
let directorPlanLastMessageId = "";
let directorPlanSheetSignature = "";
let directorPlanMediaSignature = "";
let directorPlanReadingFiles = false;
let directorPlanRenderedDraftRef = null;
let directorPlanSelectionPopover = null;
let directorPlanMobileSheetOpen = false;
let directorPlanDraftSheetOpen = false;
let directorPlanMoreMenuOpen = false;
// 一句话修改（2026-10-11）：修改稿只放在页面内存里，不进任何浏览器存储，刷新即丢（已经花的那次调用不退）。
// 同一时间只有一份：{ id, status: "writing" | "ready" | "failed", target, variantId, shotId, artifactId,
// runId, baseRevision, instruction, result, error, usage, adopting }。
let oneSentenceEdit = null;
// 最近一次的结果（写好、没改成、采纳、放弃、过期、失败），导演助手据此报一句。
let oneSentenceEditEvent = null;
let oneSentenceEditLastUsage = null;
let oneSentenceEditSequence = 0;

const workspaceTitle = document.title;
let storyboardCanvas = null;
let canvasBilling = null;
let canvasAccount = null;
let disposeCanvasBilling = () => {};
let canvasToasts = null;
function ensureCanvasToasts() {
  canvasToasts ||= createCanvasToastController({ container: elements.canvasToastStack });
  return canvasToasts;
}
let canvasView = null;
let canvasDrafts = new Map();
const pendingCanvasWriters = new Set();

init();

async function init() {
  if (/^\/story\/[^/]+\/canvas\/?$/.test(location.pathname)) {
    showCanvasPageShell();
    elements.canvasHost.innerHTML = '<p class="sc-loading" role="status">正在打开分镜画布…</p>';
  }
  // Historical unscoped Runs are never silently adopted or deleted by this tab.
  localStorage.removeItem(ACTIVE_PRODUCTION_RUN_STORAGE_KEY);
  localStorage.removeItem("directorModelOverrides");
  // 「角色表情规则」那一栏已由「角色画风」接替（2026-10-09），旧存档不再有人读，删掉，
  // 长期设置仍是七项。
  localStorage.removeItem(CHARACTER_EXPRESSION_RULES_STORAGE_KEY);
  restoreProfile();
  restoreCharacterArtStyle();
  restoreCreationPreferences();
  applyEntryModeUi();
  elements.frames.innerHTML = skeletonFrames(10);
  elements.characterArtStyle.addEventListener("input", saveCharacterArtStyle);
  bindEvents();
  bindDirectorAgentEvents();
  bindOneSentenceEditEvents();
  validateReady();
  // Run/Task 恢复不依赖供应商健康检查。图片或视频 provider 的 /models
  // 即使很慢，也不能阻塞刷新后的 Durable Task 重新接管。
  const savedList = document.querySelector("#savedCanvases");
  savedList.addEventListener("toggle", () => { if (savedList.open) void listSavedCanvases(savedList); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) for (const writer of pendingCanvasWriters) writer.flush(); });
  window.addEventListener("beforeunload", event => {
    if (pendingCanvasWriters.size) {
      for (const writer of pendingCanvasWriters) writer.flush();
      event.preventDefault();
      event.returnValue = "";
    }
  });
  const restorePromise = restoreBrowserWorkspace();
  window.addEventListener("pagehide", event => {
    if (!event.persisted) {
      directorPlanVideoSession.reset();
      for (const writer of pendingCanvasWriters) writer.finishOnUnload();
    }
    browserWorkspace.close();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void resumeBrowserWorkspace();
  });
  window.setInterval(() => { void touchBrowserWorkspace(); }, 20_000);
  try {
    const health = await fetch("/api/health").then((response) => response.json());
    state.mode = health.mode;
    state.mediaMode = health.mediaMode || "auto";
    state.modelStages = health.modelStages || {};
    state.hasCustomModelDefaults = Boolean(health.hasCustomModelDefaults);
    state.stageHealth = health.stageHealth || {};
    state.providers = health.providers || {};
    state.ttsCatalog = health.tts || state.ttsCatalog;
    state.sourceTranscriptHealth = health.sourceTranscript || { available: false, reason: "服务端没有报告去配乐与转写的状态，请重启服务。" };
    state.imageModel = health.imageModel || state.imageModel;
    state.imageProvider = health.imageProvider || state.imageProvider;
    state.imageProviderConfigured = Boolean(health.imageProviderConfigured);
    state.modelOverrides = readModelOverrides();
    applyEffectiveModelState();
    state.nativeVideoMaxBytes = health.nativeVideoMaxBytes || 0;
    elements.storyModelName.textContent = modelDisplayLabel(state.storyProvider, state.storyModel);
    updateModelActionLabels();
    const connected = health.mode !== "demo" && modelStagesReady();
    elements.modelState.className = `model-state ${connected ? "ready" : health.mode !== "demo" ? "" : "demo"}`;
    elements.modelState.lastElementChild.textContent = connected
      ? modelStateSummary()
      : health.mode !== "demo"
        ? health.networkProxy?.error?.message || "模型已配置，但部分阶段不可用"
        : "演示模式 · 配置模型后启用真实分析";
    renderModelSettings();
  } catch {
    elements.modelState.lastElementChild.textContent = "服务连接失败";
  }
  await restorePromise;
  renderRoute();
  startDirectorAgent();
}

function bindEvents() {
  for (const radio of [elements.entryModeVideo, elements.entryModeStory]) {
    radio.addEventListener("change", () => { if (radio.checked) void handleEntryModeChange(radio.value); });
  }
  for (const radio of [elements.storyModeFullText, elements.storyModeCharacterOnly]) {
    radio.addEventListener("change", () => { if (radio.checked) void handleStoryModeChange(radio.value); });
  }
  elements.storySourceText.addEventListener("input", () => { void handleStorySourceInput(); });
  elements.storySourceStyleBibleToggle?.addEventListener("change", () => { void handleStorySourceStyleBibleToggle(); });
  elements.input.addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file) void handleFile(file);
  });
  ["dragenter", "dragover"].forEach((name) => elements.dropzone.addEventListener(name, (event) => { event.preventDefault(); elements.dropzone.classList.add("dragging"); }));
  ["dragleave", "drop"].forEach((name) => elements.dropzone.addEventListener(name, (event) => { event.preventDefault(); elements.dropzone.classList.remove("dragging"); }));
  elements.dropzone.addEventListener("drop", (event) => event.dataTransfer.files[0] && handleFile(event.dataTransfer.files[0]));
  elements.replace.addEventListener("click", () => elements.input.click());
  elements.run.addEventListener("click", runWorkflow);
  elements.terminateDirector.addEventListener("click", () => controlDirectorPipeline("terminate"));
  elements.pauseDirector.addEventListener("click", () => {
    const task = state.taskSnapshots[state.directorTaskId];
    void controlDirectorPipeline(directorControlView(task).pauseAction);
  });
  elements.export.addEventListener("click", exportJson);
  elements.openModelSettings.addEventListener("click", () => openModelSettings());
  elements.closeModelSettings.addEventListener("click", closeModelSettings);
  elements.modelSettingsModal.addEventListener("click", (event) => {
    if (event.target === elements.modelSettingsModal) closeModelSettings();
  });
  elements.resetModelSettings.addEventListener("click", resetModelSettings);
  elements.setDefaultModelSettings?.addEventListener("click", setDefaultModelSettings);
  elements.saveModelSettings?.addEventListener("click", saveModelSettings);
  elements.modelSettingsGroupTabs?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-model-group-tab]");
    if (!tab) return;
    modelSettingsGroupFilter = tab.dataset.modelGroupTab || "all";
    applyModelSettingsFilter();
  });
  elements.modelStageSearch?.addEventListener("input", () => applyModelSettingsFilter());
  $("#bulkModelToggle").addEventListener("click", () => {
    setBulkModelMode($("#bulkModelPanel").classList.contains("hidden"));
    setModelSettingsStatus("");
    if (!$("#bulkModelPanel").classList.contains("hidden")) openModelPicker($("#bulkModelTarget"));
  });
  $("#bulkModelTarget").addEventListener("click", handleModelPickerTriggerClick);
  $("#bulkModelSource").addEventListener("change", selectBulkModelSource);
  $("#bulkModelStages").addEventListener("change", () => {
    $("#bulkModelSource").value = "";
    updateBulkModelCount();
  });
  $("#bulkModelApply").addEventListener("click", applyBulkModel);
  elements.modelStageList.addEventListener("change", handleModelStageListChange);
  elements.modelStageList.addEventListener("click", (event) => {
    const resetButton = event.target.closest("[data-model-row-reset]");
    if (resetButton) {
      void resetSingleModelStage(resetButton.dataset.modelRowReset);
      return;
    }
    handleModelPickerTriggerClick(event);
  });
  elements.modelStageList.addEventListener("keydown", handleModelPickerTriggerKeydown);
  document.addEventListener("pointerdown", (event) => {
    if (!modelPicker.root) return;
    const target = event.target;
    if (modelPicker.root.contains(target) || modelPicker.submenu?.contains(target) || modelPicker.trigger?.contains(target)) return;
    closeModelPicker();
  }, true);
  window.addEventListener("resize", () => closeModelPicker());
  // 打开批量面板、聚焦搜索框都可能触发弹窗滚动。按钮仍可见时让菜单跟随它。
  window.addEventListener("scroll", (event) => {
    if (!modelPicker.root || modelPicker.root.contains(event.target) || modelPicker.submenu?.contains(event.target)) return;
    const anchor = modelPicker.trigger.getBoundingClientRect();
    const modal = (elements.modelSettingsModal.querySelector(".ms-body") || elements.modelSettingsModal.querySelector(".modal-card")).getBoundingClientRect();
    if (anchor.bottom <= modal.top || anchor.top >= modal.bottom) return closeModelPicker();
    closeModelPickerSeries();
    positionModelPickerMenu(modelPicker.root, anchor);
  }, true);
  elements.variants.addEventListener("click", (event) => {
    const button = event.target.closest("[data-story-variant]");
    if (button) navigateToStory(button.dataset.storyVariant);
    if (event.target.closest("[data-regenerate-variants]")) regenerateThemeVariants();
  });
  elements.selectedVariantSummary.addEventListener("click", (event) => {
    const button = event.target.closest("[data-script-summary-tab]");
    if (button) toggleScriptVariantSummaryFold(elements.selectedVariantSummary, button.dataset.scriptSummaryTab);
  });
  elements.fullStory.addEventListener("click", (event) => {
    const tabButton = event.target.closest("[data-dossier-tab]");
    if (tabButton) switchFullStoryDossierTab(elements.fullStory, tabButton.dataset.dossierTab);
  });
  elements.backToResults.addEventListener("click", backToMainResults);
  elements.storyGenerate.addEventListener("click", () => startFullStory({ force: true }));
  elements.rerunFullStory.addEventListener("click", () => startFullStory({ force: true }));
  elements.terminateFullStory.addEventListener("click", () => controlFullStory("terminate"));
  elements.pauseFullStory.addEventListener("click", () => {
    void controlFullStory(fullStoryControlView(selectedFullStoryTask()).pauseAction);
  });
  elements.animationGenerate.addEventListener("click", () => generateAnimationPlan({ force: true }));
  elements.rerunAnimationPlan.addEventListener("click", () => generateAnimationPlan({ force: true }));
  elements.terminateAnimationPlan?.addEventListener("click", () => controlAnimationPlan("terminate"));
  elements.openCanvas.addEventListener("click", () => enterStoryboardCanvas(state.selectedVariantId));
  elements.canvasHost.addEventListener("click", event => {
    if (event.target.closest("[data-sc-back]")) {
      if (history.state?.canvasFromStory) history.back();
      else {
        history.replaceState({ storyVariantId: state.selectedVariantId }, "", storyPath(state.selectedVariantId));
        renderRoute();
      }
    } else if (event.target.closest("[data-sc-model]")) elements.openModelSettings.click();
    else handleStoryboardMediaClick(event);
  });
  elements.animationAspectRatio.addEventListener("change", () => handleDefaultAspectRatioChange(elements.animationAspectRatio.value));
  elements.storyDurationTarget.addEventListener("change", () => {
    state.storyDurationTarget = elements.storyDurationTarget.value;
    saveCreationPreferences();
  });
  elements.variantCount.addEventListener("change", saveCreationPreferences);
  renderStoryDurationOptions();
  elements.exportStoryPackage.addEventListener("click", exportCurrentStoryPackage);
  elements.importStoryPackage.addEventListener("click", () => elements.storyPackageFile.click());
  elements.exportStoryTestPackage.addEventListener("click", exportStoryTestPackage);
  elements.storyPackageFile.addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) importStoryTestPackage(file);
    event.target.value = "";
  });
  elements.closeCharacterImageModal.addEventListener("click", closeCharacterImageGenerator);
  elements.characterImageModal.addEventListener("click", (event) => {
    if (event.target === elements.characterImageModal) closeCharacterImageGenerator();
    const previewButton = event.target.closest("[data-preview-generated-reference]");
    if (previewButton) return openGeneratedImagePreview(previewButton.dataset.previewGeneratedReference);
    const useButton = event.target.closest("[data-use-generated-reference]");
    if (useButton) useGeneratedCharacterReference(useButton.dataset.useGeneratedReference);
  });
  // 配乐开关只在分场页的「生成分镜」旁边（候选卡上只显示状态）。
  elements.storyMusicControl.addEventListener("change", (event) => {
    const toggle = event.target.closest("[data-background-music]");
    if (toggle) handleBackgroundMusicToggle(toggle.dataset.backgroundMusic, toggle.checked);
  });
  elements.closeShotVideoModal.addEventListener("click", closeShotVideoGenerator);
  elements.shotVideoModal.addEventListener("click", (event) => {
    if (storyboardCanvas) event.stopPropagation();
    else if (event.target === elements.shotVideoModal) closeShotVideoGenerator();
    const previewShotVideo = event.target.closest("[data-preview-shot-video]");
    if (previewShotVideo) return openShotVideoPreview(previewShotVideo);
    const useButton = event.target.closest("[data-use-shot-video]");
    if (useButton) return selectShotVideoCandidate(useButton.dataset.useShotVideo, useButton.dataset.candidateIndex);
    const removeButton = event.target.closest("[data-remove-shot-video-reference]");
    if (removeButton) return removeShotVideoReferenceAsset(removeButton.dataset.removeShotVideoReference);
    if (event.target.closest("[data-restore-shot-voices]") && !state.shotVideoGeneration.running) {
      const owner = canvasView || state.shotVideoGeneration;
      delete owner.excludedVoicesByShot?.[state.shotVideoGeneration.shotId];
      return updateShotVideoGeneratorPreview({ preservePrompt: true });
    }
    const toggleDriveButton = event.target.closest("[data-toggle-audio-drive]");
    if (toggleDriveButton) return toggleUploadedAudioDriveSource(toggleDriveButton.dataset.toggleAudioDrive);
    const playRefAudioButton = event.target.closest("[data-play-shot-video-audio]");
    if (playRefAudioButton) return toggleShotVideoRefAudioPreview(playRefAudioButton);
    const inlineTailButton = event.target.closest("[data-sc-insert-tail-inline]");
    if (inlineTailButton) return void insertPreviousTailFrame();
    const togglePromptBtn = event.target.closest("[data-sc-toggle-prompt-edit]");
    if (togglePromptBtn) return storyboardCanvas?.togglePromptEdit?.();
    if (event.target.closest("#shotVideoPromptReader")) return storyboardCanvas?.enterPromptEdit?.();
  });
  elements.shotVideoUploadShortcut?.addEventListener("click", () => elements.shotVideoReferenceInput.click());
  elements.shotVideoLibraryAudioButton?.addEventListener("click", () => void pickShotVideoAudioFromLibrary());
  $("#shotVideoCanvasModel").addEventListener("click", event => openCanvasMediaModels("shotVideo", event.currentTarget));
  $("#shotVideoCanvasParameters").addEventListener("click", event => {
    showCanvasParameterMenu(event.currentTarget, {
      groups: videoCanvasParameterGroups, escape,
      select(key, value) {
        if (state.shotVideoGeneration.running) return;
        if (key === "ratio") return applyCanvasVideoRatio(value);
        const control = key === "count" ? elements.shotVideoCount : elements.shotVideoResolution;
        if (control.disabled) return;
        control.value = value;
        control.dispatchEvent(new Event("change"));
      }
    });
  });
  elements.shotVideoCount.addEventListener("change", handleShotVideoCountChange);
  elements.shotVideoResolution.addEventListener("change", handleShotVideoResolutionChange);
  elements.shotVideoInsertTailFrame.addEventListener("click", insertPreviousTailFrame);
  elements.shotVideoLocalH3SkipContextIr?.addEventListener("change", () => {
    state.shotVideoGeneration.localH3SkipContextIr = elements.shotVideoLocalH3SkipContextIr.checked;
    renderShotVideoResolutionControl();
  });
  elements.shotVideoTtsProvider?.addEventListener("change", () => {
    state.shotVideoGeneration.ttsProvider = elements.shotVideoTtsProvider.value;
    state.shotVideoGeneration.ttsVoice = "";
    renderShotVideoH3Controls();
  });
  elements.shotVideoTtsVoice?.addEventListener("change", () => {
    state.shotVideoGeneration.ttsVoice = elements.shotVideoTtsVoice.value;
  });
  elements.shotVideoTtsSpeed?.addEventListener("change", () => {
    state.shotVideoGeneration.ttsSpeed = Number(elements.shotVideoTtsSpeed.value) || 1;
  });
  elements.shotVideoTtsVoiceClone?.addEventListener("change", () => {
    state.shotVideoGeneration.ttsVoiceClone = elements.shotVideoTtsVoiceClone.checked;
    renderShotVideoH3Controls();
  });
  const handleShotVideoTtsLineEdit = (event) => {
    const target = event.target;
    const shotId = state.shotVideoGeneration.shotId;
    if (!shotId || !target?.dataset) return;
    if (target.dataset.ttsLineDelivery !== undefined) {
      const key = `${shotId}:${target.dataset.ttsLineDelivery}`;
      state.shotVideoGeneration.ttsLineOverrides[key] = {
        ...(state.shotVideoGeneration.ttsLineOverrides[key] || {}),
        delivery: target.value
      };
    }
    if (target.dataset.ttsLineVoice !== undefined) {
      const key = `${shotId}:${target.dataset.ttsLineVoice}`;
      state.shotVideoGeneration.ttsLineOverrides[key] = {
        ...(state.shotVideoGeneration.ttsLineOverrides[key] || {}),
        voice: target.value
      };
    }
  };
  elements.shotVideoTtsLines?.addEventListener("input", handleShotVideoTtsLineEdit);
  elements.shotVideoTtsLines?.addEventListener("change", handleShotVideoTtsLineEdit);
  elements.synthesizeShotDialogueAudio?.addEventListener("click", synthesizeShotDialogueDriveAudio);
  elements.clearShotDialogueDriveAudio?.addEventListener("click", clearShotDialogueDriveAudio);
  elements.shotVideoReferenceInput.addEventListener("change", async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (files.length) await addShotVideoReferenceFiles(files);
  });
  if (elements.shotVideoUploadShortcut) {
    ["dragenter", "dragover"].forEach((name) => elements.shotVideoUploadShortcut.addEventListener(name, (event) => {
      event.preventDefault();
      elements.shotVideoUploadShortcut.classList.add("dragging");
    }));
    ["dragleave", "drop"].forEach((name) => elements.shotVideoUploadShortcut.addEventListener(name, (event) => {
      event.preventDefault();
      elements.shotVideoUploadShortcut.classList.remove("dragging");
    }));
    elements.shotVideoUploadShortcut.addEventListener("drop", async (event) => {
      if (state.shotVideoGeneration.running) return;
      const files = [...(event.dataTransfer?.files || [])];
      if (files.length) await addShotVideoReferenceFiles(files);
    });
  }
  elements.shotVideoPromptPreview.addEventListener("input", () => {
    storyboardCanvas?.refreshMaterials();
    canvasPromptEdited();
  });
  elements.confirmGenerateShotVideo.addEventListener("click", confirmGenerateShotVideo);
  $("#regenerateShotVideoPrompt").addEventListener("click", () => {
    if (oneSentenceEditBlocksShot(state.shotVideoGeneration.shotId)) {
      return setShotVideoStatus("这一镜的提示词修改稿还没处理：先采纳或放弃，再重新生成提示词。", "error");
    }
    return updateShotVideoGeneratorPreview({ regeneratePrompt: true });
  });
  if (elements.shotVideoAutoReview) {
    try {
      const savedAutoReview = window.localStorage?.getItem("mimo.shotPromptAutoReview");
      if (savedAutoReview === "false") elements.shotVideoAutoReview.checked = false;
      else if (savedAutoReview === "true") elements.shotVideoAutoReview.checked = true;
    } catch { /* ignore storage restrictions */ }
    elements.shotVideoAutoReview.addEventListener("change", () => {
      try {
        window.localStorage?.setItem("mimo.shotPromptAutoReview", elements.shotVideoAutoReview.checked ? "true" : "false");
      } catch { /* ignore storage restrictions */ }
    });
  }
  elements.reviewShotVideoPrompt?.addEventListener("click", () => {
    void runManualShotPromptReview();
  });
  elements.shotPromptFinalReviewPanel?.addEventListener("click", (event) => {
    const button = event.target.closest?.("button[data-shot-review-action]");
    if (!button) return;
    const action = button.dataset.shotReviewAction;
    const variantId = selectedVariant()?.id || "";
    const shotId = state.shotVideoGeneration.shotId || "";
    const entry = shotPromptReviewStateByShot.get(shotPromptReviewKey(variantId, shotId));
    if (!entry) return;
    if (action === "toggle-draft") {
      entry.showingInitial = !entry.showingInitial;
      const nextText = entry.showingInitial ? entry.initialVideoPrompt : entry.reviewedVideoPrompt;
      if (typeof nextText === "string") {
        elements.shotVideoPromptPreview.value = nextText;
        storyboardCanvas?.refreshMaterials();
        canvasPromptEdited();
      }
      renderShotPromptFinalReviewPanel();
    } else if (action === "toggle-expand") {
      entry.expanded = !entry.expanded;
      renderShotPromptFinalReviewPanel();
    } else if (action === "dismiss") {
      entry.dismissed = true;
      renderShotPromptFinalReviewPanel();
    } else if (action === "disconnect-continuity") {
      const removed = storyboardCanvas?.disconnectContinuity?.(shotId) || 0;
      if (removed > 0) {
        entry.continuityDisconnected = true;
        renderShotPromptFinalReviewPanel();
      }
    }
  });
  elements.generatedImagePreview.addEventListener("click", (event) => {
    if (event.target === elements.generatedImagePreview) closeGeneratedImagePreview();
  });
  elements.closeGeneratedImagePreview.addEventListener("click", closeGeneratedImagePreview);
  elements.shotVideoPreview.addEventListener("click", (event) => {
    if (event.target === elements.shotVideoPreview) closeShotVideoPreview();
  });
  elements.closeShotVideoPreview.addEventListener("click", closeShotVideoPreview);
  window.addEventListener("keydown", (event) => {
    // 放大播放叠在最上层（可能盖在生成弹窗上），Esc 先关它。
    if (event.key === "Escape" && !elements.shotVideoPreview.classList.contains("hidden")) closeShotVideoPreview();
    else if (event.key === "Escape" && !elements.generatedImagePreview.classList.contains("hidden")) closeGeneratedImagePreview();
    else if (event.key === "Escape" && !elements.modelSettingsModal.classList.contains("hidden")) closeModelSettings();
    else if (event.key === "Escape" && !storyboardCanvas && !elements.shotVideoModal.classList.contains("hidden")) closeShotVideoGenerator();
    else if (event.key === "Escape" && !elements.characterImageModal.classList.contains("hidden")) closeCharacterImageGenerator();
    else if (event.key === "Escape" && !elements.locationImageModal.classList.contains("hidden")) closeLocationImageGenerator();
    else if (event.key === "Escape" && !elements.directorAgentPanel.classList.contains("hidden")) {
      if (directorPlanMoreMenuOpen) setDirectorPlanMoreMenuOpen(false);
      else if (directorPlanDraftSheetOpen) setDirectorPlanDraftSheetOpen(false);
      else if (directorPlanMobileSheetOpen) setDirectorPlanMobileSheetOpen(false);
      else setDirectorAgentOpen(false);
    }
  });
  elements.characterImageRole.addEventListener("change", () => {
    state.characterImageGeneration.selectedIndex = Number(elements.characterImageRole.value) || 0;
    const variantId = String(selectedVariant()?.id || "");
    if (state.characterImageGeneration.resultsTarget !== `${variantId}:${state.characterImageGeneration.selectedIndex}`) {
      state.characterImageGeneration.results = [];
      state.characterImageGeneration.boundaryWarning = "";
      renderCharacterImageResults();
    }
    renderCharacterImagePromptPreview();
  });
  elements.characterImageCount.addEventListener("change", () => {
    state.characterImageGeneration.count = Number(elements.characterImageCount.value) || 1;
    renderCharacterImagePromptPreview();
  });
  elements.characterImageInput.addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) setCharacterImageReferenceFile(file);
    event.target.value = "";
  });
  elements.replaceCharacterImage.addEventListener("click", () => elements.characterImageInput.click());
  elements.removeCharacterImage.addEventListener("click", () => {
    resetCharacterImageReference();
    renderCharacterImagePromptPreview();
    setCharacterImageStatus("已移除参考图，将只按文字设定出图。", "ready");
  });
  elements.generateCharacterImages.addEventListener("click", generateCharacterReferenceImages);
  elements.closeLocationImageModal.addEventListener("click", closeLocationImageGenerator);
  elements.locationImageModal.addEventListener("click", (event) => {
    if (event.target === elements.locationImageModal) return closeLocationImageGenerator();
    const useButton = event.target.closest?.("[data-use-location-image]");
    if (useButton) useGeneratedLocationImage(useButton.dataset.useLocationImage);
  });
  elements.locationImageLocation.addEventListener("change", handleLocationImageLocationChange);
  elements.locationImageReference.addEventListener("change", handleLocationImageReferenceChange);
  elements.locationImageCount.addEventListener("change", () => {
    state.locationImageGeneration.count = Number(elements.locationImageCount.value) || 1;
    renderLocationImagePromptPreview();
  });
  elements.generateLocationImages.addEventListener("click", generateLocationReferenceImages);
  ["dragenter", "dragover"].forEach((name) => elements.characterImageDrop.addEventListener(name, (event) => { event.preventDefault(); elements.characterImageDrop.classList.add("dragging"); }));
  ["dragleave", "drop"].forEach((name) => elements.characterImageDrop.addEventListener(name, (event) => { event.preventDefault(); elements.characterImageDrop.classList.remove("dragging"); }));
  elements.characterImageDrop.addEventListener("drop", (event) => {
    const file = [...(event.dataTransfer?.files || [])].find((item) => item.type.startsWith("image/"));
    if (file) setCharacterImageReferenceFile(file);
  });
  elements.animationPlan.addEventListener("click", (event) => {
    const imageGeneratorButton = event.target.closest("[data-open-character-image-generator]");
    if (imageGeneratorButton) return openCharacterImageGenerator();
    // 旧版分镜卡片上的「重新生成分镜」：与「生成分镜」按钮同一个入口，强制重新生成。
    if (event.target.closest("[data-regenerate-storyboard]")) return generateAnimationPlan({ force: true });
    const button = event.target.closest("[data-generate-shot-video]");
    if (button) return openShotVideoGenerator(button.dataset.generateShotVideo);
    const canvasShot = event.target.closest("[data-canvas-shot]");
    if (canvasShot) return enterStoryboardCanvas(state.selectedVariantId, canvasShot.dataset.canvasShot);
    if (handleStoryboardMediaClick(event)) return;
    if (event.target.closest("[data-location-reference-input]")) return;
    const locationGenerateButton = event.target.closest("[data-location-image-generate]");
    if (locationGenerateButton) return openLocationImageGenerator(locationGenerateButton.dataset.locationImageGenerate);
    const locationUploadButton = event.target.closest("[data-location-reference-upload]");
    if (locationUploadButton) return openLocationReferenceInput(locationUploadButton.dataset.locationReferenceUpload);
    const locationRemoveButton = event.target.closest("[data-location-reference-remove]");
    if (locationRemoveButton) return removeLocationReferenceImage(locationRemoveButton.dataset.locationReferenceRemove);
    const referenceLibraryButton = event.target.closest("[data-character-reference-library]");
    if (referenceLibraryButton) return pickCharacterReferenceFromLibrary(referenceLibraryButton.dataset.characterReferenceLibrary);
    const referenceUploadButton = event.target.closest("[data-character-reference-upload]");
    if (referenceUploadButton) return openCharacterReferenceInput(referenceUploadButton.dataset.characterReferenceUpload);
    const audioLibraryButton = event.target.closest("[data-character-audio-library]");
    if (audioLibraryButton) return pickCharacterAudioFromLibrary(audioLibraryButton.dataset.characterAudioLibrary);
    const audioUploadButton = event.target.closest("[data-character-audio-upload]");
    if (audioUploadButton) return openCharacterAudioInput(audioUploadButton.dataset.characterAudioUpload);
    const audioRemoveButton = event.target.closest("[data-character-audio-remove]");
    if (audioRemoveButton) {
      return removeCharacterReferenceAudio(
        audioRemoveButton.dataset.characterAudioIndex,
        audioRemoveButton.dataset.characterAudioRemove
      );
    }
    if (event.target.closest("[data-character-audio-clips]")) return;
    // 两个隐藏 file input 都必须在这里挡掉：openCharacterAudioInput / openCharacterReferenceInput
    // 是用 input.click() 打开选择器的，那次原生 click 会冒泡回这个委托监听器。音频 input 少了这道
    // 守卫时会一路落到下面的整卡兜底，于是「上传音色/叫声」在打开音频选择器之后又打开了图片选择器，
    // 图片框盖在上面——用户看到的就是让他传图片。
    if (event.target.closest("[data-character-audio-input]")) return;
    if (event.target.closest("[data-character-reference-input]")) return;
    const card = event.target.closest("[data-character-reference-card]");
    if (card) return openCharacterReferenceInput(card.dataset.characterReferenceCard);
  });
  elements.animationPlan.addEventListener("change", (event) => {
    const audioInput = event.target.closest("[data-character-audio-input]");
    if (audioInput) {
      const files = [...(audioInput.files || [])];
      audioInput.value = "";
      if (files.length) addCharacterReferenceAudioFiles(audioInput.dataset.characterAudioInput, files);
      return;
    }
    const locationInput = event.target.closest("[data-location-reference-input]");
    if (locationInput) {
      const file = locationInput.files?.[0];
      locationInput.value = "";
      if (file) uploadLocationReferenceImage(locationInput.dataset.locationReferenceInput, file);
      return;
    }
    const input = event.target.closest("[data-character-reference-input]");
    if (input && input.files[0]) {
      refineCharacterReferenceWithImage(input.dataset.characterReferenceInput, input.files[0]);
      input.value = "";
    }
  });
  // 「之前生成的版本」折叠框重画后保持开合（toggle 不冒泡，用捕获）。
  function rememberHistoryPanel(event) {
    const details = event.target.closest?.("[data-shot-video-history]");
    if (details) state.shotVideoHistoryOpen[details.dataset.shotVideoHistory] = details.open;
  }
  elements.animationPlan.addEventListener("toggle", rememberHistoryPanel, true);
  elements.canvasHost.addEventListener("toggle", rememberHistoryPanel, true);
  elements.animationPlan.addEventListener("dragenter", handleCharacterReferenceDrag);
  elements.animationPlan.addEventListener("dragover", handleCharacterReferenceDrag);
  elements.animationPlan.addEventListener("dragleave", handleCharacterReferenceDragLeave);
  elements.animationPlan.addEventListener("drop", handleCharacterReferenceDrop);
  window.addEventListener("popstate", renderRoute);
  [elements.fixedCharacter, elements.vertical, elements.constraints].forEach((element) => element.addEventListener("input", handleProfileInput));
  elements.transcript.addEventListener("input", async () => {
    if (state.characterBoundaryProfile || state.production.runId) await invalidateGlobalCharacterBoundary("字幕或台词文本已修改；旧的生产 Run 与全局角色边界已失效，请重新运行工作流。");
  });
}

async function resumeBrowserWorkspace() {
  try {
    if (await browserWorkspace.resume()) {
      clearVideoWorkspaceUi();
      sourceLoading = true;
      await restoreBrowserWorkspace();
    }
  } catch (error) {
    showError(error.message || "页面会话暂时无法重新连接，请刷新重试。", "notice");
  }
}

async function touchBrowserWorkspace() {
  try {
    if (await browserWorkspace.touch()) {
      clearVideoWorkspaceUi();
      sourceLoading = false;
      validateReady();
      showError("上次页面会话已结束，视频与生成结果已清理；创作宇宙设置已保留。", "notice");
    }
  } catch { /* A temporary outage does not discard this tab's workspace identity. */ }
}

async function restoreBrowserWorkspace() {
  const epoch = browserWorkspace.epoch;
  try {
    const params = new URLSearchParams(location.search);
    const canvasLink = /\/canvas\/?$/.test(location.pathname) && params.get("project") && params.get("run");
    const workspace = await browserWorkspace.start(canvasLink ? params.get("workspace") : undefined);
    const active = canvasLink ? {projectId:params.get("project"),runId:params.get("run")} : workspace.run;
    if (canvasLink && params.get("workspace") && (workspace.run?.projectId !== active.projectId || workspace.run?.runId !== active.runId)) {
      throw new Error("当前工作区与保存的画布不匹配。请从首页重新打开。");
    }
    assertWorkspaceCurrent(epoch);
    if (workspace.source && (!canvasLink || params.get("workspace"))) {
      const source = workspace.source;
      const response = await fetch(source.url, { cache: "no-store" });
      if (!response.ok) throw new Error("保存的原视频无法读取，请重新选择视频。");
      const file = new File([await response.blob()], source.name, {
        type: source.type, lastModified: source.lastModified
      });
      if (await sourceFileSha256(file) !== source.digest) throw new Error("保存的原视频校验失败，请重新选择视频。");
      assertWorkspaceCurrent(epoch);
      await loadSourceVideo(file, epoch);
    }
    assertWorkspaceCurrent(epoch);
    if (active) {
      await restoreActiveProductionRun(active, epoch);
      assertWorkspaceCurrent(epoch);
      if (!workspace.source && !isStoryEntryMode()) showError("已恢复导入包的生成结果，但该包未包含原视频。重新选择视频会清除这些结果。", "notice");
    }
  } catch (error) {
    if (browserWorkspace.isCurrent(epoch)) showError(error.message || "页面数据暂时无法恢复，请稍后刷新重试。", "notice");
  } finally {
    if (browserWorkspace.isCurrent(epoch)) {
      sourceLoading = false;
      validateReady();
    }
  }
}

function clearVideoWorkspaceUi({ keepSource = false } = {}) {
  releaseStoryboardCanvas();
  resetDirectorClientState();
  if (!keepSource) {
    state.storyDraftStyleBible = null;
    state.storyDraftStyleBibleManual = false;
    state.file = null;
    state.videoDataUrl = null;
    state.frames = [];
    state.metadata = null;
  }
  state.backgroundMusicDrafts = {};
  state.running = false;
  state.storyRunning = false;
  // 体检进行中换了工作区时，体检流程看到 epoch 已变会直接返回、不复位这个标记；
  // 漏掉它会让「生成完整剧情」此后永远静默不响应（2026-10-05 修复）。面板属于旧命题，一并清掉。
  state.storyPrecheckRunning = false;
  clearFullStoryPrecheck();
  state.animationRunning = false;
  state.variantsRegenerating = false;
  state.shotVideoGeneration.dialogueDriveAudio = null;
  state.shotVideoGeneration.ttsLineOverrides = {};
  state.shotVideoGeneration.ttsSynthesizing = false;
  activeShotVideoSubmissions.clear();
  activeShotTtsShots.clear();
  if (!keepSource) {
    if (state.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
    elements.preview.pause();
    elements.preview.removeAttribute("src");
    elements.preview.load();
    elements.transcript.value = "";
    elements.frames.innerHTML = skeletonFrames(10);
    elements.frameStatus.textContent = "等待抽帧";
    elements.fileName.textContent = "";
    elements.fileMeta.textContent = "";
    elements.dropzone.classList.remove("hidden");
    elements.videoInfo.classList.add("hidden");
  }
  for (const element of [elements.sourceTranscript, elements.analysis, elements.script, elements.brief, elements.guardrails, elements.variants,
    elements.fullStory, elements.animationPlan, elements.selectedVariantSummary, elements.characterImageResults,
    elements.locationImageResults, elements.shotVideoResults]) {
    element.innerHTML = "";
  }
  for (const element of [elements.storyStatus, elements.animationStatus,
    elements.characterImageStatus, elements.locationImageStatus, elements.shotVideoStatus]) element.textContent = "";
  for (const key of Object.keys(emptyMediaDialogs)) state[key] = structuredClone(emptyMediaDialogs[key]);
  for (const element of [elements.characterImageModal, elements.locationImageModal, elements.shotVideoModal,
    elements.generatedImagePreview, elements.export,
    elements.resultStack]) element.classList.add("hidden");
  elements.generatedImagePreviewImage.removeAttribute("src");
  resetCharacterImageReference();
  elements.characterImagePromptPreview.value = "";
  elements.shotVideoPromptPreview.value = "";
  activeShotPromptReviewController?.abort();
  activeShotPromptReviewController = null;
  activeShotPromptReviewShotId = "";
  activeShotPromptDraftShots.clear();
  shotPromptReviewStateByShot.clear();
  renderShotPromptFinalReviewPanel();
  if (elements.saveModelSettings) elements.saveModelSettings.disabled = false;
  if (elements.setDefaultModelSettings) elements.setDefaultModelSettings.disabled = false;
  elements.resetModelSettings.disabled = false;
  setCharacterImageRunning(false);
  setShotVideoGeneratorRunning(false);
  document.body.classList.remove("modal-open");
  elements.empty.classList.remove("hidden");
  setRunning(false);
  setStoryRunning(false);
  setAnimationRunning(false);
  resetPipeline();
  renderStoryDurationOptions();
  history.replaceState({}, "", window.location.pathname);
  renderRoute();
}

async function handleFile(file) {
  if (!file.type.startsWith("video/")) return showError("请选择视频文件。支持 MP4、MOV、WebM 等浏览器可播放格式。");
  const epoch = browserWorkspace.beginChange();
  sourceLoading = true;
  clearVideoWorkspaceUi();
  showError("");
  elements.run.disabled = true;
  elements.uploadHint.textContent = "正在清理上一段视频并保存新视频…";
  try {
    const workspace = await browserWorkspace.replaceSource(file, epoch);
    if (!workspace) return;
    assertWorkspaceCurrent(epoch);
    await loadSourceVideo(file, epoch);
  } catch (error) {
    if (browserWorkspace.isCurrent(epoch)) showError(error.message || "视频保存失败，请重新选择视频。");
  } finally {
    if (browserWorkspace.isCurrent(epoch)) {
      sourceLoading = false;
      elements.uploadHint.textContent = "或点击选择文件 · MP4 / MOV / WebM";
      validateReady();
    }
  }
}

async function loadSourceVideo(file, epoch) {
  assertWorkspaceCurrent(epoch);
  const media = analysisMediaSettings();
  if (state.mode !== "demo" && media.mediaMode === "video" && file.size > media.nativeVideoMaxBytes) {
    throw new Error(`当前强制使用原生视频，文件不能超过 ${formatBytes(media.nativeVideoMaxBytes)}。请压缩视频或改用 auto 模式。`);
  }
  state.file = file;
  state.frames = [];
  state.videoDataUrl = null;
  elements.dropzone.classList.add("hidden");
  elements.videoInfo.classList.remove("hidden");
  elements.fileName.textContent = file.name;
  elements.fileMeta.textContent = `${formatBytes(file.size)} · 正在读取视频`;
  if (state.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(state.previewUrl);
  // The persisted source endpoint stays the same across replacements. Bind the
  // player to this exact File, as sampling does, so it cannot reuse old media.
  state.previewUrl = URL.createObjectURL(file);
  elements.preview.src = state.previewUrl;
  elements.frames.innerHTML = skeletonFrames(10);
  elements.frameStatus.textContent = "正在抽取关键帧…";
  elements.run.disabled = true;
  try {
    const shouldReadNativeVideo = state.mode !== "demo"
      && media.mediaMode !== "frames"
      && file.size <= media.nativeVideoMaxBytes;
    const [sampled, videoDataUrl] = await Promise.all([
      sampleVideo(file, 10),
      shouldReadNativeVideo ? readFileAsDataUrl(file) : Promise.resolve(null)
    ]);
    assertWorkspaceCurrent(epoch);
    state.frames = sampled.frames;
    state.videoDataUrl = videoDataUrl;
    state.metadata = sampled.metadata;
    renderStoryDurationOptions();
    elements.fileMeta.textContent = `${formatBytes(file.size)} · ${formatTime(sampled.metadata.duration)} · ${sampled.metadata.width}×${sampled.metadata.height}`;
    elements.frames.innerHTML = sampled.frames.map((frame, index) => `<div class="frame"><img src="${frame.dataUrl}" alt="采样画面 ${index + 1}"><span>F${index + 1} · ${formatTime(frame.timestamp)}</span></div>`).join("");
    renderFrameStripMore();
    const mediaNote = videoDataUrl
      ? "原生视频已就绪"
      : state.mode !== "demo" && media.mediaMode !== "frames" && file.size > media.nativeVideoMaxBytes
        ? "视频较大，使用关键帧"
        : "关键帧模式";
    elements.frameStatus.textContent = `已抽取 ${sampled.frames.length} 帧 · ${mediaNote}`;
  } catch (error) {
    assertWorkspaceCurrent(epoch);
    state.file = null;
    elements.frameStatus.textContent = "抽帧失败";
    throw new Error(`无法读取视频：${error.message}`);
  }
}

async function sampleVideo(file, count) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await once(video, "loadedmetadata", 20_000);
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("未识别到有效时长");
    const actualCount = Math.max(6, Math.min(count, Math.ceil(duration / 4)));
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    const frames = [];
    for (let index = 0; index < actualCount; index += 1) {
      const ratio = actualCount === 1 ? .5 : .03 + (.94 * index / (actualCount - 1));
      const timestamp = Math.min(duration - .02, Math.max(0, duration * ratio));
      video.currentTime = timestamp;
      await once(video, "seeked", 12_000);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push({ timestamp: Number(timestamp.toFixed(2)), dataUrl: canvas.toDataURL("image/jpeg", .72) });
    }
    return { frames, metadata: { name: file.name, size: file.size, type: file.type, duration, width: video.videoWidth, height: video.videoHeight } };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function once(target, event, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`${event} 超时`)); }, timeout);
    const onEvent = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error("浏览器无法解码该视频")); };
    const cleanup = () => { clearTimeout(timer); target.removeEventListener(event, onEvent); target.removeEventListener("error", onError); };
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener("error", onError, { once: true });
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result), { once: true });
    reader.addEventListener("error", () => reject(new Error("无法读取文件")), { once: true });
    reader.readAsDataURL(file);
  });
}

async function urlToDataUrl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`无法读取生成图片（${response.status}）`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result), { once: true });
    reader.addEventListener("error", () => reject(new Error("无法读取生成图片")), { once: true });
    reader.readAsDataURL(blob);
  });
}

async function runWorkflow() {
  if (isStoryEntryMode()) return runStoryEntryWorkflow();
  const workspaceEpoch = browserWorkspace.epoch;
  if (state.running || sourceLoading || !browserWorkspace.workspace) return;
  const previousTask = state.taskSnapshots[state.directorTaskId];
  if (directorTrackingEnded(previousTask)) {
    showError("");
    setRunning(true);
    return attachRestoredDirectorPipeline(previousTask);
  }
  const creatorProfile = profile();
  if (!creatorProfile.fixedCharacter || !creatorProfile.vertical) return showError("请填写固定角色和垂直赛道。 ");
  state.running = true;
  state.directorTaskId = "";
  state.directorControlRequest = null;
  showError("");
  setRunning(true);
  elements.empty.classList.add("hidden");
  elements.resultStack.classList.remove("hidden");
  try {
    const active = await activeProductionTasks();
    const activePipeline = active.find((task) => task.kind === "directorPipeline");
    let task = activePipeline || null;
    if (!task && active.length) {
      const confirmed = window.confirm(
        "当前 Run 还有正在执行的任务。是否明确放弃这些任务并开始新的 Run？\n\n"
        + "放弃不等于取消远端调用，供应商任务仍可能继续并产生费用。"
      );
      if (!confirmed) throw new Error("已保留当前任务，未创建新的 Run。");
      await abandonProductionTasks(active);
    }
    if (!task) {
      // 即使 Analyze 在首个 Artifact 落盘前就被 Node 重启打断，也必须继续原 Run；
      // 是否从第几阶段开始只由服务端 current Artifact 链决定。显式 abandon 会先
      // 清空 state.production，因此不会误复用已经放弃的 Run。
      const continuingInterruptedRun = Boolean(
        state.production.projectId
        && state.production.runId
        && !state.output.themeVariants
      );
      const resumeNeedsMedia = !continuingInterruptedRun || [
        "referenceAnalysis",
        "sourceScriptReconstruction",
        "visualGuardrails"
      ].some((artifactId) => state.production.artifacts?.[artifactId]?.status !== "current");
      if (resumeNeedsMedia && state.frames.length < 3) {
        throw new Error("请重新上传当前 Run 的同一源视频；服务端会先校验 SHA-256，再从首个未完成阶段继续。");
      }
      if (!continuingInterruptedRun) resetDirectorClientState();
      resetPipeline();
      [elements.sourceTranscript, elements.analysis, elements.script, elements.brief, elements.guardrails, elements.variants]
        .forEach((element) => { element.innerHTML = ""; element.classList.add("hidden"); });
      if (continuingInterruptedRun) renderRestoredDirectorArtifacts();
      const media = analysisMediaSettings();
      if (!state.videoDataUrl && state.file && state.mode !== "demo" && media.mediaMode !== "frames"
        && state.file.size <= media.nativeVideoMaxBytes) {
        const videoDataUrl = await readFileAsDataUrl(state.file);
        assertWorkspaceCurrent(workspaceEpoch);
        state.videoDataUrl = videoDataUrl;
      }
      if (state.mode !== "demo" && media.mediaMode === "video" && state.file?.size > media.nativeVideoMaxBytes) {
        throw new Error(`当前强制使用原生视频，文件不能超过 ${formatBytes(media.nativeVideoMaxBytes)}。`);
      }
      const canSendNativeVideo = Boolean(state.videoDataUrl)
        && state.mode !== "demo"
        && media.mediaMode !== "frames"
        && state.file?.size <= media.nativeVideoMaxBytes;
      const sourceVideoDigest = await sourceFileSha256(state.file);
      assertWorkspaceCurrent(workspaceEpoch);
      const shared = withModelOverrides({
        frames: state.frames,
        ...(canSendNativeVideo ? { video: { dataUrl: state.videoDataUrl, mimeType: state.file.type, size: state.file.size } } : {}),
        metadata: state.metadata,
        transcript: elements.transcript.value.trim(),
        creatorProfile,
        count: Number(elements.variantCount.value),
        // 候选阶段的时长目标必须从这里就带上。§2.10 写着「浏览器请求体、server.js 入口校验、
        // Durable buildInput 白名单三处缺一不可」，而实际漏的正是这一处：白名单读的是
        // raw.targetDurationSeconds，一键 AI 导演送进 directorPipeline 的 shared 里却没有这个键，
        // 于是 variantsPrompt 取不到目标、durationRule 整段省略——**静默降级**。只有手动点
        //「换一批」那条路送到了，所以现象是「换一批有效、一键跑无效」。
        //
        // 实测代价（2026-09-09 六份真实导出包）：五个带 lineage 的 run 全部生成于 09-05 修复之后，
        // 候选 estimatedSeconds 合计 20/20 落在窗口外——原片 33 秒的写成 56-60 秒、原片 122 秒的
        // 写成 60-90 秒；唯一 4/4 落在窗口内的那份，四个候选精确等于窗口下界。而下游 Full Story
        // 6/6 命中 Math.round(原片时长)，于是候选估的 60 秒要么被压进 33 秒、要么被摊到 122 秒，
        // 正是 docs/待解决项.md 第 1 条「单场动作过载」的上游。
        targetDurationSeconds: resolveStoryDurationTarget(state.storyDurationTarget, {
          metadata: state.metadata,
          sourceScriptReconstruction: state.output.sourceScriptReconstruction
        }),
        sourceVideoDigest
      });
      if (!continuingInterruptedRun) {
        const productionRun = await api("/api/production/run/start", {
          ...browserWorkspace.reference(),
          metadata: {
            sourceVideo: state.metadata,
            sourceVideoDigest,
            creatorProfile,
            transcript: shared.transcript
          }
        });
        state.production = productionStateFromRun(productionRun);
        persistActiveProductionRun();
      }
      assertWorkspaceCurrent(workspaceEpoch);
      const created = await createDurableTask("directorPipeline", shared);
      task = created.task;
    }
    const completedTask = await waitForDurableTask(task, updateDirectorTaskProgress);
    recordStageUsage(completedTask.usage);
    await directorArtifactSynchronizer.sync(completedTask);
    assertWorkspaceCurrent(workspaceEpoch);
    renderDirectorTaskStatus(completedTask);
    elements.export.classList.remove("hidden");
    elements.variants.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (isTaskCapacityError(error)) {
      showError(taskCapacityMessage(error), "notice");
      return;
    }
    renderDirectorTaskError(error, "工作流执行失败");
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.running = false;
    setRunning(false);
    validateReady();
  }
}

// ---------------------------------------------------------------------------
// 「从剧情开始」（2026-10-09）
//
// 没有参考视频：服务端先建一个剧情 Run 并写入 storySource，再跑两步。
// - 只给角色设定：角色边界 → 单个故事候选，最后由服务端签发选中记录 variant:V1；
// - 粘贴完整故事：角色边界 → 可翻拍镜头（原文直接拆场，fullStory:V1），没有候选这一步，
//   V1 是「故事位」。
// 之后的 4.0 分镜、角色参考图和镜头视频沿用原有页面与任务，只是请求体不带参考视频那三份上游。
// 故事原文只存在服务端的 storySource 里。

function isStoryEntryMode() {
  return state.entryMode === STORY_ENTRY_MODE;
}

// 「粘贴完整故事」的剧情 Run：没有故事候选，原文直接拆成可翻拍镜头。
function isStorySourceRun() {
  return isStoryEntryMode() && state.storyMode === STORY_MODE_FULL_TEXT;
}

// 故事位：只在页面内部代替「选中的候选」，让只认 id 的地方照常工作。它不是候选，
// 从不当成候选发给服务端（见 candidateCopy）。
function storySourceSlot() {
  return {
    id: STORY_ENTRY_VARIANT_ID,
    title: state.fullStories[STORY_ENTRY_VARIANT_ID]?.title || "你的故事",
    storySourceSlot: true
  };
}

// 请求体里的候选副本：故事位只发 variantId；其余照旧发候选，由服务端逐字核对。
function candidateCopy(variant, key = "variant") {
  return variant?.storySourceSlot ? { variantId: variant.id } : { [key]: variant };
}

// 页面叫法：剧情入口的 4.0 计划叫「分镜」，粘贴完整故事的 fullStory 叫「可翻拍镜头」；
// 参考视频入口的文字一律不变。
function planLabel() { return isStoryEntryMode() ? "分镜" : "动画镜头生产包"; }
function planShortLabel() { return isStoryEntryMode() ? "分镜" : "动画生产包"; }
function fullStoryLabel() { return isStorySourceRun() ? "可翻拍镜头" : "完整剧情"; }

function storyPipelineLabels() {
  return isStorySourceRun()
    ? { start: "开始拆镜头", queued: "拆镜头排队中…", running: "拆镜头中…", continue: "继续拆镜头", restart: "重新开始拆镜头", failed: "拆镜头失败", interrupted: "拆镜头未能继续", noun: "拆镜头" }
    : { start: "开始剧情准备", queued: "剧情准备排队中…", running: "剧情准备中…", continue: "继续剧情准备", restart: "重新开始剧情准备", failed: "剧情准备失败", interrupted: "剧情准备未能继续", noun: "剧情准备" };
}

// 剧情准备走完的标志：粘贴完整故事是可翻拍镜头，只给角色设定是服务端签发的选中记录。
function storyPipelineDoneArtifactId() {
  return isStorySourceRun() ? `fullStory:${STORY_ENTRY_VARIANT_ID}` : `variant:${STORY_ENTRY_VARIANT_ID}`;
}

// 任务状态里的叫法：剧情入口的 animationPlan 叫「分镜」、storyPipeline 叫「拆镜头 / 剧情准备」；
// 其余返回空串，沿用 task-status-ui.js 的默认叫法。
function storyEntryTaskKindLabel(kind) {
  if (!isStoryEntryMode()) return "";
  if (kind === "animationPlan") return planShortLabel();
  if (kind === "storyPipeline") return storyPipelineLabels().noun;
  return "";
}

// 参考视频那三份上游的浏览器副本。剧情 Run 没有它们，请求体里整个键都不能出现
// （null 也不行：服务端会把出现的键当成副本去核对）。
function videoUpstreamCopies() {
  if (isStoryEntryMode()) return {};
  return {
    referenceAnalysis: state.output.referenceAnalysis,
    sourceScriptReconstruction: state.output.sourceScriptReconstruction,
    creativeBrief: state.output.creativeBrief
  };
}

function currentStorySourceDraft() {
  const draft = state.storyMode === STORY_MODE_FULL_TEXT
    ? { storyMode: STORY_MODE_FULL_TEXT, storyText: elements.storySourceText.value }
    : { storyMode: STORY_MODE_CHARACTER_ONLY };
  return state.storyDraftStyleBible ? { ...draft, styleBible: state.storyDraftStyleBible } : draft;
}

function updateStorySourceCounter() {
  const length = storyTextLength(normalizeStoryText(elements.storySourceText.value));
  elements.storySourceCounter.textContent = `${length} / ${STORY_SOURCE_TEXT_MAX_CHARS}`;
  elements.storySourceCounter.classList.toggle("over-limit", length > STORY_SOURCE_TEXT_MAX_CHARS);
}

function syncStorySourceStyleBibleUi() {
  if (!elements.storySourceStyleBibleRow || !elements.storySourceStyleBibleToggle) return;
  elements.storySourceStyleBibleRow.classList.toggle("hidden", state.storyMode !== STORY_MODE_FULL_TEXT);
  const active = state.storyDraftStyleBible;
  elements.storySourceStyleBibleToggle.checked = Boolean(active);
  if (elements.storySourceStyleBibleLabel) {
    elements.storySourceStyleBibleLabel.textContent = active?.title
      ? `已启用分镜风格圣经：《${active.title}》（横版舞台同轴跳切 / 贴脸 O_O）`
      : "启用高反差轻喜剧分镜规则（横版舞台同轴跳切 / 贴脸 O_O）";
  }
}

function resolveManualStorySourceStyleBible() {
  try {
    const libraryActive = planLibraryUi?.activeStyleBible;
    if (libraryActive) return libraryActive;
  } catch { /* ignore invalid unsaved custom draft */ }
  const presets = planLibraryUi?.styleBibleInfo?.presets || [];
  const comedyPreset = presets.find((item) => item?.id === "comedy-contrast-45ep") || presets[0];
  if (comedyPreset) {
    return {
      presetId: comedyPreset.id,
      title: comedyPreset.title,
      content: comedyPreset.content
    };
  }
  return {
    presetId: "comedy-contrast-45ep",
    title: "45 集高反差轻喜剧圣经（盲评 9.1 分）"
  };
}

async function handleStorySourceStyleBibleToggle() {
  if (!elements.storySourceStyleBibleToggle) return;
  if (state.running) {
    syncStorySourceStyleBibleUi();
    return;
  }
  const previous = state.storyDraftStyleBible;
  const previousManual = state.storyDraftStyleBibleManual;
  if (elements.storySourceStyleBibleToggle.checked) {
    state.storyDraftStyleBible = resolveManualStorySourceStyleBible();
    state.storyDraftStyleBibleManual = true;
  } else {
    state.storyDraftStyleBible = null;
    state.storyDraftStyleBibleManual = false;
  }
  syncStorySourceStyleBibleUi();
  if (await invalidateIfStorySourceChanged() === false) {
    state.storyDraftStyleBible = previous;
    state.storyDraftStyleBibleManual = previousManual;
    syncStorySourceStyleBibleUi();
  }
  validateReady();
}

function applyEntryModeUi() {
  const storyEntry = isStoryEntryMode();
  document.body.classList.toggle("story-entry-mode", storyEntry);
  document.body.classList.toggle("story-source-mode", isStorySourceRun());
  elements.entryModeStory.checked = storyEntry;
  elements.entryModeVideo.checked = !storyEntry;
  elements.storyModeFullText.checked = state.storyMode === STORY_MODE_FULL_TEXT;
  elements.storyModeCharacterOnly.checked = state.storyMode === STORY_MODE_CHARACTER_ONLY;
  elements.storySourceField.classList.toggle("hidden", state.storyMode !== STORY_MODE_FULL_TEXT);
  syncStorySourceStyleBibleUi();
  updateStorySourceCounter();
  renderStoryDurationOptions();
  renderDirectorControls();
}

// 切换入口会作废当前 Run：两种 Run 的上游完全不同，不能混在一页里。
async function handleEntryModeChange(mode) {
  const next = mode === STORY_ENTRY_MODE ? STORY_ENTRY_MODE : "video";
  if (next === state.entryMode) return;
  if (state.running) { applyEntryModeUi(); return; }
  if (state.production.runId) {
    const confirmed = window.confirm("切换入口会清空当前页面的生成结果（服务端会删除当前 Run）。继续吗？");
    if (!confirmed || !await invalidateGlobalCharacterBoundary("已切换入口，原来的生成结果已清空。")) {
      applyEntryModeUi();
      return;
    }
  }
  state.entryMode = next;
  state.storyDraftStyleBible = null;
  state.storyDraftStyleBibleManual = false;
  applyEntryModeUi();
  validateReady();
}

async function handleStoryModeChange(mode) {
  const next = mode === STORY_MODE_CHARACTER_ONLY ? STORY_MODE_CHARACTER_ONLY : STORY_MODE_FULL_TEXT;
  if (next === state.storyMode) return;
  const previous = state.storyMode;
  const previousStyleBible = state.storyDraftStyleBible;
  const previousManual = state.storyDraftStyleBibleManual;
  state.storyMode = next;
  state.storyDraftStyleBible = null;
  state.storyDraftStyleBibleManual = false;
  applyEntryModeUi();
  // 两种模式的 Run 结构不同（有没有候选）：没能作废旧 Run 时，模式也要退回去，不能和 Run 对不上。
  if (await invalidateIfStorySourceChanged() === false) {
    state.storyMode = previous;
    state.storyDraftStyleBible = previousStyleBible;
    state.storyDraftStyleBibleManual = previousManual;
    applyEntryModeUi();
  }
  validateReady();
}

async function handleStorySourceInput() {
  if (!normalizeStoryText(elements.storySourceText.value) && !state.storyDraftStyleBibleManual) {
    state.storyDraftStyleBible = null;
    syncStorySourceStyleBibleUi();
  }
  updateStorySourceCounter();
  await invalidateIfStorySourceChanged();
  validateReady();
}

// 剧情 Run 已经按开始时的原文签过角色边界；原文或模式一改，就和固定角色设定被修改一样作废 Run。
// 返回值：没有需要作废的 Run 时是 undefined，否则是作废是否成功。
async function invalidateIfStorySourceChanged() {
  if (!isStoryEntryMode() || !state.production.runId || !state.output.storySource || state.running) return undefined;
  let draft = null;
  try { draft = normalizeStorySource(currentStorySourceDraft()); } catch { draft = null; }
  if (draft && JSON.stringify(draft) === JSON.stringify(state.output.storySource)) return undefined;
  return invalidateGlobalCharacterBoundary("故事原文或剧情模式已修改；当前剧情 Run 已失效，请重新开始。");
}

function storyEntryRunLabel(task) {
  const labels = storyPipelineLabels();
  if (isActiveTask(task)) return task.status === "queued" ? labels.queued : labels.running;
  if (state.running) return "正在开始…";
  if (!state.production.runId || !state.output.storySource) return labels.start;
  return state.production.artifacts?.[storyPipelineDoneArtifactId()]?.status === "current"
    ? labels.restart
    : labels.continue;
}

// 同一个剧情 Run 停在半路（可翻拍镜头或选中记录还没出来）、原文也没改时继续它；否则开新的剧情 Run。
// runStoryEntryWorkflow 与导演助手共用这一处判断。
function storyEntryContinuing(storySource) {
  return Boolean(state.production.runId && state.output.storySource
    && JSON.stringify(state.output.storySource) === JSON.stringify(storySource)
    && state.production.artifacts?.[storyPipelineDoneArtifactId()]?.status !== "current");
}

async function runStoryEntryWorkflow() {
  let workspaceEpoch = browserWorkspace.epoch;
  if (state.running || sourceLoading || !browserWorkspace.workspace) return;
  const creatorProfile = profile();
  if (!creatorProfile.fixedCharacter || !creatorProfile.vertical) return showError("请填写固定角色和垂直赛道。");
  let storySource;
  try {
    storySource = normalizeStorySource(currentStorySourceDraft());
  } catch (error) {
    return showError(error.message);
  }
  state.running = true;
  state.directorTaskId = "";
  showError("");
  setRunning(true);
  try {
    const active = await activeProductionTasks();
    let task = active.find((item) => item.kind === "storyPipeline") || null;
    if (!task && active.length) {
      const confirmed = window.confirm(
        "当前 Run 还有正在执行的任务。是否明确放弃这些任务并开始新的剧情 Run？\n\n"
        + "放弃不等于取消远端调用，供应商任务仍可能继续并产生费用。"
      );
      if (!confirmed) throw new Error("已保留当前任务，未开始新的剧情 Run。");
      await abandonProductionTasks(active);
    }
    if (!task) {
      const continuing = storyEntryContinuing(storySource);
      if (!continuing) {
        if (state.file || state.production.runId) {
          const confirmed = window.confirm(`${storyPipelineLabels().start}会清空当前页面已上传的视频和已有的生成结果。继续吗？`);
          if (!confirmed) throw new Error("已保留当前页面内容，没有开始新的剧情 Run。");
        }
        const started = await startStoryEntryRun(creatorProfile, storySource, workspaceEpoch);
        if (!started) return;
        workspaceEpoch = started.epoch;
        if (state.production.runId && storySource.storyMode === STORY_MODE_FULL_TEXT) {
          void planHistoryUi.linkRunToAdoptedSession(state.production.runId, storySource.storyText || "");
        }
      }
      elements.empty.classList.add("hidden");
      elements.resultStack.classList.remove("hidden");
      assertWorkspaceCurrent(workspaceEpoch);
      const storyTargetDuration = resolveStoryDurationTarget(state.storyDurationTarget, { entryMode: STORY_ENTRY_MODE });
      const created = await createDurableTask("storyPipeline", withModelOverrides({
        creatorProfile,
        ...(Number.isInteger(storyTargetDuration) ? { targetDurationSeconds: storyTargetDuration } : {})
      }));
      task = created.task;
      document.querySelector("#resultsSection")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
    state.directorTaskId = task.taskId;
    const completed = await waitForDurableTask(task, renderStoryPipelineTaskStatus);
    recordStageUsage(completed.usage);
    await reloadActiveProductionRun();
    assertWorkspaceCurrent(workspaceEpoch);
    renderStoryPipelineTaskStatus(completed);
    elements.export.classList.remove("hidden");
    // 粘贴完整故事：拆好就直接进分场页给用户看；只给角色设定：先看首页的故事候选。
    if (isStorySourceRun() && state.fullStories[STORY_ENTRY_VARIANT_ID]) navigateToStory(STORY_ENTRY_VARIANT_ID);
    else elements.variants.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (isTaskCapacityError(error)) {
      showError(taskCapacityMessage(error), "notice");
      return;
    }
    if (error.task) renderStoryPipelineTaskStatus(error.task);
    showError(error.message || storyPipelineLabels().failed, error.task && error.task.status !== "failed" ? "notice" : "error");
  } finally {
    if (browserWorkspace.isCurrent(workspaceEpoch)) {
      state.running = false;
      setRunning(false);
      validateReady();
    }
  }
}

// 建剧情 Run。服务端在建之前会清空本页的视频和旧 Run，所以成功后页面也换成新的生命周期。
// 故事里找不到固定角色的名字时，服务端先拒绝并说明原因；用户确认后再带着确认重发一次。
async function startStoryEntryRun(creatorProfile, storySource, workspaceEpoch) {
  const send = (acknowledgeProtagonistName) => browserWorkspace.startStoryRun({
    metadata: { creatorProfile },
    storySource,
    ...(acknowledgeProtagonistName ? { acknowledgeProtagonistName: true } : {})
  }, workspaceEpoch);
  let started;
  try {
    started = await send(false);
  } catch (error) {
    if (error.code !== "STORY_ENTRY_PROTAGONIST_NAME_MISSING") throw error;
    if (!window.confirm(`${error.message}\n\n确定这样继续吗？`)) {
      throw new Error("没有开始：可以在故事里写上固定角色的名字，或者把固定角色改成故事主角。");
    }
    started = await send(true);
  }
  if (!started) return null;
  const epoch = browserWorkspace.beginChange();
  clearVideoWorkspaceUi();
  sourceLoading = false;
  state.running = true;
  setRunning(true);
  state.production = productionStateFromRun({
    projectId: started.production.projectId,
    runId: started.production.runId,
    lineageSchemaVersion: started.production.lineageSchemaVersion
  });
  persistActiveProductionRun();
  await reloadActiveProductionRun();
  assertWorkspaceCurrent(epoch);
  return { epoch };
}

function renderStoryPipelineTaskStatus(task) {
  task = state.taskSnapshots[task.taskId] || task;
  state.directorTaskId = task.taskId;
  const order = ["guardrails", "variants"];
  // 第二步在页面上占同一格：只给角色设定是故事候选，粘贴完整故事是可翻拍镜头。
  const artifactToStage = {
    visualGuardrails: "guardrails",
    themeVariants: "variants",
    [`fullStory:${STORY_ENTRY_VARIANT_ID}`]: "variants"
  };
  const view = storyPipelineTaskView(task);
  const completed = task.status === "completed" ? order.length : Number(task.progress?.completedStages) || 0;
  order.forEach((stage, index) => setStage(stage, index < completed ? "done" : ""));
  const current = artifactToStage[String(task.progress?.currentStage || "")];
  if (current && order.indexOf(current) >= completed) setStage(current, view.stageStatus);
  renderDirectorControls(task);
}

async function attachRestoredStoryPipeline(task) {
  const workspaceEpoch = browserWorkspace.epoch;
  try {
    const completed = await waitForDurableTask(task, renderStoryPipelineTaskStatus);
    await reloadActiveProductionRun();
    assertWorkspaceCurrent(workspaceEpoch);
    renderStoryPipelineTaskStatus(completed);
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (error.task) renderStoryPipelineTaskStatus(error.task);
    showError(error.message || storyPipelineLabels().interrupted, "notice");
  } finally {
    if (browserWorkspace.isCurrent(workspaceEpoch)) {
      state.running = false;
      setRunning(false);
      validateReady();
    }
  }
}

// 「粘贴完整故事」的台词核对：服务端现算现给，只提示、不拦截、不落盘。
let storyDialogueCheckRequest = 0;
async function refreshStoryDialogueCheck() {
  const panel = elements.storyDialogueCheck;
  const variant = selectedVariant();
  // 粘贴完整故事，或参考视频 Run 里剧本格式的主题变体（2026-10-24）：两者都按原文拆场。
  const bySource = isStoryEntryMode()
    ? state.output.storySource?.storyMode === STORY_MODE_FULL_TEXT
    : isScriptVariant(variant);
  const applicable = bySource && variant && state.production.runId && state.fullStories[variant.id];
  const requestId = ++storyDialogueCheckRequest;
  if (!applicable) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }
  try {
    const report = await api("/api/production/story-entry/dialogue-check", {
      projectId: state.production.projectId,
      runId: state.production.runId,
      variantId: variant.id
    });
    if (requestId !== storyDialogueCheckRequest) return;
    renderStoryDialogueCheck(report);
  } catch (error) {
    if (requestId !== storyDialogueCheckRequest) return;
    panel.className = "result-card story-result story-dialogue-check warn";
    panel.innerHTML = `<p>台词核对暂时不可用：${escape(error.message || "请求失败")}</p>`;
  }
}

function renderStoryDialogueCheck(report) {
  const panel = elements.storyDialogueCheck;
  if (!report?.applicable) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }
  const missing = Array.isArray(report.missing) ? report.missing : [];
  // 粘贴完整故事的 Run 里 fullStory 叫「可翻拍镜头」、原文是用户的故事；参考视频 Run 里叫「完整剧情」、原文是选中的剧本。
  const storyLabel = fullStoryLabel();
  const sourceLabel = isStoryEntryMode() ? "原文" : "剧本";
  const planName = isStoryEntryMode() ? "分镜" : "动画生产包";
  const where = (item) => (item.artifact === "animationPlan" ? `${planName} ${item.location}` : `${storyLabel} ${item.location}`);
  panel.className = `result-card story-result story-dialogue-check${missing.length ? " warn" : ""}`;
  panel.innerHTML = missing.length
    ? `<h3>台词核对：${missing.length} 句在${sourceLabel}里找不到</h3>
      <p>只是提示，不拦截。这些台词可能被改写或新增了；需要的话可以重新拆分镜头或重新生成${planName}。比对时忽略标点和空格。</p>
      <ul>${missing.map((item) => `<li><span>${escape(where(item))}</span> · ${escape(item.speaker || "未标注")}：${escape(item.text)}</li>`).join("")}</ul>`
    : `<h3>台词核对：${escape(report.checked)} 句台词都能在${sourceLabel}里找到</h3>
      <p>${storyLabel}${state.output.animationPlan ? `和${planName}` : ""}里的台词去掉标点后都与${sourceLabel}一致。</p>`;
}

async function requestProductionArtifact({
  endpoint,
  requestBody,
  artifactId,
  artifactType: _artifactType,
  dependencyIds: _dependencyIds = [],
  dependencyRefs: _dependencyRefs = null,
  createMediaNamespace: _createMediaNamespace = false,
  contentForArtifact: _contentForArtifact = (value) => value,
  onTaskCreated = null
}) {
  assertActiveProductionRun();
  const kind = durableTaskKindForEndpoint(endpoint);
  const input = withModelOverrides({
    ...requestBody,
    ...(requestBody?.variant?.id ? { variantId: requestBody.variant.id } : {}),
    ...(artifactId.startsWith("fullStory:") || artifactId.startsWith("animationPlan:")
      ? { variantId: artifactId.split(":").slice(1).join(":") }
      : {})
  });
  const created = await createDurableTask(kind, input);
  if (onTaskCreated) onTaskCreated(created.task);
  const task = await waitForDurableTask(created.task);
  state.productionTasks ||= {};
  state.productionTasks[artifactId] = task;
  recordStageUsage(task.usage);
  // 分镜也保留当前选中篇（2026-10-25）：不保留时按「最新提交了分镜的那篇」恢复，用户已经点进
  // 另一篇时会被悄悄切回去，那一篇的分镜被画到当前页上。
  const run = await reloadActiveProductionRun(state.production, { preserveSelectedVariant: ["fullStory", "animationPlan"].includes(kind) });
  const entry = run.latestArtifacts?.[artifactId];
  if (!entry?.lineage || entry.lineage.status !== "current") {
    throw new Error(`任务完成后没有找到 current Artifact：${artifactId}`);
  }
  return entry.content;
}

function durableTaskKindForEndpoint(endpoint) {
  const kinds = {
    "/api/variants": "variants",
    "/api/full-story": "fullStory",
    "/api/animation-plan": "animationPlan"
  };
  const kind = kinds[endpoint];
  if (!kind) throw new Error(`该操作尚未接入 Durable Task：${endpoint}`);
  return kind;
}

async function createDurableTask(kind, input) {
  const stage = kind === "shotVideo" ? "shotVideo" : ["characterReferenceImages","locationReferenceImages","canvasShotImage","canvasCameraImage","canvasPanorama","tailDenoise"].includes(kind) ? "imageGeneration" : "";
  const stageProvider = stage ? (input.modelOverrides?.[stage]?.provider || effectiveStageSetting(stage).provider) : "";
  if (stageProvider === "Lovart" || stageProvider === "Dreamina") {
    if (!state.providers[stageProvider]?.configured) {
      canvasAccount?.open();
      throw Error(stageProvider === "Dreamina" ? "请在画布账号弹窗连接即梦账号。" : "请在画布账号弹窗连接 Lovart 生成服务。");
    }
    input = {...input, accountVersion:state.providers[stageProvider].version};
  }
  return api("/api/tasks/create", {
    projectId: state.production.projectId,
    runId: state.production.runId,
    kind,
    input
  });
}

async function readDurableTask(taskId) {
  const workspaceEpoch = browserWorkspace.epoch;
  const query = new URLSearchParams({
    projectId: state.production.projectId,
    runId: state.production.runId
  });
  const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}?${query}`);
  const data = await response.json().catch(() => ({}));
  assertWorkspaceCurrent(workspaceEpoch);
  if (!response.ok || !data.ok) throw createApiRequestError(data, response.status, `任务查询失败（${response.status}）`);
  return data.task || data.result;
}

async function waitForDurableTask(initialTask, onProgress = null) {
  const workspaceEpoch = browserWorkspace.epoch;
  let task = initialTask;
  while (["queued", "running"].includes(task.status)) {
    assertWorkspaceCurrent(workspaceEpoch);
    updateTaskSnapshot(task);
    if (onProgress) await onProgress(task);
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    assertWorkspaceCurrent(workspaceEpoch);
    task = await readDurableTask(task.taskId);
    assertWorkspaceCurrent(workspaceEpoch);
  }
  assertWorkspaceCurrent(workspaceEpoch);
  updateTaskSnapshot(task);
  if (onProgress) await onProgress(task);
  assertWorkspaceCurrent(workspaceEpoch);
  if (task.status !== "completed") {
    const error = new Error(taskErrorMessage(task, `任务以 ${task.status} 结束`, state.providers.Lovart?.videos));
    error.code = task.error?.code || `TASK_${String(task.status || "failed").toUpperCase()}`;
    error.category = task.error?.category || "task";
    error.details = task.error?.details || [];
    error.task = task;
    throw error;
  }
  return task;
}

async function activeProductionTasks() {
  const workspaceEpoch = browserWorkspace.epoch;
  if (!state.production.projectId || !state.production.runId) return [];
  const query = new URLSearchParams({
    projectId: state.production.projectId,
    runId: state.production.runId,
    active: "1"
  });
  const response = await fetch(`/api/tasks?${query}`);
  const data = await response.json().catch(() => ({}));
  assertWorkspaceCurrent(workspaceEpoch);
  if (!response.ok || !data.ok) {
    throw createApiRequestError(data, response.status, `任务列表读取失败（${response.status}）`);
  }
  return Array.isArray(data.tasks) ? data.tasks : Array.isArray(data.result) ? data.result : [];
}

function isTaskCapacityError(error) {
  return error?.code === "TASK_CAPACITY_EXCEEDED" || Number(error?.status) === 429;
}

function taskCapacityMessage(error) {
  return error?.message || "服务器任务队列已满，请稍后重试。";
}

async function abandonProductionTasks(tasks) {
  const released = [];
  for (const task of tasks.filter((item) => !item.parentTaskId)) {
    const terminal = await api(`/api/tasks/${encodeURIComponent(task.taskId)}/release`, {
      projectId: task.projectId,
      runId: task.runId
    });
    if (["queued", "running"].includes(terminal?.status)) {
      throw new Error(`任务 ${task.taskId} 尚未释放，已阻止创建新 Run。`);
    }
    released.push(terminal);
  }
  return released;
}

async function reloadActiveProductionRun(expectedProduction = state.production, { preserveSelectedVariant = false } = {}) {
  const projectId = String(expectedProduction?.projectId || "");
  const runId = String(expectedProduction?.runId || "");
  if (!projectId || !runId) throw new Error("当前没有可重新加载的 Production Run");
  const run = await api("/api/production/run/load", {
    projectId,
    runId,
    includeContent: true
  });
  if (state.production.projectId !== projectId || state.production.runId !== runId) {
    const error = new Error("Production Run 已切换，已忽略旧任务的迟到同步结果");
    error.code = "DIRECTOR_RUN_SYNC_STALE";
    throw error;
  }
  state.production = productionStateFromRun(run);
  restoreRunArtifacts(run.latestArtifacts || {}, { selectedVariantId: preserveSelectedVariant ? state.selectedVariantId : null });
  persistActiveProductionRun();
  scheduleDirectorAgentRefresh();
  return run;
}

async function updateDirectorTaskProgress(task) {
  // Loading newly committed Artifacts re-renders the stage list. Apply the
  // task snapshot afterwards so that render cannot reset the active stage.
  await directorArtifactSynchronizer.sync(task);
  renderDirectorTaskStatus(task);
}

function renderDirectorTaskStatus(task) {
  // A control response may be newer than the poll which is still synchronizing
  // completed Artifacts. Always render the accepted snapshot for this task.
  task = state.taskSnapshots[task.taskId] || task;
  state.directorTaskId = task.taskId;
  const artifactToStage = Object.fromEntries(DIRECTOR_PAGE_STAGES.map(([artifactId, stage]) => [artifactId, stage]));
  const currentArtifact = String(task.progress?.currentStage || "");
  const completedCount = Number(task.progress?.completedStages) || 0;
  const order = DIRECTOR_PAGE_STAGES.map(([, stage]) => stage);
  order.forEach((stage, index) => setStage(stage, index < completedCount ? "done" : ""));
  const view = directorTaskView(task);
  // currentStage can still refer to the stage just committed at a boundary.
  // A pause/stop must not erase its completed presentation.
  if (artifactToStage[currentArtifact] && order.indexOf(artifactToStage[currentArtifact]) >= completedCount) {
    setStage(artifactToStage[currentArtifact], directorTrackingEnded(task) ? "detached" : view.stageStatus);
  }
  renderDirectorControls(task);
}

function renderDirectorTaskError(error, fallback) {
  if (error.task) {
    renderDirectorTaskStatus(error.task);
    showError(error.task.status === "cancelled" ? "" : error.message || fallback,
      ["interrupted", "conflicted", "abandoned"].includes(error.task.status) ? "notice" : "error");
    return;
  }
  const task = state.taskSnapshots[state.directorTaskId];
  if (isActiveTask(task)) {
    state.detachedDirectorTaskId = task.taskId;
    renderDirectorTaskStatus(task);
    showError(error.message || fallback);
    return;
  }
  const active = document.querySelector(".pipeline li.active");
  if (active?.dataset.stage) setStage(active.dataset.stage, "error");
  showError(error.message || fallback);
}

function directorTrackingEnded(task) {
  return isActiveTask(task) && task.taskId === state.detachedDirectorTaskId;
}

function renderDirectorControls(task = state.taskSnapshots[state.directorTaskId]) {
  const trackingEnded = directorTrackingEnded(task);
  const view = directorControlView(task, {
    starting: state.running && (!task || trackingEnded),
    trackingEnded,
    pendingAction: state.directorControlRequest?.action || ""
  });
  // 剧情入口的两步流水线第一期不支持暂停或终止：只换按钮文字，不显示那两个控制。
  const storyEntry = isStoryEntryMode();
  elements.directorControls.classList.toggle("active", view.visible && !storyEntry);
  elements.run.classList.toggle("running", view.visible);
  elements.run.querySelector("span").textContent = storyEntry ? storyEntryRunLabel(task) : view.label;
  elements.directorStartArrow.classList.toggle("hidden", view.visible);
  elements.directorControlHint.classList.toggle("hidden", !view.visible || storyEntry);
  elements.run.disabled = state.running || (isActiveTask(task) && !trackingEnded);
  if (!elements.run.disabled) validateReady();
  for (const button of [elements.terminateDirector, elements.pauseDirector]) button.classList.toggle("hidden", !view.visible || storyEntry);
  elements.terminateDirector.disabled = view.stopDisabled;
  elements.pauseDirector.disabled = view.pauseDisabled;
  elements.pauseDirector.setAttribute("aria-label", view.pauseLabel);
  elements.pauseDirector.setAttribute("title", view.pauseLabel);
  elements.pauseDirector.innerHTML = view.paused
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7Z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6v12M16 6v12"/></svg>';
}

async function controlDirectorPipeline(action) {
  const task = state.taskSnapshots[state.directorTaskId];
  if (!task || directorTrackingEnded(task) || state.directorControlRequest) return;
  const view = directorControlView(task);
  if (action === "terminate" ? view.stopDisabled : view.pauseDisabled || action !== view.pauseAction) return;
  const request = { taskId: task.taskId, action, epoch: browserWorkspace.epoch };
  state.directorControlRequest = request;
  renderDirectorControls(task);
  showError("");
  try {
    const updated = await controlDurableTask(task.taskId, action);
    if (!browserWorkspace.isCurrent(request.epoch) || state.directorTaskId !== request.taskId) return;
    updateTaskSnapshot(updated);
    await updateDirectorTaskProgress(updated);
  } catch (error) {
    if (!browserWorkspace.isCurrent(request.epoch) || state.directorTaskId !== request.taskId) return;
    showError(error.message || "AI 导演控制失败，请重试。");
  } finally {
    if (state.directorControlRequest === request) {
      state.directorControlRequest = null;
      renderDirectorControls();
    }
  }
}

// AI 导演（参考视频 Run）的六步与页面步骤条、结果卡的对应关系；顺序与服务端 DIRECTOR_PIPELINE_STAGES 一致。
const DIRECTOR_PAGE_STAGES = [
  ["sourceTranscript", "transcript", (value) => renderSourceTranscript(value)],
  ["referenceAnalysis", "analysis", (value) => renderAnalysis(value)],
  ["sourceScriptReconstruction", "script", (value) => renderScript(value)],
  ["creativeBrief", "brief", (value) => renderBrief(value)],
  ["visualGuardrails", "guardrails", (value) => renderVisualGuardrails(value)],
  ["themeVariants", "variants", (value) => renderVariants(value)]
];

function renderRestoredDirectorArtifacts({ fromStage = 0, toStage = DIRECTOR_PAGE_STAGES.length } = {}) {
  DIRECTOR_PAGE_STAGES.slice(Math.max(0, fromStage), Math.max(0, toStage)).forEach(([artifactId, stage, render]) => {
    if (!state.output[artifactId]) return;
    render(state.output[artifactId]);
    setStage(stage, "done");
  });
}

function renderedDirectorStageCount() {
  const artifactIds = DIRECTOR_PAGE_STAGES.map(([artifactId]) => artifactId);
  let count = 0;
  while (count < artifactIds.length && state.output[artifactIds[count]]) count += 1;
  return count;
}

function resetDirectorClientState() {
  directorArtifactSynchronizer.reset();
  state.output = {};
  state.characterBoundaryProfile = null;
  state.fullStories = {};
  state.animationPlans = {};
  state.animationPlanMetadata = {};
  state.animationAspectRatioDrafts = {};
  state.shotVideoResults = {};
  state.characterReferenceStatuses = {};
  state.characterAudioStatuses = {};
  state.productionTasks = {};
  state.taskSnapshots = {};
  state.directorTaskId = "";
  state.detachedDirectorTaskId = "";
  state.directorControlRequest = null;
  state.production = emptyProductionState();
  state.storyGenerationRequest = null;
  state.storyControlRequests = {};
  state.storyTaskStatusVisible = false;
  localStorage.removeItem(ACTIVE_PRODUCTION_RUN_STORAGE_KEY);
  state.selectedVariantId = null;
  resetStoryPackageStatus();
  scheduleDirectorAgentRefresh();
}

async function sourceFileSha256(file) {
  if (!file || typeof file.arrayBuffer !== "function") return "";
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function commitProductionArtifact({
  artifactId,
  artifactType,
  content,
  dependencyIds = [],
  dependencyRefs = null,
  createMediaNamespace = false,
  requestToken = null
}) {
  assertActiveProductionRun();
  if (requestToken) assertCurrentProductionRequest(requestToken);
  const dependencies = dependencyRefs ? structuredClone(dependencyRefs) : productionDependencies(dependencyIds);
  const current = await matchingCurrentArtifactLineage(state.production, {
    artifactId,
    content,
    dependencies
  });
  if (current && (!createMediaNamespace || current.mediaNamespace)) return current;
  const ownsToken = !requestToken;
  const token = requestToken || beginArtifactRequest(state.production, artifactId, crypto.randomUUID());
  try {
    assertCurrentProductionRequest(token);
    const committed = await api("/api/production/artifact/commit", {
      ...token,
      artifactType,
      content,
      dependencies,
      createMediaNamespace
    });
    assertCurrentProductionRequest(token);
    acceptProductionCommit(committed);
    return committed.lineage;
  } finally {
    if (ownsToken) finishArtifactRequest(state.production, token);
  }
}

function productionDependencies(artifactIds = []) {
  return artifactIds.map((artifactId) => {
    const lineage = state.production.artifacts[artifactId];
    if (!lineage || lineage.status !== "current") {
      throw new Error(`上游生产状态已失效：${artifactId}，请从该阶段重新生成。`);
    }
    return lineageDependency(lineage);
  });
}

function acceptProductionCommit(result = {}) {
  const lineage = result.lineage;
  if (!lineage?.artifactId) throw new Error("服务端没有返回 artifact lineage。");
  state.production.artifacts[lineage.artifactId] = lineage;
  if (result.checkpoint) state.production.checkpoint = result.checkpoint;
  applyStaleProductionArtifacts(result.staleArtifactIds || []);
  persistActiveProductionRun();
  scheduleDirectorAgentRefresh();
}

function applyStaleProductionArtifacts(artifactIds = []) {
  for (const artifactId of artifactIds) {
    if (state.production.artifacts[artifactId]) {
      state.production.artifacts[artifactId] = { ...state.production.artifacts[artifactId], status: "stale" };
    }
    if (artifactId.startsWith("animationPlan:")) {
      const variantId = artifactId.slice("animationPlan:".length);
      delete state.animationPlans[variantId];
      delete state.animationPlanMetadata[variantId];
      if (
        String(state.selectedVariantId || "") === variantId
        || String(state.output.animationPlan?.selectedVariantId || "") === variantId
      ) delete state.output.animationPlan;
      dropStaleMediaResults(state, artifactId);
      if (String(state.selectedVariantId || "") === variantId) {
        state.characterReferenceStatuses = {};
        state.characterAudioStatuses = {};
        state.locationReferenceStatuses = {};
        releaseStoryboardCanvas();
        elements.openCanvas.classList.add("hidden");
        if (onCanvasRoute(variantId)) renderRoute();
        elements.animationPlan.innerHTML = "";
        elements.animationPlan.classList.add("hidden");
      }
    } else if (artifactId.startsWith("fullStory:")) {
      const variantId = artifactId.slice("fullStory:".length);
      delete state.fullStories[variantId];
      if (
        String(state.selectedVariantId || "") === variantId
        || String(state.output.fullStory?.selectedVariantId || "") === variantId
      ) delete state.output.fullStory;
      if (String(state.selectedVariantId || "") === variantId) {
        elements.fullStory.innerHTML = "";
        elements.fullStory.classList.add("hidden");
      }
    } else if (artifactId.startsWith("shotVideo:")) {
      dropStaleMediaResults(state, artifactId);
      const [, variantId, shotId] = artifactId.split(":");
      if (variantId === state.selectedVariantId) storyboardCanvas?.update(shotId);
    }
  }
  state.output.fullStories = state.fullStories;
  state.output.animationPlans = state.animationPlans;
  state.output.animationPlanMetadata = state.animationPlanMetadata;
}

function assertCurrentProductionRequest(token) {
  if (!isArtifactRequestCurrent(state.production, token)) {
    const error = new Error("该请求对应的生产版本已被替换，已丢弃旧结果。");
    error.code = "STALE_ASYNC_RESULT";
    throw error;
  }
}

function assertActiveProductionRun() {
  if (!state.production.projectId || !state.production.runId) {
    throw new Error("当前没有可写入的生产 Run，请重新运行工作流。 ");
  }
}

// 一个「阶段」= 用户点一次按钮触发的整个操作。启动 AI 导演是 5 个后端请求，
// 剧情和镜头各 1 个但内部有多次模型调用。这里按阶段收集每个响应带回的 usage。
let stageUsageEntries = null;

function beginStageUsage() {
  stageUsageEntries = [];
}

function endStageUsage() {
  const entries = stageUsageEntries;
  stageUsageEntries = null;
  return mergeStageUsage(entries || []);
}

// 纯旁路：没有 usage 的请求（簿记类）不会进合计，也不影响返回值或失败语义。
function recordStageUsage(usage) {
  if (stageUsageEntries && usage) stageUsageEntries.push(usage);
}

/** 阶段失败时的后缀：失败前调用过的模型照样计费，不能显示成 0 或干脆不显示。 */
function failedStageUsageSuffix() {
  return formatStageUsageSuffix(endStageUsage(), { label: "失败前已消耗" });
}

async function api(path, body, { productionToken = null, signal = null } = {}) {
  const workspaceEpoch = browserWorkspace.epoch;
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...productionRequestHeaders(productionToken || {})
    },
    body: JSON.stringify(withModelOverrides(body)),
    ...(signal ? { signal } : {})
  });
  const data = await response.json().catch(() => ({}));
  assertWorkspaceCurrent(workspaceEpoch);
  // 先记账再判成败：失败响应上的 usage 是失败前真实花掉的钱，抛错前必须收进合计。
  recordStageUsage(data.usage);
  if (!response.ok || !data.ok) {
    throw createApiRequestError(data, response.status, `请求失败（${response.status}）`);
  }
  return data.result;
}

function renderAnalysis(data) {
  const positioning = data.contentPositioning || {};
  const audience = data.targetAudience || {};
  elements.analysis.innerHTML = `${resultHeader("REFERENCE ANALYSIS", "参考片为什么好看", `置信度 ${data.analysisConfidence ?? "-"}%`)}
    <div class="summary-strip">${escape(data.whyWatchToEnd || data.storySynopsis)}</div>
    <div class="data-grid">
      ${cell("内容类型", positioning.genre || positioning.format)}
      ${cell("目标观众", audience.primary)}
      ${cell("内容承诺", positioning.contentPromise)}
      ${cell("主角身份", joinParts(data.protagonistIdentity, ["occupation", "socialRole"]))}
      ${cell("被关爱对象", data.careRecipient?.identity)}
      ${cell("隐性需求", data.careRecipient?.implicitNeed)}
    </div>
    ${block("情绪曲线", `<div class="curve">${(data.emotionCurve || []).map((item) => `<div class="curve-item" style="--intensity:${Number(item.intensity) || 0}%"><small>${escape(item.timeRange)} · ${escape(item.phase)}</small><strong>${escape(item.emotion)} ${escape(item.intensity)}</strong><span>${escape(item.trigger)}</span></div>`).join("")}</div>`)}
    ${block("完播驱动力", `<div class="beat-list">${(data.retentionDrivers || []).map((item) => `<div class="beat"><strong>${escape(item.driver)}</strong><p>观众追问：${escape(item.viewerQuestion)}<br>兑现：${escape(item.payoff)}</p></div>`).join("")}</div>`)}
    ${uncertainties(data.uncertainties)}`;
  reveal(elements.analysis);
}

function renderScript(data) {
  const isCompleteScript = (data.scenes || []).some((scene) =>
    Object.prototype.hasOwnProperty.call(scene || {}, "visibleActions")
    || Object.prototype.hasOwnProperty.call(scene || {}, "location")
  );
  if (isCompleteScript) {
    elements.script.innerHTML = `${resultHeader("SOURCE SCRIPT RECONSTRUCTION", "原片完整脚本还原")}
      <div class="summary-strip">${escape(data.relationshipPattern || "关系模式待确认")}</div>
      <div class="timeline">${(data.scenes || []).map((scene) => `<div class="scene">
        <span class="scene-id">${escape(scene.sceneId)}</span>
        <div class="scene-head"><strong>${escape(scene.location || "地点待确认")}</strong><span>${escape(scene.timeRange)}</span></div>
        <p>${escape((scene.visibleActions || []).join(" → ") || "无可确认动作")}</p>
        <p><b>对白大意：</b>${escape(scene.dialogueGist || "无可确认对白")}</p>
        <div class="scene-meta"><span>${escape(scene.emotionNode)}</span><span>${escape(scene.dramaticFunction)}</span><span>置信度 ${escape(scene.confidence)}%</span>${(scene.keyProps || []).map((prop) => `<span>${escape(prop)}</span>`).join("")}</div>
      </div>`).join("")}</div>
      ${block("核心事件顺序", `<div class="tag-row">${(data.coreEventSequence || []).map((item) => `<span class="tag orange">${escape(item.order)} · ${escape(item.event)}</span>`).join("")}</div>`)}
      ${block("结尾动作", `<div class="beat"><strong>${escape(data.endingAction?.action || "无可确认结尾")}</strong><p>${escape(data.endingAction?.emotionalMeaning)}</p></div>`)}
      ${uncertainties(data.uncertainties)}`;
    reveal(elements.script);
    return;
  }
  const factMap = new Map((data.sourceFacts || []).map((fact) => [fact.factId, fact]));
  const factIdOf = (reference) => typeof reference === "string" ? reference : reference?.factId;
  const claims = (refs) => (refs || []).map((reference) => factMap.get(factIdOf(reference))?.sourceText).filter(Boolean);
  const relationshipClaims = claims(data.relationshipPattern?.factRefs);
  elements.script.innerHTML = `${resultHeader("SOURCE SCRIPT RECONSTRUCTION", "原片完整脚本还原")}
    <div class="summary-strip">${escape(relationshipClaims.join("；") || "关系事实待确认")}</div>
    <div class="timeline">${(data.scenes || []).map((scene) => `<div class="scene">
      <span class="scene-id">${escape(scene.sceneId)}</span>
      <div class="scene-head"><strong>${escape(scene.structureRole)}</strong><span>${formatTime(scene.startMs / 1000)}-${formatTime(scene.endMs / 1000)}</span></div>
      <p>${escape(claims(scene.factRefs).join(" → ") || "无可确认事实")}</p>
      <div class="scene-meta">${(scene.factRefs || []).map((reference) => `<span>${escape(factIdOf(reference))}${reference?.evidenceId ? ` @ ${escape(reference.evidenceId)}` : ""}</span>`).join("")}</div>
    </div>`).join("")}</div>
    ${block("核心事件顺序", `<div class="tag-row">${(data.coreEventSequence || []).map((item) => `<span class="tag orange">${escape(item.order)} · ${escape(claims(item.factRefs).join("；"))}</span>`).join("")}</div>`)}
    ${block("结尾事实", `<div class="beat"><strong>${escape(claims(data.endingAction?.factRefs).join("；") || "无可确认结尾")}</strong></div>`)}
    ${uncertainties(data.uncertainties)}`;
  reveal(elements.script);
}

// turningMechanism 2026-09-10 由字符串改成 {before, after}：它写的是**观众对人物关系的理解
// 怎样改变**，混在一个字符串里时读不出哪一半描述哪一端。
//
// 两种形状都要能显示——新校验只在 createBrief 的生成路径跑，下游对 creativeBrief 只做裸
// requireObject，所以已签发的旧简报（字符串）照常加载，页面不能把它显示成空白。
function storyEngineShift(storyEngine) {
  const turning = storyEngine?.turningMechanism;
  if (typeof turning === "string") return turning;
  if (!turning || typeof turning !== "object") return "";
  return [turning.before, turning.after].filter(Boolean).join(" → ");
}

// 换角测试：上面那一排格子写的是这部片子「发生了什么」，这一块写的是
// 「为什么是这个角色做这件事才好看」。collapses 那一侧就是换个人来演就没了的东西。
// 旧简报没有这个键——整块不显示，不留空白（与 storyEngineShift 同一条理由）。
function recastTestBlock(recastTest) {
  const collapses = Array.isArray(recastTest?.collapses) ? recastTest.collapses.filter(Boolean) : [];
  const survives = Array.isArray(recastTest?.survives) ? recastTest.survives.filter(Boolean) : [];
  if (!collapses.length && !survives.length) return "";
  const list = (items, cls) => `<ul class="recast-list ${cls}">${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul>`;
  return block("换个角色来演，什么会塌掉", `
    <p class="recast-premise"><b>假设换成：</b>${escape(recastTest?.recastAs || "—")}</p>
    <div class="recast-split">
      <div>
        <b>塌掉的 · 只有这个角色才给得了</b>
        ${collapses.length ? list(collapses, "collapses") : "<p class=\"muted-note\">—</p>"}
      </div>
      <div>
        <b>不塌的 · 换谁来做都一样</b>
        ${survives.length ? list(survives, "survives") : "<p class=\"muted-note\">—</p>"}
      </div>
    </div>`);
}

// creative_brief/2.0（2026-09-23）起简报只写原片：storyEngine 与 recastTest。
// 旧卡片把 mustRetain 标成「必须保留」、把 protectedExpressions 标成「禁止直接复制」、给七项构件
// 一律打 ✓——三处都与契约相反（下游不收、不是禁词、多数是【原片没有】）。旧简报里的这些字段
// 下游已经不读，所以不再显示，只留一行说明；storyEngine / recastTest 两种形状照常显示。
const BRIEF_DISPLAYED_KEYS = new Set(["schemaVersion", "storyEngine", "recastTest"]);

function renderBrief(data) {
  const legacyFields = Object.keys(data || {}).filter((key) => !BRIEF_DISPLAYED_KEYS.has(key));
  elements.brief.innerHTML = `${resultHeader("CREATIVE BRIEF", "创意简报 · 原片解读")}
    <div class="summary-strip">这里写的全是原片：它靠什么驱动，以及为什么非得是这个角色来做。定位、受众和情绪曲线由后续阶段直接读原片分析。</div>
    <div class="data-grid">
      ${cell("原片主角想要", data.storyEngine?.desire)}${cell("原片的阻力", data.storyEngine?.obstacle)}${cell("压力怎么升高", data.storyEngine?.escalation)}${cell("原片怎么兑现", data.storyEngine?.payoff)}${cell("关系理解转变", storyEngineShift(data.storyEngine))}
    </div>
    ${recastTestBlock(data.recastTest)}
    ${legacyFields.length ? `<p class="muted-note">这是旧版简报，其余 ${legacyFields.length} 个字段下游已不再使用，未显示。</p>` : ""}`;
  reveal(elements.brief);
}

function renderVisualGuardrails(data) {
  const boundary = data.fixedCharacterBoundary || {};
  elements.guardrails.innerHTML = `${resultHeader("VISUAL GUARDRAILS", "角色与创作边界", "非渲染负面")}
    <div class="summary-strip">${escape(data.rationale || "已签发全局角色边界，后续阶段只消费、不重新推断。")}</div>
    <div class="data-grid">
      ${cell("角色锁定", boundary.characterName)}
      ${cell("规范描述", boundary.canonicalDescription)}
      ${cell("身体形态", boundary.bodyForm)}
      ${cell("边界版本", boundary.schemaVersion)}
      ${cell("边界摘要", boundary.boundaryDigest)}
    </div>
    ${block("必须沿用", renderBoundaryTraits(boundary.requiredTraits))}
    ${block("允许选择", renderBoundaryTraits(boundary.allowedTraits))}
    ${block("禁止出现", renderBoundaryTraits(boundary.forbiddenTraits))}
    ${block("允许正向使用", renderAllowedPositiveTraits(data.allowedPositiveTraits))}
    ${block("正向提示词边界", renderGuardrailRuleList(data.positivePromptBoundary, "无额外正向提示词边界。"))}
    ${isStoryEntryMode() ? "" : block("原片表面表达来源记录", renderGuardrailRuleList(data.sourceSimilarityRules, "无原片表面表达来源记录。"))}
    ${block("台词与行为规则", renderGuardrailRuleList(data.dialogueRules, "无额外台词或行为规则。"))}
    <div class="warning-box"><b>这里的「禁止出现」是角色边界，不是渲染负面提示词。</b> 4.0 分镜和镜头视频请求都不带负面提示词。</div>
    ${uncertainties(data.uncertainties)}`;
  reveal(elements.guardrails);
}

// 边界条目的 scope / evidenceLevel 是枚举（取值见 src/validation.js 的两份 Set），只做展示翻译，认不出的照原样显示。
const TRAIT_SCOPE_LABELS = { identity: "身份", appearance: "外观", personality: "性格", occupation: "职业", storyFunction: "剧情功能" };
const TRAIT_EVIDENCE_LABELS = { explicit: "原文明确写出", inferred: "推断" };

function renderBoundaryTraits(value = []) {
  const items = Array.isArray(value) ? value : [];
  if (!items.length) return `<div class="tag-row"><span class="tag">无</span></div>`;
  return `<div class="rule-list">${items.map((item) => `<div class="rule"><strong>${escape(item.canonicalName || "未命名事实")}</strong><p>${escape(TRAIT_SCOPE_LABELS[item.scope] || item.scope || "")} · ${escape(TRAIT_EVIDENCE_LABELS[item.evidenceLevel] || item.evidenceLevel || "")}<br>${escape(item.reason || "")}</p></div>`).join("")}</div>`;
}

function renderAllowedPositiveTraits(value = []) {
  const items = Array.isArray(value) ? value : [];
  if (!items.length) return `<div class="tag-row"><span class="tag">无额外允许项</span></div>`;
  return `<div class="tag-row">${items.map((item) => {
    if (typeof item === "string") return `<span class="tag">${escape(item)}</span>`;
    const text = item?.term || item?.text || item?.rule || "未命名特征";
    return `<span class="tag">${escape(text)}${item?.scope ? ` · ${escape(TRAIT_SCOPE_LABELS[item.scope] || item.scope)}` : ""}</span>`;
  }).join("")}</div>`;
}

function renderGuardrailRuleList(value, emptyText) {
  const items = normalizeRuleItems(value);
  if (!items.length) return `<div class="rule-list"><p class="long-copy">${escape(emptyText)}</p></div>`;
  return `<div class="rule-list stacked">${items.map((item) => {
    if (typeof item === "string") return `<div class="rule"><strong>${escape(item)}</strong></div>`;
    const title = firstRuleValue(item, ["text", "rule", "term", "name", "requirement", "boundary", "prohibition", "category"]) || "规则";
    const details = ruleDetailPairs(item).map(([label, detail]) => `<dt>${escape(label)}</dt><dd>${escape(structuredValue(detail))}</dd>`).join("");
    return `<div class="rule"><strong>${escape(title)}</strong>${details ? `<dl class="kv">${details}</dl>` : ""}</div>`;
  }).join("")}</div>`;
}

function normalizeRuleItems(value) {
  if (Array.isArray(value)) return value.filter((item) => item !== null && item !== undefined && item !== "");
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (!value || typeof value !== "object") return [];
  if (firstRuleValue(value, ["text", "rule", "term", "name", "requirement", "boundary", "prohibition"])) return [value];
  return Object.entries(value).flatMap(([category, nested]) => {
    if (Array.isArray(nested)) return nested.map((item) => typeof item === "object" && item !== null ? { category, ...item } : { category, text: item });
    if (nested && typeof nested === "object") return [{ category, ...nested }];
    return nested === null || nested === undefined || nested === "" ? [] : [{ category, text: nested }];
  });
}

function firstRuleValue(item, keys = []) {
  for (const key of keys) {
    const value = item?.[key];
    if (value !== null && value !== undefined && value !== "") return structuredValue(value);
  }
  return "";
}

function ruleDetailPairs(item = {}) {
  const labels = {
    scope: "范围", reason: "原因", source: "来源", triggerEvidence: "触发证据", evidenceLevel: "证据", terms: "写法",
    priority: "优先级", appliesTo: "适用目标", severity: "级别", allowed: "允许",
    forbidden: "禁止", behavior: "行为", note: "说明", description: "说明"
  };
  const titleKeys = new Set(["text", "rule", "term", "name", "requirement", "boundary", "prohibition", "category"]);
  return Object.entries(item)
    .filter(([key, value]) => !titleKeys.has(key) && value !== null && value !== undefined && value !== "")
    .map(([key, value]) => [labels[key] || key,
      key === "scope" ? TRAIT_SCOPE_LABELS[value] || value : key === "evidenceLevel" ? TRAIT_EVIDENCE_LABELS[value] || value : value]);
}

// 触发证据是 {sourcePath, evidence}：显示成「固定角色「原文」」，不再是 sourcePath=creatorProfile.fixedCharacter；evidence=…。
// 路径前缀只翻译已知的几个上游，其余照原样显示，不猜。
const EVIDENCE_SOURCE_LABELS = [
  ["creatorProfile.fixedCharacter", "固定角色"], ["creatorProfile.constraints", "创作限制"], ["creatorProfile.vertical", "垂直赛道"],
  ["sourceScriptReconstruction", "原片脚本还原"], ["referenceAnalysis", "参考片分析"], ["creativeBrief", "创意简报"], ["storySource", "故事原文"]
];

function evidenceSourceLabel(path) {
  const text = String(path ?? "");
  const hit = EVIDENCE_SOURCE_LABELS.find(([prefix]) => text === prefix || text.startsWith(`${prefix}.`) || text.startsWith(`${prefix}[`));
  if (!hit) return text;
  const rest = text.slice(hit[0].length).replace(/^\./, "");
  return rest ? `${hit[1]}（${rest}）` : hit[1];
}

function structuredValue(value) {
  if (Array.isArray(value)) return value.map(structuredValue).filter(Boolean).join(" / ");
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length && keys.every((key) => key === "sourcePath" || key === "evidence")) {
      return `${evidenceSourceLabel(value.sourcePath)}${value.evidence ? `「${structuredValue(value.evidence)}」` : ""}`;
    }
    return Object.entries(value).map(([key, item]) => `${key}=${structuredValue(item)}`).join("；");
  }
  return String(value ?? "");
}

const REGENERATE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-.9 4.5"/><polyline points="20 4 20 11 13 11"/></svg>`;

function renderVariants(data) {
  // 剧情入口只有一个候选：没有「换一批」、没有对照原片的体检和相似风险。
  const storyEntry = isStoryEntryMode();
  const regenerating = Boolean(state.variantsRegenerating);
  const regenerateButton = storyEntry ? "" : `<button class="round-add-button${regenerating ? " is-busy" : ""}" type="button" data-regenerate-variants aria-label="换一批主题变体" title="${regenerating ? "正在重新生成主题变体…" : "换一批：用同一份上游证据重新生成主题变体"}"${regenerating ? " disabled" : ""}>${REGENERATE_ICON}</button>`;
  // 2026-10-24 起参考视频的主题变体是 N 篇完整剧本：原片拆解在上，剧本卡在下；没有相似风险、时长徽章和候选体检。
  if (isScriptThemeVariants(data)) {
    elements.variants.innerHTML = `${resultHeader("THEME VARIANTS", "看参考片写的几篇完整剧本", "", regenerateButton)}
      ${scriptVariantOriginalHtml(data, { escape })}
      ${scriptVariantCardsHtml(data, { escape, regenerating, topMeta: (variant) => backgroundMusicStateHtml(variant) })}`;
    reveal(elements.variants);
    elements.variants.querySelector("[data-script-variants-download]")?.addEventListener("click", () => downloadScriptVariants(data));
    renderFrameStripMore();
    return;
  }
  elements.variants.innerHTML = `${storyEntry
    ? resultHeader("STORY", state.output.storySource?.storyMode === STORY_MODE_CHARACTER_ONLY ? "按角色设定写出的故事" : "按原文整理的故事", "", "")
    : resultHeader("THEME VARIANTS", "可拍摄的具体主题变体", "", regenerateButton)}
    <div class="variant-grid">${(data.variants || []).map((variant) => `<div class="variant">
      <div class="variant-top">
        <div><span class="variant-number">${escape(variant.id)} · ${storyEntry ? "STORY" : "NEW EPISODE"}</span><h4>${escape(variant.title)}</h4></div>
        <div class="variant-top-meta">
          ${backgroundMusicStateHtml(variant)}
          ${variantDurationBadge(variant.storyOutline)}
          ${narrativeModeBadge(variant.narrativeMode)}
          ${storyEntry ? "" : `<span class="risk">相似风险 ${escape(variant.originalityRiskCheck?.riskLevel || "-")}</span>`}
        </div>
      </div>
      <p class="variant-hook">${escape(variant.oneLineHook)}</p>
      <p class="variant-logline">${escape(variant.logline)}</p>
      <div class="variant-cast">
        <span><b>主角</b>${escape(variant.characterSetup?.protagonist || "待确认")}</span>
        ${optionalCastSpan("被关爱对象", variant.characterSetup?.careRecipient)}
        ${optionalCastSpan("帮助者", variant.characterSetup?.helper)}
      </div>
      <ul class="mini-beats">${(variant.storyOutline || []).map((beat) => `<li><b>${escape(beat.beat)}</b><span><strong>${escape(beat.phase)}</strong> · ${escape(beat.action)}</span></li>`).join("")}</ul>
      ${variant.endingRitual ? `<div class="variant-ending"><b>结尾仪式：</b>${escape(variant.endingRitual)}</div>` : ""}
      <button class="outline-button variant-story-button" type="button" data-story-variant="${escape(variant.id)}"${regenerating ? " disabled" : ""}>进入完整剧情 →</button>
    </div>`).join("")}</div>
    ${storyEntry ? "" : `<div class="story-review">
      <button type="button" class="outline-button" data-candidate-review${regenerating ? " disabled" : ""}>对照原片体检候选</button>
      <span class="story-review-hint">只看动作链，不看候选的自我评价——评审拿不到新颖性、保留价值和体验保真这些字段。只出报告，不改候选、不淘汰、不影响后续。</span>
      <div class="story-review-body" data-candidate-review-body></div>
    </div>`}`;
  reveal(elements.variants);
  const reviewButton = elements.variants.querySelector("[data-candidate-review]");
  if (reviewButton) reviewButton.addEventListener("click", () => runStoryCandidateReview(data, reviewButton));
}

// 候选卡上只显示配乐状态，开关在分场页（2026-10-25）：开关原来就在每张卡的右上角，挑别的篇时
// 一碰、确认框一点，就把那篇已有的分镜整份重新生成了（作废它的单镜提示词与镜头视频）。
function backgroundMusicStateHtml(variant) {
  const enabled = backgroundMusicEnabled(variant.id);
  return `<span class="variant-music-state${enabled ? " is-on" : ""}" title="在这一篇的分场页、生成分镜旁边改">配乐 ${enabled ? "开" : "关"}</span>`;
}

// 「下载剧本」：浏览器生成 Markdown 文件，用户主动导出；不经过服务端。
function downloadScriptVariants(themeVariants) {
  const videoTitle = String(state.metadata?.name || "").replace(/\.[A-Za-z0-9]{1,5}$/u, "");
  const blob = new Blob([scriptVariantsMarkdown(themeVariants, { videoTitle })], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${videoTitle || "参考片"}-主题变体.md`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// AI 导演第一步「去配乐与转写」的结果卡。
function renderSourceTranscript(transcript) {
  elements.sourceTranscript.innerHTML = sourceTranscriptCardHtml(transcript, {
    escape,
    header: resultHeader("SOURCE TRANSCRIPT", "去配乐后的台词稿", transcript?.durationSeconds ? `${Math.round(transcript.durationSeconds)} 秒` : "")
  });
  reveal(elements.sourceTranscript);
}

// 时间轴采样最多显示 10 张；主题变体那一步给模型看的帧更多，鼠标移到最后一张上显示「+N」。
// 跑过主题变体之后用实际切出来的帧数，之前按时长估。
function renderFrameStripMore() {
  const frames = elements.frames?.querySelectorAll?.(".frame") || [];
  const last = frames[frames.length - 1];
  if (!last) return;
  last.querySelector?.(".frame-more")?.remove();
  const duration = Number(state.metadata?.duration) || 0;
  const materials = isScriptThemeVariants(state.output?.themeVariants) ? state.output.themeVariants.materials : null;
  const total = Number(materials?.frameCount) || estimatedContactSheetFrameCount(duration);
  const fps = Number(materials?.fps) || (duration > 120 ? 1 : 2);
  const html = frameStripMoreHtml({ total, shown: frames.length, fps, escape });
  if (html) last.insertAdjacentHTML("beforeend", html);
}

// 粘贴完整故事：首页没有候选卡，只有一张通往分场页的入口卡。
function renderStorySourceShots(fullStory) {
  const scenes = Array.isArray(fullStory?.sceneScript) ? fullStory.sceneScript : [];
  const seconds = Number(fullStory?.targetDurationSeconds) || 0;
  elements.variants.innerHTML = `${resultHeader("SHOTS", "可翻拍镜头", "", "")}
    <div class="variant-grid"><div class="variant">
      <div class="variant-top">
        <div><span class="variant-number">${escape(STORY_ENTRY_VARIANT_ID)} · 你的故事</span><h4>${escape(fullStory?.title || "你的故事")}</h4></div>
        <div class="variant-top-meta"><span class="duration-badge">${escape(scenes.length)} 场 · 约 ${escape(seconds)} 秒</span></div>
      </div>
      <p class="variant-logline">已按原文拆好分场：时间、地点、画面动作、声音和原台词。情节、人物、结局和台词都按原文。</p>
      <button class="outline-button variant-story-button" type="button" data-story-variant="${escape(STORY_ENTRY_VARIANT_ID)}">查看可翻拍镜头 →</button>
    </div></div>`;
  reveal(elements.variants);
}

// 候选对照评审：手动触发，只出报告。不改候选、不签发 Artifact、不改变候选数量、
// 不 stale 任何东西、不阻断后续阶段。报告不落盘，刷新页面即失。
async function runStoryCandidateReview(themeVariants, button) {
  const workspaceEpoch = browserWorkspace.epoch;
  const body = elements.variants.querySelector("[data-candidate-review-body]");
  if (!body || button.disabled) return;
  if (!state.output.sourceScriptReconstruction) {
    body.innerHTML = `<p class="story-review-status error">缺少原片脚本还原，无法做对照评审。</p>`;
    return;
  }
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "体检中…";
  body.innerHTML = `<p class="story-review-status">正在逐个候选核对动作链与原片机制，通常十几秒…</p>`;
  try {
    // 响应是 { review, metadata } 两层：metadata 是服务端的调用记录，**不属于**
    // 模型输出契约（schema 是 additionalProperties: false），混进去会让这份报告
    // 送不回服务端——而命题定向修订要拿它当输入。
    const result = await api("/api/story-candidate-review", {
      themeVariants,
      sourceScriptReconstruction: state.output.sourceScriptReconstruction,
      visualGuardrails: state.output.visualGuardrails,
      // 三份上游（2026-09-12）：角色是硬事实、简报是**可以质疑的创作假设**、
      // 参考分析只用来理解参考片为什么留得住人。服务端按允许清单投影后才进提示词，
      // **它们都不会成为原片事实基准**——机制与骨架对照仍然只认脚本还原。
      // 缺任何一份都不阻断评审，只是少一节判断依据。
      creatorProfile: profile(),
      creativeBrief: state.output.creativeBrief,
      referenceAnalysis: state.output.referenceAnalysis
    });
    // 报告连同它评的那一份 themeVariants 一起留在内存里，给定向修订当输入。
    // 与评审本身同规格：只在页面上活着，刷新即失，不进 Artifact、不进 lineage。
    // 连 themeVariants 一起存是为了在修订时复核报告评的还是不是当前这一批。
    lastCandidateReview = { review: result.review, themeVariants };
    storyCandidateRevisions.clear();
    body.innerHTML = renderStoryCandidateReview(result.review, themeVariants, result.metadata);
    bindCandidateReviewActions(body);
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    // 覆盖率核验拦下的漏检要完整显示：用户需要看到是哪个候选没被评到。
    body.innerHTML = `<p class="story-review-status error">${escape(error?.message || "候选体检失败")}</p>`;
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    button.disabled = false;
    button.textContent = original;
  }
}

// 最近一次评审报告，连同它评的那一份 themeVariants。定向修订拿它当输入，
// 并在发请求前复核这一批命题有没有换过。刷新即失，与评审同规格。
let lastCandidateReview = null;

// 修订按钮在这个命题被报出**因果断裂**或**有原片机制没接住**时出现。
//
// 驱动信号刻意不是 verdict：2026-09-10 实测同一份命题三次回放，verdict 与
// recommendedOrder 每次都不同（2 pass/2 revise → 2 revise/2 drop → 2 revise/2 drop），
// 而这两类都逐条锚定——断裂锚到拍号，机制锚到清单 id。拿不稳的信号当修订入口只会让人白花钱。
//
// 机制未迁移是 2026-09-11 补上的第二个信号。此前只看因果断裂，实测代价：V4 被判 drop 的
// 主因是三条机制全部 not_depicted，而修订只收到那条最轻的空间断裂，于是只把「小木箱」
// 换成了「高脚木凳」——评审自己的 summary 写着「最该先改的是补充转赠长辈的动作」，那条没送到。
function reviseAction(check) {
  const breaks = Array.isArray(check?.coherenceChecks) ? check.coherenceChecks : [];
  const unmigrated = (Array.isArray(check?.mechanismChecks) ? check.mechanismChecks : [])
    .filter((entry) => entry?.verdict === "not_depicted" || entry?.verdict === "partially_depicted");
  if (!breaks.length && !unmigrated.length) return "";
  const parts = [];
  if (breaks.length) parts.push(`${breaks.length} 处因果问题`);
  if (unmigrated.length) parts.push(`${unmigrated.length} 条没接住的原片机制`);
  return `
    <div class="candidate-revision-action">
      <button type="button" class="outline-button" data-revise-candidate="${escape(check.candidateId)}">
        按评审意见修订（${parts.join(" + ")}）
      </button>
      <span class="muted-note">只出修订稿供对照，<b>不会</b>改动当前命题；采纳与否由你决定。机制接不接由修订模型判断，它可以明确拒绝并说明理由。</span>
    </div>`;
}

// 定向修订结果按命题 id 隔离：只在页面上活着，
// 真正签发只发生在用户点「采纳」的那一刻。
const storyCandidateRevisions = new Map();

const CANDIDATE_VERDICT_LABEL = { pass: "可展开", revise: "需修改", drop: "建议淘汰" };

// 五档质量等级与降级理由的中文标签都从共用常量取（`public/story-review-metrics.js`），
// **浏览器里不再写第二份数字或第二套档位**。
const CANDIDATE_TIER_LABEL = Object.fromEntries(
  CANDIDATE_REVIEW_TIERS.map((tier) => [tier.id, tier.label])
);

const DEFECT_SEVERITY_LABEL = { BLOCKER: "致命", MAJOR: "重要", MINOR: "轻微", NONE: "无" };

const BRIEF_ALIGNMENT_LABEL = { PASS: "不冲突", WARN: "需注意", FAIL: "违反硬约束" };

const SUGGESTION_KIND_LABEL = {
  strengthen: "强化已有",
  replace: "替换",
  remove: "删除",
  recycle: "回收伏笔",
  add: "新增"
};

// 因果自洽问题的五种形状，与 schema 的 kind 枚举逐字一一对应。
// 枚举值本身是英文标识，直接显示等于让人对着 purpose_nullified 猜它指什么。
const COHERENCE_KIND_LABEL = {
  contradiction: "前后互相否定",
  tool_misuse: "手上已有更好的办法",
  purpose_nullified: "目的被当场抵消",
  space_or_time: "空间或时间说不通",
  other: "其它"
};

// 事件链逐环的接法，与 schema 的 linkage 枚举逐字一一对应。
// same 是这里唯一的坏消息：因果接法与顺序都照搬，就是换皮的形状。
const SCAFFOLD_LINKAGE_LABEL = {
  same: "同一条因果接法、同一顺序",
  reordered: "有对应事件但顺序或接法变了",
  different: "这个位置做的是另一件事",
  absent: "候选里没有这件事"
};

// 五个辅助观察的取值。not_applicable 是 2026-09-12 补的：原片或候选根本没有
// 任务、没有奖励时（生活片段型很常见），逼模型在 same/partial/different 里三选一
// 只会得到一个编出来的值。
const SCAFFOLD_DIMENSION_LABEL = {
  same: "同类",
  partial: "部分相同",
  different: "不同",
  not_applicable: "不适用"
};

const SCAFFOLD_DIMENSION_TITLE = {
  taskType: "任务性质",
  midSection: "中段怎么推进",
  rewardSource: "获得的东西从哪来",
  rewardHandling: "拿到之后怎么处置",
  endingShape: "结尾形状"
};

// 评审结论与候选**自己的说辞**并排显示。
// 模型看不到右边那一栏（服务端按允许清单剥掉了），你看得见——差在哪一眼就知道。
function renderStoryCandidateReview(review, themeVariants, metadata = null) {
  const byId = new Map((themeVariants?.variants || []).map((variant) => [String(variant.id), variant]));
  const headline = candidateReviewHeadline(review);
  // 服务端拦过一次就必须说出来，不能让用户以为模型一次就写对了。
  // 这一档现在允许「第一次做错」：被确定性闸门拦下时带诊断重做一次，预算封在 2 次。
  // metadata 是**外挂的一层**，不在 review 对象里——review 的 schema 是
  // additionalProperties: false，混进去它就送不回服务端，而定向修订要拿它当输入。
  const call = metadata?.storyCandidateReview || null;
  const rejectionReasons = (call?.rejections || [])
    .flatMap((rejection) => (rejection?.details || []))
    .map((detail) => String(detail?.reason || detail?.message || "").trim())
    .filter(Boolean);
  const retryNote = call && call.providerCalls > 1 ? `
    <p class="story-review-status warn">这份报告是第 ${escape(call.providerCalls)} 次调用的结果——第一次被确定性校验拦下并按诊断重做了一次${rejectionReasons.length ? `：${escape(rejectionReasons.join("；"))}` : "。"}</p>` : "";
  // 原片机制是**全批共享的一份清单**，候选只按 id 引用（§2.12b ⑥）。
  // 不把清单显示出来，下面每条 mechanismCheck 就只剩一个孤零零的 id，
  // 而「这批候选到底在对照原片的哪几条机制」正是这份报告最该先说清的事。
  const mechanismById = new Map((review.sourceMechanisms || []).map((entry) => [String(entry.id), entry]));
  const sourceMechanisms = (review.sourceMechanisms || []).length ? `
    <div class="candidate-review-mechanisms">
      <b>原片机制清单（全部候选共用这一份，最多 4 条）</b>
      ${(review.sourceMechanisms || []).map((entry) => `
        <div class="review-check">
          <div class="review-check-head">
            <span class="scene-id">${escape(entry.id)}</span>
            <b>${escape(entry.mechanism)}</b>
            ${entry.requiresCause === true ? `<span class="review-verdict verdict-partially_depicted">需要前因</span>` : ""}
          </div>
          <p><b>原片在哪兑现：</b>${escape(entry.whereInSource)}</p>
        </div>`).join("")}
    </div>` : "";
  const cards = (review.candidateChecks || []).map((check) => {
    const candidate = byId.get(String(check.candidateId));
    const interaction = check.coreInteraction || {};
    const mechanisms = (check.mechanismChecks || []).map((entry) => {
      // 校验器已保证这个 id 在清单里（CANDIDATE_REVIEW_UNKNOWN_MECHANISM），
      // 取不到时仍只显示 id，不编一句解释。
      const source = mechanismById.get(String(entry.sourceMechanismId));
      return `
      <div class="review-check">
        <div class="review-check-head">
          <span class="scene-id">${escape(entry.sourceMechanismId)}</span>
          ${source ? `<b>${escape(source.mechanism)}</b>` : ""}
          <span class="review-verdict verdict-${escape(entry.verdict)}">${escape(REVIEW_VERDICT_LABEL[entry.verdict] || entry.verdict)}</span>
        </div>
        <p><b>本候选在哪兑现：</b>${escape(entry.actionEvidence)}${(entry.beatIndexes || []).length ? `（第 ${escape((entry.beatIndexes || []).join("、"))} 拍）` : ""}</p>
        ${source?.requiresCause === true ? `
        <p><b>前因：</b>${entry.causeEvidence ? escape(entry.causeEvidence) : "<span class=\"muted-note\">这条机制标了需要前因，而评审没有写出前因</span>"}</p>` : ""}
      </div>`;
    }).join("");
    // 骨架对照（2026-09-12）。评审此前只比候选**之间**的差异，从来没比过候选与原片——
    // 四个候选彼此完全不同，仍然可能各自都在复刻原片，那是两个独立的问题。
    // 事件链是判据，五个维度只是辅助观察；不渲染事件链就只剩一个没有依据的分数。
    const scaffold = check.sourceScaffoldOverlap;
    const scaffoldBlock = scaffold ? `
      <div class="candidate-review-scaffold">
        <b>与原片的故事链重合：${escape(scaffold.score)} / 100${Number.isInteger(scaffold.score) && scaffold.score >= SOURCE_SCAFFOLD_COPY_SCORE ? "（疑似换皮）" : ""}</b>
        <p class="review-why">${escape(scaffold.why)}</p>
        ${(scaffold.eventChain || []).map((link) => `
          <div class="review-check">
            <div class="review-check-head">
              <span class="review-verdict verdict-${link.linkage === "same" ? "not_depicted" : link.linkage === "reordered" ? "partially_depicted" : "depicted"}">${escape(SCAFFOLD_LINKAGE_LABEL[link.linkage] || link.linkage)}</span>
              ${(link.beatIndexes || []).length ? `<span class="scene-id">第 ${escape((link.beatIndexes || []).join("、"))} 拍</span>` : ""}
            </div>
            <p><b>原片：</b>${escape(link.sourceEvent)}</p>
            <p><b>本候选：</b>${escape(link.candidateEvent)}</p>
          </div>`).join("")}
        <div class="data-grid">
          ${Object.keys(SCAFFOLD_DIMENSION_TITLE).map((key) => cell(
            SCAFFOLD_DIMENSION_TITLE[key],
            SCAFFOLD_DIMENSION_LABEL[scaffold[key]] || scaffold[key]
          )).join("")}
        </div>
        <span class="muted-note">任务同类、结尾相似、都是两个人一起做事，本身都不足以判换皮；判据是那条因果链。</span>
      </div>` : "";
    // 因果自洽检查是这份报告里唯一「呈现 vs 呈现」的一档（§2.12b ⑤），
    // 它的全部意义就是把动作链里的断裂摆出来给人看——不渲染等于这一档没做。
    const coherence = (check.coherenceChecks || []).length ? `
      <div class="candidate-review-coherence">
        <b>因果自洽问题（${(check.coherenceChecks || []).length} 处）</b>
        ${(check.coherenceChecks || []).map((entry) => `
          <div class="review-check">
            <div class="review-check-head">
              <span class="review-verdict verdict-not_depicted">${escape(COHERENCE_KIND_LABEL[entry.kind] || entry.kind)}</span>
              <span class="scene-id">第 ${escape((entry.beatIndexes || []).join("、"))} 拍</span>
            </div>
            <p>${escape(entry.problem)}</p>
          </div>`).join("")}
      </div>` : "";
    const claims = candidate ? `
      <div class="candidate-review-claim">
        <b>候选自己的说辞（评审看不到这一栏）</b>
        <p><b>新颖性：</b>${escape(candidate.novelty || "—")}</p>
        <p><b>保留价值：</b>${escape((candidate.highValueBeatMapping || []).map((entry) => entry.retainedValue).filter(Boolean).join("；") || "—")}</p>
        <p><b>体验保真：</b>${escape(candidate.experienceFidelity?.plotDriver || "—")}</p>
      </div>` : "";
    // 分数与放行决定是**两件事**，界面上必须分开显示（2026-09-12）：
    // 一个 9.2 分、最高档的候选，可能因为动作链有因果断裂而暂时不能晋级。
    // 把它显示成「7 分」或只显示「需修改」，都会让人以为这个故事不好。
    const verdict = check.effectiveVerdict || check.verdict;
    const overrides = Array.isArray(check.verdictOverrideReasons) ? check.verdictOverrideReasons : [];
    const scoreBlock = Number.isFinite(Number(check.overallScore)) ? `
      <div class="candidate-review-score">
        <b>${escape(Number(check.overallScore).toFixed(2))} / 10</b>
        <span class="scene-id">${escape(CANDIDATE_TIER_LABEL[check.tier] || check.tier || "")}</span>
        ${overrides.length ? `<span class="review-verdict verdict-not_depicted">${escape(
          `按分数本可${CANDIDATE_VERDICT_LABEL[check.scoreBasedVerdict] || check.scoreBasedVerdict}，现降为${CANDIDATE_VERDICT_LABEL[verdict] || verdict}`
        )}</span>` : ""}
        ${overrides.length ? `<p class="muted-note">降级原因：${escape(
          overrides.map((reason) => CANDIDATE_REVIEW_OVERRIDE_LABELS[reason] || reason).join("；")
        )}（质量分与等级不因此改变）</p>` : ""}
        <div class="data-grid">
          ${(check.dimensions || []).map((dim) => cell(
            CANDIDATE_REVIEW_DIMENSION_LABELS[dim.id] || dim.id,
            `${Number(dim.score).toFixed(1)} · ${dim.evidence || ""}`
          )).join("")}
        </div>
      </div>` : "";
    const defect = check.dominantDefect;
    // 缺陷类型要显示中文：十一个维度复用维度标签，另外四个特殊值单列——
    // 让人对着 ownership_or_authority 猜是这套报告最容易犯的可读性错误。
    const defectTypeLabel = defect
      ? (CANDIDATE_REVIEW_DIMENSION_LABELS[defect.type]
        || CANDIDATE_REVIEW_SPECIAL_DEFECT_LABELS[defect.type]
        || defect.type)
      : "";
    const defectBlock = defect && defect.type && defect.type !== "none" ? `
      <p class="review-why"><b>主要缺陷 · ${escape(defectTypeLabel)}（${escape(DEFECT_SEVERITY_LABEL[defect.severity] || defect.severity)}）：</b>${escape(defect.description || defect.type)}</p>` : "";
    // 物理机制：**不是「可行 / 不可行」二选一**，中间那档才是常态——
    // 「换个条件就成立」的土办法要把依赖的条件摆出来，下游才知道正文里该补哪一句。
    const assumptions = (check.physicalAssumptions || []).length ? `
      <div class="candidate-review-assumptions">
        <b>物理机制的可信度</b>
        ${(check.physicalAssumptions || []).map((row) => `
          <div class="review-check">
            <div class="review-check-head">
              <span class="review-verdict verdict-${row.confidence === "established" ? "depicted" : row.confidence === "conditional" ? "partially_depicted" : "not_depicted"}">${escape(CANDIDATE_REVIEW_CONFIDENCE_LABELS[row.confidence] || row.confidence)}</span>
              ${(row.beatIndexes || []).length ? `<span class="scene-id">第 ${escape((row.beatIndexes || []).join("、"))} 拍</span>` : ""}
            </div>
            <p>${escape(row.mechanism)}</p>
            <p><b>故事依赖程度：</b>${escape(CANDIDATE_REVIEW_LITERAL_DEPENDENCY_LABELS[row.literalDependency] || row.literalDependency || "—")}${row.literalDependency === "make_believe" ? "（物理上立不住不算缺陷）" : ""}</p>
            ${(row.necessaryAssumptions || []).length ? `<p><b>依赖但没交代的条件：</b>${escape((row.necessaryAssumptions || []).join("；"))}</p>` : ""}
            ${row.failureRisk ? `<p><b>不成立时：</b>${escape(row.failureRisk)}</p>` : ""}
          </div>`).join("")}
      </div>` : "";
    const brief = check.briefAlignment;
    // 简报合规**不进质量分**，所以单独一块显示：一个不听简报但更好看的故事，
    // 该改的是简报，不是这个候选。
    const briefBlock = brief && brief.status ? `
      <div class="candidate-review-brief">
        <b>创意简报：${escape(BRIEF_ALIGNMENT_LABEL[brief.status] || brief.status)}</b>
        ${brief.conflict ? `<p>${escape(brief.conflict)}</p>` : ""}
        ${brief.suggestBriefChange ? `<p><b>建议改简报：</b>${escape(brief.suggestBriefChange)}</p>` : ""}
        <span class="muted-note">仅供参考：不参与分数、等级与放行决定。实测同一份候选三次回放，这一格的判定会互相翻转，跨包时改简报的方向甚至相反——请人工判断。</span>
      </div>` : "";
    const suggestions = (check.top3RevisionSuggestions || []).length ? `
      <div class="candidate-review-suggestions">
        <b>最高价值的 ${escape((check.top3RevisionSuggestions || []).length)} 处修改（先换再加）</b>
        ${(check.top3RevisionSuggestions || []).map((row) => `
          <div class="review-check">
            <div class="review-check-head">
              <span class="review-verdict verdict-${row.kind === "add" ? "not_depicted" : "partially_depicted"}">${escape(SUGGESTION_KIND_LABEL[row.kind] || row.kind)}</span>
            </div>
            <p>${escape(row.suggestion)}</p>
            ${row.replacesOrStrengthens ? `<p><b>换掉或强化：</b>${escape(row.replacesOrStrengthens)}</p>` : ""}
            ${row.whyOnlyHere ? `<p><b>为什么只能发生在这个故事里：</b>${escape(row.whyOnlyHere)}</p>` : ""}
          </div>`).join("")}
      </div>` : "";
    return `
      <details class="candidate-review-card" ${verdict === "pass" ? "" : "open"}>
        <summary>
          <span class="scene-id">${escape(check.candidateId)}</span>
          <b>${escape(check.title)}</b>
          ${Number.isFinite(Number(check.overallScore)) ? `<span class="scene-id">${escape(Number(check.overallScore).toFixed(2))}</span>` : ""}
          <span class="review-verdict verdict-${verdict === "pass" ? "depicted" : verdict === "revise" ? "partially_depicted" : "not_depicted"}">${escape(CANDIDATE_VERDICT_LABEL[verdict] || verdict)}</span>
        </summary>
        <p class="review-why">${escape(check.why)}</p>
        ${check.strongestReason ? `<p class="review-keep"><b>最强的一处：</b>${escape(check.strongestReason)}</p>` : ""}
        ${defectBlock}
        ${scoreBlock}
        <div class="data-grid">
          ${cell("具体困境", interaction.setback)}${cell("主角介入", interaction.intervention)}
          ${cell("对方回应", interaction.response)}${cell("可见前后变化", interaction.visibleChange)}
        </div>
        ${mechanisms}
        ${coherence}
        ${scaffoldBlock}
        ${assumptions}
        ${briefBlock}
        ${suggestions}
        <p class="review-keep"><b>别改掉：</b>${escape(check.keepThis)}</p>
        ${claims}
        ${reviseAction(check)}
        <div class="candidate-revision-slot" data-revision-slot="${escape(check.candidateId)}"></div>
      </details>`;
  }).join("");
  // 批次模板收敛是**集合属性**，不属于任何单个候选：逐个看每一个都可以声称自己原创，
  // 只有横着看才会发现四个故事其实是同一套机制换了四套布景。所以它置顶显示。
  const convergence = review.batchTemplateConvergence;
  const convergenceBlock = convergence && convergence.converged === true ? `
    <div class="candidate-review-convergence">
      <b>这一批共用同一套深层机制（${escape((convergence.affectedCandidateIds || []).join("、"))}）</b>
      <p>${escape(convergence.sharedMechanism)}</p>
      ${convergence.evidence ? `<p class="muted-note">${escape(convergence.evidence)}</p>` : ""}
    </div>` : "";
  const briefProblems = (review.briefProblemsDetected || []).length ? `
    <div class="candidate-review-brief">
      <b>这一批暴露出的创意简报问题</b>
      ${(review.briefProblemsDetected || []).map((entry) => `<p>${escape(entry)}</p>`).join("")}
      <span class="muted-note">简报是上一阶段的创作假设，不是硬事实——这里说的是该改简报，不是该改候选。</span>
    </div>` : "";
  // winner / runnerUp / 淘汰名单都是服务端从推荐顺序与派生等级算出来的，
  // 不是模型另写的一份，所以不会出现「判了淘汰却不在名单里」。
  const winner = String(review.recommendedWinner || "");
  const rejects = Array.isArray(review.rejectOrRegenerate) ? review.rejectOrRegenerate : [];
  return `
    <p class="story-review-status">${escape(headline)}</p>
    <p class="story-review-status">按评分排序：${escape((review.scoreOrder || []).join(" → "))}</p>
    ${(review.holisticPreferenceOrder || []).length ? `<p class="story-review-status">模型整体偏好：${escape((review.holisticPreferenceOrder || []).join(" → "))}${(review.scoreOrder || []).join() !== (review.holisticPreferenceOrder || []).join() ? "　<b>（与评分排序不一致——两套判断在这一批上看法不同，值得看一眼为什么）</b>" : ""}</p>` : ""}
    ${winner ? `<p class="story-review-status">首选 <b>${escape(winner)}</b>${review.runnerUp ? ` · 次选 ${escape(review.runnerUp)}` : ""}${rejects.length ? ` · 建议淘汰或重做 ${escape(rejects.join("、"))}` : ""}</p>` : ""}
    ${retryNote}
    ${convergenceBlock}
    ${briefProblems}
    ${sourceMechanisms}
    ${cards}
    <p class="story-review-summary">${escape(review.summary)}</p>`;
}

// 评审面板是整块 innerHTML 渲染的，按钮只能在渲染之后绑。
function bindCandidateReviewActions(root) {
  for (const button of root.querySelectorAll("[data-revise-candidate]")) {
    button.addEventListener("click", () => requestStoryCandidateRevision(button.dataset.reviseCandidate, button));
  }
}

// 定向修订：按评审报出的因果断裂只改这一个命题。**返回结果不写回任何东西**——
// 签发只发生在用户点「采纳」的那一刻。
async function requestStoryCandidateRevision(candidateId, button) {
  const workspaceEpoch = browserWorkspace.epoch;
  if (!candidateId || button.disabled) return;
  const entry = lastCandidateReview;
  if (!entry) {
    showError("评审报告已失效，请重新体检后再修订。");
    return;
  }
  // 报告是针对**当时那一批命题**算出来的。中途换过一批就必须重新体检，
  // 不能把基于旧内容的修订意见套到新命题上。
  if (JSON.stringify(state.output.themeVariants) !== JSON.stringify(entry.themeVariants)) {
    lastCandidateReview = null;
    showError("主题命题在体检之后已经换过一批，这份评审报告已作废，请重新体检。");
    return;
  }
  const slot = document.querySelector(`[data-revision-slot="${CSS.escape(candidateId)}"]`);
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "修订中…";
  if (slot) slot.innerHTML = `<p class="story-review-status">正在按评审意见改这一个命题，通常一两分钟…</p>`;
  try {
    const result = await api("/api/story-candidate-revision", {
      themeVariants: entry.themeVariants,
      review: entry.review,
      candidateId,
      creatorProfile: profile(),
      // 边界验签比对整份上游的 sourceDigest，这几份必须一起送；
      // 它们只用于验签与合并后的复验，**不进修订提示词**。
      visualGuardrails: state.output.visualGuardrails,
      creativeBrief: state.output.creativeBrief,
      referenceAnalysis: state.output.referenceAnalysis,
      sourceScriptReconstruction: state.output.sourceScriptReconstruction,
      targetDurationSeconds: resolveStoryDurationTarget(state.storyDurationTarget, {
        metadata: state.metadata,
        sourceScriptReconstruction: state.output.sourceScriptReconstruction
      })
    });
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    storyCandidateRevisions.set(String(candidateId), {
      ...result,
      sourceThemeVariants: entry.themeVariants
    });
    if (slot) {
      slot.innerHTML = renderStoryCandidateRevision(candidateId, storyCandidateRevisions.get(String(candidateId)));
      const adopt = slot.querySelector("[data-adopt-candidate-revision]");
      if (adopt) adopt.addEventListener("click", () => adoptStoryCandidateRevision(candidateId, adopt));
    }
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (slot) slot.innerHTML = `<p class="story-review-status error">${escape(error?.message || "定向修订失败")}</p>`;
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    button.disabled = false;
    button.textContent = original;
  }
}

// 原文与修订版并排。执行者反转、以及「一换一但复杂度暴涨」都没有确定性兜底，
// 只能靠人在这里看，所以界面上明写这一句。
// `withAdoptButton: false` 给展开前体检用：那个面板有自己的「采纳修订并展开」按钮，
// 把这里的采纳按钮也渲染出来会多一个没绑事件的死按钮，两个采纳并排还会让人不知道点哪个。
function renderStoryCandidateRevision(candidateId, entry, { withAdoptButton = true } = {}) {
  // entry 是服务端响应展开后再加一个 sourceThemeVariants：
  // { candidateId, revision, themeVariants（已合并）, metadata, sourceThemeVariants（原始） }。
  const before = (entry?.sourceThemeVariants?.variants || []).find((v) => String(v.id) === String(candidateId));
  const after = (entry?.themeVariants?.variants || []).find((v) => String(v.id) === String(candidateId));
  if (!before || !after) return `<p class="story-review-status error">修订结果里找不到命题 ${escape(candidateId)}。</p>`;
  const revision = entry?.revision || {};
  const call = entry?.metadata?.storyCandidateRevision || null;

  const fieldRow = (label, a, b) => (String(a || "") === String(b || "") ? "" : `
    <div class="revision-diff">
      <b>${escape(label)}</b>
      <p class="revision-before">${escape(a || "—")}</p>
      <p class="revision-after">${escape(b || "—")}</p>
    </div>`);

  const beats = (before.storyOutline || []).map((beat, index) => {
    const next = (after.storyOutline || [])[index] || {};
    const same = String(beat.action || "") === String(next.action || "");
    return `
      <div class="revision-diff ${same ? "revision-unchanged" : ""}">
        <b>第 ${escape(beat.beat)} 拍 · ${escape(beat.dramaticFunction)} · ${escape(beat.estimatedSeconds)}${
  Number(beat.estimatedSeconds) === Number(next.estimatedSeconds) ? "" : ` → ${escape(next.estimatedSeconds)}`} 秒</b>
        ${same
    ? `<p class="revision-same">${escape(beat.action)}</p>`
    : `<p class="revision-before">${escape(beat.action)}</p><p class="revision-after">${escape(next.action)}</p>`}
      </div>`;
  }).join("");

  const totalBefore = (before.storyOutline || []).reduce((sum, b) => sum + Number(b.estimatedSeconds || 0), 0);
  const totalAfter = (after.storyOutline || []).reduce((sum, b) => sum + Number(b.estimatedSeconds || 0), 0);
  const charsBefore = (before.storyOutline || []).reduce((sum, b) => sum + String(b.action || "").length, 0);
  const charsAfter = (after.storyOutline || []).reduce((sum, b) => sum + String(b.action || "").length, 0);

  return `
    <div class="candidate-revision">
      <p class="story-review-status">修订稿（还没有生效）${call && call.providerCalls > 1
    ? ` · 第 ${escape(call.providerCalls)} 次调用的结果，第一次被确定性校验拦下` : ""}</p>
      <p class="review-why">${escape(revision.changeSummary || "")}</p>
      ${fieldRow("任务", before.newTask, after.newTask)}
      ${fieldRow("环境压力", before.environmentPressure, after.environmentPressure)}
      ${fieldRow("一句话概括", before.logline, after.logline)}
      ${beats}
      <p class="muted-note">
        合计时长 ${escape(totalBefore)} → ${escape(totalAfter)} 秒 ·
        动作链字数 ${escape(charsBefore)} → ${escape(charsAfter)}
        ${charsAfter > charsBefore * 1.2 ? "（明显变长了，多半是在靠加戏解决问题——下游镜头会更挤）" : ""}
      </p>
      <p class="muted-note warn">
        自己看两件事，程序判不了：①执行者有没有被调换（「甲替乙做某事」不能变成乙替甲）；
        ②有没有一换一但复杂度暴涨。
      </p>
      ${withAdoptButton ? `<div class="candidate-revision-action">
        <button type="button" class="outline-button" data-adopt-candidate-revision>采纳并签发新的命题版本</button>
        <span class="muted-note warn">
          采纳会签发新的 themeVariants 版本。**这一批全部命题**的下游（完整剧情、镜头计划、
          已生成的图片与视频）都会失效——即使别的命题一个字没改，因为它们同属一份 Artifact。
          还没选中命题、还没往下做时采纳，代价为零。
        </span>
      </div>` : ""}
    </div>`;
}

// 采纳：这才是唯一签发新 themeVariants 版本的地方。
async function adoptStoryCandidateRevision(candidateId, button) {
  const workspaceEpoch = browserWorkspace.epoch;
  const entry = storyCandidateRevisions.get(String(candidateId));
  if (!entry || button.disabled) return;
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "签发中…";
  try {
    const outcome = await adoptThemeVariantsRevision(entry, workspaceEpoch);
    if (outcome === "stale") storyCandidateRevisions.delete(String(candidateId));
    if (outcome !== "adopted") {
      button.disabled = false;
      button.textContent = original;
      return;
    }
    showError(`命题 ${candidateId} 的修订已采纳，已签发新的主题命题版本。`, "notice");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    showError(error.message || "修订签发失败；原命题保持不变。");
    button.disabled = false;
    button.textContent = original;
  }
}

// 签发一份修订过的 themeVariants。**评审面板与展开前体检共用这一份**——
// 采纳的语义（过期复核、下游征求同意、递归 stale、作废旧报告）只能有一处定义，
// 两处各写一遍必然漂移。返回 false 表示这次没有签发（已过期或用户拒绝），
// 提交失败照旧抛错，由调用方恢复按钮。
async function adoptThemeVariantsRevision(entry, workspaceEpoch) {
  // 修订是针对**当时那一批命题**算出来的，中途换过就必须作废，
  // 绝不能把基于旧内容的改写盖到新命题上。
  if (JSON.stringify(state.output.themeVariants) !== JSON.stringify(entry.sourceThemeVariants)) {
    showError("主题命题在修订期间已经变化，这次修订结果已作废，请重新体检并修订。");
    return "stale";
  }
  const downstream = [
    ...Object.keys(state.fullStories || {}).map((variantId) => `${variantId} 的完整剧情`),
    ...Object.keys(state.animationPlans || {}).map((variantId) => `${variantId} 的镜头计划`)
  ];
  if (downstream.length) {
    const confirmed = window.confirm(
      `采纳会签发新的主题命题版本。已生成的下游内容会全部失效——**包括没有被修订的那些命题**，`
      + "因为整批命题是同一份 Artifact：\n"
      + `${downstream.join("、")}，以及它们下面已生成的镜头媒体。\n\n是否继续？`
    );
    if (!confirmed) return "declined";
  }
  assertWorkspaceCurrent(workspaceEpoch);
  const nextThemeVariants = entry.result?.themeVariants || entry.themeVariants;
  await commitProductionArtifact({
    artifactId: "themeVariants",
    artifactType: "themeVariants",
    content: nextThemeVariants,
    dependencyRefs: productionDependencies([
      "referenceAnalysis", "sourceScriptReconstruction", "creativeBrief", "visualGuardrails"
    ])
  });
  state.output.themeVariants = nextThemeVariants;
  // 命题内容变了，之前基于旧内容的评审报告与其余修订稿一并作废。
  lastCandidateReview = null;
  storyCandidateRevisions.clear();
  renderVariants(nextThemeVariants);
  renderSelectedVariantSummary(selectedVariant());
  return "adopted";
}

// 换一批：用同一份已签发的上游证据（referenceAnalysis / sourceScriptReconstruction /
// creativeBrief / visualGuardrails）重新调用一次 /api/variants，不重跑前四个阶段。
//
// 新的 themeVariants revision 会让服务端 propagateStale 递归作废下游的
// variant / fullStory / animationPlan / 镜头媒体——这是 P0 的状态隔离要求，
// 不是可选项。所以下游已经有产出时必须先明确征求同意，拒绝就什么都不动。
async function regenerateThemeVariants() {
  const workspaceEpoch = browserWorkspace.epoch;
  if (state.variantsRegenerating) return;
  if (!state.output.creativeBrief || !state.output.visualGuardrails) {
    showError("上游创意简报或角色边界尚未生成，无法重新生成主题变体。");
    return;
  }

  const downstream = [
    ...Object.keys(state.fullStories || {}).map((variantId) => `${variantId} 的完整剧情`),
    ...Object.keys(state.animationPlans || {}).map((variantId) => `${variantId} 的镜头计划`)
  ];
  if (downstream.length) {
    const confirmed = window.confirm(
      "换一批会签发新的主题变体，已生成的下游内容会全部失效：\n"
      + `${downstream.join("、")}，以及它们下面已生成的镜头媒体。\n\n是否继续？`
    );
    if (!confirmed) return;
  }

  resetStoryPackageStatus();
  state.variantsRegenerating = true;
  renderVariants(state.output.themeVariants);
  setStage("variants", "active");
  beginStageUsage();
  try {
    const themeVariants = await requestProductionArtifact({
      endpoint: "/api/variants",
      requestBody: {
        referenceAnalysis: state.output.referenceAnalysis,
        sourceScriptReconstruction: state.output.sourceScriptReconstruction,
        creativeBrief: state.output.creativeBrief,
        visualGuardrails: state.output.visualGuardrails,
        creatorProfile: profile(),
        count: Number(elements.variantCount.value),
        // 只是给模型的目标，与 Full Story 那处同一个调用形状：不写入 Artifact、
        // 不参与派生。候选的 estimatedSeconds 合计会决定下游成片长度，所以目标
        // 必须在这一阶段就送到，否则模型只能凭空估。
        targetDurationSeconds: resolveStoryDurationTarget(state.storyDurationTarget, {
          metadata: state.metadata,
          sourceScriptReconstruction: state.output.sourceScriptReconstruction
        })
      },
      artifactId: "themeVariants",
      artifactType: "themeVariants",
      dependencyIds: ["referenceAnalysis", "sourceScriptReconstruction", "creativeBrief", "visualGuardrails", SOURCE_TRANSCRIPT_ARTIFACT_ID]
    });
    state.output.themeVariants = themeVariants;
    // 旧的选中项已经不存在了，别让它继续指向一个已作废的 variant。
    state.selectedVariantId = null;
    state.backgroundMusicDrafts = {};
    setStage("variants", "done");
    endStageUsage();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    setStage("variants", isTaskCapacityError(error) ? "" : "error");
    failedStageUsageSuffix();
    showError(
      isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "重新生成主题变体失败",
      isTaskCapacityError(error) ? "notice" : "error"
    );
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.variantsRegenerating = false;
    renderVariants(state.output.themeVariants);
  }
}

// 开关默认关闭；已有 Plan 时以 Plan 已签发的 backgroundMusicMode 为准。
function backgroundMusicEnabled(variantId) {
  if (Object.prototype.hasOwnProperty.call(state.backgroundMusicDrafts, variantId)) {
    return Boolean(state.backgroundMusicDrafts[variantId]);
  }
  const plan = state.animationPlans[variantId];
  const mode = plan?.productionStrategy?.backgroundMusicMode;
  return mode ? mode !== "none" : false;
}

async function handleBackgroundMusicToggle(variantId, enabled) {
  const plan = state.animationPlans[variantId];
  const currentMode = plan?.productionStrategy?.backgroundMusicMode;
  // 没有 Plan：只是记录选择，等生成时使用。
  if (!plan || !currentMode) {
    state.backgroundMusicDrafts[variantId] = enabled;
    renderBackgroundMusicControls();
    return;
  }
  if ((currentMode !== "none") === enabled) {
    state.backgroundMusicDrafts[variantId] = enabled;
    renderBackgroundMusicControls();
    return;
  }
  // 只重新生成正在看的这一篇：开关只在分场页上，正常走不到这里；万一走到，不替别的篇花钱，开关回弹。
  // 原来这里会把选中篇改成被拨的那篇，用户此时若已点进另一篇，分镜跑完会被画到那一篇的页面上。
  const variant = selectedVariant();
  if (String(variant?.id || "") !== String(variantId)) {
    renderBackgroundMusicControls();
    return;
  }
  // 已有 Plan：切换必须重生整包，不能只改提示词末尾。明确征求同意。
  if (!window.confirm(backgroundMusicRegenerateConfirmText(variant))) {
    renderBackgroundMusicControls();
    return;
  }
  state.backgroundMusicDrafts[variantId] = enabled;
  renderBackgroundMusicControls();
  await generateAnimationPlan({ force: true });
  // 分镜没换成（生成失败、任务被强制释放、被校验拦下）：分镜还是原来那份，开关回到它的值，
  // 不然开关一直停在没生效的那一边（2026-10-25 释放 V3 分镜任务后就停在了「关」）。
  const mode = state.animationPlans[variantId]?.productionStrategy?.backgroundMusicMode;
  if (!mode || (mode !== "none") !== enabled) {
    delete state.backgroundMusicDrafts[variantId];
    renderBackgroundMusicControls();
  }
}

// 确认框写明是哪一篇、会作废什么（2026-10-25）：原来只说「该变体已生成的镜头视频将全部失效」，
// 看不出在重做哪一篇。数的是 Run 里当前有效的单镜提示词与镜头视频，每镜各算一个。
function backgroundMusicRegenerateConfirmText(variant) {
  const name = variant.title ? `${variant.id}「${variant.title}」` : variant.id;
  const currentCount = (prefix) => Object.entries(state.production?.artifacts || {})
    .filter(([artifactId, entry]) => artifactId.startsWith(prefix) && entry?.status === "current").length;
  const prompts = currentCount(`shotVideoPrompt:${variant.id}:`);
  const videos = currentCount(`shotVideo:${variant.id}:`);
  const lost = [prompts ? `${prompts} 镜的视频提示词` : "", videos ? `${videos} 镜的视频` : ""].filter(Boolean).join("和");
  return `要重新生成 ${name} 的${planShortLabel()}吗？\n`
    + `切换配乐需要用模型重新生成整份${planShortLabel()}，会签发新的版本和媒体目录。`
    + (lost ? `\n这一篇已有的${lost}会失效：文件留在磁盘上，但页面上换不回来。` : "")
    + `\n\n是否继续？`;
}

// 配乐开关只在分场页「生成分镜」旁（2026-10-25 起所有入口都一样），拨的就是正在看的这一篇；
// 候选卡上只显示状态（backgroundMusicStateHtml）。
function renderBackgroundMusicControls() {
  renderStoryMusicControl();
  if (!isStorySourceRun() && state.output.themeVariants) renderVariants(state.output.themeVariants);
}

function renderStoryMusicControl() {
  const container = elements.storyMusicControl;
  const variant = selectedVariant();
  if (!variant) {
    container.innerHTML = "";
    return;
  }
  const enabled = backgroundMusicEnabled(variant.id);
  // 别的篇的分镜在生成时，这一篇的「生成分镜」按钮也是禁用的（页面一次只跑一份），开关跟着禁用。
  const busy = state.animationRunning || elements.animationGenerate.classList.contains("running");
  container.innerHTML = `<label class="variant-switch" title="${enabled ? "开启：允许为分镜生成背景音乐" : "关闭：成片只保留现场环境声与动作声"}">
      <input type="checkbox" data-background-music="${escape(variant.id)}" aria-label="${escape(variant.id)} 的背景音乐"${enabled ? " checked" : ""}${busy ? " disabled" : ""}>
      <span class="variant-switch-track" aria-hidden="true"></span>
      <span class="variant-switch-label">配乐</span>
    </label>`;
}

function handleStoryboardMediaClick(event) {
  const button = event.target.closest("[data-use-shot-video],[data-preview-shot-video],[data-restore-shot-video]");
  if (!button) return false;
  const d = button.dataset;
  if (d.useShotVideo) void selectShotVideoCandidate(d.useShotVideo, d.candidateIndex);
  else if (d.previewShotVideo !== undefined) openShotVideoPreview(button);
  else void restoreShotVideoVersion(d.restoreShotVideo, d.revision);
  return true;
}

function storyPath(id) {
  return `/story/${encodeURIComponent(id)}`;
}

function onCanvasRoute(id) {
  return location.pathname.replace(/\/$/, "") === storyPath(id) + "/canvas";
}

function enterStoryboardCanvas(id, shotId) {
  if (!id || !isStoryboardPlan(state.animationPlans[id])) return;
  const path = storyPath(id);
  if (!onCanvasRoute(id)) {
    const sameCanvas = canvasView?.variantId === id && canvasView.runId === state.production.runId;
    history.pushState({ storyVariantId:id, canvasFromStory:location.pathname.replace(/\/$/, "") === path,
      focusCanvasShot:shotId, shotId }, "", (sameCanvas && canvasView.href) || path + "/canvas");
  }
  state.selectedVariantId = id;
  renderAnimationPlan(state.animationPlans[id]);
}

function presentGeneratedStoryboard(id, plan, metadata) {
  if (location.pathname.replace(/\/$/, "") === storyPath(id) && isStoryboardPlan(plan)) enterStoryboardCanvas(id);
  else renderAnimationPlan(plan, metadata);
}

function showCanvasPageShell() {
  elements.mainPage.classList.add("hidden");
  elements.storyPage.classList.add("hidden");
  elements.canvasPage.classList.remove("hidden");
  document.body.classList.add("storyboard-canvas-mode");
  document.title = "分镜画布 · 母题导演台";
}

function leaveStoryboardCanvas() {
  document.title = workspaceTitle;
  if (storyboardCanvas) releaseStoryboardCanvas({ keepView: true });
  canvasToasts?.clear();
  elements.canvasHost.innerHTML = "";
  elements.canvasNotice.hidden = true;
  elements.canvasPage.classList.add("hidden");
  document.body.classList.remove("storyboard-canvas-mode");
}

function navigateToStory(variantId) {
  if (!variantId) return;
  state.selectedVariantId = variantId;
  history.pushState({ storyVariantId: variantId }, "", `/story/${encodeURIComponent(variantId)}`);
  // 粘贴完整故事的可翻拍镜头由「开始拆镜头」那一步生成，进分场页不自动发起计费调用。
  renderStoryPage({ autoGenerate: !isStorySourceRun() });
}

function backToMainResults() {
  history.pushState({}, "", "/");
  renderMainPage();
  const target = elements.variants.classList.contains("hidden") ? elements.resultStack : elements.variants;
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderRoute() {
  const match = location.pathname.match(/^\/story\/([^/]+)(\/canvas)?\/?$/);
  if (match) {
    state.selectedVariantId = decodeURIComponent(match[1]);
    if (match[2]) {
      const plan = state.animationPlans[state.selectedVariantId];
      if (selectedVariant() && isStoryboardPlan(plan)) return renderAnimationPlan(plan);
      history.replaceState({ storyVariantId: state.selectedVariantId }, "", storyPath(state.selectedVariantId));
    }
    renderStoryPage({ autoGenerate: false });
  } else {
    renderMainPage();
  }
}

function renderMainPage() {
  leaveStoryboardCanvas();
  const saved = document.querySelector("#savedCanvases");
  if (saved?.open) void listSavedCanvases(saved);
  document.body.classList.remove("script-variant-mode");
  resetStoryPackageStatus();
  elements.storyPage.classList.add("hidden");
  elements.mainPage.classList.remove("hidden");
  scheduleDirectorAgentRefresh();
}

function renderStoryPage({ autoGenerate = false } = {}) {
  leaveStoryboardCanvas();
  syncStoryPackageStatusContext();
  elements.mainPage.classList.add("hidden");
  elements.storyPage.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "instant" });
  const variant = selectedVariant();
  // 剧本格式的主题变体（2026-10-24）按剧本拆场：分场页标题换成「拆成」。
  document.body.classList.toggle("script-variant-mode", isScriptVariant(variant));
  renderSelectedVariantSummary(variant);
  renderStoryMusicControl();
  // 展开前体检面板只在它所属的命题页上显示（另一个命题的面板隐藏，状态保留）。
  syncFullStoryPrecheckVisibility();
  const existing = variant ? state.fullStories[variant.id] : null;
  const animationExisting = variant ? state.animationPlans[variant.id] : null;
  elements.openCanvas.classList.toggle("hidden", !existing || !isStoryboardPlan(animationExisting));
  syncAnimationAspectRatioControls();
  if (existing) {
    renderFullStory(existing);
    setStoryStatus(`已生成${fullStoryLabel()} · ${storyModelLabel()}`, "ready");
    elements.animationGenerate.disabled = state.animationRunning;
    updateStoryExportActions();
    const legacyPlanVersion = legacyAnimationPlanVersion(animationExisting);
    if (legacyPlanVersion) {
      renderAnimationPlan(animationExisting);
      setAnimationStatus(legacyAnimationPlanMessage(legacyPlanVersion), "warn");
    } else if (animationExisting) {
      renderAnimationPlan(animationExisting);
      setAnimationStatus(`已生成${planShortLabel()} · ${animationModelLabel()}`, "ready");
    } else {
      elements.animationPlan.classList.add("hidden");
      releaseStoryboardCanvas();
      elements.animationPlan.innerHTML = "";
      setAnimationStatus(`可以继续生成${planLabel()}。`, "");
    }
  } else {
    elements.fullStory.classList.add("hidden");
    elements.fullStory.innerHTML = "";
    elements.animationPlan.classList.add("hidden");
    releaseStoryboardCanvas();
    elements.animationPlan.innerHTML = "";
    setAnimationStatus("", "");
    elements.animationGenerate.disabled = true;
    updateStoryExportActions();
    if (variant?.storySourceSlot) {
      setStoryStatus("还没有可翻拍镜头。点下面的按钮按原文拆分，或回到首页点「继续拆镜头」。", "");
    } else if (variant) {
      setStoryStatus("准备生成完整剧情。", "");
      if (autoGenerate) startFullStory();
    } else {
      setStoryStatus(isStoryEntryMode()
        ? "这个页面没有对应的故事。请返回首页重新开始。"
        : "当前页面没有可用主题变体。请先返回工作台，完成视频分析并选择一个主题变体。", "error");
    }
  }
  elements.storyGenerate.disabled = !variant || state.storyRunning;
  syncStoryTaskStatus({ includeTerminal: true });
  updateStoryExportActions();
  syncStorySlateStage();
  void refreshStoryDialogueCheck();
  renderOneSentenceEditHosts();
  scheduleDirectorAgentRefresh();
}

function renderSelectedVariantSummary(variant) {
  if (!variant) {
    elements.selectedVariantSummary.innerHTML = `<div class="warning-box"><b>缺少选中主题。</b> 当前浏览器状态里没有主题变体结果，无法继续生成完整剧情。</div>`;
    return;
  }
  // 粘贴完整故事：左侧显示用户原文本身，而不是一张由模型整理出来的候选摘要。
  if (variant.storySourceSlot) {
    const text = state.output.storySource?.storyText || "";
    elements.selectedVariantSummary.innerHTML = `
      <span class="variant-number">${escape(variant.id)} · 你的故事</span>
      <h3>你的故事（原文）</h3>
      <p class="story-source-original">${escape(text)}</p>
      <small class="story-source-note">共 ${escape(storyTextLength(text))} 字 · 情节、人物、结局和台词都按原文</small>`;
    return;
  }
  // 剧本格式的主题变体（2026-10-24）：左侧显示选中的那篇剧本。
  if (isScriptVariant(variant)) {
    elements.selectedVariantSummary.innerHTML = scriptVariantSummaryHtml(variant, { escape });
    return;
  }
  elements.selectedVariantSummary.innerHTML = `
    <span class="variant-number">${escape(variant.id)} · SELECTED</span>
    <h3>${escape(variant.title)}</h3>
    <p>${escape(variant.logline || variant.oneLineHook)}</p>
    <div class="variant-cast compact">
      <span><b>主角</b>${escape(variant.characterSetup?.protagonist || "待确认")}</span>
      <span><b>任务</b>${escape(variant.newTask || "待确认")}</span>
      <span><b>压力</b>${escape(variant.environmentPressure || "待确认")}</span>
      ${optionalCastSpan("媒介", variant.emotionalMedium)}
    </div>`;
}

// 「与原片对齐」的标签带上实际秒数，让用户在生成前就知道会得到多长。
// 上传参考片后与恢复旧 run 后都要刷新一次。
function renderStoryDurationOptions() {
  const options = storyDurationOptions({
    metadata: state.metadata,
    sourceScriptReconstruction: state.output?.sourceScriptReconstruction,
    entryMode: state.entryMode
  });
  elements.storyDurationTarget.innerHTML = options
    .map((option) => `<option value="${escape(option.value)}">${escape(option.label)}</option>`)
    .join("");
  elements.storyDurationTarget.value = state.storyDurationTarget;
}

// ---------------------------------------------------------------------------
// 展开前体检（2026-09-17）
//
// 点「生成完整剧情」时先跑一次体检，**在签发 `variant:<id>` 之前**——体检只出报告，
// 这一刻还什么都没签发，所以判出要修订时改候选的代价为零。三条路：
//   直接展开 → 原样走 generateFullStory，多花的只有体检那一次调用；
//   需修订   → 立刻做一次 scope:root 修订并**只展示差异**，签发只发生在用户点采纳那一刻；
//   体检失败 → 如实显示原因，给「按原候选展开」与「重试体检」，**绝不静默跳过**。
//
// 判定依据见 docs/full-story-precheck-ab-2026-09-16.md：三个样本各 2/2 达到事前登记的
// 通过线。**它不保证判得对**——承诺清单写得准不准、定位读得对不对都需要语义判断，
// 没有确定性兜底；评审那一路本身也会整次失败（6 次里 2 次），这是体检可用率的上限。
let fullStoryPrecheckState = null;
// 体检失败的原因。原来只写进体检面板的 HTML，导演助手读不到；与 fullStoryPrecheckState 同规格，
// 只活在页面上，新的一次体检或「按原候选展开」时清掉。
let fullStoryPrecheckFailure = null;

// 体检与修订都只活在页面上：不进 Artifact、不进 lineage、刷新即失，与评审同规格。
function clearFullStoryPrecheck() {
  fullStoryPrecheckState = null;
  fullStoryPrecheckFailure = null;
  elements.fullStoryPrecheck.innerHTML = "";
  delete elements.fullStoryPrecheck.dataset.variantId;
  elements.fullStoryPrecheck.classList.add("hidden");
}

// 面板只属于一个命题，只在那个命题的页面上显示（2026-10-05 修复）。此前切换命题时面板原样留着，
// 「采纳修订并展开」会签发 A 的修订、却为当前选中的 B 付费展开。切走时只隐藏、不丢状态：
// 回到原命题仍能看到已经付费生成的修订稿。
function renderFullStoryPrecheckPanel(html, variantId = fullStoryPrecheckState?.variantId || state.selectedVariantId) {
  elements.fullStoryPrecheck.innerHTML = html;
  elements.fullStoryPrecheck.dataset.variantId = String(variantId || "");
  bindFullStoryPrecheckActions(elements.fullStoryPrecheck);
  syncFullStoryPrecheckVisibility();
}

function syncFullStoryPrecheckVisibility() {
  const panel = elements.fullStoryPrecheck;
  const visible = Boolean(panel.innerHTML) && panel.dataset.variantId === String(state.selectedVariantId || "");
  panel.classList.toggle("hidden", !visible);
}

// 按面板上记的命题判断，而不是按体检状态：体检失败时状态已清空，但失败面板上的「重试体检」
// 「按原候选展开」仍然只该作用于它自己那个命题。
function precheckBelongsToSelectedVariant() {
  const owner = elements.fullStoryPrecheck.dataset.variantId;
  return Boolean(owner) && owner === String(state.selectedVariantId || "");
}

// 面板与当前命题不符时一律作废：不签发、不展开，宁可让用户对当前命题重新体检。
function discardForeignPrecheck() {
  clearFullStoryPrecheck();
  setStoryStatus("这份展开前体检属于另一个命题，已作废；没有签发或展开任何东西，请对当前命题重新生成。", "warn");
}

function bindFullStoryPrecheckActions(root) {
  for (const button of root.querySelectorAll("[data-precheck-expand]")) {
    button.addEventListener("click", () => {
      if (!precheckBelongsToSelectedVariant()) return discardForeignPrecheck();
      clearFullStoryPrecheck();
      // 用户明确选择按原候选展开，就照原候选展开——体检只出报告，不是闸门。
      void generateFullStory({ force: true });
    });
  }
  for (const button of root.querySelectorAll("[data-precheck-retry]")) {
    button.addEventListener("click", () => {
      if (!precheckBelongsToSelectedVariant()) return discardForeignPrecheck();
      void startFullStory({ force: true });
    });
  }
  for (const button of root.querySelectorAll("[data-precheck-adopt]")) {
    button.addEventListener("click", () => void adoptPrecheckRevisionAndExpand(button));
  }
}

// 体检入口。**只有这里会调体检**；generateFullStory 仍是纯展开路径，
// 采纳之后的续跑与既有的 durable task 恢复都直接走它，不会再体检第二次。
async function startFullStory({ force = false } = {}) {
  const workspaceEpoch = browserWorkspace.epoch;
  const variant = selectedVariant();
  if (!variant) return setStoryStatus("请先选择一个可拍摄主题变体。", "error");
  // 已有剧情且不是强制重生成时沿用原行为：直接展示，不体检、不花钱。
  if (!force && state.fullStories[variant.id]) return generateFullStory({ force });
  if (state.storyRunning || state.storyPrecheckRunning) return;
  if (activeTaskForKinds(["fullStory"], { rootOnly: true })) return;
  // 展开前体检要对照原片脚本还原，剧情入口没有原片：直接展开。
  if (isStoryEntryMode()) {
    // 重新拆分按原文重来：用一句话改过的地方会被覆盖（2026-10-11），已有分镜时分镜和镜头视频也会过期。
    // 只要已经拆过就先问一句，与拨配乐开关同规格。
    if (variant.storySourceSlot && state.fullStories[variant.id] && !window.confirm(state.animationPlans[variant.id]
      ? "重新拆分会按原文重新拆一遍：现在的可翻拍镜头（包括用一句话改过的地方）会被替换，已经生成的分镜和镜头视频也会失效，需要重新生成。继续吗？"
      : "重新拆分会按原文重新拆一遍：现在的可翻拍镜头（包括用一句话改过的地方）会被替换。继续吗？")) return undefined;
    return generateFullStory({ force });
  }

  // 剧本格式的主题变体已经是完整剧本，按剧本拆场，没有展开前体检（2026-10-24）。
  if (isScriptVariant(variant)) return generateFullStory({ force });
  const sourceThemeVariants = state.output?.themeVariants;
  if (!sourceThemeVariants) return generateFullStory({ force });
  // 上一次体检已判「直接展开」、命题又一字没改：直接展开，不再花钱重跑。体检只看候选，
  // 候选没变，再跑一次没有新信息，只是重掷一次骰子。起因（2026-09-18）：展开失败之后
  // 每点一次生成就重新体检一次，当天白跑了两次（每次约 ¥0.8）。候选一变（采纳修订、换一批）或页面刷新，照常体检。
  if (precheckPassStillValid(variant.id, sourceThemeVariants)) return generateFullStory({ force: true });
  clearFullStoryPrecheck();
  state.storyPrecheckRunning = true;
  elements.storyGenerate.disabled = true;
  beginStageUsage();
  // 体检与随后的修订共用一次记账，在交棒给展开之前结掉：展开自己会重开一次，
  // 不结掉就等于把体检花的钱算进展开、或者干脆丢掉。
  let usageClosed = false;
  const closeUsage = () => {
    if (usageClosed) return "";
    usageClosed = true;
    return formatStageUsageSuffix(endStageUsage());
  };
  setStoryStatus("正在做展开前体检：这个命题现在展开合不合适…（约 1–3 分钟）", "active");
  try {
    const result = await api("/api/full-story-precheck", {
      themeVariants: sourceThemeVariants,
      candidateId: variant.id,
      creatorProfile: profile(),
      // 与既有评审逐字同一组上游：缺任何一份都不阻断，只是少一节判断依据。
      sourceScriptReconstruction: state.output.sourceScriptReconstruction,
      visualGuardrails: state.output.visualGuardrails,
      creativeBrief: state.output.creativeBrief,
      referenceAnalysis: state.output.referenceAnalysis
    });
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    assertSelectedVariant(variant.id);
    fullStoryPrecheckState = {
      variantId: variant.id,
      sourceThemeVariants,
      route: result.route,
      reasons: result.reasons || [],
      review: result.review,
      promiseCheck: result.promiseCheck,
      metadata: result.metadata || null
    };
    if (result.route === "expand") {
      const suffix = closeUsage();
      renderFullStoryPrecheckPanel(renderPrecheckPassed(result, suffix));
      state.storyPrecheckRunning = false;
      // await 而不是直接 return：展开自己会接管按钮与状态，
      // 不等它结束就跑 finally 会把按钮在生成中途重新点亮。
      await generateFullStory({ force: true });
      return;
    }
    setStoryStatus("体检报出问题，正在改这一个命题…（还没有签发任何东西）", "active");
    renderFullStoryPrecheckPanel(renderPrecheckFindings(fullStoryPrecheckState));
    await requestPrecheckRevision(workspaceEpoch, closeUsage);
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    fullStoryPrecheckState = null;
    fullStoryPrecheckFailure = { id: `precheck:${variant.id}:${Date.now()}`, variantId: variant.id, message: error?.message || "未知原因" };
    // 失败前调用过的模型照样计费，必须显示出来，不能显示成没花钱。
    setStoryStatus(`展开前体检失败：${error?.message || "未知原因"}${closeUsage()}`, "error");
    // 状态已清空，面板归属必须显式给出：用户中途切走时，这块失败面板仍属于原命题。
    renderFullStoryPrecheckPanel(renderPrecheckFailure(error), variant.id);
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    closeUsage();
    state.storyPrecheckRunning = false;
    elements.storyGenerate.disabled = !selectedVariant() || state.storyRunning;
  }
}

function precheckPassStillValid(variantId, themeVariants) {
  const entry = fullStoryPrecheckState;
  return Boolean(entry && entry.route === "expand" && entry.variantId === variantId
    && JSON.stringify(entry.sourceThemeVariants) === JSON.stringify(themeVariants));
}

// 修订：把体检判出的信号原样交给 scope:root。**结果不写回任何东西**，
// 与命题定向修订同规格——签发只发生在用户点采纳那一刻。
async function requestPrecheckRevision(workspaceEpoch, closeUsage) {
  const entry = fullStoryPrecheckState;
  if (!entry) return;
  try {
    const result = await api("/api/story-candidate-revision", {
      themeVariants: entry.sourceThemeVariants,
      review: entry.review,
      promiseCheck: entry.promiseCheck,
      candidateId: entry.variantId,
      scope: "root",
      creatorProfile: profile(),
      // 边界验签比对整份上游的 sourceDigest，这几份必须一起送；
      // 只用于验签与合并后的复验，**不进修订提示词**。
      visualGuardrails: state.output.visualGuardrails,
      creativeBrief: state.output.creativeBrief,
      referenceAnalysis: state.output.referenceAnalysis,
      sourceScriptReconstruction: state.output.sourceScriptReconstruction,
      targetDurationSeconds: resolveStoryDurationTarget(state.storyDurationTarget, {
        metadata: state.metadata,
        sourceScriptReconstruction: state.output.sourceScriptReconstruction
      })
    });
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (fullStoryPrecheckState !== entry) return;
    entry.revision = { ...result, sourceThemeVariants: entry.sourceThemeVariants };
    // 用户这 1–3 分钟里可能已经切到别的命题：修订稿照样留给原命题（已经付费），只是不在别的命题页上显示。
    const message = `修订稿已生成，还没有生效——看过差异后再决定。${closeUsage()}`;
    if (entry.variantId === String(state.selectedVariantId || "")) setStoryStatus(message, "warn");
    renderFullStoryPrecheckPanel(
      renderPrecheckFindings(entry)
      + renderStoryCandidateRevision(entry.variantId, entry.revision, { withAdoptButton: false })
      + renderPrecheckDecision(),
      entry.variantId
    );
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (fullStoryPrecheckState !== entry) return;
    const message = `修订失败：${error?.message || "未知原因"}${closeUsage()}`;
    if (entry.variantId === String(state.selectedVariantId || "")) setStoryStatus(message, "error");
    renderFullStoryPrecheckPanel(
      renderPrecheckFindings(entry)
      + `<p class="story-review-status error">${escape(error?.message || "定向修订失败")}</p>`
      + renderPrecheckDecision({ withoutAdopt: true }),
      entry.variantId
    );
  }
}

// 采纳：这才是签发新 themeVariants 版本的地方，之后立刻续跑展开。
// **续跑走 generateFullStory，不会再体检一次**——改完再体检一遍只会没完没了地花钱。
async function adoptPrecheckRevisionAndExpand(button) {
  const entry = fullStoryPrecheckState;
  if (!entry?.revision || button.disabled) return;
  // 修订稿必须属于当前命题才能签发（2026-10-05 修复：此前会签发 A 的修订、再为 B 付费展开）。
  if (!precheckBelongsToSelectedVariant() || entry.variantId !== String(state.selectedVariantId || "")) {
    return discardForeignPrecheck();
  }
  const workspaceEpoch = browserWorkspace.epoch;
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "签发中…";
  try {
    const outcome = await adoptThemeVariantsRevision(entry.revision, workspaceEpoch);
    // 过期意味着这份体检与修订都是对旧命题算的，整块作废；拒绝则原样留着。
    if (outcome === "stale") clearFullStoryPrecheck();
    if (outcome !== "adopted") {
      button.disabled = false;
      button.textContent = original;
      return;
    }
    clearFullStoryPrecheck();
    // 签发期间用户切到了别的命题：修订已经生效，但不替用户展开另一个命题。
    if (entry.variantId !== String(state.selectedVariantId || "")) {
      setStoryStatus("修订已签发；当前选中的是另一个命题，没有自动展开。回到原命题后再点「生成完整剧情」。", "warn");
      return;
    }
    await generateFullStory({ force: true });
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    showError(error.message || "修订签发失败；原命题保持不变。");
    button.disabled = false;
    button.textContent = original;
  }
}

function renderPrecheckPassed(result, usageSuffix = "") {
  const call = result?.metadata?.fullStoryPromiseCheck || null;
  return `${resultHeader("PRECHECK", "展开前体检：通过", `直接展开${escape(usageSuffix)}`)}
    <p class="story-review-status">因果断裂、换皮、BLOCKER 硬伤与标题/钩子的承诺都没有报出问题，
      已直接开始展开。${call && call.providerCalls > 2 ? "（承诺核对第一次被确定性校验拦下，用的是重做的结果）" : ""}</p>
    <p class="muted-note warn">体检只出报告，判得对不对没有确定性兜底：承诺清单写得准不准、
      定位读得对不对都要靠人看。通过不等于这个命题一定好。</p>`;
}

function renderPrecheckFindings(entry) {
  const reasons = (entry.reasons || [])
    .map((reason) => `<li>${escape(FULL_STORY_PRECHECK_REASON_LABELS[reason] || reason)}</li>`)
    .join("");
  const gaps = (entry.promiseCheck?.promises || [])
    .filter((promise) => promise.verdict !== "realized")
    .map((promise) => {
      const missing = (promise.findings || [])
        .filter((finding) => finding.found !== true)
        .map((finding) => `<li>${escape(promise.mustSee?.[finding.mustSeeIndex] || "")}
          <br><b>动作链里实际写的是：</b>${escape(finding.why || "")}</li>`)
        .join("");
      return `<div class="rule">
        <strong>${escape(promise.source === "title" ? "标题" : "一句话钩子")}「${escape(promise.quote)}」</strong>
        <p>${escape(promise.promise)}</p>
        <ul class="precheck-missing">${missing}</ul>
      </div>`;
    }).join("");
  const breaks = (candidateReviewCheck(entry)?.coherenceChecks || [])
    .map((check) => `<div class="rule"><strong>第 ${escape((check.beatIndexes || []).join("、"))} 拍</strong>
      <p>${escape(check.problem)}</p></div>`).join("");
  return `${resultHeader("PRECHECK", "展开前体检：建议先改这个命题", `${escape((entry.reasons || []).length)} 类问题`)}
    <div class="summary-strip">还没有签发任何东西。修订稿会并排显示，你点采纳才生效。</div>
    <ul class="precheck-reasons">${reasons}</ul>
    ${gaps ? block("标题或钩子许诺了、动作链没演出来", `<div class="rule-list stacked">${gaps}</div>`) : ""}
    ${breaks ? block("动作链的因果断裂", `<div class="rule-list">${breaks}</div>`) : ""}`;
}

function candidateReviewCheck(entry) {
  const checks = entry?.review?.candidateChecks;
  if (!Array.isArray(checks)) return null;
  return checks.find((check) => String(check.candidateId) === String(entry.variantId)) || null;
}

function renderPrecheckDecision({ withoutAdopt = false } = {}) {
  return `<div class="candidate-revision-action">
    ${withoutAdopt ? "" : `<button type="button" class="primary-button" data-precheck-adopt>采纳修订并展开</button>`}
    <button type="button" class="outline-button" data-precheck-expand>按原候选展开</button>
    <span class="muted-note warn">采纳会签发新的主题命题版本，这一批<b>全部命题</b>的下游都会失效
      （即使别的命题一个字没改，因为它们同属一份 Artifact）。还没往下做时代价为零。</span>
  </div>`;
}

function renderPrecheckFailure(error) {
  return `${resultHeader("PRECHECK", "展开前体检失败", "没有判定")}
    <p class="story-review-status error">${escape(error?.message || "未知原因")}</p>
    <p class="muted-note warn">体检把现有候选评审当作必需的一路，而<b>评审自己会整次失败</b>
      （2026-09-17 的实测里 6 次有 2 次），失败时没有任何路由判定，不是「体检通过」。
      可以重试，也可以直接按原候选展开。</p>
    <div class="candidate-revision-action">
      <button type="button" class="outline-button" data-precheck-retry>重试体检</button>
      <button type="button" class="outline-button" data-precheck-expand>按原候选展开</button>
    </div>`;
}

// 完整剧情签发时依赖的上游。**生成与「按问题修改」的采纳共用这一份**：
// 两处各列一遍，迟早出现一边多绑、一边少绑，lineage 就对不上了。
function fullStoryDependencyIds(variantId) {
  return [
    "referenceAnalysis",
    "sourceScriptReconstruction",
    "creativeBrief",
    "visualGuardrails",
    "themeVariants",
    `variant:${variantId}`
  ];
}

async function generateFullStory({ force = false } = {}) {
  const workspaceEpoch = browserWorkspace.epoch;
  if (state.storyRunning || activeTaskForKinds(["fullStory"], { rootOnly: true })) return;
  const variant = selectedVariant();
  if (!variant) return setStoryStatus("请先选择一个可拍摄主题变体。", "error");
  if (!force && state.fullStories[variant.id]) {
    renderFullStory(state.fullStories[variant.id]);
    return;
  }
  const request = { variantId: variant.id, epoch: workspaceEpoch, taskId: "" };
  state.storyGenerationRequest = request;
  state.storyRunning = true;
  setStoryRunning(true);
  beginStageUsage();
  setStoryStatus(`正在调用 ${storyModelLabel()} ${variant.storySourceSlot ? "按原文拆分镜头" : "生成完整剧情"}…`, "active");
  try {
    const candidateLineage = await ensureSelectedVariantArtifact(variant);
    assertWorkspaceCurrent(workspaceEpoch);
    const resolvedFullStoryDuration = resolveStoryDurationTarget(state.storyDurationTarget, {
      metadata: state.metadata,
      sourceScriptReconstruction: state.output.sourceScriptReconstruction,
      entryMode: state.entryMode
    });
    const fullStory = await requestProductionArtifact({
      endpoint: "/api/full-story",
      requestBody: {
        fullStorySchemaVersion: "full_story/1.2",
        ...videoUpstreamCopies(),
        visualGuardrails: state.output.visualGuardrails,
        // 粘贴完整故事没有候选：只告诉服务端故事位，原文由服务端从 storySource 取。
        ...(variant.storySourceSlot ? { variantId: variant.id } : {
          themeVariants: state.output.themeVariants,
          variant,
          candidateBinding: lineageDependency(candidateLineage)
        }),
        creatorProfile: profile(),
        // 只是给模型的目标（剧情入口按事件自然定长时为 null 并省略）；Artifact 里的 targetDurationSeconds
        // 仍由服务端从 sceneScript 时间轴派生，模型没打准时页面显示的也是派生出的真实值。
        ...(Number.isInteger(resolvedFullStoryDuration) ? { targetDurationSeconds: resolvedFullStoryDuration } : {})
      },
      artifactId: `fullStory:${variant.id}`,
      artifactType: "fullStory",
      onTaskCreated(task) {
        assertWorkspaceCurrent(workspaceEpoch);
        if (state.storyGenerationRequest === request) request.taskId = task.taskId;
      },
      dependencyIds: fullStoryDependencyIds(variant.id)
    });
    assertSelectedVariant(variant.id);
    state.fullStories[variant.id] = fullStory;
    state.output.fullStories = state.fullStories;
    state.output.fullStory = fullStory;
    renderFullStory(fullStory);
    void refreshStoryDialogueCheck();
    setStoryStatus(`${fullStoryLabel()}已生成 · ${persistedTaskModelLabel(`fullStory:${variant.id}`, "fullStory", storyModelLabel())}${formatStageUsageSuffix(endStageUsage())}`, "ready");
    elements.animationGenerate.disabled = false;
    setAnimationStatus(`可以继续生成${planLabel()}。`, "");
    updateStoryExportActions();
    elements.export.classList.remove("hidden");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    renderFullStoryTaskError(error, `${fullStoryLabel()}生成失败`, variant.id);
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    endStageUsage();
    if (state.storyGenerationRequest === request) {
      state.storyGenerationRequest = null;
      state.storyRunning = false;
      setStoryRunning(false);
      if (request.taskId || state.storyTaskStatusVisible) syncStoryTaskStatus({ includeTerminal: true });
    }
  }
}

function renderFullStory(data) {
  const narrativeStory = isNarrativeFullStory(data);
  // 形状提示只统计结构化字段（地点+出镜角色、说话者分布），不做语义判断，
  // 也不阻断任何操作——目的是让画面单调和台词集中在生成视频之前就被看见。
  const shapeWarnings = fullStoryShapeWarnings(data);
  // 粘贴完整故事的 fullStory 是按原文拆出的可翻拍镜头：换叫法，并且不提供「检查剧情硬伤」
  // （它要拿故事候选核对承诺，这类 Run 没有候选）。
  const storySource = isStorySourceRun();
  // 剧本格式的主题变体按剧本拆场，同样没有故事候选可核对承诺（2026-10-24）。
  const noQualityReview = storySource || isScriptVariant(selectedVariant());
  elements.fullStory.classList.add("dossier-card");
  elements.fullStory.innerHTML = fullStoryDossierHtml(data, {
    escape,
    dotList,
    joinParts,
    cell,
    block,
    uncertainties,
    narrativeStory,
    storySource,
    noQualityReview,
    fullStoryLabel: fullStoryLabel(),
    shapeWarnings
  });
  reveal(elements.fullStory);
  const button = elements.fullStory.querySelector("[data-story-review]");
  if (button) button.addEventListener("click", () => runStoryQualityReview(data, button));
}

// 剧情体检的报告与「按问题修改」的修订稿都只活在页面上：不落盘、不进 lineage，刷新即失。
// 两者都记下它们是针对**哪一份剧情**算出来的——剧情一变，它们就作废。
let lastStoryQualityReview = null;
let storyQualityRepairDraft = null;

// 剧情体检：手动触发，只出报告。不改剧情、不签发 Artifact、不阻断后续阶段。
async function runStoryQualityReview(fullStory, button) {
  const workspaceEpoch = browserWorkspace.epoch;
  const body = elements.fullStory.querySelector("[data-story-review-body]");
  if (!body || button.disabled) return;
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "体检中…";
  lastStoryQualityReview = null;
  storyQualityRepairDraft = null;
  body.innerHTML = `<p class="story-review-status">正在核对候选承诺并做编辑诊断，两次调用约 1–3 分钟…</p>`;
  try {
    // 承诺核对要拿候选当外部参照，所以必须把候选一起送上去；
    // 固定角色设定是编辑诊断判 character_contract 的依据。
    const result = await api("/api/story-quality-review", {
      fullStory,
      themeVariants: state.output?.themeVariants,
      candidateId: fullStory.selectedVariantId,
      creatorProfile: profile()
    });
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    lastStoryQualityReview = {
      variantId: String(fullStory.selectedVariantId || ""),
      fullStory: structuredClone(fullStory),
      review: result.review
    };
    body.innerHTML = renderStoryQualityReview(result.review, result.metadata);
    const repairButton = body.querySelector("[data-story-repair]");
    if (repairButton) repairButton.addEventListener("click", () => requestStoryQualityRepair(body, repairButton));
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    // 评审失败要把原因完整显示出来——它常常是覆盖率核验拦下的漏检，用户需要看到是哪一条。
    body.innerHTML = `<p class="story-review-status error">${escape(error?.message || "体检失败")}</p>`;
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    button.disabled = false;
    button.textContent = original;
  }
}

const REVIEW_VERDICT_LABEL = { depicted: "已兑现", partially_depicted: "只沾边", not_depicted: "画面里没有" };
const REVIEW_SEVERITY_LABEL = { BLOCKER: "严重", MAJOR: "建议", MINOR: "小问题" };

function renderStoryQualityReview(review, metadata = null) {
  const metrics = storyReviewMetrics(review);
  const checks = review.promisePreservation?.checks || [];
  // 可修条目的引用号只有一份（与服务端的选择校验共用），按对象身份对回到每一行上。
  // 「按问题修改」要对照签名的原片脚本还原，剧情入口暂不支持：不给勾选，也不给修改按钮。
  const repairable = isStoryEntryMode() ? [] : storyQualityRepairableItems(review);
  const refOf = new Map(repairable.map((item) => [item.kind === "issue" ? item.issue : item.check, item.ref]));
  const pick = (entry) => (refOf.has(entry)
    ? `<label class="story-repair-pick"><input type="checkbox" data-story-repair-ref="${escape(refOf.get(entry))}" checked> 修这一条</label>`
    : "");
  // 没守住的排在前面：那才是要看的；守住的折叠进一句统计，不占版面。
  const brokenRows = checks.filter((check) => check.status !== "PRESERVED").map((check) => `
    <div class="review-check">
      <div class="review-check-head">
        <span class="scene-id">${escape((check.source || []).map((field) => PROMISE_SOURCE_LABELS[field] || field).join(" / "))}</span>
        <span class="review-verdict verdict-${escape(check.status)}">${escape(PROMISE_CHECK_STATUS_LABELS[check.status] || check.status)}</span>
        ${pick(check)}
      </div>
      <p><b>候选承诺：</b>${escape(check.promise)}</p>
      <p><b>剧情里实际写的：</b>${escape(check.evidence)}</p>
    </div>`);
  const issueRows = (review.issues || []).map((issue) => `
    <div class="review-issue severity-${escape(issue.severity)}">
      <div class="review-check-head">
        <span class="review-severity severity-${escape(issue.severity)}">${escape(REVIEW_SEVERITY_LABEL[issue.severity] || issue.severity)}</span>
        <span class="review-scenes">${escape(STORY_QUALITY_ISSUE_TYPE_LABELS[issue.type] || issue.type)}　${escape((issue.sceneIds || []).join("、") || "全片")}</span>
        ${pick(issue)}
      </div>
      <p>${escape(issue.problem)}</p>
      <p class="review-evidence">原文：${escape(issue.evidence)}</p>
      ${issue.viewerImpact ? `<p><b>对观众：</b>${escape(issue.viewerImpact)}</p>` : ""}
      ${issue.optionalSuggestion
        ? `<p><b>可能的改法：</b>${escape(issue.optionalSuggestion)}
             <span class="muted-note">仅供参考，系统不会自动执行；实测改法会有方向搞反的情况，请自行判断。</span></p>`
        : ""}
      ${issue.evidenceRun ? `<p class="muted-note">这段证据与候选正文最长连续重合 ${Number(issue.evidenceRun)} 字——只是一个事实，不代表问题出在候选。</p>` : ""}
    </div>`);
  // 拦过一次就必须说出来：花掉的钱不能藏起来。
  const retried = Number(metadata?.storyQualityReview?.providerCalls || 0) > 2
    ? `<p class="story-review-status warn">有一次调用被确定性校验拦下，这是重做之后的结果。</p>`
    : "";

  return `
    <div class="review-headline">${escape(storyReviewHeadline(review))}</div>
    ${retried}
    <p class="story-review-status">${escape(review.summary || "")}</p>
    ${brokenRows.length
      ? block("候选承诺没守住的地方", brokenRows.join(""))
      : `<p class="story-review-status">逐条核对了 ${metrics.promisesChecked} 条候选承诺，都能在画面或对白里找到依据。</p>`}
    ${issueRows.length ? block("编辑诊断", issueRows.join("")) : `<p class="story-review-status">编辑诊断没有报出问题。</p>`}
    ${repairable.length ? `
    <div class="story-repair-bar">
      <button type="button" class="outline-button" data-story-repair>按选中的问题生成修改</button>
      <span class="muted-note">另起一次调用写局部修改，这次会对照候选承诺、守住的不许改坏。只出修订稿，看过对照、点「采纳」才会签发新的剧情版本。</span>
    </div>
    <div class="story-repair-slot" data-story-repair-slot></div>` : ""}
    ${isStoryEntryMode() ? `<p class="story-review-status">「从剧情开始」暂不支持按问题自动修改；需要改剧情时，可以调整原文后重新开始。</p>` : ""}
    <p class="story-review-foot">这是一份参考报告，不阻断后续生成；判断有没有道理由你决定。刷新页面后不保留。</p>`;
}

function selectedStoryRepairRefs(root) {
  return [...root.querySelectorAll("[data-story-repair-ref]")]
    .filter((input) => input.checked)
    .map((input) => input.dataset.storyRepairRef);
}

// 按问题修改：只出修订稿。**返回结果不写回任何东西**——与命题修订同规格，
// 签发只发生在用户看过逐字对照、点「采纳」的那一刻。
async function requestStoryQualityRepair(root, button, selectedRefs = selectedStoryRepairRefs(root)) {
  const workspaceEpoch = browserWorkspace.epoch;
  if (!button || button.disabled) return;
  const slot = root.querySelector("[data-story-repair-slot]");
  const entry = lastStoryQualityReview;
  if (!entry) {
    showError("体检报告已失效，请重新体检后再生成修改。");
    return;
  }
  // 报告是针对**当时那一份剧情**算出来的。中途剧情变了就必须作废，
  // 不能把基于旧内容的问题清单套到新剧情上。
  if (JSON.stringify(state.fullStories[entry.variantId]) !== JSON.stringify(entry.fullStory)) {
    lastStoryQualityReview = null;
    storyQualityRepairDraft = null;
    showError("剧情在体检之后已经变了，这份体检报告已作废，请重新体检。");
    return;
  }
  if (!selectedRefs.length) {
    if (slot) slot.innerHTML = `<p class="story-review-status error">先勾选至少一条要修的问题。</p>`;
    return;
  }
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "修改中…";
  storyQualityRepairDraft = null;
  if (slot) slot.innerHTML = `<p class="story-review-status">正在按选中的问题写修改，通常半分钟到一分钟…</p>`;
  try {
    const result = await api("/api/story-quality-repair", {
      fullStory: entry.fullStory,
      review: entry.review,
      selectedRefs,
      themeVariants: state.output.themeVariants,
      creatorProfile: profile(),
      // 这几份只用于验签与修改后的复验——与生成剧情时同一套，**不进修改提示词**。
      creativeBrief: state.output.creativeBrief,
      visualGuardrails: state.output.visualGuardrails,
      referenceAnalysis: state.output.referenceAnalysis,
      sourceScriptReconstruction: state.output.sourceScriptReconstruction
    });
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    storyQualityRepairDraft = { variantId: entry.variantId, sourceFullStory: entry.fullStory, result };
    if (slot) {
      slot.innerHTML = renderStoryQualityRepair(storyQualityRepairDraft);
      const adopt = slot.querySelector("[data-story-repair-adopt]");
      if (adopt) adopt.addEventListener("click", () => adoptStoryQualityRepair(adopt));
    }
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (slot) slot.innerHTML = `<p class="story-review-status error">${escape(error?.message || "生成修改失败")}</p>`;
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    button.disabled = false;
    button.textContent = original;
  }
}

const STORY_REPAIR_STATUS_LABELS = { applied: "已改", declined: "没改", rejected: "程序拒绝" };

function dialogueAsText(dialogue) {
  return (Array.isArray(dialogue) ? dialogue : [])
    .map((line) => `${line.speaker}：${line.line}`)
    .join("　/　");
}

// 原文与修订稿逐字并排。「删掉的是不是候选承诺过的细节」「执行者有没有被调换」都没有
// 确定性兜底，只能靠人在这里看——实测唯一一次承诺退化，模型在 note 里如实写了删了什么。
function renderStoryQualityRepair(entry) {
  const result = entry?.result || {};
  const before = entry?.sourceFullStory || {};
  const after = result.fullStory || {};
  const call = result.metadata?.storyQualityRepair || null;
  const rows = (result.results || []).map((row) => `
    <div class="review-check">
      <div class="review-check-head">
        <span class="scene-id">${escape(row.ref)}</span>
        <span class="review-verdict repair-${escape(row.status)}">${escape(STORY_REPAIR_STATUS_LABELS[row.status] || row.status)}</span>
      </div>
      <p class="review-why">${escape(row.note)}</p>
      ${row.reason ? `<p class="muted-note warn">${escape(row.reason)}</p>` : ""}
    </div>`).join("");
  const diffRow = (label, a, b) => `
    <div class="revision-diff">
      <b>${escape(label)}</b>
      <p class="revision-before">${escape(a || "—")}</p>
      <p class="revision-after">${escape(b || "—")}</p>
    </div>`;
  const diffs = (after.sceneScript || []).flatMap((scene, index) => {
    const old = (before.sceneScript || [])[index] || {};
    const out = [];
    if (String(old.visibleAction || "") !== String(scene.visibleAction || "")) {
      out.push(diffRow(`${scene.sceneId} · 动作`, old.visibleAction, scene.visibleAction));
    }
    if (String(old.shotAndSound || "") !== String(scene.shotAndSound || "")) {
      out.push(diffRow(`${scene.sceneId} · 声音`, old.shotAndSound, scene.shotAndSound));
    }
    const oldLines = dialogueAsText(old.dialogue);
    const newLines = dialogueAsText(scene.dialogue);
    if (oldLines !== newLines) out.push(diffRow(`${scene.sceneId} · 台词`, oldLines, newLines));
    return out;
  }).join("");
  const actionChars = (story) => (story.sceneScript || [])
    .reduce((sum, scene) => sum + String(scene.visibleAction || "").length, 0);
  const charsBefore = actionChars(before);
  const charsAfter = actionChars(after);
  const applied = (result.results || []).filter((row) => row.status === "applied").length;
  return `
    <div class="candidate-revision">
      <p class="story-review-status">修订稿（还没有生效）${call && call.providerCalls > 1
    ? ` · 第 ${escape(call.providerCalls)} 次调用的结果，第一次被确定性校验拦下` : ""}</p>
      ${rows}
      ${diffs || `<p class="story-review-status">这次没有可以采纳的修改。</p>`}
      ${diffs ? `<p class="muted-note">
        动作描写字数 ${escape(charsBefore)} → ${escape(charsAfter)}
        ${charsAfter > charsBefore * 1.2 ? "（明显变长了，多半是在靠加戏解决问题——这几场会更挤）" : ""}
      </p>
      <p class="muted-note warn">
        自己看两件事，程序判不了：①有没有把候选写明的细节改掉（note 里会写删了什么）；
        ②动作的执行者有没有被调换。
      </p>
      <div class="candidate-revision-action">
        <button type="button" class="outline-button" data-story-repair-adopt>采纳 ${escape(applied)} 条修改并签发新的剧情版本</button>
        <span class="muted-note warn">采纳会签发新的完整剧情版本；这个命题已经生成的镜头计划、图片与视频都会失效。</span>
      </div>` : ""}
    </div>`;
}

// 采纳：唯一签发新 fullStory 版本的地方。修订稿是针对当时那份剧情算的，
// 中途剧情变了必须作废，绝不把基于旧内容的改写盖到新剧情上。
async function adoptStoryQualityRepair(button) {
  const workspaceEpoch = browserWorkspace.epoch;
  const entry = storyQualityRepairDraft;
  if (!entry || !entry.result?.changed || button.disabled) return;
  const variantId = entry.variantId;
  if (JSON.stringify(state.fullStories[variantId]) !== JSON.stringify(entry.sourceFullStory)) {
    storyQualityRepairDraft = null;
    lastStoryQualityReview = null;
    showError("剧情在修改期间已经变了，这次修订稿已作废，请重新体检。");
    return;
  }
  if (state.storyRunning || state.animationRunning
    || activeTaskForKinds(["fullStory", "animationPlan"], { rootOnly: true })) {
    showError("剧情或镜头计划正在生成，等它结束之后再采纳修改。");
    return;
  }
  const hadPlan = Boolean(state.animationPlans[variantId]);
  if (hadPlan && !window.confirm(
    "采纳会签发新的完整剧情版本。这个命题已经生成的镜头计划，以及它下面已生成的图片与视频都会失效。\n\n是否继续？"
  )) return;
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "签发中…";
  try {
    assertWorkspaceCurrent(workspaceEpoch);
    const next = entry.result.fullStory;
    await commitProductionArtifact({
      artifactId: `fullStory:${variantId}`,
      artifactType: "fullStory",
      content: next,
      dependencyIds: fullStoryDependencyIds(variantId)
    });
    assertWorkspaceCurrent(workspaceEpoch);
    state.fullStories[variantId] = next;
    state.output.fullStories = state.fullStories;
    if (String(state.selectedVariantId || "") === variantId) state.output.fullStory = next;
    const applied = (entry.result.results || []).filter((row) => row.status === "applied").length;
    // 剧情变了，体检报告与这份修订稿一并作废；重新渲染剧情会把旧报告面板一起清掉。
    storyQualityRepairDraft = null;
    lastStoryQualityReview = null;
    renderFullStory(next);
    setStoryStatus(`已采纳 ${applied} 条修改，签发了新的剧情版本。体检报告针对的是旧版本，需要的话请重新体检。`, "ready");
    elements.animationGenerate.disabled = false;
    setAnimationStatus(hadPlan ? "剧情已更新，原来的镜头计划已失效，需要重新生成。" : "可以继续生成动画镜头生产包。", "");
    updateStoryExportActions();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    showError(error.message || "修改签发失败；原剧情保持不变。");
    button.disabled = false;
    button.textContent = original;
  }
}

async function generateAnimationPlan({ force = false } = {}) {
  const workspaceEpoch = browserWorkspace.epoch;
  if (state.animationRunning) return;
  const variant = selectedVariant();
  if (!variant) return setAnimationStatus("请先选择一个主题变体。", "error");
  const fullStory = state.fullStories[variant.id] || state.output.fullStory;
  if (!fullStory) return setAnimationStatus(`请先生成${fullStoryLabel()}，再生成${planShortLabel()}。`, "error");
  const targetAspectRatio = selectedAnimationAspectRatio(variant.id);
  // 已有 4.0 分镜时只重绘；旧版（2.0/3.0）分镜不再支持，必须允许重新生成。
  if (!force && isStoryboardPlan(state.animationPlans[variant.id])) {
    renderAnimationPlan(state.animationPlans[variant.id]);
    return;
  }
  state.animationRunning = true;
  state.animationGenerationRequest = { variantId: variant.id, taskId: "" };
  setAnimationRunning(true);
  beginStageUsage();
  setAnimationStatus(`正在调用 ${animationModelLabel()} 生成分镜…`, "active");
  try {
    await ensureSelectedVariantArtifact(variant);
    const result = await requestProductionArtifact({
      endpoint: "/api/animation-plan",
      requestBody: {
        ...videoUpstreamCopies(),
        visualGuardrails: state.output.visualGuardrails,
        ...candidateCopy(variant),
        fullStory,
        creatorProfile: profile(),
        // 角色画风：服务端写进分镜的 productionStrategy.artStyle，之后单镜提示词与角色参考图都按它来。
        // 「角色表情规则」那一栏已由它接替，页面不再发 characterExpressionRules。
        artStyle: characterArtStyle(),
        animationPlanVersion: STORYBOARD_PLAN_VERSION,
        targetAspectRatio,
        backgroundMusicEnabled: backgroundMusicEnabled(variant.id)
      },
      artifactId: `animationPlan:${variant.id}`,
      artifactType: "animationPlan",
      dependencyIds: [
        ...(isStoryEntryMode() ? ["storySource"] : ["referenceAnalysis", "sourceScriptReconstruction", "creativeBrief"]),
        "visualGuardrails",
        ...(variant.storySourceSlot ? [] : [`variant:${variant.id}`]),
        `fullStory:${variant.id}`
      ],
      createMediaNamespace: true,
      contentForArtifact: (value) => normalizeAnimationPlanResponse(value).animationPlan,
      onTaskCreated: (task) => {
        if (state.animationGenerationRequest?.variantId === variant.id) {
          state.animationGenerationRequest.taskId = task.taskId;
        }
        updateTaskSnapshot(task);
        renderAnimationControls();
      }
    });
    // 按篇存的结果先存下（分镜已在服务端签发，调用次数与被拦诊断也要留着给那一篇的卡片显示），
    // 生成期间切到了别的篇，就只是不画到当前页上。
    const { animationPlan, metadata } = normalizeAnimationPlanResponse(result);
    state.animationPlans[variant.id] = animationPlan;
    if (metadata?.storyboard) state.animationPlanMetadata[variant.id] = metadata;
    else delete state.animationPlanMetadata[variant.id];
    state.output.animationPlans = state.animationPlans;
    state.output.animationPlanMetadata = state.animationPlanMetadata;
    state.animationAspectRatioDrafts[variant.id] = normalizeAnimationPlanAspectRatio(animationPlan.productionStrategy?.targetAspectRatio);
    assertSelectedVariant(variant.id);
    state.output.animationPlan = animationPlan;
    presentGeneratedStoryboard(variant.id, animationPlan, metadata);
    void refreshStoryDialogueCheck();
    setAnimationStatus(`${planShortLabel()}已生成 · ${state.animationAspectRatioDrafts[variant.id]} · ${persistedTaskModelLabel(`animationPlan:${variant.id}`, "animationPlan", animationModelLabel())}${formatStageUsageSuffix(endStageUsage())}`, "ready");
    updateStoryExportActions();
    elements.export.classList.remove("hidden");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    // 生成期间切到了别的篇：分镜已经签发、也存进了那一篇，不是失败，不在当前这一篇下面报错。
    if (error?.code === "STALE_VARIANT_RESULT") {
      state.animationWaitingFor = "";
      setAnimationStatus(`${variant.id} 的${planShortLabel()}已生成，回到 ${variant.id} 查看。`, "ready");
      return;
    }
    if (error?.task?.status === "cancelled" || error?.code === "ANIMATION_PLAN_TERMINATED") {
      const view = error?.task ? taskUiView(error.task) : null;
      setAnimationStatus(view?.message || "分镜生成已停止。", "warn");
      return;
    }
    setAnimationStatus(
      isTaskCapacityError(error) ? taskCapacityMessage(error) : `${error.message || `${planShortLabel()}生成失败`}${failedStageUsageSuffix()}`,
      isTaskCapacityError(error) ? "warn" : "error"
    );
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    endStageUsage();
    state.animationGenerationRequest = null;
    state.animationRunning = false;
    setAnimationRunning(false);
    renderAnimationControls();
  }
}

async function ensureSelectedVariantArtifact(variant) {
  if (!variant?.id) throw new Error("选中主题缺少 id。");
  // 粘贴完整故事的故事位不是候选，没有选中记录要核对或提交。
  if (variant.storySourceSlot) return null;
  const artifactId = `variant:${variant.id}`;
  if (isStoryEntryMode()) {
    // 剧情入口的选中记录由服务端在剧情准备的最后一步签发，页面不自己提交。
    const lineage = state.production.artifacts?.[artifactId];
    if (lineage?.status !== "current") throw new Error("剧情准备还没完成，请回到首页点「继续剧情准备」。");
    return structuredClone(lineage);
  }
  const dependencies = productionDependencies(["themeVariants"]);
  return commitProductionArtifact({
    artifactId,
    artifactType: "selectedVariant",
    content: variant,
    dependencyRefs: dependencies
  });
}

function assertSelectedVariant(variantId) {
  if (String(state.selectedVariantId || "") !== String(variantId || "")) {
    const error = new Error("生成期间切换了主题变体，已丢弃旧页面回写。");
    error.code = "STALE_VARIANT_RESULT";
    throw error;
  }
}

function animationPlanArtifactId(variantId) {
  return `animationPlan:${variantId}`;
}

function shotVideoArtifactId(variantId, shotId) {
  return shotVideoArtifactIdFor(variantId, shotId);
}

function shotVideoStateItem(shotId, variantId = selectedVariant()?.id) {
  return state.shotVideoResults[shotVideoResultKey(variantId, shotId)] || null;
}

function setShotVideoStateItem(shotId, value, variantId = selectedVariant()?.id) {
  state.shotVideoResults[shotVideoResultKey(variantId, shotId)] = value;
  return value;
}

const activeShotVideoSubmissions = new Set();
const activeShotTtsShots = new Set();

function isShotVideoRunning(shotId, variantId = selectedVariant()?.id) {
  if (!shotId || !variantId) return false;
  return activeShotVideoSubmissions.has(shotVideoResultKey(variantId, shotId))
    || shotVideoStateItem(shotId, variantId)?.status === "running"
    || isActiveTask(taskForUi({ kinds: ["shotVideo"], artifactId: shotVideoArtifactId(variantId, shotId) }));
}

function isMaterialNodeLocked(node, variantId = selectedVariant()?.id) {
  if (!node) return false;
  if (node.primary && isShotVideoRunning(node.home, variantId)) return true;
  return [...(node.targets || [])].some((targetId) => isShotVideoRunning(targetId, variantId));
}

function notifyShotVideoToast(message, tone = "", shotId = "") {
  if (!storyboardCanvas) return;
  const toast = classifyShotVideoToast(message, tone, { shotId: shotId || state.shotVideoGeneration.shotId });
  if (toast.action === "show") ensureCanvasToasts().show(toast);
  else if (toast.action === "dismiss") canvasToasts?.dismiss(toast.key, { keepError: true });
}

function showMissingReferenceNotice(shotId, message) {
  ensureCanvasToasts().show({ key: `missing-reference:${shotId}`, tone: "warn", message: `${shotId} · ${message}` });
}

function currentPlanProductionContext(variantId) {
  const context = planProductionContext(state.production, animationPlanArtifactId(variantId));
  if (!context) throw new Error("当前 Animation Plan 没有有效 lineage/mediaNamespace，请重新生成动画生产包。");
  return context;
}

function assertPlanProductionContextCurrent(context) {
  const current = planProductionContext(state.production, context?.planArtifactId);
  if (
    !current
    || current.projectId !== context.projectId
    || current.runId !== context.runId
    || current.planRevision !== context.planRevision
    || current.planDigest !== context.planDigest
    || current.mediaNamespace !== context.mediaNamespace
  ) {
    const error = new Error("Animation Plan 已更新，旧媒体结果已保留在历史目录但不会挂到新方案。");
    error.code = "STALE_MEDIA_RESULT";
    throw error;
  }
}

function currentPlanDependencyRefs(variantId) {
  const lineage = state.production.artifacts[animationPlanArtifactId(variantId)];
  if (!lineage || lineage.status !== "current") throw new Error("当前 Animation Plan lineage 已失效。");
  return structuredClone(lineage.dependencies || []);
}

function currentPlanLineageRef(variantId) {
  const lineage = state.production.artifacts[animationPlanArtifactId(variantId)];
  if (!lineage || lineage.status !== "current") throw new Error("当前 Animation Plan lineage 已失效。");
  return lineageDependency(lineage);
}

function selectedAnimationAspectRatio(variantId = selectedVariant()?.id) {
  const plan = variantId ? state.animationPlans[variantId] : null;
  const planAspectRatio = normalizeAnimationPlanAspectRatio(
    plan?.productionStrategy?.targetAspectRatio,
    state.animationAspectRatioDefault
  );
  const draft = variantId ? state.animationAspectRatioDrafts[variantId] : "";
  return normalizeAnimationPlanAspectRatio(draft, planAspectRatio);
}

// 创作宇宙面板上的画幅只是新 Plan 的默认值：已签发的 Plan 保持它自己锁入的画幅，
// 不因为这里拨一下就重签 revision 或 stale 媒体。要换画幅只能重新生成 Plan。
function handleDefaultAspectRatioChange(value) {
  state.animationAspectRatioDefault = normalizeAnimationPlanAspectRatio(value);
  saveCreationPreferences();
  syncAnimationAspectRatioControls();
}

function syncAnimationAspectRatioControls() {
  elements.animationAspectRatio.value = state.animationAspectRatioDefault;
  elements.animationAspectRatio.disabled = false;
}

function normalizeAnimationPlanResponse(result) {
  if (
    result
    && typeof result === "object"
    && !Array.isArray(result)
    && result.animationPlan
    && typeof result.animationPlan === "object"
    && !Array.isArray(result.animationPlan)
  ) {
    return {
      animationPlan: result.animationPlan,
      metadata: result.metadata && typeof result.metadata === "object" && !Array.isArray(result.metadata)
        ? result.metadata
        : null
    };
  }
  return { animationPlan: result, metadata: null };
}

function selectedAnimationPlanMetadata() {
  const variant = selectedVariant();
  return variant ? state.animationPlanMetadata[variant.id] || null : null;
}

function renderAnimationPlan(data, metadata = selectedAnimationPlanMetadata()) {
  // A Run reload replaces media maps with current Artifacts. Restore task
  // overlays before rendering so in-flight/failed cards do not look idle.
  const mediaTargets = new Set(Object.values(state.taskSnapshots)
    .filter((task) => task.kind === "shotVideo")
    .flatMap((task) => task.targetArtifactIds || []));
  for (const artifactId of mediaTargets) {
    const task = taskForUi({ kinds: ["shotVideo"], artifactId });
    if (task) applyTaskMediaStatus(task);
  }
  // 旧 2.0 / 3.0 分镜（2026-10-11 起不再支持）：不按 4.0 读取，也不显示其中内容，
  // 只说明版本并给出「重新生成分镜」——走的是生成 4.0 分镜的同一个入口。
  const legacyVersion = legacyAnimationPlanVersion(data);
  if (legacyVersion) {
    elements.openCanvas.classList.add("hidden");
    releaseStoryboardCanvas();
    elements.animationPlan.innerHTML = `${resultHeader("ANIMATION PLAN", "旧版分镜")}
      <div class="warning-box">${escape(legacyAnimationPlanMessage(legacyVersion))}</div>
      <div class="shot-action-row">
        <button class="outline-button" type="button" data-regenerate-storyboard${state.animationRunning ? " disabled" : ""}>重新生成分镜</button>
      </div>`;
    syncAnimationAspectRatioControls();
    reveal(elements.animationPlan);
    syncStoryTaskStatus();
    return;
  }
  const variantId = selectedVariant()?.id;
  elements.openCanvas.classList.remove("hidden");
  syncAnimationAspectRatioControls();
  syncStorySlateStage();
  if (onCanvasRoute(variantId)) {
    renderStoryboardCanvasPage(data, variantId);
  } else {
    elements.animationPlan.innerHTML = renderStoryboard(data, { openInCanvas: true, escape, block, cell, resultHeader,
      renderCharacters: refs => renderCharacterReferencePrompts(refs) + `<button class="outline-button add-character-image-button" type="button" data-open-character-image-generator>＋ 生成角色参考图</button>`,
      renderLocationReference: (location) => renderLocationReferenceControls(data, location),
      // 服务端拦过一次就必须说出来：六个分镜阶段各自允许「第一次做错」，
      // metadata.storyboard.calls 如实记着每个阶段的实际调用次数与被拦诊断。
      renderVideo: renderShotVideoResult, videoLabel: shotVideoProviderLabel(), metadata });
    reveal(elements.animationPlan);
  }
  syncStoryTaskStatus();
  scheduleShotVideoHistoryRefresh();
}

function canvasHref({projectId,runId,variantId,workspaceId}) {
  const query = new URLSearchParams({project:projectId,run:runId});
  if (workspaceId) query.set("workspace",workspaceId);
  return storyPath(variantId) + "/canvas?" + query;
}

async function listSavedCanvases(details) {
  const list = details.querySelector("div");
  list.textContent = "正在读取…";
  try {
    const {canvases} = await canvasRequest("list",{});
    list.innerHTML = canvases.map(c => `<a href="${escape(canvasHref(c))}"><strong>${escape(c.title)}</strong> · ${escape(c.variantId)} <time>${escape(new Date(c.updatedAt).toLocaleString())}</time></a>`).join("") || "还没有保存过的画布。";
  } catch (error) { list.textContent = error.message; }
}

function markCanvasChanged() {
  if (!canvasView?.writer || !storyboardCanvas) return;
  rememberCanvasDraft();
  pendingCanvasWriters.add(canvasView.writer);
  const view = canvasView, prompts = canvasDrafts;
  view.writer.stage(() => captureCanvas(view,prompts));
}

function paintCanvasSave(view) {
  const el = storyboardCanvas?.root.querySelector(".sc-save-state");
  if (!el || view !== canvasView) return;
  el.textContent = view.saveState || "";
  el.title = view.saveError || "";
  const retry = storyboardCanvas.root.querySelector("[data-sc-retry]");
  retry.hidden = !view.saveError;
  retry.textContent = view.saveState === "版本冲突" ? "重新打开" : "重试保存";
}

function loadCanvasDraft(view, plan, scope) {
  view.loading = true;
  elements.canvasHost.innerHTML = '<p class="sc-loading" role="status">正在读取画布草稿…</p>';
  canvasRequest("load",scope).then(loaded => {
    if (view !== canvasView) return;
    view.writer = canvasWriter(scope,loaded,(state,error) => {
      if (!view.writer?.dirty) pendingCanvasWriters.delete(view.writer);
      view.saveState = state; view.saveError = error; paintCanvasSave(view);
    });
    if (view.writer.draft) restoreCanvas(view,view.writer.draft,plan,canvasDrafts,(shot,refs) => canvasDefaultNodes(plan,shot,refs),
      shotId => {
        const entry = state.tailDenoiseEntries?.[`tailDenoise:${scope.variantId}:${shotId}`];
        return entry?.lineage.status === "current" ? entry.content.url : null;
      });
    view.saveState = loaded.version ? "已保存" : "";
    view.loading = false;
    if (!onCanvasRoute(scope.variantId)) return;
    const requested = history.state?.focusCanvasShot;
    if (requested && plan.shotPlan.some(s => s.shotId === requested)) {
      if (requested !== view.shotId || view.materialId || view.deselected) view.x = null;
      view.shotId = requested; view.materialId = null; view.deselected = false;
    }
    view.href = canvasHref({...scope,workspaceId:loaded.workspaceId});
    history.replaceState({...history.state,focusCanvasShot:null,shotId:view.shotId},"",view.href);
    renderStoryboardCanvasPage(plan,scope.variantId);
    if (!loaded.version || requested) markCanvasChanged();
  }).catch(error => {
    if (view !== canvasView || !onCanvasRoute(scope.variantId)) return;
    elements.canvasHost.innerHTML = `<div class="sc-loading" role="alert">${escape(error.message)} <button type="button">重新读取</button></div>`;
    elements.canvasHost.querySelector("button")?.addEventListener("click", () => loadCanvasDraft(view,plan,scope), {once:true});
  });
}

function renderStoryboardCanvasPage(data, variantId) {
  const entering = !storyboardCanvas;
  if (entering) {
    setDirectorAgentOpen(false);
    elements.animationPlan.innerHTML = "";
  }
  showCanvasPageShell();
  if (data.title) document.title = `${data.title} · 分镜画布`;
  const key = JSON.stringify([state.production.runId, variantId, state.production.artifacts[animationPlanArtifactId(variantId)]?.revision]);
  const previousId = canvasView?.variantId === variantId && canvasView.runId === state.production.runId ? canvasView.shotId : null;
  const requestedId = history.state?.shotId;
  if (canvasView?.key !== key) {
    releaseStoryboardCanvas();
    canvasView = { key, variantId, runId: state.production.runId,
      shotId: data.shotPlan.find(s => s.shotId === (requestedId || previousId))?.shotId || data.shotPlan[0]?.shotId,
      x: null, y: 0, scale: 0.9, tab: "prompt", deselected:!history.state?.focusCanvasShot };
    const {projectId,runId} = state.production;
    const revision = state.production.artifacts[animationPlanArtifactId(variantId)]?.revision;
    if (projectId && runId && revision) return loadCanvasDraft(canvasView,data,{projectId,runId,variantId,revision});
  } else if (canvasView.loading) return;
  else if (!storyboardCanvas && requestedId && requestedId !== canvasView.shotId && data.shotPlan.some(s => s.shotId === requestedId)) {
    canvasView.shotId = requestedId;
    canvasView.materialId = null;
    canvasView.deselected = false;
    canvasView.x = null;
  }
  disposeCanvasBilling();
  storyboardCanvas?.dispose();
  const formatCanvasVideoModel = (video, result) => {
    const provider = String(video?.provider || result?.provider || "").trim();
    const model = String(video?.model || result?.model || "").trim();
    if (!provider && !model) return "";
    if (provider === "LocalUpscale") return model || "本地超清";
    if (["LibTV", "Lovart", "Dreamina"].includes(provider)) {
      const friendly = canvasModelName("shotVideo", provider, model);
      const label = provider === "Dreamina" ? "即梦官网" : provider;
      return friendly ? `${label} · ${friendly}` : label;
    }
    return shotVideoResultLabel({ provider, model }, { provider, model });
  };
  elements.canvasHost.innerHTML = storyboardCanvasHtml(data, canvasView.shotId, shotVideoStateItem, escape, {
    getReadiness: id => canvasShotReadiness(data, variantId, id),
    getHistory: shotVideoHistoryFor,
    formatVideoModel: formatCanvasVideoModel
  });
  const root = elements.canvasHost.querySelector(".sc-board");
  if (!root) return;
  if (entering) root.querySelector("h1").focus({ preventScroll: true });
  root.querySelector("[data-sc-editor]").append(elements.shotVideoModal);
  const materialView = canvasView;
  const imageTools = canvasImageTools(data,variantId);
  storyboardCanvas = mountStoryboardCanvas(root, { plan: data, view: canvasView, getItem: shotVideoStateItem,
    getReadiness: id => canvasShotReadiness(data, variantId, id),
    getPromptActivity: id => canvasPromptActivity(variantId, id),
    cancelShotVideo: id => cancelShotVideoTaskForCanvas(variantId, id),
    changed:markCanvasChanged,
    escape, renderResult: renderShotVideoResult, use: selectShotVideoCandidate,
    restore: restoreShotVideoVersion, getHistory: shotVideoHistoryFor,
    formatVideoModel: formatCanvasVideoModel,
    requestPreview: id => {
      const settingTags = [shotVideoSetting().model || shotVideoProviderLabel(), canvasVideoRatio(data),
        shotVideoResolutionState().selected, formatShotDurationSeconds(shotFrameContext(id)?.shot),
        elements.shotVideoCount.value + " 条"].filter(Boolean);
      const descriptors = allReferenceAssetDescriptors(id);
      let videoNumber = 0, audioNumber = 0;
      return {
        settings: settingTags.join(" · "),
        settingTags,
        assets: descriptors.map(asset => asset.imageRole
          ? [promptImageRoles[asset.imageRole], asset.subjectName, asset.name].filter(Boolean).join(" · ") : asset.name),
        assetItems: descriptors.map(asset => {
          const isAudio = asset.mediaType === "audio";
          const audioIdx = isAudio ? ++audioNumber : 0;
          const roleLabel = asset.mediaType === "video" ? `视频${++videoNumber}` : isAudio
            ? (asset.source === "dialogue_drive_audio"
              ? "对白驱动"
              : (asset.source === "character_audio_reference" || asset.audioRole === "character" || asset.slotType === "角色音色")
                ? `音色${audioIdx}`
                : `音频${audioIdx}`)
            : (asset.imageRole ? (promptImageRoles[asset.imageRole] || "参考图").replace(/参考$/u, "") : "素材");
          const roleKind = isAudio ? "audio" : (asset.imageRole === "scene" || asset.imageRole === "location" ? "scene" : asset.imageRole === "tail_frame" ? "frame" : "character");
          const subjectName = String(asset.subjectName || asset.sourceCharacterName || asset.slotName || asset.name || "参考素材").trim();
          const fileName = String(asset.name || "").trim();
          return {
            roleLabel,
            roleKind,
            subjectName,
            fileName: fileName && fileName !== subjectName ? fileName : "",
            mediaType: asset.mediaType || "image",
            previewUrl: asset.mediaType === "video" ? asset.poster?.dataUrl : !isAudio && asset.dataUrl ? asset.dataUrl : "",
            durationSeconds: Number(asset.durationSeconds) || 0
          };
        }),
        prompt: currentShotInputPrompt()
      };
    },
    materialTools: {
      removeSubtitles: options => canvasRequest("timeline/remove-subtitles",{
        projectId:state.production.projectId,runId:materialView.runId,variantId,
        revision:state.production.artifacts[animationPlanArtifactId(variantId)]?.revision,...options
      }),
      upscaleVideo: options => canvasRequest("timeline/upscale-video",{
        projectId:state.production.projectId,runId:materialView.runId,variantId,
        revision:state.production.artifacts[animationPlanArtifactId(variantId)]?.revision,...options
      }),
      startUpscaleVideo: options => canvasRequest("timeline/upscale-start",{
        projectId:state.production.projectId,runId:materialView.runId,variantId,
        revision:state.production.artifacts[animationPlanArtifactId(variantId)]?.revision,...options
      }),
      upscaleStatus: (options = {}) => canvasRequest("timeline/upscale-status",{
        projectId:state.production.projectId,runId:materialView.runId,variantId,...options
      }),
      cancelUpscaleVideo: options => canvasRequest("timeline/upscale-cancel",{
        projectId:state.production.projectId,runId:materialView.runId,variantId,...options
      }),
      dismissUpscaleVideo: options => canvasRequest("timeline/upscale-dismiss",{
        projectId:state.production.projectId,runId:materialView.runId,variantId,...options
      }),
      adoptUpscaledVideo: options => adoptUpscaledShotVideoForCanvas(variantId, options),
      onUpscaleNotice: ({ shotId, tone, message }) => {
        if (!message) return;
        ensureCanvasToasts().show({ key: `shot-video-upscale:${shotId || "current"}`, tone: tone || "ready", message });
      },
      locked: target => (target && typeof target === "object"
        ? isMaterialNodeLocked(target, variantId)
        : target ? isShotVideoRunning(target, variantId) : false),
      shotLocked: id => isShotVideoRunning(id, variantId),
      nodeLocked: node => isMaterialNodeLocked(node, variantId),
      nodeInputs: id => shotNodeInputs(materialView.nodes,id),
      referenceVideos: (uploads, connected) => uniqueReferenceAssets([...uploads.filter(a => a.mediaType === "video"), ...connected]),
      referenceAudios: (targetShotId) => {
        const allAudios = allReferenceAssetDescriptors(targetShotId).filter(a => a.mediaType === "audio" && a.dataUrl);
        const result = [];
        allAudios.forEach((asset, idx) => {
          if (!isUserReferenceAudioAsset(asset)) return;
          result.push({ ...asset, audioIndex: idx + 1 });
        });
        return result;
      },
      removeVideo: removeShotVideoReferenceAsset,
      videoOrderChanged: id => ensureCanvasToasts().show({
        key:"video-order:" + id, tone:"warn", message:`${id} · 参考视频已变动，请核对提示词中的 @视频 编号。`
      }),
      audioOrderChanged: id => ensureCanvasToasts().show({
        key:"audio-order:" + id, tone:"warn", message:`${id} · 参考音频顺序已变动，请核对提示词中的 @音频 编号或重新起草。`
      }),
      inputsChanged: kind => {
        if (canvasView !== materialView || !storyboardCanvas) return;
        if (kind === "text") return canvasPromptEdited();
        markCanvasChanged();
        if (kind !== "task") void updateShotVideoGeneratorPreview({ preservePrompt:true });
      },
      slotsAutoFilled(filled, options = {}) {
        const toast = formatSlotSyncToast(filled, options);
        if (toast) ensureCanvasToasts().show(toast);
      },
      basePrompt: {
        running: id => {
          if (isActiveTask(taskForUi({kinds:["shotVideoPrompt"],artifactId:storyboardPromptArtifactId(variantId,id)}))) return true;
          const context = storyboardPromptRequests.size && shotFrameContext(id);
          return context && storyboardPromptRequests.has(currentStoryboardPromptKey(context));
        },
        read: id => state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === id ? elements.shotVideoPromptPreview.value : undefined,
        write: text => { elements.shotVideoPromptPreview.value = text; },
        draft: async (targetShotId = state.shotVideoGeneration.shotId) => {
          if (oneSentenceEditBlocksShot(targetShotId)) throw new Error("请先处理这一镜的提示词修改稿。");
          const context = shotFrameContext(targetShotId);
          if (!context) throw new Error("没有找到对应镜头。");
          const promptKey = currentStoryboardPromptKey(context);
          const result = await requestStoryboardShotPrompt(context, true);
          const text = String(result?.videoPrompt || "");
          if (state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === targetShotId) {
            elements.shotVideoPromptPreview.value = text;
            state.shotVideoGeneration.promptKey = promptKey;
            syncCanvasGenerateButton();
          } else {
            const existing = canvasDrafts.get(promptKey) || {
              shotId: targetShotId, count: 1, resolutions: {}, referenceAssets: [],
              dialogueDriveAudio: null, ttsLineOverrides: {}
            };
            canvasDrafts.set(promptKey, { ...existing, text, signedText: text });
          }
          markCanvasChanged();
          return text;
        }
      },
      readImage: async file => {
        if (!["image/jpeg","image/png","image/webp"].includes(file.type)) throw new Error("请选择 PNG、JPEG 或 WebP 图片。");
        const asset = {id:"canvas-image",name:file.name,mediaType:"image",sizeBytes:file.size,source:"upload",durationSeconds:0};
        const issue = validateAllReferenceAssetDescriptors([asset]);
        if (issue) throw new Error(issue);
        const dataUrl = await readFileAsDataUrl(file);
        const {width, height} = await loadCanvasImage(dataUrl).catch(() => {
          throw Error(`无法读取 ${file.name}，请检查图片是否完整。`);
        });
        return {...asset, dataUrl, width, height};
      },
      readVideo: readCanvasReferenceVideo,
      readAudio: readCanvasReferenceAudio,
      checkPastedReferences(shotId, assets) {
        const media = assets.filter(a => a.mediaType !== "text");
        if (!media.length) return;
        const existing = allReferenceAssetDescriptors(shotId);
        checkNewReferenceVideos(existing.filter(a => a.mediaType === "video"), media.filter(a => a.mediaType === "video"));
        checkNewReferenceAudios(existing.filter(a => a.mediaType === "audio"), media.filter(a => a.mediaType === "audio"));
        const issue = validateAllReferenceAssetDescriptors([...existing, ...media]);
        if (issue) throw Error(issue);
      },
      imageTools
    },
    dropVideoFiles: files => addShotVideoReferenceFiles(files),
    reportVideoDropError: message => setShotVideoStatus(message, "error"),
    recoverShotVideo: (id, taskId, provider) => recoverShotVideoForCanvas(variantId, id, taskId, provider),
    timelineEditor: {
      context: () => ({
        projectId: state.production.projectId,
        runId: state.production.runId,
        variantId,
        revision: state.production.artifacts[animationPlanArtifactId(variantId)]?.revision || ""
      }),
      getAdoptedShots: () => data.shotPlan.map((shot) => {
        const current = selectedShotVideoCandidate(shotVideoStateItem(shot.shotId));
        return current?.outputUrl
          ? { shotId: shot.shotId, url: current.outputUrl, durationSeconds: shot.durationSeconds || 5 }
          : null;
      }).filter(Boolean)
    },
    select: (id, locate) => openShotVideoGenerator(id, { passive: true, locate }),
    getOverrides: id => {
      if (state.shotVideoGeneration.shotId === id) return state.shotVideoGeneration.referenceAssets;
      const context = shotFrameContext(id);
      return context && planProductionContext(state.production,animationPlanArtifactId(variantId))
        ? canvasDrafts.get(currentStoryboardPromptKey(context))?.referenceAssets || [] : [];
    },
    reference: (ref, action, file) => {
      const targetShotId = canvasView?.shotId || state.shotVideoGeneration.shotId;
      if (isShotVideoRunning(targetShotId, variantId)) {
        return setShotVideoStatus("镜头正在生成，完成后可调整参考图。", "active", { shotId: targetShotId });
      }
      if (action === "local") return addShotVideoReferenceFiles([file], ref);
      if (action === "library-audio") return void pickShotVideoAudioFromLibrary({ preferredCharacter: ref.name });
      if (action === "reset") {
        const node = materialView.nodes.get(ref.override.id);
        if (node) {setNodeImage(node,null); markCanvasChanged(); return updateShotVideoGeneratorPreview({ preservePrompt:true });}
        return removeShotVideoReferenceAsset(ref.override.id);
      }
      if (ref.type === "场景") return action === "upload" ? uploadLocationReferenceImage(ref.name, file) : openLocationImageGenerator(ref.name);
      if (action === "upload") return refineCharacterReferenceWithImage(ref.index, file);
      state.characterImageGeneration.selectedIndex = ref.index;
      openCharacterImageGenerator();
    }
  });
  mountCanvasBilling(root, imageTools);
  storyboardCanvas.refreshJobs();
  paintCanvasSave(materialView);
  root.querySelector("[data-sc-retry]").onclick = () => {
    if (materialView.saveState === "版本冲突") {
      // Discard only when the user chooses the server version.
      if (window.confirm("重新打开会使用项目中已保存的版本，放弃本页冲突的修改。")) {
        pendingCanvasWriters.delete(canvasView.writer);
        canvasView.writer = null;
        location.reload();
      }
    } else materialView.writer?.flush();
  };
  root.addEventListener("click", event => {
    if (event.target.closest("[data-new-material]")) markCanvasChanged();
  });
  root.addEventListener("input", event => {
    if (event.target.matches("[data-material-image-prompt]")) markCanvasChanged();
  });
  root.addEventListener("change", event => {
    if (event.target.matches("[data-material-subject]")) markCanvasChanged();
  });
  if (!state.shotVideoGeneration.open || state.shotVideoGeneration.shotId !== canvasView.shotId) {
    void openShotVideoGenerator(canvasView.shotId, { passive: true, locate: false, preserveSelection: true });
  }
  storyboardCanvas.syncEmptySlots();
  if (history.state?.focusCanvasShot && canvasView.writer) {
    history.replaceState({...history.state,focusCanvasShot:null,shotId:canvasView.shotId},"",canvasView.href);
    markCanvasChanged();
  }
}

function paintCanvasCreditButton(button, result, label) {
  if (!button) return;
  const control = button.parentElement;
  const amount = button.querySelector(".sc-credit-price");
  const tip = control.querySelector(".sc-credit-tip");
  const quoted = Number.isFinite(result?.cost);
  amount.hidden = !quoted;
  amount.textContent = quoted ? String(result.cost) : "";
  button.setAttribute("aria-label", quoted ? label + "，预计 " + result.cost + " 积分" : label);
  const validationBlock = button === elements.confirmGenerateShotVideo
    && canvasView?.referenceValidation
    && canvasView.referenceValidation.status !== "missing_visual_reference"
    && !canvasView.referenceValidation.ok
    ? canvasView.referenceValidation.message
    : "";
  tip.textContent = result?.error || (result?.pending ? "正在查询报价" : quoted && !result.allowed ? "积分不足" : validationBlock || result?.note || "");
  if (tip.textContent && button.disabled) {
    control.tabIndex = 0;
    control.setAttribute("role", "group");
    control.setAttribute("aria-label", button.getAttribute("aria-label"));
    control.setAttribute("aria-describedby", tip.id);
  } else {
    for (const attribute of ["tabindex", "role", "aria-label", "aria-describedby"]) control.removeAttribute(attribute);
  }
}

function usesVideoQuote(setting) {
  return setting.provider === "LibTV" || (setting.provider === "Dreamina" && state.providers.Dreamina?.mode === "direct");
}

function mountCanvasBilling(root, imageTools) {
  const badge = root.querySelector("[data-sc-credits]");
  const inputs = () => {
    const account = state.providers?.LibTV?.billingAccount;
    const video = shotVideoSetting(), image = imageGenerationSetting();
    if (!account && !usesVideoQuote(video) && image.provider !== "LibTV") return null;
    const node = canvasView?.nodes?.get(canvasView.materialId);
    let spec = null;
    if (!canvasView.deselected && node?.type === "image") spec = imageTools.billingSpec(node);
    else if (!canvasView.deselected && !node && usesVideoQuote(video)) {
      const id = canvasView.shotId, context = shotFrameContext(id);
      if (context && state.shotVideoGeneration.shotId === id) {
        const assets = allReferenceAssetDescriptors(id);
        const resolution = shotVideoResolutionState();
        spec = {type:"video",model:video.model,ratio:canvasVideoRatio(context.plan),
          resolution:resolution.explicit ? resolution.selected : "",duration:context.shot.durationSeconds,
          count:Number(elements.shotVideoCount.value) || 1,reference:assets.length > 0,
          imageCount:referenceAssetCounts(assets).image,
          videoDurations:assets.filter(a=>a.mediaType==="video").map(a=>a.durationSeconds),
          audioDurations:assets.filter(a=>a.mediaType==="audio").map(a=>a.durationSeconds)};
      }
    }
    if (spec?.type === "video" && video.provider === "Dreamina") {
      return {account:{provider:"Dreamina",direct:true,version:state.providers.Dreamina.version},spec,selection:canvasView.shotId};
    }
    if (!account && !spec) return null;
    return {account,spec,selection:canvasView.materialId || canvasView.shotId};
  };
  const billing = canvasCreditCheck(inputs,(result,input) => {
    canvasAccount?.libCredits(result, input?.account);
    if (input?.spec?.type === "video") syncCanvasGenerateButton();
    const imageButton = root.querySelector("[data-material-generate]");
    const imageBusy = !!root.querySelector(".sc-material-editor")?.dataset.activity;
    const activeMatNode = canvasView?.nodes?.get(canvasView.materialId);
    const activeShotBusy = isShotVideoRunning(canvasView?.shotId || state.shotVideoGeneration.shotId, canvasView?.variantId);
    if (imageButton && input?.spec?.type === "image") imageButton.disabled = !result?.allowed || isMaterialNodeLocked(activeMatNode, canvasView?.variantId) || imageBusy;
    const videoQuote = input?.spec?.type === "video" && !activeShotBusy ? result : null;
    const note = videoQuote && input.account?.provider === "Dreamina"
      ? (input.spec.videoDurations.length ? "已计入输出与参考视频总时长，实际扣分以即梦为准。" : "预计生成 " + input.spec.count + " 条的总积分，实际扣分以即梦为准。")
      : "";
    paintCanvasCreditButton(elements.confirmGenerateShotVideo, note ? {...videoQuote,note} : videoQuote, canvasGenerateShotVideoLabel());
    paintCanvasCreditButton(imageButton, input?.spec?.type === "image" && !imageBusy ? result : null, "生成图片");
  });
  canvasBilling = billing;
  let catalogVersion;
  canvasAccount = mountCanvasAccount(badge, {
    runId: () => state.production.runId,
    activeTasksCount(provider) {
      return Object.values(state.taskSnapshots || {}).filter(task => {
        if (!isActiveTask(task)) return false;
        const snap = task.modelSnapshot || {};
        return snap.shotVideo?.provider === provider || snap.imageGeneration?.provider === provider;
      }).length;
    },
    onCatalog(catalog, version, lovart, generationAuthorized, dreamina) {
      const prevDreaminaMode = state.providers.Dreamina?.mode || "";
      const prevVersion = catalogVersion;
      state.providers.Lovart = {...lovart, version, configured:!!(lovart?.connected && generationAuthorized), reachable:!!lovart?.connected, modelAvailable:!!lovart?.connected};
      state.providers.Dreamina = {...dreamina, version, configured:!!(dreamina?.connected && generationAuthorized), reachable:!!dreamina?.connected, modelAvailable:!!dreamina?.connected, maxImages:4, roleImageSize:"1728x2304"};
      if (catalogVersion && catalogVersion !== version) libTvResolutions.clear();
      catalogVersion = version;
      state.providers.LibTV = {...state.providers.LibTV, account:null, billingAccount:null, images:[], videos:[],
        ...catalog, configured:catalog.connected, reachable:catalog.connected, modelAvailable:catalog.connected};
      if ((prevDreaminaMode !== (dreamina?.mode || "") || prevVersion !== version) && state.shotVideoGeneration.open && !state.shotVideoGeneration.running) {
        void updateShotVideoGeneratorPreview({ preservePrompt: true });
      }
    },
    refreshQuote: () => billing.refresh(true)
  });
  const refresh = () => { if (!document.hidden) void canvasAccount?.refresh(); };
  window.addEventListener("focus",refresh);
  document.addEventListener("visibilitychange",refresh);
  const interval = window.setInterval(refresh,60000);
  disposeCanvasBilling = () => {
    canvasAccount.dispose(); canvasAccount = null;
    billing.dispose(); canvasBilling = null;
    window.clearInterval(interval);
    window.removeEventListener("focus",refresh);
    document.removeEventListener("visibilitychange",refresh);
    paintCanvasCreditButton(elements.confirmGenerateShotVideo, null, "生成当前镜头的视频");
    disposeCanvasBilling = () => {};
  };
  void canvasAccount.refresh();
}

function canvasImageTools(plan, variantId) {
  const choices = [
    ...plan.characterReferencePrompts.map((r,index) => ({ type:"角色", index, name:r.characterName, image:r.referenceImageDataUrl })),
    ...locationImageContext().choices.map(({location,index}) => ({type:"场景",index,name:location.name,
      image:planLocationReferences(plan).find(r=>r.locationName === location.name)?.referenceImageDataUrl}))
  ];
  const libTvSizes = new Map();
  function resolveCanvasNodeSubject(node) {
    if (node?.slot) return node.slot;
    if (node?.choice === "shot" || (node?.choice === undefined && plan.shotPlan.some(s => s.shotId === node?.home))) {
      return { type: "镜头", shotId: node.home, name: node.home };
    }
    return choices[node?.choice || 0] || null;
  }
  function nodeHasUpstreamImage(node) {
    const map = canvasView?.nodes;
    if (!map || !node || node.removed || node.type !== "image") return false;
    for (const peer of map.values()) {
      if (peer.removed || peer.type !== "image" || peer.id === node.id) continue;
      if (peer.imageTargets?.has(node.id)) return true;
    }
    return false;
  }
  function nodeUsesReferenceImage(node, ref = resolveCanvasNodeSubject(node)) {
    if (nodeHasUpstreamImage(node)) return true;
    return ref?.type === "角色" && Boolean(node?.asset?.dataUrl || node?.slotImage);
  }
  function parameters(node, load = false, meta = null) {
    const ref = meta?.subject || resolveCanvasNodeSubject(node);
    const { provider, model } = imageGenerationSetting();
    const defaults = state.providers?.[provider] || {};
    const framed = ref?.type === "场景" || ref?.type === "镜头";
    const pixels = framed
      ? (locationImageSize(plan.productionStrategy?.targetAspectRatio) || "2560x1440")
      : defaults.roleImageSize || "1728x2304";
    const settings = node.imageParameters || {};
    const baseRatio = geminiImageAspectRatioFromSize(pixels);
    const ratio = isMediaOutputAspectRatio(settings.ratio) ? settings.ratio : baseRatio;
    const reference = meta && typeof meta.hasReferenceImage === "boolean"
      ? meta.hasReferenceImage
      : nodeUsesReferenceImage(node, ref);
    const key = new URLSearchParams({model, reference:reference ? "1" : "0"}).toString();
    if (provider === "LibTV" && (load || settings.ratio || settings.size) && !libTvSizes.has(key)) {
      libTvSizes.set(key, {pending:true});
      void fetch("/api/libtv/image-formats?" + key).then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error?.message || data.error || "读取模型参数失败");
        libTvSizes.set(key, {formats:data});
      }).catch(error => libTvSizes.set(key, {error:error.message})).finally(() => storyboardCanvas?.refreshImageParameters());
    }
    const catalog = libTvSizes.get(key);
    const ratios = provider === "GeminiImage" ? GEMINI_IMAGE_SUPPORTED_ASPECT_RATIOS : provider === "Dreamina" ? DREAMINA_SUPPORTED_ASPECT_RATIOS : CANVAS_IMAGE_RATIOS;
    const platform = canvasFormatOptions(ratios, catalog?.formats, ratio);
    const supported = provider === "LibTV" && !catalog?.formats || platform.supported;
    const sizes = provider === "LocalFlux" ? [] : provider === "Jimeng" ? ["2K","3K"] : provider === "Dreamina" ? canvasDreaminaImageSizes(model) : provider === "GeminiImage" ? canvasGeminiImageSizes(model) : platform.sizes;
    const defaultSize = provider === "LocalFlux" ? (platform.supported ? localFluxDimensions(ratio).join("×") : "不支持") : provider === "Jimeng" ? (settings.ratio || pixels === jimengCanvasDimensions(ratio,"2K") ? "2K" : pixels) : provider === "Dreamina" ? "2K" : (provider === "GeminiImage" && sizes.length ? defaults.imageSize : "") || "模型默认";
    const size = settings.model === provider + "/" + model && settings.size && settings.size !== defaultSize &&
      (sizes.includes(settings.size) || (provider === "LibTV" && !catalog?.formats)) ? settings.size : "";
    const sizeChoices = sizes.map(value => ({value:value === defaultSize ? "" : value, label:value}));
    if (!sizes.includes(defaultSize)) sizeChoices.unshift({value:"",label:defaultSize,disabled:!sizes.length});
    const max = Math.min(4, defaults.maxImages || 4);
    const count = Math.min(max, Math.max(1, Number(settings.count) || 1));
    const groups = [
      {key:"ratio", label:"画幅", value:ratio, choices:platform.ratios.map(value => ({value,label:value})), note:supported ? "" : "当前模型或模式不支持此画幅，请调整画幅或模型。"},
      {key:"resolution", label:"分辨率", value:size, choices:sizeChoices, note:catalog?.pending ? "正在读取模型参数…" : catalog?.error || ""},
      {key:"count",label:"生成数量",value:String(count),choices:Array.from({length:max},(_,i) => ({value:String(i+1),label:(i+1)+" 张"}))}
    ];
    return {groups, summary:[ratio,size || defaultSize,count+" 张"], supported, count, size, outputAspectRatio:settings.ratio ? ratio : undefined, model:provider + "/" + model};
  }
  async function imageResult(task) {
    const productionContext = currentPlanProductionContext(variantId);
    if (task.status !== "completed") throw new Error(taskErrorMessage(task,"图片生成未完成。"));
    const images = task.progress?.results?.filter(row => row.status !== "error" && row.url);
    if (!images?.length) throw new Error(task.progress?.results?.[0]?.error || "没有收到可用的图片。");
    const candidates = await Promise.all(images.map(async image => ({
      source:"upload",mediaType:"image",name:image.filename || "参考图",dataUrl:await urlToDataUrl(image.url)
    })));
    assertPlanProductionContextCurrent(productionContext);
    if (task.kind === "canvasPanorama") return [await panoramaAsset(candidates[0])];
    return candidates;
  }
  return {
    choices,
    supportsShotSubject: true,
    viewAspectRatio: () => canvasVideoRatio(plan),
    loadCameraSource(node, url) {
      const target = `canvasPanorama:${variantId}:${node.id}`;
      const task = latestTaskForTarget(state.taskSnapshots, {kinds:["canvasPanorama"],artifactId:target});
      const revision = state.production.artifacts[animationPlanArtifactId(variantId)]?.revision;
      const matchesPlan = task?.status === "completed" && task.frozenDependencies?.some(dep =>
        dep.artifactId === animationPlanArtifactId(variantId) && dep.revision === revision);
      const original = matchesPlan && task.progress?.results?.find(row => row.status !== "error" && row.url);
      return cameraSource(url,node.asset,original?.url);
    },
    async chooseCameras(source,shotId,requests,sheets) {
      const scope=currentPlanProductionContext(variantId);
      const url=source.asset?.dataUrl || source.slotImage;
      const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(url));
      const sourceKey=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
      await canvasView.writer?.flush();
      const result=await canvasRequest("choose-cameras",withModelOverrides({projectId:scope.projectId,runId:scope.runId,
        variantId,revision:scope.planRevision,nodeId:source.id,shotId,sourceKey,requests,sheets,sourceKind:source.asset?.projection === "equirectangular" ? "panorama" : "image"}));
      assertPlanProductionContextCurrent(scope);
      return result;
    },
    async adaptPrompt(node, { subject, sourceNode, imageUrl, referenceMode, count }) {
      const scope = currentPlanProductionContext(variantId);
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(imageUrl));
      const sourceKey = Array.from(new Uint8Array(hash), v => v.toString(16).padStart(2, "0")).join("");
      await canvasView.writer?.flush();
      const result = await canvasRequest("adapt-image-prompt", withModelOverrides({
        projectId: scope.projectId,
        runId: scope.runId,
        variantId,
        revision: scope.planRevision,
        targetNodeId: node.id,
        sourceNodeId: sourceNode.id,
        sourceKey,
        subjectType: subject.type,
        subjectName: subject.name || "",
        ...(subject.type === "角色" && Number.isInteger(subject.index) ? { roleIndex: subject.index } : {}),
        shotId: subject.shotId || node.home,
        referenceMode,
        count
      }));
      assertPlanProductionContextCurrent(scope);
      return result.prompt;
    },
    redrawModel:imageGenerationSetting,
    async redrawCamera({nodeId, shotId, asset, requirement, ratio, setting}) {
      const scope = currentPlanProductionContext(variantId);
      const {task} = await createDurableTask("canvasCameraImage", {variantId, nodeId, shotId,
        startSeconds:asset.cameraBeat.startSeconds, referenceImageDataUrl:asset.dataUrl, outputAspectRatio:ratio,
        requirement, productionContext:scope, modelOverrides:{imageGeneration:setting}});
      const done = await waitForDurableTask(task);
      assertPlanProductionContextCurrent(scope);
      const [image] = await imageResult(done);
      const name = asset.name.replace(/\.png$/u, "") + " · 重绘." + (image.dataUrl.startsWith("data:image/jpeg;") ? "jpg" : image.dataUrl.startsWith("data:image/webp;") ? "webp" : "png");
      const {width,height} = await loadCanvasImage(image.dataUrl);
      const padding = image.dataUrl.endsWith("==") ? 2 : image.dataUrl.endsWith("=") ? 1 : 0;
      const sizeBytes = (image.dataUrl.length-image.dataUrl.indexOf(",")-1)*.75-padding;
      return {...asset, dataUrl:image.dataUrl, width, height, sizeBytes, name};
    },
    panoramaModel:imageGenerationSetting,
    async redrawQuote(setting,ratio,count) {
      const quote=await queryLibTvCredits(state.providers?.LibTV?.billingAccount,
        {type:"image",model:setting.model,ratio,count,resolution:"",reference:true});
      const decision=creditDecision(quote,true);
      if (!decision.allowed) throw Error(decision.error || "机位重绘的积分不足。");
      return decision.cost;
    },
    async panoramaQuote(setting) {
      if (setting.provider !== "LibTV") return null;
      const quote=await queryLibTvCredits(state.providers?.LibTV?.billingAccount,
        {type:"image",model:setting.model,ratio:"16:9",count:1,resolution:"",reference:true});
      const decision=creditDecision(quote,true);
      if (!decision.allowed) throw Error(decision.error || "生成全景图的积分不足。");
      return decision.cost;
    },
    async generatePanorama(url,node,setting) {
      const scope = currentPlanProductionContext(variantId);
      const referenceImageDataUrl = url.startsWith("data:") ? url : await urlToDataUrl(url);
      assertPlanProductionContextCurrent(scope);
      const {task} = await createDurableTask("canvasPanorama",{variantId,nodeId:node.id,
        productionContext:scope,referenceImageDataUrl,modelOverrides:{imageGeneration:setting}});
      node.imageTaskId=task.taskId;
      markCanvasChanged();
      const done=await waitForDurableTask(task);
      assertPlanProductionContextCurrent(scope);
      return imageResult(done);
    },
    result:imageResult, parameters,
    refreshCredits: () => { if (canvasBilling) void canvasBilling.refresh(); },
    billingSpec(node) {
      const { provider, model } = imageGenerationSetting();
      if (provider !== "LibTV") return null;
      const ref = resolveCanvasNodeSubject(node);
      const reference = nodeUsesReferenceImage(node, ref);
      const p = parameters(node, false, { subject: ref, hasReferenceImage: reference });
      return {type:"image",model,ratio:p.groups[0].value,resolution:p.size,count:p.count,reference};
    },
    task(node) {
      const panoramaTarget = `canvasPanorama:${variantId}:${node.id}`;
      const task = state.taskSnapshots[node.imageTaskId] || (node.custom && !node.asset && !node.error
        ? latestTaskForTarget(state.taskSnapshots,{kinds:["canvasPanorama"],artifactId:panoramaTarget}) : null);
      if (!task) return null;
      const planRevision = state.production.artifacts[animationPlanArtifactId(variantId)]?.revision;
      if (!task.frozenDependencies?.some(d => d.artifactId === animationPlanArtifactId(variantId) && d.revision === planRevision)) return null;
      if (task.kind === "canvasShotImage") {
        if (!task.targetArtifactIds?.some(id => id.startsWith(`canvasShotImage:${variantId}:`))) return null;
        return {task,active:isActiveTask(task)};
      }
      const ref = resolveCanvasNodeSubject(node);
      const subject = choices.find(r => r.type === ref?.type && r.name === ref.name);
      if (!subject && task.kind !== "canvasPanorama") return null;
      const target = task.kind === "canvasPanorama" ? panoramaTarget : `${subject.type === "角色" ? "characterImages" : "locationImages"}:${variantId}:${subject.index}`;
      if (!task.targetArtifactIds?.includes(target)) return null;
      return {task,active:isActiveTask(task)};
    },
    modelButtonContent: () => canvasModelButtonContent("imageGeneration", imageGenerationSetting()),
    chooseModel: (trigger, onSelect) => openCanvasMediaModels("imageGeneration", trigger, onSelect),
    async pickFromLibrary(node) {
      const ref = resolveCanvasNodeSubject(node);
      const preferredKind = ref?.type === "角色" ? "character" : ref?.type === "场景" ? "setting" : "";
      const matchName = ref?.type === "镜头" ? "" : (ref?.name || "");
      const picked = await pickImageFromSeriesLibrary({ matchName, preferredKind });
      if (!picked) return null;
      return {
        mediaType: "image",
        source: "upload",
        name: picked.imageName || `${picked.subject}-${picked.facet}.png`,
        dataUrl: picked.dataUrl
      };
    },
    prompt(ref, referenceImage, count = 1, referenceMode = "style") {
      if (ref?.type === "镜头") {
        const shot = plan.shotPlan.find(row => row.shotId === (ref.shotId || ref.name));
        return shot ? buildCanvasShotImagePrompt({
          plan,
          shot,
          count,
          withReferenceImage: Boolean(referenceImage),
          referenceMode: normalizeImageReferenceMode(referenceMode)
        }) : "";
      }
      if (ref?.type === "角色") return buildCharacterReferenceImagePrompt({
        characterReference: plan.characterReferencePrompts[ref.index], count,
        withReferenceImage: Boolean(referenceImage),
        referenceMode: referenceMode === "style" ? "style" : "content",
        artStyle: plan.productionStrategy.artStyle
      });
      const location = plan.visualDesign.locations.find(row=>row.name===ref?.name);
      return location ? buildLocationReferenceImagePrompt({
        location,
        characterNames:plan.productionStrategy.characterNames,
        props: plan.visualDesign?.props,
        artStyle:plan.productionStrategy.artStyle,
        count,
        withReferenceImage: Boolean(referenceImage),
        referenceMode: normalizeImageReferenceMode(referenceMode)
      }) : "";
    },
    async generate(ref, prompt, referenceImage, referenceName, node, onCreated, referenceMode = "style") {
      const { count, size, outputAspectRatio, supported } = parameters(node, false, {
        subject: ref,
        hasReferenceImage: Boolean(referenceImage)
      });
      if (!supported) throw new Error("当前模型或模式不支持此画幅，请调整画幅或模型。");
      const productionContext = currentPlanProductionContext(variantId);
      const isShot = ref?.type === "镜头";
      const subject = isShot ? null : choices.find(r=>r.type === ref.type && r.name === ref.name);
      if (!isShot && !subject) throw new Error("当前分镜中没有这个生图对象。");
      const role = ref?.type === "角色";
      const normalizedMode = normalizeImageReferenceMode(referenceMode);
      let kind;
      let input;
      if (isShot) {
        const targetShotId = ref.shotId || node.home;
        kind = "canvasShotImage";
        input = {
          variantId,
          shotId: targetShotId,
          nodeId: node.id,
          count,
          prompt,
          ...(referenceImage ? { referenceImageDataUrl: referenceImage, referenceMode: normalizedMode } : {}),
          productionContext
        };
      } else if (role) {
        kind = "characterReferenceImages";
        input = {
          ...characterImageTaskInput({
            variant: selectedVariant(),
            roleIndex: subject.index,
            item: plan.characterReferencePrompts[subject.index],
            count,
            prompt,
            productionContext,
            referenceImageDataUrl: referenceImage,
            referenceImageName: referenceName
          }),
          ...(referenceImage ? { referenceMode: referenceMode === "style" ? "style" : "content" } : {})
        };
      } else {
        kind = "locationReferenceImages";
        input = {
          variantId,
          locationIndex: subject.index,
          count,
          prompt,
          ...(referenceImage ? { referenceImageDataUrl: referenceImage, referenceMode: normalizedMode } : {}),
          productionContext
        };
      }
      if (size) input.imageSize = size;
      if (outputAspectRatio) input.outputAspectRatio = outputAspectRatio;
      if (imageGenerationSetting().provider === "LibTV") {
        await canvasBilling.verify(node.id, "image", count);
        assertPlanProductionContextCurrent(productionContext);
      }
      const created = await createDurableTask(kind, withModelOverrides(input));
      assertPlanProductionContextCurrent(productionContext);
      onCreated(created.task.taskId);
      const toastKey = "node-image:" + node.id;
      const displayLabel = isShot ? `${ref.shotId || node.home} 镜头画面` : ref.name;
      try {
        const task = await waitForDurableTask(created.task);
        assertPlanProductionContextCurrent(productionContext);
        const images = imageResult(task);
        ensureCanvasToasts().show({ key: toastKey, tone: "ready", message: `「${displayLabel}」图片已生成` });
        return images;
      } catch (error) {
        ensureCanvasToasts().show({ key: toastKey, tone: "error", message: `「${displayLabel}」${error?.message || "生图失败"}` });
        throw error;
      } finally {
        if (imageGenerationSetting().provider === "LibTV") void canvasBilling?.refresh(true);
      }
    }
  };
}

// 时长缺失是契约错误，不是可以静默补 4 秒的显示问题：如实显示缺失。
function formatShotDurationSeconds(shot) {
  const duration = Number(shot?.durationSeconds);
  return Number.isFinite(duration) && duration > 0 ? `${duration} 秒` : "时长缺失";
}

// 候选播放器的画幅跟随当前 Plan 的 targetAspectRatio：16:9 的成片不该被塞进 9:16 的黑框里。
// 只影响播放器外框尺寸，不改任何 Plan 字段。
function shotVideoAspectStyle(aspectRatio) {
  const [width,height] = (isMediaOutputAspectRatio(aspectRatio) ? aspectRatio : normalizeAnimationPlanAspectRatio(aspectRatio)).split(":").map(Number);
  return `--shot-video-aspect: ${width} / ${height}; --shot-video-card-max: ${width < height ? 170 : 280}px`;
}

function shotVideoPlayableCandidates(shotId) {
  const stateItem = shotVideoStateItem(shotId);
  if (!stateItem || stateItem.status === "running" || stateItem.status === "error") return [];
  const result = stateItem.result;
  const videos = Array.isArray(result?.videos) && result.videos.length ? result.videos : result?.outputUrl ? [result] : [];
  return videos.filter((video) => video?.outputUrl || video?.url);
}

function renderCharacterReferencePrompts(items = []) {
  const refineTask = taskForUi({ kinds: ["characterReferenceRefine"], artifactId: `animationPlan:${state.selectedVariantId}` });
  const refineView = isActiveTask(refineTask) ? taskUiView(refineTask) : null;
  return `<div class="character-reference-list">${items.map((item, index) => {
    const key = characterReferenceStatusKey(index);
    const status = state.characterReferenceStatuses[key];
    const hasReference = Boolean(item.referenceImageAdded || item.referenceImageDataUrl);
    // 缩略图直接用 Plan 里已有的参考图（只认 data:image/，那是「设为人物参考图」与精修写进去的唯一形状）。
    const imageUrl = typeof item.referenceImageDataUrl === "string" && item.referenceImageDataUrl.startsWith("data:image/") ? item.referenceImageDataUrl : "";
    const audioClips = characterReferenceAudioClips(item);
    const audioStatus = state.characterAudioStatuses[characterAudioStatusKey(index)];
    const statusText = refineView?.message || status?.message || (hasReference ? "点击或拖入图片可更换人物参考图" : "点击或拖入人物参考图");
    return `<div class="character-reference-card${hasReference ? " has-reference-image" : ""}" data-character-reference-card="${escape(index)}">
      <div class="character-reference-thumb">${imageUrl
        ? `<img src="${escape(imageUrl)}" alt="${escape(item.characterName)} 的人物参考图">`
        : `<span class="character-reference-thumb-empty">+<small>人物参考图</small></span>`}</div>
      <div class="character-reference-main">
        <div class="character-reference-title"><strong>${escape(item.characterName)}</strong>${item.storyRole ? `<span class="note">${escape(item.storyRole)}</span>` : ""}${hasReference && !imageUrl ? `<span class="reference-image-badge">已添加人物参考图</span>` : ""}</div>
        <p class="character-reference-appearance">${escape(item.appearancePrompt)}</p>
        <dl class="kv">
          <dt>一致性标签</dt><dd>${dotList(item.consistencyTags, escape) || "无"}</dd>
          <dt class="no">禁止变化</dt><dd>${dotList(item.forbiddenChanges, escape) || "无"}</dd>
          ${item.referenceImageNotes ? `<dt>参考图吸收</dt><dd>${escape(item.referenceImageNotes)}</dd>` : ""}
        </dl>
        <div class="character-reference-actions">
          <input class="hidden" type="file" accept="image/*" data-character-reference-input="${escape(index)}">
          <button class="character-reference-status ${escape(refineView ? "running" : status?.status || "idle")}" type="button" data-character-reference-upload="${escape(index)}"${refineView ? " disabled" : ""}>${escape(statusText)}</button>
          <button class="outline-button character-library-pick-button" type="button" data-character-reference-library="${escape(index)}"${refineView ? " disabled" : ""}>从资料库选图</button>
          <input class="hidden" type="file" accept=".mp3,.m4a,.wav,audio/mpeg,audio/mp4,audio/wav,audio/x-wav" multiple data-character-audio-input="${escape(index)}">
          <button class="character-audio-upload-button" type="button" data-character-audio-upload="${escape(index)}"${audioStatus?.status === "running" ? " disabled" : ""}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg>
            <span>${audioClips.length ? "添加音色/叫声" : "上传音色/叫声"}</span>
          </button>
          <button class="outline-button character-library-pick-button" type="button" data-character-audio-library="${escape(index)}"${audioStatus?.status === "running" ? " disabled" : ""}>从资料库选音色</button>
          ${audioStatus?.message ? `<span class="character-audio-status ${escape(audioStatus.status || "")}">${escape(audioStatus.message)}</span>` : ""}
        </div>
        ${renderCharacterReferenceAudioClips(audioClips, index)}
      </div>
    </div>`;
  }).join("") || "<p class=\"long-copy\">无角色参考提示词。</p>"}</div>`;
}

function renderCharacterReferenceAudioClips(clips, characterIndex) {
  if (!clips.length) return "";
  return `<div class="character-audio-clips" data-character-audio-clips>
    <span class="character-audio-heading">参考音色/叫声 · ${escape(clips.length)} 段</span>
    ${clips.map((clip) => `<div class="character-audio-clip">
      <div class="character-audio-clip-meta">
        <strong title="${escape(clip.fileName)}">${escape(clip.label)}</strong>
        <small>${escape(clip.durationSeconds.toFixed(2))} 秒</small>
      </div>
      <audio controls preload="metadata" src="${escape(clip.dataUrl)}" aria-label="试听 ${escape(clip.label)}"></audio>
      <button class="character-audio-remove-button" type="button" data-character-audio-index="${escape(characterIndex)}" data-character-audio-remove="${escape(clip.id)}" aria-label="删除 ${escape(clip.label)}" title="删除参考声音">×</button>
    </div>`).join("")}
  </div>`;
}

function openCharacterAudioInput(indexValue) {
  if (state.characterAudioStatuses[characterAudioStatusKey(indexValue)]?.status === "running") return;
  const input = [...elements.animationPlan.querySelectorAll("[data-character-audio-input]")]
    .find((item) => String(item.dataset.characterAudioInput) === String(indexValue));
  if (input) input.click();
}

async function prepareCharacterAudioAddition(file) {
  const mimeType = characterAudioMimeType(file);
  if (!mimeType) throw new Error(`${file.name} 不是支持的 MP3、M4A 或 WAV 音频。`);
  if (file.size > 8 * 1024 * 1024) throw new Error(`${file.name} 不能超过 8MB。`);
  const durationSeconds = await browserMediaDuration(file, "audio");
  const rawDataUrl = await readFileAsDataUrl(file);
  return {
    id: crypto.randomUUID(),
    label: characterAudioLabel(file.name),
    fileName: file.name,
    mimeType,
    dataUrl: normalizeAudioDataUrlMime(rawDataUrl, mimeType),
    sizeBytes: file.size,
    durationSeconds
  };
}

async function commitCharacterReferenceAudioClips(indexValue, additions, { emptyMessage = "所选参考声音已经上传过。" } = {}) {
  const workspaceEpoch = browserWorkspace.epoch;
  const index = Number(indexValue);
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const item = plan?.characterReferencePrompts?.[index];
  if (!variant || !plan || !item) return setAnimationStatus("没有找到对应角色参考项。", "error");
  const key = characterAudioStatusKey(index);
  state.characterAudioStatuses[key] = { status: "running", message: "正在保存参考声音…" };
  renderAnimationPlan(plan);

  try {
    const existingClips = characterReferenceAudioClips(item);
    const seenDataUrls = new Set();
    const clips = [...existingClips, ...additions].filter((clip) => {
      if (seenDataUrls.has(clip.dataUrl)) return false;
      seenDataUrls.add(clip.dataUrl);
      return true;
    });
    if (clips.length === existingClips.length) throw new Error(emptyMessage);
    const issue = validateCharacterReferenceAudioClips(clips);
    if (issue) throw new Error(issue);
    const updatedPlan = structuredClone(plan);
    updatedPlan.characterReferencePrompts[index].referenceAudioClips = clips;
    assertWorkspaceCurrent(workspaceEpoch);
    await commitProductionArtifact({
      artifactId: animationPlanArtifactId(variant.id),
      artifactType: "animationPlan",
      content: updatedPlan,
      dependencyRefs: currentPlanDependencyRefs(variant.id),
      createMediaNamespace: true
    });
    assertSelectedVariant(variant.id);
    state.animationPlans[variant.id] = updatedPlan;
    state.output.animationPlans = state.animationPlans;
    state.output.animationPlan = updatedPlan;
    state.characterAudioStatuses[key] = { status: "ready", message: `已保存 ${clips.length} 段参考声音` };
    renderAnimationPlan(updatedPlan);
    const maxShotAudios = resolveAllReferenceLimits(currentShotReferenceLimits()).maxAudios;
    const overloadedShotIds = (updatedPlan.shotPlan || [])
      .filter((shot) => shotRelatedCharacterAudioClips(shot, updatedPlan.characterReferencePrompts || []).length > maxShotAudios)
      .map((shot) => shot.shotId)
      .filter(Boolean);
    setAnimationStatus(
      overloadedShotIds.length
        ? `${item.characterName || "角色"} 的参考声音已保存，但镜头 ${overloadedShotIds.join("、")} 的说话人语音合计超过每镜 ${maxShotAudios} 段上限，这些镜头目前无法生成视频；请减少说话人的语音段数。`
        : `${item.characterName || "角色"} 的参考声音已保存；仅当该角色在镜头对白中明确发声时，生成该镜头视频才会使用。`,
      overloadedShotIds.length ? "warn" : "ready"
    );
    updateStoryExportActions();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.characterAudioStatuses[key] = { status: "error", message: error.message || "参考声音保存失败" };
    renderAnimationPlan(plan);
    setAnimationStatus(error.message || "参考声音保存失败。", "error");
  }
}

async function addCharacterReferenceAudioFiles(indexValue, files) {
  const workspaceEpoch = browserWorkspace.epoch;
  const index = Number(indexValue);
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const item = plan?.characterReferencePrompts?.[index];
  if (!variant || !plan || !item) return setAnimationStatus("没有找到对应角色参考项。", "error");
  const key = characterAudioStatusKey(index);
  state.characterAudioStatuses[key] = { status: "running", message: "正在保存参考声音…" };
  renderAnimationPlan(plan);

  try {
    const additions = [];
    for (const file of files) {
      additions.push(await prepareCharacterAudioAddition(file));
    }
    assertWorkspaceCurrent(workspaceEpoch);
    await commitCharacterReferenceAudioClips(indexValue, additions);
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.characterAudioStatuses[key] = { status: "error", message: error.message || "参考声音保存失败" };
    renderAnimationPlan(plan);
    setAnimationStatus(error.message || "参考声音保存失败。", "error");
  }
}

async function pickCharacterAudioFromLibrary(indexValue) {
  const workspaceEpoch = browserWorkspace.epoch;
  const index = Number(indexValue);
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const item = plan?.characterReferencePrompts?.[index];
  if (!variant || !plan || !item) return setAnimationStatus("没有找到对应角色参考项。", "error");
  const picked = await openLibraryAudioPicker({
    preferredSeries: planLibraryUi.series,
    matchNames: [item.characterName],
    primaryActionLabel: "采用此音色",
    title: `为「${item.characterName}」从资料库选参考音色`,
    subtitle: "选中后将写入当前分镜角色音色（全片说话镜头与语音克隆均生效）",
    fetcher: (...args) => fetch(...args)
  });
  if (!picked || !browserWorkspace.isCurrent(workspaceEpoch)) return;
  const clip = {
    id: crypto.randomUUID(),
    label: characterAudioLabel(picked.facet || picked.audioName || picked.subject),
    fileName: picked.audioName || `${picked.subject}-${picked.facet}.mp3`,
    mimeType: picked.audioMime || "audio/mpeg",
    dataUrl: picked.dataUrl,
    sizeBytes: Number(picked.audioSizeBytes) || Math.ceil((picked.dataUrl.length * 3) / 4),
    durationSeconds: Number(picked.audioDurationSeconds) || 3
  };
  await commitCharacterReferenceAudioClips(indexValue, [clip], { emptyMessage: "该参考音色已添加到当前角色。" });
}

async function removeCharacterReferenceAudio(indexValue, clipId) {
  const workspaceEpoch = browserWorkspace.epoch;
  const index = Number(indexValue);
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const item = plan?.characterReferencePrompts?.[index];
  if (!variant || !plan || !item) return setAnimationStatus("没有找到对应角色参考项。", "error");
  const key = characterAudioStatusKey(index);
  if (state.characterAudioStatuses[key]?.status === "running") return;
  const previousClips = characterReferenceAudioClips(item);
  const clips = previousClips.filter((clip) => String(clip.id) !== String(clipId));
  if (clips.length === previousClips.length) return;
  state.characterAudioStatuses[key] = { status: "running", message: "正在删除参考声音…" };
  renderAnimationPlan(plan);
  try {
    const updatedPlan = structuredClone(plan);
    if (clips.length) updatedPlan.characterReferencePrompts[index].referenceAudioClips = clips;
    else delete updatedPlan.characterReferencePrompts[index].referenceAudioClips;
    assertWorkspaceCurrent(workspaceEpoch);
    await commitProductionArtifact({
      artifactId: animationPlanArtifactId(variant.id),
      artifactType: "animationPlan",
      content: updatedPlan,
      dependencyRefs: currentPlanDependencyRefs(variant.id),
      createMediaNamespace: true
    });
    assertSelectedVariant(variant.id);
    state.animationPlans[variant.id] = updatedPlan;
    state.output.animationPlans = state.animationPlans;
    state.output.animationPlan = updatedPlan;
    state.characterAudioStatuses[key] = { status: "ready", message: clips.length ? `剩余 ${clips.length} 段参考声音` : "参考声音已删除" };
    renderAnimationPlan(updatedPlan);
    setAnimationStatus(`${item.characterName || "角色"} 的参考声音已更新。`, "ready");
    updateStoryExportActions();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.characterAudioStatuses[key] = { status: "error", message: error.message || "参考声音删除失败" };
    renderAnimationPlan(plan);
    setAnimationStatus(error.message || "参考声音删除失败。", "error");
  }
}

function characterAudioStatusKey(index) {
  const variant = selectedVariant();
  return `${variant?.id || "variant"}:${index}`;
}

function characterAudioMimeType(file) {
  const declared = String(file?.type || "").toLowerCase();
  if (["audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav"].includes(declared)) return declared;
  const extension = String(file?.name || "").toLowerCase().split(".").at(-1);
  return ({ mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav" })[extension] || "";
}

function characterAudioLabel(fileName) {
  return String(fileName || "参考声音").replace(/\.[^.]+$/u, "").trim().slice(0, 40) || "参考声音";
}

function normalizeAudioDataUrlMime(dataUrl, mimeType) {
  return String(dataUrl || "").replace(/^data:[^;,]*;/iu, `data:${mimeType};`);
}

function openCharacterReferenceInput(indexValue) {
  const key = characterReferenceStatusKey(indexValue);
  if (state.characterReferenceStatuses[key]?.status === "running") return;
  const input = [...elements.animationPlan.querySelectorAll("[data-character-reference-input]")]
    .find((item) => String(item.dataset.characterReferenceInput) === String(indexValue));
  if (input) input.click();
}

function handleCharacterReferenceDrag(event) {
  const card = event.target.closest("[data-character-reference-card]");
  if (!card || !hasImageTransfer(event)) return;
  event.preventDefault();
  card.classList.add("dragging");
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
}

function handleCharacterReferenceDragLeave(event) {
  const card = event.target.closest("[data-character-reference-card]");
  if (!card) return;
  const nextTarget = event.relatedTarget;
  if (nextTarget && card.contains(nextTarget)) return;
  card.classList.remove("dragging");
}

function handleCharacterReferenceDrop(event) {
  const card = event.target.closest("[data-character-reference-card]");
  if (!card) return;
  event.preventDefault();
  card.classList.remove("dragging");
  const file = [...(event.dataTransfer?.files || [])].find((item) => item.type.startsWith("image/"));
  if (file) refineCharacterReferenceWithImage(card.dataset.characterReferenceCard, file);
}

function hasImageTransfer(event) {
  const items = [...(event.dataTransfer?.items || [])];
  if (items.length) return items.some((item) => item.kind === "file" && item.type.startsWith("image/"));
  return [...(event.dataTransfer?.files || [])].some((item) => item.type.startsWith("image/"));
}

async function refineCharacterReferenceWithImage(indexValue, file) {
  const workspaceEpoch = browserWorkspace.epoch;
  const index = Number(indexValue);
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const item = plan?.characterReferencePrompts?.[index];
  if (!variant || !plan || !item) return setAnimationStatus("没有找到对应角色参考项。", "error");
  if (!file.type.startsWith("image/")) return setAnimationStatus("请选择人物图片文件。", "error");
  if (file.size > 8 * 1024 * 1024) return setAnimationStatus(`人物参考图不能超过 ${formatBytes(8 * 1024 * 1024)}。`, "error");

  const key = characterReferenceStatusKey(index);
  const planArtifactId = animationPlanArtifactId(variant.id);
  const setting = effectiveStageSetting("characterReference");
  state.characterReferenceStatuses[key] = { status: "running", message: setting?.provider && setting?.model
    ? `正在用 ${setting.provider} · ${setting.model} 分析人物参考图…` : "正在分析人物参考图…" };
  renderAnimationPlan(plan);
  setAnimationStatus(`正在分析 ${item.characterName || "角色"} 的人物参考图…`, "active");

  try {
    const imageDataUrl = await readFileAsDataUrl(file);
    const { referenceImageDataUrl: _referenceImageDataUrl, ...safeCharacterReference } = item;
    assertWorkspaceCurrent(workspaceEpoch);
    const created = await createDurableTask("characterReferenceRefine", withModelOverrides({
      variantId: variant.id,
      roleIndex: index,
      imageName: file.name,
      imageDataUrl,
      characterReference: safeCharacterReference,
      creatorProfile: profile(),
      ...videoUpstreamCopies(),
      visualGuardrails: state.output.visualGuardrails,
      ...candidateCopy(variant, "selectedVariant"),
      fullStory: currentFullStory(),
      animationPlan: {
        title: plan.title,
        productionStrategy: plan.productionStrategy
      }
    }));
    const task = await waitForDurableTask(created.task);
    const run = await reloadActiveProductionRun();
    const updatedPlan = run.latestArtifacts?.[planArtifactId]?.content;
    if (!updatedPlan) throw new Error("人物精修完成后没有找到 current Animation Plan。");
    const refineNotice = (task.notices || []).join("；");
    const updated = updatedPlan.characterReferencePrompts?.[index] || {};
    assertSelectedVariant(variant.id);
    state.animationPlans[variant.id] = updatedPlan;
    state.output.animationPlans = state.animationPlans;
    state.output.animationPlan = updatedPlan;
    state.characterReferenceStatuses[key] = refineNotice
      ? { status: "warn", message: refineNotice }
      : { status: "ready", message: "已更新人物描述" };
    renderAnimationPlan(updatedPlan);
    setAnimationStatus(`${updated.characterName || "角色"} 已添加人物参考图。`, refineNotice ? "warn" : "ready");
    updateStoryExportActions();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (String(selectedVariant()?.id || "") === String(variant.id)) {
      state.characterReferenceStatuses[key] = {
        status: isTaskCapacityError(error) ? "warn" : "error",
        message: isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "人物参考图分析失败"
      };
      renderAnimationPlan(plan);
    }
    setAnimationStatus(
      isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "人物参考图分析失败",
      isTaskCapacityError(error) ? "warn" : "error"
    );
  }
}

function characterReferenceStatusKey(index) {
  const variant = selectedVariant();
  return `${variant?.id || "variant"}:${index}`;
}

function openCharacterImageGenerator() {
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const items = plan?.characterReferencePrompts || [];
  if (!variant || !plan || !items.length) return setAnimationStatus("请先生成动画生产包，再生成角色参考图。", "error");
  state.characterImageGeneration.open = true;
  state.characterImageGeneration.selectedIndex = Math.min(state.characterImageGeneration.selectedIndex || 0, items.length - 1);
  state.characterImageGeneration.count = Number(elements.characterImageCount.value) || 1;
  const resultTarget = `${variant.id}:${state.characterImageGeneration.selectedIndex}`;
  const matchingTask = taskForUi({ kinds: ["characterReferenceImages"], artifactId: `characterImages:${resultTarget}` });
  state.characterImageGeneration.running = isActiveTask(matchingTask)
    || (state.characterImageGeneration.running && state.characterImageGeneration.resultsTarget === resultTarget);
  if (!state.characterImageGeneration.running && state.characterImageGeneration.resultsTarget !== resultTarget) {
    state.characterImageGeneration.results = [];
    state.characterImageGeneration.boundaryWarning = "";
  }
  elements.characterImageRole.innerHTML = items.map((item, index) => `<option value="${escape(index)}">${escape(item.characterName || `角色 ${index + 1}`)} · ${escape(item.storyRole || "角色参考")}</option>`).join("");
  elements.characterImageRole.value = String(state.characterImageGeneration.selectedIndex);
  elements.characterImageCount.value = String(state.characterImageGeneration.count);
  renderCharacterImageResults();
  const imageSetting = imageGenerationSetting();
  const imageConfigured = imageGenerationProviderConfigured(imageSetting.provider);
  updateImageGenerationProviderUi();
  setCharacterImageStatus(
    state.characterImageGeneration.running
      ? "已重新接管服务端角色参考图任务…"
      : state.characterImageGeneration.results.some((item) => item.status === "ready")
        ? "已恢复上次生成的角色参考图，可继续预览或设为人物参考图。"
        : imageConfigured ? "可以直接按文字设定生成，也可以先上传一张参考图片。" : imageGenerationMissingKeyHint(imageSetting.provider),
    state.characterImageGeneration.running
      ? "active"
      : state.characterImageGeneration.results.some((item) => item.status === "ready")
        ? "ready"
        : imageConfigured ? "" : "error"
  );
  renderCharacterImagePromptPreview();
  setCharacterImageRunning(state.characterImageGeneration.running);
  syncCharacterImageTaskStatus({ includeTerminal: true });
  elements.characterImageModal.classList.remove("hidden");
  elements.characterImageModal.setAttribute("aria-hidden", "false");
}

function closeCharacterImageGenerator() {
  if (state.characterImageGeneration.running) return setCharacterImageStatus("参考图仍在生成中，完成后再关闭。", "active");
  state.characterImageGeneration.open = false;
  elements.characterImageModal.classList.add("hidden");
  elements.characterImageModal.setAttribute("aria-hidden", "true");
}

async function setCharacterImageReferenceFile(file) {
  const workspaceEpoch = browserWorkspace.epoch;
  if (!file.type.startsWith("image/")) return setCharacterImageStatus("请选择图片文件。", "error");
  if (file.size > 30 * 1024 * 1024) return setCharacterImageStatus(`参考图片不能超过 ${formatBytes(30 * 1024 * 1024)}。`, "error");
  try {
    const dataUrl = await readFileAsDataUrl(file);
    assertWorkspaceCurrent(workspaceEpoch);
    state.characterImageGeneration.referenceImageDataUrl = dataUrl;
    state.characterImageGeneration.referenceImageName = file.name;
    elements.characterImagePreview.src = dataUrl;
    elements.characterImagePreviewWrap.classList.remove("hidden");
    elements.characterImageDropTitle.textContent = file.name;
    elements.characterImageDropHint.textContent = "已载入参考图。生成时会参考它，但会移除无关背景。";
    // 提示词第一行要随之变成「参考我上传的这张图片」：预览就是实际发送的。
    renderCharacterImagePromptPreview();
    setCharacterImageStatus("参考图片已载入。", "ready");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    setCharacterImageStatus(error.message || "参考图片读取失败。", "error");
  }
}

function renderCharacterImagePromptPreview() {
  const count = Number(elements.characterImageCount.value) || state.characterImageGeneration.count || 1;
  // 与服务端回退路径共用同一份模板：用户在这里看到并可编辑的，就是实际发送的。
  const plan = currentCharacterImagePlan();
  const prompt = buildCharacterReferenceImagePrompt({
    characterReference: currentCharacterImageReference() || {},
    count,
    // 上传是可选的：没上传时第一行不能说「参考我上传的这张图片」。
    withReferenceImage: Boolean(state.characterImageGeneration.referenceImageDataUrl),
    // 4.0 分镜签发的角色画风；没有就省略这一行。
    artStyle: plan?.productionStrategy?.artStyle || ""
  });
  // 没有可用提示词时只给占位提示，不把提示文字当成提示词值——否则它会被当成提示词发出去。
  elements.characterImagePromptPreview.placeholder = "当前角色没有可用的角色参考提示词。";
  elements.characterImagePromptPreview.value = prompt || "";
}

// 参考图是可选的：「移除参考图」、页面重置和导入测试包都走这里，界面回到「只按文字出图」。
function resetCharacterImageReference() {
  state.characterImageGeneration.referenceImageDataUrl = "";
  state.characterImageGeneration.referenceImageName = "";
  elements.characterImagePreview.removeAttribute("src");
  elements.characterImagePreviewWrap.classList.add("hidden");
  elements.characterImageInput.value = "";
  elements.characterImageDropTitle.textContent = "点击或拖入图片";
  elements.characterImageDropHint.textContent = "可以不上传，直接按文字设定出图；上传后当前生图模型会参考这张图，只生成干净背景下的角色全身图。";
}

function characterImageTaskInput({variant,roleIndex,item,count,prompt,productionContext,referenceImageDataUrl,referenceImageName}) {
  return {variantId:variant.id,roleIndex,count,prompt,
    ...(referenceImageDataUrl ? {referenceImageDataUrl,referenceImageName} : {}),
    characterReference:stripReferenceImageData(item),creatorProfile:profile(),...videoUpstreamCopies(),
    visualGuardrails:state.output.visualGuardrails,...candidateCopy(variant,"selectedVariant"),productionContext};
}

async function generateCharacterReferenceImages() {
  const workspaceEpoch = browserWorkspace.epoch;
  if (state.characterImageGeneration.running) return;
  const item = currentCharacterImageReference();
  if (!item) return setCharacterImageStatus("请选择要生成参考图的角色。", "error");
  const count = Math.max(1, Math.min(6, Number(elements.characterImageCount.value) || 1));
  const prompt = elements.characterImagePromptPreview.value.trim();
  if (!prompt) return setCharacterImageStatus("生成提示词不能为空。", "error");
  const variant = selectedVariant();
  if (!variant) return setCharacterImageStatus("当前没有选中的主题变体。", "error");
  const productionContext = currentPlanProductionContext(variant.id);
  const roleIndex = Number(elements.characterImageRole.value) || 0;
  const imageSetting = imageGenerationSetting();
  state.characterImageGeneration.running = true;
  state.characterImageGeneration.selectedIndex = roleIndex;
  state.characterImageGeneration.resultsTarget = `${variant.id}:${roleIndex}`;
  state.characterImageGeneration.count = count;
  state.characterImageGeneration.boundaryWarning = "";
  state.characterImageGeneration.results = Array.from({ length: count }, (_, index) => ({ status: "loading", imageIndex: index }));
  renderCharacterImageResults();
  setCharacterImageRunning(true);
  setCharacterImageStatus(`正在用 ${imageGenerationProviderShortLabel(imageSetting.provider)} ${modelPickerText(imageSetting.model)} 生成 ${count} 张参考图…`, "active");
  try {
    assertWorkspaceCurrent(workspaceEpoch);
    const created = await createDurableTask("characterReferenceImages", withModelOverrides(characterImageTaskInput({variant,roleIndex,item,count,prompt,productionContext,
      referenceImageDataUrl:state.characterImageGeneration.referenceImageDataUrl,
      referenceImageName:state.characterImageGeneration.referenceImageName})));
    const task = await waitForDurableTask(created.task, (current) => {
      assertPlanProductionContextCurrent(productionContext);
      applyCharacterImageTaskProgress(current);
    });
    assertPlanProductionContextCurrent(productionContext);
    applyCharacterImageTaskProgress(task);
    await reloadActiveProductionRun();
    const readyCount = Number(task.progress?.readyCount) || state.characterImageGeneration.results.filter((result) => result.status === "ready").length;
    const finalMessage = readyCount ? `已生成 ${readyCount} 张参考图，可选择一张设为人物参考图。` : "生成结束，但没有返回可用图片。";
    const finalWarning = (task.notices || []).join("；");
    setCharacterImageStatus(
      finalWarning ? `${finalMessage}${finalWarning}` : finalMessage,
      readyCount ? (finalWarning ? "warn" : "ready") : "error"
    );
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (error.code === "STALE_MEDIA_RESULT") {
      state.characterImageGeneration.results = [];
      renderCharacterImageResults();
    }
    setCharacterImageStatus(
      isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "角色参考图生成失败。",
      isTaskCapacityError(error) ? "warn" : "error"
    );
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.characterImageGeneration.running = false;
    setCharacterImageRunning(false);
  }
}

function applyCharacterImageTaskProgress(task) {
  const target = durableTaskTargetContext(task);
  if (target.variantId && target.variantId !== state.selectedVariantId) return;
  if (state.characterImageGeneration.open && target.roleIndex !== Number(elements.characterImageRole.value)) return;
  const expectedCount = Number(task.progress?.expectedCount) || state.characterImageGeneration.count || 1;
  state.characterImageGeneration.count = expectedCount;
  const next = Array.from({ length: expectedCount }, (_, imageIndex) => ({
    status: isActiveTask(task) ? "loading" : "error", imageIndex,
    ...(!isActiveTask(task) ? { error: taskErrorMessage(task, "任务已结束，未返回该图片。") } : {})
  }));
  for (const result of task.progress?.results || []) {
    const index = Number(result.imageIndex) || 0;
    next[index] = result.status === "error" ? { ...result, status: "error" } : { ...result, status: "ready" };
  }
  state.characterImageGeneration.results = next;
  renderCharacterImageResults();
  const view = taskUiView(task);
  setCharacterImageStatus(view.message, view.tone);
  syncCharacterImageTaskStatus();
}

function renderCharacterImageResults() {
  const results = state.characterImageGeneration.results || [];
  const imageSetting = imageGenerationSetting();
  elements.characterImageResults.innerHTML = results.map((item, index) => {
    if (item.status === "loading") return `<div class="generated-reference-card loading"><span>第 ${index + 1} 张生成中…</span></div>`;
    if (item.status === "error") return `<div class="generated-reference-card error"><strong>第 ${index + 1} 张失败</strong><p>${escape(item.error || "生成失败")}</p></div>`;
    return `<div class="generated-reference-card">
      <button class="generated-reference-preview-button" type="button" data-preview-generated-reference="${escape(index)}" aria-label="放大预览第 ${escape(index + 1)} 张角色参考图">
        <img src="${escape(item.url)}" alt="生成的角色参考图 ${index + 1}">
      </button>
      <small>${escape(item.size || "")} · ${escape(modelName(item.model || imageSetting.model))}</small>
      <button class="outline-button" type="button" data-use-generated-reference="${escape(index)}">设为人物参考图</button>
    </div>`;
  }).join("");
}

function openGeneratedImagePreview(resultIndexValue) {
  const result = state.characterImageGeneration.results[Number(resultIndexValue)];
  if (!result?.url) return;
  elements.generatedImagePreviewImage.src = result.url;
  elements.generatedImagePreviewImage.alt = `放大的角色参考图 ${Number(resultIndexValue) + 1}`;
  elements.generatedImagePreviewCaption.textContent = `第 ${Number(resultIndexValue) + 1} 张 · ${result.size || "尺寸待确认"} · 按 Esc 关闭`;
  elements.generatedImagePreview.classList.remove("hidden");
  elements.generatedImagePreview.setAttribute("aria-hidden", "false");
  elements.closeGeneratedImagePreview.focus();
}

function closeGeneratedImagePreview() {
  elements.generatedImagePreview.classList.add("hidden");
  elements.generatedImagePreview.setAttribute("aria-hidden", "true");
  elements.generatedImagePreviewImage.removeAttribute("src");
}

async function useGeneratedCharacterReference(resultIndexValue) {
  const workspaceEpoch = browserWorkspace.epoch;
  const result = state.characterImageGeneration.results[Number(resultIndexValue)];
  const roleIndex = Number(elements.characterImageRole.value);
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const previous = plan?.characterReferencePrompts?.[roleIndex];
  if (!result?.url || !previous || !plan) return setCharacterImageStatus("没有可用的生成图或角色项。", "error");
  const planArtifactId = animationPlanArtifactId(variant.id);
  const planDependencyRefs = currentPlanDependencyRefs(variant.id);
  const planToken = beginArtifactRequest(state.production, planArtifactId, crypto.randomUUID());
  const imageSetting = imageGenerationSetting();
  const provider = result.provider || imageSetting.provider;
  const shortLabel = imageGenerationProviderShortLabel(provider);
  try {
    setCharacterImageStatus("正在写入角色参考图…", "active");
    const imageDataUrl = await urlToDataUrl(result.url);
    assertCurrentProductionRequest(planToken);
    const updatedPlan = structuredClone(plan);
    const updated = {
      ...updatedPlan.characterReferencePrompts[roleIndex],
      referenceImageAdded: true,
      referenceImageName: result.filename || `${provider === GEMINI_IMAGE_PROVIDER ? "gemini" : "jimeng"}-reference-${Number(resultIndexValue) + 1}.png`,
      referenceImageDataUrl: imageDataUrl,
      // 上传参考图是可选的，这张图可能是按文字设定出的：说明只写确定的事。
      referenceImageNotes: `由 ${shortLabel} ${modelName(result.model || imageSetting.model)} 生成；已要求干净背景，保留站立全身角色。`
    };
    updatedPlan.characterReferencePrompts[roleIndex] = updated;
    assertWorkspaceCurrent(workspaceEpoch);
    await commitProductionArtifact({
      artifactId: planArtifactId,
      artifactType: "animationPlan",
      content: updatedPlan,
      dependencyRefs: planDependencyRefs,
      createMediaNamespace: true,
      requestToken: planToken
    });
    assertSelectedVariant(variant.id);
    state.animationPlans[variant.id] = updatedPlan;
    state.output.animationPlans = state.animationPlans;
    state.output.animationPlan = updatedPlan;
    state.characterReferenceStatuses[characterReferenceStatusKey(roleIndex)] = {
      status: "ready",
      message: `已使用${shortLabel}生成图`
    };
    renderAnimationPlan(updatedPlan);
    setAnimationStatus(`${updated.characterName || "角色"} 已使用${shortLabel}生成的人物参考图。`, "ready");
    setCharacterImageStatus("已设为人物参考图。", "ready");
    updateStoryExportActions();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    setCharacterImageStatus(error.message || "写入人物参考图失败。", "error");
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    finishArtifactRequest(state.production, planToken);
  }
}

function pickImageFromSeriesLibrary({ matchName = "", preferredKind = "" } = {}) {
  return openLibraryImagePicker({
    preferredSeries: planLibraryUi.series,
    matchName,
    preferredKind,
    fetcher: (...args) => fetch(...args),
    loadImageDataUrl: (url) => urlToDataUrl(url)
  });
}

async function pickCharacterReferenceFromLibrary(indexValue) {
  const workspaceEpoch = browserWorkspace.epoch;
  const index = Number(indexValue);
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const previous = plan?.characterReferencePrompts?.[index];
  if (!variant || !plan || !previous) return setAnimationStatus("没有找到对应角色参考项。", "error");
  const picked = await pickImageFromSeriesLibrary({
    matchName: previous.characterName,
    preferredKind: "character"
  });
  if (!picked || !browserWorkspace.isCurrent(workspaceEpoch)) return;
  const key = characterReferenceStatusKey(index);
  const planArtifactId = animationPlanArtifactId(variant.id);
  const planDependencyRefs = currentPlanDependencyRefs(variant.id);
  const planToken = beginArtifactRequest(state.production, planArtifactId, crypto.randomUUID());
  try {
    state.characterReferenceStatuses[key] = { status: "running", message: "正在写入系列资料图…" };
    renderAnimationPlan(plan);
    const updatedPlan = structuredClone(plan);
    const updated = {
      ...updatedPlan.characterReferencePrompts[index],
      referenceImageAdded: true,
      referenceImageName: picked.imageName || `${picked.subject}-${picked.facet}.png`,
      referenceImageDataUrl: picked.dataUrl,
      referenceImageNotes: `来自系列资料库（${picked.series} · ${picked.subject} / ${picked.facet}）。`
    };
    updatedPlan.characterReferencePrompts[index] = updated;
    assertWorkspaceCurrent(workspaceEpoch);
    await commitProductionArtifact({
      artifactId: planArtifactId,
      artifactType: "animationPlan",
      content: updatedPlan,
      dependencyRefs: planDependencyRefs,
      createMediaNamespace: true,
      requestToken: planToken
    });
    assertSelectedVariant(variant.id);
    state.animationPlans[variant.id] = updatedPlan;
    state.output.animationPlans = state.animationPlans;
    state.output.animationPlan = updatedPlan;
    state.characterReferenceStatuses[key] = {
      status: "ready",
      message: `已选用系列图 · ${picked.subject} / ${picked.facet}`
    };
    renderAnimationPlan(updatedPlan);
    setAnimationStatus(`${updated.characterName || "角色"} 已选用系列资料库参考图。`, "ready");
    updateStoryExportActions();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.characterReferenceStatuses[key] = {
      status: "error",
      message: error.message || "写入人物参考图失败"
    };
    renderAnimationPlan(plan);
    setAnimationStatus(error.message || "写入人物参考图失败。", "error");
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    finishArtifactRequest(state.production, planToken);
  }
}

function currentCharacterImagePlan() {
  const variant = selectedVariant();
  return variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
}

function currentCharacterImageReference() {
  const plan = currentCharacterImagePlan();
  return plan?.characterReferencePrompts?.[Number(elements.characterImageRole.value) || state.characterImageGeneration.selectedIndex || 0] || null;
}

function stripReferenceImageData(item = {}) {
  const { referenceImageDataUrl, ...safe } = item;
  delete safe.referenceAudioClips;
  return safe;
}

function setCharacterImageRunning(running) {
  elements.generateCharacterImages.classList.toggle("running", running);
  elements.generateCharacterImages.querySelector("span").textContent = running ? "参考图生成中…" : "生成参考图";
  elements.generateCharacterImages.disabled = running;
  elements.characterImageRole.disabled = running;
  elements.characterImageCount.disabled = running;
}

function setCharacterImageStatus(message, tone = "") {
  elements.characterImageStatus.textContent = message;
  elements.characterImageStatus.className = `story-status ${tone}`;
}

function shotFrameContext(shotId) {
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const shot = (plan?.shotPlan || []).find((item) => String(item.shotId) === String(shotId));
  return shot && plan ? { variant, plan, shot } : null;
}

function updateInsertTailFrameButton() {
  const { shotId, running } = state.shotVideoGeneration;
  const button = elements.shotVideoInsertTailFrame;
  const previous = previousShotVideoReferenceContext(shotId);
  const pending = canvasView && pendingTailFrames.get(canvasView)?.has(shotId);
  const isDisabled = !storyboardCanvas || !previous.available || running || Boolean(pending);
  button.disabled = isDisabled;
  button.title = pending ? "正在读取尾帧…" : previous.reason || "把上一镜已采用视频的最后一帧连到本镜";
  button.setAttribute("aria-busy", String(Boolean(pending)));
  const inlineBtn = elements.shotVideoReferenceList?.querySelector?.("[data-sc-insert-tail-inline]");
  if (inlineBtn) {
    inlineBtn.disabled = isDisabled;
    inlineBtn.textContent = pending ? "读取尾帧中…" : "+ 插入尾帧";
  }
}

async function insertPreviousTailFrame() {
  const view = canvasView;
  const board = storyboardCanvas;
  const { shotId } = state.shotVideoGeneration;
  const previous = previousShotVideoReferenceContext(shotId);
  if (!view || !board || !previous.available || isShotVideoRunning(shotId, view.variantId)) return;
  const pending = pendingTailFrames.get(view) || new Set();
  if (pending.has(shotId)) return;
  pending.add(shotId);
  pendingTailFrames.set(view, pending);
  updateInsertTailFrameButton();
  const stillSelected = () => board === storyboardCanvas && view === canvasView &&
    view.shotId === shotId && !view.materialId && !view.deselected;
  try {
    const source = previous.previousShot.shotId;
    const asset = await lastVideoFrameAsset(previous.candidate.outputUrl, source + "-尾帧.png");
    if (!stillSelected()) return;
    const current = previousShotVideoReferenceContext(shotId);
    if (!current.available || current.sourceLineage.revision !== previous.sourceLineage.revision ||
        current.candidate.selectedIndex !== previous.candidate.selectedIndex || current.candidate.outputUrl !== previous.candidate.outputUrl) {
      throw Error("上一镜采用的视频已变化，请重新插入尾帧。");
    }
    if (isShotVideoRunning(shotId, view.variantId)) throw Error("本镜正在生成，请完成后再插入尾帧。");
    board.insertShotImage(shotId, {...asset, tailFrameSource: {shotId:source, revision:current.sourceLineage.revision, selectedIndex:current.candidate.selectedIndex}});
  } catch (error) {
    if (stillSelected()) setShotVideoStatus(error.message, "error", {shotId});
  } finally {
    pending.delete(shotId);
    if (view === canvasView) updateInsertTailFrameButton();
  }
}

function previousShotVideoReferenceContext(shotId) {
  const context = shotFrameContext(shotId);
  if (!context?.variant) return { available: false, reason: "当前没有可用的主题变体或 Animation Plan。" };
  const previousShot = previousShotInPlan(context.plan, shotId);
  if (!previousShot) return { available: false, reason: "当前镜头是计划中的第一镜，没有可用的上一镜尾帧。" };
  const planLineage = state.production.artifacts[animationPlanArtifactId(context.variant.id)];
  const sourceArtifactId = shotVideoArtifactId(context.variant.id, previousShot.shotId);
  const sourceLineage = state.production.artifacts[sourceArtifactId];
  const belongsToCurrentPlan = sourceLineage?.status === "current"
    && (sourceLineage.dependencies || []).some((dependency) => (
      dependency.artifactId === planLineage?.artifactId
      && dependency.revision === planLineage?.revision
      && dependency.contentDigest === planLineage?.contentDigest
    ));
  if (!belongsToCurrentPlan) {
    return { available: false, previousShot, reason: `${previousShot.shotId} 没有属于当前 Plan 的可用视频。` };
  }
  const candidate = selectedShotVideoCandidate(shotVideoStateItem(previousShot.shotId, context.variant.id));
  if (!candidate) {
    return { available: false, previousShot, reason: `${previousShot.shotId} 尚未生成并选择可用的视频候选。` };
  }
  return {
    available: true,
    previousShot,
    candidate,
    sourceLineage
  };
}

function releaseStoryboardCanvas({ keepView = false } = {}) {
  disposeCanvasBilling();
  closeCanvasModelMenu();
  if (storyboardCanvas) {
    canvasView?.writer?.flush();
    storyboardCanvas.dispose();
    if (keepView) rememberCanvasDraft();
    state.shotVideoGeneration.validationRevision++;
    state.shotVideoGeneration.open = false;
    state.shotVideoGeneration.promptKey = null;
    elements.shotVideoModal.classList.add("hidden");
    elements.shotVideoModal.setAttribute("aria-hidden", "true");
    storyboardCanvas.root.querySelector("dialog[open]")?.close();
    document.body.append(elements.shotVideoModal);
  }
  storyboardCanvas = null;
  if (!keepView) {
    canvasView = null;
    canvasDrafts = new Map();
  }
}

function syncCanvasVideoParameters(patch = {}) {
  if (!storyboardCanvas || !canvasView) return;
  const next = mergeCanvasVideoParameters(canvasView.videoParameters, patch);
  if (next) canvasView.videoParameters = next;
  else delete canvasView.videoParameters;
  for (const draft of canvasDrafts.values()) {
    if (Object.hasOwn(patch, "outputAspectRatio")) draft.outputAspectRatio = next?.outputAspectRatio;
    if (Object.hasOwn(patch, "count")) draft.count = next?.count || 1;
    if (Object.hasOwn(patch, "resolutions")) draft.resolutions = { ...(next?.resolutions || {}) };
  }
}

function applyCanvasVideoRatio(value) {
  state.shotVideoGeneration.outputAspectRatio = value;
  syncCanvasVideoParameters({ outputAspectRatio: value });
  renderShotVideoResolutionControl();
  syncCanvasGenerateButton();
  markCanvasChanged();
}

function handleShotVideoCountChange() {
  const count = Math.max(1, Math.min(4, Number(elements.shotVideoCount.value) || 1));
  state.shotVideoGeneration.count = count;
  syncCanvasVideoParameters({ count });
  renderCanvasVideoParameters();
  markCanvasChanged();
}

function rememberCanvasDraft() {
  const g = state.shotVideoGeneration;
  if (!g.promptKey || !g.open) return;
  const existing = canvasDrafts.get(g.promptKey);
  const artifactText = state.shotVideoPrompts?.[storyboardPromptArtifactId(canvasView.variantId, g.shotId)]?.videoPrompt;
  const currentText = elements.shotVideoPromptPreview.value;
  const signedText = existing?.signedText && currentText !== artifactText && existing.signedText !== artifactText
    ? existing.signedText
    : artifactText;
  canvasDrafts.set(g.promptKey, {
    shotId: g.shotId, text: currentText, signedText,
    count: g.count, outputAspectRatio: g.outputAspectRatio, resolutions: g.canvasResolutions, referenceAssets: g.referenceAssets,
    dialogueDriveAudio: g.dialogueDriveAudio, ttsLineOverrides: g.ttsLineOverrides
  });
}

function commitRegeneratedCanvasPrompt(context, key, artifact, { overwriteManual = false } = {}) {
  const shotId = context?.shot?.shotId;
  const nextText = String(artifact?.videoPrompt || "");
  if (!shotId || !nextText) return;
  syncShotPromptReviewFromArtifact(context, artifact, { force: true });
  if (!storyboardCanvas) return;
  const existing = canvasDrafts.get(key);
  const hasManualEdit = Boolean(existing?.text && existing.text !== existing.signedText);
  if (!overwriteManual && hasManualEdit) return;
  const baseDraft = existing || {
    shotId,
    count: Number(canvasView?.videoParameters?.count) || 1,
    outputAspectRatio: canvasView?.videoParameters?.outputAspectRatio,
    resolutions: { ...(canvasView?.videoParameters?.resolutions || {}) },
    referenceAssets: [],
    dialogueDriveAudio: null,
    ttsLineOverrides: {}
  };
  canvasDrafts.set(key, { ...baseDraft, shotId, text: nextText, signedText: nextText });
  if (overwriteManual) {
    const regeneratedProvider = (() => { try { return JSON.parse(key)?.target?.provider || ""; } catch { return ""; } })();
    for (const [draftKey, draftValue] of canvasDrafts.entries()) {
      if (draftKey === key || draftValue?.shotId !== shotId) continue;
      const draftProvider = (() => { try { return JSON.parse(draftKey)?.target?.provider || ""; } catch { return ""; } })();
      if (!regeneratedProvider || !draftProvider || draftProvider === regeneratedProvider) {
        canvasDrafts.set(draftKey, { ...draftValue, text: nextText, signedText: nextText });
      }
    }
  }
  const primaryTextNode = canvasView?.nodes?.get?.(JSON.stringify([shotId, "text", null]));
  if (primaryTextNode) primaryTextNode.text = nextText;
  if (state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === shotId) {
    const liveContext = shotFrameContext(shotId);
    if (liveContext && currentStoryboardPromptKey(liveContext) === key) {
      elements.shotVideoPromptPreview.value = nextText;
      state.shotVideoGeneration.promptKey = key;
      syncCanvasGenerateButton();
      storyboardCanvas?.syncPromptReader?.();
    }
  }
  markCanvasChanged();
}

async function openShotVideoGenerator(shotId, { passive = false, locate = true, preserveSelection = false } = {}) {
  const openingContext = shotFrameContext(shotId);
  // 旧版（2.0/3.0）分镜已不再支持：不打开镜头弹窗，提示重新生成分镜。
  const legacyVersion = legacyAnimationPlanVersion(openingContext?.plan);
  if (legacyVersion) return setAnimationStatus(legacyAnimationPlanMessage(legacyVersion), "error");
  if (!passive && !storyboardCanvas && openingContext && !onCanvasRoute(openingContext.variant.id)) {
    enterStoryboardCanvas(openingContext.variant.id, shotId);
    if (canvasView?.loading) {
      syncShotVideoTaskStatus({shotId});
      return;
    }
  }
  let draft;
  if (storyboardCanvas) {
    if (!openingContext) return;
    const g = state.shotVideoGeneration;
    if (g.open && g.shotId !== shotId && oneSentenceEditBlocksShot(g.shotId)) {
      storyboardCanvas.inspector("prompt");
      return setShotVideoStatus("请先处理当前镜头的提示词修改稿，再切换镜头。", "active");
    }
    if (g.open && g.shotId !== shotId) {
      canvasToasts?.dismiss(`missing-reference:${g.shotId}`);
      rememberCanvasDraft();
    }
    if (!preserveSelection || shotId !== canvasView.shotId) storyboardCanvas.showShot(shotId, locate);
    if (history.state?.shotId !== shotId) history.replaceState({ ...history.state, shotId }, "", location.pathname + (location.search || ""));
    if (!passive) {
      storyboardCanvas.inspector("prompt");
      storyboardCanvas.root.scrollIntoView({ block: "nearest" });
    }
    if (g.open && g.shotId === shotId) {
      if (!passive && !elements.shotVideoPromptPreview.value.trim()) await updateShotVideoGeneratorPreview({ writePrompt: true });
      return;
    }
    if (planProductionContext(state.production, animationPlanArtifactId(openingContext.variant?.id))) {
      draft = canvasDrafts.get(currentStoryboardPromptKey(openingContext))
        || [...canvasDrafts.values()].reverse().find(d => d.shotId === shotId && d.text !== d.signedText);
    }
  }
  state.shotVideoGeneration.promptKey = null;
  elements.shotVideoPromptPreview.value = draft?.text || "";
  state.shotVideoGeneration.open = true;
  state.shotVideoGeneration.shotId = String(shotId);
  const sharedParams = storyboardCanvas ? canvasView?.videoParameters : null;
  state.shotVideoGeneration.outputAspectRatio = sharedParams && Object.hasOwn(sharedParams, "outputAspectRatio")
    ? sharedParams.outputAspectRatio
    : draft?.outputAspectRatio;
  state.shotVideoGeneration.canvasResolutions = sharedParams?.resolutions
    ? { ...draft?.resolutions, ...sharedParams.resolutions }
    : { ...draft?.resolutions };
  state.shotVideoGeneration.count = storyboardCanvas
    ? Number(sharedParams?.count ?? draft?.count) || 1
    : Number(elements.shotVideoCount.value) || 1;
  state.shotVideoGeneration.dialogueDriveAudio = draft?.dialogueDriveAudio || null;
  state.shotVideoGeneration.ttsLineOverrides = draft?.ttsLineOverrides || {};
  state.shotVideoGeneration.ttsSynthesizing = activeShotTtsShots.has(shotVideoResultKey(openingContext?.variant?.id, shotId));
  state.shotVideoGeneration.referenceAssets = draft?.referenceAssets || [];
  if (elements.shotVideoTtsStatus) {
    elements.shotVideoTtsStatus.textContent = "";
    elements.shotVideoTtsStatus.className = "shot-video-resolution-hint";
  }
  if (draft) {
    const cached = cachedStoryboardPrompt(openingContext);
    if (cached && draft.signedText !== cached.videoPrompt && (!draft.text || draft.text === draft.signedText)) {
      elements.shotVideoPromptPreview.value = cached.videoPrompt;
    }
    if (cached) syncShotPromptReviewFromArtifact(openingContext, cached);
    state.shotVideoGeneration.promptKey = currentStoryboardPromptKey(openingContext);
  } else {
    const cached = cachedStoryboardPrompt(openingContext);
    if (cached) {
      if (cached.videoPrompt && !elements.shotVideoPromptPreview.value.trim()) {
        elements.shotVideoPromptPreview.value = cached.videoPrompt;
      }
      syncShotPromptReviewFromArtifact(openingContext, cached);
    }
  }
  renderShotPromptFinalReviewPanel();
  renderShotVideoH3Controls();
  const openingVariantId = openingContext?.variant?.id || selectedVariant()?.id;
  const taskSynced = syncShotVideoTaskStatus();
  const shotBusy = taskSynced || isShotVideoRunning(shotId, openingVariantId);
  if (!taskSynced) setShotVideoGeneratorRunning(shotBusy);
  elements.shotVideoModal.classList.remove("hidden");
  elements.shotVideoModal.setAttribute("aria-hidden", "false");
  renderOneSentenceEditHosts();
  if (!shotBusy) setShotVideoStatus("正在校验视频参考素材…", "active", { shotId });
  else if (!taskSynced) setShotVideoStatus(shotVideoStateItem(shotId, openingVariantId)?.message || "镜头视频生成中…", "active", { shotId });
  if (!await updateShotVideoGeneratorPreview({ writePrompt: !passive })) return;
  if (!storyboardCanvas) renderShotVideoModalResults();
  if (!passive) elements.shotVideoPromptPreview.focus({ preventScroll: true });
}

async function updateShotVideoGeneratorPreview(options = {}) {
  if (options.preservePrompt) markCanvasChanged();
  const workspaceEpoch = browserWorkspace.epoch;
  if (!state.shotVideoGeneration.open) return true;
  const validationRevision = ++state.shotVideoGeneration.validationRevision;
  const shotId = state.shotVideoGeneration.shotId;
  const context = shotFrameContext(shotId);
  if (!context) {
    setAnimationStatus("没有找到对应镜头。", "error");
    return false;
  }
  const { shot, plan } = context;
  // 旧版（2.0/3.0）分镜已不再支持：不写提示词、不允许生成，明确说明要重新生成分镜。
  const legacyVersion = legacyAnimationPlanVersion(plan);
  if (legacyVersion) {
    elements.confirmGenerateShotVideo.disabled = true;
    setShotVideoStatus(legacyAnimationPlanMessage(legacyVersion), "error");
    return false;
  }
  updateInsertTailFrameButton();
  const count = Math.max(1, Math.min(4, Number(state.shotVideoGeneration.count) || Number(elements.shotVideoCount.value) || 1));
  elements.shotVideoCount.value = String(count);
  renderShotVideoResolutionControl();
  renderShotVideoH3Controls();
  if (storyboardCanvas) {
    $("#shotVideoCanvasModel").innerHTML = canvasModelButtonContent("shotVideo", shotVideoSetting());
    $("#shotVideoCanvasModel").title = shotVideoSetting().model || shotVideoProviderLabel();
    $("#shotVideoCanvasRatio").textContent = normalizeAnimationPlanAspectRatio(plan.productionStrategy?.targetAspectRatio);
  }
  elements.shotVideoModalTitle.textContent = `用 ${shotVideoProviderLabel()} 生成 ${shot.shotId || "镜头"} 视频`;
  elements.shotVideoReferenceList.innerHTML = renderShotVideoReferenceList(shotId);
  elements.confirmGenerateShotVideo.disabled = true;
  if (canvasView) {
    canvasView.referenceValidation = null;
    canvasView.waitingForText = false;
  }
  try {
    const key = currentStoryboardPromptKey(context);
    const changed = state.shotVideoGeneration.promptKey !== key;
    const pending = storyboardPromptRequests.get(key);
    if (storyboardCanvas && changed && options.preservePrompt && elements.shotVideoPromptPreview.value.trim()) {
      state.shotVideoGeneration.promptKey = key;
      markCanvasChanged();
    } else if (storyboardCanvas && !pending && !options.regeneratePrompt && !options.writePrompt) {
      if (changed || (options.restoredPrompt && !elements.shotVideoPromptPreview.value.trim())) {
        const cachedPrompt = cachedStoryboardPrompt(context);
        elements.shotVideoPromptPreview.value = cachedPrompt?.videoPrompt || "";
        if (cachedPrompt) syncShotPromptReviewFromArtifact(context, cachedPrompt);
        state.shotVideoGeneration.promptKey = key;
      }
    } else if (pending || options.regeneratePrompt || changed || !elements.shotVideoPromptPreview.value.trim()) {
      activeShotPromptDraftShots.add(shotId);
      setShotVideoStatus(shotPromptAutoReviewEnabled() ? "AI 正在起草并终审本镜提示词…" : "AI 正在编写本镜视频提示词…", "active");
      elements.shotVideoPromptPreview.disabled = true;
      $("#regenerateShotVideoPrompt").disabled = true;
      if (elements.reviewShotVideoPrompt) elements.reviewShotVideoPrompt.disabled = true;
      storyboardCanvas?.syncPromptReader?.();
      const result = await (pending || requestStoryboardShotPrompt(context, options.regeneratePrompt));
      if (!browserWorkspace.isCurrent(workspaceEpoch) || validationRevision !== state.shotVideoGeneration.validationRevision || !state.shotVideoGeneration.open) return false;
      if (key !== currentStoryboardPromptKey(shotFrameContext(shotId))) throw new Error("分镜或模型设置已变化，请重新生成本镜提示词。");
      elements.shotVideoPromptPreview.value = result.videoPrompt;
      syncShotPromptReviewFromArtifact(context, result, { force: true });
      state.shotVideoGeneration.promptKey = key;
      storyboardCanvas?.refreshMaterials();
      if (result.finalReview?.applied) storyboardCanvas?.flashPromptReviewDone?.();
      markCanvasChanged();
    }
  } catch (error) {
    if (browserWorkspace.isCurrent(workspaceEpoch) && validationRevision === state.shotVideoGeneration.validationRevision) {
      if (canvasView) canvasView.retryValidation = true;
      setShotVideoStatus(error.message || "提示词生成失败，请重试。", "error");
    }
    return false;
  } finally {
    activeShotPromptDraftShots.delete(shotId);
    if (browserWorkspace.isCurrent(workspaceEpoch) && validationRevision === state.shotVideoGeneration.validationRevision) {
      const shotBusy = isShotVideoRunning(shotId, context.variant?.id);
      elements.shotVideoPromptPreview.disabled = shotBusy;
      $("#regenerateShotVideoPrompt").disabled = shotBusy;
      renderShotPromptFinalReviewPanel();
      storyboardCanvas?.syncPromptReader?.();
    }
  }
  const validation = await evaluateAllReferenceAssets(shotId);
  if (!browserWorkspace.isCurrent(workspaceEpoch) || validationRevision !== state.shotVideoGeneration.validationRevision) return false;
  const taskActive = syncShotVideoTaskStatus();
  const shotRunning = taskActive || isShotVideoRunning(shotId, context.variant?.id);
  elements.shotVideoReferenceList.innerHTML = renderShotVideoReferenceList(shotId);
  if (storyboardCanvas) storyboardCanvas.update(shotId);
  if (storyboardCanvas) $("#regenerateShotVideoPrompt span").textContent = elements.shotVideoPromptPreview.value ? "重新起草" : "按分镜起草";
  const missingCanvasReference = storyboardCanvas && validation.status === "missing_visual_reference";
  if (!missingCanvasReference) canvasToasts?.dismiss(`missing-reference:${shotId}`);
  if (!shotRunning) {
    if (missingCanvasReference) setShotVideoStatus("", "", { shotId });
    else setShotVideoStatus(validation.message, validation.ok ? "" : "error", { shotId });
    if (validation.ok || missingCanvasReference) syncShotVideoTaskStatus({ includeTerminal: true });
  }
  elements.confirmGenerateShotVideo.disabled = !validation.ok || shotRunning;
  if (storyboardCanvas) {
    canvasView.referenceValidation = validation;
    const resolution = shotVideoResolutionState();
    if (!shotRunning) {
      if (!resolution.ready) setShotVideoStatus(shotVideoResolutionNotReadyText(resolution), "error", { shotId });
      else if (validation.ok && !currentShotInputPrompt()) {
        canvasView.waitingForText = true;
        setShotVideoStatus("", "", { shotId });
      }
    }
    if (canvasBilling) void canvasBilling.refresh();
    syncCanvasGenerateButton();
  }
  return true;
}

function currentShotInputPrompt() {
  return composedShotPrompt(elements.shotVideoPromptPreview.value, storyboardCanvas && canvasView?.nodes, state.shotVideoGeneration.shotId);
}

function canvasPromptEdited() {
  if (!storyboardCanvas) return;
  markCanvasChanged();
  if (canvasView.retryValidation) {
    canvasView.retryValidation = false;
    void updateShotVideoGeneratorPreview({preservePrompt:true});
  } else syncCanvasGenerateButton();
}

function canvasGenerateShotVideoLabel(shotId = state.shotVideoGeneration.shotId || canvasView?.shotId) {
  const id = String(shotId || "").trim();
  return id ? `生成 ${id} 视频` : "生成视频";
}

function syncCanvasGenerateButton() {
  const validation = canvasView?.referenceValidation;
  // 缺图时点击仅解释所缺素材；可提交的镜头仍需满足所有生成条件。
  const explainMissing = validation?.status === "missing_visual_reference";
  elements.confirmGenerateShotVideo.disabled = state.shotVideoGeneration.running || (!explainMissing && (
    !validation?.ok || (usesVideoQuote(shotVideoSetting()) && !canvasBilling?.allowed)
    || !currentShotInputPrompt() || !shotVideoResolutionState().ready
  ));
  if (storyboardCanvas && !state.shotVideoGeneration.running) {
    const label = canvasGenerateShotVideoLabel();
    const labelSpan = elements.confirmGenerateShotVideo.querySelector("span");
    if (labelSpan) labelSpan.textContent = label;
    const priceEl = elements.confirmGenerateShotVideo.querySelector(".sc-credit-price");
    if (!priceEl || priceEl.hidden) elements.confirmGenerateShotVideo.setAttribute("aria-label", label);
    const control = elements.confirmGenerateShotVideo.parentElement;
    const tip = control?.querySelector(".sc-credit-tip");
    if (tip && !explainMissing && validation && !validation.ok && validation.message && !usesVideoQuote(shotVideoSetting())) {
      tip.textContent = validation.message;
      control.tabIndex = 0;
      control.setAttribute("role", "group");
      control.setAttribute("aria-label", elements.confirmGenerateShotVideo.getAttribute("aria-label"));
      control.setAttribute("aria-describedby", tip.id);
    }
  }
  if (canvasView?.waitingForText && !elements.confirmGenerateShotVideo.disabled) {
    canvasView.waitingForText = false;
    setShotVideoStatus("");
  }
  const meta = document.querySelector("#shotVideoPromptMeta");
  if (meta) {
    const countEl = meta.querySelector("[data-sc-char-count]");
    const reviewEl = meta.querySelector("[data-sc-review-pill]");
    const text = String(elements.shotVideoPromptPreview?.value || "").trim();
    if (countEl) countEl.textContent = text ? `${text.length} 字` : "";
    storyboardCanvas?.syncPromptReader?.();
    if (reviewEl && state.shotVideoGeneration.shotId && canvasView?.variantId) {
      const plan = state.animationPlans[canvasView.variantId];
      const info = canvasShotReadiness(plan, canvasView.variantId, state.shotVideoGeneration.shotId);
      if (info?.reviewed) {
        reviewEl.textContent = "✓ 6 维终审通过";
        reviewEl.className = "sc-prompt-review-state is-ok";
      } else if (info?.hasPrompt) {
        reviewEl.textContent = "提示词就绪";
        reviewEl.className = "sc-prompt-review-state";
      } else {
        reviewEl.textContent = "";
        reviewEl.className = "sc-prompt-review-state";
      }
    }
  }
}

function shotVideoPromptWriterSetting() {
  const shotPrompt = effectiveStageSetting("shotVideoPrompt");
  return shotPrompt?.provider || shotPrompt?.model ? shotPrompt : effectiveStageSetting("animationPlan");
}

function currentStoryboardPromptKey(context) {
  if (!context?.variant) throw new Error("当前分镜不可用");
  return JSON.stringify({ context: currentPlanProductionContext(context.variant.id), shotId: context.shot.shotId,
    target: shotPromptTarget(shotVideoSetting()), writer: shotVideoPromptWriterSetting() });
}

function currentPromptImages(context) {
  const nodes = storyboardCanvas && canvasView?.variantId === context.variant.id ? canvasView.nodes : null;
  return connectedPromptImages(nodes, context.shot.shotId);
}

function currentPromptVideos(context) {
  const shotId = context?.shot?.shotId;
  if (!shotId) return [];
  const formState = state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === shotId
    ? state.shotVideoGeneration
    : { referenceAssets: [] };
  return allReferenceAssetDescriptors(shotId, formState)
    .filter(asset => asset.mediaType === "video" && asset.dataUrl)
    .map(asset => ({
      url: asset.dataUrl,
      name: String(asset.name || "参考视频").slice(0, 160),
      durationSeconds: Number(asset.durationSeconds) || 0
    }));
}

function isUserReferenceAudioAsset(asset) {
  return Boolean(
    asset
    && asset.mediaType === "audio"
    && asset.dataUrl
    && asset.source !== "character_audio_reference"
    && asset.source !== "dialogue_drive_audio"
    && asset.audioRole !== "character"
    && asset.slotType !== "角色音色"
  );
}

function currentPromptAudios(context) {
  const shotId = context?.shot?.shotId;
  if (!shotId) return [];
  const formState = state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === shotId
    ? state.shotVideoGeneration
    : { referenceAssets: [] };
  const allAudios = allReferenceAssetDescriptors(shotId, formState)
    .filter(asset => asset.mediaType === "audio" && asset.dataUrl);
  const shotDialogues = (context.shot?.beats || []).flatMap(b => b.dialogue || []);
  const result = [];
  allAudios.forEach((asset, idx) => {
    if (!isUserReferenceAudioAsset(asset)) return;
    const rd = asset.replacesDialogue;
    const validReplace = rd && shotDialogues.some(d => d.speaker === rd.speaker && d.text === rd.text)
      ? { speaker: rd.speaker, text: rd.text }
      : undefined;
    result.push({
      index: idx + 1,
      dataUrl: asset.dataUrl,
      name: String(asset.name || "参考音频").slice(0, 160),
      durationSeconds: Number(asset.durationSeconds) || 0,
      ...(asset.audioNote ? { note: String(asset.audioNote).slice(0, 240) } : {}),
      ...(validReplace ? { replacesDialogue: validReplace } : {})
    });
  });
  return result;
}

function cachedStoryboardPrompt(context, digest) {
  if (storyboardCanvas && digest === undefined) {
    const images = currentPromptImages(context);
    const videos = currentPromptVideos(context);
    const audios = currentPromptAudios(context);
    const verified = canvasView?.promptImageSnapshots?.get(context.shot.shotId);
    digest = (!images.length && !videos.length && !audios.length)
      ? ""
      : (samePromptImages(verified?.images, images) && samePromptVideos(verified?.videos, videos) && samePromptAudios(verified?.audios, audios))
        ? verified.digest
        : null;
  }
  const productionContext = currentPlanProductionContext(context.variant.id);
  const cached = state.shotVideoPrompts?.[storyboardPromptArtifactId(context.variant.id, context.shot.shotId)];
  const target = shotPromptTarget(shotVideoSetting()), writer = shotVideoPromptWriterSetting();
  return (!storyboardCanvas || (cached?.referenceImagesDigest || "") === digest) && storyboardPromptMatches(cached, { planDigest: productionContext.planDigest,
    provider: target.provider, model: target.model, textProvider: writer.provider, textModel: writer.model,
    textThinkingLevel: writer.thinkingLevel || "" }) ? cached : null;
}

async function requestStoryboardShotPrompt(context, regenerate = false) {
  const key = currentStoryboardPromptKey(context);
  if (storyboardPromptRequests.has(key)) return storyboardPromptRequests.get(key);
  const productionContext = currentPlanProductionContext(context.variant.id);
  const artifactId = storyboardPromptArtifactId(context.variant.id, context.shot.shotId);
  const shotId = context.shot.shotId;
  if (storyboardCanvas?.imagePending(shotId)) throw Error("本镜连接的图片正在准备，请等图片就绪后再起草。");
  const images = currentPromptImages(context);
  const videos = currentPromptVideos(context);
  const audios = currentPromptAudios(context);
  const assertInputsCurrent = () => {
    assertPlanProductionContextCurrent(productionContext);
    if (key !== currentStoryboardPromptKey(context)
      || !samePromptImages(images, currentPromptImages(context))
      || !samePromptVideos(videos, currentPromptVideos(context))
      || !samePromptAudios(audios, currentPromptAudios(context))) {
      throw Error("本镜的参考素材或模型设置已变化，请按当前连线重新起草。");
    }
  };
  const target = shotPromptTarget(shotVideoSetting());
  const pending = (async () => {
    const referenceImages = images.length ? await preparePromptImages(images) : [];
    const referenceVideos = videos.length ? await preparePromptVideos(videos) : [];
    const referenceAudios = audios;
    const digest = (referenceVideos.length || referenceAudios.length)
      ? await promptReferencesDigest(referenceImages, referenceVideos, referenceAudios)
      : (referenceImages.length ? await promptImagesDigest(referenceImages) : "");
    assertInputsCurrent();
    if (canvasView && storyboardCanvas) {
      canvasView.promptImageSnapshots ||= new Map();
      canvasView.promptImageSnapshots.set(shotId, { images, videos, audios, digest });
    }
    const cached = !regenerate && cachedStoryboardPrompt(context,digest);
    if (cached) return cached;
    const enableFinalReview = shotPromptAutoReviewEnabled();
    const created = await createDurableTask("shotVideoPrompt", withModelOverrides({
      variantId: context.variant.id, shotId: context.shot.shotId, productionContext,
      ...(referenceImages.length ? {referenceImages} : {}),
      ...(referenceVideos.length ? {referenceVideos} : {}),
      ...(referenceAudios.length ? {referenceAudios} : {}),
      ...(enableFinalReview ? { enableFinalReview: true } : {}),
      videoProvider: target.provider, videoModel: target.model
    }));
    const task = await waitForDurableTask(created.task);
    recordStageUsage(task.usage);
    const run = await reloadActiveProductionRun(productionContext, { preserveSelectedVariant: true });
    assertInputsCurrent();
    const entry = run.latestArtifacts?.[artifactId];
    if (entry?.lineage?.status !== "current" || (entry.content?.referenceImagesDigest || "") !== digest) throw new Error("本镜提示词已失效，请重新生成。");
    commitRegeneratedCanvasPrompt(context, key, entry.content, { overwriteManual: Boolean(regenerate) });
    return entry.content;
  })();
  storyboardPromptRequests.set(key, pending);
  storyboardCanvas?.refreshMaterials();
  try { return await pending; }
  finally { storyboardPromptRequests.delete(key); storyboardCanvas?.refreshMaterials(); }
}

const shotPromptReviewStateByShot = new Map();
let activeShotPromptReviewController = null;
let activeShotPromptReviewShotId = "";
const activeShotPromptDraftShots = new Set();

function canvasPromptActivity(variantId, shotId) {
  if (!shotId) return "idle";
  if (activeShotPromptReviewController && activeShotPromptReviewShotId === shotId) return "reviewing";
  if (activeShotPromptDraftShots.has(shotId)) return "drafting";
  if (variantId && isActiveTask(taskForUi({ kinds: ["shotVideoPrompt"], artifactId: storyboardPromptArtifactId(variantId, shotId) }))) {
    return "drafting";
  }
  return "idle";
}

function shotPromptAutoReviewEnabled() {
  return elements.shotVideoAutoReview ? Boolean(elements.shotVideoAutoReview.checked) : false;
}

function shotPromptReviewKey(variantId, shotId) {
  return `${String(variantId || "")}:${String(shotId || "")}`;
}

function syncShotPromptReviewFromArtifact(context, artifact, { force = false } = {}) {
  const variantId = context?.variant?.id || "";
  const shotId = context?.shot?.shotId || "";
  if (!variantId || !shotId || !artifact?.finalReview?.applied) return;
  const key = shotPromptReviewKey(variantId, shotId);
  if (!force && shotPromptReviewStateByShot.has(key)) return;
  const finalReview = artifact.finalReview;
  const warnings = Array.isArray(finalReview.connectionWarnings) ? finalReview.connectionWarnings : [];
  const fixedCount = Number(finalReview.fixedCount) || 0;
  const warningCount = Number(finalReview.warningCount) || warnings.length;
  shotPromptReviewStateByShot.set(key, {
    finalReview,
    initialVideoPrompt: String(artifact.initialVideoPrompt || ""),
    reviewedVideoPrompt: String(artifact.videoPrompt || ""),
    showingInitial: false,
    expanded: warningCount > 0 || fixedCount > 0,
    dismissed: false
  });
}

function renderShotPromptFinalReviewPanel() {
  const shotId = state.shotVideoGeneration.shotId || "";
  const variantId = selectedVariant()?.id || "";
  const reviewingThisShot = Boolean(activeShotPromptReviewController && activeShotPromptReviewShotId === shotId);
  const shotBusy = Boolean(shotId && isShotVideoRunning(shotId, variantId));
  if (elements.reviewShotVideoPrompt) {
    elements.reviewShotVideoPrompt.classList.toggle("is-stop-button", reviewingThisShot);
    const labelEl = elements.reviewShotVideoPrompt.querySelector?.("span");
    if (labelEl) labelEl.textContent = reviewingThisShot ? "■ 停止终审" : "终审";
    elements.reviewShotVideoPrompt.disabled = !reviewingThisShot && (shotBusy || Boolean(activeShotPromptReviewController));
  }
  const panel = elements.shotPromptFinalReviewPanel;
  if (!panel) return;
  const entry = shotPromptReviewStateByShot.get(shotPromptReviewKey(variantId, shotId));
  if (!entry || entry.dismissed || !entry.finalReview?.applied) {
    panel.classList.add("hidden");
    panel.dataset.reviewMode = "";
    panel.innerHTML = "";
    storyboardCanvas?.setContinuityWarning?.(false);
    return;
  }
  const checklist = Array.isArray(entry.finalReview.checklist) ? entry.finalReview.checklist : [];
  const rawWarnings = Array.isArray(entry.finalReview.connectionWarnings) ? entry.finalReview.connectionWarnings : [];
  const hasContinuityNow = Boolean(storyboardCanvas?.hasContinuity?.(shotId));
  const warnings = entry.continuityDisconnected && !hasContinuityNow
    ? rawWarnings.filter(item => !/尾帧/u.test(String(item || "")))
    : rawWarnings;
  const hasTailWarning = warnings.some(item => /尾帧/u.test(String(item || "")));
  const canDisconnectTail = hasTailWarning && hasContinuityNow;
  storyboardCanvas?.setContinuityWarning?.(canDisconnectTail);

  const fixedCount = checklist.filter(item => item.status === "fixed").length;
  const warnCount = checklist.filter(item => item.status === "warning").length + warnings.length;
  const summaryParts = [];
  if (warnings.length) summaryParts.push(`⚠ ${warnings.length} 条连线提醒`);
  if (fixedCount) summaryParts.push(`精修 ${fixedCount} 项`);
  if (!warnings.length && !fixedCount) summaryParts.push(warnCount ? `发现 ${warnCount} 项提醒` : `6 项全部通过`);
  const summaryText = `终审 · ${summaryParts.join(" · ")}${entry.showingInitial ? "（初稿）" : ""}`;
  const canToggleDraft = Boolean(entry.initialVideoPrompt && entry.reviewedVideoPrompt && entry.initialVideoPrompt !== entry.reviewedVideoPrompt);
  const badgeMeta = (status) => {
    if (status === "fixed") return { cls: "is-fixed", text: "已修" };
    if (status === "warning") return { cls: "is-warning", text: "提醒" };
    return { cls: "is-pass", text: "通过" };
  };
  panel.classList.remove("hidden");
  panel.dataset.reviewMode = warnings.length ? "alert" : (entry.expanded ? "popover" : "compact");
  panel.innerHTML = `
    <div class="shot-prompt-final-review-head">
      <span class="shot-prompt-final-review-title">${escape(summaryText)}</span>
      <span class="shot-prompt-final-review-actions">
        ${canDisconnectTail ? `<button type="button" class="is-disconnect-tail" data-shot-review-action="disconnect-continuity">断开尾帧</button>` : ""}
        ${canToggleDraft ? `<button type="button" data-shot-review-action="toggle-draft">${entry.showingInitial ? "精修稿" : "看初稿"}</button>` : ""}
        <button type="button" data-shot-review-action="toggle-expand">${entry.expanded ? "收起清单" : "6 维清单"}</button>
        <button type="button" data-shot-review-action="dismiss" aria-label="关闭终审报告">×</button>
      </span>
    </div>
    ${warnings.length ? `<div class="shot-prompt-final-review-warnings">${warnings.map(item => `<div>⚠ ${escape(item)}</div>`).join("")}</div>` : ""}
    ${entry.expanded ? `<ul class="shot-prompt-final-review-list">${checklist.map(item => {
      const badge = badgeMeta(item.status);
      return `<li class="shot-prompt-final-review-item"><span class="shot-prompt-review-badge ${badge.cls}">${badge.text}</span><strong>${escape(item.dimension)}</strong><span>${escape(item.detail)}</span></li>`;
    }).join("")}</ul>` : ""}
  `;
}

async function runManualShotPromptReview() {
  const shotId = state.shotVideoGeneration.shotId || "";
  if (activeShotPromptReviewController) {
    activeShotPromptReviewController.abort();
    return;
  }
  const context = shotFrameContext(shotId);
  if (!context?.variant) return setShotVideoStatus("没有找到对应镜头。", "error");
  if (oneSentenceEditBlocksShot(shotId)) {
    return setShotVideoStatus("这一镜的提示词修改稿还没处理：先采纳或放弃，再进行终审。", "error");
  }
  const draftPrompt = elements.shotVideoPromptPreview.value.trim();
  if (!draftPrompt) return setShotVideoStatus("请先起草或输入本镜提示词后再终审。", "error");
  if (storyboardCanvas?.imagePending(shotId)) {
    return setShotVideoStatus("本镜连接的图片正在准备，请等图片就绪后再终审。", "error");
  }
  const workspaceEpoch = browserWorkspace.epoch;
  const variantId = context.variant.id;
  const productionContext = currentPlanProductionContext(variantId);
  const target = shotPromptTarget(shotVideoSetting());
  const images = currentPromptImages(context);
  const videos = currentPromptVideos(context);
  const audios = currentPromptAudios(context);
  const controller = new AbortController();
  activeShotPromptReviewController = controller;
  activeShotPromptReviewShotId = shotId;
  elements.shotVideoPromptPreview.disabled = true;
  $("#regenerateShotVideoPrompt").disabled = true;
  renderShotPromptFinalReviewPanel();
  storyboardCanvas?.syncPromptReader?.();
  setShotVideoStatus((videos.length || audios.length) ? "AI 正在对照当前参考素材终审本镜提示词…" : "AI 正在对照当前参考图终审本镜提示词…", "active", { shotId });
  try {
    const referenceImages = images.length ? await preparePromptImages(images) : [];
    const referenceVideos = videos.length ? await preparePromptVideos(videos) : [];
    const referenceAudios = audios;
    if (controller.signal.aborted) throw Object.assign(new Error("已停止本镜提示词终审。"), { name: "AbortError" });
    const result = await api("/api/shot-video-prompt/review", {
      variantId,
      shotId,
      productionContext,
      draftPrompt,
      ...(referenceImages.length ? { referenceImages } : {}),
      ...(referenceVideos.length ? { referenceVideos } : {}),
      ...(referenceAudios.length ? { referenceAudios } : {}),
      videoProvider: target.provider,
      videoModel: target.model
    }, { signal: controller.signal });
    if (!browserWorkspace.isCurrent(workspaceEpoch) || !state.shotVideoGeneration.open || state.shotVideoGeneration.shotId !== shotId) return;
    const warnings = Array.isArray(result.finalReview?.connectionWarnings) ? result.finalReview.connectionWarnings : [];
    const fixedCount = Number(result.finalReview?.fixedCount) || 0;
    const warningCount = Number(result.finalReview?.warningCount) || warnings.length;
    shotPromptReviewStateByShot.set(shotPromptReviewKey(variantId, shotId), {
      finalReview: result.finalReview,
      initialVideoPrompt: String(result.initialVideoPrompt || draftPrompt),
      reviewedVideoPrompt: String(result.videoPrompt || draftPrompt),
      showingInitial: false,
      expanded: warningCount > 0 || fixedCount > 0,
      dismissed: false
    });
    if (typeof result.videoPrompt === "string" && result.videoPrompt.trim()) {
      elements.shotVideoPromptPreview.value = result.videoPrompt;
      storyboardCanvas?.refreshMaterials();
      markCanvasChanged();
      syncCanvasGenerateButton();
    }
    storyboardCanvas?.flashPromptReviewDone?.();
    const statusMsg = warnings.length
      ? `终审完成：发现 ${warnings.length} 条连线提醒，已精修 ${fixedCount} 项。`
      : fixedCount
        ? `终审完成：已精修 ${fixedCount} 项，可直接核对后生成视频。`
        : "终审完成：6 项排雷全部通过。";
    setShotVideoStatus(statusMsg, warnings.length ? "error" : "", { shotId });
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (error?.name === "AbortError" || controller.signal.aborted) {
      setShotVideoStatus("已停止本镜提示词终审。", "", { shotId });
    } else {
      setShotVideoStatus(error.message || "单镜提示词终审失败，请重试。", "error", { shotId });
    }
  } finally {
    if (activeShotPromptReviewController === controller) {
      activeShotPromptReviewController = null;
      activeShotPromptReviewShotId = "";
    }
    if (browserWorkspace.isCurrent(workspaceEpoch)) {
      const shotBusy = isShotVideoRunning(shotId, variantId);
      elements.shotVideoPromptPreview.disabled = shotBusy;
      $("#regenerateShotVideoPrompt").disabled = shotBusy;
      renderShotPromptFinalReviewPanel();
      storyboardCanvas?.syncPromptReader?.();
    }
  }
}

async function evaluateAllReferenceAssets(shotId, formState = state.shotVideoGeneration) {
  const context = shotFrameContext(shotId);
  if (!context) return { ok: false, message: "没有找到对应镜头。" };
  if (storyboardCanvas?.imagePending(shotId)) {
    return {ok:false,message:"本镜连接的图片正在准备中，完成后即可生成视频。"};
  }
  const assets = allReferenceAssetDescriptors(shotId, formState);
  const counts = referenceAssetCounts(assets);
  const videoSetting = formState.videoSetting || shotVideoSetting();
  const descriptorIssue = validateAllReferenceAssetDescriptors(assets, counts, currentShotReferenceLimits(videoSetting));
  if (storyboardCanvas && !counts.image && !counts.video) {
    return { ok: false, status: "missing_visual_reference", message: descriptorIssue };
  }
  const videoProvider = videoSetting.provider;
  const issue = (videoProvider === "LocalH3" && counts.video && "本地 H3 不支持参考视频，请断开视频参考或切换模型。")
    || (videoProvider === "MetaAI" && metaVideoReferenceIssue(assets))
    || (videoProvider === "GeminiOmni" && geminiOmniReferenceIssue(assets))
    || (videoProvider === "Veo" && (
      veoReferenceIssue(assets, { model: videoSetting.model })
      || veoDurationConstraintIssue({
        durationSeconds: context.shot?.durationSeconds,
        resolution: shotVideoResolutionState(videoSetting).selected,
        hasReferenceImages: assets.some((asset) => asset.mediaType === "image")
      })
    )) || descriptorIssue;
  if (issue) return { ok: false, message: issue };
  return {
    ok: true,
    status: "ready",
    message: `全能参考已就绪：${counts.image} 图、${counts.video} 视频、${counts.audio} 音频。它们只作为参考，不会被解释为精确首帧或尾帧。`
  };
}

function closeShotVideoGenerator() {
  if (state.shotVideoGeneration.running) return setShotVideoStatus("镜头视频仍在生成中，完成后再关闭。", "active");
  // 一句话修改：写稿和签发期间不能关；修改稿等着决定时，关掉就是放弃，先问一句。
  const edit = oneSentenceEdit;
  if (edit?.target === "shotPrompt" && edit.shotId === state.shotVideoGeneration.shotId) {
    if (edit.status === "writing" || edit.adopting) return setShotVideoStatus("正在按你的话改这一镜的提示词，处理完再关闭。", "active");
    if (oneSentenceEditPending()) {
      if (!window.confirm("这一镜的提示词修改稿还没有采纳，关掉弹窗就是放弃它。确定关掉吗？")) return undefined;
      discardOneSentenceEdit();
    } else {
      oneSentenceEdit = null;
      scheduleDirectorAgentRefresh();
    }
  }
  state.shotVideoGeneration.open = false;
  state.shotVideoGeneration.validationRevision += 1;
  elements.shotVideoModal.classList.add("hidden");
  elements.shotVideoModal.setAttribute("aria-hidden", "true");
  renderOneSentenceEditHosts();
}

async function confirmGenerateShotVideo() {
  const workspaceEpoch = browserWorkspace.epoch;
  const shotId = state.shotVideoGeneration.shotId;
  const context = shotFrameContext(shotId);
  const variantId = context?.variant?.id;
  const runKey = shotVideoResultKey(variantId, shotId);
  if (syncShotVideoTaskStatus() && isShotVideoRunning(shotId, variantId)) return;
  if (isShotVideoRunning(shotId, variantId)) return;
  const previewValidation = storyboardCanvas && canvasView?.referenceValidation;
  if (previewValidation?.status === "missing_visual_reference") {
    return showMissingReferenceNotice(shotId, previewValidation.message);
  }
  if (oneSentenceEditBlocksShot(shotId)) {
    return setShotVideoStatus("这一镜的提示词修改稿还没处理：先采纳或放弃，再生成视频。", "error");
  }
  const prompt = currentShotInputPrompt();
  if (!prompt) return setShotVideoStatus("视频提示词不能为空。", "error");
  if (!context) return setShotVideoStatus("没有找到对应镜头。", "error");
  if (state.shotVideoGeneration.promptKey !== currentStoryboardPromptKey(context)) return setShotVideoStatus("分镜或模型已变化，请先重新生成本镜提示词。", "error");
  const promptKey = state.shotVideoGeneration.promptKey;
  const promptOverride = runtimePromptOverride(prompt);
  const snapshot = {
    excludedVoiceIds: [...excludedShotVoiceIds(shotId)],
    referenceAssets: structuredClone(state.shotVideoGeneration.referenceAssets || []),
    dialogueDriveAudio: state.shotVideoGeneration.dialogueDriveAudio ? structuredClone(state.shotVideoGeneration.dialogueDriveAudio) : null,
    outputAspectRatio: state.shotVideoGeneration.outputAspectRatio,
    resolutionFields: shotVideoResolutionRequestFields(),
    localH3SkipContextIr: Boolean(state.shotVideoGeneration.localH3SkipContextIr),
    videoSetting: shotVideoSetting(),
    descriptors: null
  };
  const validation = await evaluateAllReferenceAssets(shotId, snapshot);
  if (!browserWorkspace.isCurrent(workspaceEpoch) || isShotVideoRunning(shotId, variantId) || promptKey !== state.shotVideoGeneration.promptKey || state.shotVideoGeneration.shotId !== shotId) return;
  if (storyboardCanvas && validation.status === "missing_visual_reference") return showMissingReferenceNotice(shotId, validation.message);
  if (!validation.ok) return setShotVideoStatus(validation.message, "error", { shotId });
  const resolution = shotVideoResolutionState(snapshot.videoSetting);
  if (!resolution.ready) return setShotVideoStatus(shotVideoResolutionNotReadyText(resolution), "error", { shotId });
  snapshot.descriptors = allReferenceAssetDescriptors(shotId, snapshot);
  const count = Math.max(1, Math.min(4, Number(elements.shotVideoCount.value) || 1));
  state.shotVideoGeneration.count = count;
  activeShotVideoSubmissions.add(runKey);
  setShotVideoGeneratorRunning(true);
  setShotVideoStatus(`${shotVideoProviderLabel(snapshot.videoSetting.provider)} 正在生成 ${count} 条视频候选…`, "active", { shotId });
  try {
    await generateShotVideo(shotId, promptOverride, { count, promptKey, variantId, snapshot, throwOnError: true });
    assertWorkspaceCurrent(workspaceEpoch);
    const actualCount = shotVideoStateItem(shotId, variantId)?.result?.videos?.length || count;
    const boundaryWarning = shotVideoStateItem(shotId, variantId)?.boundaryWarning || "";
    const readyMessage = `已生成 ${actualCount} 条视频候选，可选择一条设为当前镜头视频。${boundaryWarning}`;
    const readyTone = boundaryWarning ? "warn" : "ready";
    const viewingSame = state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === shotId && selectedVariant()?.id === variantId;
    if (viewingSame && promptKey === state.shotVideoGeneration.promptKey) setShotVideoStatus(readyMessage, readyTone, { shotId });
    else notifyShotVideoToast(readyMessage, readyTone, shotId);
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    const errorMessage = isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "镜头视频生成失败";
    const errorTone = isTaskCapacityError(error) ? "warn" : "error";
    const viewingSame = state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === shotId && selectedVariant()?.id === variantId;
    if (viewingSame && promptKey === state.shotVideoGeneration.promptKey) setShotVideoStatus(errorMessage, errorTone, { shotId });
    else notifyShotVideoToast(errorMessage, errorTone, shotId);
  } finally {
    activeShotVideoSubmissions.delete(runKey);
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    const viewingSame = state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === shotId && selectedVariant()?.id === variantId;
    if (viewingSame) setShotVideoGeneratorRunning(isShotVideoRunning(shotId, variantId));
    storyboardCanvas?.refreshMaterials();
    if (canvasBilling) void canvasBilling.refresh(true);
  }
}

function supportsH3Dialogue({ provider, model } = shotVideoSetting()) {
  // LibTV exposes reference mode on H3 and H3 Highspeed. H3 Max only accepts frame inputs.
  return provider === "MiniMax" || provider === "LocalH3"
    || (provider === "LibTV" && ["minimax-hailuo-h3", "minimax-h3-hs"].includes(String(model).toLowerCase()));
}

function shotHasDialogueLines(shotId) {
  const context = shotFrameContext(shotId);
  const beats = Array.isArray(context?.shot?.beats) ? context.shot.beats : [];
  return beats.some((beat) => Array.isArray(beat?.dialogue) && beat.dialogue.some((line) => String(line?.text || "").trim()));
}

function parseDialogueTimingPreview(timing = "", beatStart = 0, beatEnd = 0) {
  const raw = String(timing || "").trim();
  const baseStart = Number.isFinite(Number(beatStart)) && Number(beatStart) >= 0 ? Number(beatStart) : 0;
  const baseEnd = Number.isFinite(Number(beatEnd)) && Number(beatEnd) >= baseStart ? Number(beatEnd) : 0;
  if (!raw || raw === "片段内") return { startSeconds: baseStart, actionCue: "" };
  let matchedText = "";
  let parsedStart = Number.NaN;
  const rangeSecMatch = raw.match(/(?:^|[\s，,；;])(\d{1,2}(?:\.\d{1,2})?)\s*[-~～—–]\s*(\d{1,2}(?:\.\d{1,2})?)\s*(?:秒|s(?![A-Za-z0-9_]))(?!(?:后|以后|之后))/iu);
  const rangeClockMatch = !rangeSecMatch
    ? raw.match(/(?:^|[\s，,；;])(\d{1,2}:\d{1,2}(?:\.\d{1,3})?)\s*[-~～—–]\s*(\d{1,2}:\d{1,2}(?:\.\d{1,3})?)/u)
    : null;
  const singleClockMatch = (!rangeSecMatch && !rangeClockMatch)
    ? raw.match(/(?:^|[\s，,；;@]|at\s+)(\d{1,2}:\d{1,2}(?:\.\d{1,3})?)/iu)
    : null;
  const singleSecMatch = (!rangeSecMatch && !rangeClockMatch && !singleClockMatch)
    ? raw.match(/(?:^|[\s，,；;])(?:第\s*|at\s+)?(\d{1,2}(?:\.\d{1,2})?)\s*(?:秒|s(?![A-Za-z0-9_]))(?!(?:后|以后|之后))/iu)
    : null;
  const parseClock = (tok) => {
    const m = String(tok || "").match(/^(\d{1,2}):(\d{1,2}(?:\.\d{1,3})?)$/u);
    return m ? Number(m[1]) * 60 + Number(m[2]) : Number.NaN;
  };
  if (rangeSecMatch && !/(?:过|再过|停留|约)\s*$/u.test(raw.slice(0, rangeSecMatch.index))) {
    matchedText = rangeSecMatch[0];
    parsedStart = Number(rangeSecMatch[1]);
  } else if (rangeClockMatch) {
    matchedText = rangeClockMatch[0];
    parsedStart = parseClock(rangeClockMatch[1]);
  } else if (singleClockMatch) {
    matchedText = singleClockMatch[0];
    parsedStart = parseClock(singleClockMatch[1]);
  } else if (singleSecMatch && !/(?:过|再过|停留|约)\s*$/u.test(raw.slice(0, singleSecMatch.index))) {
    matchedText = singleSecMatch[0];
    parsedStart = Number(singleSecMatch[1]);
  }
  const validStart = Number.isFinite(parsedStart) && parsedStart >= 0 && parsedStart <= 15
    && (baseEnd <= baseStart || (parsedStart >= Math.max(0, baseStart - 0.5) && parsedStart <= baseEnd));
  const actionCue = (matchedText && validStart ? raw.replace(matchedText, " ") : raw)
    .replace(/^[，,、：:;；\s—–-]+|[，,、：:;；\s—–-]+$/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return {
    startSeconds: validStart ? parsedStart : baseStart,
    actionCue: actionCue === "片段内" ? "" : actionCue
  };
}

function shotDialogueLinesWithDelivery(context) {
  const shot = context?.shot;
  const variantId = context?.variant?.id;
  const fullStory = variantId ? state.fullStories?.[variantId] : null;
  const scenes = Array.isArray(fullStory?.sceneScript) ? fullStory.sceneScript : [];
  const pool = [];
  for (const scene of scenes) {
    const sceneId = String(scene?.sceneId || "").trim();
    for (const item of Array.isArray(scene?.dialogue) ? scene.dialogue : []) {
      const line = String(item?.line ?? item?.text ?? "").trim();
      if (!line) continue;
      pool.push({
        sceneId,
        speaker: String(item?.speaker || "").trim(),
        line,
        deliveryOrSubtext: String(item?.deliveryOrSubtext ?? item?.delivery ?? "").trim(),
        used: false
      });
    }
  }
  const matchStoryDelivery = (speaker, text, sceneIds) => {
    if (!pool.length) return "";
    const idSet = new Set((sceneIds || []).map((id) => String(id || "").trim()).filter(Boolean));
    const candidates = [
      (e) => !e.used && idSet.has(e.sceneId) && e.speaker === speaker && e.line === text,
      (e) => !e.used && idSet.has(e.sceneId) && e.line === text,
      (e) => !e.used && e.speaker === speaker && e.line === text,
      (e) => !e.used && e.line === text,
      (e) => idSet.has(e.sceneId) && e.speaker === speaker && e.line === text,
      (e) => e.speaker === speaker && e.line === text,
      (e) => e.line === text
    ];
    for (const predicate of candidates) {
      const found = pool.find(predicate);
      if (found) {
        found.used = true;
        return found.deliveryOrSubtext;
      }
    }
    return "";
  };
  const rows = [];
  const shotSceneIds = Array.isArray(shot?.sourceSceneIds) ? shot.sourceSceneIds : [];
  for (const beat of Array.isArray(shot?.beats) ? shot.beats : []) {
    const beatSceneIds = Array.isArray(beat?.sourceSceneIds) && beat.sourceSceneIds.length ? beat.sourceSceneIds : shotSceneIds;
    for (const item of Array.isArray(beat?.dialogue) ? beat.dialogue : []) {
      const text = String(item?.text || "").trim();
      if (!text) continue;
      const speaker = String(item?.speaker || "").trim();
      const timingCue = parseDialogueTimingPreview(item?.timing || "", beat?.startSeconds, beat?.endSeconds);
      const baseDelivery = String(item?.deliveryOrSubtext || item?.delivery || "").trim()
        || matchStoryDelivery(speaker, text, beatSceneIds);
      const index = rows.length;
      const override = state.shotVideoGeneration.ttsLineOverrides?.[`${shot?.shotId || ""}:${index}`] || {};
      rows.push({
        index,
        speaker,
        text,
        startSeconds: timingCue.startSeconds,
        actionCue: timingCue.actionCue,
        delivery: override.delivery !== undefined ? String(override.delivery).trim() : baseDelivery,
        voice: String(override.voice || "").trim()
      });
    }
  }
  return rows;
}

function renderShotVideoH3Controls() {
  if (!elements.shotVideoH3Controls) return;
  const setting = shotVideoSetting();
  const provider = setting.provider;
  const h3 = supportsH3Dialogue(setting);
  elements.shotVideoH3Controls.classList.toggle("hidden", !h3);
  if (elements.shotVideoLocalH3SkipContextIrRow) {
    elements.shotVideoLocalH3SkipContextIrRow.classList.toggle("hidden", provider !== "LocalH3");
  }
  if (elements.shotVideoLocalH3SkipContextIr) {
    elements.shotVideoLocalH3SkipContextIr.checked = Boolean(state.shotVideoGeneration.localH3SkipContextIr);
    elements.shotVideoLocalH3SkipContextIr.disabled = state.shotVideoGeneration.running;
  }
  if (!h3) return;
  const catalog = state.ttsCatalog || {};
  const context = state.shotVideoGeneration.shotId ? shotFrameContext(state.shotVideoGeneration.shotId) : null;
  const hasVoiceCloneClip = Boolean(
    context
    && shotRelatedCharacterAudioClips(context.shot, context.plan?.characterReferencePrompts || []).length > 0
  );
  const availableProviders = ["MiniMax", "MiMo", "LocalTTS"].filter((name) => catalog[name]);
  if (!state.shotVideoGeneration.ttsProvider || !availableProviders.includes(state.shotVideoGeneration.ttsProvider)) {
    state.shotVideoGeneration.ttsProvider = (hasVoiceCloneClip && catalog.MiMo?.configured)
      ? "MiMo"
      : (availableProviders.find((name) => catalog[name]?.configured) || availableProviders[0] || "MiniMax");
  }
  const activeTts = state.shotVideoGeneration.ttsProvider;
  if (elements.shotVideoTtsProvider) {
    elements.shotVideoTtsProvider.innerHTML = availableProviders.map((name) => {
      const info = catalog[name] || {};
      const suffix = info.configured ? "" : "（未配置）";
      return `<option value="${escape(name)}"${name === activeTts ? " selected" : ""}>${escape((info.label || name) + suffix)}</option>`;
    }).join("");
    elements.shotVideoTtsProvider.value = activeTts;
    elements.shotVideoTtsProvider.disabled = state.shotVideoGeneration.running || state.shotVideoGeneration.ttsSynthesizing;
  }
  const voices = Array.isArray(catalog[activeTts]?.voices) && catalog[activeTts].voices.length
    ? catalog[activeTts].voices
    : [{ id: catalog[activeTts]?.defaultVoice || "default", label: catalog[activeTts]?.defaultVoice || "默认音色" }];
  if (!state.shotVideoGeneration.ttsVoice || !voices.some((v) => v.id === state.shotVideoGeneration.ttsVoice)) {
    state.shotVideoGeneration.ttsVoice = catalog[activeTts]?.defaultVoice || voices[0].id;
  }
  if (elements.shotVideoTtsVoice) {
    elements.shotVideoTtsVoice.innerHTML = voices.map((voice) => (
      `<option value="${escape(voice.id)}"${voice.id === state.shotVideoGeneration.ttsVoice ? " selected" : ""}>${escape(voice.label || voice.id)}</option>`
    )).join("");
    elements.shotVideoTtsVoice.value = state.shotVideoGeneration.ttsVoice;
    elements.shotVideoTtsVoice.disabled = state.shotVideoGeneration.running || state.shotVideoGeneration.ttsSynthesizing;
  }
  if (elements.shotVideoTtsSpeed) {
    elements.shotVideoTtsSpeed.value = String(state.shotVideoGeneration.ttsSpeed || 1);
    elements.shotVideoTtsSpeed.disabled = state.shotVideoGeneration.running || state.shotVideoGeneration.ttsSynthesizing;
  }
  if (elements.shotVideoTtsVoiceClone) {
    elements.shotVideoTtsVoiceClone.checked = state.shotVideoGeneration.ttsVoiceClone !== false;
    elements.shotVideoTtsVoiceClone.disabled = state.shotVideoGeneration.running || state.shotVideoGeneration.ttsSynthesizing;
  }
  const dialogueLines = context ? shotDialogueLinesWithDelivery(context) : [];
  if (elements.shotVideoTtsLines) {
    elements.shotVideoTtsLines.classList.toggle("hidden", !dialogueLines.length);
    if (!dialogueLines.length) {
      elements.shotVideoTtsLines.innerHTML = "";
    } else {
      const cloneSpeakers = new Set(
        shotRelatedCharacterAudioClips(context.shot, context.plan?.characterReferencePrompts || [])
          .map((item) => String(item.characterName || "").trim())
      );
      const useClone = state.shotVideoGeneration.ttsVoiceClone !== false;
      const disabledAttr = (state.shotVideoGeneration.running || state.shotVideoGeneration.ttsSynthesizing) ? " disabled" : "";
      elements.shotVideoTtsLines.innerHTML = dialogueLines.map((line) => {
        const lineVoice = voices.some((v) => v.id === line.voice) ? line.voice : "";
        const controlHtml = useClone && cloneSpeakers.has(line.speaker)
          ? `<span class="shot-video-tts-line-clone-tag">角色样音克隆</span>`
          : `<select data-tts-line-voice="${escape(line.index)}" aria-label="第 ${line.index + 1} 句音色"${disabledAttr}>
              <option value="">跟随默认音色</option>
              ${voices.map((v) => `<option value="${escape(v.id)}"${v.id === lineVoice ? " selected" : ""}>${escape(v.label || v.id)}</option>`).join("")}
            </select>`;
        const timeLabel = `${Number(line.startSeconds || 0).toFixed(1)}s${line.actionCue ? ` · ${line.actionCue}` : ""}`;
        return `<div class="shot-video-tts-line-item">
          <div class="shot-video-tts-line-head">
            <span class="shot-video-tts-line-speaker">${escape(line.speaker || "角色")}</span>
            <span class="shot-video-tts-line-text">“${escape(line.text)}”</span>
            <span class="shot-video-tts-line-time">${escape(timeLabel)}</span>
          </div>
          <div class="shot-video-tts-line-controls">
            ${controlHtml}
            <input type="text" data-tts-line-delivery="${escape(line.index)}" value="${escape(line.delivery)}" placeholder="语气/情绪提示（自动取自剧情括号说明）" aria-label="第 ${line.index + 1} 句语气提示"${disabledAttr}>
          </div>
        </div>`;
      }).join("");
    }
  }
  const hasDialogue = dialogueLines.length > 0;
  if (elements.synthesizeShotDialogueAudio) {
    elements.synthesizeShotDialogueAudio.disabled = state.shotVideoGeneration.running
      || state.shotVideoGeneration.ttsSynthesizing
      || !hasDialogue;
    elements.synthesizeShotDialogueAudio.textContent = state.shotVideoGeneration.ttsSynthesizing
      ? "正在合成对白音频…"
      : hasDialogue ? "合成对白驱动音频" : "本镜无对白";
  }
  const driveAudio = state.shotVideoGeneration.dialogueDriveAudio;
  if (elements.clearShotDialogueDriveAudio) {
    elements.clearShotDialogueDriveAudio.classList.toggle("hidden", !driveAudio);
    elements.clearShotDialogueDriveAudio.disabled = state.shotVideoGeneration.running || state.shotVideoGeneration.ttsSynthesizing;
  }
  if (elements.shotVideoDialogueDrivePlayer) {
    elements.shotVideoDialogueDrivePlayer.classList.toggle("hidden", !driveAudio);
    if (driveAudio?.dataUrl) elements.shotVideoDialogueDrivePlayer.src = driveAudio.dataUrl;
    else {
      elements.shotVideoDialogueDrivePlayer.pause?.();
      elements.shotVideoDialogueDrivePlayer.removeAttribute?.("src");
    }
  }
}

async function synthesizeShotDialogueDriveAudio() {
  const workspaceEpoch = browserWorkspace.epoch;
  const shotId = state.shotVideoGeneration.shotId;
  const context = shotFrameContext(shotId);
  if (!context) return;
  const provider = state.shotVideoGeneration.ttsProvider || "MiniMax";
  const voice = state.shotVideoGeneration.ttsVoice || "";
  const speed = Number(state.shotVideoGeneration.ttsSpeed) || 1;
  const useCharacterVoiceClone = state.shotVideoGeneration.ttsVoiceClone !== false;
  const activeVoices = Array.isArray(state.ttsCatalog?.[provider]?.voices) ? state.ttsCatalog[provider].voices : [];
  const lineRows = shotDialogueLinesWithDelivery(context);
  const linesOverride = lineRows.map((line) => ({
    ...(line.delivery ? { delivery: line.delivery, stylePrompt: line.delivery } : {}),
    ...(line.voice && activeVoices.some((v) => v.id === line.voice) ? { voice: line.voice } : {})
  }));
  const ttsKey = shotVideoResultKey(context.variant?.id, shotId);
  activeShotTtsShots.add(ttsKey);
  state.shotVideoGeneration.ttsSynthesizing = true;
  renderShotVideoH3Controls();
  if (elements.shotVideoTtsStatus) {
    elements.shotVideoTtsStatus.textContent = `正在用 ${provider} 合成对白驱动音频…`;
    elements.shotVideoTtsStatus.className = "shot-video-resolution-hint";
  }
  try {
    const result = await api("/api/shot-video/synthesize-dialogue-audio", {
      productionContext: currentPlanProductionContext(context.variant.id),
      selectedVariantId: context.variant.id,
      shotId: context.shot.shotId,
      animationPromptSchemaVersion: context.plan.promptSchemaVersion || "",
      provider,
      voice,
      speed,
      useCharacterVoiceClone,
      ...(linesOverride.length ? { linesOverride } : {})
    });
    assertWorkspaceCurrent(workspaceEpoch);
    const audio = result?.audio || result;
    if (!audio?.dataUrl) throw new Error("服务端未返回有效对白驱动音频。");
    if (state.shotVideoGeneration.shotId !== shotId) {
      if (storyboardCanvas) {
        const promptKey = currentStoryboardPromptKey(context);
        const targetDraft = canvasDrafts.get(promptKey)
          || [...canvasDrafts.values()].reverse().find((item) => item.shotId === shotId);
        if (targetDraft) {
          targetDraft.dialogueDriveAudio = audio;
          markCanvasChanged();
        }
      }
      return;
    }
    state.shotVideoGeneration.dialogueDriveAudio = audio;
    if (elements.shotVideoTtsStatus) {
      const warnText = Array.isArray(audio.warnings) && audio.warnings.length ? `（${audio.warnings.join("；")}）` : "";
      const deliveryCount = Array.isArray(audio.segments)
        ? audio.segments.filter((seg) => String(seg?.delivery || "").trim()).length
        : lineRows.filter((line) => line.delivery).length;
      const deliveryHint = deliveryCount > 0 ? `（已带上 ${deliveryCount} 句语气提示）` : "";
      elements.shotVideoTtsStatus.textContent = `已生成 ${audio.durationSeconds.toFixed(2)} 秒对白驱动音轨${deliveryHint}，提交时将作为 <Audio 1> 直驱表演并抑制电音。${warnText}`;
      elements.shotVideoTtsStatus.className = `shot-video-resolution-hint${warnText ? " warn" : ""}`;
    }
    await updateShotVideoGeneratorPreview({ preservePrompt: true });
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (state.shotVideoGeneration.shotId === shotId && elements.shotVideoTtsStatus) {
      elements.shotVideoTtsStatus.textContent = error.message || "对白驱动音频合成失败。";
      elements.shotVideoTtsStatus.className = "shot-video-resolution-hint warn";
    }
  } finally {
    activeShotTtsShots.delete(ttsKey);
    if (browserWorkspace.isCurrent(workspaceEpoch) && state.shotVideoGeneration.shotId === shotId) {
      state.shotVideoGeneration.ttsSynthesizing = false;
      renderShotVideoH3Controls();
    }
  }
}

function clearShotDialogueDriveAudio() {
  state.shotVideoGeneration.dialogueDriveAudio = null;
  if (elements.shotVideoTtsStatus) {
    elements.shotVideoTtsStatus.textContent = "已清除合成的对白驱动音频。";
    elements.shotVideoTtsStatus.className = "shot-video-resolution-hint";
  }
  updateShotVideoGeneratorPreview({ preservePrompt: true });
}

function toggleUploadedAudioDriveSource(assetId) {
  if (!supportsH3Dialogue() || state.shotVideoGeneration.running) return;
  let changed = false;
  state.shotVideoGeneration.referenceAssets = state.shotVideoGeneration.referenceAssets.map((asset) => {
    if (String(asset.id) !== String(assetId) || asset.mediaType !== "audio") return asset;
    changed = true;
    const nextSource = asset.source === "dialogue_drive_audio" ? "upload" : "dialogue_drive_audio";
    return { ...asset, source: nextSource };
  });
  if (changed) updateShotVideoGeneratorPreview({ preservePrompt: true });
}

function setShotVideoGeneratorRunning(running) {
  state.shotVideoGeneration.running = running;
  $("#shotVideoCanvasModel").disabled = running;
  $("#shotVideoCanvasParameters").disabled = running;
  elements.shotVideoCount.disabled = running;
  elements.shotVideoResolution.disabled = running;
  updateInsertTailFrameButton();
  elements.shotVideoReferenceInput.disabled = running;
  if (elements.shotVideoUploadShortcut) elements.shotVideoUploadShortcut.disabled = running;
  elements.shotVideoReferenceList.querySelectorAll("button").forEach(button => { button.disabled = running; });
  if (elements.shotVideoLibraryAudioButton) elements.shotVideoLibraryAudioButton.disabled = running;
  elements.shotVideoPromptPreview.disabled = running;
  elements.confirmGenerateShotVideo.disabled = running;
  if (storyboardCanvas) syncCanvasGenerateButton();
  elements.closeShotVideoModal.disabled = running;
  elements.confirmGenerateShotVideo.classList.toggle("running", running);
  elements.confirmGenerateShotVideo.querySelector("span").textContent = running ? "生成中…" : storyboardCanvas ? canvasGenerateShotVideoLabel() : `用 ${shotVideoProviderLabel()} 生成`;
  renderShotVideoH3Controls();
  storyboardCanvas?.refreshMaterials();
}

function setShotVideoStatus(message, tone = "", { shotId } = {}) {
  elements.shotVideoStatus.textContent = message;
  elements.shotVideoStatus.className = `story-status ${tone}`;
  if (storyboardCanvas) {
    notifyShotVideoToast(message, tone, shotId);
  }
}

function allReferenceAssetDescriptors(shotId, formState = state.shotVideoGeneration) {
  const context = shotFrameContext(shotId);
  if (!context) return [];
  const referenceAssets = Array.isArray(formState?.referenceAssets) ? formState.referenceAssets : [];
  const {images,videos,audios = [],omitted} = shotNodeInputs(storyboardCanvas && canvasView?.nodes, shotId);
  const matches = (type,name,slot) => slot.type === type && slot.name === name;
  const excluded = (type,name) => omitted.some(slot=>matches(type,name,slot));
  const uploads = [...referenceAssets.filter(a=> !excluded(a.slotType,a.slotName)
    && !images.some(i=>i.slotType && i.slotType === a.slotType && i.slotName === a.slotName)), ...images, ...videos, ...audios];
  const hasReplacement = (type, name) => excluded(type,name) || uploads.some(a => a.slotType === type && a.slotName === name);
  const assets = [];
  const h3Provider = supportsH3Dialogue(formState?.videoSetting || shotVideoSetting());
  const synthesizedDriveAudio = h3Provider ? formState?.dialogueDriveAudio : null;
  const hasUploadedDriveAudio = h3Provider && referenceAssets.some(
    (asset) => asset.mediaType === "audio" && asset.source === "dialogue_drive_audio"
  );
  if (synthesizedDriveAudio?.dataUrl) {
    assets.push({
      ...synthesizedDriveAudio,
      mediaType: "audio",
      source: "dialogue_drive_audio",
      synthesizedDriveAudio: true
    });
  }
  const characterReferences = context.plan.characterReferencePrompts || [];
  const references = shotRelatedCharacterReferences(context.shot, characterReferences);
  for (const reference of references) {
    if (reference?.referenceImageDataUrl && !hasReplacement("角色", reference.characterName)) {
      assets.push({
        id: `character-${reference.characterName || assets.length}`,
        mediaType: "image",
        name: `${reference.characterName || "角色"}参考图`,
        dataUrl: reference.referenceImageDataUrl,
        sizeBytes: 0,
        durationSeconds: 0,
        source: "character_reference",
        ...(storyboardCanvas ? { imageRole: "character", subjectName: reference.characterName } : {}),
        // 服务端仍会用 Plan 解析结果覆写这个值，这里只是让本地描述符与之一致。
        sourceCharacterName: reference.characterName || ""
      });
    }
  }
  if (!synthesizedDriveAudio && !hasUploadedDriveAudio) {
    const excludedVoices = formState.excludedVoiceIds ?? excludedShotVoiceIds(shotId);
    const clips = shotRelatedCharacterAudioClips(context.shot, characterReferences);
    for (const [index, { characterName, clip }] of clips.entries()) {
      const id = "character-audio-" + JSON.stringify([characterName, clip.id, index]);
      if (hasReplacement("角色音色", characterName) || excludedVoices.includes(id)) continue;
      assets.push({
        id,
        mediaType: "audio",
        name: `${characterName || "角色"} · ${clip.label}`,
        dataUrl: clip.dataUrl,
        sizeBytes: clip.sizeBytes,
        durationSeconds: clip.durationSeconds,
        source: "character_audio_reference",
        sourceCharacterName: characterName
      });
    }
  }
  // 场景参考图（2026-10-25）：按场次编号对上本镜的地点，排在角色图之后、用户上传之前。
  for (const reference of shotLocationReferences(context.plan, context.shot)) {
    if (hasReplacement("场景", reference.locationName)) continue;
    assets.push({
      id: `location-${reference.locationName}`,
      mediaType: "image",
      name: `${reference.locationName}场景参考图`,
      dataUrl: reference.referenceImageDataUrl,
      sizeBytes: 0,
      durationSeconds: 0,
      source: "location_reference",
      ...(storyboardCanvas ? { imageRole: "location", subjectName: reference.locationName } : {}),
      // 服务端按分镜覆写这个值，这里只是让本地描述符与之一致。
      sourceLocationName: reference.locationName
    });
  }
  for (const asset of uploads) {
    if (!h3Provider && asset.source === "dialogue_drive_audio") {
      assets.push({ ...asset, source: "upload" });
      continue;
    }
    const slotRole = { "角色": "character", "场景": "location" }[asset.slotType];
    assets.push(asset.mediaType === "image" && !asset.imageRole && slotRole
      ? { ...asset, imageRole: slotRole, subjectName: asset.slotName } : asset);
  }
  return uniqueReferenceAssets(assets);
}

function uniqueReferenceAssets(assets) {
  const seen = new Set();
  return assets.filter((asset) => {
    const content = asset.dataUrl || asset.url || `${asset.source}:${asset.name}:${asset.id}`;
    const identity = asset.imageRole
      ? JSON.stringify([asset.imageRole, asset.subjectName || "", asset.cameraBeat, content])
      : asset.audioRole
        ? JSON.stringify(["audio", asset.audioRole, asset.subjectName || "", content])
        : content;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

function referenceAssetCounts(assets) {
  return assets.reduce((counts, asset) => {
    if (Object.hasOwn(counts, asset.mediaType)) {
      const referenceCount = Math.max(1, Math.round(Number(asset.referenceCount) || 1));
      counts[asset.mediaType] += referenceCount;
    }
    return counts;
  }, { image: 0, video: 0, audio: 0 });
}

function currentShotReferenceLimits(videoSetting = shotVideoSetting()) {
  return videoSetting?.provider === "Dreamina" ? dreaminaDirectVideoReferenceLimits(videoSetting.model) : null;
}

function validateAllReferenceAssetDescriptors(assets, counts = referenceAssetCounts(assets), referenceLimits = currentShotReferenceLimits()) {
  const limits = resolveAllReferenceLimits(referenceLimits);
  if (!counts.image && !counts.video) return counts.audio
    ? "全能参考模式至少需要一张图片或一段视频，不能只上传音频。"
    : "全能参考模式至少需要一张图片或一段视频。";
  if (limits.maxVideos === 0 && counts.video > 0) return "所选模型不支持参考视频，请断开视频参考或切换模型。";
  if (limits.maxAudios === 0 && counts.audio > 0) return "所选模型不支持参考音频，请移除参考音色或切换模型。";
  if (counts.image > limits.maxImages) return `全能参考图片最多 ${limits.maxImages} 张，当前 ${counts.image} 张。`;
  if (counts.video > limits.maxVideos) return `全能参考视频最多 ${limits.maxVideos} 段，当前 ${counts.video} 段。`;
  if (counts.audio > limits.maxAudios) return `全能参考音频最多 ${limits.maxAudios} 段，当前 ${counts.audio} 段。`;
  const totalCount = counts.image + counts.video + counts.audio;
  if (totalCount > limits.maxTotal) return `全能参考混合参考素材总数最多 ${limits.maxTotal} 项，当前 ${totalCount} 项。`;
  const videos = assets.filter((asset) => asset.mediaType === "video");
  const audios = assets.filter((asset) => asset.mediaType === "audio");
  const invalidVideo = videos.find((asset) => (
    asset.durationSeconds < limits.videoMinSeconds
    || asset.durationSeconds > limits.videoMaxSeconds
  ));
  if (invalidVideo) return `${invalidVideo.name} 时长必须在 ${limits.videoDisplayMinSeconds}–${limits.videoDisplayMaxSeconds} 秒之间。`;
  const invalidAudio = audios.find((asset) => (
    asset.durationSeconds < limits.audioMinSeconds
    || asset.durationSeconds > limits.audioMaxSeconds
  ));
  if (invalidAudio) return `${invalidAudio.name} 时长必须在 ${limits.audioDisplayMinSeconds}–${limits.audioDisplayMaxSeconds} 秒之间。`;
  if (videos.some((asset) => asset.sizeBytes > limits.videoMaxBytes)) return "单段参考视频不得超过 50MB。";
  // A lower bound only. The server measures the complete request after assembly.
  if (videos.length && assets.reduce((n, a) => n + (a.dataUrl?.startsWith("data:") ? a.dataUrl.length : 0), 0) >= ALL_REFERENCE_MAX_REQUEST_BYTES) {
    return "参考素材编码后已达 64MB 请求上限，请压缩视频或减少素材。";
  }
  const videoDuration = videos.reduce((sum, asset) => sum + Number(asset.durationSeconds || 0), 0);
  const audioDuration = audios.reduce((sum, asset) => sum + Number(asset.durationSeconds || 0), 0);
  if (videoDuration > limits.videoTotalSeconds) return `参考视频总时长不得超过 ${limits.videoDisplayTotalSeconds} 秒，当前 ${videoDuration.toFixed(2)} 秒。`;
  if (audioDuration > limits.audioTotalSeconds) return `参考音频总时长不得超过 ${limits.audioDisplayTotalSeconds} 秒，当前 ${audioDuration.toFixed(2)} 秒。`;
  return "";
}

async function readCanvasReferenceVideo(file) {
  const metadata = await inspectReferenceVideo(file, currentShotReferenceLimits());
  return {...metadata, mediaType:"video", name:file.name, sizeBytes:file.size, source:"upload",
    dataUrl:await readFileAsDataUrl(file)};
}

async function readCanvasReferenceAudio(file, targetNode = null) {
  const limits = currentShotReferenceLimits();
  const metadata = await inspectReferenceAudio(file, limits);
  const rawDataUrl = await readFileAsDataUrl(file);
  const dataUrl = normalizeReferenceAudioDataUrl(rawDataUrl, metadata.mimeType);
  const asset = {
    mediaType: "audio",
    name: file.name,
    sizeBytes: file.size,
    durationSeconds: metadata.durationSeconds,
    mimeType: metadata.mimeType,
    source: "upload",
    dataUrl
  };
  if (targetNode?.targets?.size) {
    for (const linkedShotId of targetNode.targets) {
      const existing = allReferenceAssetDescriptors(linkedShotId).filter(item => item.id !== targetNode.id);
      checkNewReferenceAudios(existing.filter(item => item.mediaType === "audio"), [asset]);
      const issue = validateAllReferenceAssetDescriptors([...existing, asset]);
      if (issue && !/至少需要一张图片或一段视频/u.test(issue)) throw new Error(issue);
    }
  }
  return asset;
}

function checkNewReferenceVideos(previous, added) {
  if (added.length && uniqueReferenceAssets([...previous, ...added]).length !== previous.length + added.length) {
    throw new Error("本镜已引用同一段视频，请勿重复添加。");
  }
}

function checkNewReferenceAudios(previous, added) {
  if (added.length && uniqueReferenceAssets([...previous, ...added]).length !== previous.length + added.length) {
    throw new Error("本镜已引用同一段音频，请勿重复添加。");
  }
}

async function addShotVideoReferenceFiles(files, slot = null) {
  const workspaceEpoch = browserWorkspace.epoch;
  const {promptKey, shotId} = state.shotVideoGeneration;
  const canvas = storyboardCanvas;
  const current = () => browserWorkspace.isCurrent(workspaceEpoch) && canvas === storyboardCanvas
    && state.shotVideoGeneration.open && shotId === state.shotVideoGeneration.shotId
    && promptKey === state.shotVideoGeneration.promptKey;
  try {
    const added = [];
    const nodeVideos = [];
    const nodeAudios = [];
    const resolvedLimits = resolveAllReferenceLimits(currentShotReferenceLimits());
    const maxVideos = resolvedLimits.maxVideos;
    const maxAudios = resolvedLimits.maxAudios;
    if (canvas && files.filter(file => referenceFileMediaType(file) === "video").length > maxVideos) {
      throw new Error(maxVideos === 0 ? "所选模型不支持参考视频，请切换模型后再添加。" : `全能参考视频最多 ${maxVideos} 段。`);
    }
    if (canvas && !slot && files.filter(file => referenceFileMediaType(file) === "audio").length > maxAudios) {
      throw new Error(maxAudios === 0 ? "所选模型不支持参考音频，请切换模型后再添加。" : `全能参考音频最多 ${maxAudios} 段。`);
    }
    for (const file of files) {
      const mediaType = referenceFileMediaType(file);
      if (!mediaType) throw new Error(`${file.name} 不是支持的图片、视频或音频文件。`);
      if (canvas && mediaType === "video") {
        if (slot) throw new Error("角色和场景图片槽不能使用视频，请点击「＋ 参考视频」。");
        const video = await readCanvasReferenceVideo(file);
        if (!current()) return;
        nodeVideos.push(video);
        continue;
      }
      if (canvas && mediaType === "audio" && !slot) {
        const audio = await readCanvasReferenceAudio(file);
        if (!current()) return;
        nodeAudios.push(audio);
        continue;
      }
      const durationSeconds = mediaType === "image" ? 0 : await browserMediaDuration(file, mediaType);
      added.push({
        id: `upload-${Date.now()}-${added.length}`,
        mediaType,
        name: file.name,
        dataUrl: await readFileAsDataUrl(file),
        sizeBytes: file.size,
        durationSeconds,
        source: "upload",
        ...(slot ? { slotName: slot.name, slotType: slot.type } : {})
      });
    }
    if (!current() || state.shotVideoGeneration.running || isShotVideoRunning(shotId)) return;
    const existing = state.shotVideoGeneration.referenceAssets.filter(a => !slot || a.slotType !== slot.type || a.slotName !== slot.name);
    const candidateAssets = [...existing, ...added];
    const linkedInputs = canvas ? shotNodeInputs(canvasView.nodes, shotId) : { videos: [], audios: [] };
    const prevVideos = uniqueReferenceAssets([...candidateAssets.filter(a => a.mediaType === "video"), ...linkedInputs.videos]);
    const prevAudios = uniqueReferenceAssets([...allReferenceAssetDescriptors(shotId).filter(a => a.mediaType === "audio")]);
    checkNewReferenceVideos(prevVideos, nodeVideos);
    checkNewReferenceAudios(prevAudios, nodeAudios);
    const issue = validateAllReferenceAssetDescriptors([
      ...candidateAssets.filter(a => a.mediaType !== "video" && a.mediaType !== "audio"),
      ...prevVideos,
      ...nodeVideos,
      ...prevAudios,
      ...nodeAudios
    ]);
    if (issue && !/至少需要一张图片或一段视频/u.test(issue)) throw new Error(issue);
    state.shotVideoGeneration.referenceAssets = candidateAssets;
    if (nodeVideos.length || nodeAudios.length) {
      if (nodeVideos.length) canvas.insertReferenceVideos(shotId, nodeVideos);
      if (nodeAudios.length) canvas.insertReferenceAudios(shotId, nodeAudios);
      return; // The node mutation refreshes the preview and saves the draft.
    }
    if (slot && storyboardCanvas) {
      const node = [...canvasView.nodes.values()].find(n=>n.home===state.shotVideoGeneration.shotId && n.slot?.type===slot.type && n.slot.name===slot.name);
      if (node) { delete node.removed; setNodeImage(node,null); node.targets.add(node.home); }
    }
    await updateShotVideoGeneratorPreview({ preservePrompt: true });
    if (slot && storyboardCanvas && added[0]?.mediaType === "image") {
      storyboardCanvas.syncEmptySlots([{ slotType: slot.type, slotName: slot.name, asset: added[0], excludeShotId: state.shotVideoGeneration.shotId }]);
    }
  } catch (error) {
    if (!current()) return;
    setShotVideoStatus(error.message || "无法添加全能参考素材。", "error", {shotId});
  }
}

function excludedShotVoiceIds(shotId) {
  return (canvasView || state.shotVideoGeneration).excludedVoicesByShot?.[shotId] || [];
}

function removeShotVideoReferenceAsset(assetId) {
  const { shotId, running } = state.shotVideoGeneration;
  if (running) return;
  const autoVoice = allReferenceAssetDescriptors(shotId)
    .find(asset => asset.id === assetId && asset.source === "character_audio_reference");
  if (autoVoice) {
    const owner = canvasView || state.shotVideoGeneration;
    owner.excludedVoicesByShot ??= {};
    owner.excludedVoicesByShot[shotId] = [...excludedShotVoiceIds(shotId), assetId];
    return updateShotVideoGeneratorPreview({ preservePrompt: true });
  }
  const node = storyboardCanvas && canvasView.nodes?.get(assetId);
  if (node) { node.targets.delete(state.shotVideoGeneration.shotId); }

  if (state.shotVideoGeneration.dialogueDriveAudio && String(state.shotVideoGeneration.dialogueDriveAudio.id) === String(assetId)) {
    state.shotVideoGeneration.dialogueDriveAudio = null;
  }
  state.shotVideoGeneration.referenceAssets = state.shotVideoGeneration.referenceAssets
    .filter((asset) => String(asset.id) !== String(assetId));
  updateShotVideoGeneratorPreview({ preservePrompt: true });
}

function referenceFileMediaType(file) {
  const type = String(file?.type || "").split("/", 1)[0];
  return ["image", "video", "audio"].includes(type) ? type : "";
}

function shotSpeakingCharacterNames(shot) {
  return [...new Set(
    (shot?.beats || [])
      .flatMap((beat) => (beat?.dialogue || []).map((line) => String(line?.speaker || "").trim()))
      .filter(Boolean)
  )];
}

async function pickShotVideoAudioFromLibrary({ preferredCharacter = "" } = {}) {
  const workspaceEpoch = browserWorkspace.epoch;
  const targetShotId = canvasView?.shotId || state.shotVideoGeneration.shotId;
  const context = shotFrameContext(targetShotId);
  if (!context) return setShotVideoStatus("请先选择一个镜头。", "error");
  if (isShotVideoRunning(targetShotId, context.variant?.id)) {
    return setShotVideoStatus("镜头正在生成，完成后可调整参考音色。", "active", { shotId: targetShotId });
  }
  const { shot, plan } = context;
  const promptKey = state.shotVideoGeneration.promptKey;
  const speakingNames = shotSpeakingCharacterNames(shot);
  const speakingSet = new Set(speakingNames);
  const shotCharNames = shotRelatedCharacterReferences(shot, plan.characterReferencePrompts || [])
    .map((ref) => String(ref.characterName || "").trim())
    .filter(Boolean);
  const allPlanChars = (plan.characterReferencePrompts || [])
    .map((ref) => String(ref.characterName || "").trim())
    .filter(Boolean);
  const orderedNames = [...new Set([...speakingNames, ...shotCharNames, ...allPlanChars])];
  const targetCharacters = orderedNames.map((name) => ({ name, speaking: speakingSet.has(name) }));
  const defaultTargetCharacter = preferredCharacter && orderedNames.includes(preferredCharacter)
    ? preferredCharacter
    : (speakingNames[0] || shotCharNames[0] || allPlanChars[0] || "");
  const matchNames = preferredCharacter
    ? [preferredCharacter]
    : (speakingNames.length ? speakingNames : shotCharNames.length ? shotCharNames : allPlanChars);

  const picked = await openLibraryAudioPicker({
    preferredSeries: planLibraryUi.series,
    matchNames,
    targetCharacters,
    defaultTargetCharacter,
    allowSyncAllSpeakingShots: Boolean(storyboardCanvas),
    primaryActionLabel: "用于本镜",
    title: `为 ${shot.shotId} 从资料库选参考音色`,
    subtitle: "直接试听并引用人物资料库里的参考音色（不作废画布已有镜头视频）",
    fetcher: (...args) => fetch(...args)
  });
  if (!picked || !browserWorkspace.isCurrent(workspaceEpoch)) return;
  if (promptKey !== state.shotVideoGeneration.promptKey || !state.shotVideoGeneration.open || state.shotVideoGeneration.shotId !== targetShotId) return;

  try {
    const boundChar = picked.targetCharacter && allPlanChars.includes(picked.targetCharacter)
      ? picked.targetCharacter
      : "";
    const durationSeconds = Number(picked.audioDurationSeconds) > 0 ? Number(picked.audioDurationSeconds) : 3;
    const sizeBytes = Number(picked.audioSizeBytes) > 0
      ? Number(picked.audioSizeBytes)
      : Math.ceil((picked.dataUrl.length * 3) / 4);
    const buildAsset = (suffix) => ({
      id: `library-audio-${Date.now()}-${suffix}`,
      mediaType: "audio",
      name: boundChar ? `${boundChar} · ${picked.facet || picked.audioName}` : `${picked.subject} · ${picked.facet || picked.audioName}`,
      dataUrl: picked.dataUrl,
      sizeBytes,
      durationSeconds,
      source: "upload",
      ...(boundChar ? { audioRole: "character", subjectName: boundChar, slotType: "角色音色", slotName: boundChar } : {})
    });
    const isSameBoundCharacter = (asset) => boundChar
      && asset?.mediaType === "audio"
      && (asset.slotType === "角色音色" || asset.audioRole === "character")
      && (asset.slotName === boundChar || asset.subjectName === boundChar);

    const existing = (state.shotVideoGeneration.referenceAssets || []).filter((asset) => !isSameBoundCharacter(asset));
    const candidateAssets = [...existing, buildAsset("cur")];
    const issue = validateAllReferenceAssetDescriptors(candidateAssets);
    if (issue && !/至少需要一张图片或一段视频/u.test(issue)) throw new Error(issue);

    state.shotVideoGeneration.referenceAssets = candidateAssets;

    let syncedCount = 0;
    const skippedShots = [];
    if (picked.scope === "all" && boundChar && storyboardCanvas) {
      for (const otherShot of plan.shotPlan || []) {
        if (otherShot.shotId === targetShotId) continue;
        if (!shotSpeakingCharacterNames(otherShot).includes(boundChar)) continue;
        const otherKey = currentStoryboardPromptKey({ variant: context.variant, plan, shot: otherShot });
        const draft = canvasDrafts.get(otherKey) || {
          shotId: otherShot.shotId,
          count: 1,
          resolutions: {},
          referenceAssets: [],
          dialogueDriveAudio: null,
          ttsLineOverrides: {},
          text: "",
          signedText: ""
        };
        const nextRefs = [
          ...(draft.referenceAssets || []).filter((asset) => !isSameBoundCharacter(asset)),
          buildAsset(syncedCount + 1)
        ];
        const otherIssue = validateAllReferenceAssetDescriptors(nextRefs);
        if (otherIssue && !/至少需要一张图片或一段视频/u.test(otherIssue)) {
          skippedShots.push(otherShot.shotId);
          continue;
        }
        canvasDrafts.set(otherKey, { ...draft, referenceAssets: nextRefs });
        syncedCount += 1;
      }
    }

    await updateShotVideoGeneratorPreview({ preservePrompt: true });
    if (storyboardCanvas) {
      markCanvasChanged();
    }
    if (picked.scope === "all" && boundChar) {
      const totalShots = syncedCount + 1;
      const skipNote = skippedShots.length ? `；${skippedShots.join("、")} 超出每镜音频上限已跳过` : "";
      setShotVideoStatus(`已为「${boundChar}」绑定参考音色，并同步到本片 ${totalShots} 个说话镜头${skipNote}（未作废已有视频）。`, skippedShots.length ? "warn" : "ready", { shotId: targetShotId });
    } else if (boundChar) {
      setShotVideoStatus(`已为本镜「${boundChar}」绑定参考音色（未作废已有视频）。`, "ready", { shotId: targetShotId });
    } else {
      setShotVideoStatus(`已添加资料库参考音色「${picked.subject} · ${picked.facet}」。`, "ready", { shotId: targetShotId });
    }
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    setShotVideoStatus(error.message || "引用资料库音色失败。", "error", { shotId: targetShotId });
  }
}

function browserMediaDuration(file, mediaType) {
  return new Promise((resolve, reject) => {
    const element = document.createElement(mediaType === "video" ? "video" : "audio");
    const url = URL.createObjectURL(file);
    const cleanup = () => URL.revokeObjectURL(url);
    element.preload = "metadata";
    element.addEventListener("loadedmetadata", () => {
      const duration = Number(element.duration);
      cleanup();
      if (!Number.isFinite(duration) || duration <= 0) reject(new Error(`无法读取 ${file.name} 的时长。`));
      else resolve(duration);
    }, { once: true });
    element.addEventListener("error", () => {
      cleanup();
      reject(new Error(`浏览器无法读取 ${file.name}。`));
    }, { once: true });
    element.src = url;
  });
}

function renderShotVideoReferenceList(shotId) {
  const context = shotFrameContext(shotId);
  const assets = allReferenceAssetDescriptors(shotId);
  const previousReference = previousShotVideoReferenceContext(shotId);
  const omitted = storyboardCanvas ? shotNodeInputs(canvasView.nodes, shotId).omitted : [];
  const missingCharacterNames = context
    ? missingShotCharacterReferenceNames(context.shot, context.plan?.characterReferencePrompts || [])
      .filter(name => !omitted.some(slot => slot.type === "角色" && slot.name === name)
        && !assets.some(a => a.imageRole === "character" && a.subjectName === name))
    : [];
  const missingCharacterNotice = missingCharacterNames.length
    ? (storyboardCanvas
      ? `<div class="sc-warn-chip" title="${escape(`本镜出场的「${missingCharacterNames.join("、")}」尚未设置人物参考图，直接生成容易跨镜换脸；建议先去分镜页生成并设为人物参考图。`)}"><i class="sc-warn-dot" aria-hidden="true"></i><span>缺角色参考图：${escape(missingCharacterNames.join("、"))}</span></div>`
      : `<p class="story-status warn">提醒：本镜出场的「${escape(missingCharacterNames.join("、"))}」尚未设置人物参考图，直接生成容易跨镜换脸；建议先去分镜页生成并设为人物参考图。</p>`)
    : "";
  const previousStateItem = context?.variant && previousReference.previousShot
    ? shotVideoStateItem(previousReference.previousShot.shotId, context.variant.id)
    : null;
  const continuityWarnings = context
    ? shotVideoContinuityWarnings({
        shot: context.shot,
        previousShot: previousReference.previousShot,
        previousAvailable: previousReference.available,
        includePreviousShotFrames: previousReference.available && assets.some(a => a.tailFrameSource?.shotId === previousReference.previousShot.shotId
          && a.tailFrameSource.revision === previousReference.sourceLineage.revision && a.tailFrameSource.selectedIndex === previousReference.candidate.selectedIndex),
        previousResult: previousStateItem?.status === "ready" ? previousStateItem.result : null,
        currentVideoSetting: shotVideoSetting(),
        referenceAssets: assets
      })
    : [];
  const disabled = state.shotVideoGeneration.running ? " disabled" : "";
  const formatCanvasWarningChip = (warning) => {
    const prevId = String(previousReference.previousShot?.shotId || "上一镜");
    if (/continuous.*尚未接入上一镜.*插入尾帧/u.test(warning)) {
      return `<div class="sc-warn-chip" title="${escape(warning)}"><i class="sc-warn-dot" aria-hidden="true"></i><span>未接 ${escape(prevId)} 尾帧 · 连续衔接</span><button type="button" class="sc-warn-action" data-sc-insert-tail-inline${disabled}>+ 插入尾帧</button></div>`;
    }
    if (/continuous.*尚无可用成片/u.test(warning)) {
      return `<div class="sc-warn-chip" title="${escape(warning)}"><i class="sc-warn-dot" aria-hidden="true"></i><span>连续衔接 · 需先生成 ${escape(prevId)}</span></div>`;
    }
    if (/跨视频模型/u.test(warning)) {
      return `<div class="sc-warn-chip" title="${escape(warning)}"><i class="sc-warn-dot" aria-hidden="true"></i><span>与 ${escape(prevId)} 模型不同，注意画风一致</span></div>`;
    }
    if (/回切主全景/u.test(warning)) {
      return `<div class="sc-warn-chip" title="${escape(warning)}"><i class="sc-warn-dot" aria-hidden="true"></i><span>含回切主全景，建议连入机位图</span></div>`;
    }
    return `<div class="sc-warn-chip" title="${escape(warning)}"><i class="sc-warn-dot" aria-hidden="true"></i><span>${escape(warning.replace(/^提醒：/u, ""))}</span></div>`;
  };
  const continuityNoticeHtml = continuityWarnings
    .map((warning) => (storyboardCanvas ? formatCanvasWarningChip(warning) : `<p class="story-status warn">${escape(warning)}</p>`))
    .join("");
  const attached = assets.filter(asset => asset.mediaType === "audio"
    || state.shotVideoGeneration.referenceAssets.some(upload => upload.id === asset.id && !upload.slotType));
  const restore = excludedShotVoiceIds(shotId).length
    ? `<button type="button" class="sc-restore-voices" data-restore-shot-voices${disabled}>恢复本镜自动音色</button>` : "";
  const labels = { image: "图片", video: "视频", audio: "音频" };
  const h3Provider = supportsH3Dialogue();
  const rows = attached.map(asset => {
    const autoVoice = asset.source === "character_audio_reference";
    const isDriveAudio = asset.source === "dialogue_drive_audio";
    const isCharAudio = asset.audioRole === "character";
    const canToggleUploadDrive = h3Provider && asset.mediaType === "audio" && !asset.synthesizedDriveAudio && ["upload", "dialogue_drive_audio"].includes(asset.source);
    const removable = autoVoice || asset.source === "upload" || isDriveAudio;
    const badge = isDriveAudio ? "语音驱动" : autoVoice ? "自动音色" : isCharAudio ? "角色音色" : (labels[asset.mediaType] || asset.mediaType);
    const hasAudio = asset.mediaType === "audio" && Boolean(asset.dataUrl);
    const playButton = hasAudio
      ? `<button class="shot-video-ref-play-btn" type="button" data-play-shot-video-audio="${escape(asset.id)}" aria-label="试听 ${escape(asset.name)}" title="试听音色"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 3.2a.7.7 0 0 1 1.05-.6l7.5 4.8a.7.7 0 0 1 0 1.2l-7.5 4.8a.7.7 0 0 1-1.05-.6V3.2z"/></svg></button>`
      : "";
    const audioPreview = hasAudio
      ? `<audio class="shot-video-ref-audio-player" preload="none" src="${escape(asset.dataUrl)}" aria-label="试听 ${escape(asset.name)}"></audio>`
      : "";
    const metaText = asset.durationSeconds
      ? `${escape(Number(asset.durationSeconds).toFixed(asset.durationSeconds >= 10 ? 0 : 1))}s`
      : escape(formatBytes(asset.sizeBytes));
    return `<div class="shot-video-reference-asset${hasAudio ? " has-audio-player" : ""}">
        ${playButton}
        <span>${escape(badge)}</span>
        <strong title="${escape(asset.name)}">${escape(asset.name)}</strong>
        <small>${metaText}</small>
        ${canToggleUploadDrive ? `<button class="shot-video-reference-toggle-drive${isDriveAudio ? " active" : ""}" type="button" data-toggle-audio-drive="${escape(asset.id)}"${disabled}>${isDriveAudio ? "改回普通" : "设为语音驱动"}</button>` : ""}
        ${removable ? `<button class="shot-video-reference-remove" type="button" data-remove-shot-video-reference="${escape(asset.id)}" aria-label="移除 ${escape(asset.name)}"${disabled}>×</button>` : ""}
        ${audioPreview}
      </div>`;
  }).join("");
  return rows + restore + missingCharacterNotice + continuityNoticeHtml;
}

function toggleShotVideoRefAudioPreview(button) {
  const row = button?.closest?.(".shot-video-reference-asset");
  const audioEl = row?.querySelector?.(".shot-video-ref-audio-player");
  if (!row || !audioEl) return;
  const playSvg = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 3.2a.7.7 0 0 1 1.05-.6l7.5 4.8a.7.7 0 0 1 0 1.2l-7.5 4.8a.7.7 0 0 1-1.05-.6V3.2z"/></svg>`;
  const pauseSvg = `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3.5" y="3" width="3" height="10" rx="1"/><rect x="9.5" y="3" width="3" height="10" rx="1"/></svg>`;
  const setButtonState = (btn, playing) => {
    btn.classList.toggle("is-playing", playing);
    btn.closest?.(".shot-video-reference-asset")?.classList?.toggle?.("is-playing", playing);
    btn.innerHTML = playing ? pauseSvg : playSvg;
    btn.setAttribute("title", playing ? "暂停试听" : "试听音色");
  };
  const wasPlaying = button.classList.contains("is-playing") && !audioEl.paused;
  elements.shotVideoReferenceList?.querySelectorAll?.(".shot-video-ref-audio-player")?.forEach?.((other) => {
    if (other !== audioEl && !other.paused) {
      other.pause();
      try { other.currentTime = 0; } catch {}
    }
  });
  elements.shotVideoReferenceList?.querySelectorAll?.(".shot-video-ref-play-btn.is-playing")?.forEach?.((otherBtn) => {
    if (otherBtn !== button) setButtonState(otherBtn, false);
  });
  if (wasPlaying) {
    audioEl.pause();
    setButtonState(button, false);
    return;
  }
  if (!audioEl.dataset.refAudioBound) {
    audioEl.dataset.refAudioBound = "1";
    const reset = () => setButtonState(button, false);
    audioEl.addEventListener("ended", reset);
    audioEl.addEventListener("error", reset);
  }
  setButtonState(button, true);
  void Promise.resolve(audioEl.play?.()).catch(() => setButtonState(button, false));
}

function controlDurableTask(taskId, action) {
  return api(`/api/tasks/${encodeURIComponent(taskId)}/control`, {
    projectId: state.production.projectId,
    runId: state.production.runId,
    action
  });
}

function shotVideoRunningStateFromTask(task, expectedCount = 1, fallbackProvider = "") {
  const progress = task?.progress || {};
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const telemetry = Object.fromEntries([
    "uploadedReferences", "totalReferences", "queueIndex", "queueLength",
    "forecastQueueSeconds", "forecastGenerateSeconds", "estimatedRemainingSeconds", "elapsedSeconds"
  ].map(key => [key, count(progress[key])]));
  const completed = count(progress.completedCandidates) ?? (count(progress.candidateIndex) ?? -1) + 1;
  const rawPercent = progress.progressPercent;
  const hasProviderPercent = progress.progressSource === "provider"
    && rawPercent !== null
    && rawPercent !== undefined
    && rawPercent !== ""
    && Number.isFinite(Number(rawPercent));
  const progressPercent = hasProviderPercent
    ? Math.max(0, Math.min(99, Math.round(Number(rawPercent))))
    : null;
  const rawDownloadPercent = progress.downloadPercent;
  const downloadPercent = rawDownloadPercent !== null
    && rawDownloadPercent !== undefined
    && rawDownloadPercent !== ""
    && Number.isFinite(Number(rawDownloadPercent))
    ? Math.max(0, Math.min(99, Math.round(Number(rawDownloadPercent))))
    : null;
  const progressStage = task?.status === "queued"
    ? "queued"
    : String(progress.progressStage || "generating");
  const { uploadedReferences, totalReferences, queueIndex, queueLength, forecastQueueSeconds,
    forecastGenerateSeconds, estimatedRemainingSeconds: remaining, elapsedSeconds } = telemetry;
  const queue = queueLength > 0 && queueIndex !== null
    ? queueIndex > 0 ? ` · 队列 ${queueIndex}/${queueLength}` : ` · 共 ${queueLength} 个`
    : "";
  const wait = remaining ?? forecastQueueSeconds;
  const elapsed = elapsedSeconds > 0 ? ` · 已耗时 ${elapsedSeconds} 秒` : "";
  const estimate = remaining > 0 ? ` · 预计剩余 ${remaining} 秒`
    : !elapsed && forecastGenerateSeconds > 0 ? ` · 预计约 ${forecastGenerateSeconds} 秒` : "";
  const forecastPercent = progressPercent === null && elapsedSeconds !== null && forecastGenerateSeconds > 0
    ? Math.max(0, Math.min(99, Math.round((elapsedSeconds / forecastGenerateSeconds) * 100)))
    : null;
  const stageText = {
    queued: `镜头视频任务正在排队${queue}${wait !== null ? ` · 预计 ${wait} 秒` : ""}…`,
    preparing: "正在准备参考素材…",
    uploading: totalReferences > 0
      ? `正在上传参考图 ${Math.min(uploadedReferences ?? 0, totalReferences)}/${totalReferences}…`
      : "正在上传参考素材…",
    submitting: "正在提交视频生成…",
    downloading: downloadPercent !== null
      ? `视频已生成，正在下载成片 ${downloadPercent}%…`
      : "视频已生成，正在下载成片…",
    generating: progressPercent !== null
      ? `视频生成中 ${progressPercent}%…`
      : forecastPercent !== null
        ? `视频生成中 ${forecastPercent}%${completed ? ` · 已完成 ${completed}` : ""}${elapsed}${estimate}…`
        : `镜头视频生成中${completed ? ` · 已完成 ${completed}` : ""}${elapsed}${estimate}`
  }[progressStage] || (progressPercent !== null ? `视频生成中 ${progressPercent}%…` : "镜头视频生成中…");
  return {
    status: "running",
    taskId: task?.taskId || "",
    provider: task?.modelSnapshot?.shotVideo?.provider || fallbackProvider || "",
    model: task?.modelSnapshot?.shotVideo?.model || "",
    resolution: task?.modelSnapshot?.shotVideo?.resolution || "",
    progressPercent,
    downloadPercent,
    progressSource: hasProviderPercent ? "provider" : (progress.progressSource || "stage"),
    progressStage,
    ...telemetry,
    startedAt: task?.startedAt || task?.createdAt || new Date().toISOString(),
    expectedCount: Math.max(1, count(progress.candidateCount) || Number(expectedCount) || 1),
    completedCandidates: completed,
    message: stageText
  };
}

function canvasShotReadiness(plan, variantId, shotId) {
  const shot = plan?.shotPlan?.find(item => item.shotId === shotId);
  if (!shot) return null;
  const promptArtifact = state.shotVideoPrompts?.[storyboardPromptArtifactId(variantId, shotId)] || null;
  const promptKey = (() => {
    const context = shotFrameContext(shotId);
    return context && planProductionContext(state.production, animationPlanArtifactId(variantId))
      ? currentStoryboardPromptKey(context)
      : "";
  })();
  const draft = promptKey ? canvasDrafts.get(promptKey) : null;
  const activeText = state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === shotId
    ? String(elements.shotVideoPromptPreview?.value || "").trim()
    : "";
  const promptText = activeText || String(draft?.text ?? promptArtifact?.videoPrompt ?? shot.videoPrompt ?? "").trim();
  const hasReviewed = Boolean(promptArtifact?.finalReview?.passed || promptArtifact?.reviewedAt || draft?.reviewed);
  let refImageCount = 0;
  try {
    refImageCount = allReferenceAssetDescriptors(shotId).filter(a => a.mediaType === "image" && (a.dataUrl || a.url)).length;
  } catch {
    refImageCount = 0;
  }
  return {
    hasPrompt: Boolean(promptText),
    reviewed: hasReviewed,
    refImageCount
  };
}

const pendingShotVideoSubmissions = new Map();

async function cancelShotVideoTaskForCanvas(variantId, shotId) {
  const artifactId = shotVideoArtifactId(variantId, shotId);
  const currentItem = shotVideoStateItem(shotId, variantId);
  const activeTask = taskForUi({ kinds: ["shotVideo"], artifactId });
  const taskId = currentItem?.taskId || activeTask?.taskId || "";
  const pending = pendingShotVideoSubmissions.get(artifactId) || null;
  if (!taskId && !pending) {
    ensureCanvasToasts().show({ key: `cancel:${shotId}`, tone: "warn", message: `${shotId} 正在准备提交，请稍候片刻再取消。` });
    return false;
  }
  const provider = currentItem?.provider || pending?.provider || activeTask?.modelSnapshot?.shotVideo?.provider || "";
  const confirmText = !taskId
    ? `确定取消 ${shotId} 的视频提交吗？\n当前尚未发送到云端，取消后不会产生远端生成任务。`
    : provider === "LibTV"
      ? `确定取消 ${shotId} 的视频生成任务吗？\n系统将立即中止本机上传/等待并向 LibTV 发送取消请求；已进入渲染的云端任务最终是否扣费以平台为准。`
      : `确定取消 ${shotId} 的视频生成等待吗？\n系统将释放本机任务槽位；已提交到云端的任务仍可能继续执行并计费。`;
  if (typeof window.confirm === "function" && !window.confirm(confirmText)) return false;
  if (pending) pending.cancelled = true;
  if (!taskId) {
    let restored = null;
    try {
      const run = await reloadActiveProductionRun(state.production, { preserveSelectedVariant: true });
      const existing = run?.latestArtifacts?.[artifactId]?.content;
      if (existing?.status === "ready") restored = existing;
    } catch { /* ignore reload failure on cancel */ }
    setShotVideoStateItem(shotId, restored, variantId);
    updateShotVideoResult(shotId);
    renderShotVideoModalResults();
    syncShotVideoTaskStatus({ shotId });
    ensureCanvasToasts().show({ key: `cancel:${shotId}`, tone: "ready", message: `${shotId} 已在提交前取消` });
    return true;
  }
  const projectId = state.production.projectId;
  const runId = state.production.runId;
  try {
    const response = await api(`/api/tasks/${encodeURIComponent(taskId)}/release`, {
      projectId,
      runId,
      requestRemoteCancel: true
    });
    if (response?.task) updateTaskSnapshot(response.task);
    let restored = null;
    try {
      const run = await reloadActiveProductionRun(state.production, { preserveSelectedVariant: true });
      const existing = run?.latestArtifacts?.[artifactId]?.content;
      if (existing?.status === "ready") restored = existing;
    } catch { /* ignore reload failure on cancel */ }
    setShotVideoStateItem(shotId, restored, variantId);
    updateShotVideoResult(shotId);
    renderShotVideoModalResults();
    syncShotVideoTaskStatus({ shotId });
    const remoteNote = response?.remoteCancel?.alreadyFinished ? "（官网任务已结束，未撤销扣费）"
      : response?.remoteCancel?.requested === false && response.remoteCancel.error
      ? "（仅停止本地等待，官网仍可能生成并扣分）"
      : response?.remoteCancel?.requested
      ? (response.remoteCancel.ok ? "（已通知 LibTV 取消）" : "（本机已释放，远端取消未确认）")
      : response?.remoteCancel?.stoppedBeforeSubmit
        ? "（已在远端提交前中止）"
        : "";
    ensureCanvasToasts().show({ key: `cancel:${shotId}`, tone: "ready", message: `${shotId} 视频任务已取消${remoteNote}` });
    return true;
  } catch (error) {
    ensureCanvasToasts().show({ key: `cancel:${shotId}`, tone: "error", message: error.message || "取消任务失败" });
    return false;
  }
}

async function generateShotVideo(shotId, promptOverride = "", options = {}) {
  const workspaceEpoch = browserWorkspace.epoch;
  const activeVariant = selectedVariant();
  const variant = options.variantId
    ? (activeVariant?.id === options.variantId ? activeVariant : { id: options.variantId })
    : activeVariant;
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const shot = (plan?.shotPlan || []).find((item) => String(item.shotId) === String(shotId));
  if (!shot) return setAnimationStatus("没有找到对应镜头。", "error");
  const snap = options.snapshot || null;
  const videoSetting = snap?.videoSetting || shotVideoSetting();
  const productionContext = currentPlanProductionContext(variant.id);
  const mediaArtifactId = shotVideoArtifactId(variant.id, shotId);
  const count = Math.max(1, Math.min(4, Number(options.count) || 1));
  const billing = storyboardCanvas && usesVideoQuote(videoSetting) ? canvasBilling : null;
  const submitStartedAt = new Date().toISOString();
  const pendingSubmit = { cancelled: false, provider: videoSetting.provider };
  pendingShotVideoSubmissions.set(mediaArtifactId, pendingSubmit);
  const throwIfSubmitCancelled = () => {
    if (!pendingSubmit.cancelled) return;
    const error = new Error("任务已取消");
    error.code = "TASK_ABANDONED";
    throw error;
  };
  setShotVideoStateItem(shotId, {
    status: "running",
    provider: videoSetting.provider,
    model: videoSetting.model || "",
    resolution: options.resolution || snap?.resolution || shotVideoResolutionState().selected || "",
    progressPercent: null,
    progressSource: "stage",
    progressStage: "preparing",
    startedAt: submitStartedAt,
    message: `正在调用 ${shotVideoProviderLabel(videoSetting.provider)} · ${count} 条…`,
    expectedCount: count
  }, variant.id);
  updateShotVideoResult(shotId);
  renderShotVideoModalResults();
  setAnimationStatus(`正在用 ${shotVideoProviderLabel(videoSetting.provider)} 生成 ${shotId} 镜头视频 · ${count} 条候选…`, "active");
  try {
    const referenceValidation = await evaluateAllReferenceAssets(shotId, snap || state.shotVideoGeneration);
    throwIfSubmitCancelled();
    if (!referenceValidation.ok) throw new Error(referenceValidation.message);
    const referenceAssets = await collectAllReferenceAssets(shotId, snap?.descriptors || null, videoSetting);
    assertWorkspaceCurrent(workspaceEpoch);
    throwIfSubmitCancelled();
    if (billing || (storyboardCanvas && usesVideoQuote(videoSetting))) {
      if (!billing || billing !== canvasBilling || options.promptKey !== state.shotVideoGeneration.promptKey || state.shotVideoGeneration.shotId !== shotId) throw Error("本镜模型已变化，请核对新的积分报价。");
      await billing.verify(shotId, "video", count);
      assertWorkspaceCurrent(workspaceEpoch);
      throwIfSubmitCancelled();
    }
    const outputAspectRatioValue = snap ? snap.outputAspectRatio : state.shotVideoGeneration.outputAspectRatio;
    const resolutionFields = snap ? snap.resolutionFields : shotVideoResolutionRequestFields();
    const skipContextIr = snap ? snap.localH3SkipContextIr : state.shotVideoGeneration.localH3SkipContextIr;
    const created = await createDurableTask("shotVideo", withModelOverrides({
      ...globalCharacterBoundaryContext(),
      variantId: variant.id,
      selectedVariantId: variant?.id || "",
      count,
      // 镜头视频只有全能参考一种模式（2026-10-11 起首尾帧模式已删除）。
      generationMode: "all_reference",
      continuityReferenceMode: SHOT_VIDEO_CONTINUITY_NONE,
      aspectRatio: normalizeAnimationPlanAspectRatio(plan.productionStrategy?.targetAspectRatio),
      ...(storyboardCanvas && outputAspectRatioValue ? { outputAspectRatio: canvasVideoRatio(plan, outputAspectRatioValue) } : {}),
      animationPromptSchemaVersion: plan.promptSchemaVersion || "",
      shotId: shot.shotId,
      promptOverride: promptOverride || "",
      ...resolutionFields,
      ...(videoSetting.provider === "LocalH3" && skipContextIr
        ? { localH3SkipContextIr: true }
        : {}),
      referenceAssets,
      productionContext
    }));
    if (pendingSubmit.cancelled) {
      if (created?.task?.taskId) {
        await api(`/api/tasks/${encodeURIComponent(created.task.taskId)}/release`, {
          projectId: productionContext.projectId,
          runId: productionContext.runId,
          requestRemoteCancel: true
        }).catch(() => {});
      }
      throwIfSubmitCancelled();
    }
    const task = await waitForDurableTask(created.task, (current) => {
      if (!["queued", "running"].includes(current.status)) return;
      setShotVideoStateItem(shotId, shotVideoRunningStateFromTask(current, count, videoSetting.provider), variant.id);
      updateShotVideoResult(shotId);
      renderShotVideoModalResults();
    });
    assertPlanProductionContextCurrent(productionContext);
    const run = await reloadActiveProductionRun(productionContext, { preserveSelectedVariant: true });
    const readyResult = run.latestArtifacts?.[mediaArtifactId]?.content;
    if (!readyResult || readyResult.status !== "ready") throw new Error("视频任务完成后没有找到 ready shotVideo Artifact。");
    assertPlanProductionContextCurrent(productionContext);
    // 角色边界提醒（2026-10-25 起镜头视频只提醒、不拦截）只挂在页面状态上，不进 Artifact：
    // 「设为当前」提交这一镜状态前会剥掉它，刷新后从服务端读回的结果里也没有它。
    const boundaryWarning = (task.notices || []).join("；");
    setShotVideoStateItem(shotId, boundaryWarning ? { ...readyResult, boundaryWarning } : readyResult, variant.id);
    setAnimationStatus(
      `${shotId} 镜头视频已生成 ${readyResult.result?.videos?.length || count} 条候选。${boundaryWarning}`,
      boundaryWarning ? "warn" : "ready"
    );
    scheduleShotVideoHistoryRefresh();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (error.code === "TASK_ABANDONED") {
      if (shotVideoStateItem(shotId, variant.id)?.status === "running") {
        setShotVideoStateItem(shotId, null, variant.id);
      }
      updateShotVideoResult(shotId);
      renderShotVideoModalResults();
      return false;
    }
    if (!["STALE_ASYNC_RESULT", "STALE_MEDIA_RESULT"].includes(error.code)) {
      setShotVideoStateItem(shotId, {
        status: isTaskCapacityError(error) ? "capacity" : "error",
        provider: error.task?.modelSnapshot?.shotVideo?.provider || videoSetting.provider, taskId: error.task?.taskId,
        remoteTaskId: error.task?.progress?.remoteTaskId || "",
        remoteProjectId: error.task?.progress?.lovartReceipt?.projectId,
        message: isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "镜头视频生成失败"
      }, variant.id);
    }
    setAnimationStatus(
      isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "镜头视频生成失败",
      isTaskCapacityError(error) ? "warn" : "error"
    );
    updateShotVideoResult(shotId);
    renderShotVideoModalResults();
    if (options.throwOnError) throw error;
    return false;
  } finally {
    if (pendingShotVideoSubmissions.get(mediaArtifactId) === pendingSubmit) {
      pendingShotVideoSubmissions.delete(mediaArtifactId);
    }
  }
  updateShotVideoResult(shotId);
  renderShotVideoModalResults();
  return true;
}

async function collectAllReferenceAssets(shotId, precomputedDescriptors = null, videoSetting = shotVideoSetting()) {
  const descriptors = precomputedDescriptors || allReferenceAssetDescriptors(shotId);
  const descriptorIssue = validateAllReferenceAssetDescriptors(descriptors, referenceAssetCounts(descriptors), currentShotReferenceLimits(videoSetting));
  if (descriptorIssue) throw new Error(descriptorIssue);
  const clientDescriptors = descriptors.filter((asset) => !asset.serverGenerated);
  const assets = await Promise.all(clientDescriptors.map(async (asset) => ({
    mediaType: asset.mediaType,
    name: asset.name,
    dataUrl: asset.dataUrl?.startsWith("data:") ? asset.dataUrl : await urlToDataUrl(asset.dataUrl || asset.url),
    sizeBytes: Number(asset.sizeBytes) || 0,
    durationSeconds: Number(asset.durationSeconds) || 0,
    source: asset.source || "upload",
    ...(asset.imageRole ? { imageRole: asset.imageRole, subjectName: asset.subjectName, cameraBeat: asset.cameraBeat,
      ...(asset.tailFrameSource ? { tailFrameSource: asset.tailFrameSource } : {}) } : {}),
    ...(asset.audioRole ? { audioRole: asset.audioRole, subjectName: asset.subjectName } : {})
  })));
  return uniqueReferenceAssets(assets);
}

function renderShotVideoModalResults() {
  if (!state.shotVideoGeneration.open || storyboardCanvas) return;
  const shotId = state.shotVideoGeneration.shotId;
  const stateItem = shotVideoStateItem(shotId);
  elements.shotVideoResults.setAttribute("style", shotVideoAspectStyle(shotFrameContext(shotId)?.plan?.productionStrategy?.targetAspectRatio));
  if (!stateItem) {
    elements.shotVideoResults.innerHTML = "";
    return;
  }
  if (stateItem.status === "running") {
    const count = Number(stateItem.expectedCount) || 1;
    elements.shotVideoResults.innerHTML = Array.from({ length: count }, (_, index) => `<div class="generated-reference-card shot-video-candidate loading"><span>第 ${index + 1} 条视频生成中…</span></div>`).join("");
    return;
  }
  if (stateItem.status === "capacity") {
    elements.shotVideoResults.innerHTML = `<div class="generated-reference-card"><strong>服务器任务队列已满</strong><p>${escape(stateItem.message || "请稍后重试。")}</p></div>`;
    return;
  }
  if (stateItem.status === "error") {
    elements.shotVideoResults.innerHTML = `<div class="generated-reference-card error"><strong>视频生成失败</strong><p>${escape(stateItem.message || "生成失败")}</p></div>`;
    return;
  }
  elements.shotVideoResults.innerHTML = shotVideoCandidateCardsHtml(shotId, stateItem);
}

// 候选卡片：弹窗与分镜卡共用一份。按 result.videos 的原始下标出卡（「设为当前」用这个下标），没有地址的候选不出卡。
function shotVideoResultVideos(stateItem) {
  const result = stateItem?.result;
  return Array.isArray(result?.videos) && result.videos.length ? result.videos : result?.outputUrl ? [result] : [];
}
function shotVideoSelectedIndex(stateItem) {
  const value = Number(stateItem?.selectedIndex ?? stateItem?.result?.selectedIndex);
  return Number.isFinite(value) ? value : 0;
}
function shotVideoCandidateCardsHtml(shotId, stateItem) {
  const selectedIndex = shotVideoSelectedIndex(stateItem);
  const aspectRatio = shotFrameContext(shotId)?.plan?.productionStrategy?.targetAspectRatio;
  return shotVideoResultVideos(stateItem).map((video, index) => {
    const url = video.outputUrl || video.url || "";
    if (!url) return "";
    const selected = index === selectedIndex;
    return shotVideoTileHtml({
      url, aspectRatio,
      video: { ...video, generatedAt: video.generatedAt || stateItem.result?.generatedAt },
      result: stateItem.result,
      badge: selected ? "当前" : "",
      action: selected ? "" : `<button class="shot-video-tile-use" type="button" data-use-shot-video="${escape(shotId)}" data-candidate-index="${escape(index)}">设为当前</button>`,
      selected
    });
  }).join("");
}

// 镜头视频缩略图（2026-10-25）：首帧作封面，中间一个播放钮，左下角半透明标签写型号与时长；
// 点开是模糊遮罩上的放大播放（openShotVideoPreview），完整的型号、分辨率、时长、生成时间叠在视频左上角。
function shotVideoTileHtml({ url, aspectRatio, video = {}, result = {}, badge = "", action = "", selected = false }) {
  const ratioStyle = video.aspectRatio && video.aspectRatio !== aspectRatio ? ` style="${escape(shotVideoAspectStyle(video.aspectRatio))}"` : "";
  aspectRatio = video.aspectRatio || aspectRatio;
  const seconds = Number(video.measuredDurationSeconds) > 0 ? `${Number(video.measuredDurationSeconds).toFixed(1)} 秒` : "";
  const label = shotVideoResultLabel(video, result);
  const short = [label, seconds].filter(Boolean).join(" · ");
  const full = [label, shotVideoResolutionText(video), seconds, shotVideoGeneratedAtText(video.generatedAt)].filter(Boolean).join(" · ");
  return `<div class="shot-video-tile${selected ? " selected" : ""}"${ratioStyle}>
    <button class="shot-video-tile-open" type="button" data-preview-shot-video="${escape(url)}" data-preview-meta="${escape(full)}" data-preview-aspect="${escape(isMediaOutputAspectRatio(aspectRatio) ? aspectRatio : normalizeAnimationPlanAspectRatio(aspectRatio))}" aria-label="放大播放：${escape(full)}">
      <video src="${escape(url)}#t=0.1" muted playsinline preload="metadata" tabindex="-1" aria-hidden="true"></video>
      <span class="shot-video-tile-play" aria-hidden="true"></span>
      <span class="shot-video-tile-meta">${escape(short)}</span>
    </button>
    ${badge ? `<span class="shot-video-tile-badge">${escape(badge)}</span>` : ""}
    ${action}
  </div>`;
}

function openShotVideoPreview(trigger) {
  const url = trigger?.dataset?.previewShotVideo || "";
  if (!url) return;
  const [width,height] = String(trigger.dataset.previewAspect || "16:9").split(":").map(Number);
  elements.shotVideoPreviewCard.className = `video-preview-card ${width < height ? "portrait" : "landscape"}`;
  elements.shotVideoPreviewMeta.textContent = trigger.dataset.previewMeta || "";
  elements.shotVideoPreviewVideo.src = url;
  elements.shotVideoPreviewVideo.load?.();
  elements.shotVideoPreview.classList.remove("hidden");
  elements.shotVideoPreview.setAttribute("aria-hidden", "false");
  Promise.resolve(elements.shotVideoPreviewVideo.play?.()).catch(() => {});
  elements.closeShotVideoPreview.focus();
}

function closeShotVideoPreview() {
  elements.shotVideoPreviewVideo.pause();
  elements.shotVideoPreviewVideo.removeAttribute("src");
  elements.shotVideoPreviewVideo.load();
  elements.shotVideoPreview.classList.add("hidden");
  elements.shotVideoPreview.setAttribute("aria-hidden", "true");
}

// ---- 场景参考图（2026-10-25）----
// 给分镜里的地点各配一张图，存进分镜（同「设为人物参考图」：分镜出新版本，这篇已有的镜头视频与单镜提示词过期）。
// 判定与对应关系只在 public/location-references.js 一份；服务端提交口与镜头视频解析用的是同一份。

function locationReferenceStatusKey(name) {
  return `${selectedVariant()?.id || "variant"}:${name}`;
}

function renderLocationReferenceControls(plan, location) {
  const name = String(location?.name || "");
  const sameName = (plan?.visualDesign?.locations || []).filter((row) => row?.name === name).length;
  if (sameName > 1) return `<span class="location-reference-note">分镜里有 ${escape(sameName)} 个同名地点，对不上是哪一个，不能设场景参考图。</span>`;
  const reference = planLocationReferences(plan).find((row) => row?.locationName === name);
  const shotIds = locationShotIds(plan, name);
  const status = state.locationReferenceStatuses[locationReferenceStatusKey(name)];
  const running = status?.status === "running";
  const usage = shotIds.length ? `生成 ${shotIds.join("、")} 的视频时自动附上。` : "目前没有镜头的场次落在这个地点。";
  const shortLabel = imageGenerationProviderShortLabel(imageGenerationSetting().provider);
  return `<div class="location-reference">
    ${reference
      ? `<img class="location-reference-thumb" src="${escape(reference.referenceImageDataUrl)}" alt="${escape(name)} 的场景参考图">`
      : `<span class="location-reference-thumb location-reference-empty">未设</span>`}
    <div class="location-reference-side">
      <span class="location-reference-note">${reference && reference.referenceImageNotes ? `${escape(reference.referenceImageNotes)}。` : reference ? "" : `用${escape(shortLabel)}按这个地点生成一张没有人的空景，或上传一张图。`}${escape(usage)}</span>
      <div class="location-reference-actions">
        <input class="hidden" type="file" accept="image/png,image/jpeg,image/webp" data-location-reference-input="${escape(name)}">
        <button class="outline-button" type="button" data-location-image-generate="${escape(name)}"${running ? " disabled" : ""}>用${escape(shortLabel)}生成</button>
        <button class="outline-button" type="button" data-location-reference-upload="${escape(name)}"${running ? " disabled" : ""}>上传</button>
        ${reference ? `<button class="outline-button" type="button" data-location-reference-remove="${escape(name)}"${running ? " disabled" : ""}>移除</button>` : ""}
      </div>
      ${status?.message ? `<span class="location-reference-status ${escape(status.status || "")}">${escape(status.message)}</span>` : ""}
    </div>
  </div>`;
}

function openLocationReferenceInput(name) {
  if (state.locationReferenceStatuses[locationReferenceStatusKey(name)]?.status === "running") return;
  const input = [...elements.animationPlan.querySelectorAll("[data-location-reference-input]")]
    .find((item) => String(item.dataset.locationReferenceInput) === String(name));
  if (input) input.click();
}

function currentShotVideoCount(variantId) {
  return Object.entries(state.production.artifacts || {})
    .filter(([artifactId, lineage]) => artifactId.startsWith(`shotVideo:${variantId}:`) && lineage?.status === "current").length;
}

// 设、换、移除共用：先在本地按同一份判定检查，再提交分镜（签新媒体命名空间，同「设为人物参考图」）。
// 这篇已有镜头视频时先确认，取消就什么都不改。返回 "done" / "cancelled" / "failed"。
async function commitLocationReferencePlan(name, buildPlan, doneMessage) {
  const workspaceEpoch = browserWorkspace.epoch;
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  if (!variant || !plan) {
    setAnimationStatus("没有找到当前分镜。", "error");
    return "failed";
  }
  const key = locationReferenceStatusKey(name);
  if (state.locationReferenceStatuses[key]?.status === "running") return "failed";
  const updatedPlan = buildPlan(plan);
  const errors = locationReferenceErrors(updatedPlan);
  if (errors.length) {
    state.locationReferenceStatuses[key] = { status: "error", message: errors.join("；") };
    renderAnimationPlan(plan);
    setAnimationStatus(`场景参考图无效：${errors.join("；")}`, "error");
    return "failed";
  }
  const videoCount = currentShotVideoCount(variant.id);
  if (videoCount && !window.confirm(`改场景参考图会让这篇已经生成的 ${videoCount} 个镜头视频过期，要重新生成。继续吗？`)) return "cancelled";
  state.locationReferenceStatuses[key] = { status: "running", message: "正在写入场景参考图…" };
  renderAnimationPlan(plan);
  try {
    assertWorkspaceCurrent(workspaceEpoch);
    await commitProductionArtifact({
      artifactId: animationPlanArtifactId(variant.id),
      artifactType: "animationPlan",
      content: updatedPlan,
      dependencyRefs: currentPlanDependencyRefs(variant.id),
      createMediaNamespace: true
    });
    assertSelectedVariant(variant.id);
    state.animationPlans[variant.id] = updatedPlan;
    state.output.animationPlans = state.animationPlans;
    state.output.animationPlan = updatedPlan;
    state.locationReferenceStatuses[key] = { status: "ready", message: doneMessage };
    renderAnimationPlan(updatedPlan);
    setAnimationStatus(`「${name}」${doneMessage}`, "ready");
    updateStoryExportActions();
    return "done";
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return "failed";
    state.locationReferenceStatuses[key] = { status: "error", message: error.message || "场景参考图写入失败" };
    renderAnimationPlan(state.animationPlans[variant.id] || plan);
    setAnimationStatus(error.message || "场景参考图写入失败。", "error");
    return "failed";
  }
}

function setLocationReferenceImage(name, { dataUrl, imageName, notes }) {
  return commitLocationReferencePlan(name, (plan) => withLocationReference(plan, {
    locationName: name, referenceImageDataUrl: dataUrl, referenceImageName: imageName, referenceImageNotes: notes
  }), "已设为场景参考图");
}

function removeLocationReferenceImage(name) {
  return commitLocationReferencePlan(name, (plan) => withoutLocationReference(plan, name), "已移除场景参考图");
}

async function uploadLocationReferenceImage(name, file) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(String(file?.type || ""))) {
    return setAnimationStatus("场景参考图只收 PNG、JPEG、WebP 图片。", "error");
  }
  if (file.size > LOCATION_REFERENCE_MAX_BYTES) {
    return setAnimationStatus(`场景参考图不能超过 ${formatBytes(LOCATION_REFERENCE_MAX_BYTES)}。`, "error");
  }
  const dataUrl = await readFileAsDataUrl(file);
  return setLocationReferenceImage(name, { dataUrl, imageName: file.name, notes: "用户上传" });
}

// 「生成场景参考图」弹窗（2026-10-25）：按分镜里的地点设计用即梦生成没有人的空景，挑一张「设为场景参考图」。
// 地点下拉只列名字唯一的地点（同名地点对不上是哪一个，服务端同样拒绝）。提示词由 public/location-reference-prompt.js
// 构建，预览框可编辑，发出去的就是预览框里的字。
function locationImageContext() {
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || state.output.animationPlan : state.output.animationPlan;
  const locations = Array.isArray(plan?.visualDesign?.locations) ? plan.visualDesign.locations : [];
  const choices = locations.map((location, index) => ({ location, index }))
    .filter(({ location }) => location?.name && locations.filter((row) => row?.name === location.name).length === 1);
  return { variant, plan, choices };
}

function currentLocationImageChoice() {
  const { choices } = locationImageContext();
  return choices.find((choice) => choice.index === Number(state.locationImageGeneration.locationIndex)) || null;
}

function openLocationImageGenerator(name) {
  const { variant, plan, choices } = locationImageContext();
  if (!variant || !plan || !choices.length) return setAnimationStatus("当前分镜里没有可以生成场景参考图的地点。", "error");
  const picked = choices.find((choice) => choice.location.name === name) || choices[0];
  state.locationImageGeneration.open = true;
  state.locationImageGeneration.locationIndex = picked.index;
  elements.locationImageLocation.innerHTML = choices
    .map(({ location, index }) => `<option value="${escape(index)}">${escape(location.name)}</option>`).join("");
  elements.locationImageLocation.value = String(picked.index);
  elements.locationImageCount.value = String(state.locationImageGeneration.count);
  resetLocationImageReference();
  renderLocationImagePromptPreview();
  renderLocationImageResults();
  const imageSetting = imageGenerationSetting();
  const imageConfigured = imageGenerationProviderConfigured(imageSetting.provider);
  updateImageGenerationProviderUi();
  if (!state.locationImageGeneration.running) {
    setLocationImageStatus(imageConfigured ? "按分镜里这个地点的布局、光线和画风生成没有人的空景；提示词可以先改再生成。" : imageGenerationMissingKeyHint(imageSetting.provider),
      imageConfigured ? "" : "error");
  }
  setLocationImageRunning(state.locationImageGeneration.running);
  elements.locationImageModal.classList.remove("hidden");
  elements.locationImageModal.setAttribute("aria-hidden", "false");
}

function handleLocationImageLocationChange() {
  state.locationImageGeneration.locationIndex = Number(elements.locationImageLocation.value) || 0;
  resetLocationImageReference();
  renderLocationImagePromptPreview();
  renderLocationImageResults();
}

function handleLocationImageReferenceChange() {
  state.locationImageGeneration.referenceIndex = elements.locationImageReference.value;
  renderLocationImageReference();
  renderLocationImagePromptPreview();
}

function closeLocationImageGenerator() {
  if (state.locationImageGeneration.running) return setLocationImageStatus("场景参考图仍在生成中，完成后再关闭。", "active");
  state.locationImageGeneration.open = false;
  elements.locationImageModal.classList.add("hidden");
  elements.locationImageModal.setAttribute("aria-hidden", "true");
}

// 「参照已设的场景图」（2026-10-26）：能选的地点与服务端共用 locationReferenceSources；默认选同场出现过的那个。
// 请求只带序号，图由服务端从分镜里取。
function locationImageReferenceSources() {
  const { plan } = locationImageContext();
  const choice = currentLocationImageChoice();
  return choice ? locationReferenceSources(plan, choice.index) : [];
}

function currentLocationImageReference() {
  const value = state.locationImageGeneration.referenceIndex;
  if (value === "") return null;
  return locationImageReferenceSources().find((source) => source.index === Number(value)) || null;
}

function resetLocationImageReference() {
  const choice = currentLocationImageChoice();
  const sources = locationImageReferenceSources();
  const picked = choice ? defaultReferenceLocation(choice.location, sources.map((source) => source.location)) : null;
  const source = picked ? sources.find((row) => row.location === picked) : null;
  state.locationImageGeneration.referenceIndex = source ? String(source.index) : "";
  renderLocationImageReference();
}

function renderLocationImageReference() {
  const sources = locationImageReferenceSources();
  elements.locationImageReference.innerHTML = [`<option value="">不带</option>`, ...sources
    .map(({ index, location }) => `<option value="${escape(index)}">${escape(location.name)}</option>`)].join("");
  const current = currentLocationImageReference();
  if (!current) state.locationImageGeneration.referenceIndex = "";
  elements.locationImageReference.value = state.locationImageGeneration.referenceIndex;
  const thumb = elements.locationImageReferenceThumb;
  if (current) {
    thumb.src = current.reference.referenceImageDataUrl;
    thumb.alt = `${current.location.name} 的场景参考图`;
    thumb.classList.remove("hidden");
  } else {
    thumb.removeAttribute("src");
    thumb.alt = "";
    thumb.classList.add("hidden");
  }
}

function renderLocationImagePromptPreview() {
  const { plan } = locationImageContext();
  const choice = currentLocationImageChoice();
  elements.locationImagePromptPreview.value = choice ? buildLocationReferenceImagePrompt({
    location: choice.location,
    characterNames: plan?.productionStrategy?.characterNames,
    props: plan?.visualDesign?.props,
    artStyle: plan?.productionStrategy?.artStyle,
    count: Number(elements.locationImageCount.value) || state.locationImageGeneration.count || 1,
    referenceLocationName: currentLocationImageReference()?.location.name || ""
  }) : "";
}

function setLocationImageStatus(message, tone = "") {
  elements.locationImageStatus.textContent = message;
  elements.locationImageStatus.className = `story-status ${tone}`;
}

function setLocationImageRunning(running) {
  state.locationImageGeneration.running = running;
  for (const element of [elements.locationImageLocation, elements.locationImageReference, elements.locationImageCount, elements.locationImagePromptPreview, elements.generateLocationImages]) {
    element.disabled = running;
  }
  elements.generateLocationImages.querySelector("span").textContent = running ? "生成中…" : "生成空景";
}

function locationImageResultsTarget() {
  return `${selectedVariant()?.id || "variant"}:${state.locationImageGeneration.locationIndex}`;
}

function renderLocationImageResults() {
  const results = state.locationImageGeneration.resultsTarget === locationImageResultsTarget() ? state.locationImageGeneration.results : [];
  const imageSetting = imageGenerationSetting();
  elements.locationImageResults.innerHTML = results.map((item, index) => {
    if (item.status === "loading") return `<div class="generated-reference-card location-image-card loading"><span>第 ${index + 1} 张生成中…</span></div>`;
    if (item.status === "error") return `<div class="generated-reference-card location-image-card error"><strong>第 ${index + 1} 张失败</strong><p>${escape(item.error || "生成失败")}</p></div>`;
    return `<div class="generated-reference-card location-image-card">
      <img src="${escape(item.url)}" alt="生成的场景参考图 ${index + 1}">
      <small>${escape(item.size || "")} · ${escape(modelName(item.model || imageSetting.model))}</small>
      <button class="outline-button" type="button" data-use-location-image="${escape(index)}">设为场景参考图</button>
    </div>`;
  }).join("");
}

function applyLocationImageTaskProgress(task) {
  const expectedCount = Number(task.progress?.expectedCount) || state.locationImageGeneration.count || 1;
  const next = Array.from({ length: expectedCount }, (_, imageIndex) => ({
    status: isActiveTask(task) ? "loading" : "error", imageIndex,
    ...(!isActiveTask(task) ? { error: taskErrorMessage(task, "任务已结束，未返回该图片。") } : {})
  }));
  for (const result of task.progress?.results || []) {
    const index = Number(result.imageIndex) || 0;
    next[index] = result.status === "error" ? { ...result, status: "error" } : { ...result, status: "ready" };
  }
  state.locationImageGeneration.results = next;
  renderLocationImageResults();
}

async function generateLocationReferenceImages() {
  const workspaceEpoch = browserWorkspace.epoch;
  if (state.locationImageGeneration.running) return;
  const choice = currentLocationImageChoice();
  if (!choice) return setLocationImageStatus("请选择要生成场景参考图的地点。", "error");
  const prompt = elements.locationImagePromptPreview.value.trim();
  if (!prompt) return setLocationImageStatus("生成提示词不能为空。", "error");
  const variant = selectedVariant();
  if (!variant) return setLocationImageStatus("当前没有选中的主题变体。", "error");
  const count = Math.max(1, Math.min(LOCATION_IMAGE_MAX_COUNT, Number(elements.locationImageCount.value) || 1));
  const reference = currentLocationImageReference();
  let productionContext;
  try {
    productionContext = currentPlanProductionContext(variant.id);
  } catch (error) {
    return setLocationImageStatus(error.message, "error");
  }
  const imageSetting = imageGenerationSetting();
  state.locationImageGeneration.count = count;
  state.locationImageGeneration.resultsTarget = locationImageResultsTarget();
  state.locationImageGeneration.results = Array.from({ length: count }, (_, index) => ({ status: "loading", imageIndex: index }));
  renderLocationImageResults();
  setLocationImageRunning(true);
  setLocationImageStatus(`正在用 ${imageGenerationProviderShortLabel(imageSetting.provider)} ${modelPickerText(imageSetting.model)} 生成 ${count} 张空景${reference ? `（参照「${reference.location.name}」）` : ""}…`, "active");
  try {
    assertWorkspaceCurrent(workspaceEpoch);
    const created = await createDurableTask("locationReferenceImages", withModelOverrides({
      variantId: variant.id,
      locationIndex: choice.index,
      ...(reference ? { referenceLocationIndex: reference.index } : {}),
      count,
      prompt,
      productionContext
    }));
    const task = await waitForDurableTask(created.task, (current) => {
      assertPlanProductionContextCurrent(productionContext);
      applyLocationImageTaskProgress(current);
    });
    assertPlanProductionContextCurrent(productionContext);
    applyLocationImageTaskProgress(task);
    const readyCount = state.locationImageGeneration.results.filter((item) => item.status === "ready").length;
    setLocationImageStatus(readyCount ? `已生成 ${readyCount} 张空景，挑一张设为场景参考图。` : "生成结束，但没有返回可用图片。", readyCount ? "ready" : "error");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (state.locationImageGeneration.results.every((item) => item.status === "loading")) state.locationImageGeneration.results = [];
    renderLocationImageResults();
    setLocationImageStatus(
      isTaskCapacityError(error) ? taskCapacityMessage(error) : error.message || "场景参考图生成失败。",
      isTaskCapacityError(error) ? "warn" : "error"
    );
  } finally {
    if (browserWorkspace.isCurrent(workspaceEpoch)) setLocationImageRunning(false);
  }
}

async function useGeneratedLocationImage(resultIndexValue) {
  const result = state.locationImageGeneration.results[Number(resultIndexValue)];
  const choice = currentLocationImageChoice();
  if (!result?.url || result.status !== "ready" || !choice) return setLocationImageStatus("没有可用的生成图或地点。", "error");
  setLocationImageStatus("正在写入场景参考图…", "active");
  let dataUrl;
  try {
    dataUrl = await urlToDataUrl(result.url);
  } catch (error) {
    return setLocationImageStatus(error.message || "读取生成图失败。", "error");
  }
  const imageSetting = imageGenerationSetting();
  const shortLabel = imageGenerationProviderShortLabel(result.provider || imageSetting.provider);
  const outcome = await setLocationReferenceImage(choice.location.name, {
    dataUrl,
    imageName: result.filename || `scene-${Number(resultIndexValue) + 1}.jpg`,
    notes: `由${shortLabel} ${modelName(result.model || imageSetting.model)} ${result.referenceLocationName ? `参照「${result.referenceLocationName}」` : ""}生成的空景`
  });
  if (outcome === "done") setLocationImageStatus(`已设为「${choice.location.name}」的场景参考图。`, "ready");
  else if (outcome === "cancelled") setLocationImageStatus("已取消，没有改动。");
  else setLocationImageStatus("没有写入，原因见分镜卡上的提示。", "error");
}

async function selectShotVideoCandidate(shotId, candidateIndexValue) {
  const workspaceEpoch = browserWorkspace.epoch;
  const stateItem = shotVideoStateItem(shotId);
  const videos = stateItem?.result?.videos || [];
  const selectedIndex = Number(candidateIndexValue);
  if (!videos[selectedIndex]) return;
  const variant = selectedVariant();
  if (!variant) return setShotVideoStatus("当前没有选中的主题变体。", "error");
  try {
    const mediaArtifactId = shotVideoArtifactId(variant.id, shotId);
    const currentMediaLineage = state.production.artifacts[mediaArtifactId];
    // 角色边界提醒只用于展示，提交前剥掉（§2.8）。
    const { boundaryWarning: _boundaryWarning, ...stateWithoutWarning } = stateItem;
    const updatedStateItem = structuredClone(stateWithoutWarning);
    updatedStateItem.status = "ready";
    updatedStateItem.selectedIndex = selectedIndex;
    updatedStateItem.result.selectedIndex = selectedIndex;
    updatedStateItem.result.outputUrl = videos[selectedIndex].outputUrl || videos[selectedIndex].url || "";
    updatedStateItem.result.outputPath = videos[selectedIndex].outputPath || "";
    assertWorkspaceCurrent(workspaceEpoch);
    await commitProductionArtifact({
      artifactId: mediaArtifactId,
      artifactType: "shotVideo",
      content: updatedStateItem,
      dependencyRefs: currentMediaLineage?.dependencies?.length
        ? currentMediaLineage.dependencies
        : [currentPlanLineageRef(variant.id)]
    });
    setShotVideoStateItem(shotId, updatedStateItem, variant.id);
    updateShotVideoResult(shotId);
    renderShotVideoModalResults();
    setShotVideoStatus(`已将第 ${selectedIndex + 1} 条设为当前镜头视频。`, "ready", { shotId });
    setAnimationStatus(`${shotId} 已切换为第 ${selectedIndex + 1} 条视频候选。`, "ready");
    scheduleShotVideoHistoryRefresh();
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    setShotVideoStatus(error.message || "切换镜头视频失败。", "error", { shotId });
    // 从分镜卡上切换时弹窗是关着的，失败原因也写到分镜状态行里。
    setAnimationStatus(error.message || "切换镜头视频失败。", "error");
  }
}

function updateShotVideoResult(shotId) {
  storyboardCanvas?.update(shotId);
  storyboardCanvas?.refreshMaterials();
  const resultBox = [...elements.animationPlan.querySelectorAll("[data-shot-video-result]")]
    .find((item) => String(item.dataset.shotVideoResult) === String(shotId));
  if (resultBox) resultBox.innerHTML = renderShotVideoResult(shotId);
  const button = [...elements.animationPlan.querySelectorAll("[data-generate-shot-video]")]
    .find((item) => String(item.dataset.generateShotVideo) === String(shotId));
  if (button) button.disabled = shotVideoStateItem(shotId)?.status === "running";
}

function renderShotVideoResult(shotId) {
  return `${renderCurrentShotVideoResult(shotId)}${renderShotVideoHistory(shotId)}`;
}

function renderCurrentShotVideoResult(shotId) {
  const stateItem = shotVideoStateItem(shotId);
  if (!stateItem) return "<p>本镜视频尚未生成。</p>";
  if (stateItem.status === "running") return `<p class="active">${escape(stateItem.message || `正在生成 ${stateItem.expectedCount || 1} 条视频候选…`)}</p>`;
  if (stateItem.status === "capacity") return `<p class="capacity">${escape(stateItem.message || "服务器任务队列已满，请稍后重试。")}</p>`;
  if (stateItem.status === "error") return `<p class="error">${escape(stateItem.message)}</p>`;
  // 生成完的视频直接放在分镜卡里（2026-10-24）：10-11 删旧版分镜时，原来放播放器的那一格一起删掉了，
  // 4.0 的卡片从此只剩连续性回执，视频只在生成弹窗里看得到。
  const videos = shotVideoPlayableCandidates(shotId);
  const continuityReceipt = stateItem.result?.continuityReferenceReceipt;
  const continuityHtml = continuityReceipt?.mode === SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
    ? `<p class="ready">连续性参考：${escape(continuityReceipt.sourceShotId)} ${continuityReceipt.frameSelection === "last_decoded_frame"
      ? "尾帧，1 张普通参考图" : `均匀抽帧，共 ${escape(continuityReceipt.frameCount)} 张普通参考图`}。</p>`
    : "";
  const boundaryHtml = stateItem.boundaryWarning ? `<p class="warn">${escape(stateItem.boundaryWarning)}</p>` : "";
  if (!videos.length) return `${continuityHtml}${boundaryHtml}<p>视频已生成，但未返回可播放地址。</p>`;
  const style = shotVideoAspectStyle(shotFrameContext(shotId)?.plan?.productionStrategy?.targetAspectRatio);
  return `<div class="shot-video-tiles" style="${escape(style)}">${shotVideoCandidateCardsHtml(shotId, stateItem)}</div>${continuityHtml}${boundaryHtml}${shotVideoContextIrHtml(stateItem)}`;
}

// 本地 H3（2026-10-25）：发给显卡的不是单镜提示词原文，而是 MiniMax Context-IR 整理过的英文结构化提示词。
// 回执里有全文，这里折叠着给人看；多条候选共用同一份，只显示一次。
function shotVideoContextIrHtml(stateItem) {
  const contextIr = shotVideoResultVideos(stateItem).map((video) => video?.receipt?.contextIr).find((item) => item?.expandedPrompt);
  if (!contextIr) return "";
  if (contextIr.skipped) {
    return `<details class="shot-video-context-ir">
    <summary>本地 H3 实际用的提示词（直出，已跳过 Context-IR）</summary>
    <pre>${escape(contextIr.expandedPrompt)}</pre>
  </details>`;
  }
  const tokens = Number(contextIr.usage?.total_tokens) > 0 ? `，用量 ${Number(contextIr.usage.total_tokens).toLocaleString()} tokens` : "";
  return `<details class="shot-video-context-ir">
    <summary>本地 H3 实际用的提示词（MiniMax Context-IR 扩写${escape(tokens)}）</summary>
    <pre>${escape(contextIr.expandedPrompt)}</pre>
  </details>`;
}

// ---- 镜头视频「之前生成的版本」（2026-10-24）----
// 每生成一次，这一镜的结果整份换成新的一批，旧的只留在服务端的历史修订里。服务端只列当前分镜版本下生成、
// 文件还在的那些，并说明能不能换回（上一镜换过视频就接不上）；页面只展示、不自己判断。
let shotVideoHistoryTimer = null;
let shotVideoHistoryRequest = 0;

function scheduleShotVideoHistoryRefresh(delay = 150) {
  clearTimeout(shotVideoHistoryTimer);
  shotVideoHistoryTimer = setTimeout(() => { refreshShotVideoHistory().catch(() => {}); }, delay);
}

async function refreshShotVideoHistory() {
  const variantId = selectedVariant()?.id;
  const { projectId, runId } = state.production;
  if (!variantId || !projectId || !runId || !state.animationPlans?.[variantId]) return;
  const request = ++shotVideoHistoryRequest;
  const workspaceEpoch = browserWorkspace.epoch;
  const result = await api("/api/production/shot-video/history", { projectId, runId, variantId });
  if (request !== shotVideoHistoryRequest || !browserWorkspace.isCurrent(workspaceEpoch)) return;
  if (state.production.runId !== runId || selectedVariant()?.id !== variantId) return;
  state.shotVideoHistory = { runId, variantId, shots: result?.shots || {} };
  for (const shot of state.animationPlans[variantId]?.shotPlan || []) updateShotVideoResult(shot.shotId);
}

function shotVideoHistoryFor(shotId) {
  const history = state.shotVideoHistory;
  if (!history || history.runId !== state.production.runId || history.variantId !== selectedVariant()?.id) return null;
  return history.shots?.[shotId] || null;
}

function renderShotVideoHistory(shotId) {
  const history = shotVideoHistoryFor(shotId);
  const versions = history?.versions || [];
  if (!versions.length) return "";
  const style = shotVideoAspectStyle(shotFrameContext(shotId)?.plan?.productionStrategy?.targetAspectRatio);
  return `<details class="shot-video-history" data-shot-video-history="${escape(shotId)}"${state.shotVideoHistoryOpen[shotId] ? " open" : ""}>
    <summary>之前生成的版本（${versions.length}）</summary>
    ${versions.map((version) => {
      const meta = [`${shotVideoGeneratedAtText(version.createdAt)} 生成`, shotVideoResultLabel(version.videos[0] || {}),
        version.continuitySourceShotId ? `用了 ${version.continuitySourceShotId} 的抽帧` : ""].filter(Boolean).join(" · ");
      const aspectRatio = shotFrameContext(shotId)?.plan?.productionStrategy?.targetAspectRatio;
      const cards = version.videos.map((video) => shotVideoTileHtml({
        url: video.outputUrl, aspectRatio, video,
        badge: video.index === version.selectedIndex && version.videos.length > 1 ? "当时选中" : ""
      })).join("");
      const action = version.restorable
        ? `<button class="outline-button" type="button" data-restore-shot-video="${escape(shotId)}" data-revision="${escape(version.revision)}">换回这一版</button>`
        : `<p class="shot-video-history-blocked">${escape(version.reason)}</p>`;
      return `<div class="shot-video-history-version">
        <p class="shot-video-history-meta">${escape(meta)}</p>
        <div class="shot-video-tiles" style="${escape(style)}">${cards}</div>
        ${action}
      </div>`;
    }).join("")}
  </details>`;
}

async function recoverShotVideoForCanvas(variantId, shotId, taskId, provider) {
  const workspaceEpoch = browserWorkspace.epoch;
  if (!state.production.projectId || !state.production.runId) {
    ensureCanvasToasts().show({ key: "shot-video-recover", tone: "error", message: "当前没有活跃的生产项目，无法重新获取状态。" });
    return;
  }
  const artifactId = shotVideoArtifactId(variantId, shotId);
  const token = beginArtifactRequest(state.production, artifactId, crypto.randomUUID());
  try {
    const endpoint = provider === "Lovart" ? "lovart-recover" : provider === "Dreamina" ? "dreamina-recover" : "libtv-recover";
    const result = await api(`/api/production/shot-video/${endpoint}`, { ...token, variantId, shotId, taskId,
      ...(["Lovart", "Dreamina"].includes(provider) && {accountVersion:state.providers[provider]?.version}) });
    assertCurrentProductionRequest(token);
    acceptProductionCommit(result);
    if (provider === "Dreamina") void canvasAccount?.refresh();
    setShotVideoStateItem(shotId, result.content, variantId);
    updateShotVideoResult(shotId);
    renderShotVideoModalResults();
    ensureCanvasToasts().show({ key: "shot-video-recover", tone: "ready", message: `已从 ${provider === "Dreamina" ? "即梦" : provider} 找回 ${shotId} 成片` });
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    ensureCanvasToasts().show({ key: "shot-video-recover", tone: "error", message: error.message || `重新获取 ${shotId} 状态失败` });
  } finally {
    finishArtifactRequest(state.production, token);
    scheduleShotVideoHistoryRefresh(0);
  }
}

async function adoptUpscaledShotVideoForCanvas(variantId, { shotId, outputUrl, engine, resolution, preset, skipConfirm = false }) {
  const workspaceEpoch = browserWorkspace.epoch;
  if (!state.production.projectId || !state.production.runId) {
    throw new Error("当前没有活跃的生产项目，无法应用超清视频。");
  }
  const dependents = shotVideoHistoryFor(shotId)?.dependents || [];
  if (!skipConfirm && dependents.length && !window.confirm(`设为当前视频后，${dependents.join("、")} 用原视频抽帧生成的镜头会失效，需要重新生成。继续吗？`)) {
    return false;
  }
  const artifactId = shotVideoArtifactId(variantId, shotId);
  const token = beginArtifactRequest(state.production, artifactId, crypto.randomUUID());
  try {
    const result = await api("/api/production/shot-video/adopt-upscaled", {
      ...token,
      variantId,
      shotId,
      outputUrl,
      engine,
      resolution,
      preset
    });
    assertCurrentProductionRequest(token);
    acceptProductionCommit(result);
    setShotVideoStateItem(shotId, result.content, variantId);
    const prefix = `shotVideo:${variantId}:`;
    for (const staleId of result.staleArtifactIds || []) {
      if (staleId.startsWith(prefix)) updateShotVideoResult(staleId.slice(prefix.length));
    }
    updateShotVideoResult(shotId);
    renderShotVideoModalResults();
    const stale = (result.staleArtifactIds || []).filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
    const label = String(resolution || "").toUpperCase();
    ensureCanvasToasts().show({
      key: `shot-video-upscale:${shotId}`,
      tone: "ready",
      message: `${shotId} 已设为超清版本（${label}）${stale.length ? `；${stale.join("、")} 已失效` : ""}`
    });
    return true;
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return false;
    throw error;
  } finally {
    finishArtifactRequest(state.production, token);
    scheduleShotVideoHistoryRefresh(0);
  }
}

async function restoreShotVideoVersion(shotId, revision) {
  const workspaceEpoch = browserWorkspace.epoch;
  const variant = selectedVariant();
  if (!variant) return setAnimationStatus("当前没有选中的主题变体。", "error");
  // 换掉这一镜的当前视频，依赖它的下一镜（用了它的抽帧）会被作废：先说清楚再换。
  const dependents = shotVideoHistoryFor(shotId)?.dependents || [];
  if (dependents.length && !window.confirm(`换回这一版后，${dependents.join("、")} 用这一镜抽帧生成的视频会失效，需要重新生成。继续吗？`)) return;
  const artifactId = shotVideoArtifactId(variant.id, shotId);
  const token = beginArtifactRequest(state.production, artifactId, crypto.randomUUID());
  try {
    const result = await api("/api/production/shot-video/restore", { ...token, variantId: variant.id, shotId, revision });
    assertCurrentProductionRequest(token);
    acceptProductionCommit(result);
    setShotVideoStateItem(shotId, result.content, variant.id);
    const prefix = `shotVideo:${variant.id}:`;
    for (const staleId of result.staleArtifactIds || []) if (staleId.startsWith(prefix)) updateShotVideoResult(staleId.slice(prefix.length));
    updateShotVideoResult(shotId);
    renderShotVideoModalResults();
    const stale = (result.staleArtifactIds || []).filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));
    setAnimationStatus(`${shotId} 已换回之前生成的版本。${stale.length ? `${stale.join("、")} 的视频已失效，需要重新生成。` : ""}`, "ready");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    setAnimationStatus(error.message || "换回之前的版本失败。", "error");
  } finally {
    finishArtifactRequest(state.production, token);
    scheduleShotVideoHistoryRefresh(0);
  }
}

function resultHeader(kicker, title, badge = "", action = "") {
  // 标题常是模型写的剧情/分镜标题，按文本转义，不当 HTML 拼。
  return `<div class="result-title"><div><p>${kicker}</p><h3>${escape(title)}</h3></div>${badge ? `<span class="confidence">${escape(badge)}</span>` : ""}${action}</div>`;
}
function block(label, content) { return `<div class="result-block"><span class="block-label">${label}</span>${content}</div>`; }
function cell(label, value) { return `<div class="data-cell"><span>${label}</span><strong>${escape(value || "待确认")}</strong></div>`; }
function uncertainties(items = []) { return items.length ? `<div class="warning-box"><b>待确认：</b> ${items.map((item) => escape(item.reason || item.unknown)).join("；")}</div>` : ""; }
function joinParts(object = {}, keys = []) { return keys.map((key) => object?.[key]).filter(Boolean).join(" · "); }
function reveal(element) { element.classList.remove("hidden"); }

function setStage(stage, status) {
  const element = document.querySelector(`[data-stage="${stage}"]`);
  element.className = status;
  element.querySelector("b").textContent = ({ active: "生成中", done: "完成", error: "失败", paused: "已暂停", stopped: "已停止", detached: "跟踪已结束" })[status] || "等待";
}
function resetPipeline() { document.querySelectorAll(".pipeline li").forEach((item) => { item.className = ""; item.querySelector("b").textContent = "等待"; }); }
function setRunning(running) {
  state.running = running;
  renderDirectorControls();
}
function setStoryRunning(running) {
  renderFullStoryControls({ running });
}

function selectedFullStoryTask() {
  const variant = selectedVariant();
  return variant ? taskForUi({ kinds: ["fullStory"], artifactId: `fullStory:${variant.id}`, rootOnly: true }) : null;
}

function syncStorySlateStage() {
  const variant = selectedVariant();
  const fullStory = variant ? state.fullStories[variant.id] || null : null;
  const animationPlan = variant ? state.animationPlans[variant.id] || null : null;
  const hasStory = Boolean(fullStory);
  const hasValidPlan = Boolean(hasStory && animationPlan && !legacyAnimationPlanVersion(animationPlan));
  const storyBusy = state.storyRunning || elements.fullStoryControls.classList.contains("active");
  const animationBusy = state.animationRunning || elements.animationGenerate.classList.contains("running");
  const step1Done = hasStory && !storyBusy;
  const step2Locked = !hasStory && !animationBusy;
  const step2Done = hasValidPlan && !animationBusy;
  const step2Active = hasStory && (!hasValidPlan || animationBusy);

  elements.storyStepFullStory.classList.toggle("is-done", step1Done);
  elements.storyStepFullStory.classList.toggle("is-active", !step1Done);
  elements.storyStepFullStory.classList.toggle("is-running", storyBusy);
  elements.storyStepFullStoryTitle.textContent = fullStoryLabel();
  elements.rerunFullStory.disabled = elements.storyGenerate.disabled;

  elements.storyStepAnimation.classList.toggle("is-locked", step2Locked);
  elements.storyStepAnimation.classList.toggle("is-done", step2Done);
  elements.storyStepAnimation.classList.toggle("is-active", step2Active);
  elements.storyStepAnimation.classList.toggle("is-running", animationBusy);
  const animNoun = isStoryEntryMode() ? "分镜" : "动画分镜";
  elements.storyStepAnimationTitle.textContent = step2Active ? `下一步 · ${animNoun}` : animNoun;
  elements.storyStepAnimationLockedHint.textContent = `先完成${fullStoryLabel()}`;
  elements.rerunAnimationPlan.disabled = elements.animationGenerate.disabled;

  elements.storyStepCanvas.classList.toggle("hidden", !hasValidPlan);
  elements.openCanvas.classList.toggle("hidden", !hasValidPlan);
  elements.storyExportFooter.classList.toggle("hidden", !hasStory);
  elements.storyFooterSummary.textContent = hasValidPlan ? "2 / 2 步已就绪" : "1 / 2 步已完成";
}

function renderFullStoryControls({ running = state.storyRunning } = {}) {
  const variant = selectedVariant();
  const request = state.storyGenerationRequest;
  const starting = Boolean(variant && request?.variantId === variant.id && !request.taskId);
  const task = starting ? null : selectedFullStoryTask();
  const active = activeTaskForKinds(["fullStory"], { rootOnly: true });
  const noun = fullStoryLabel();
  const view = fullStoryControlView(task, {
    starting,
    pendingAction: state.storyControlRequests[task?.taskId]?.action || "",
    // 粘贴完整故事：这一步是按原文拆分镜头，拆过之后叫「重新拆分」。
    idleLabel: variant?.storySourceSlot
      ? (state.fullStories[variant.id] ? "重新拆分镜头" : "按原文拆分镜头")
      : "生成完整剧情",
    noun
  });
  let label = view.label;
  if (!view.visible && active) {
    label = `${durableTaskTargetContext(active).variantId} · ${fullStoryControlView(active, { noun }).label}`;
  } else if (!view.visible && request && running) {
    label = `${request.variantId} · 正在启动${noun}…`;
  }
  elements.fullStoryControls.classList.toggle("active", view.visible);
  elements.storyGenerate.classList.toggle("running", view.visible);
  elements.storyGenerate.querySelector("span").textContent = label;
  elements.fullStoryButtonSub.textContent = view.visible ? "" : storyModelLabel();
  elements.storyGenerate.disabled = running || Boolean(active) || view.visible || !variant;
  elements.fullStoryStartArrow.classList.toggle("hidden", view.visible);
  elements.fullStoryControlHint.classList.toggle("hidden", !view.visible);
  for (const button of [elements.terminateFullStory, elements.pauseFullStory]) button.classList.toggle("hidden", !view.visible);
  elements.terminateFullStory.disabled = view.stopDisabled;
  elements.pauseFullStory.disabled = view.pauseDisabled;
  elements.pauseFullStory.setAttribute("aria-label", view.pauseLabel);
  elements.pauseFullStory.setAttribute("title", view.pauseLabel);
  elements.pauseFullStory.innerHTML = view.paused
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7Z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6v12M16 6v12"/></svg>';
  syncStorySlateStage();
}

async function controlFullStory(action) {
  const task = selectedFullStoryTask();
  const variant = selectedVariant();
  if (!task || !variant || state.storyControlRequests[task.taskId]
    || (state.storyGenerationRequest?.variantId === variant.id && !state.storyGenerationRequest.taskId)) return;
  const view = fullStoryControlView(task);
  if (action === "terminate" ? view.stopDisabled : view.pauseDisabled || action !== view.pauseAction) return;
  const request = { taskId: task.taskId, variantId: variant.id, action, epoch: browserWorkspace.epoch };
  state.storyControlRequests[task.taskId] = request;
  renderFullStoryControls();
  try {
    const updated = await controlDurableTask(task.taskId, action);
    if (!browserWorkspace.isCurrent(request.epoch)) return;
    if (updated?.taskId !== request.taskId) throw new Error("完整剧情控制返回了不同任务，请刷新后重试。");
    // Keep the scoped server snapshot even if the user has navigated away.
    // Only the currently selected task may update the visible status/controls.
    updateTaskSnapshot(updated, { render: false });
    if (state.selectedVariantId !== request.variantId || selectedFullStoryTask()?.taskId !== request.taskId) return;
    syncStoryTaskStatus({ includeTerminal: true });
  } catch (error) {
    if (!browserWorkspace.isCurrent(request.epoch) || state.selectedVariantId !== request.variantId
      || selectedFullStoryTask()?.taskId !== request.taskId) return;
    setStoryStatus(error.message || "完整剧情控制失败，请重试。", "error");
  } finally {
    if (state.storyControlRequests[request.taskId] === request) {
      delete state.storyControlRequests[request.taskId];
      renderFullStoryControls();
    }
  }
}

function renderFullStoryTaskError(error, fallback, variantId) {
  if (state.selectedVariantId !== variantId) return;
  if (error.task?.kind === "fullStory") {
    const latest = latestTaskForTarget(state.taskSnapshots, {
      kinds: ["fullStory"], artifactId: `fullStory:${variantId}`, rootOnly: true
    });
    if (latest && latest.taskId !== error.task.taskId) return;
    const view = taskUiView(latest || error.task);
    setStoryStatus(view.message, view.tone);
    state.storyTaskStatusVisible = true;
    return;
  }
  setStoryStatus(
    isTaskCapacityError(error) ? taskCapacityMessage(error) : `${error.message || fallback}${failedStageUsageSuffix()}`,
    isTaskCapacityError(error) ? "warn" : "error"
  );
}
function selectedAnimationPlanTask() {
  const variant = selectedVariant();
  if (!variant) return null;
  const active = activeTaskForKinds(["animationPlan"], { artifactId: `animationPlan:${variant.id}`, rootOnly: true });
  if (active) return active;
  if (state.animationGenerationRequest?.variantId === variant.id && state.animationGenerationRequest.taskId) {
    const tracked = state.taskSnapshots[state.animationGenerationRequest.taskId];
    if (tracked && isActiveTask(tracked)) return tracked;
  }
  return null;
}

function renderAnimationControls() {
  const button = elements.terminateAnimationPlan;
  if (!button) return;
  const task = selectedAnimationPlanTask();
  const visible = Boolean(task && isActiveTask(task));
  const terminating = Boolean(task && (state.animationControlRequests[task.taskId] || task.progress?.controlState === "terminating"));
  button.classList.toggle("hidden", !visible);
  button.disabled = !visible || terminating;
}

async function controlAnimationPlan(action = "terminate") {
  const task = selectedAnimationPlanTask();
  const variant = selectedVariant();
  if (!task || !variant || action !== "terminate" || state.animationControlRequests[task.taskId]) return;
  const request = { taskId: task.taskId, variantId: variant.id, action, epoch: browserWorkspace.epoch };
  state.animationControlRequests[task.taskId] = request;
  renderAnimationControls();
  try {
    const updated = await controlDurableTask(task.taskId, action);
    if (!browserWorkspace.isCurrent(request.epoch)) return;
    if (updated?.taskId !== request.taskId) throw new Error("分镜任务控制返回了不同任务，请刷新后重试。");
    updateTaskSnapshot(updated, { render: false });
    if (state.selectedVariantId !== request.variantId) return;
    syncStoryTaskStatus({ includeTerminal: true });
  } catch (error) {
    if (!browserWorkspace.isCurrent(request.epoch) || state.selectedVariantId !== request.variantId) return;
    setAnimationStatus(error.message || "停止分镜生成失败，请重试。", "error");
  } finally {
    if (state.animationControlRequests[request.taskId] === request) {
      delete state.animationControlRequests[request.taskId];
      renderAnimationControls();
    }
  }
}

function setAnimationRunning(running) {
  elements.animationGenerate.classList.toggle("running", running);
  const variant = selectedVariant();
  const fullStory = variant ? state.fullStories[variant.id] || state.output.fullStory : null;
  elements.animationGenerate.textContent = running
    ? `正在生成${planShortLabel()}…`
    : `生成${planLabel()}`;
  elements.animationGenerate.disabled = running || !variant || !fullStory;
  elements.animationPlan.querySelectorAll("[data-regenerate-storyboard]").forEach((button) => { button.disabled = running; });
  // 分场页上的配乐开关：生成分镜期间不能拨，免得界面显示的和正在生成的那份不一致。
  renderStoryMusicControl();
  renderAnimationControls();
  updateStoryExportActions();
  syncStorySlateStage();
}
function setStoryStatus(message, tone = "") {
  state.storyTaskStatusVisible = false;
  elements.storyStatus.textContent = message;
  elements.storyStatus.className = `story-status ${tone}`;
}
function setAnimationStatus(message, tone = "") {
  elements.animationStatus.textContent = message;
  elements.animationStatus.className = `story-status ${tone}`;
  const showNotice = Boolean(message) && ["error", "warn"].includes(tone);
  if (storyboardCanvas) {
    elements.canvasNotice.hidden = true;
    elements.canvasNotice.textContent = "";
    if (showNotice) ensureCanvasToasts().show({ key: "canvas-animation", message, tone });
    else canvasToasts?.dismiss("canvas-animation");
    return;
  }
  elements.canvasNotice.hidden = !showNotice;
  elements.canvasNotice.textContent = showNotice ? message : "";
}

function updateTaskSnapshot(task, { render = true } = {}) {
  if (task?.projectId !== state.production.projectId || task?.runId !== state.production.runId) return;
  const quote = task.progress?.lovartQuote;
  if (!canvasAccount && !document.hidden && task.status === "running" && quote && quote.version === state.providers.Lovart?.version) {
    void answerLovartQuote(quote, task.runId, quote.version).catch(error => setAnimationStatus(error.message, "error"));
  }
  if (!rememberTaskSnapshot(state.taskSnapshots, task)) return;
  if (task.status === "completed" && [task.modelSnapshot?.imageGeneration,task.modelSnapshot?.shotVideo].some(setting => ["Lovart", "Dreamina"].includes(setting?.provider))) {
    void canvasAccount?.refresh();
  }
  applyTaskMediaStatus(task, { render });
  if (render && ["shotVideoPrompt","characterReferenceImages","locationReferenceImages","canvasShotImage","canvasPanorama"].includes(task.kind)) storyboardCanvas?.refreshJobs();
  if (render) {
    syncDirectorTaskStatus();
    syncStoryTaskStatus();
    syncCharacterImageTaskStatus();
    syncShotVideoTaskStatus();
    if (storyboardCanvas && task.kind === "shotVideo") {
      const target = durableTaskTargetContext(task);
      if (target.variantId === state.selectedVariantId && target.shotId && target.shotId !== state.shotVideoGeneration.shotId) {
        if (taskForUi({ kinds: ["shotVideo"], artifactId: target.artifactId })?.taskId === task.taskId) {
          const view = taskUiView(task);
          notifyShotVideoToast(view.message, view.tone, target.shotId);
        }
      }
      if (!isActiveTask(task)) storyboardCanvas.refreshMaterials();
    }
  }
  scheduleDirectorAgentRefresh();
}

function applyTaskMediaStatus(task, { render = false } = {}) {
  const target = durableTaskTargetContext(task);
  if (task.kind === "shotVideo" && task.status !== "completed") {
    if (taskForUi({ kinds: [task.kind], artifactId: target.artifactId })?.taskId !== task.taskId) return;
    const view = taskStatusView(task, { lovartVideos: state.providers.Lovart?.videos });
    setShotVideoStateItem(
      target.shotId,
      view.busy
        ? { ...shotVideoRunningStateFromTask(task, 1, task.modelSnapshot?.shotVideo?.provider), message: view.message }
        : {
            status: "error",
            message: view.message,
            provider: task.modelSnapshot?.shotVideo?.provider,
            taskId: task.taskId,
            remoteTaskId: task.progress?.remoteTaskId || "",
            remoteProjectId: task.progress?.lovartReceipt?.projectId
          },
      target.variantId
    );
    if (render && target.variantId === state.selectedVariantId) updateShotVideoResult(target.shotId);
  }
}

function taskForUi(options) {
  const task = latestTaskForTarget(state.taskSnapshots, options);
  // A completed task for an older Artifact revision must not label a new Plan
  // or a different set of media as completed.
  if (!task || isActiveTask(task)) return task;
  if (task.status === "completed") return taskResultIsCurrent(state.production, task) ? task : null;
  // Failures from a superseded Plan/Story are history, not the current target's
  // status. This only selects a UI snapshot; frozen task refs stay untouched.
  if ((task.frozenDependencies || []).some((ref) => {
    const current = state.production.artifacts[ref.artifactId];
    return !current || current.status !== "current" || current.revision !== ref.revision || current.contentDigest !== ref.contentDigest;
  })) return null;
  if (Object.entries(task.targetExpectedRevisions || {}).some(([artifactId, revision]) =>
    (state.production.artifacts[artifactId]?.revision || null) !== revision)) return null;
  return task;
}

function taskUiView(task) {
  const modelLabel = [...new Set(Object.values(task.modelSnapshot || {})
    .map((item) => [modelDisplayLabel(item.provider, item.model), item.resolution].filter(Boolean).join(" · ")).filter(Boolean))].join(" / ");
  if (task.kind === "fullStory") return fullStoryTaskView(task, { modelLabel, noun: fullStoryLabel() });
  const view = taskStatusView(task, { modelLabel, kindLabel: storyEntryTaskKindLabel(task.kind), lovartVideos: state.providers.Lovart?.videos });
  if (!view.busy) view.message += formatStageUsageSuffix(task.usage);
  return view;
}

function activeTaskForKinds(kinds, { rootOnly = false, artifactId } = {}) {
  return latestTaskForTarget(Object.fromEntries(Object.entries(state.taskSnapshots)
    .filter(([, task]) => isActiveTask(task))), { kinds, rootOnly, artifactId });
}

function syncStoryTaskStatus({ includeTerminal = false } = {}) {
  syncFullStoryTaskStatus({ includeTerminal });
  const variant = selectedVariant();
  if (!variant) return;
  // 分镜一栏只显示这一篇的任务（2026-10-25）。原来 Run 里任何一篇的分镜任务都套到当前页上，
  // 只加个「V3 · 」前缀，在 V2 页上看到的是 V3 的步骤和推理字数。页面一次只跑一份分镜
  // （state.animationRunning 是全局的），所以别的篇在跑时这一篇的按钮仍然禁用，只是写明在等谁。
  const apply = (kinds, artifactId, localRunning, setRunning, setStatus, button, label) => {
    const own = activeTaskForKinds(kinds, { artifactId });
    const other = own ? null : activeTaskForKinds(kinds);
    const task = own || taskForUi({ kinds, artifactId });
    setRunning(Boolean(own || other) || localRunning);
    const ownPlan = isStoryboardPlan(state.animationPlans[variant.id]);
    const wasWaiting = Boolean(state.animationWaitingFor);
    state.animationWaitingFor = "";
    if (own || (includeTerminal && task && !localRunning && !other)) {
      const view = taskUiView(task);
      setStatus(view.message, view.tone);
      if (view.busy) button.textContent = view.buttonLabel;
    } else if (other) {
      const waitingFor = durableTaskTargetContext(other).variantId || "另一篇";
      state.animationWaitingFor = waitingFor;
      setStatus(`${ownPlan ? `已生成${planShortLabel()}；` : ""}${waitingFor} 的${planShortLabel()}还在生成，完成后才能在这里生成。`, "");
      button.textContent = `${waitingFor} 的${planShortLabel()}还在生成…`;
    } else if (localRunning) {
      setStatus(`正在生成${label}…`, "active");
    } else if (wasWaiting) {
      // 等的那一篇跑完了：「还在生成」的说明换回这一篇自己的状态（按钮文字由 setRunning 复原）。
      setStatus(ownPlan ? `已生成${planShortLabel()}。` : "", "");
    }
  };
  apply(["animationPlan", "characterReferenceRefine"], `animationPlan:${variant.id}`, state.animationRunning,
    setAnimationRunning, setAnimationStatus, elements.animationGenerate, "动画生产包");
  renderAnimationControls();
}

function syncFullStoryTaskStatus({ includeTerminal = false } = {}) {
  const variant = selectedVariant();
  const current = selectedFullStoryTask();
  const active = isActiveTask(current) ? current : activeTaskForKinds(["fullStory"], { rootOnly: true });
  const request = state.storyGenerationRequest;
  const task = active || current;
  setStoryRunning(Boolean(active) || state.storyRunning);
  if (!variant) return;
  if (active || (includeTerminal && task && (!state.storyRunning || task.taskId === request?.taskId))) {
    const view = taskUiView(task);
    const target = durableTaskTargetContext(task);
    const prefix = target.variantId && target.variantId !== variant.id ? `${target.variantId} · ` : "";
    setStoryStatus(`${prefix}${view.message}`, view.tone);
    state.storyTaskStatusVisible = true;
  } else if (state.storyRunning && request) {
    const prefix = request.variantId !== variant.id ? `${request.variantId} · ` : "";
    setStoryStatus(`${prefix}正在启动完整剧情生成…`, "active");
    state.storyTaskStatusVisible = true;
  } else if (state.storyTaskStatusVisible) {
    const story = state.fullStories[variant.id];
    setStoryStatus(story ? `已生成完整剧情 · ${storyModelLabel()}` : "准备生成完整剧情。", story ? "ready" : "");
  }
}

function syncCharacterImageTaskStatus({ includeTerminal = false } = {}) {
  if (!state.characterImageGeneration.open) return false;
  const variant = selectedVariant();
  const index = Number(elements.characterImageRole.value) || 0;
  const task = taskForUi({ kinds: ["characterReferenceImages"], artifactId: `characterImages:${variant?.id}:${index}` });
  if (!task || (!isActiveTask(task) && !includeTerminal)) return false;
  const view = taskUiView(task);
  state.characterImageGeneration.running = view.busy;
  if (Number(task.progress?.expectedCount) > 0) {
    state.characterImageGeneration.count = Number(task.progress.expectedCount);
    elements.characterImageCount.value = String(task.progress.expectedCount);
  }
  setCharacterImageRunning(view.busy);
  setCharacterImageStatus(view.message, view.tone);
  if (view.busy) elements.generateCharacterImages.querySelector("span").textContent = view.buttonLabel;
  return true;
}

function syncShotVideoTaskStatus({ includeTerminal = false, shotId } = {}) {
  if (!state.shotVideoGeneration.open && !shotId) return false;
  const targetShotId = shotId || state.shotVideoGeneration.shotId;
  const artifactId = `shotVideo:${state.selectedVariantId}:${targetShotId}`;
  const task = taskForUi({ kinds: ["shotVideo"], artifactId });
  if (!task || (!isActiveTask(task) && !includeTerminal)) return false;
  const view = taskUiView(task);
  const viewingSame = state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === targetShotId;
  if (viewingSame) {
    setShotVideoGeneratorRunning(view.busy);
    setShotVideoStatus(view.message, view.tone, { shotId: targetShotId });
    if (view.busy) elements.confirmGenerateShotVideo.querySelector("span").textContent = view.buttonLabel;
  } else {
    notifyShotVideoToast(view.message, view.tone, targetShotId);
  }
  return true;
}

function syncDirectorTaskStatus() {
  if (isStoryEntryMode()) {
    const storyPipeline = latestTaskForTarget(state.taskSnapshots, { kinds: ["storyPipeline"], rootOnly: true });
    if (storyPipeline) renderStoryPipelineTaskStatus(storyPipeline);
    return;
  }
  const pipeline = latestTaskForTarget(state.taskSnapshots, { kinds: ["directorPipeline"], rootOnly: true });
  if (pipeline) renderDirectorTaskStatus(pipeline);
  const variants = latestTaskForTarget(state.taskSnapshots, { kinds: ["variants"], rootOnly: true });
  if (variants && (!pipeline || variants.createdAt > pipeline.createdAt)) {
    const view = taskUiView(variants);
    setStage("variants", view.busy ? "active" : variants.status === "completed" ? "done" : "error");
  }
}
function storyModelLabel() { return modelDisplayLabel(state.storyProvider, state.storyModel); }
function animationModelLabel() { return modelDisplayLabel(state.animationProvider, state.animationModel); }
function shotVideoSetting() {
  const setting = effectiveStageSetting("shotVideo");
  return { ...setting, provider: setting.provider || "Seedance" };
}
function shotVideoProviderLabel(provider = shotVideoSetting().provider) {
  return SHOT_VIDEO_PROVIDER_LABELS[provider] || provider || "视频模型";
}
// ---- 镜头视频的生成分辨率（2026-10-10）----
// 每个视频模型各记一份上次的选择，只存在这个标签页的 sessionStorage 里（与模型选择同一层，不长期保存）。
// 选回服务端默认值就不记：请求里不带 resolution，由服务端按配置决定，与没选完全一样。
function readShotVideoResolutionChoices() {
  try {
    const value = JSON.parse(sessionStorage.getItem(SHOT_VIDEO_RESOLUTION_STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeShotVideoResolutionChoice(setting, value) {
  const choices = readShotVideoResolutionChoices();
  const key = `${setting.provider}:${setting.model || ""}`;
  if (value) choices[key] = value;
  else delete choices[key];
  try {
    sessionStorage.setItem(SHOT_VIDEO_RESOLUTION_STORAGE_KEY, JSON.stringify(choices));
  } catch {
    // 存不下只影响刷新后记不记得这次的选择，本次照常按页面上选的发送。
  }
}

// 当前视频模型的分辨率：能选哪些、服务端默认值（来自 /api/health）、这个标签页选了什么、能不能直接生成。
// 服务端配的默认值不适用于这个模型时不替换成别的值，要求先明确选一个（ready=false）。
const libTvResolutions = new Map();
function loadLibTvResolutions(model) {
  if (!model || libTvResolutions.has(model)) return;
  libTvResolutions.set(model, {});
  void fetch("/api/libtv/video-resolutions?model=" + encodeURIComponent(model)).then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "无法读取 LibTV 分辨率。");
    libTvResolutions.set(model, data);
  }).catch(error => {
    libTvResolutions.set(model, { error: error.message });
  }).finally(() => {
    const current = shotVideoSetting();
    if (current.provider === "LibTV" && current.model === model) {
      renderShotVideoResolutionControl();
      if (storyboardCanvas) syncCanvasGenerateButton();
    }
  });
}
function canvasFormatOptions(ratios, formats, ratio) {
  if (!formats) return {ratios, sizes:[], supported:ratios.includes(ratio)};
  const supports = (format, value) => !format.ratios || format.ratios.includes(value);
  const declared = formats.flatMap(format => format.ratios || ratios).filter(isMediaOutputAspectRatio);
  const allowed = [...new Set(declared)];
  const sizes = [...new Set(formats.filter(format => supports(format,ratio)).flatMap(format => format.sizes))];
  return {ratios:allowed, sizes, supported:allowed.includes(ratio)};
}

function shotVideoResolutionState(setting = shotVideoSetting()) {
  const provider = setting.provider;
  const model = setting.model || "";
  const intent = provider === "LibTV" && allReferenceAssetDescriptors(state.shotVideoGeneration.shotId).length ? "reference" : "generate";
  const catalog = provider === "LibTV" && libTvResolutions.get(model);
  const formats = catalog?.formats?.[intent];
  const plan = storyboardCanvas && shotFrameContext(state.shotVideoGeneration.shotId)?.plan;
  const platform = canvasFormatOptions(["16:9","9:16"], formats, canvasVideoRatio(plan));
  const options = provider === "LibTV" ? formats && storyboardCanvas ? platform.sizes : catalog?.[intent] || [] : shotVideoResolutionOptions(provider, model);
  const ratioUnsupported = Boolean(storyboardCanvas && !platform.supported && !(provider === "LibTV" && !formats));
  const defaultInfo = state.providers?.[provider]?.resolutionDefaults?.[model] || null;
  if (!options.length) return { setting, options, defaultInfo, ratios:platform.ratios, ratioUnsupported, defaultValue: "", selected: "", explicit: false, ready:!ratioUnsupported };
  const defaultValue = defaultInfo && !defaultInfo.error ? defaultInfo.value || "" : "";
  const key = provider + ":" + model;
  const saved = state.shotVideoGeneration.canvasResolutions || {};
  const remembered = storyboardCanvas && Object.hasOwn(saved,key) ? saved[key] : readShotVideoResolutionChoices()[key];
  const explicit = options.includes(remembered) && remembered !== defaultValue;
  return {
    setting,
    options,
    defaultInfo,
    defaultValue,
    selected: explicit ? remembered : defaultValue,
    explicit,
    ratios:platform.ratios, ratioUnsupported,
    ready: !ratioUnsupported && (explicit || !defaultInfo?.error)
  };
}

function shotVideoResolutionRequestFields(resolution = shotVideoResolutionState()) {
  return resolution.explicit ? { resolution: resolution.selected } : {};
}

function shotVideoResolutionNotReadyText(resolution) {
  if (resolution.ratioUnsupported) return "当前模型或模式不支持此画幅，请调整画幅或模型。";
  return `请先在本镜的生成设置里选一个分辨率：服务端配置的默认值不能用于 ${modelName(resolution.setting.model) || "当前视频模型"}（${resolution.defaultInfo?.error || "默认值无效"}）。`;
}

function canvasVideoRatio(plan, ratio = state.shotVideoGeneration.outputAspectRatio) {
  return isMediaOutputAspectRatio(ratio) ? ratio : normalizeAnimationPlanAspectRatio(plan?.productionStrategy?.targetAspectRatio);
}

function videoCanvasParameterGroups(resolution = shotVideoResolutionState()) {
  const plan = shotFrameContext(state.shotVideoGeneration.shotId)?.plan;
  const ratio = canvasVideoRatio(plan);
  const choices = resolution.options.map(value => ({ value, label: value.toUpperCase() }));
  if (!resolution.defaultValue && !resolution.defaultInfo?.error) choices.unshift({value:"", label:"模型默认"});
  return [
    { key:"ratio", label:"画幅", value:ratio, choices:resolution.ratios.map(value => ({value,label:value})), note:resolution.ratioUnsupported ? shotVideoResolutionNotReadyText(resolution) : "" },
    { key:"resolution", label:"分辨率", value:resolution.selected, choices,
      note:elements.shotVideoResolutionHint.textContent },
    { key:"count", label:"生成数量", value:String(state.shotVideoGeneration.count || 1),
      choices:Array.from(elements.shotVideoCount.options, option => ({value:option.value, label:option.textContent.trim()})) }
  ];
}

function renderCanvasVideoParameters(resolution = shotVideoResolutionState()) {
  if (!storyboardCanvas) return;
  const trigger = $("#shotVideoCanvasParameters");
  const [ratio, size, count] = videoCanvasParameterGroups(resolution);
  const shot = shotFrameContext(state.shotVideoGeneration.shotId)?.shot;
  const values = [
    ratio.value,
    size.value.toUpperCase() || (resolution.ready ? "默认" : "选分辨率"),
    formatShotDurationSeconds(shot),
    count.value + " 条"
  ];
  trigger.innerHTML = canvasParameterSummary(values, escape);
  trigger.setAttribute("aria-description", values.join("，"));
  refreshCanvasParameterMenu(trigger);
  void canvasBilling?.refresh();
}

function renderShotVideoResolutionControl(resolution = shotVideoResolutionState()) {
  const hint = elements.shotVideoResolutionHint;
  if (resolution.setting.provider === "LibTV") loadLibTvResolutions(resolution.setting.model);
  if (!resolution.options.length) {
    elements.shotVideoResolutionField.classList.add("hidden");
    hint.textContent = resolution.setting.provider === "Lovart" ? "使用当前 Lovart 账号积分，分辨率由模型决定。" : resolution.setting.provider === "LibTV"
      ? (libTvResolutions.get(resolution.setting.model)?.error || "使用 LibTV 当前模型和模式的默认分辨率，消耗已连接账户的积分。")
      : resolution.setting.provider === "MetaAI"
      ? "请保持已连接的 Meta AI 标签页打开。参考图和 MP4、MOV 将随提示词发送，成片显示实测尺寸和时长。"
      : "当前视频模型没有分辨率参数，本次请求不发送分辨率。";
    hint.className = "shot-video-resolution-hint";
    renderCanvasVideoParameters(resolution);
    return resolution;
  }
  elements.shotVideoResolutionField.classList.remove("hidden");
  const { options, defaultInfo, defaultValue, selected } = resolution;
  const placeholder = defaultInfo?.error
    ? `<option value="" disabled${selected ? "" : " selected"}>请选择分辨率</option>`
    : defaultValue ? "" : `<option value=""${selected ? "" : " selected"}>${storyboardCanvas ? "默认" : "默认（由服务端配置决定）"}</option>`;
  elements.shotVideoResolution.innerHTML = placeholder + options.map((value) =>
    `<option value="${escape(value)}"${value === selected ? " selected" : ""}>${escape(value)}${value === defaultValue && !storyboardCanvas ? "（默认）" : ""}</option>`).join("");
  elements.shotVideoResolution.value = selected;
  elements.shotVideoResolution.disabled = state.shotVideoGeneration.running;
  if (!resolution.ready) {
    hint.textContent = `服务端配置的默认分辨率不能用于这个模型：${defaultInfo.error}。请先选一个分辨率。`;
    hint.className = "shot-video-resolution-hint warn";
  } else if (resolution.setting.provider === "LibTV") {
    hint.textContent = "分辨率取自 LibTV 当前模型。留空使用平台默认值，生成消耗已连接账户的积分。";
    hint.className = "shot-video-resolution-hint";
  } else if (resolution.setting.provider === "LocalH3") {
    const preset = localH3ModelPreset(resolution.setting.model);
    const turbo = preset?.label ? `当前档位为${preset.label}。` : preset?.lora
      ? `现在选的是加速档（LoRA ${localH3ModelPreset(resolution.setting.model).steps} 步）：约快 2.5 倍，只实测过一镜，画面可能和 20 步有出入。`
      : "";
    hint.textContent = state.shotVideoGeneration.localH3SkipContextIr
      ? `本地 H3 只有 768P。已勾选跳过 Context-IR：当前英文 H3 规范提示词与参考素材将直接提交给所选推理后端出片（不调 MiniMax API）。${turbo}`
      : `本地 H3 只有 768P。出片前会先调一次 MiniMax Context-IR 整理提示词（约 5 毛、约 2 分钟），提示词和参考图会发给 MiniMax；之后在你自己的显卡上出片，要先开着 SSH 隧道。${turbo}`;
    hint.className = "shot-video-resolution-hint";
  } else if (resolution.setting.provider === "GeminiOmni") {
    hint.textContent = "复用 .env 的 GEMINI_API_KEY（Google AI Studio Interactions API）。支持 360p / 720p / 1080p、3–15 秒整数时长、最多 6 张 JPEG/PNG/WebP 参考图；暂不支持参考视频或音频。";
    hint.className = "shot-video-resolution-hint";
  } else if (resolution.setting.provider === "Veo") {
    hint.textContent = "走 Google Cloud Vertex AI 官方接口，需在 .env 配好 VERTEX_PROJECT_ID 与 Service Account / gcloud 凭据。支持 720p / 1080p、4/6/8 秒（带参考图或 1080p 时必须为 8 秒）、最多 3 张 JPEG/PNG/WebP 参考图；Lite 型号不支持参考图。";
    hint.className = "shot-video-resolution-hint";
  } else if (resolution.setting.provider === "Dreamina") {
    hint.textContent = "使用已连接即梦官网账号的积分（全能参考模式）。支持图片、视频和音频参考素材。";
    hint.className = "shot-video-resolution-hint";
  } else {
    hint.textContent = "分辨率越高，供应商收费越高、生成越慢。";
    hint.className = "shot-video-resolution-hint";
  }
  renderCanvasVideoParameters(resolution);
  return resolution;
}

// 只记下选择、刷新下拉框；不碰 4.0 分镜的单镜提示词（分辨率与提示词无关，不重写、不多调模型）。
function handleShotVideoResolutionChange() {
  const resolution = shotVideoResolutionState();
  if (!resolution.options.length) return;
  const provider = resolution.setting.provider;
  const value = elements.shotVideoResolution.value;
  const valid = resolution.options.includes(value);
  const choice = valid && value !== resolution.defaultValue ? value : "";
  if (storyboardCanvas) {
    const key = provider + ":" + resolution.setting.model;
    state.shotVideoGeneration.canvasResolutions = {...state.shotVideoGeneration.canvasResolutions,[key]:choice};
    syncCanvasVideoParameters({ resolutions: state.shotVideoGeneration.canvasResolutions });
    markCanvasChanged();
  } else writeShotVideoResolutionChoice(resolution.setting, choice);
  const updated = renderShotVideoResolutionControl();
  if (storyboardCanvas) syncCanvasGenerateButton();
  if (provider === "Veo" && state.shotVideoGeneration.open && state.shotVideoGeneration.shotId && updated.ready) {
    updateShotVideoGeneratorPreview();
  }
}

// 候选视频的分辨率：请求的值与 ffprobe 实测宽高并列，对不上也只是并列显示。
function shotVideoResolutionText(video = {}) {
  const requested = typeof video.resolution === "string" ? video.resolution : "";
  const width = Number(video.measuredWidth) || 0;
  const height = Number(video.measuredHeight) || 0;
  const measured = width > 0 && height > 0 ? `实测 ${width}×${height}` : "";
  if (requested && measured) return `${requested}（${measured}）`;
  return requested || measured;
}

function shotVideoResultLabel(video = {}, result = {}) {
  const setting = shotVideoSetting();
  const provider = video.provider || result.provider || setting.provider;
  const model = modelName(video.model || result.model || setting.model || "");
  // 型号 ID 太长又与供应商名重复（「Seedance 2.0 doubao-seedance-2-0-260128」）：已登记的三档 Seedance 与 H3 写成短名。
  if (provider === "Seedance" && /seedance-2-0/u.test(model)) return `Seedance 2.0 ${/fast/u.test(model) ? "fast" : /mini/u.test(model) ? "mini" : "标准版"}`;
  if (provider === "MetaAI") return "Meta AI 网页视频";
  if (provider === "GeminiOmni" && model === "gemini-omni-1.2-flash") return "Gemini Omni 1.2 Flash";
  if (provider === "Veo") {
    if (model === "veo-3.1-generate-001") return "Veo 3.1";
    if (model === "veo-3.1-fast-generate-001") return "Veo 3.1 Fast";
    if (model === "veo-3.1-lite-generate-001") return "Veo 3.1 Lite";
  }
  if (provider === "MiniMax" && model === "MiniMax-H3") return "MiniMax H3";
  if (provider === "LocalH3") {
    const preset = localH3ModelPreset(model);
    if (preset?.label) return preset.label;
    const base = /int8/u.test(preset?.unet || model) ? "本地 H3 INT8" : "本地 H3";
    return preset?.lora ? `${base} · 加速 ${preset.steps} 步` : base;
  }
  return model ? `${shotVideoProviderLabel(provider)} ${model}` : shotVideoProviderLabel(provider);
}

// 生成时间写成本地的「10-24 23:39」；解析不了就原样写出。
function shotVideoGeneratedAtText(value) {
  const date = new Date(value || "");
  if (!value || Number.isNaN(date.getTime())) return String(value || "");
  const pad = (number) => String(number).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function canvasModelName(stage, provider, model) {
  if (["LibTV","Lovart","Dreamina"].includes(provider)) {
    const catalog = stage === "imageGeneration" ? state.providers[provider]?.images : state.providers[provider]?.videos;
    const item = catalog?.find(row => row.id === model);
    return item ? item.name + (item.premium ? " · 会员" : "") : model;
  }
  if (provider === "LocalFlux") return "FLUX.2 klein 4B · 6-bit";
  if (provider === GEMINI_IMAGE_PROVIDER) return GEMINI_IMAGE_MODEL_LABELS[model] || model;
  if (provider === "Seedance" && MODEL_OPTION_CATALOG.Seedance.shotVideo.includes(model)) {
    return "Seedance 2.0" + (model.includes("-fast-") ? " Fast" : model.includes("-mini-") ? " Mini" : "");
  }
  if (provider === "Jimeng" && MODEL_OPTION_CATALOG.Jimeng.imageGeneration.includes(model)) {
    return model.includes("-lite-") ? "Seedream 5.0 Lite" : "Seedream 5.0";
  }
  if (provider === "LocalH3") return modelPickerText(model).split(" · ")[0];
  return model || provider;
}

function canvasModelButtonContent(stage, { provider, model }) {
  return mediaModelIcon(provider, model, stage) + '<span>' + escape(canvasModelName(stage, provider, model)) + '</span><i class="sc-model-caret" aria-hidden="true"></i>';
}

function canvasMediaModelOptions(stageKey) {
  const stage = mediaModelStages.find(item => item.key === stageKey);
  const current = stageKey === "shotVideo" ? shotVideoSetting() : imageGenerationSetting();
  const sources = { LocalFlux:"本机", Seedance: "火山方舟", Jimeng: "即梦", Dreamina: "即梦官网", GeminiImage: "Google", GeminiOmni: "Google", Veo: "Google", LocalH3: "本地 H3", MetaAI: "Meta AI" };
  return modelRoutesForStages([stage])
    .filter(({ provider, model }) => !["LibTV","Lovart","Dreamina"].includes(provider) || (state.providers[provider]?.connected && modelCatalogFor(provider, stageKey).includes(model)))
    .map(({ provider, model }) => ({
      provider, model, name: canvasModelName(stageKey, provider, model), source: sources[provider] || provider,
      icon: mediaModelIcon(provider, model, stageKey), current: provider === current.provider && model === current.model
    }))
    .sort((a, b) => Number(b.current) - Number(a.current) || Number(b.provider === current.provider) - Number(a.provider === current.provider));
}

function openCanvasMediaModels(stage, trigger, onSelect) {
  showCanvasModelMenu(trigger, {
    label: stage === "shotVideo" ? "视频模型" : "图片模型",
    options: () => canvasMediaModelOptions(stage),
    select: item => { applyCanvasMediaModel(stage, item); onSelect?.(); },
    connect: state.providers.LibTV?.connected || state.providers.Lovart?.connected || state.providers.Dreamina?.connected ? null : () => { closeCanvasModelMenu(); canvasAccount?.open(); },
    escape
  });
}

function applyCanvasMediaModel(stage, { provider, model }) {
  const next = { ...state.modelOverrides };
  const defaults = state.modelStages[stage];
  if (defaults?.provider === provider && defaults.model === model) delete next[stage];
  else next[stage] = { provider, model };
  applyModelOverrides(next);
}

let modelSettingsGroupFilter = "all";
const MODEL_STAGE_GROUPS = [
  { id: "analyze", label: "拆解与改写", title: "01 · 参考片拆解与改写", keys: ["analysis", "reconstruction", "brief", "visualGuardrails", "referenceRewrite"] },
  { id: "story", label: "剧情与分镜", title: "02 · 剧情与分镜制作", keys: ["fullStory", "animationPlan", "storyboardEditorial", "shotVideoPrompt", "shotVideoPromptReview", "characterReference", "variants"] },
  { id: "assist", label: "助手与质检", title: "03 · 助手与质量检查", keys: ["directorAgent", "storyPlanner", "storyPlannerReview", "oneSentenceEdit", "storyCandidateReview", "storyCandidateRevision", "storyQualityReview", "storyQualityRepair"] }
];

function modelStageGroupFor(key) {
  return MODEL_STAGE_GROUPS.find((group) => group.keys.includes(key)) || MODEL_STAGE_GROUPS[MODEL_STAGE_GROUPS.length - 1];
}

function isStageModifiedFromDefault(stageKey, setting, defaults = state.modelStages[stageKey] || {}) {
  const curThinking = setting.provider === "Gemini" ? (setting.thinkingLevel || "") : "";
  const defThinking = defaults.provider === "Gemini" ? (defaults.thinkingLevel || "") : "";
  return Boolean(
    setting.provider && setting.model && (
      setting.provider !== defaults.provider
      || setting.model !== defaults.model
      || curThinking !== defThinking
    )
  );
}

function modelSettingsModifiedCount() {
  return globalModelStages.filter((stage) => isStageModifiedFromDefault(stage.key, effectiveStageSetting(stage.key))).length;
}

function syncModelSettingsMeta() {
  const modifiedCount = modelSettingsModifiedCount();
  if (elements.modelSettingsSummaryPill) {
    elements.modelSettingsSummaryPill.textContent = modifiedCount
      ? `${globalModelStages.length} 个阶段 · 已改 ${modifiedCount} 项`
      : state.hasCustomModelDefaults
        ? `${globalModelStages.length} 个阶段 · 已存自定义默认`
        : `${globalModelStages.length} 个阶段 · 全部默认`;
    elements.modelSettingsSummaryPill.classList.toggle("is-modified", modifiedCount > 0);
  }
  if (elements.resetModelSettings) {
    elements.resetModelSettings.textContent = !modifiedCount && state.hasCustomModelDefaults ? "恢复 .env 默认" : "恢复默认";
  }
}

function applyModelSettingsFilter() {
  if (!elements.modelStageList) return;
  const query = String(elements.modelStageSearch?.value || "").trim().toLowerCase();
  for (const tab of elements.modelSettingsGroupTabs?.querySelectorAll?.("[data-model-group-tab]") || []) {
    const active = (tab.dataset?.modelGroupTab || "all") === modelSettingsGroupFilter;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  }
  for (const groupEl of elements.modelStageList.querySelectorAll?.("[data-model-group]") || []) {
    const groupId = groupEl.dataset?.modelGroup || "";
    const groupMatch = modelSettingsGroupFilter === "all" || groupId === modelSettingsGroupFilter;
    let visibleRows = 0;
    for (const row of groupEl.querySelectorAll?.("[data-model-stage]") || []) {
      const key = row.dataset?.modelStage || "";
      const stage = globalModelStages.find((item) => item.key === key);
      const current = effectiveStageSetting(key);
      const searchText = [stage?.label, stage?.hint, stage?.capability, current.provider, current.model, modelPickerText(current.model)]
        .filter(Boolean).join(" ").toLowerCase();
      const rowMatch = groupMatch && (!query || query.split(/\s+/u).every((part) => searchText.includes(part)));
      row.classList.toggle("hidden", !rowMatch);
      if (rowMatch) visibleRows += 1;
    }
    groupEl.classList.toggle("hidden", visibleRows === 0);
  }
}

function renderModelStageRowHtml(stage) {
  const current = effectiveStageSetting(stage.key);
  const defaultSetting = state.modelStages[stage.key] || {};
  const providerOptions = stageProviderOptions(stage);
  const selectedProvider = providerOptions.includes(current.provider) ? current.provider : providerOptions[0] || current.provider;
  const selectedModel = modelAllowedForStage(current.model, selectedProvider, stage.key)
    ? current.model
    : providerDefaultModel(selectedProvider, stage.key);
  const selectedThinking = resolvedStageThinkingLevel(selectedProvider, selectedModel, current.thinkingLevel || "");
  const thinkingLevels = selectedProvider === "Gemini" ? geminiSupportedThinkingLevels(selectedModel) : [];
  const showThinking = thinkingLevels.length > 0;
  const modified = isStageModifiedFromDefault(stage.key, {
    provider: selectedProvider,
    model: selectedModel,
    thinkingLevel: selectedThinking
  }, defaultSetting);
  const defaultLabel = modelDisplayLabel(defaultSetting.provider, defaultSetting.model, defaultSetting.thinkingLevel);
  return `<div class="model-stage-row" data-model-stage="${escape(stage.key)}"${modified ? ' data-modified="true"' : ""}>
    <div class="model-stage-label">
      <div class="model-stage-title"><strong>${escape(stage.label)}</strong><span class="model-capability-tag ${escape(stage.capabilityKind)}">${escape(stage.capability)}</span>${modified ? `<span class="ms-mod-badge">已改</span><button class="ms-row-reset" type="button" data-model-row-reset="${escape(stage.key)}">还原</button>` : ""}</div>
      <small>${escape(stage.hint)}${modified ? ` <span class="ms-default-diff">· 默认：${escape(defaultLabel)}</span>` : ""}</small>
    </div>
    <div class="model-stage-controls">
      <select class="ms-seg-select" data-model-provider="${escape(stage.key)}" aria-label="${escape(stage.label)}供应商"${stage.providerLocked ? " disabled" : ""}>
        ${providerOptions.map((provider) => `<option value="${escape(provider)}"${provider === selectedProvider ? " selected" : ""}>${escape(provider === "LocalH3" ? "本地 H3" : provider === "MetaAI" ? "Meta AI（本机标签页）" : provider === "GeminiOmni" ? "Google Gemini Omni" : provider === "Veo" ? "Google Veo 3.1（Vertex AI）" : IMAGE_GENERATION_PROVIDERS.includes(provider) ? imageGenerationProviderLabel(provider) : provider)}</option>`).join("")}
      </select>
      <div class="model-picker">
        <select data-model-name="${escape(stage.key)}">
          ${renderModelOptions(stage, selectedProvider, selectedModel, defaultSetting)}
        </select>
        <button class="model-picker-trigger" type="button" data-model-picker-trigger aria-haspopup="dialog" aria-expanded="false" aria-label="${escape(stage.label)}模型">
          <span class="model-picker-value" data-model-picker-label>${escape(modelPickerText(selectedModel))}</span><span class="model-picker-caret" aria-hidden="true"></span>
        </button>
      </div>
      <select class="ms-seg-select" data-model-thinking="${escape(stage.key)}" aria-label="${escape(stage.label)}推理等级"${showThinking ? "" : " hidden disabled"}>
        ${renderThinkingOptions(thinkingLevels, selectedThinking)}
      </select>
    </div>
  </div>`;
}

function openModelSettings() {
  setModelSettingsStatus("");
  renderModelSettings();
  elements.modelSettingsModal.classList.remove("hidden");
  elements.modelSettingsModal.setAttribute("aria-hidden", "false");
}
function closeModelSettings() {
  closeModelPicker();
  elements.modelSettingsModal.classList.add("hidden");
  elements.modelSettingsModal.setAttribute("aria-hidden", "true");
}
function renderModelSettings() {
  if (!elements.modelStageList) return;
  setBulkModelMode(false);
  const grouped = new Map(MODEL_STAGE_GROUPS.map((group) => [group.id, []]));
  for (const stage of globalModelStages) {
    grouped.get(modelStageGroupFor(stage.key).id).push(stage);
  }
  if (elements.modelSettingsGroupTabs) {
    const tabs = [
      { id: "all", label: "全部", count: globalModelStages.length },
      ...MODEL_STAGE_GROUPS.map((group) => ({ id: group.id, label: group.label, count: grouped.get(group.id).length }))
    ];
    elements.modelSettingsGroupTabs.innerHTML = tabs.map((tab) => {
      const active = tab.id === modelSettingsGroupFilter;
      return `<button class="ms-tab${active ? " is-active" : ""}" type="button" role="tab" data-model-group-tab="${escape(tab.id)}" aria-selected="${active ? "true" : "false"}">${escape(tab.label)} <span class="ms-tab-count">${tab.count}</span></button>`;
    }).join("");
  }
  elements.modelStageList.innerHTML = MODEL_STAGE_GROUPS.map((group) => {
    const stages = grouped.get(group.id);
    if (!stages.length) return "";
    return `<section class="model-stage-group" data-model-group="${escape(group.id)}">
      <div class="ms-group-head"><span>${escape(group.title)}</span><small>${stages.length} 项</small></div>
      ${stages.map((stage) => renderModelStageRowHtml(stage)).join("")}
    </section>`;
  }).join("");
  syncModelSettingsMeta();
  applyModelSettingsFilter();
}
function resolvedStageThinkingLevel(provider, model, preferred = "") {
  if (provider !== "Gemini") return "";
  const levels = geminiSupportedThinkingLevels(model);
  if (!levels.length) return "";
  const normalized = normalizeGeminiThinkingLevel(preferred, { model, strict: false });
  return normalized || geminiDefaultThinkingLevel(model) || levels[0] || "";
}
function renderThinkingOptions(levels = [], selectedLevel = "") {
  return levels.map((level) => `<option value="${escape(level)}"${level === selectedLevel ? " selected" : ""}>${escape(geminiThinkingLevelLabel(level))}</option>`).join("");
}
function syncRowThinkingSelect(row, provider, model, preferredLevel = "") {
  const select = row?.querySelector?.("[data-model-thinking]");
  if (!select) return;
  const levels = provider === "Gemini" ? geminiSupportedThinkingLevels(model) : [];
  if (!levels.length) {
    select.innerHTML = "";
    select.value = "";
    select.hidden = true;
    select.disabled = true;
    return;
  }
  const chosen = resolvedStageThinkingLevel(provider, model, preferredLevel || select.value);
  select.innerHTML = renderThinkingOptions(levels, chosen);
  select.value = chosen;
  select.hidden = false;
  select.disabled = false;
}
function stageProviderOptions(stage) {
  if (stage.providers) return stage.providers;
  if (stage.providerLocked) return [effectiveStageSetting(stage.key).provider].filter(Boolean);
  return availableModelProviders().filter((provider) => providerAllowedForStage(provider, stage.key));
}
function modelRoutesForStages(stages) {
  const routes = new Map();
  for (const stage of stages) {
    const current = effectiveStageSetting(stage.key);
    const defaults = state.modelStages[stage.key];
    for (const provider of stageProviderOptions(stage)) {
      const models = modelOptionsForStage(stage, provider, provider === current.provider ? current.model : "", defaults);
      for (const model of models) {
        const key = JSON.stringify([provider, model]);
        if (!routes.has(key)) routes.set(key, { provider, model, stages: new Set() });
        routes.get(key).stages.add(stage.key);
      }
    }
  }
  return [...routes.values()];
}
function matchesModelSearch({ provider, model }, query) {
  const text = [provider, modelPickerText(model), modelSeriesLabel(provider, model)].join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/u).every((part) => text.includes(part));
}
function setRowModel(row, provider, model) {
  const key = row.dataset.modelStage;
  row.querySelector("[data-model-provider]").value = provider;
  const select = row.querySelector("[data-model-name]");
  select.innerHTML = renderModelOptions(key, provider, model, state.modelStages[key]);
  syncModelPickerLabel(row);
  const defaultSetting = state.modelStages[key] || {};
  syncRowThinkingSelect(row, provider, model, defaultSetting.provider === provider && defaultSetting.model === model ? defaultSetting.thinkingLevel : "");
}
function handleModelStageListChange(event) {
  const providerSelect = event.target.closest("[data-model-provider]");
  const modelNameSelect = event.target.closest("[data-model-name]");
  const thinkingSelect = event.target.closest("[data-model-thinking]");
  const control = providerSelect || modelNameSelect || thinkingSelect;
  if (!control) return;
  const row = control.closest("[data-model-stage]");
  if (!row) return;
  const stage = MODEL_STAGE_DEFS.find((item) => item.key === row.dataset.modelStage);
  const modelSelect = row.querySelector("[data-model-name]");
  if (!stage || !modelSelect) return;
  if (providerSelect) {
    const provider = providerSelect.value;
    const defaultSetting = state.modelStages[stage.key] || {};
    const selectedModel = defaultSetting.provider === provider ? defaultSetting.model : providerDefaultModel(provider, stage.key);
    modelSelect.innerHTML = renderModelOptions(stage, provider, selectedModel, defaultSetting);
    closeModelPicker();
    syncModelPickerLabel(row);
    syncRowThinkingSelect(row, provider, selectedModel, defaultSetting.provider === provider ? defaultSetting.thinkingLevel : "");
  } else if (modelNameSelect) {
    const provider = row.querySelector("[data-model-provider]")?.value || "";
    const defaultSetting = state.modelStages[stage.key] || {};
    closeModelPicker();
    syncModelPickerLabel(row);
    syncRowThinkingSelect(row, provider, modelNameSelect.value, defaultSetting.provider === provider && defaultSetting.model === modelNameSelect.value ? defaultSetting.thinkingLevel : "");
  }
  const activeProvider = row.querySelector("[data-model-provider]")?.value || "";
  const activeModel = modelSelect.value || "";
  void saveModelRows([stage], `已生效：${stage.label} → ${activeProvider} · ${modelPickerText(activeModel)}`);
}
// 模型级联菜单：第一级是系列（MiMo V2.5 / MiMo V2.6…），悬停或点击系列在右侧展开该系列的型号。
// 隐藏的 <select data-model-name> 仍是唯一的取值来源，保存、校验逻辑不变；菜单只是它的另一张皮，
// 每次打开都按 select 当前的选项现建。菜单挂在 body 上用 fixed 定位，因为弹窗卡片 overflow:auto 会把它裁掉。
const MODEL_SERIES_OTHER_LABEL = "其他型号";
const modelPicker = { root: null, submenu: null, trigger: null, select: null, groups: [], activeSeries: -1, hoverTimer: 0 };
function modelSeriesLabel(provider, model) {
  const id = String(model || "").trim();
  let match;
  // MiMo 的 /models 还会列出 ASR、TTS 语音模型，单独成组，不和对话模型混在同一个系列里。
  if (provider === "MiMo" && (match = id.match(/^mimo-v(\d+(?:\.\d+)?)/iu))) {
    return /-(?:asr|tts)(?:-|$)/iu.test(id) ? `MiMo V${match[1]} 语音` : `MiMo V${match[1]}`;
  }
  if (provider === "Qwen") {
    if (id === DASHSCOPE_MINIMAX_M4) return "MiniMax";
    if ((match = id.match(/^qwen(\d+(?:\.\d+)?)-/iu))) return `Qwen ${match[1]}`;
    if (/^qwen-vl-/iu.test(id)) return "Qwen VL";
    if (/^qwen-omni-/iu.test(id)) return "Qwen Omni";
    if (/^qwen-(?:max|plus|turbo)/iu.test(id)) return "Qwen 通用";
  }
  if (provider === "DeepSeek" && (match = id.match(/^deepseek-v(\d+(?:\.\d+)?)/iu))) return `DeepSeek V${match[1]}`;
  if (provider === "Gemini" && (match = id.match(/^gemini-(\d+(?:\.\d+)?)-/iu))) return `Gemini ${match[1]}`;
  if (provider === "Claude" && (match = id.match(/^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?$/iu))) {
    return `Claude ${match[1][0].toUpperCase()}${match[1].slice(1).toLowerCase()} ${match[3] ? `${match[2]}.${match[3]}` : match[2]}`;
  }
  if (provider === "DirectorV7") return "Qwen4 双脑导演微调";
  if (provider === "Jimeng" && (match = id.match(/seedream-(\d+)-(\d+)/iu))) return `Seedream ${match[1]}.${match[2]}`;
  if (provider === "GeminiImage") return "Nano Banana";
  if (provider === "Seedance" && (match = id.match(/seedance-(\d+)-(\d+)/iu))) return `Seedance ${match[1]}.${match[2]}`;
  if (provider === "MiniMax" && (match = id.match(/^minimax-(h\d+)/iu))) return `MiniMax ${match[1].toUpperCase()}`;
  if (provider === "LocalH3" && /^minimax_h3_/iu.test(id)) return "本地 H3";
  if (provider === "GeminiOmni" && /^gemini-omni-/iu.test(id)) return "Gemini Omni";
  if (provider === "Veo" && (match = id.match(/^veo-(\d+(?:\.\d+)?)/iu))) return `Veo ${match[1]}`;
  return MODEL_SERIES_OTHER_LABEL;
}
// 系列按目录里最靠前的成员排序，组内同理；目录外（接口列出来的）型号排在后面，「其他型号」永远垫底。
function modelSeriesGroups(provider, stageKey, models = []) {
  const catalog = modelCatalogFor(provider, stageKey);
  const ranked = uniqueModels(models)
    .map((model, index) => ({ model, rank: catalog.includes(model) ? catalog.indexOf(model) : catalog.length + index }))
    .sort((a, b) => a.rank - b.rank);
  const groups = new Map();
  for (const { model } of ranked) {
    const label = modelSeriesLabel(provider, model);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(model);
  }
  return [...groups]
    .map(([label, items]) => ({ label, models: items }))
    .sort((a, b) => Number(a.label === MODEL_SERIES_OTHER_LABEL) - Number(b.label === MODEL_SERIES_OTHER_LABEL));
}
// 只有一个系列，或每个系列都只有一个型号时，二级菜单只会多点一下，直接平铺。
function modelSeriesNeedsCascade(groups = []) {
  return groups.length > 1 && groups.some((group) => group.models.length > 1);
}
// 型号下拉显示原始型号 ID；本地 H3 与 Google Nano Banana 展示友好名称前缀（2026-10-26 / 2026-11-27）。
function modelPickerText(model) {
  const libTv = state.providers?.LibTV;
  const lovart = state.providers?.Lovart;
  const dreamina = state.providers?.Dreamina;
  const remote = [...(libTv?.images || []), ...(libTv?.videos || []), ...(lovart?.images || []), ...(lovart?.videos || []), ...(dreamina?.images || []), ...(dreamina?.videos || [])].find(item => item.id === model);
  if (remote) return remote.name;
  const preset = localH3ModelPreset(model);
  if (preset) {
    if (preset.label) return preset.label;
    return `${preset.lora ? `加速 LoRA ${preset.steps} 步` : `${preset.steps} 步`} · ${model}`;
  }
  const nanoLabel = GEMINI_IMAGE_MODEL_LABELS[String(model || "").trim()];
  if (nanoLabel) return `${nanoLabel} · ${model}`;
  const trimmedModel = String(model || "").trim();
  if (trimmedModel === "qwen4-director-v7-gemini4-hybrid") {
    return "极速混合双脑（云端 Gemini 4 编剧脑 + A100 V7 台本微调） · qwen4-director-v7-gemini4-hybrid";
  }
  if (trimmedModel === "qwen4-director-v7-dual-brain") {
    return "纯 A100 双脑 V7.2（Qwen4 原生编剧脑 + V7 台本 LoRA） · qwen4-director-v7-dual-brain";
  }
  return model;
}
function renderModelPickerItems(models, current) {
  return models.map((model) => `<button class="model-picker-item" type="button" role="menuitemradio" aria-checked="${model === current}" data-model-value="${escape(model)}" title="${escape(model)}"><span class="model-picker-check" aria-hidden="true">${model === current ? "✓" : ""}</span><span>${escape(modelPickerText(model))}</span><span></span></button>`).join("");
}
function syncModelPickerLabel(row) {
  const select = row?.querySelector("[data-model-name]");
  const label = row?.querySelector("[data-model-picker-label]");
  if (select && label) label.textContent = modelPickerText(select.value);
}
function handleModelPickerTriggerClick(event) {
  const trigger = event.target.closest("[data-model-picker-trigger], #bulkModelTarget");
  if (!trigger) return;
  if (modelPicker.trigger === trigger) {
    closeModelPicker();
    return;
  }
  openModelPicker(trigger);
}
function handleModelPickerTriggerKeydown(event) {
  const trigger = event.target.closest("[data-model-picker-trigger]");
  if (!trigger || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
  event.preventDefault();
  if (modelPicker.trigger !== trigger) openModelPicker(trigger);
  else focusModelPickerItem(modelPicker.root, 0);
}
function openModelPicker(trigger) {
  closeModelPicker();
  const row = trigger.closest("[data-model-stage]");
  const select = row?.querySelector("[data-model-name]");
  const stage = MODEL_STAGE_DEFS.find((item) => item.key === row?.dataset.modelStage);
  const routes = modelRoutesForStages(stage ? [stage] : globalModelStages);
  const provider = row?.querySelector("[data-model-provider]")?.value;
  const groups = select ? modelSeriesGroups(provider, stage.key, [...select.options].map((option) => option.value)) : [];
  const cascade = modelSeriesNeedsCascade(groups);
  const root = createModelPickerMenu();
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", stage ? stage.label + "模型" : "批量替换的目标模型");
  root.innerHTML = '<input type="search" class="model-search-input" aria-label="搜索模型" placeholder="搜索供应商或型号…" autocomplete="off"><div role="menu" aria-label="模型选项" class="model-search-results"></div>';
  const search = root.querySelector("input");
  const results = root.querySelector("[role=menu]");
  const browse = cascade
    ? groups.map((group, index) => `<button class="model-picker-item model-picker-series${group.models.includes(select.value) ? " current" : ""}" type="button" role="menuitem" aria-haspopup="menu" aria-expanded="false" data-model-series-index="${index}"><span class="model-picker-check" aria-hidden="true">${group.models.includes(select.value) ? "•" : ""}</span><span>${escape(group.label)}</span><span class="model-picker-chevron" aria-hidden="true">›</span></button>`).join("")
    : renderModelPickerItems(groups.flatMap((group) => group.models), select?.value);
  function renderSearch() {
    closeModelPickerSeries();
    if (stage && !search.value.trim()) results.innerHTML = browse;
    else results.innerHTML = routes.map((route, index) => {
      if (!matchesModelSearch(route, search.value)) return "";
      const label = route.provider + " · " + modelPickerText(route.model);
      return `<button type="button" role="menuitem" class="model-search-option model-picker-item" data-route-index="${index}" title="${escape(label)}">${escape(label)}</button>`;
    }).join("") || '<p class="model-search-empty" role="status">没有匹配的模型</p>';
    results.scrollTop = 0;
    positionModelPickerMenu(root, trigger.getBoundingClientRect());
  }
  search.addEventListener("input", renderSearch);
  results.addEventListener("click", (event) => {
    const option = event.target.closest("[data-route-index]");
    if (!option) return;
    const route = routes[Number(option.dataset.routeIndex)];
    if (row) {
      setRowModel(row, route.provider, route.model);
      if (stage) {
        void saveModelRows([stage], `已生效：${stage.label} → ${route.provider} · ${modelPickerText(route.model)}`);
      }
    } else selectBulkModelTarget(route);
    closeModelPicker();
    trigger.focus({ preventScroll: true });
  });
  Object.assign(modelPicker, { root, trigger, select, groups: cascade ? groups : [], activeSeries: -1 });
  trigger.setAttribute("aria-expanded", "true");
  renderSearch();
  search.focus({ preventScroll: true });
}
function createModelPickerMenu(extraClass = "") {
  const menu = document.createElement("div");
  menu.className = `model-picker-menu${extraClass ? ` ${extraClass}` : ""}`;
  menu.setAttribute("role", "menu");
  menu.addEventListener("click", handleModelPickerMenuClick);
  menu.addEventListener("mouseover", handleModelPickerMenuHover);
  menu.addEventListener("keydown", handleModelPickerMenuKeydown);
  document.body.append(menu);
  return menu;
}
function openModelPickerSeries(index, { focus = false } = {}) {
  clearTimeout(modelPicker.hoverTimer);
  const group = modelPicker.groups[index];
  const anchor = modelPicker.root?.querySelector(`[data-model-series-index="${index}"]`);
  if (!group || !anchor) return;
  if (modelPicker.activeSeries !== index) {
    modelPicker.submenu?.remove();
    for (const item of modelPicker.root.querySelectorAll("[data-model-series-index]")) {
      item.classList.toggle("open", item === anchor);
      item.setAttribute("aria-expanded", String(item === anchor));
    }
    const submenu = createModelPickerMenu("model-picker-submenu");
    submenu.innerHTML = renderModelPickerItems(group.models, modelPicker.select.value);
    modelPicker.submenu = submenu;
    modelPicker.activeSeries = index;
    positionModelPickerSubmenu(submenu, anchor.getBoundingClientRect(), modelPicker.root.getBoundingClientRect());
  }
  if (focus) {
    const current = group.models.indexOf(modelPicker.select.value);
    focusModelPickerItem(modelPicker.submenu, Math.max(0, current));
  }
}
function closeModelPickerSeries() {
  clearTimeout(modelPicker.hoverTimer);
  modelPicker.submenu?.remove();
  modelPicker.submenu = null;
  modelPicker.activeSeries = -1;
  for (const item of modelPicker.root?.querySelectorAll("[data-model-series-index]") || []) {
    item.classList.remove("open");
    item.setAttribute("aria-expanded", "false");
  }
}
function closeModelPicker() {
  if (!modelPicker.root) return;
  clearTimeout(modelPicker.hoverTimer);
  modelPicker.submenu?.remove();
  modelPicker.root.remove();
  modelPicker.trigger?.setAttribute("aria-expanded", "false");
  Object.assign(modelPicker, { root: null, submenu: null, trigger: null, select: null, groups: [], activeSeries: -1, hoverTimer: 0 });
}
function chooseModelPickerValue(value) {
  const { select, trigger } = modelPicker;
  if (!select) return;
  select.value = value;
  const row = select.closest("[data-model-stage]");
  syncModelPickerLabel(row);
  const stage = MODEL_STAGE_DEFS.find((item) => item.key === row?.dataset?.modelStage);
  const provider = row?.querySelector("[data-model-provider]")?.value || "";
  const defaults = state.modelStages[row?.dataset.modelStage] || {};
  syncRowThinkingSelect(row, provider, value, defaults.provider === provider && defaults.model === value ? defaults.thinkingLevel : "");
  closeModelPicker();
  trigger?.focus();
  if (stage) {
    void saveModelRows([stage], `已生效：${stage.label} → ${provider} · ${modelPickerText(value)}`);
  }
}
function handleModelPickerMenuClick(event) {
  const option = event.target.closest("[data-model-value]");
  if (option) {
    chooseModelPickerValue(option.dataset.modelValue);
    return;
  }
  // 点击系列也能展开：触屏没有悬停。
  const series = event.target.closest("[data-model-series-index]");
  if (series) openModelPickerSeries(Number(series.dataset.modelSeriesIndex));
}
function handleModelPickerMenuHover(event) {
  if (event.currentTarget === modelPicker.submenu) {
    // 鼠标已经到了子菜单：取消斜穿其他系列时排下的切换。
    clearTimeout(modelPicker.hoverTimer);
    return;
  }
  const series = event.target.closest("[data-model-series-index]");
  if (!series) return;
  const index = Number(series.dataset.modelSeriesIndex);
  clearTimeout(modelPicker.hoverTimer);
  if (index === modelPicker.activeSeries) return;
  // 已有子菜单时稍等一下再切换，鼠标斜着移向子菜单途中擦过别的系列不会把它换掉。
  modelPicker.hoverTimer = setTimeout(() => openModelPickerSeries(index), modelPicker.submenu ? 140 : 0);
}
function handleModelPickerMenuKeydown(event) {
  if (event.isComposing) return;
  const menu = event.currentTarget;
  const inSubmenu = menu === modelPicker.submenu;
  const items = modelPickerItems(menu);
  const index = items.indexOf(document.activeElement);
  const series = event.target.closest("[data-model-series-index]");
  if (event.target.matches("input")) {
    if (event.key === "Enter") {
      event.preventDefault();
      items[0]?.click();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Escape", "Tab"].includes(event.key)) return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    focusModelPickerItem(menu, index < 0 ? 0 : (index + step + items.length) % items.length);
  } else if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    focusModelPickerItem(menu, event.key === "Home" ? 0 : items.length - 1);
  } else if (series && (event.key === "ArrowRight" || event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    openModelPickerSeries(Number(series.dataset.modelSeriesIndex), { focus: true });
  } else if (inSubmenu && event.key === "ArrowLeft") {
    event.preventDefault();
    const active = modelPicker.activeSeries;
    closeModelPickerSeries();
    focusModelPickerItem(modelPicker.root, active);
  } else if (event.key === "Escape") {
    // 先收菜单，不让同一次 Escape 冒泡到 window 把整个模型设置弹窗也关掉。
    event.preventDefault();
    event.stopPropagation();
    if (inSubmenu) {
      const active = modelPicker.activeSeries;
      closeModelPickerSeries();
      focusModelPickerItem(modelPicker.root, active);
    } else {
      const trigger = modelPicker.trigger;
      closeModelPicker();
      trigger?.focus();
    }
  } else if (event.key === "Tab") {
    modelPicker.trigger?.focus({ preventScroll: true });
    closeModelPicker();
  }
}
function modelPickerItems(menu) {
  return menu ? [...menu.querySelectorAll(".model-picker-item")] : [];
}
function focusModelPickerItem(menu, index) {
  modelPickerItems(menu)[index]?.focus();
}
function positionModelPickerMenu(menu, anchorRect) {
  const gap = 4;
  const margin = 8;
  menu.style.minWidth = `${Math.round(anchorRect.width)}px`;
  const { width, height } = menu.getBoundingClientRect();
  const left = Math.min(anchorRect.left, window.innerWidth - width - margin);
  let top = anchorRect.bottom + gap;
  if (top + height > window.innerHeight - margin && anchorRect.top - gap - height >= margin) top = anchorRect.top - gap - height;
  menu.style.left = `${Math.max(margin, left)}px`;
  menu.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - height - margin))}px`;
}
// 子菜单贴着父菜单右缘展开（与 macOS 一致，略微叠一点）；右边放不下就翻到左边，两边都放不下（窄屏）就盖在父菜单上。
function positionModelPickerSubmenu(menu, anchorRect, parentRect) {
  const margin = 8;
  const overlap = 3;
  const { width, height } = menu.getBoundingClientRect();
  let left = parentRect.right - overlap;
  if (left + width > window.innerWidth - margin) {
    left = parentRect.left - width + overlap;
    if (left < margin) left = Math.max(margin, Math.min(parentRect.left + 16, window.innerWidth - width - margin));
  }
  // 子菜单第一项与系列项对齐：减掉菜单的内边距与边框。
  const top = Math.min(anchorRect.top - 6, window.innerHeight - height - margin);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(Math.max(margin, top))}px`;
}
let bulkModelTarget = null;
function setBulkModelMode(open) {
  closeModelPicker();
  bulkModelTarget = null;
  $("#bulkModelPanel").classList.toggle("hidden", !open);
  elements.modelStageList.classList.toggle("hidden", open);
  elements.modelSettingsFilterBar?.classList.toggle("hidden", open);
  $("#modelSettingsActions").classList.toggle("hidden", open);
  $("#bulkModelToggle").setAttribute("aria-expanded", String(open));
  $("#bulkModelToggle").textContent = open ? "返回逐阶段设置" : "批量替换模型";
  $("#bulkModelScope").classList.add("hidden");
  $("#bulkModelTargetName").textContent = "搜索供应商或型号…";
  $("#bulkModelStages").innerHTML = "";
  updateBulkModelCount();
}
function bulkStageDisposition(stage, target) {
  if (!target.stages.has(stage.key)) return "不支持此模型";
  const current = effectiveStageSetting(stage.key);
  return current.provider === target.provider && current.model === target.model ? "已使用" : "";
}
function selectBulkModelTarget(target) {
  bulkModelTarget = target;
  $("#bulkModelTargetName").textContent = target.provider + " · " + modelPickerText(target.model);
  const sources = new Map();
  $("#bulkModelStages").innerHTML = globalModelStages.map((stage) => {
    const current = effectiveStageSetting(stage.key);
    const reason = bulkStageDisposition(stage, target);
    const source = JSON.stringify([current.provider, current.model]);
    const label = [current.provider, modelPickerText(current.model)].filter(Boolean).join(" · ");
    if (!reason) sources.set(source, label);
    return `<label class="bulk-model-stage"><input type="checkbox" value="${escape(stage.key)}" data-source="${escape(source)}"${reason ? " disabled" : ""}><span><strong>${escape(stage.label)}</strong><small>${escape(label)}</small></span>${reason ? `<small>${reason}</small>` : ""}</label>`;
  }).join("");
  $("#bulkModelSource").innerHTML = '<option value="">逐项勾选</option><option value="all">全部可替换阶段</option>'
    + [...sources].map(([key, label]) => `<option value="${escape(key)}">${escape(label)}</option>`).join("");
  $("#bulkModelScope").classList.remove("hidden");
  updateBulkModelCount();
}
function selectBulkModelSource() {
  const source = $("#bulkModelSource").value;
  for (const input of $("#bulkModelStages").querySelectorAll("input")) {
    input.checked = !input.disabled && (source === "all" || input.dataset.source === source);
  }
  updateBulkModelCount();
}
function selectedBulkStages() {
  const selected = new Set([...$("#bulkModelStages").querySelectorAll("input:checked:enabled")].map((input) => input.value));
  return globalModelStages.filter((stage) => selected.has(stage.key) && bulkModelTarget && !bulkStageDisposition(stage, bulkModelTarget));
}
function updateBulkModelCount() {
  const count = selectedBulkStages().length;
  $("#bulkModelApply").textContent = `应用到 ${count} 个阶段`;
  $("#bulkModelApply").disabled = count === 0;
}
async function applyBulkModel() {
  const stages = selectedBulkStages();
  if (!stages.length) return;
  const { provider, model } = bulkModelTarget;
  for (const stage of stages) {
    const row = elements.modelStageList.querySelector(`[data-model-stage="${stage.key}"]`);
    setRowModel(row, provider, model);
  }
  // 只提交勾选的行。其余行在逐阶段面板里的未保存修改也保留。
  setBulkModelMode(false);
  $("#bulkModelToggle").focus();
  await saveModelRows(stages, `已将 ${stages.length} 个阶段切换为 ${provider} · ${modelPickerText(model)}。`);
}
function saveModelSettings() {
  return saveModelRows(globalModelStages, "已应用模型设置。");
}
async function saveModelRows(stages, message) {
  const next = { ...state.modelOverrides };
  for (const stage of stages) {
    const row = elements.modelStageList.querySelector(`[data-model-stage="${stage.key}"]`);
    if (!row) continue;
    const defaults = state.modelStages[stage.key] || {};
    const provider = row.querySelector("[data-model-provider]")?.value || defaults.provider || "";
    if (["LibTV","Lovart","Dreamina"].includes(provider) && !state.providers?.[provider]?.connected) {
      setModelSettingsStatus("请先在画布右上角连接 " + (provider === "Dreamina" ? "即梦" : provider) + " 生成账号。", "error");
      return;
    }
    const model = row.querySelector("[data-model-name]")?.value.trim() || defaults.model || "";
    if (["LibTV","Lovart","Dreamina"].includes(provider) && !modelCatalogFor(provider, stage.key).includes(model)) {
      setModelSettingsStatus("这个模型已不在 " + (provider === "Dreamina" ? "即梦" : provider) + " 目录中，请重新选择。", "error");
      return;
    }
    const supportedThinking = provider === "Gemini" ? geminiSupportedThinkingLevels(model) : [];
    const rawThinking = supportedThinking.length
      ? (row.querySelector("[data-model-thinking]")?.value?.trim().toLowerCase() || "")
      : "";
    const thinkingLevel = supportedThinking.length
      ? (normalizeGeminiThinkingLevel(rawThinking, { model, strict: false })
        || (defaults.provider === provider && defaults.model === model ? defaults.thinkingLevel : "")
        || geminiDefaultThinkingLevel(model))
      : "";
    const defaultThinking = defaults.provider === "Gemini" ? (defaults.thinkingLevel || "") : "";
    if (provider && model && (provider !== defaults.provider || model !== defaults.model || thinkingLevel !== defaultThinking)) {
      next[stage.key] = { provider, model, ...(thinkingLevel ? { thinkingLevel } : {}) };
    } else delete next[stage.key];
  }
  applyModelOverrides(next);
  if (elements.modelStageList?.querySelectorAll?.("[data-model-stage]")?.length) {
    renderModelSettings();
  } else {
    syncModelSettingsMeta();
  }
  setModelSettingsStatus(message, "ready");
  await refreshOpenShotVideoPromptAfterModelChange();
}
function applyModelOverrides(next) {
  state.modelOverrides = next;
  sessionStorage.setItem("directorModelOverrides", JSON.stringify(next));
  applyEffectiveModelState();
  updateModelStateLabel();
  updateModelActionLabels();
  elements.storyModelName.textContent = modelDisplayLabel(state.storyProvider, state.storyModel);
}

async function resetSingleModelStage(stageKey) {
  const stage = globalModelStages.find((item) => item.key === stageKey);
  if (!stage) return;
  const next = { ...state.modelOverrides };
  delete next[stage.key];
  applyModelOverrides(next);
  renderModelSettings();
  setModelSettingsStatus(`已还原「${stage.label}」为默认模型。`, "ready");
  await refreshOpenShotVideoPromptAfterModelChange();
}

async function postModelDefaults(body) {
  const response = await fetch("/api/model-defaults", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `请求失败（${response.status}）`);
  }
  return data.result || {};
}

async function setDefaultModelSettings() {
  const stages = Object.fromEntries(globalModelStages.map((stage) => {
    const current = effectiveStageSetting(stage.key);
    return [stage.key, {
      provider: current.provider,
      model: current.model,
      ...(current.provider === "Gemini" && current.thinkingLevel ? { thinkingLevel: current.thinkingLevel } : {})
    }];
  }));
  if (elements.setDefaultModelSettings) elements.setDefaultModelSettings.disabled = true;
  try {
    const result = await postModelDefaults({ stages });
    state.modelStages = result.modelStages || state.modelStages;
    state.hasCustomModelDefaults = Boolean(result.hasCustomModelDefaults);
    const next = { ...state.modelOverrides };
    for (const stage of globalModelStages) delete next[stage.key];
    state.modelOverrides = next;
    if (Object.keys(next).length) sessionStorage.setItem("directorModelOverrides", JSON.stringify(next));
    else sessionStorage.removeItem("directorModelOverrides");
    applyEffectiveModelState();
    renderModelSettings();
    updateModelStateLabel();
    updateModelActionLabels();
    elements.storyModelName.textContent = modelDisplayLabel(state.storyProvider, state.storyModel);
    setModelSettingsStatus("已设为默认模型（重启服务后依然生效）。", "ready");
    await refreshOpenShotVideoPromptAfterModelChange();
  } catch (error) {
    setModelSettingsStatus(error.message || "设为默认模型失败。", "error");
  } finally {
    if (elements.setDefaultModelSettings) elements.setDefaultModelSettings.disabled = false;
  }
}

async function resetModelSettings() {
  const hasGlobalOverrides = globalModelStages.some((stage) => Object.hasOwn(state.modelOverrides || {}, stage.key));
  if (!hasGlobalOverrides && state.hasCustomModelDefaults) {
    try {
      const result = await postModelDefaults({ reset: true });
      state.modelStages = result.modelStages || state.modelStages;
      state.hasCustomModelDefaults = Boolean(result.hasCustomModelDefaults);
    } catch (error) {
      setModelSettingsStatus(error.message || "恢复 .env 默认模型失败。", "error");
      return;
    }
  }
  const next = { ...state.modelOverrides };
  for (const stage of globalModelStages) delete next[stage.key];
  state.modelOverrides = next;
  if (Object.keys(next).length) sessionStorage.setItem("directorModelOverrides", JSON.stringify(next));
  else sessionStorage.removeItem("directorModelOverrides");
  applyEffectiveModelState();
  renderModelSettings();
  updateModelStateLabel();
  updateModelActionLabels();
  elements.storyModelName.textContent = modelDisplayLabel(state.storyProvider, state.storyModel);
  setModelSettingsStatus("已恢复后端默认模型。", "ready");
  await refreshOpenShotVideoPromptAfterModelChange();
}

// 换了镜头视频模型或写稿模型：镜头弹窗开着时，本镜提示词的缓存键已经变了，按新模型重新写。
async function refreshOpenShotVideoPromptAfterModelChange() {
  const variant = selectedVariant();
  const plan = variant ? state.animationPlans[variant.id] || null : null;
  if (!isStoryboardPlan(plan) || !state.shotVideoGeneration.open) return;
  state.shotVideoGeneration.promptKey = null;
  await updateShotVideoGeneratorPreview();
}

function setModelSettingsStatus(message, tone = "") {
  elements.modelSettingsStatus.textContent = message;
  elements.modelSettingsStatus.className = `story-status ${tone}`;
}
function readModelOverrides() {
  try {
    const value = JSON.parse(sessionStorage.getItem("directorModelOverrides") || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? sanitizeStoredModelOverrides(value) : {};
  } catch {
    return {};
  }
}
function withModelOverrides(body = {}) {
  const overrides = sanitizedModelOverrides();
  return Object.keys(overrides).length ? { ...body, modelOverrides: overrides } : body;
}
function sanitizeStageOverrideEntry(value) {
  const entry = { provider: value.provider, model: value.model };
  if (value.provider === "Gemini") {
    const level = normalizeGeminiThinkingLevel(value.thinkingLevel, { model: value.model, strict: false });
    if (level) entry.thinkingLevel = level;
  }
  return entry;
}
function sanitizedModelOverrides() {
  const allowedStages = new Set(MODEL_STAGE_DEFS.map((stage) => stage.key));
  return Object.fromEntries(Object.entries(state.modelOverrides || {}).filter(([stage, value]) => (
    allowedStages.has(stage)
    && value?.provider
    && value?.model
    && modelAllowedForStage(value.model, value.provider, stage)
  )).map(([stage, value]) => [stage, sanitizeStageOverrideEntry(value)]));
}
function sanitizeStoredModelOverrides(overrides = {}) {
  const allowedStages = new Set(MODEL_STAGE_DEFS.map((stage) => stage.key));
  return Object.fromEntries(Object.entries(overrides).filter(([stage, value]) => {
    if (!allowedStages.has(stage)) return false;
    if (!value?.provider || !value?.model) return false;
    return modelAllowedForStage(value.model, value.provider, stage);
  }).map(([stage, value]) => [stage, sanitizeStageOverrideEntry(value)]));
}
function isKnownQwenTextOnlyModel(model = "") {
  return /^qwen(?:\d+(?:\.\d+)?)?-max(?:-|$)/iu.test(String(model).trim());
}
function imageGenerationSetting() {
  const effective = effectiveStageSetting("imageGeneration");
  const provider = effective.provider || state.imageProvider || "Jimeng";
  const fallbackModel = provider === "Lovart" ? "" : provider === "Dreamina" ? "5.0" : provider === "LocalFlux" ? LOCAL_FLUX_MODEL : provider === "LibTV" ? "lib-image-2" : provider === GEMINI_IMAGE_PROVIDER ? GEMINI_IMAGE_MODELS[0] : "doubao-seedream-5-0-260128";
  const model = effective.model
    || (provider === state.imageProvider ? state.imageModel : "")
    || state.providers?.[provider]?.defaultModel
    || fallbackModel;
  return { provider, model };
}
function imageGenerationProviderConfigured(provider = imageGenerationSetting().provider) {
  if (Object.hasOwn(state.providers || {}, provider)) {
    return Boolean(state.providers[provider]?.configured);
  }
  const serverDefaultProvider = state.modelStages?.imageGeneration?.provider || state.imageProvider;
  return provider === serverDefaultProvider ? Boolean(state.imageProviderConfigured) : false;
}
function imageGenerationMissingKeyHint(provider = imageGenerationSetting().provider) {
  if (provider === "LocalFlux") return state.providers?.LocalFlux?.reason || "请检查本地 FLUX 的模型目录。";
  if (provider === "Lovart") return "请在画布右上角登录 Lovart 并授权生成。";
  if (provider === "Dreamina") return "请在画布右上角登录即梦官网账号。";
  if (provider === "LibTV") return "请在模型设置中连接 LibTV 账户。";
  return provider === GEMINI_IMAGE_PROVIDER
    ? "未检测到 GEMINI_API_KEY，生成时会提示配置错误。"
    : "未检测到 JIMENG_API_KEY，生成时会提示配置错误。";
}
function applyEffectiveModelState() {
  const analysis = effectiveStageSetting("analysis");
  const story = effectiveStageSetting("fullStory");
  const animation = effectiveStageSetting("animationPlan");
  const image = imageGenerationSetting();
  state.analysisProvider = analysis.provider || "MiMo";
  state.analysisModel = analysis.model || "mimo-v2.5";
  state.storyProvider = story.provider || state.analysisProvider;
  state.storyModel = story.model || state.analysisModel;
  state.animationProvider = animation.provider || state.storyProvider;
  state.animationModel = animation.model || state.storyModel;
  state.imageProvider = image.provider;
  state.imageModel = image.model;
  state.imageProviderConfigured = imageGenerationProviderConfigured(image.provider);
  const media = analysisMediaSettings();
  state.mediaMode = media.mediaMode;
  state.nativeVideoMaxBytes = media.nativeVideoMaxBytes;
}
function effectiveStageSetting(stage) {
  return {
    ...(state.modelStages[stage] || {}),
    ...(state.modelOverrides[stage] || {})
  };
}
function availableModelProviders() {
  const llmProviders = new Set(["Qwen", "MiMo", "DeepSeek", "Claude", "Gemini", "DirectorV7"]);
  const configured = Object.entries(state.providers || {})
    .filter(([provider, value]) => llmProviders.has(provider) && value?.configured)
    .map(([provider]) => provider);
  const fromStages = MODEL_STAGE_DEFS
    .filter((stage) => !stage.providerLocked)
    .map((stage) => state.modelStages?.[stage.key]?.provider)
    .filter((provider) => llmProviders.has(provider));
  return [...new Set([...configured, ...fromStages, ...llmProviders])];
}
function renderModelOptions(stage, provider, selectedModel, defaultSetting = {}) {
  const options = modelOptionsForStage(stage, provider, selectedModel, defaultSetting);
  return options.map((model) => `<option value="${escape(model)}"${model === selectedModel ? " selected" : ""}>${escape(model)}</option>`).join("");
}
function modelOptionsForStage(stage, provider, selectedModel = "", defaultSetting = {}) {
  const key = typeof stage === "string" ? stage : stage.key;
  if (!providerAllowedForStage(provider, key)) return [];
  const catalog = modelCatalogFor(provider, key);
  if (provider === "Lovart" || provider === "Dreamina") return catalog;
  if (provider === "LibTV") return catalog;
  const providerModels = Array.isArray(state.providers?.[provider]?.modelIds) ? state.providers[provider].modelIds : [];
  const candidates = [
    selectedModel,
    defaultSetting.provider === provider ? defaultSetting.model : "",
    state.providers?.[provider]?.defaultModel || "",
    ...catalog,
    ...providerModels
  ];
  const filtered = uniqueModels(candidates)
    .filter((model) => modelAllowedForStage(model, provider, key))
    .slice(0, 120);
  return filtered.length ? filtered : uniqueModels(catalog);
}
function modelCatalogFor(provider, stageKey) {
  if (["LibTV","Lovart","Dreamina"].includes(provider)) {
    const list = stageKey === "imageGeneration" ? state.providers?.[provider]?.images : state.providers?.[provider]?.videos;
    return (list || []).map(item => item.id);
  }
  const catalog = MODEL_OPTION_CATALOG[provider] || {};
  if (catalog[stageKey]) return catalog[stageKey];
  if (MEDIA_INPUT_MODEL_STAGES.has(stageKey)) return catalog.media || catalog.text || [];
  return catalog.text || catalog.media || [];
}
function providerDefaultModel(provider, stageKey) {
  const catalog = modelCatalogFor(provider, stageKey);
  if (provider === "Lovart" || provider === "Dreamina") return catalog[0] || "";
  if (provider === "LibTV") {
    const tested = stageKey === "imageGeneration" ? "lib-image-2" : "star-video2-mini";
    return catalog.includes(tested) ? tested : catalog[0] || "";
  }
  return catalog[0] || state.providers?.[provider]?.defaultModel || "";
}
function modelAllowedForStage(model, provider, stageKey) {
  if (!model) return false;
  if (!providerAllowedForStage(provider, stageKey)) return false;
  if (provider === "Lovart") return (stageKey === "imageGeneration" ? /^generate_image_[a-z0-9_]+$/ : /^generate_video_[a-z0-9_]+$/).test(model);
  if (provider === "Dreamina") {
    const known = stageKey === "imageGeneration"
      ? ["5.0", "5.0Pro", "4.7", "4.6", "4.5", "4.1", "4.0", "3.1", "3.0"]
      : ["seedance2.0", "seedance2.0fast", "seedance2.0mini", "seedance2.5", "seedance2.0_vip", "seedance2.0fast_vip"];
    return known.includes(model);
  }
  if (provider === "LibTV") return typeof model === "string" && model.length <= 150;
  if (provider === "LocalFlux") return model === LOCAL_FLUX_MODEL;
  if (provider === "DirectorV7") return modelCatalogFor(provider, stageKey).includes(model);
  if (stageKey === "shotVideo") return modelCatalogFor(provider, stageKey).includes(model);
  if (provider === "Qwen" && model === DASHSCOPE_MINIMAX_M4) return stageKey !== "directorAgent" && stageKey !== "imageGeneration";
  if (provider !== "Qwen" || !MEDIA_INPUT_MODEL_STAGES.has(stageKey)) return true;
  return !isKnownQwenTextOnlyModel(model) && /(?:plus|vl|omni)/iu.test(model);
}
function providerAllowedForStage(provider, stageKey) {
  if (provider === "DirectorV7") return stageKey === "storyPlanner";
  if (["LibTV","Lovart","Dreamina"].includes(provider)) return stageKey === "shotVideo" || stageKey === "imageGeneration";
  if (provider === "Gemini" && ["directorAgent", "imageGeneration", "shotVideo"].includes(stageKey)) return false;
  if (IMAGE_GENERATION_PROVIDERS.includes(provider)) return stageKey === "imageGeneration";
  if (provider === "MetaAI") return stageKey === "shotVideo";
  if (provider === "GeminiOmni") return stageKey === "shotVideo";
  if (provider === "Veo") return stageKey === "shotVideo";
  if (stageKey === REFERENCE_REWRITE_STAGE) return REFERENCE_REWRITE_PROVIDERS.includes(provider);
  return !(TEXT_ONLY_MODEL_PROVIDERS.has(provider) && MEDIA_INPUT_MODEL_STAGES.has(stageKey));
}
function uniqueModels(values = []) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const model = String(value || "").trim();
    if (!model || seen.has(model)) continue;
    seen.add(model);
    result.push(model);
  }
  return result;
}
function analysisMediaSettings() {
  const provider = effectiveStageSetting("analysis").provider || state.analysisProvider || "MiMo";
  const source = state.providers?.[provider] || {};
  return {
    mediaMode: source.mediaMode || state.mediaMode || "auto",
    nativeVideoMaxBytes: Number(source.nativeVideoMaxBytes || state.nativeVideoMaxBytes || 0)
  };
}
function modelStagesReady() {
  return MODEL_STAGE_DEFS.every((stage) => {
    if (stage.optional) return true;
    const setting = effectiveStageSetting(stage.key);
    const provider = state.providers?.[setting.provider];
    if (!provider?.configured) return false;
    if (state.modelOverrides?.[stage.key]) return true;
    const health = state.stageHealth?.[stage.key];
    return !health || health.modelAvailable !== false;
  });
}
function updateModelStateLabel() {
  elements.modelState.lastElementChild.textContent = modelStateSummary();
}
function modelStateSummary() {
  return `${modelDisplayLabel(state.analysisProvider, state.analysisModel)} 解析 · 剧情 ${modelDisplayLabel(state.storyProvider, state.storyModel)} · 动画 ${modelDisplayLabel(state.animationProvider, state.animationModel)}`;
}
function updateModelActionLabels() {
  const imageModelButton = storyboardCanvas?.root.querySelector("[data-material-model]");
  if (imageModelButton) storyboardCanvas.refreshImageParameters();
  if (imageModelButton) imageModelButton.innerHTML = canvasModelButtonContent("imageGeneration", imageGenerationSetting());
  renderFullStoryControls();
  if (!state.animationRunning) elements.animationGenerate.textContent = "生成动画镜头生产包";
  updateImageGenerationProviderUi();
  updateShotVideoProviderUi();
}
function updateImageGenerationProviderUi() {
  const setting = imageGenerationSetting();
  const shortLabel = imageGenerationProviderShortLabel(setting.provider);
  if (elements.characterImageEyebrow) {
    elements.characterImageEyebrow.textContent = setting.provider === "LocalFlux" ? "本地 FLUX" : setting.provider === GEMINI_IMAGE_PROVIDER
      ? "GOOGLE NANO BANANA"
      : "JIMENG 5.0 LITE";
  }
  if (elements.locationImageEyebrow) {
    elements.locationImageEyebrow.textContent = `${shortLabel} · 空景`;
  }
  elements.animationPlan?.querySelectorAll?.("[data-location-image-generate]")?.forEach((button) => {
    button.textContent = `用${shortLabel}生成`;
  });
}
function updateShotVideoProviderUi() {
  const setting = shotVideoSetting();
  const label = shotVideoProviderLabel(setting.provider);
  if (elements.shotVideoEyebrow) elements.shotVideoEyebrow.textContent = SHOT_VIDEO_PROVIDER_EYEBROWS[setting.provider] || String(setting.provider || "VIDEO").toUpperCase();
  if (!state.shotVideoGeneration.running) elements.confirmGenerateShotVideo.querySelector("span").textContent = storyboardCanvas ? canvasGenerateShotVideoLabel() : `用 ${label} 生成`;
  elements.animationPlan.querySelectorAll("[data-generate-shot-video]").forEach((button) => {
    button.textContent = `用 ${label} 生成此镜头视频`;
  });
  renderShotVideoH3Controls();
  if (state.shotVideoGeneration.open) {
    updateShotVideoGeneratorPreview({ preservePrompt: true });
  }
}
function modelDisplayLabel(provider, model, thinkingLevel = "") {
  const name = modelName(model);
  if (!name) return String(provider || "");
  const base = provider && !name.toLowerCase().includes(String(provider).toLowerCase()) ? `${provider} ${name}` : name;
  return provider === "Gemini" && thinkingLevel ? `${base} (${geminiThinkingLevelLabel(thinkingLevel)})` : base;
}
function persistedTaskModelLabel(artifactId, stage, fallback = "") {
  const snapshot = state.productionTasks?.[artifactId]?.modelSnapshot?.[stage];
  return snapshot?.model ? modelDisplayLabel(snapshot.provider, snapshot.model) : fallback;
}
function modelName(model) { return String(model || "").split("/").pop(); }
function validateReady() {
  renderRunWorkflowHint();
  if (sourceLoading || !browserWorkspace.workspace) { elements.run.disabled = true; return; }
  if (state.running) return;
  elements.run.disabled = !setupReadiness().ready;
}

// 「开始」按钮能不能点，以及不能点的原因。validateReady 与导演助手共用这一处判断（不碰按钮）。
function setupReadiness() {
  if (sourceLoading || !browserWorkspace.workspace) return { ready: false, reason: "页面还在恢复上一次的进度。" };
  if (directorTrackingEnded(state.taskSnapshots[state.directorTaskId])) return { ready: true, reason: "" };
  const missingProfile = [
    elements.fixedCharacter.value.trim() ? "" : "固定角色",
    elements.vertical.value.trim() ? "" : "垂直赛道"
  ].filter(Boolean);
  const profileReason = missingProfile.length ? `先在左边填好${missingProfile.join("和")}。` : "";
  if (isStoryEntryMode()) {
    // 剧情入口不需要视频：固定角色、垂直赛道填好，故事草稿合法（只给角色设定时不要正文）即可开始。
    let storyReason = "";
    try { normalizeStorySource(currentStorySourceDraft()); } catch (error) { storyReason = error.message || "故事原文不合法。"; }
    const task = state.taskSnapshots[state.directorTaskId];
    if (isActiveTask(task)) return { ready: false, reason: `${storyPipelineLabels().noun}正在进行。` };
    if (storyReason || profileReason) return { ready: false, reason: profileReason || storyReason };
    return { ready: true, reason: "" };
  }
  const resumableWithoutMedia = Boolean(
    state.production.runId
    && state.production.artifacts?.referenceAnalysis?.status === "current"
    && state.production.artifacts?.sourceScriptReconstruction?.status === "current"
    && state.production.artifacts?.visualGuardrails?.status === "current"
    && state.production.artifacts?.themeVariants?.status !== "current"
  );
  if (!(state.frames.length >= 3 || resumableWithoutMedia)) {
    return { ready: false, reason: state.production.runId ? "要继续这个 Run，需要重新上传同一个参考视频。" : "先上传参考视频。" };
  }
  if (profileReason) return { ready: false, reason: profileReason };
  // AI 导演第一步要在本机去配乐、转写（2026-10-24）：工具不齐就开不了，不跳过这一步。
  if (state.mode !== "demo" && !state.sourceTranscriptHealth?.available
    && state.production.artifacts?.[SOURCE_TRANSCRIPT_ARTIFACT_ID]?.status !== "current") {
    return { ready: false, reason: state.sourceTranscriptHealth?.reason || "去配乐与转写要用的本机工具不可用。" };
  }
  return { ready: true, reason: "" };
}
// 「AI 导演」按钮下面那一行：为什么不能点。能点时不显示。
function renderRunWorkflowHint() {
  if (!elements.runHint) return;
  const readiness = setupReadiness();
  const show = !readiness.ready && !state.running && !isStoryEntryMode() && Boolean(readiness.reason) && !sourceLoading && Boolean(browserWorkspace.workspace);
  elements.runHint.textContent = show ? readiness.reason : "";
  elements.runHint.classList.toggle("hidden", !show);
}
function showError(message, tone = "error") {
  elements.error.textContent = message;
  elements.error.classList.toggle("notice", Boolean(message) && tone === "notice");
}
function profile() { return { fixedCharacter: elements.fixedCharacter.value.trim(), vertical: elements.vertical.value.trim(), constraints: elements.constraints.value.trim() }; }
async function handleProfileInput() {
  const currentProfile = profile();
  // Keep the user's settings even if they close the page during server cleanup.
  saveProfile();
  if (
    state.production.runId
    && (!state.characterBoundaryProfile || JSON.stringify(currentProfile) !== JSON.stringify(state.characterBoundaryProfile))
  ) {
    await invalidateGlobalCharacterBoundary();
  }
  validateReady();
}
async function invalidateGlobalCharacterBoundary(message = "固定角色或创作设定已修改；旧的全局角色边界已失效，请重新运行工作流。") {
  const active = await activeProductionTasks();
  if (active.length) {
    const confirmed = window.confirm(
      `${message}\n\n当前仍有服务端任务在执行。是否明确放弃这些任务？\n`
      + "放弃不会取消已经提交给供应商的远端任务，仍可能产生费用。"
    );
    if (!confirmed) {
      showError("已保留当前 Run 和任务；未清除服务端状态。");
      return false;
    }
  }
  const epoch = browserWorkspace.beginChange();
  sourceLoading = true;
  validateReady();
  try {
    if (!await browserWorkspace.resetRun(epoch)) return false;
    clearVideoWorkspaceUi({ keepSource: true });
    showError(message);
    return true;
  } catch (error) {
    if (browserWorkspace.isCurrent(epoch)) showError(error.message || "旧生产结果尚未清理成功，请重试。");
    return false;
  } finally {
    if (browserWorkspace.isCurrent(epoch)) { sourceLoading = false; validateReady(); }
  }
}

function globalCharacterBoundaryContext() {
  return {
    creatorProfile: profile(),
    ...videoUpstreamCopies(),
    visualGuardrails: state.output.visualGuardrails
  };
}
function saveProfile() { localStorage.setItem("directorProfile", JSON.stringify(profile())); }
// 角色表情规则单独存。**绝不能并进 directorProfile**：那是 profile() 的存档，而
// profile() 整体进 character-boundary 的 sourceDigest，混进去会让「改一句表情」
// 作废全局角色边界并要求重跑整条工作流。表情是表演表现，不是角色身份事实。
// 角色画风（2026-10-09，接替「角色表情规则」那一栏）：生成分镜时随请求发给服务端，服务端写进
// 分镜的 productionStrategy.artStyle。它不进 creatorProfile，改它不会作废角色边界，只影响下一次
// 生成的分镜。
function characterArtStyle() { return normalizeCharacterArtStyle(elements.characterArtStyle.value); }
function saveCharacterArtStyle() {
  try { localStorage.setItem(CHARACTER_ART_STYLE_STORAGE_KEY, elements.characterArtStyle.value); } catch {}
}
function restoreCharacterArtStyle() {
  elements.characterArtStylePresets.innerHTML = CHARACTER_ART_STYLE_PRESETS.map((value) => `<option value="${escape(value)}"></option>`).join("");
  // catch 只兜 localStorage 本身不可用（隐私模式、站点数据被禁），不兜代码错误——
  // 表情规则那一版曾把整段包进 try 里，常量的 TDZ ReferenceError 被静默吞掉，刷新后文本框一直是空的。
  let saved = null;
  try { saved = localStorage.getItem(CHARACTER_ART_STYLE_STORAGE_KEY); } catch { saved = null; }
  // 第一次用、没有存档时填默认画风；用户清空后存的是空串，表示不指定，照样尊重。
  elements.characterArtStyle.value = typeof saved === "string" ? saved : DEFAULT_CHARACTER_ART_STYLE;
}
function restoreProfile() { try { const data = JSON.parse(localStorage.getItem("directorProfile")); if (data) { elements.fixedCharacter.value = data.fixedCharacter || ""; elements.vertical.value = data.vertical || ""; elements.constraints.value = data.constraints || ""; } } catch {} }

function saveCreationPreferences() {
  localStorage.setItem(CREATION_PREFERENCES_STORAGE_KEY, JSON.stringify(creationPreferences({
    variantCount: elements.variantCount.value,
    animationAspectRatioDefault: state.animationAspectRatioDefault,
    storyDurationTarget: state.storyDurationTarget
  })));
}

function restoreCreationPreferences() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(CREATION_PREFERENCES_STORAGE_KEY) || "{}"); } catch {}
  const preferences = creationPreferences(saved || {});
  elements.variantCount.value = preferences.variantCount;
  state.animationAspectRatioDefault = preferences.animationAspectRatioDefault;
  state.storyDurationTarget = preferences.storyDurationTarget;
  syncAnimationAspectRatioControls();
}

function persistActiveProductionRun() {
  browserWorkspace.rememberRun(state.production);
}

async function restoreActiveProductionRun(active, workspaceEpoch = browserWorkspace.epoch) {
  if (!active?.projectId || !active?.runId) return false;
  try {
    const taskQuery = new URLSearchParams({ projectId: active.projectId, runId: active.runId });
    const [run, taskPayload] = await Promise.all([
      api("/api/production/run/load", {
        projectId: active.projectId,
        runId: active.runId,
        includeContent: true
      }),
      fetch(`/api/tasks?${taskQuery}`).then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) {
          throw createApiRequestError(payload, response.status, `任务列表读取失败（${response.status}）`);
        }
        return payload;
      })
    ]);
    assertWorkspaceCurrent(workspaceEpoch);
    state.production = productionStateFromRun(run);
    const allTasks = Array.isArray(taskPayload.tasks) ? taskPayload.tasks : [];
    state.taskSnapshots = {};
    for (const task of allTasks) rememberTaskSnapshot(state.taskSnapshots, task);
    restoreRunMetadata(run.metadata || {});
    restoreRunArtifacts(run.latestArtifacts || {});
    persistActiveProductionRun();
    renderRestoredDirectorArtifacts();
    state.productionTasks = {};
    for (const task of [...allTasks].reverse()) {
      for (const artifactId of task.targetArtifactIds || []) state.productionTasks[artifactId] = task;
    }
    const activeTasks = allTasks.filter((task) => ["queued", "running"].includes(task.status));
    const activeCharacterImages = activeTasks.find((task) => task.kind === "characterReferenceImages");
    if (!activeCharacterImages) {
      const completedCharacterImages = allTasks.find((task) => (
        task.kind === "characterReferenceImages"
        && task.status === "completed"
        && taskResultIsCurrent(state.production, task)
        && durableTaskTargetContext(task).variantId === state.selectedVariantId
      ));
      if (completedCharacterImages) {
        adoptCharacterImageTaskTarget(completedCharacterImages);
        applyCharacterImageTaskProgress(completedCharacterImages);
        state.characterImageGeneration.running = false;
        setCharacterImageStatus("已恢复上次生成的角色参考图，可继续预览或设为人物参考图。", "ready");
      }
    }
    const pipeline = activeTasks.find((task) => task.kind === "directorPipeline");
    if (pipeline) {
      state.running = true;
      setRunning(true);
      directorArtifactSynchronizer.markRendered(pipeline, renderedDirectorStageCount());
      void updateDirectorTaskProgress(pipeline);
      void attachRestoredDirectorPipeline(pipeline);
    }
    const storyPipeline = activeTasks.find((task) => task.kind === "storyPipeline");
    if (storyPipeline) {
      state.running = true;
      setRunning(true);
      renderStoryPipelineTaskStatus(storyPipeline);
      void attachRestoredStoryPipeline(storyPipeline);
    }
    for (const task of activeTasks.filter((item) => !item.parentTaskId && !["directorPipeline", "storyPipeline"].includes(item.kind))) {
      markRestoredTaskRunning(task);
      void attachRestoredStandaloneTask(task);
    }
    syncDirectorTaskStatus();
    syncStoryTaskStatus({ includeTerminal: true });
    return true;
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return false;
    // 暂时的服务不可用不能删除当前页面的 workspace 指针。
    showError(error?.message || "暂时无法恢复上次生产 Run，请稍后刷新重试。", "notice");
    return false;
  }
}

async function attachRestoredDirectorPipeline(task) {
  const workspaceEpoch = browserWorkspace.epoch;
  try {
    if (directorTrackingEnded(task)) {
      task = await readDurableTask(task.taskId);
      assertWorkspaceCurrent(workspaceEpoch);
      state.detachedDirectorTaskId = "";
    }
    const completed = await waitForDurableTask(task, updateDirectorTaskProgress);
    await directorArtifactSynchronizer.sync(completed);
    assertWorkspaceCurrent(workspaceEpoch);
    renderDirectorTaskStatus(completed);
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    renderDirectorTaskError(error, "AI 导演任务未能继续");
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    state.running = false;
    setRunning(false);
    validateReady();
  }
}

function markRestoredTaskRunning(task) {
  const target = durableTaskTargetContext(task);
  if (task.kind === "variants") {
    state.variantsRegenerating = true;
    if (state.output.themeVariants) renderVariants(state.output.themeVariants);
    setStage("variants", "active");
  } else if (task.kind === "fullStory") {
    state.storyRunning = true;
    syncStoryTaskStatus();
  } else if (["animationPlan", "characterReferenceRefine"].includes(task.kind)) {
    state.animationRunning = true;
    syncStoryTaskStatus();
  } else if (task.kind === "shotVideo" && target.shotId) {
    setShotVideoStateItem(target.shotId, shotVideoRunningStateFromTask(task, 1), target.variantId);
  } else if (task.kind === "characterReferenceImages") {
    adoptCharacterImageTaskTarget(task);
    state.characterImageGeneration.running = true;
    applyCharacterImageTaskProgress(task);
    setCharacterImageRunning(true);
  }
}

function adoptCharacterImageTaskTarget(task) {
  const target = durableTaskTargetContext(task);
  if (!target.variantId || target.roleIndex === null) return false;
  state.characterImageGeneration.selectedIndex = target.roleIndex;
  state.characterImageGeneration.resultsTarget = `${target.variantId}:${target.roleIndex}`;
  if ([...elements.characterImageRole.options].some((option) => option.value === String(target.roleIndex))) {
    elements.characterImageRole.value = String(target.roleIndex);
  }
  return true;
}

async function attachRestoredStandaloneTask(task) {
  const workspaceEpoch = browserWorkspace.epoch;
  try {
    const completed = await waitForDurableTask(task, (current) => {
      if (current.kind === "characterReferenceImages") applyCharacterImageTaskProgress(current);
      if (current.kind === "shotVideo" && ["queued", "running"].includes(current.status)) {
        const target = durableTaskTargetContext(current);
        if (target.shotId) {
          setShotVideoStateItem(target.shotId, shotVideoRunningStateFromTask(current, 1), target.variantId);
          updateShotVideoResult(target.shotId);
          renderShotVideoModalResults();
        }
      }
    });
    state.productionTasks ||= {};
    for (const artifactId of completed.targetArtifactIds || []) state.productionTasks[artifactId] = completed;
    // 分镜同完整剧情一样保留当前选中篇（2026-10-25），见 requestProductionArtifact。
    await reloadActiveProductionRun(state.production, {
      preserveSelectedVariant: ["fullStory", "animationPlan", "characterReferenceRefine", "shotVideoPrompt", "shotVideo"].includes(task.kind)
    });
    const artifactId = completed.targetArtifactIds?.[0] || "";
    if (completed.kind === "variants") {
      setStage("variants", "done");
    } else if (completed.kind === "fullStory") {
      const variantId = artifactId.slice("fullStory:".length);
      const story = state.fullStories[variantId];
      if (variantId === state.selectedVariantId) {
        if (story) renderFullStory(story);
        setStoryStatus(`完整剧情任务已完成${formatStageUsageSuffix(completed.usage)}`, "ready");
      }
    } else if (["animationPlan", "characterReferenceRefine"].includes(completed.kind)) {
      const variantId = artifactId.slice("animationPlan:".length);
      const plan = state.animationPlans[variantId];
      // 只画到它自己那一篇的页面上；当前在看别的篇时，回到那一篇就能看到。
      if (variantId === state.selectedVariantId) {
        if (plan && completed.kind === "animationPlan") presentGeneratedStoryboard(variantId, plan);
        else if (plan) renderAnimationPlan(plan);
        setAnimationStatus(`服务端任务已完成${formatStageUsageSuffix(completed.usage)}`, "ready");
      }
    } else if (completed.kind === "characterReferenceImages") {
      adoptCharacterImageTaskTarget(completed);
      applyCharacterImageTaskProgress(completed);
      setCharacterImageStatus(`角色参考图任务已完成${formatStageUsageSuffix(completed.usage)}`, "ready");
    } else if (completed.kind === "shotVideoPrompt") {
      const g = state.shotVideoGeneration;
      if (storyboardCanvas && artifactId === storyboardPromptArtifactId(canvasView.variantId,g.shotId)) {
        await updateShotVideoGeneratorPreview({ restoredPrompt: true });
      }
    } else if (completed.kind === "shotVideo") {
      const target = durableTaskTargetContext(completed);
      const variantId = target.variantId || artifactId.split(":")[1] || "";
      const plan = state.animationPlans[variantId];
      if (plan && variantId === state.selectedVariantId) {
        if (storyboardCanvas && onCanvasRoute(variantId)) {
          updateShotVideoResult(target.shotId);
          notifyShotVideoToast(`${target.shotId} 镜头媒体任务已完成。`, "ready", target.shotId);
          scheduleShotVideoHistoryRefresh();
        } else {
          renderAnimationPlan(plan);
        }
        setAnimationStatus("镜头媒体任务已完成。", "ready");
      }
    }
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    const target = durableTaskTargetContext(task);
    if (task.kind === "variants") {
      setStage("variants", "error");
      showError(error.message || "主题变体任务中断");
    } else if (task.kind === "fullStory") renderFullStoryTaskError(error, "完整剧情任务中断", target.variantId);
    else if (["animationPlan", "characterReferenceRefine"].includes(task.kind)) {
      setAnimationStatus(error.message || "动画任务中断", "error");
    } else if (task.kind === "characterReferenceImages") {
      setCharacterImageStatus(error.message || "角色参考图任务中断", "error");
    } else if (task.kind === "shotVideo" && target.shotId) {
      if (error.code === "TASK_ABANDONED") {
        if (shotVideoStateItem(target.shotId, target.variantId)?.status === "running") {
          setShotVideoStateItem(target.shotId, null, target.variantId);
        }
        updateShotVideoResult(target.shotId);
        renderShotVideoModalResults();
        return;
      }
      setShotVideoStateItem(target.shotId, {
        status: "error",
        provider: task.modelSnapshot?.shotVideo?.provider, taskId: task.taskId,
        remoteTaskId: (error.task || task).progress?.remoteTaskId || "",
        remoteProjectId: (error.task || task).progress?.lovartReceipt?.projectId,
        message: error.message || "镜头视频任务中断"
      }, target.variantId);
      updateShotVideoResult(target.shotId);
      renderShotVideoModalResults();
      if (state.shotVideoGeneration.shotId !== target.shotId) {
        notifyShotVideoToast(error.message || "镜头视频任务中断", "error", target.shotId);
      }
      setAnimationStatus(error.message || "镜头视频任务中断", "error");
    }
  } finally {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    if (task.kind === "variants") {
      state.variantsRegenerating = false;
      if (state.output.themeVariants) renderVariants(state.output.themeVariants);
    }
    if (task.kind === "fullStory") {
      state.storyRunning = false;
      setStoryRunning(false);
      syncStoryTaskStatus({ includeTerminal: true });
    }
    if (["animationPlan", "characterReferenceRefine"].includes(task.kind)) {
      state.animationRunning = false;
      setAnimationRunning(false);
    }
    if (task.kind === "characterReferenceImages") {
      state.characterImageGeneration.running = false;
      setCharacterImageRunning(false);
      syncCharacterImageTaskStatus({ includeTerminal: true });
    }
    if (task.kind === "shotVideo") {
      const target = durableTaskTargetContext(task);
      renderShotVideoModalResults();
      if (state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === target.shotId) {
        setShotVideoGeneratorRunning(isShotVideoRunning(target.shotId, target.variantId));
        await updateShotVideoGeneratorPreview({ preservePrompt: true });
      } else {
        storyboardCanvas?.refreshMaterials();
      }
    }
  }
}

function restoreRunMetadata(metadata = {}) {
  // 入口以 Run 元数据为准：剧情 Run 恢复成剧情入口，其余一律是参考视频入口。
  state.entryMode = metadata.entryMode === STORY_ENTRY_MODE ? STORY_ENTRY_MODE : "video";
  if (state.entryMode === STORY_ENTRY_MODE) {
    state.storyMode = metadata.storyMode === STORY_MODE_CHARACTER_ONLY ? STORY_MODE_CHARACTER_ONLY : STORY_MODE_FULL_TEXT;
  }
  applyEntryModeUi();
  state.metadata = metadata.sourceVideo || null;
  if (metadata.creatorProfile && typeof metadata.creatorProfile === "object") {
    elements.fixedCharacter.value = metadata.creatorProfile.fixedCharacter || "";
    elements.vertical.value = metadata.creatorProfile.vertical || "";
    elements.constraints.value = metadata.creatorProfile.constraints || "";
    saveProfile();
  }
  if (typeof metadata.transcript === "string") elements.transcript.value = metadata.transcript;
}

function restoreRunArtifacts(latestArtifacts = {}, { selectedVariantId = null } = {}) {
  const currentContent = (artifactId) => {
    const entry = latestArtifacts[artifactId];
    return entry?.lineage?.status === "current" ? entry.content : null;
  };
  // storySource 只在剧情 Run 上存在；只在有的时候加这个键，参考视频 Run 的导出内容逐字不变。
  const storySource = currentContent("storySource");
  state.storyDraftStyleBible = storySource?.styleBible ?? null;
  state.storyDraftStyleBibleManual = false;
  // 去配乐与转写（2026-10-24）同理：只在有的时候加这个键，旧 Run 的导出内容逐字不变。
  const sourceTranscript = currentContent(SOURCE_TRANSCRIPT_ARTIFACT_ID);
  state.output = {
    ...(sourceTranscript ? { sourceTranscript } : {}),
    referenceAnalysis: currentContent("referenceAnalysis"),
    sourceScriptReconstruction: currentContent("sourceScriptReconstruction"),
    creativeBrief: currentContent("creativeBrief"),
    visualGuardrails: currentContent("visualGuardrails"),
    themeVariants: currentContent("themeVariants"),
    ...(storySource ? { storySource } : {})
  };
  if (storySource) {
    elements.storySourceText.value = storySource.storyText || "";
    state.storyMode = storySource.storyMode === STORY_MODE_CHARACTER_ONLY ? STORY_MODE_CHARACTER_ONLY : STORY_MODE_FULL_TEXT;
    applyEntryModeUi();
  }
  state.characterBoundaryProfile = state.output.visualGuardrails ? { ...profile() } : null;
  state.fullStories = {};
  state.animationPlans = {};
  state.shotVideoPrompts = {};
  state.animationPlanMetadata = {};
  state.animationAspectRatioDrafts = {};
  const previousShotVideoResults = state.shotVideoResults || {};
  state.shotVideoResults = {};
  // 旧 v2 的 shotFrame:* 产物留在磁盘上，不再读取。
  state.tailDenoiseEntries = Object.fromEntries(Object.entries(latestArtifacts).filter(([id]) => id.startsWith("tailDenoise:")));
  const currentEntries = Object.entries(latestArtifacts)
    .filter(([, entry]) => entry?.lineage?.status === "current")
    .sort((left, right) => String(left[1].lineage.createdAt || "").localeCompare(String(right[1].lineage.createdAt || "")));
  for (const [artifactId, entry] of currentEntries) {
    if (artifactId.startsWith("fullStory:")) state.fullStories[artifactId.slice("fullStory:".length)] = entry.content;
    else if (artifactId.startsWith("animationPlan:")) {
      const variantId = artifactId.slice("animationPlan:".length);
      state.animationPlans[variantId] = entry.content;
      state.animationAspectRatioDrafts[variantId] = normalizeAnimationPlanAspectRatio(entry.content?.productionStrategy?.targetAspectRatio);
    }
    else if (artifactId.startsWith("shotVideoPrompt:")) state.shotVideoPrompts[artifactId] = entry.content;
    else if (artifactId.startsWith("shotVideo:")) {
      const parts = artifactId.split(":");
      const variantId = parts[1] || "";
      const shotId = parts.slice(2).join(":");
      state.shotVideoResults[shotVideoResultKey(variantId, shotId)] = entry.content;
    }
  }
  for (const task of Object.values(state.taskSnapshots || {})) {
    if (task?.kind === "shotVideo" && isActiveTask(task)) applyTaskMediaStatus(task, { render: false });
  }
  for (const [key, prev] of Object.entries(previousShotVideoResults)) {
    if (activeShotVideoSubmissions.has(key) && prev?.status === "running" && state.shotVideoResults[key]?.status !== "running") {
      state.shotVideoResults[key] = prev;
    }
  }
  state.output.fullStories = state.fullStories;
  state.output.animationPlans = state.animationPlans;
  const selectionStillAvailable = selectedVariantId && state.output.themeVariants?.variants
    .some((variant) => String(variant.id) === String(selectedVariantId));
  // 粘贴完整故事的 Run 没有候选：选中的就是故事位，依据是服务端签发的 storySource，不靠默认值。
  state.selectedVariantId = storySource?.storyMode === STORY_MODE_FULL_TEXT
    ? STORY_ENTRY_VARIANT_ID
    : selectionStillAvailable ? selectedVariantId : resolveRestoredVariantId(latestArtifacts);
  if (state.selectedVariantId) {
    state.output.fullStory = state.fullStories[state.selectedVariantId] || null;
    state.output.animationPlan = state.animationPlans[state.selectedVariantId] || null;
  }
  renderCurrentMainOutputs();
}

function renderCurrentMainOutputs() {
  const rendered = [
    [state.output.sourceTranscript, renderSourceTranscript, "transcript"],
    [state.output.referenceAnalysis, renderAnalysis, "analysis"],
    [state.output.sourceScriptReconstruction, renderScript, "script"],
    [state.output.creativeBrief, renderBrief, "brief"],
    [state.output.visualGuardrails, renderVisualGuardrails, "guardrails"],
    // 粘贴完整故事没有候选卡：第二格是可翻拍镜头的入口卡。
    isStorySourceRun()
      ? [state.fullStories[STORY_ENTRY_VARIANT_ID], renderStorySourceShots, "variants"]
      : [state.output.themeVariants, renderVariants, "variants"]
  ];
  resetPipeline();
  for (const element of [elements.sourceTranscript, elements.analysis, elements.script, elements.brief, elements.guardrails, elements.variants]) {
    element.innerHTML = "";
    element.classList.add("hidden");
  }
  if (rendered.some(([value]) => Boolean(value))) {
    elements.empty.classList.add("hidden");
    elements.resultStack.classList.remove("hidden");
    for (const [value, render, stage] of rendered) {
      if (!value) continue;
      render(value);
      setStage(stage, "done");
    }
    elements.export.classList.remove("hidden");
  } else {
    elements.empty.classList.remove("hidden");
    elements.resultStack.classList.add("hidden");
    elements.export.classList.add("hidden");
  }
  syncDirectorTaskStatus();
}
function selectedVariant() {
  // 粘贴完整故事的 Run 没有候选：选中的是故事位 V1（只在页面内部用，见 storySourceSlot）。
  if (isStorySourceRun()) return String(state.selectedVariantId) === STORY_ENTRY_VARIANT_ID ? storySourceSlot() : undefined;
  return (state.output.themeVariants?.variants || []).find((variant) => String(variant.id) === String(state.selectedVariantId));
}
function currentFullStory() {
  const variant = selectedVariant();
  return variant ? state.fullStories[variant.id] || state.output.fullStory || null : state.output.fullStory || null;
}
function currentModelInfo() {
  return {
    stages: Object.fromEntries(MODEL_STAGE_DEFS.map((stage) => [stage.key, effectiveStageSetting(stage.key)])),
    overrides: sanitizedModelOverrides(),
    analysisProvider: state.analysisProvider,
    analysisModel: state.analysisModel,
    storyProvider: state.storyProvider,
    storyModel: state.storyModel,
    animationProvider: state.animationProvider,
    animationModel: state.animationModel
  };
}

function selectedStoryPackage() {
  const variant = selectedVariant();
  if (!variant) return null;
  // 剧情 Run 签 3.1 包（2026-10-10）：原文、角色边界、候选、固定角色设定都由服务端从 Run 读出，
  // 页面不发（发了会被拒）；页面内部的「故事位」也不是候选，不发。只发导出信息和剧情、分镜两份副本，
  // 服务端用它们核对页面上看到的就是当前版本。
  if (isStoryEntryMode()) {
    return {
      exportedAt: new Date().toISOString(),
      mode: state.mode,
      modelInfo: currentModelInfo(),
      fullStory: state.fullStories[variant.id] || null,
      animationPlan: state.animationPlans[variant.id] || null
    };
  }
  const pack = {
    packageType: "story-production-test-package",
    packageVersion: "3.0",
    exportedAt: new Date().toISOString(),
    mode: state.mode,
    modelInfo: currentModelInfo(),
    sourceVideo: state.metadata,
    creatorProfile: profile(),
    referenceAnalysis: state.output.referenceAnalysis || null,
    sourceScriptReconstruction: state.output.sourceScriptReconstruction || null,
    selectedVariant: variant,
    themeVariants: state.output.themeVariants || { variants: [variant] },
    creativeBrief: state.output.creativeBrief,
    visualGuardrails: state.output.visualGuardrails,
    fullStory: state.fullStories[variant.id] || state.output.fullStory || null,
    animationPlan: state.animationPlans[variant.id] || state.output.animationPlan || null,
    shotVideoResults: state.shotVideoResults || {}
  };
  return pack;
}

function updateStoryExportActions() {
  const pack = selectedStoryPackage();
  const hasStory = Boolean(pack?.fullStory);
  // 参考视频的 Run 签 3.0 包，剧情 Run 签 3.1 包（2026-10-10 起两种都能导出）。
  elements.exportStoryPackage.disabled = !hasStory;
  elements.exportStoryTestPackage.disabled = !hasStory;
  syncStorySlateStage();
}

function exportJson() {
  const payload = { exportedAt: new Date().toISOString(), mode: state.mode, modelInfo: currentModelInfo(), sourceVideo: state.metadata, creatorProfile: profile(), ...state.output };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `短视频创意方案-${Date.now()}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function exportCurrentStoryPackage() {
  const reportStatus = createStoryPackageStatusReporter();
  const pack = selectedStoryPackage();
  if (!pack?.fullStory) return setStoryStatus("请先生成完整剧情，再导出当前生产包。", "error");
  try {
    const sealed = await sealProductionPackage(pack);
    downloadProductionPackage(sealed, { onError: (message) => reportStatus(message, "error") });
    reportStatus(`已发起下载：${storyPackageFilename(sealed)}`, "ready");
  } catch (error) {
    reportStatus(error.message || "生产包签发失败。", "error");
  }
}

async function exportStoryTestPackage() {
  const reportStatus = createStoryPackageStatusReporter();
  const pack = selectedStoryPackage();
  if (!pack?.fullStory) return reportStatus("请先生成或导入完整剧情，再导出测试包。", "error");
  try {
    const sealed = await sealProductionPackage(pack);
    downloadProductionPackage(sealed, { testPackage: true, onError: (message) => reportStatus(message, "error") });
    reportStatus(`已发起下载：${storyPackageFilename(sealed, { testPackage: true })}`, "ready");
  } catch (error) {
    reportStatus(error.message || "测试包签发失败。", "error");
  }
}

function sealProductionPackage(payload) {
  assertActiveProductionRun();
  return api("/api/production/package/seal", {
    projectId: state.production.projectId,
    runId: state.production.runId,
    payload
  });
}

async function importStoryTestPackage(file) {
  let workspaceEpoch = browserWorkspace.epoch;
  let reportStatus = createStoryPackageStatusReporter();
  try {
    reportStatus("正在导入测试包…", "");
    const payload = JSON.parse(await file.text());
    assertWorkspaceCurrent(workspaceEpoch);
    const imported = await browserWorkspace.importPackage(payload, workspaceEpoch);
    if (!imported) return;
    assertWorkspaceCurrent(workspaceEpoch);
    // Only a valid import replaces the active UI lifetime. A rejected package
    // must leave the existing pipeline's progress observers attached.
    workspaceEpoch = browserWorkspace.beginChange();
    clearVideoWorkspaceUi();
    sourceLoading = false;
    let restored;
    try {
      // 按服务端返回的新 Run 元数据分支（不看包里的自述）：剧情 Run 走刷新恢复那条路。
      restored = imported.production?.metadata?.entryMode === STORY_ENTRY_MODE
        ? await restoreImportedStoryRun(imported)
        : restoreStoryPackage(imported.payload, imported.production);
    } finally {
      // This accepted import synchronously establishes a new Run and page.
      // Its feedback belongs there, including a local restore error.
      reportStatus = createStoryPackageStatusReporter();
    }
    if (restored.storyEntry) {
      reportStatus(`已校验并隔离导入剧情 Run：${restored.hasStory ? fullStoryLabel() : `未含${fullStoryLabel()}`}${restored.hasAnimation ? ` + ${planShortLabel()}` : ""}；图片和视频结果需要重新生成。`, "ready");
      return;
    }
    showError("导入包未包含原视频；已清理此前上传的视频。重新选择视频会清除当前导入结果。", "notice");
    reportStatus(`已校验并隔离导入 ${restored.id}：${restored.hasStory ? "完整剧情" : "未含完整剧情"}${restored.hasAnimation ? " + 动画生产包" : ""}；旧媒体未混入。`, "ready");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    reportStatus(error.message || "测试包导入失败", "error");
    if (elements.storyPage.classList.contains("hidden")) showError(error.message || "测试包导入失败");
  }
}

// 导入包带来的模型选择：参考视频与剧情两种包共用。
function applyImportedModelInfo(modelInfo) {
  if (!modelInfo) return;
  if (modelInfo.overrides && typeof modelInfo.overrides === "object") {
    state.modelOverrides = sanitizeStoredModelOverrides(modelInfo.overrides);
    sessionStorage.setItem("directorModelOverrides", JSON.stringify(state.modelOverrides));
  }
  applyEffectiveModelState();
  elements.storyModelName.textContent = modelDisplayLabel(state.storyProvider, state.storyModel);
  renderModelSettings();
}

// 剧情 Run 的 3.1 包（2026-10-10）：页面走「刷新恢复」那条路——从服务端读回刚导入的 Run，
// 不从包里的内容拼页面状态（两条路曾在原文、原文输入框、候选列表上不一致）。顺序照 startStoryEntryRun：
// 先建生产状态，再按 Run 元数据设入口，最后读回各份产物（会把原文填回输入框、选中故事位 V1）。
// 只渲染分场页、不自动生成：导入之后不该自己发起计费调用。
async function restoreImportedStoryRun(imported) {
  const production = imported.production;
  storyRunImporting = true;
  try {
    state.production = productionStateFromRun({
      projectId: production.projectId,
      runId: production.runId,
      lineageSchemaVersion: production.lineageSchemaVersion
    });
    persistActiveProductionRun();
    restoreRunMetadata(production.metadata || {});
    applyImportedModelInfo(imported.payload?.modelInfo);
    await reloadActiveProductionRun(state.production);
    state.selectedVariantId = STORY_ENTRY_VARIANT_ID;
    history.replaceState({ storyVariantId: STORY_ENTRY_VARIANT_ID }, "", `/story/${STORY_ENTRY_VARIANT_ID}`);
    renderStoryPage({ autoGenerate: false });
    validateReady();
    return {
      storyEntry: true,
      id: STORY_ENTRY_VARIANT_ID,
      hasStory: Boolean(state.fullStories[STORY_ENTRY_VARIANT_ID]),
      hasAnimation: Boolean(state.animationPlans[STORY_ENTRY_VARIANT_ID])
    };
  } finally {
    storyRunImporting = false;
    scheduleDirectorAgentRefresh();
  }
}

function restoreStoryPackage(payload, production) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("测试包 JSON 格式无效。");
  if (!production?.projectId || !production?.runId || !production?.artifacts) throw new Error("服务端没有返回隔离后的生产 Run。");
  // 入口以导入后新 Run 的元数据为准，与刷新恢复同一个函数。首页停在「从剧情开始」时导入参考视频的
  // 测试包，若不切回参考视频入口，故事会按剧情 Run 处理（只认故事位 V1），分场页显示不出来。
  restoreRunMetadata(production.metadata || {});
  const variant = resolveImportedVariant(payload);
  if (!variant?.id) throw new Error("测试包缺少 selectedVariant 或主题变体 id。");
  const id = String(variant.id);
  // 服务端验签之后只按包内顶层字段重建 Run（productionStateStore.importPackage），页面也只读这些字段；
  // 旧导出形状（fullStories / output / metadata 等）不会被服务端导入，这里也不回退去读。
  const fullStory = payload.fullStory || null;
  const animationPlan = payload.animationPlan || null;

  if (payload.creatorProfile && typeof payload.creatorProfile === "object") {
    elements.fixedCharacter.value = payload.creatorProfile.fixedCharacter || "";
    elements.vertical.value = payload.creatorProfile.vertical || "";
    elements.constraints.value = payload.creatorProfile.constraints || "";
    saveProfile();
    validateReady();
  }
  applyImportedModelInfo(payload.modelInfo);

  state.production = {
    ...emptyProductionState(),
    schemaVersion: production.lineageSchemaVersion || "1.0",
    projectId: production.projectId,
    runId: production.runId,
    artifacts: structuredClone(production.artifacts || {}),
    stages: structuredClone(production.stages || {}),
    checkpoint: structuredClone(production.checkpoint || { sequence: 0, updatedAt: "" })
  };
  persistActiveProductionRun();
  state.metadata = payload.sourceVideo || null;
  state.output = {
    referenceAnalysis: payload.referenceAnalysis || null,
    sourceScriptReconstruction: payload.sourceScriptReconstruction || null,
    creativeBrief: payload.creativeBrief || null,
    visualGuardrails: payload.visualGuardrails || null
  };
  state.characterBoundaryProfile = state.output.visualGuardrails ? { ...profile() } : null;
  state.output.themeVariants = mergeImportedThemeVariants(payload.themeVariants, variant);
  state.selectedVariantId = id;

  state.fullStories = {};
  state.animationPlans = {};
  state.animationPlanMetadata = {};
  state.animationAspectRatioDrafts = {};
  state.shotVideoResults = {};
  state.characterReferenceStatuses = {};
  state.characterAudioStatuses = {};
  if (fullStory) {
    state.fullStories[id] = fullStory;
    state.output.fullStory = fullStory;
  }
  if (animationPlan) {
    state.animationPlans[id] = animationPlan;
    state.animationAspectRatioDrafts[id] = normalizeAnimationPlanAspectRatio(animationPlan.productionStrategy?.targetAspectRatio);
    state.output.animationPlan = animationPlan;
  }
  state.output.fullStories = state.fullStories;
  state.output.animationPlans = state.animationPlans;
  state.output.animationPlanMetadata = state.animationPlanMetadata;
  state.characterImageGeneration.results = [];
  resetCharacterImageReference();
  state.shotVideoGeneration.dialogueDriveAudio = null;
  state.shotVideoGeneration.ttsLineOverrides = {};
  state.shotVideoGeneration.ttsSynthesizing = false;
  activeShotVideoSubmissions.clear();
  activeShotTtsShots.clear();
  state.shotVideoGeneration.referenceAssets = [];
  renderCurrentMainOutputs();
  elements.export.classList.remove("hidden");
  history.replaceState({ storyVariantId: id }, "", `/story/${encodeURIComponent(id)}`);
  renderStoryPage({ autoGenerate: false });
  return { id, hasStory: Boolean(fullStory), hasAnimation: Boolean(animationPlan) };
}

function mergeImportedThemeVariants(themeVariants, variant) {
  const imported = Array.isArray(themeVariants?.variants) ? themeVariants.variants : [];
  const merged = [...imported, variant].filter(Boolean).reduce((acc, item) => {
    if (!item?.id || acc.some((entry) => String(entry.id) === String(item.id))) return acc;
    acc.push(item);
    return acc;
  }, []);
  return { ...(themeVariants || {}), variants: merged };
}

function setStoryPackageStatus(message, tone = "") {
  elements.storyPackageStatus.textContent = message;
  elements.storyPackageStatus.className = tone;
}

function storyPackageContext() {
  return JSON.stringify([state.production.projectId, state.production.runId, state.selectedVariantId]);
}

function resetStoryPackageStatus() {
  storyPackageFeedbackRevision += 1;
  storyPackageFeedbackContext = storyPackageContext();
  setStoryPackageStatus(STORY_PACKAGE_HELP);
}

function syncStoryPackageStatusContext() {
  if (storyPackageFeedbackContext !== storyPackageContext()) resetStoryPackageStatus();
}

function createStoryPackageStatusReporter() {
  syncStoryPackageStatusContext();
  const revision = ++storyPackageFeedbackRevision;
  const context = storyPackageFeedbackContext;
  const workspaceEpoch = browserWorkspace.epoch;
  // A download may finish after navigation. Keep the download, but do not
  // carry its transient acknowledgement or error into a different page.
  return (message, tone = "") => {
    if (!browserWorkspace.isCurrent(workspaceEpoch)
      || revision !== storyPackageFeedbackRevision
      || context !== storyPackageContext()) return;
    setStoryPackageStatus(message, tone);
  };
}

function escape(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}
// careRecipient / helper / emotionalMedium 是可选叙事构件：故事不需要就整个字段省略。
// 缺席时整行不渲染——渲染成“待确认”会让用户以为模型漏填了，实际是这个故事根本不需要它。
// 候选的叙事路径徽章。参考片基本不靠戏剧结构留人，因此候选契约允许
// slice_of_life（生活片段型）——主角可以没有目标、不作艰难抉择。
// 标出来让用户按口味挑，而不是每次都拿到四个任务型故事。
// 候选合计时长徽章。纯展示：不进 Artifact、不参与派生、不 stale 任何东西。
// 存在理由是这个数字此前完全不可见，而它实际决定成片长度——下游 Full Story 按
// 它排场次时间轴，Animation Plan 再按时间轴派生镜头。用户此前只能在生成完
// Full Story 之后才发现片子变长了。
function variantDurationBadge(storyOutline) {
  const total = storyOutlineTotalSeconds(storyOutline);
  if (total <= 0) return "";
  const window = storyDurationWindow(resolveStoryDurationTarget(state.storyDurationTarget, {
    metadata: state.metadata,
    sourceScriptReconstruction: state.output.sourceScriptReconstruction
  }));
  const offTarget = Boolean(window) && (total < window.min || total > window.max);
  const title = window
    ? `候选各拍 estimatedSeconds 合计 ${total} 秒，当前目标窗口 ${window.min}-${window.max} 秒。成片长度由这个合计决定。`
    : `候选各拍 estimatedSeconds 合计 ${total} 秒。成片长度由这个合计决定。`;
  return `<span class="duration-badge${offTarget ? " duration-off" : ""}" title="${escape(title)}">约 ${escape(total)} 秒</span>`;
}

function narrativeModeBadge(mode) {
  if (mode === "slice_of_life") return `<span class="mode-badge mode-slice">生活型</span>`;
  if (mode === "dramatic") return `<span class="mode-badge mode-dramatic">剧情型</span>`;
  return "";
}

function optionalCastSpan(label, value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return `<span><b>${escape(label)}</b>${escape(text)}</span>`;
}
function formatDialogue(items = []) {
  if (!Array.isArray(items) || !items.length) return "无对白，以动作和声画推进";
  return items.map((item) => `${escape(item.speaker || "角色")}：${escape(item.line || "")}${item.deliveryOrSubtext ? `（${escape(item.deliveryOrSubtext)}）` : ""}`).join("<br>");
}
function formatBytes(bytes) { if (!bytes) return "0 B"; const unit = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024))); return `${(bytes / (1024 ** unit)).toFixed(unit ? 1 : 0)} ${["B", "KB", "MB", "GB"][unit]}`; }
function formatTime(seconds) { const value = Math.max(0, Math.floor(Number(seconds) || 0)); return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`; }
function skeletonFrames(count) { return Array.from({ length: count }, () => `<div class="frame"></div>`).join(""); }

// ---- 导演助手（2026-10-09）----
// 页面右侧的对话栏：按进度提议下一步，用户点卡片上的「确认执行」才执行，执行的就是页面上
// 原有按钮背后的同一段代码。「能做哪几步」只由 public/director-agent-progress.js 算；
// 模型只把用户打的字对到其中一步。设计与边界见 docs/director-agent-chat-2026-10-09.md。

// 从页面状态取出导演助手需要的事实：只有状态、计数、版本号和固定标签，
// 不读故事原文、提示词或计划里的图片数据。
function directorAgentFacts() {
  const storyEntry = isStoryEntryMode();
  const storySlot = isStorySourceRun();
  const artifacts = state.production.artifacts || {};
  const pipelineKind = storyEntry ? "storyPipeline" : "directorPipeline";
  const pipelineLabel = storyEntry ? storyPipelineLabels().noun : "AI 导演";
  const pipelineTask = taskForUi({ kinds: [pipelineKind], rootOnly: true });
  const pipelineActive = activeTaskForKinds([pipelineKind], { rootOnly: true });
  const candidatesCurrent = artifacts.themeVariants?.status === "current";
  const candidates = storySlot || !candidatesCurrent ? [] : (state.output.themeVariants?.variants || [])
    .map((variant) => ({ id: String(variant.id), title: String(variant.title || "") }));
  const base = {
    // init 全部完成（含读完模型设置）之前不算恢复完：那时的镜头视频模型等还是默认值，按它提议会提错。
    restored: directorAgentStarted && !sourceLoading && !storyRunImporting && Boolean(browserWorkspace.workspace),
    epoch: browserWorkspace.epoch,
    entryMode: storyEntry ? "story" : "video",
    storyMode: state.storyMode,
    runId: state.production.runId || "",
    route: elements.storyPage.classList.contains("hidden") && !onCanvasRoute(state.selectedVariantId) ? "main" : "story",
    storySlot,
    storySlotId: STORY_ENTRY_VARIANT_ID,
    selectedVariantId: state.selectedVariantId ? String(state.selectedVariantId) : "",
    candidates,
    candidatesRevision: artifacts.themeVariants?.revision || "",
    // 参考视频 Run 的主题变体 2026-10-24 起是完整剧本：选中后按剧本拆场，不做展开前体检。
    scriptVariants: !storyEntry && isScriptThemeVariants(state.output.themeVariants),
    storiesByVariant: storySlot
      ? { [STORY_ENTRY_VARIANT_ID]: Boolean(state.fullStories[STORY_ENTRY_VARIANT_ID]) }
      : Object.fromEntries(candidates.map((candidate) => [candidate.id, Boolean(state.fullStories[candidate.id])])),
    pipeline: {
      done: storyEntry
        ? artifacts[storyPipelineDoneArtifactId()]?.status === "current"
        : candidatesCurrent,
      busy: state.running || Boolean(pipelineActive),
      paused: pipelineActive?.progress?.controlState === "paused",
      failure: directorAgentFailure(pipelineTask, pipelineLabel)
    }
  };
  const variantId = directorAgentChosenVariant(base)?.id || "";
  const story = variantId ? state.fullStories[variantId] : null;
  const plan = variantId ? state.animationPlans[variantId] : null;
  const storyTask = variantId ? taskForUi({ kinds: ["fullStory"], artifactId: `fullStory:${variantId}`, rootOnly: true }) : null;
  const planTask = variantId ? taskForUi({ kinds: ["animationPlan"], artifactId: `animationPlan:${variantId}` }) : null;
  // 旧版（2.0/3.0）分镜已不再支持：不当成分镜（plan 为空），只把实际版本报给规则，由规则提议重新生成。
  const legacyPlanVersion = legacyAnimationPlanVersion(plan) || "";
  const planFacts = legacyPlanVersion ? null : directorAgentPlanFacts(variantId, plan);
  const failures = [base.pipeline.failure];
  if (!storyEntry) failures.push(directorAgentFailure(taskForUi({ kinds: ["variants"], artifactId: "themeVariants", rootOnly: true }), "换一批故事候选"));
  if (variantId) {
    failures.push(directorAgentFailure(storyTask, fullStoryLabel()), directorAgentFailure(planTask, planShortLabel()));
    for (const role of planFacts?.roles || []) {
      failures.push(directorAgentFailure(taskForUi({ kinds: ["characterReferenceImages"], artifactId: `characterImages:${variantId}:${role.index}` }),
        `「${role.name || `角色 ${role.index + 1}`}」的角色参考图`));
    }
    for (const shot of planFacts?.shots || []) {
      failures.push(
        directorAgentFailure(taskForUi({ kinds: ["shotVideoPrompt"], artifactId: storyboardPromptArtifactId(variantId, shot.shotId) }), `镜头 ${shot.shotId} 的提示词`),
        directorAgentFailure(taskForUi({ kinds: ["shotVideo"], artifactId: `shotVideo:${variantId}:${shot.shotId}` }), `镜头 ${shot.shotId} 的视频`)
      );
    }
  }
  let storyContinuing = false;
  if (storyEntry) {
    try { storyContinuing = storyEntryContinuing(normalizeStorySource(currentStorySourceDraft())); } catch { storyContinuing = false; }
  }
  const labels = storyPipelineLabels();
  const stageLabel = (stage) => {
    const setting = effectiveStageSetting(stage);
    return modelDisplayLabel(setting.provider, setting.model);
  };
  const distinctLabels = (stages) => [...new Set(stages.map(stageLabel).filter(Boolean))].join("、");
  const candidateStage = storyEntry ? "variants" : REFERENCE_REWRITE_STAGE;
  const video = shotVideoSetting();
  const precheckFailure = fullStoryPrecheckFailure && fullStoryPrecheckFailure.variantId === variantId ? fullStoryPrecheckFailure : null;
  return {
    ...base,
    chosenVariantId: variantId,
    modalOpen: Boolean(state.characterImageGeneration.open || state.locationImageGeneration.open || (!storyboardCanvas && state.shotVideoGeneration.open) || storyboardCanvas?.root.querySelector("dialog[open]"))
      || !elements.modelSettingsModal.classList.contains("hidden"),
    setup: setupReadiness(),
    storyContinuing,
    labels: { pipelineStart: labels.start, pipelineContinue: labels.continue },
    candidatesBusy: state.variantsRegenerating || Boolean(activeTaskForKinds(["variants"], { rootOnly: true })),
    hasDownstream: Object.keys(state.fullStories).length > 0 || Object.keys(state.animationPlans).length > 0,
    story: story ? {
      exists: true,
      revision: artifacts[`fullStory:${variantId}`]?.revision || "",
      sceneCount: Array.isArray(story.sceneScript) ? story.sceneScript.length : 0,
      seconds: Number(story.targetDurationSeconds) || 0
    } : { exists: false },
    storyTaskId: storyTask?.status === "completed" ? storyTask.taskId : "",
    storyBusy: state.storyRunning || state.storyPrecheckRunning || Boolean(activeTaskForKinds(["fullStory"], { rootOnly: true })),
    storyFailure: directorAgentFailure(storyTask, fullStoryLabel()),
    precheck: {
      awaitingDecision: Boolean(fullStoryPrecheckState && fullStoryPrecheckState.route !== "expand"
        && fullStoryPrecheckState.variantId === variantId && !state.storyPrecheckRunning),
      passStillValid: Boolean(variantId && state.output.themeVariants && precheckPassStillValid(variantId, state.output.themeVariants)),
      failure: precheckFailure ? { id: precheckFailure.id, text: precheckFailure.message } : null
    },
    plan: planFacts,
    legacyPlanVersion,
    planTaskId: planTask?.status === "completed" ? planTask.taskId : "",
    planBusy: state.animationRunning || Boolean(activeTaskForKinds(["animationPlan"])),
    planFailure: directorAgentFailure(planTask, planShortLabel()),
    imagesBusy: state.characterImageGeneration.running || state.locationImageGeneration.running
      || Boolean(activeTaskForKinds(["characterReferenceImages", "locationReferenceImages"])),
    videoBusy: state.shotVideoGeneration.running || Boolean(activeTaskForKinds(["shotVideo", "shotVideoPrompt"])),
    busyText: directorAgentBusyText(pipelineKind, pipelineLabel),
    failures: failures.filter(Boolean),
    nextPlanSettings: {
      aspectRatio: variantId ? selectedAnimationAspectRatio(variantId) : state.animationAspectRatioDefault,
      artStyle: characterArtStyle(),
      musicOn: variantId ? backgroundMusicEnabled(variantId) : false
    },
    models: {
      pipeline: storyEntry
        ? distinctLabels(["visualGuardrails", storySlot ? "fullStory" : candidateStage])
        : distinctLabels(["analysis", "reconstruction", "brief", "visualGuardrails", candidateStage]),
      candidates: stageLabel(candidateStage),
      story: storyEntry ? stageLabel("fullStory") : distinctLabels(["storyCandidateReview", "fullStory"]),
      plan: stageLabel("animationPlan"),
      image: stageLabel("imageGeneration"),
      video: modelDisplayLabel(video.provider, video.model),
      edit: stageLabel("oneSentenceEdit")
    },
    usage: {
      pipeline: directorAgentLastUsage(pipelineKind),
      variants: directorAgentLastUsage("variants"),
      fullStory: directorAgentLastUsage("fullStory"),
      plan: directorAgentLastUsage("animationPlan"),
      // 修改稿不是任务，用量只记在页面内存里（这个标签页上一次的修改稿）。
      edit: oneSentenceEditLastUsage
    },
    edit: directorAgentEditFacts(variantId, story, plan)
  };
}

// 一句话修改的事实：能不能改剧情、采纳后会作废几样东西（只数当前版本）、有没有修改稿在等决定。
// 计数口径与服务端一致：改剧情作废分镜及其下游；改分镜作废单镜提示词、镜头视频与角色候选图，
// 已设为人物参考图的图存在分镜里，改分镜时保留、改剧情时跟着分镜一起作废。
function directorAgentEditFacts(variantId, story, plan) {
  const artifacts = state.production.artifacts || {};
  const current = Object.entries(artifacts).filter(([, entry]) => entry?.status === "current").map(([artifactId]) => artifactId);
  const count = (kind) => current.filter((artifactId) => {
    const [prefix, owner] = artifactId.split(":");
    return prefix === kind && owner === variantId;
  }).length;
  const planCurrent = Boolean(variantId && artifacts[animationPlanArtifactId(variantId)]?.status === "current" && plan);
  const roleImages = planCurrent ? (plan.characterReferencePrompts || [])
    .filter((item) => typeof item?.referenceImageDataUrl === "string" && item.referenceImageDataUrl).length : 0;
  const downstream = { shotVideoPrompt: count("shotVideoPrompt"), shotVideo: count("shotVideo"), characterImages: count("characterImages") };
  const pending = oneSentenceEditPending();
  return {
    storyEditable: Boolean(story && isNarrativeFullStory(story)),
    storyInvalidation: { counts: { animationPlan: planCurrent ? 1 : 0, ...downstream }, roleImagesLost: roleImages },
    storyboardInvalidation: { counts: { ...downstream }, roleImagesKept: roleImages },
    pending: pending ? {
      target: pending.target,
      shotId: pending.shotId,
      variantId: pending.variantId,
      label: oneSentenceEditTargetLabel(pending.target, pending.shotId, { storySlot: Boolean(pending.storySlot) }),
      where: oneSentenceEditWhere(pending.target, pending.shotId, { storySlot: Boolean(pending.storySlot) })
    } : null,
    event: oneSentenceEditEvent
  };
}

function directorAgentPlanFacts(variantId, plan) {
  if (!variantId || !plan) return null;
  const artifactId = animationPlanArtifactId(variantId);
  const productionContext = planProductionContext(state.production, artifactId);
  const target = shotPromptTarget(shotVideoSetting());
  const writer = shotVideoPromptWriterSetting();
  const shots = (plan.shotPlan || []).map((shot) => {
    const shotId = String(shot.shotId || "");
    const cached = state.shotVideoPrompts?.[storyboardPromptArtifactId(variantId, shotId)];
    return {
      shotId,
      seconds: Number(shot.durationSeconds) || 0,
      hasVideo: state.production.artifacts?.[`shotVideo:${variantId}:${shotId}`]?.status === "current",
      promptRevision: state.production.artifacts?.[storyboardPromptArtifactId(variantId, shotId)]?.revision || "",
      promptCached: Boolean(productionContext && storyboardPromptMatches(cached, {
        planDigest: productionContext.planDigest, provider: target.provider, model: target.model,
        textProvider: writer.provider, textModel: writer.model, textThinkingLevel: writer.thinkingLevel || ""
      }))
    };
  });
  return {
    revision: state.production.artifacts?.[artifactId]?.revision || "",
    hasProductionContext: Boolean(productionContext),
    shots,
    roles: (plan.characterReferencePrompts || []).map((item, index) => ({
      index,
      name: String(item.characterName || ""),
      hasImage: Boolean(item.referenceImageAdded || item.referenceImageDataUrl)
    })),
    seconds: shots.reduce((sum, shot) => sum + shot.seconds, 0),
    aspectRatio: normalizeAnimationPlanAspectRatio(plan.productionStrategy?.targetAspectRatio),
    artStyle: String(plan.productionStrategy?.artStyle || "")
  };
}

// 失败只认 taskForUi 给出的那一个：依赖已经换过的旧失败不算当前状态。供应商原文只显示在页面上，
// 不发给模型（发给模型的进度说明只写「没有成功」）。
function directorAgentFailure(task, label) {
  if (!task || !["failed", "interrupted", "conflicted"].includes(task.status)) return null;
  const error = task.error || {};
  return {
    id: task.taskId,
    label,
    text: taskErrorMessage(task, `${label}${task.status === "interrupted" ? "被中断了" : "没有完成"}`),
    contentFiltered: error.code === "MODEL_CONTENT_FILTERED" || error.category === "content-filter"
  };
}

function directorAgentBusyText(pipelineKind, pipelineLabel) {
  // 一句话修改是页面里的同步请求，写稿与签发期间不提别的动作。
  const editLabel = oneSentenceEdit
    ? oneSentenceEditTargetLabel(oneSentenceEdit.target, oneSentenceEdit.shotId, { storySlot: Boolean(oneSentenceEdit.storySlot) })
    : "";
  if (oneSentenceEdit?.status === "writing") return `正在按你的话写${editLabel}的修改稿…`;
  if (oneSentenceEdit?.adopting) return `正在签发${editLabel}的修改…`;
  for (const kind of [pipelineKind, "variants", "fullStory", "animationPlan", "characterReferenceRefine",
    "characterReferenceImages", "locationReferenceImages", "shotVideoPrompt", "shotVideo"]) {
    const task = activeTaskForKinds([kind], { rootOnly: true });
    if (!task) continue;
    if (task.progress?.controlState === "paused") {
      return `${kind === pipelineKind ? pipelineLabel : "任务"}已暂停：在页面上点继续按钮接着跑。`;
    }
    return taskUiView(task).message;
  }
  if (state.running) return isStoryEntryMode() ? `正在开始${storyPipelineLabels().noun}…` : "正在开始 AI 导演…";
  if (state.storyPrecheckRunning) return "正在做展开前体检…";
  if (state.storyRunning) return `正在生成${fullStoryLabel()}…`;
  if (state.variantsRegenerating) return "正在换一批故事候选…";
  if (state.animationRunning) return `正在生成${planShortLabel()}…`;
  if (state.characterImageGeneration.running) return "正在生成角色参考图…";
  if (state.shotVideoGeneration.running) return "正在生成镜头视频…";
  return "";
}

// 这个 Run 里上一次完成的同类任务的用量（只看主任务，子任务的用量已经算进主任务里）。
function directorAgentLastUsage(kind) {
  const task = Object.values(state.taskSnapshots)
    .filter((item) => item.kind === kind && !item.parentTaskId && item.status === "completed" && item.usage)
    .sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || "")))[0];
  return task?.usage || null;
}

function directorAgentProgressNow() {
  return deriveDirectorProgress(directorAgentFacts());
}

function refreshDirectorAgentNow() {
  expireStaleOneSentenceEdit();
  const facts = directorAgentFacts();
  const progress = deriveDirectorProgress(facts);
  directorAgent.observe(facts, progress);
  renderDirectorAgent(progress);
  return progress;
}

// 页面状态变化的地方都会调它；合并成一次刷新，免得一次操作里刷十几遍。
function scheduleDirectorAgentRefresh() {
  if (directorAgentRefreshTimer) return;
  directorAgentRefreshTimer = setTimeout(() => {
    directorAgentRefreshTimer = null;
    refreshDirectorAgentNow();
  }, 0);
}

function isAbortError(error) {
  return Boolean(error && (error.name === "AbortError" || error.code === "CLIENT_REQUEST_ABORTED"));
}

function syncComposerSendButton(button, { pending = false, disabled = false } = {}) {
  if (!button) return;
  if (pending) {
    button.disabled = false;
    button.classList.add("is-stop");
    button.setAttribute("aria-label", "停止生成");
    button.setAttribute("title", "停止生成");
    button.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.5" y="4.5" width="7" height="7" rx="1.4" fill="currentColor" stroke="none"/></svg>';
    return;
  }
  button.disabled = Boolean(disabled);
  button.classList.remove("is-stop");
  button.setAttribute("aria-label", "发送");
  button.setAttribute("title", "发送");
  button.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/></svg>';
}

function stopDirectorPlanPending() {
  if (!directorPlan.pendingKind && !directorPlanAbortController) return false;
  const controller = directorPlanAbortController;
  directorPlanAbortController = null;
  if (controller) {
    try { controller.abort(); } catch {}
  } else if (directorPlan.pendingKind) {
    directorPlan.cancelPending();
    renderDirectorPlan({ forceDraftRender: directorPlan.viewMode === "draft" });
  }
  return true;
}

function stopDirectorAgentPending() {
  if (!directorAgent.pendingTurn && !directorAgentAbortController) return false;
  const controller = directorAgentAbortController;
  directorAgentAbortController = null;
  if (controller) {
    try { controller.abort(); } catch {}
  } else if (directorAgent.pendingTurn) {
    directorAgent.cancelTurn();
    renderDirectorAgent();
  }
  return true;
}

function renderDirectorAgent(progress = directorAgentProgressNow()) {
  renderDirectorAgentStatus({
    entry: elements.directorAgentEntry,
    steps: elements.directorAgentSteps,
    busy: elements.directorAgentBusy
  }, progress);
  const messages = directorAgent.messages;
  const signature = JSON.stringify([directorAgent.pendingTurn, messages.map((message) => [message.id, message.card?.state || "", message.card?.stateText || ""])]);
  if (signature !== directorAgentMessagesSignature) {
    directorAgentMessagesSignature = signature;
    const lastId = messages.at(-1)?.id || "";
    const scrollToEnd = lastId !== directorAgentLastMessageId || directorAgent.pendingTurn;
    directorAgentLastMessageId = lastId;
    renderDirectorAgentMessages({ messages: elements.directorAgentMessages, send: elements.directorAgentSend },
      { messages, pendingTurn: directorAgent.pendingTurn }, { scrollToEnd });
  }
  syncComposerSendButton(elements.directorAgentSend, {
    pending: Boolean(directorAgent.pendingTurn),
    disabled: !directorAgentStarted
  });
}

function setDirectorPlanMoreMenuOpen(open) {
  directorPlanMoreMenuOpen = Boolean(open);
  elements.directorPlanMoreMenu?.classList.toggle("hidden", !directorPlanMoreMenuOpen);
  elements.directorPlanMoreBtn?.setAttribute("aria-expanded", directorPlanMoreMenuOpen ? "true" : "false");
}

function setDirectorPlanMobileSheetOpen(open) {
  directorPlanMobileSheetOpen = Boolean(open);
  elements.directorPlanSheet?.classList.toggle("is-mobile-open", directorPlanMobileSheetOpen);
  elements.directorPlanSheetBackdrop?.classList.toggle("hidden", !directorPlanMobileSheetOpen);
  elements.directorPlanMobileSheetBtn?.setAttribute("aria-expanded", directorPlanMobileSheetOpen ? "true" : "false");
  if (directorPlanMobileSheetOpen) setDirectorPlanMoreMenuOpen(false);
}

function setDirectorPlanDraftSheetOpen(open) {
  directorPlanDraftSheetOpen = Boolean(open);
  const sideEl = elements.directorPlanDraftView?.querySelector?.(".dp-draft-side");
  const backdropEl = elements.directorPlanDraftView?.querySelector?.(".dp-sheet-backdrop");
  const triggerEl = elements.directorPlanDraftView?.querySelector?.("[data-dp-toggle-draft-sheet]");
  sideEl?.classList.toggle("is-mobile-open", directorPlanDraftSheetOpen);
  backdropEl?.classList.toggle("hidden", !directorPlanDraftSheetOpen);
  triggerEl?.setAttribute("aria-expanded", directorPlanDraftSheetOpen ? "true" : "false");
  if (directorPlanDraftSheetOpen) setDirectorPlanMoreMenuOpen(false);
}

function closeDirectorPlanMobileOverlays() {
  setDirectorPlanMoreMenuOpen(false);
  setDirectorPlanMobileSheetOpen(false);
  setDirectorPlanDraftSheetOpen(false);
}

// 展开状态不保存：长期存储只能放创作宇宙那七项设置。
function setDirectorAgentOpen(open) {
  elements.directorAgentPanel.classList.toggle("hidden", !open);
  elements.directorAgentPanel.setAttribute("aria-hidden", open ? "false" : "true");
  document.body.classList.toggle("director-agent-open", open);
  elements.directorAgentToggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    void planLibraryUi.refresh();
    void planHistoryUi.onModalOpen();
    renderDirectorAgentTabUi();
    renderDirectorPlan();
  } else {
    closeDirectorPlanMobileOverlays();
    planLibraryUi.closeDrawer();
  }
}

function setDirectorAgentTab(tab) {
  directorAgentTab = tab === "edit" ? "edit" : "plan";
  closeDirectorPlanMobileOverlays();
  renderDirectorAgentTabUi();
}

function renderDirectorAgentTabUi() {
  const isPlan = directorAgentTab !== "edit";
  elements.directorAgentModal?.classList.toggle("is-edit-tab", !isPlan);
  if (!isPlan) elements.directorAgentModal?.classList.remove("is-in-draft");
  elements.directorPlanPane?.classList.toggle("hidden", !isPlan);
  elements.directorEditPane?.classList.toggle("hidden", isPlan);
  elements.directorPlanReset?.classList.toggle("hidden", !isPlan);
  elements.directorPlanCopy?.classList.toggle("hidden", !isPlan);
  elements.directorPlanMoreWrap?.classList.toggle("hidden", !isPlan);
  elements.directorPlanMobileSheetBtn?.classList.toggle("hidden", !isPlan);
  $("#directorPlanHistoryToggle")?.classList.toggle("hidden", !isPlan);
  $("#directorPlanSeriesLabel")?.classList.toggle("hidden", !isPlan);
  $("#directorPlanLibraryBtn")?.classList.toggle("hidden", !isPlan);
  if (!isPlan) {
    closeDirectorPlanMobileOverlays();
    planLibraryUi.closeDrawer();
  }
  for (const button of elements.directorAgentPanel.querySelectorAll?.("[data-director-tab]") || []) {
    const active = button.dataset.directorTab === (isPlan ? "plan" : "edit");
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", active ? "true" : "false");
  }
  if (isPlan) renderDirectorPlan();
  else renderDirectorAgent();
}

function directorPlanCurrentStoryContext() {
  const storyText = String(state.output?.storySource?.storyText || elements.storySourceText?.value || "").trim();
  const hasStoryboard = Boolean(
    storyboardCanvas
    || (state.selectedVariantId && state.animationPlans?.[state.selectedVariantId])
  );
  return {
    runId: String(state.production?.runId || ""),
    storyText,
    inStoryboard: hasStoryboard
  };
}

function directorPlanCreatorContext() {
  const base = profile();
  return {
    fixedCharacter: base.fixedCharacter || "",
    vertical: base.vertical || "",
    constraints: base.constraints || "",
    characterArtStyle: characterArtStyle() || "",
    aspectRatio: elements.animationAspectRatio.value || "16:9",
    targetDurationSeconds: resolveStoryDurationTarget(state.storyDurationTarget, { entryMode: STORY_ENTRY_MODE })
  };
}

function applyDirectorPlanSeriesProfile(seriesProfile) {
  if (!seriesProfile || typeof seriesProfile !== "object") return;
  if (typeof seriesProfile.fixedCharacter === "string") elements.fixedCharacter.value = seriesProfile.fixedCharacter;
  if (typeof seriesProfile.vertical === "string") elements.vertical.value = seriesProfile.vertical;
  if (typeof seriesProfile.constraints === "string") elements.constraints.value = seriesProfile.constraints;
  if (typeof seriesProfile.characterArtStyle === "string") elements.characterArtStyle.value = seriesProfile.characterArtStyle;
  if (seriesProfile.aspectRatio === "16:9" || seriesProfile.aspectRatio === "9:16") {
    state.animationAspectRatioDefault = normalizeAnimationPlanAspectRatio(seriesProfile.aspectRatio);
    syncAnimationAspectRatioControls();
  }
  const durationNum = Number(seriesProfile.targetDurationSeconds);
  state.storyDurationTarget = Number.isInteger(durationNum) && STORY_DURATION_PRESETS.includes(durationNum)
    ? String(durationNum)
    : STORY_DURATION_SOURCE;
  if (elements.storyDurationTarget) elements.storyDurationTarget.value = state.storyDurationTarget;
  saveProfile();
  saveCharacterArtStyle();
  saveCreationPreferences();
  validateReady();
  renderDirectorPlan();
}

async function prepareLibraryImageFile(file) {
  if (classifyDirectorPlanMediaFile(file) !== "image") {
    throw new Error("资料库仅支持 JPG/PNG/WebP/GIF 图片");
  }
  const prepared = await prepareDirectorPlanMediaFile(file, { label: "资料图", id: "lib-img" });
  return { dataUrl: prepared.dataUrl, name: prepared.name };
}

async function prepareLibraryAudioFile(file) {
  const mimeType = characterAudioMimeType(file);
  if (!mimeType) throw new Error(`${file?.name || "音频"} 不是支持的 MP3、M4A 或 WAV 音频。`);
  if (Number(file.size) > 8 * 1024 * 1024) throw new Error(`${file.name} 不能超过 8MB。`);
  const durationSeconds = await browserMediaDuration(file, "audio");
  if (durationSeconds < CHARACTER_REFERENCE_AUDIO_MIN_SECONDS || durationSeconds > CHARACTER_REFERENCE_AUDIO_MAX_SECONDS) {
    throw new Error(`${file.name} 时长必须在 ${CHARACTER_REFERENCE_AUDIO_MIN_SECONDS}–${CHARACTER_REFERENCE_AUDIO_MAX_SECONDS} 秒之间（当前 ${durationSeconds.toFixed(1)} 秒）。`);
  }
  const rawDataUrl = await readFileAsDataUrl(file);
  return {
    dataUrl: normalizeAudioDataUrlMime(rawDataUrl, mimeType),
    name: String(file.name || "参考音色").trim().slice(0, 120),
    mimeType,
    durationSeconds: Number(durationSeconds.toFixed(2)),
    sizeBytes: Number(file.size) || 0
  };
}

function renderDirectorPlan({ forceDraftRender = false } = {}) {
  const creatorContext = directorPlanCreatorContext();
  renderDirectorPlanUniverseBar(elements.directorPlanUniverseBar, creatorContext);

  const busy = Boolean(directorPlan.pendingKind) || directorPlanReadingFiles || planLibraryUi.busy || planHistoryUi.busy;
  planLibraryUi.draw(Boolean(directorPlan.pendingKind) || directorPlanReadingFiles || planHistoryUi.busy);
  planHistoryUi.draw(Boolean(directorPlan.pendingKind) || directorPlanReadingFiles || planLibraryUi.busy);
  if (elements.directorPlanReset) elements.directorPlanReset.disabled = busy;
  const moreResetBtn = elements.directorPlanMoreMenu?.querySelector?.('[data-dp-more-action="reset"]');
  if (moreResetBtn) moreResetBtn.disabled = busy;
  const inDraft = directorPlan.viewMode === "draft" && Boolean(directorPlan.draft);
  if (directorAgentTab !== "edit") {
    elements.directorAgentModal?.classList.toggle("is-in-draft", inDraft);
  }
  elements.directorPlanBody?.classList.toggle("hidden", inDraft);
  elements.directorPlanDraftView?.classList.toggle("hidden", !inDraft);
  if (elements.directorPlanMobileSheetBtn && directorAgentTab !== "edit") {
    const triggerInfo = summarizeDirectorPlanSheetTrigger(directorPlan);
    if (elements.directorPlanMobileSheetLabel) {
      elements.directorPlanMobileSheetLabel.textContent = triggerInfo.label;
    }
    elements.directorPlanMobileSheetBtn.classList.toggle("is-ready", triggerInfo.tone === "ready");
    elements.directorPlanMobileSheetBtn.classList.toggle("is-progress", triggerInfo.tone === "progress");
    elements.directorPlanMobileSheetBtn.dataset.dpMobileTriggerDraft = triggerInfo.hasDraft ? "1" : "0";
  }

  if (inDraft) {
    if (directorPlanMobileSheetOpen) setDirectorPlanMobileSheetOpen(false);
    if (forceDraftRender || directorPlanRenderedDraftRef !== directorPlan.draft) {
      directorPlanSelectionPopover?.hide();
      directorPlanRenderedDraftRef = directorPlan.draft;
      renderDirectorPlanDraftView(elements.directorPlanDraftView, directorPlan, creatorContext, {
        draftSheetOpen: directorPlanDraftSheetOpen
      });
    }
    return;
  }

  if (directorPlanDraftSheetOpen) directorPlanDraftSheetOpen = false;

  directorPlanSelectionPopover?.hide();
  directorPlanRenderedDraftRef = null;
  const active = directorPlan.activeQuestions;
  const msgSig = JSON.stringify([
    directorPlan.pendingKind,
    directorPlan.finalReviewEnabled,
    directorPlan.messages.length ? null : planLibraryUi.styleBibleInfo,
    directorPlan.messages.map((m) => [m.id, m.questionCardState || "", m.answerPreview || "", m.pickedTopicId || ""]),
    active ? [active.messageId, active.activeIndex, active.selections] : null
  ]);
  if (msgSig !== directorPlanMessagesSignature) {
    directorPlanMessagesSignature = msgSig;
    const lastId = directorPlan.messages.at(-1)?.id || "";
    const scrollToEnd = lastId !== directorPlanLastMessageId || Boolean(directorPlan.pendingKind);
    directorPlanLastMessageId = lastId;
    renderDirectorPlanMessages(elements.directorPlanMessages, directorPlan, {
      scrollToEnd,
      styleBibleInfo: planLibraryUi.styleBibleInfo
    });
  }

  const sheetSig = JSON.stringify([
    directorPlan.pendingKind,
    directorPlan.finalReviewEnabled,
    Boolean(directorPlan.draft),
    directorPlan.planState,
    directorPlan.usageTotal,
    creatorContext.targetDurationSeconds
  ]);
  if (sheetSig !== directorPlanSheetSignature) {
    directorPlanSheetSignature = sheetSig;
    renderDirectorPlanSheet(elements.directorPlanSheet, directorPlan, creatorContext);
  }

  const mediaSignature = JSON.stringify([directorPlan.mediaAssets.map(a => a.id), directorPlan.stagedMedia.map(a => a.id), directorPlan.pendingKind, busy]);
  if (mediaSignature !== directorPlanMediaSignature) {
    directorPlanMediaSignature = mediaSignature;
    renderDirectorPlanAttachments(elements.directorPlanAttachments, directorPlan, busy);
  }
  if (elements.directorPlanReset) elements.directorPlanReset.disabled = busy;
  syncComposerSendButton(elements.directorPlanSend, {
    pending: Boolean(directorPlan.pendingKind),
    disabled: directorPlanReadingFiles || planLibraryUi.busy || !directorAgentStarted
  });
  if (elements.directorPlanSuggestTopics) elements.directorPlanSuggestTopics.disabled = busy || !directorAgentStarted;
  if (elements.directorPlanFinalReviewToggle) {
    const on = Boolean(directorPlan.finalReviewEnabled);
    elements.directorPlanFinalReviewToggle.disabled = busy;
    elements.directorPlanFinalReviewToggle.setAttribute("aria-pressed", on ? "true" : "false");
    elements.directorPlanFinalReviewToggle.classList.toggle("is-on", on);
    elements.directorPlanFinalReviewToggle.classList.toggle("is-off", !on);
    elements.directorPlanFinalReviewToggle.textContent = on ? "终审精修：开" : "终审精修：关";
  }
  if (elements.directorPlanBringLeft) elements.directorPlanBringLeft.disabled = busy || !String(elements.storySourceText?.value || "").trim();
}

function updateDirectorPlanCustomChoiceInPlace(inputEl) {
  const questionId = inputEl.dataset.dpCustom;
  if (!questionId || !directorPlan.activeQuestions) return;
  const q = directorPlan.activeQuestions.questions.find((item) => item.id === questionId);
  if (!q) return;
  const text = inputEl.value.trim();
  if (text) {
    directorPlan.setQuestionChoice(questionId, { choiceType: "custom", text });
  } else if (directorPlan.activeQuestions.selections[questionId]?.choiceType === "custom") {
    delete directorPlan.activeQuestions.selections[questionId];
  }
  const qcard = inputEl.closest?.(".dp-qcard");
  if (qcard) {
    for (const optBtn of qcard.querySelectorAll("[data-dp-option]")) optBtn.classList.remove("is-selected");
    const delBtn = qcard.querySelector("[data-dp-delegate]");
    if (delBtn) {
      delBtn.classList.remove("is-selected");
      delBtn.textContent = "这项交给 AI 定";
    }
    const answeredCount = Object.keys(directorPlan.activeQuestions.selections).length;
    const total = directorPlan.activeQuestions.questions.length;
    const submitBtn = qcard.querySelector("[data-dp-qsubmit]");
    if (submitBtn) {
      submitBtn.disabled = answeredCount === 0;
      submitBtn.textContent = `提交本轮选择（${answeredCount}/${total}）`;
    }
    const activeTab = qcard.querySelector(`[data-dp-qtab="${directorPlan.activeQuestions.activeIndex}"]`);
    if (activeTab) activeTab.classList.toggle("is-done", Boolean(directorPlan.activeQuestions.selections[questionId]));
  }
}

function updateDirectorPlanDraftInPlace() {
  const titleInput = elements.directorPlanDraftView?.querySelector?.("#directorPlanDraftTitle");
  const textArea = elements.directorPlanDraftView?.querySelector?.("#directorPlanDraftText");
  const charInput = elements.directorPlanDraftView?.querySelector?.("#directorPlanSuggestedCharacter");
  const verticalInput = elements.directorPlanDraftView?.querySelector?.("#directorPlanSuggestedVertical");
  if (!textArea) return;
  directorPlan.updateDraftLocal({
    title: titleInput ? titleInput.value : undefined,
    storyText: textArea.value,
    suggestedFixedCharacter: charInput ? charInput.value : undefined,
    suggestedVertical: verticalInput ? verticalInput.value : undefined
  });
  planHistoryUi.scheduleSave(600);
  const normalized = normalizeStoryText(textArea.value);
  const count = storyTextLength(normalized);
  const overLimit = count > STORY_SOURCE_TEXT_MAX_CHARS;
  const countSpan = elements.directorPlanDraftView.querySelector(".dp-draft-stats span");
  if (countSpan) {
    countSpan.textContent = `${count} / ${STORY_SOURCE_TEXT_MAX_CHARS} 字`;
    countSpan.classList.toggle("is-warn", overLimit);
  }
  const effectiveChar = String(elements.fixedCharacter?.value || "").trim()
    || (charInput ? charInput.value.trim() : String(directorPlan.draft?.suggestedFixedCharacter || "").trim());
  const effectiveVertical = String(elements.vertical?.value || "").trim()
    || (verticalInput ? verticalInput.value.trim() : String(directorPlan.draft?.suggestedVertical || "").trim());
  const fixedName = extractDisplayFixedName(effectiveChar);
  const hasProtagonist = !fixedName || normalized.includes(fixedName);
  const protagonistSpan = elements.directorPlanDraftView.querySelector("[data-dp-protagonist-status]");
  if (protagonistSpan) {
    protagonistSpan.textContent = fixedName
      ? (hasProtagonist ? `✓ 已含主角「${fixedName}」` : `⚠ 正文未出现主角「${fixedName}」`)
      : "⚠ 需填写主角设定";
    protagonistSpan.classList.toggle("is-ok", Boolean(fixedName && hasProtagonist));
    protagonistSpan.classList.toggle("is-warn", !fixedName || !hasProtagonist);
  }
  const busy = directorPlan.pendingKind === "draft";
  const fillDisabled = !normalized || overLimit || busy;
  for (const fillBtn of elements.directorPlanDraftView.querySelectorAll?.('[data-dp-adopt="fill"]') || []) {
    fillBtn.disabled = fillDisabled;
  }
  const startDisabled = !normalized || overLimit || busy || !effectiveChar || !effectiveVertical;
  for (const startBtn of elements.directorPlanDraftView.querySelectorAll?.('[data-dp-adopt="start"]') || []) {
    startBtn.disabled = startDisabled;
  }
}

function refreshDirectorPlanDraftQuotesInPlace() {
  const trayEl = elements.directorPlanDraftView?.querySelector?.("[data-dp-quote-tray]");
  if (trayEl) {
    renderDirectorPlanDraftQuotes(trayEl, directorPlan, directorPlan.pendingKind === "draft");
  }
}

function addDirectorPlanDraftQuoteAndFocus({ text, scene = "", version = "" } = {}) {
  const res = directorPlan.addDraftQuote({
    text,
    scene,
    version: version || directorPlan.draftVersion
  });
  if (!res?.ok) return res;
  refreshDirectorPlanDraftQuotesInPlace();
  const revInput = elements.directorPlanDraftView?.querySelector?.("#directorPlanRevisionInput");
  revInput?.focus?.();
  return res;
}

function submitDirectorPlanDraftRevision({ inlineQuote = null, instruction = "" } = {}) {
  if (directorPlan.pendingKind) return null;
  if (inlineQuote) {
    const built = directorPlan.buildRevisionInstruction(instruction, { inlineQuote });
    if (!built) return null;
    return requestDirectorPlanDraftNow({ draftFormat: "sceneScript", revisionInstruction: built });
  }
  const revInput = elements.directorPlanDraftView?.querySelector?.("#directorPlanRevisionInput");
  const typed = String(instruction || revInput?.value || "").trim();
  if (!typed && !directorPlan.draftQuotes.length) {
    revInput?.focus?.();
    return null;
  }
  const built = directorPlan.buildRevisionInstruction(typed);
  if (!built) return null;
  return requestDirectorPlanDraftNow({ draftFormat: "sceneScript", revisionInstruction: built });
}

async function addDirectorPlanFiles(files) {
  if (!files.length || directorPlanReadingFiles || directorPlan.pendingKind || !directorAgentStarted || planLibraryUi.busy) return;
  const status = elements.directorPlanMediaStatus;
  const errors = [];
  directorPlanReadingFiles = true;
  renderDirectorPlan();
  try {
    for (const file of files) {
      status.textContent = `正在读取 ${file.name || "附件"}…`;
      try {
        const kind = classifyDirectorPlanMediaFile(file);
        if (!kind) throw new Error("请选择 JPG、PNG、WebP、GIF 图片或 MP4、WebM、MOV 视频。");
        const slot = directorPlan.allocateMediaSlot(kind);
        directorPlan.stageMedia(await prepareDirectorPlanMediaFile(file, slot, storyPlannerMediaProvider()));
      } catch (error) {
        errors.push(`${file.name || "附件"} · ${error.message}`);
      }
    }
  } finally {
    directorPlanReadingFiles = false;
    status.textContent = errors.join("　");
    renderDirectorPlan();
  }
}

function bindDirectorPlanMedia() {
  const form = elements.directorPlanComposer;
  if (!form) return;
  form.addEventListener("paste", event => {
    const files = Array.from(event.clipboardData?.files || []);
    if (!files.length) return;
    event.preventDefault();
    void addDirectorPlanFiles(files);
  });
  form.addEventListener("dragover", event => {
    if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
    event.preventDefault();
    form.classList.add("is-file-over");
  });
  form.addEventListener("dragleave", event => {
    if (!form.contains(event.relatedTarget)) form.classList.remove("is-file-over");
  });
  form.addEventListener("drop", event => {
    form.classList.remove("is-file-over");
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length) return;
    event.preventDefault();
    void addDirectorPlanFiles(files);
  });
  elements.directorPlanAttachments.addEventListener("click", event => {
    const extractBtn = event.target.closest("[data-dp-extract-engine]");
    if (extractBtn) {
      if (directorPlanReadingFiles || directorPlan.pendingKind || planLibraryUi.busy) return;
      const id = extractBtn.dataset.dpExtractEngine;
      const media = directorPlan.findMediaById(id);
      if (media) void extractDirectorPlanEngineFromMedia(media);
      return;
    }
    const button = event.target.closest("[data-dp-remove-media]");
    if (!button || directorPlanReadingFiles || directorPlan.pendingKind) return;
    const id = button.dataset.dpRemoveMedia;
    directorPlanVideoSession.remove(directorPlan.findMediaById(id));
    const removedSavedAsset = !directorPlan.unstageMedia(id) && directorPlan.removeMediaAsset(id);
    elements.directorPlanMediaStatus.textContent = "";
    renderDirectorPlan();
    if (removedSavedAsset) planHistoryUi.scheduleSave(300);
  });
}

function canResetDirectorPlan(message) {
  if (directorPlan.pendingKind || directorPlanReadingFiles || planLibraryUi.busy || planHistoryUi.busy) return false;
  const hasUnsentInput = Boolean(directorPlan.stagedMedia.length || elements.directorPlanInput?.value.trim());
  if (!hasUnsentInput && planHistoryUi.isCurrentCleanlySaved()) return true;
  return !(directorPlan.messages.length || directorPlan.draft || hasUnsentInput) || window.confirm(message);
}

function resetDirectorPlan() {
  stopDirectorPlanPending();
  directorPlanVideoSession.reset();
  directorPlan.reset();
  planLibraryUi.clear();
  elements.directorPlanMediaStatus.textContent = "";
  elements.directorPlanInput.value = "";
  renderDirectorPlan({ forceDraftRender: true });
}

function bindDirectorAgentEvents() {
  bindDirectorPlanMedia();
  planLibraryUi.bind();
  planHistoryUi.bind();
  directorPlanSelectionPopover = createDraftSelectionPopoverController({
    rootEl: elements.directorPlanDraftView,
    onAddQuote: (quote) => addDirectorPlanDraftQuoteAndFocus(quote),
    onSubmitInlineEdit: ({ text, scene, version, instruction }) => {
      void submitDirectorPlanDraftRevision({ inlineQuote: { text, scene, version }, instruction });
    },
    isBusy: () => Boolean(directorPlan.pendingKind),
    getActiveVersion: () => directorPlan.draftVersion
  });
  // 页面恢复完之前不能发消息（startDirectorAgent 之后由 renderDirectorAgent 打开）。
  elements.directorAgentSend.disabled = true;
  if (elements.directorPlanSend) elements.directorPlanSend.disabled = true;
  elements.directorAgentToggle.addEventListener("click", () => {
    setDirectorAgentOpen(elements.directorAgentPanel.classList.contains("hidden"));
  });
  elements.closeDirectorAgent.addEventListener("click", () => setDirectorAgentOpen(false));
  elements.directorAgentPanel.addEventListener("click", (event) => {
    if (event.target === elements.directorAgentPanel) return setDirectorAgentOpen(false);
    if (directorPlanMoreMenuOpen && !event.target.closest?.("#directorPlanMoreWrap")) {
      setDirectorPlanMoreMenuOpen(false);
    }
    const tabBtn = event.target.closest?.("[data-director-tab]");
    if (tabBtn) return setDirectorAgentTab(tabBtn.dataset.directorTab);
    const moreActionBtn = event.target.closest?.("[data-dp-more-action]");
    if (moreActionBtn) {
      const action = moreActionBtn.dataset.dpMoreAction;
      setDirectorPlanMoreMenuOpen(false);
      if (action === "copy") elements.directorPlanCopy?.click?.();
      else if (action === "reset") elements.directorPlanReset?.click?.();
      else if (action === "edit-tab") setDirectorAgentTab("edit");
      return;
    }
    const target = event.target.closest?.("[data-agent-confirm], [data-agent-dismiss], [data-agent-chip], [data-agent-quick], [data-agent-stop-pending]");
    if (!target) return;
    if ("agentStopPending" in target.dataset) return void stopDirectorAgentPending();
    if (target.dataset.agentConfirm) return void confirmDirectorAgentCard(target.dataset.agentConfirm);
    if (target.dataset.agentDismiss) return dismissDirectorAgentCard(target.dataset.agentDismiss);
    if (target.dataset.agentChip) return directorAgentChoose(target.dataset.agentChip);
    if (target.dataset.agentQuick) return directorAgentQuick(target.dataset.agentQuick);
  });

  elements.directorPlanMoreBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    setDirectorPlanMoreMenuOpen(!directorPlanMoreMenuOpen);
  });

  elements.directorPlanMobileSheetBtn?.addEventListener("click", () => {
    if (elements.directorPlanMobileSheetBtn?.dataset?.dpMobileTriggerDraft === "1" && directorPlan.draft) {
      directorPlan.setViewMode("draft");
      renderDirectorPlan({ forceDraftRender: true });
      return;
    }
    setDirectorPlanMobileSheetOpen(!directorPlanMobileSheetOpen);
  });

  elements.directorPlanReset?.addEventListener("click", () => {
    setDirectorPlanMobileSheetOpen(false);
    setDirectorPlanDraftSheetOpen(false);
    if (canResetDirectorPlan("确定离开当前未保存内容并新建一份故事规划吗？")) void planHistoryUi.startNewSession();
  });

  elements.directorPlanCopy?.addEventListener("click", async () => {
    const md = formatDirectorPlanMarkdown(directorPlan.planState, directorPlan.draft);
    try {
      await navigator.clipboard?.writeText(md);
      elements.directorPlanCopy.textContent = "已复制";
      setTimeout(() => { if (elements.directorPlanCopy) elements.directorPlanCopy.textContent = "复制策划"; }, 1600);
    } catch {
      window.prompt("复制以下策划单 Markdown：", md);
    }
  });

  elements.directorPlanBringLeft?.addEventListener("click", () => {
    void bringLeftStoryToDirectorPlan();
  });

  elements.directorPlanSuggestTopics?.addEventListener("click", () => {
    const typed = String(elements.directorPlanInput?.value || "").trim();
    if (typed && elements.directorPlanInput) elements.directorPlanInput.value = "";
    void requestDirectorPlanTopics({ direction: typed });
  });

  elements.directorPlanFinalReviewToggle?.addEventListener("click", () => {
    if (directorPlan.pendingKind) return;
    directorPlan.toggleFinalReview();
    renderDirectorPlan();
  });

  elements.directorPlanPane?.addEventListener("click", (event) => {
    const target = event.target.closest?.(
      "[data-dp-starter], [data-dp-suggest-topics], [data-dp-quick-bible], [data-dp-more-topics], [data-dp-pick-topic-plan], [data-dp-pick-topic-draft], "
      + "[data-dp-qtab], [data-dp-option], [data-dp-delegate], [data-dp-qskip], [data-dp-qsubmit], "
      + "[data-dp-revise], [data-dp-remove-confirmed], [data-dp-remove-delegated], "
      + "[data-dp-remove-opening], [data-dp-remove-dialogue], [data-dp-draft], "
      + "[data-dp-view], [data-dp-draft-version], [data-dp-draft-view-diff], [data-dp-draft-mode], "
      + "[data-dp-side-tab], [data-dp-copy-draft], [data-dp-quote-scene], [data-dp-quote-dialogue], [data-dp-remove-quote], "
      + "[data-dp-toggle-final-review], [data-dp-stop-pending], [data-dp-revise-draft], [data-dp-adopt], "
      + "[data-dp-close-sheet], [data-dp-toggle-draft-sheet], [data-dp-close-draft-sheet]"
    );
    if (!target) return;
    if ("dpCloseSheet" in target.dataset) {
      return setDirectorPlanMobileSheetOpen(false);
    }
    if ("dpToggleDraftSheet" in target.dataset) {
      return setDirectorPlanDraftSheetOpen(!directorPlanDraftSheetOpen);
    }
    if ("dpCloseDraftSheet" in target.dataset) {
      return setDirectorPlanDraftSheetOpen(false);
    }
    if ("dpStopPending" in target.dataset) {
      return void stopDirectorPlanPending();
    }
    if ("dpSuggestTopics" in target.dataset) {
      const typed = String(elements.directorPlanInput?.value || "").trim();
      if (typed && elements.directorPlanInput) elements.directorPlanInput.value = "";
      return void requestDirectorPlanTopics({ direction: typed });
    }
    if ("dpQuickBible" in target.dataset) {
      return void planLibraryUi.quickEnableStyleBible();
    }
    if ("dpMoreTopics" in target.dataset) {
      const typed = String(elements.directorPlanInput?.value || "").trim();
      if (typed && elements.directorPlanInput) elements.directorPlanInput.value = "";
      return void requestDirectorPlanTopics({ direction: typed, more: true });
    }
    if (target.dataset.dpPickTopicPlan) {
      const [messageId, topicId] = target.dataset.dpPickTopicPlan.split(":");
      return void pickDirectorPlanTopic(messageId, topicId, { autoDraft: false });
    }
    if (target.dataset.dpPickTopicDraft) {
      const [messageId, topicId] = target.dataset.dpPickTopicDraft.split(":");
      return void pickDirectorPlanTopic(messageId, topicId, { autoDraft: true });
    }
    if (target.dataset.dpStarter !== undefined) {
      if (directorPlan.pendingKind || !elements.directorPlanInput) return;
      elements.directorPlanInput.value = target.dataset.dpStarter;
      elements.directorPlanInput.focus();
      return;
    }
    if (target.dataset.dpQtab !== undefined) {
      directorPlan.setActiveQuestionIndex(Number(target.dataset.dpQtab));
      return renderDirectorPlan();
    }
    if (target.dataset.dpOption) {
      const [questionId, optionId] = target.dataset.dpOption.split(":");
      directorPlan.setQuestionChoice(questionId, {
        choiceType: "option",
        selectedOptionId: optionId,
        selectedLabel: target.dataset.dpOptionLabel || ""
      });
      return renderDirectorPlan();
    }
    if (target.dataset.dpDelegate) {
      directorPlan.setQuestionChoice(target.dataset.dpDelegate, { choiceType: "delegate" });
      return renderDirectorPlan();
    }
    if ("dpQskip" in target.dataset) {
      directorPlan.skipActiveQuestions();
      planHistoryUi.scheduleSave(300);
      return renderDirectorPlan();
    }
    if ("dpQsubmit" in target.dataset) {
      if (directorPlanReadingFiles || directorPlan.pendingKind) return;
      const freeText = elements.directorPlanInput?.value || "";
      if (freeText.trim() && elements.directorPlanInput) elements.directorPlanInput.value = "";
      return void sendDirectorPlanTurn({ freeText, useActiveAnswers: true });
    }
    if (target.dataset.dpRevise !== undefined) {
      setDirectorPlanMobileSheetOpen(false);
      if (elements.directorPlanInput) {
        elements.directorPlanInput.value = `把「${target.dataset.dpRevise}」改成：`;
        elements.directorPlanInput.focus();
      }
      return;
    }
    if (target.dataset.dpRemoveConfirmed) {
      directorPlan.removePlanItem("confirmed", target.dataset.dpRemoveConfirmed);
      planHistoryUi.scheduleSave(300);
      return renderDirectorPlan();
    }
    if (target.dataset.dpRemoveDelegated) {
      directorPlan.removePlanItem("delegated", target.dataset.dpRemoveDelegated);
      planHistoryUi.scheduleSave(300);
      return renderDirectorPlan();
    }
    if (target.dataset.dpRemoveOpening !== undefined) {
      directorPlan.removePlanItem("openingPremise", target.dataset.dpRemoveOpening);
      planHistoryUi.scheduleSave(300);
      return renderDirectorPlan();
    }
    if (target.dataset.dpRemoveDialogue !== undefined) {
      directorPlan.removePlanItem("lockedDialogue", target.dataset.dpRemoveDialogue);
      planHistoryUi.scheduleSave(300);
      return renderDirectorPlan();
    }
    if (target.dataset.dpDraft) {
      setDirectorPlanMobileSheetOpen(false);
      return void requestDirectorPlanDraftNow({ draftFormat: target.dataset.dpDraft });
    }
    if (target.dataset.dpView) {
      closeDirectorPlanMobileOverlays();
      directorPlan.setViewMode(target.dataset.dpView);
      return renderDirectorPlan({ forceDraftRender: true });
    }
    if (target.dataset.dpDraftVersion) {
      if (directorPlan.pendingKind) return;
      if (directorPlan.selectDraftVersion(target.dataset.dpDraftVersion)) {
        planHistoryUi.scheduleSave(300);
        renderDirectorPlan({ forceDraftRender: true });
      }
      return;
    }
    if ("dpDraftViewDiff" in target.dataset) {
      if (directorPlan.pendingKind) return;
      if (directorPlanDraftSheetOpen) setDirectorPlanDraftSheetOpen(false);
      if (directorPlan.setDraftViewMode("diff")) {
        renderDirectorPlan({ forceDraftRender: true });
      }
      return;
    }
    if (target.dataset.dpDraftMode) {
      if (directorPlan.pendingKind) return;
      if (directorPlan.setDraftViewMode(target.dataset.dpDraftMode)) {
        renderDirectorPlan({ forceDraftRender: true });
      }
      return;
    }
    if (target.dataset.dpSideTab) {
      const tab = target.dataset.dpSideTab;
      if (directorPlan.setDraftSideTab(tab)) {
        for (const btn of elements.directorPlanDraftView?.querySelectorAll?.("[data-dp-side-tab]") || []) {
          const active = btn.dataset.dpSideTab === tab;
          btn.classList.toggle("is-active", active);
          btn.setAttribute("aria-selected", active ? "true" : "false");
        }
        for (const panel of elements.directorPlanDraftView?.querySelectorAll?.("[data-dp-side-panel]") || []) {
          panel.classList.toggle("hidden", panel.dataset.dpSidePanel !== tab);
        }
      }
      return;
    }
    if ("dpCopyDraft" in target.dataset) {
      const text = String(directorPlan.draft?.storyText || "");
      if (!text) return;
      void (async () => {
        try {
          await navigator.clipboard?.writeText(text);
          target.classList.add("is-copied");
          target.setAttribute("title", "已复制当前正文");
          setTimeout(() => {
            target.classList.remove("is-copied");
            target.setAttribute("title", "复制当前版本正文");
          }, 1600);
        } catch {
          window.prompt("复制以下剧本正文：", text);
        }
      })();
      return;
    }
    if (target.dataset.dpQuoteScene !== undefined) {
      if (directorPlan.pendingKind) return;
      addDirectorPlanDraftQuoteAndFocus({
        text: target.dataset.dpQuoteText || "",
        scene: target.dataset.dpQuoteScene || "",
        version: directorPlan.draftVersion
      });
      return;
    }
    if (target.dataset.dpQuoteDialogue !== undefined) {
      if (directorPlan.pendingKind) return;
      if (directorPlanDraftSheetOpen) setDirectorPlanDraftSheetOpen(false);
      addDirectorPlanDraftQuoteAndFocus({
        text: target.dataset.dpQuoteDialogue || "",
        scene: "台词",
        version: directorPlan.draftVersion
      });
      return;
    }
    if (target.dataset.dpRemoveQuote) {
      if (directorPlan.pendingKind) return;
      if (directorPlan.removeDraftQuote(target.dataset.dpRemoveQuote)) {
        refreshDirectorPlanDraftQuotesInPlace();
      }
      return;
    }
    if ("dpToggleFinalReview" in target.dataset) {
      if (directorPlan.pendingKind) return;
      directorPlan.toggleFinalReview();
      return renderDirectorPlan({ forceDraftRender: directorPlan.viewMode === "draft" });
    }
    if ("dpReviseDraft" in target.dataset) {
      return void submitDirectorPlanDraftRevision();
    }
    if (target.dataset.dpAdopt) {
      setDirectorPlanDraftSheetOpen(false);
      return void adoptDirectorPlanDraft({ autoStart: target.dataset.dpAdopt === "start" });
    }
  });

  elements.directorPlanDraftView?.addEventListener("keydown", (event) => {
    if (event.target?.id === "directorPlanRevisionInput" && event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!directorPlan.pendingKind) void submitDirectorPlanDraftRevision();
    }
  });

  elements.directorPlanPane?.addEventListener("input", (event) => {
    const customInput = event.target.closest?.("[data-dp-custom]");
    if (customInput) return updateDirectorPlanCustomChoiceInPlace(customInput);
    if (["directorPlanDraftTitle", "directorPlanDraftText", "directorPlanSuggestedCharacter", "directorPlanSuggestedVertical"].includes(event.target.id)) {
      updateDirectorPlanDraftInPlace();
    }
  });

  elements.directorPlanComposer?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (directorPlan.pendingKind) return void stopDirectorPlanPending();
    void submitDirectorPlanInput();
  });
  elements.directorPlanInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!directorPlan.pendingKind) void submitDirectorPlanInput();
    }
  });

  elements.directorAgentComposer.addEventListener("submit", (event) => {
    event.preventDefault();
    if (directorAgent.pendingTurn) return void stopDirectorAgentPending();
    void submitDirectorAgentInput();
  });
  elements.directorAgentInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!directorAgent.pendingTurn) void submitDirectorAgentInput();
    }
  });
}

// 页面恢复完之后启动：不再默认弹出，由右下角悬浮气泡打开；之后每 1.5 秒兜底刷新一次。
function startDirectorAgent() {
  if (directorAgentStarted) return;
  directorAgentStarted = true;
  refreshDirectorAgentNow();
  renderDirectorPlan();
  window.setInterval(() => scheduleDirectorAgentRefresh(), 1500);
}

async function submitDirectorPlanInput() {
  const text = elements.directorPlanInput?.value || "";
  if (!directorAgentStarted || (!text.trim() && !directorPlan.stagedMedia.length) || directorPlanReadingFiles || directorPlan.pendingKind || planLibraryUi.busy) return;
  elements.directorPlanInput.value = "";
  if (!directorPlan.stagedMedia.length && await planLibraryUi.acceptTyped(text)) return;
  await sendDirectorPlanTurn({ freeText: text, useActiveAnswers: true });
}

async function bringLeftStoryToDirectorPlan() {
  const raw = String(elements.storySourceText?.value || "").trim();
  if (!raw || directorPlan.pendingKind) return;
  await sendDirectorPlanTurn({
    freeText: `我左侧已经写了下面这段初步想法，请保留我想保留的部分，梳理出策划单，然后只问我还欠缺的关键分叉：\n${raw.slice(0, Math.min(raw.length, DIRECTOR_PLAN_LIMITS.freeTextChars - 80))}`,
    useActiveAnswers: false
  });
}

async function requestDirectorPlanTopics({ direction = "", count, more = false } = {}) {
  const resolvedCount = count ?? DIRECTOR_PLAN_TOPICS_LIMITS.defaultCount;
  if (!directorAgentStarted || directorPlanReadingFiles || planLibraryUi.busy || directorPlan.pendingKind) return null;
  const workspaceEpoch = browserWorkspace.epoch;
  const creatorContext = directorPlanCreatorContext();
  const excludeTitles = directorPlan.allProposedTopicTitles();
  const payload = directorPlan.beginTopics({ direction, count: resolvedCount, excludeTitles }, creatorContext);
  if (!payload) return null;
  renderDirectorPlan();
  try {
    const response = await requestDirectorPlanEndpoint("/api/director-agent/plan/topics", payload);
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return null;
    directorPlan.finishTopics({
      topics: response.result.topics,
      styleBible: response.result.styleBible || null,
      librarySummary: response.result.librarySummary || null,
      usage: response.usage
    });
    renderDirectorPlan();
    void planHistoryUi.saveNow();
    return response.result.topics;
  } catch (error) {
    if (isAbortError(error)) directorPlan.cancelPending();
    else directorPlan.failTopics(error, error?.usage || null);
    renderDirectorPlan();
    return null;
  }
}

async function pickDirectorPlanTopic(messageId, topicId, { autoDraft = true } = {}) {
  if (directorPlanReadingFiles || planLibraryUi.busy || directorPlan.pendingKind) return null;
  const decision = directorPlan.prepareTopicPick(messageId, topicId, { autoDraft });
  if (!decision?.ok) return null;
  const { topic, action } = decision;
  renderDirectorPlan();
  void planHistoryUi.saveNow();
  if (autoDraft) {
    return requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  }
  if (action === "continue_existing_plan") {
    elements.directorPlanInput?.focus();
    return null;
  }
  return sendDirectorPlanTurn({
    freeText: `我对选题「${topic.title}」感兴趣，先按这个方向聊聊。开场、中段和结尾都还可以改，挑 1–2 个最影响戏眼和动作拉扯的关键分叉问我。`,
    useActiveAnswers: false
  });
}

async function sendDirectorPlanTurn(input, { autoDraftAfter = false } = {}) {
  if (directorPlanReadingFiles || planLibraryUi.busy) return null;
  const workspaceEpoch = browserWorkspace.epoch;
  const creatorContext = directorPlanCreatorContext();
  const payload = directorPlan.beginTurn(input, creatorContext);
  if (!payload) return null;
  renderDirectorPlan();
  try {
    const response = await requestDirectorPlanEndpoint("/api/director-agent/plan/turn", payload);
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return null;
    planLibraryUi.receive(response.result.planTurn.libraryOffers);
    directorPlan.finishTurn({ planTurn: response.result.planTurn, usage: response.usage });
    renderDirectorPlan();
    void planHistoryUi.saveNow();
    if (autoDraftAfter) {
      return await requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
    }
    return response.result.planTurn;
  } catch (error) {
    if (isAbortError(error)) directorPlan.cancelPending();
    else directorPlan.failTurn(error, error?.usage || null);
    renderDirectorPlan();
    return null;
  }
}

async function requestDirectorPlanDraftNow({ draftFormat = "sceneScript", revisionInstruction = "" } = {}) {
  if (directorPlanReadingFiles || planLibraryUi.busy) return null;
  const workspaceEpoch = browserWorkspace.epoch;
  const creatorContext = directorPlanCreatorContext();
  const payload = directorPlan.beginDraft({ draftFormat, revisionInstruction }, creatorContext);
  if (!payload) return null;
  renderDirectorPlan({ forceDraftRender: directorPlan.viewMode === "draft" });
  try {
    const response = await requestDirectorPlanEndpoint("/api/director-agent/plan/draft", payload);
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return null;
    directorPlan.finishDraft({ draft: response.result.draft, usage: response.usage });
    renderDirectorPlan({ forceDraftRender: true });
    void planHistoryUi.saveNow();
    return response.result.draft;
  } catch (error) {
    if (isAbortError(error)) directorPlan.cancelPending();
    else directorPlan.failDraft(error, error?.usage || null);
    renderDirectorPlan({ forceDraftRender: directorPlan.viewMode === "draft" });
    return null;
  }
}

async function extractDirectorPlanEngineFromMedia(media) {
  if (!media || directorPlanReadingFiles || directorPlan.pendingKind || !directorAgentStarted) return null;
  const status = elements.directorPlanMediaStatus;
  directorPlanReadingFiles = true;
  if (status) status.textContent = `正在从「${media.name || media.label || "参考视频"}」深度脱皮提炼故事引擎…`;
  renderDirectorPlan();
  try {
    const cleanMedia = {
      id: media.id,
      kind: media.kind,
      label: media.label || "视频 1",
      name: media.name || "",
      ...(media.durationSeconds ? { durationSeconds: media.durationSeconds } : {}),
      ...(media.dataUrl ? { dataUrl: media.dataUrl } : {}),
      ...(media.thumbnailDataUrl ? { thumbnailDataUrl: media.thumbnailDataUrl } : {}),
      ...(Array.isArray(media.frames) && media.frames.length ? { frames: media.frames } : {})
    };
    const response = await requestDirectorPlanEndpoint("/api/director-agent/plan/engines/extract", {
      sourceTitle: media.name || media.label || "",
      media: [cleanMedia]
    });
    if (status) status.textContent = `已提炼故事引擎「${response.result.engine.engineName}」，请在资料库核对保存。`;
    planLibraryUi.openEngineDraft(response.result.engine);
    return response.result.engine;
  } catch (error) {
    if (status) status.textContent = isAbortError(error) ? "已取消提炼故事引擎。" : `提炼故事引擎失败 · ${error.message}`;
    return null;
  } finally {
    directorPlanReadingFiles = false;
    renderDirectorPlan();
  }
}

function storyPlannerMediaProvider() {
  const setting = effectiveStageSetting("storyPlanner");
  if (
    setting.provider === "DirectorV7"
    && setting.model === "qwen4-director-v7-gemini4-hybrid"
    && (state.providers?.Gemini?.configured !== false)
  ) {
    return "Gemini";
  }
  return setting.provider;
}

async function extractDirectorPlanEngineFromFile(file) {
  const provider = storyPlannerMediaProvider();
  const kind = classifyDirectorPlanMediaFile(file);
  if (kind !== "video") throw new Error("请选择 MP4、WebM 或 MOV 参考视频文件。");
  const prepared = await prepareDirectorPlanMediaFile(file, { id: "vid-engine-extract", label: "视频 1", kind: "video" }, provider);
  const cleanMedia = {
    id: prepared.id,
    kind: prepared.kind,
    label: prepared.label,
    name: prepared.name || file.name || "",
    ...(prepared.durationSeconds ? { durationSeconds: prepared.durationSeconds } : {}),
    ...(prepared.thumbnailDataUrl ? { thumbnailDataUrl: prepared.thumbnailDataUrl } : {}),
    ...(Array.isArray(prepared.frames) && prepared.frames.length ? { frames: prepared.frames } : {})
  };
  const payload = withModelOverrides({
    series: planLibraryUi.series,
    sourceTitle: prepared.name || file.name || "",
    media: [cleanMedia]
  });
  const options = await directorPlanRequestOptions(
    payload,
    provider,
    (id) => (id === prepared.id ? prepared : null),
    null
  );
  const response = await fetch("/api/director-agent/plan/engines/extract", { method: "POST", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    throw createApiRequestError(data, response.status, `提炼失败（${response.status}）`);
  }
  return data.result.engine;
}

// 与导演助手同规格：不走 api()，避免把规划对话/成稿的用量混进生产步骤的合计。
async function requestDirectorPlanEndpoint(route, body) {
  const workspaceEpoch = browserWorkspace.epoch;
  const libraryControl = planLibraryUi.libraryControl;
  const payload = withModelOverrides({
    ...body,
    series: planLibraryUi.series,
    ...(libraryControl ? { libraryControl } : {})
  });
  const provider = storyPlannerMediaProvider();
  const abortController = new AbortController();
  directorPlanAbortController = abortController;
  try {
    for (let attempt = 0; ; attempt++) {
      const options = await directorPlanRequestOptions(payload, provider, id => directorPlan.findMediaById(id),
        state.mode === "demo" ? null : directorPlanVideoSession);
      assertWorkspaceCurrent(workspaceEpoch);
      if (abortController.signal.aborted) {
        throw Object.assign(new Error("请求已停止"), { name: "AbortError" });
      }
      const response = await fetch(route, { method: "POST", ...options, signal: abortController.signal });
      const data = await response.json().catch(() => ({}));
      assertWorkspaceCurrent(workspaceEpoch);
      if (response.ok && data.ok) return { result: data.result, usage: data.usage || null };
      if (!attempt && response.status === 409 && data.code === "STORY_PLANNER_VIDEO_REF_EXPIRED" && data.details?.length) {
        directorPlanVideoSession.forget(data.details);
        continue;
      }
      const error = createApiRequestError(data, response.status, `请求失败（${response.status}）`);
      error.usage = data.usage || null;
      throw error;
    }
  } finally {
    if (directorPlanAbortController === abortController) directorPlanAbortController = null;
  }
}

async function adoptDirectorPlanDraft({ autoStart = false } = {}) {
  const draft = directorPlan.draft;
  if (!draft) return false;
  const normalized = normalizeStoryText(draft.storyText || "");
  if (!normalized || storyTextLength(normalized) > STORY_SOURCE_TEXT_MAX_CHARS) return false;
  if (state.running) return false;
  let styleBible;
  try {
    styleBible = planLibraryUi.activeStyleBible;
  } catch (error) {
    showError(error.message);
    return false;
  }

  if (state.entryMode !== STORY_ENTRY_MODE) {
    if (state.production.runId) {
      const confirmed = window.confirm("采纳故事并切换到「从剧情开始」会清空当前页面的参考视频结果（服务端会删除当前 Run）。继续吗？");
      if (!confirmed || !await invalidateGlobalCharacterBoundary("已采纳故事规划成稿并切换入口，原来的生成结果已清空。")) {
        return false;
      }
    }
    state.entryMode = STORY_ENTRY_MODE;
  }

  const previousStoryMode = state.storyMode;
  const previousStoryText = elements.storySourceText.value;
  const previousStyleBible = state.storyDraftStyleBible;
  const previousManual = state.storyDraftStyleBibleManual;
  state.storyMode = STORY_MODE_FULL_TEXT;
  state.storyDraftStyleBible = styleBible;
  state.storyDraftStyleBibleManual = false;
  elements.storySourceText.value = normalized;
  const draftSeconds = Number(draft.estimatedSeconds);
  const currentTarget = state.storyDurationTarget !== STORY_DURATION_SOURCE ? Number(state.storyDurationTarget) : null;
  const currentWindow = currentTarget ? storyDurationWindow(currentTarget) : null;
  if (currentWindow && Number.isFinite(draftSeconds) && draftSeconds > 0
    && (draftSeconds < currentWindow.min || draftSeconds > currentWindow.max)) {
    state.storyDurationTarget = STORY_DURATION_SOURCE;
    if (elements.storyDurationTarget) elements.storyDurationTarget.value = STORY_DURATION_SOURCE;
  }
  applyEntryModeUi();
  if (await invalidateIfStorySourceChanged() === false) {
    state.storyMode = previousStoryMode;
    elements.storySourceText.value = previousStoryText;
    state.storyDraftStyleBible = previousStyleBible;
    state.storyDraftStyleBibleManual = previousManual;
    applyEntryModeUi();
    validateReady();
    return false;
  }

  let profileFilled = false;
  if (!String(elements.fixedCharacter.value || "").trim() && String(draft.suggestedFixedCharacter || "").trim()) {
    elements.fixedCharacter.value = String(draft.suggestedFixedCharacter).trim();
    profileFilled = true;
  }
  if (!String(elements.vertical.value || "").trim() && String(draft.suggestedVertical || "").trim()) {
    elements.vertical.value = String(draft.suggestedVertical).trim();
    profileFilled = true;
  }
  if (profileFilled) {
    saveProfile();
    if (state.production.runId && await handleProfileInput() === false) return false;
  }
  validateReady();

  if (storyboardCanvas || !elements.storyPage.classList.contains("hidden")) {
    backToMainResults();
  }
  void planLibraryUi.recordMemeUsage(draft.title || "", draft.libraryRefs || []);
  void planHistoryUi.markAdopted({ runId: state.production.runId || "", storyText: normalized });
  setDirectorAgentOpen(false);
  if (autoStart) {
    return runStoryEntryWorkflow();
  }
  return true;
}

function directorAgentQuick(kind) {
  if (!directorAgentStarted) return;
  const progress = directorAgentProgressNow();
  if (kind === "next") directorAgent.showNext(progress);
  else directorAgent.showStatus(progress);
  renderDirectorAgent(progress);
}

function directorAgentChoose(key) {
  if (!directorAgentStarted) return;
  const progress = directorAgentProgressNow();
  directorAgent.showChoice(key, progress);
  renderDirectorAgent(progress);
}

async function submitDirectorAgentInput() {
  const text = elements.directorAgentInput.value;
  // 页面还没恢复完（模型设置还没读到）时不发：那时的进度说明是错的。
  if (!directorAgentStarted || !text.trim() || directorAgent.pendingTurn) return;
  elements.directorAgentInput.value = "";
  await sendDirectorAgentMessage(text);
}

// 用户打的字交给模型理解。只在用户发消息时调用模型；打开页面、步骤完成都不调用。
async function sendDirectorAgentMessage(text) {
  const workspaceEpoch = browserWorkspace.epoch;
  const payload = directorAgent.beginTurn(text, directorAgentProgressNow());
  if (!payload) return;
  renderDirectorAgent();
  try {
    const response = await requestDirectorAgentTurn(payload);
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    directorAgent.finishTurn({ turn: response.result.turn, usage: response.usage }, directorAgentProgressNow());
  } catch (error) {
    if (isAbortError(error)) directorAgent.cancelTurn();
    else directorAgent.failTurn(error, error?.usage || null);
  }
  renderDirectorAgent();
}

// 不走 api()：api() 会把用量记进正在进行的那一步（例如一次体检或分镜），
// 一条对话的花费就混进了那一步的合计。这里单独请求，并把这条消息自己的用量带回来显示。
async function requestDirectorAgentTurn(body) {
  const workspaceEpoch = browserWorkspace.epoch;
  const abortController = new AbortController();
  directorAgentAbortController = abortController;
  try {
    const response = await fetch("/api/director-agent/turn", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(withModelOverrides(body)),
      signal: abortController.signal
    });
    const data = await response.json().catch(() => ({}));
    assertWorkspaceCurrent(workspaceEpoch);
    if (!response.ok || !data.ok) {
      const error = createApiRequestError(data, response.status, `请求失败（${response.status}）`);
      error.usage = data.usage || null;
      throw error;
    }
    return { result: data.result, usage: data.usage || null };
  } finally {
    if (directorAgentAbortController === abortController) directorAgentAbortController = null;
  }
}

function dismissDirectorAgentCard(messageId) {
  const message = directorAgent.card(messageId);
  if (message?.card.state !== "pending") return;
  directorAgent.markCard(messageId, "dismissed", "先不做。需要时点「下一步」。");
  renderDirectorAgent();
}

// 点「确认执行」：按现在的页面状态重新算一遍；动作已经不在清单里、或它依赖的东西变了，卡片作废。
async function confirmDirectorAgentCard(messageId) {
  if (!directorAgentStarted) return;
  const message = directorAgent.card(messageId);
  if (message?.card.state !== "pending") return;
  const progress = directorAgentProgressNow();
  const action = progress.actions.find((item) => item.key === message.card.key);
  if (!action || action.guard !== message.card.guard) {
    directorAgent.markCard(messageId, "void", action ? "进度或设置变了，这张卡作废了。" : "这一步现在不能做了，这张卡作废了。");
    directorAgent.showNext(progress);
    renderDirectorAgent(progress);
    return;
  }
  directorAgent.markCard(messageId, "executing", "正在执行…");
  renderDirectorAgent(progress);
  let outcome;
  try {
    outcome = executeDirectorAgentAction(action, message.card);
  } catch (error) {
    outcome = { started: false, text: `没有开始：${error?.message || "未知原因"}` };
  }
  directorAgent.markCard(messageId, outcome.started ? "done" : "failed", outcome.text);
  refreshDirectorAgentNow();
}

// 执行器：调页面上原有按钮背后的同一个函数。长任务不 await（AI 导演要跑完整条流水线才返回），
// 调用后马上看对应的「正在运行」标记：函数如果什么都没做就直接返回，如实说「没有开始」并引用页面提示。
function executeDirectorAgentAction(action, card = {}) {
  const [variantId, second] = action.params;
  const run = (promise) => {
    Promise.resolve(promise).catch(() => {});
  };
  const started = (text) => ({ started: true, text });
  const notStarted = (element) => ({
    started: false,
    text: `没有开始${element?.textContent?.trim() ? `：${element.textContent.trim()}` : "。"}`
  });
  switch (action.id) {
    case "startPipeline":
      run(runWorkflow());
      return state.running ? started("已开始，进度会同步显示在这里和页面上。") : notStarted(elements.error);
    case "regenerateCandidates":
      if (!elements.storyPage.classList.contains("hidden")) backToMainResults();
      run(regenerateThemeVariants());
      return state.variantsRegenerating ? started("已开始换一批故事候选。") : notStarted(elements.error);
    case "chooseCandidate":
      navigateToStory(variantId);
      return state.storyPrecheckRunning || state.storyRunning || state.fullStories[variantId]
        ? started("已打开分场页并开始展开。")
        : notStarted(elements.storyStatus);
    case "openStoryPage":
      showDirectorAgentStoryPage(variantId);
      return started("已打开分场页。");
    case "generateFullStory":
      showDirectorAgentStoryPage(variantId);
      run(startFullStory());
      return state.storyPrecheckRunning || state.storyRunning ? started("已开始。") : notStarted(elements.storyStatus);
    case "generateStoryboard":
      showDirectorAgentStoryPage(variantId);
      run(generateAnimationPlan({ force: false }));
      return state.animationRunning ? started("已开始生成分镜。") : notStarted(elements.animationStatus);
    case "openCharacterImages":
      showDirectorAgentStoryPage(variantId);
      state.characterImageGeneration.selectedIndex = Number(second) || 0;
      openCharacterImageGenerator();
      return state.characterImageGeneration.open
        ? started("已打开出图弹窗：选好张数后点生成；挑一张满意的点「设为人物参考图」。")
        : notStarted(elements.animationStatus);
    case "openShotVideo":
      if (!onCanvasRoute(variantId)) showDirectorAgentStoryPage(variantId);
      run(openShotVideoGenerator(second));
      return state.shotVideoGeneration.open
        ? started("已定位到这一镜，可在画布下方确认提示词并生成。")
        : notStarted(elements.animationStatus);
    case "editStory":
    case "editStoryboard":
    case "editShotPrompt":
      return startOneSentenceEdit(action, card.instruction);
    default:
      return { started: false, text: "没有开始：不认识的动作。" };
  }
}

// 只跳到分场页、不自动生成（navigateToStory 会在没有剧情时自动展开，那是「选这个故事」的行为）。
function showDirectorAgentStoryPage(variantId) {
  const path = `/story/${encodeURIComponent(variantId)}`;
  if (location.pathname === path && String(state.selectedVariantId) === String(variantId)
    && !elements.storyPage.classList.contains("hidden")) return;
  state.selectedVariantId = variantId;
  history.pushState({ storyVariantId: variantId }, "", path);
  renderStoryPage({ autoGenerate: false });
}

// ---- 一句话修改（2026-10-11，导演 Agent 第三期）----
// 只在导演助手里说：卡片带用户的原话，确认后另起一次调用按原话写修改稿，修改稿显示在被改的东西所在的位置
// （剧情与分镜在分场页上，单镜提示词在那一镜的视频弹窗里）。采纳由服务端拿当前版本重新应用同一组修改、
// 核对结果摘要后签发，页面随后从服务端读回 Run。设计见 docs/one-sentence-edit-2026-10-11.md。

function oneSentenceEditPending() {
  return oneSentenceEdit?.status === "ready" && oneSentenceEdit.result?.decision === "edit" ? oneSentenceEdit : null;
}

function oneSentenceEditArtifactIdFor(target, variantId, shotId) {
  if (target === "story") return `fullStory:${variantId}`;
  if (target === "storyboard") return animationPlanArtifactId(variantId);
  return storyboardPromptArtifactId(variantId, shotId);
}

function recordOneSentenceEditEvent(entry, type, extra = {}) {
  const storySlot = Boolean(entry.storySlot);
  oneSentenceEditEvent = {
    id: `one-sentence-edit-event-${++oneSentenceEditSequence}`,
    type,
    target: entry.target,
    shotId: entry.shotId || "",
    storySlot,
    where: oneSentenceEditWhere(entry.target, entry.shotId, { storySlot }),
    ...extra
  };
}

// 参考视频 Run 改剧情或分镜时，服务端要用固定角色设定核对角色边界的签名；剧情 Run 用开 Run 时那一份。
function oneSentenceEditProfileField(target) {
  return !isStoryEntryMode() && target !== "shotPrompt" ? { creatorProfile: profile() } : {};
}

function startOneSentenceEdit(action, instruction) {
  const target = directorAgentEditTarget(action.id);
  const [variantId, shotId = ""] = action.params;
  const text = String(instruction || "").trim();
  if (!target) return { started: false, text: "没有开始：不认识的修改。" };
  if (!text) return { started: false, text: "没有开始：卡片上没有你的原话。请在对话栏里再说一次要怎么改。" };
  if (oneSentenceEdit?.status === "writing" || oneSentenceEdit?.adopting || oneSentenceEditPending()) {
    return { started: false, text: "没有开始：上一份修改稿还没处理完。" };
  }
  const artifactId = oneSentenceEditArtifactIdFor(target, variantId, shotId);
  const current = state.production.artifacts?.[artifactId];
  if (current?.status !== "current" || !current.revision) return { started: false, text: "没有开始：要改的东西现在没有当前版本。" };
  if (target !== "shotPrompt" || !onCanvasRoute(variantId)) showDirectorAgentStoryPage(variantId);
  const storySlot = isStorySourceRun();
  oneSentenceEdit = {
    id: `one-sentence-edit-${++oneSentenceEditSequence}`,
    status: "writing",
    storySlot,
    target,
    variantId: String(variantId),
    shotId: String(shotId),
    artifactId,
    runId: state.production.runId,
    baseRevision: current.revision,
    instruction: text,
    result: null,
    error: "",
    usage: null,
    adopting: false,
    adoptError: ""
  };
  if (target === "shotPrompt") void openShotVideoGenerator(shotId);
  renderOneSentenceEditHosts();
  void requestOneSentenceEditDraft(oneSentenceEdit);
  return { started: true, text: `已开始按你的话写修改稿，写好后显示在${oneSentenceEditWhere(target, shotId, { storySlot })}。` };
}

// 不走 api()：api() 会把用量记进正在进行的那一步，修改稿的花费单独显示在修改稿上。
async function requestOneSentenceEditDraft(entry) {
  const workspaceEpoch = browserWorkspace.epoch;
  const body = withModelOverrides({
    projectId: state.production.projectId,
    runId: state.production.runId,
    target: entry.target,
    variantId: entry.variantId,
    ...(entry.target === "shotPrompt" ? { shotId: entry.shotId } : {}),
    baseRevision: entry.baseRevision,
    instruction: entry.instruction,
    ...oneSentenceEditProfileField(entry.target)
  });
  try {
    const response = await fetch("/api/one-sentence-edit/draft", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!browserWorkspace.isCurrent(workspaceEpoch) || oneSentenceEdit !== entry) return;
    entry.usage = data.usage || null;
    if (data.usage) oneSentenceEditLastUsage = data.usage;
    if (!response.ok || !data.ok) throw createApiRequestError(data, response.status, `请求失败（${response.status}）`);
    entry.status = "ready";
    entry.result = data.result;
    if (data.result?.decision === "edit") {
      recordOneSentenceEditEvent(entry, "ready", { changes: (data.result.changes || []).length, patches: (data.result.patches || []).length });
    }
    else recordOneSentenceEditEvent(entry, "declined");
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch) || oneSentenceEdit !== entry) return;
    entry.status = "failed";
    entry.error = error?.message || "未知原因";
    recordOneSentenceEditEvent(entry, "failed", {
      error: entry.error,
      contentFiltered: error?.code === "MODEL_CONTENT_FILTERED" || error?.category === "content-filter"
    });
  }
  renderOneSentenceEditHosts();
  scheduleDirectorAgentRefresh();
}

function oneSentenceEditBaseCurrent(entry) {
  const current = state.production.artifacts?.[entry.artifactId];
  return state.production.runId === entry.runId && current?.status === "current" && current.revision === entry.baseRevision;
}

// 修改稿是针对当时那一版写的：那一版变了（重新生成、设为人物参考图、重新拆分……）就作废，
// 绝不把基于旧内容的修改盖到新版本上。换了 Run 时悄悄丢掉（对话栏会说「已经换成新的 Run」）。
function expireStaleOneSentenceEdit() {
  const entry = oneSentenceEdit;
  if (!entry || entry.adopting) return false;
  if (state.production.runId !== entry.runId) {
    oneSentenceEdit = null;
    renderOneSentenceEditHosts();
    return true;
  }
  if (!oneSentenceEditPending() || oneSentenceEditBaseCurrent(entry)) return false;
  oneSentenceEdit = null;
  recordOneSentenceEditEvent(entry, "expired");
  renderOneSentenceEditHosts();
  return true;
}

async function adoptOneSentenceEdit() {
  const entry = oneSentenceEditPending();
  if (!entry || entry.adopting) return;
  const workspaceEpoch = browserWorkspace.epoch;
  if (!oneSentenceEditBaseCurrent(entry)) {
    expireStaleOneSentenceEdit();
    scheduleDirectorAgentRefresh();
    return;
  }
  const savedPrompt = String(state.shotVideoPrompts?.[entry.artifactId]?.videoPrompt || "");
  const manualPromptEdited = entry.target === "shotPrompt" && state.shotVideoGeneration.open
    && state.shotVideoGeneration.shotId === entry.shotId
    && elements.shotVideoPromptPreview.value.trim() !== savedPrompt.trim();
  const confirmText = oneSentenceEditConfirmText(entry.result, { manualPromptEdited, storySlot: Boolean(entry.storySlot) });
  if (confirmText && !window.confirm(confirmText)) return;
  entry.adopting = true;
  entry.adoptError = "";
  renderOneSentenceEditHosts();
  scheduleDirectorAgentRefresh();
  try {
    const response = await fetch("/api/production/one-sentence-edit/adopt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectId: state.production.projectId,
        runId: state.production.runId,
        target: entry.target,
        variantId: entry.variantId,
        ...(entry.target === "shotPrompt" ? { shotId: entry.shotId } : {}),
        baseRevision: entry.baseRevision,
        patches: entry.result.patches,
        resultDigest: entry.result.resultDigest,
        ...oneSentenceEditProfileField(entry.target)
      })
    });
    const data = await response.json().catch(() => ({}));
    assertWorkspaceCurrent(workspaceEpoch);
    if (!response.ok || !data.ok) throw createApiRequestError(data, response.status, `请求失败（${response.status}）`);
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch) || oneSentenceEdit !== entry) return;
    entry.adopting = false;
    if (["ONE_SENTENCE_EDIT_BASE_CHANGED", "ONE_SENTENCE_EDIT_RESULT_MISMATCH"].includes(error?.code)) {
      oneSentenceEdit = null;
      recordOneSentenceEditEvent(entry, "expired");
    } else {
      entry.adoptError = error?.message || "未知原因";
    }
    renderOneSentenceEditHosts();
    scheduleDirectorAgentRefresh();
    return;
  }
  // 已经签发。从服务端读回 Run：新版本与被作废的下游都以服务端为准，不在页面上拼。
  oneSentenceEdit = null;
  recordOneSentenceEditEvent(entry, "adopted", { invalidation: entry.result.invalidation || null });
  try {
    await reloadActiveProductionRun(state.production, { preserveSelectedVariant: true });
    assertWorkspaceCurrent(workspaceEpoch);
    if (entry.target === "shotPrompt") {
      const adopted = state.shotVideoPrompts?.[entry.artifactId];
      if (adopted && state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === entry.shotId) {
        elements.shotVideoPromptPreview.value = adopted.videoPrompt;
        setShotVideoStatus("已采纳修改，提示词换成了新版本。这一镜已有的视频不会自动重做。", "ready");
      }
    } else if (!elements.storyPage.classList.contains("hidden")) {
      renderStoryPage({ autoGenerate: false });
    }
  } catch (error) {
    if (!browserWorkspace.isCurrent(workspaceEpoch)) return;
    showError(`修改已经签发，但页面没有读回新版本：${error?.message || "未知原因"}。请刷新页面。`);
  }
  renderOneSentenceEditHosts();
  scheduleDirectorAgentRefresh();
}

// 放弃：什么都不变。没改成或失败的那一份只是收起来（结果已经报过一次）。
function discardOneSentenceEdit() {
  const entry = oneSentenceEdit;
  if (!entry || entry.status === "writing" || entry.adopting) return;
  const pending = Boolean(oneSentenceEditPending());
  oneSentenceEdit = null;
  if (pending) recordOneSentenceEditEvent(entry, "discarded");
  renderOneSentenceEditHosts();
  scheduleDirectorAgentRefresh();
}

// 这一镜的提示词正在改、或修改稿等着决定：弹窗里不能生成视频、不能重写提示词。
function oneSentenceEditBlocksShot(shotId) {
  const entry = oneSentenceEdit;
  return Boolean(entry && entry.target === "shotPrompt" && entry.shotId === String(shotId)
    && (entry.status === "writing" || entry.adopting || oneSentenceEditPending()));
}

function renderOneSentenceEditHosts() {
  const entry = oneSentenceEdit;
  const hosts = [["story", elements.storyEditPreview], ["storyboard", elements.storyboardEditPreview], ["shotPrompt", elements.shotPromptEditPreview]];
  for (const [target, host] of hosts) {
    if (!host) continue;
    const visible = Boolean(entry && entry.target === target
      && String(state.selectedVariantId || "") === entry.variantId
      && (target !== "shotPrompt" || (state.shotVideoGeneration.open && state.shotVideoGeneration.shotId === entry.shotId)));
    host.innerHTML = visible ? renderOneSentenceEditPreview(entry) : "";
    host.classList.toggle("hidden", !visible);
  }
}

function bindOneSentenceEditEvents() {
  for (const host of [elements.storyEditPreview, elements.storyboardEditPreview, elements.shotPromptEditPreview]) {
    if (!host) continue;
    host.addEventListener("click", (event) => {
      const button = event.target.closest?.("[data-one-sentence-action]");
      if (!button || button.disabled) return;
      if (button.dataset.oneSentenceAction === "adopt") void adoptOneSentenceEdit();
      else if (button.dataset.oneSentenceAction === "discard") discardOneSentenceEdit();
    });
  }
}
