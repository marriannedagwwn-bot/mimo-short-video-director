import {rangeLabel} from "../public/shot-camera.js";
import { promptImageRoles } from "../public/shot-prompt-images.js";
import { hasFullStoryCharacterRegistry } from "../public/full-story-format.js";
import { STORYBOARD_PLAN_VERSION, SHOT_VIDEO_PROMPT_VERSION, storyboardShotCharacterNames } from "../public/storyboard-plan.js";
import { storyDurationWindow } from "../public/story-duration.js";
import { currentDurableTaskContext, durableTaskHeartbeat } from "./durable-task-context.js";
import { fullStoryCharacterFacts } from "./full-story-contract.js";
import { storyCharacterNames, fullStoryCharacterRegistryInput, mergeFullStoryCharacterRegistry, mockFullStoryCharacterRegistry } from "./full-story-character-registry.js";
import { fullStoryCharacterRegistryPrompt } from "./full-story-character-registry-prompt.js";
import { STORYBOARD_LOCKED_DIALOGUE_KEPT_CONTENT, SHOT_PROMPT_REVIEW_DIMENSIONS, isGoogleVideoPromptTarget, isMiniMaxH3PromptTarget, storyboardPrompt, storyboardPromptWithLockedDialogue, storyboardRetryPrompt, storyboardReviewRetryPrompt, storyboardSystem, shotPrompt, shotPromptRetryPrompt, shotPromptFinalReviewSystem, shotPromptFinalReviewPrompt, shotPromptFinalReviewRetryPrompt } from "./storyboard-prompts.js";
import { STORY_MODE_FULL_TEXT, normalizeStyleBibleAttachment } from "../public/story-entry.js";
import { ModelPipelineError } from "./model-errors.js";
import { storyboardReviewPrompt, validateStoryboardReview } from "./storyboard-review.js";
import { storyboardRevisionPrompt } from "./storyboard-revision-prompt.js";
import { applyEditorial, revisionSystem } from "./storyboard-editorial.js";
import { STORYBOARD_DIAGNOSTIC_CODES, ensureStoryboardDesign, ensureStoryboardPlan, storyboardDesignFromPlan } from "./storyboard-contract.js";
import { STORYBOARD_DESIGN_MODEL_SCHEMA_NAME, storyboardDesignModelSchema } from "./contracts/storyboard-design-model-schema.js";
import { storyboardReviewClaudeResponseSchema } from "./contracts/storyboard-review-claude-schema.js";
import { InputError, OutputContractError, ensureOutputContract, ensureFullStoryMatchesProfile, ensureCharacterReferenceMatchesBoundary,
  characterReferenceRestorableMissingTraits, characterReferenceMissingRequiredTraits, characterReferenceForbiddenHits, requiredTraitAcceptedWordings,
  normalizeBackgroundMusicMode, requireAnimationPlanAspectRatio, NO_BACKGROUND_MUSIC_SENTENCE } from "./validation.js";
import { normalizeCharacterArtStyle } from "../public/character-art-style.js";
import { isScriptVariant } from "../public/reference-rewrite.js";

const STORYBOARD_DESIGN_RESPONSE_SCHEMA = { name: STORYBOARD_DESIGN_MODEL_SCHEMA_NAME, schema: storyboardDesignModelSchema() };
// 审阅与终审复查共用：只有 Claude 客户端读 claudeResponseSchema，另外三家按参数名解构、不认识就忽略，
// 所以 MiMo 的审阅请求体逐字不变（2026-10-21）。重试话术也换成审阅自己的。
const STORYBOARD_REVIEW_CALL_OPTIONS = { claudeResponseSchema: storyboardReviewClaudeResponseSchema(), retryPromptFor: storyboardReviewRetryPrompt };

// storyEntry 只由服务端在剧情入口的 Run 上传入，用来按剧情入口的摘要验角色边界；
// 只有已签发的系列风格圣经才加入 projected；旧 Run 沿用原来的冻结输入。
export async function storyboardInput(workflow, input, telemetry = null, onStep = null, { storyEntry = null } = {}) {
  const visualGuardrails = workflow.assertGlobalCharacterBoundary(input, { storyEntry });
  const fullStory = ensureFullStoryMatchesProfile(ensureOutputContract(input.fullStory, "fullStory"), input.creatorProfile, input.creativeBrief, input.variant, visualGuardrails);
  let characterRegistry = fullStory.characterBible;
  if (!hasFullStoryCharacterRegistry(fullStory)) {
    // Old stories stay byte-for-byte unchanged. Only extract the missing cast
    // facts for this new Plan; never call Full Story generation or re-sign it.
    const registryInput = fullStoryCharacterRegistryInput(fullStory, input.creatorProfile);
    const settings = workflow.resolveStage("animationPlan", input);
    let response;
    if (workflow.hasLiveClient) {
      workflow.assertStageClient(settings, "分镜角色事实整理");
      response = await call(workflow, settings, "storyboardCharacterFacts", fullStoryCharacterRegistryPrompt(registryInput, settings), value => {
        mergeFullStoryCharacterRegistry(fullStory, value, registryInput);
        return value;
      }, { telemetry, onStep });
    } else response = mockFullStoryCharacterRegistry(registryInput);
    characterRegistry = mergeFullStoryCharacterRegistry(fullStory, response, registryInput).characterBible;
  }
  const styleBible = normalizeStyleBibleAttachment(storyEntry?.storySource?.styleBible);
  const projected = {
    fullStory: structuredClone(fullStory), characterRegistry: structuredClone(characterRegistry), characterSettings: fullStoryCharacterFacts(visualGuardrails),
    targetDurationSeconds: fullStory.targetDurationSeconds, durationWindow: storyDurationWindow(fullStory.targetDurationSeconds),
    targetAspectRatio: requireAnimationPlanAspectRatio(input.targetAspectRatio || "16:9"),
    visualStyle: String(input.creatorProfile?.vertical || ""), characterExpressionRules: String(input.characterExpressionRules || ""),
    backgroundMusicMode: normalizeBackgroundMusicMode(input.backgroundMusicEnabled),
    ...(styleBible ? { styleBible } : {}),
    // 角色画风只在填了时才进提示词参数，不填时整份 projected（和它序列化进的提示词）与之前逐字相同。
    ...(normalizeCharacterArtStyle(input.artStyle) ? { artStyle: normalizeCharacterArtStyle(input.artStyle) } : {})
  };
  if (!projected.durationWindow) throw new InputError("完整剧情时长不能作为新版分镜目标");
  return { projected, visualGuardrails };
}

// 允许第一次做错：预算固定 2 次 provider 调用，第二次仍被拦即 fail closed。**禁止第三次。**
// 依据是 AGENTS.md §2.12b ⑦ 与 docs/animation-storyboard-implementation-2026-09-21.md 的实测定论：
// 事前在提示词里定规矩没用（三次加码都没用），事后拿诊断打回去重做有用。
// 传输中断同样吃这 2 次预算——实测失败率约三分之一，其中一类是几秒就断、一个 token 都没烧。
const STORYBOARD_PROVIDER_CALL_BUDGET = 2;

// 走 coordinator 就拿不到 generateValidatedJson 那条路自带的 recorder：它挂在
// client.generateJson 的 onCompletion 上，而 coordinator 走 requestCompletion。
// 漏接的后果是**静默不写**，两次调用的原文全部丢失。scope 取值必须逐字等于 stage 名——
// writer map 按 scope 建、按 stage 查，对不上同样静默不写（AGENTS.md §三 侧车一节）。
function stageAttemptRecorder(workflow, stage) {
  const writer = workflow.stageModelOutputLogWriters?.get(stage) || null;
  return writer?.enabled ? (attempt) => writer.recordAttempt(attempt) : null;
}

/**
 * ModelPipelineError 只带最后一次的 diagnostics。两次都被拦时两次诊断都要在，
 * 否则用户只看得到第二次的错、以为第一次是对的。形状照 workflow.js 的
 * candidateReviewPipelineFailure，其余字段逐字照抄。
 */
function storyboardPipelineFailure(error, rejections = []) {
  const diagnostics = (Array.isArray(rejections) ? rejections : []).flatMap((rejection, index) => (
    (Array.isArray(rejection?.details) ? rejection.details : []).map((detail) => ({ ...detail, attempt: index + 1 }))
  ));
  if (!(error instanceof ModelPipelineError) || !diagnostics.length) return error;
  return new ModelPipelineError(error.message, {
    category: error.category, code: error.code, origin: error.origin, httpStatus: error.httpStatus,
    retryable: error.retryable, diagnostics, attempts: error.attempts, cause: error.cause
  });
}

async function call(workflow, settings, stage, prompt, validate, { systemPrompt = storyboardSystem, frames = [], telemetry = null, responseSchema = null, claudeResponseSchema = null, onStep = null, retryPromptFor = storyboardRetryPrompt } = {}) {
  await onStep?.(stage);
  const rejections = [];
  const record = stageAttemptRecorder(workflow, stage);
  // 实数调用次数由 observer 计数，**不能从「有没有被拦」反推**——传输失败时供应商确实
  // 被调用了两次而没有诊断，少报就等于把花掉的钱藏起来。
  let providerCalls = 0;
  try {
    return await workflow.modelCallCoordinator.runJson({
      client: settings.client, provider: settings.provider, stage,
      request: { prompt, systemPrompt, ...(frames.length ? { frames } : {}), model: settings.model, maxCompletionTokens: settings.maxCompletionTokens, requestTimeoutMs: settings.requestTimeoutMs,
        ...(settings.thinkingLevel ? { thinkingLevel: settings.thinkingLevel } : {}),
        ...(responseSchema ? { responseSchema } : {}), ...(claudeResponseSchema ? { claudeResponseSchema } : {}) },
      maxProviderCalls: STORYBOARD_PROVIDER_CALL_BUDGET,
      attemptObserver: async (attempt) => {
        providerCalls += 1;
        if (!record) return;
        try { await record(attempt); } catch { /* 观测是 fail-open 的，绝不改变本次成败或预算 */ }
      },
      retryPrompt: ({ originalPrompt, issue, error }) => {
        // 截断与「被校验拦下」是两种完全不同的失败。截断那一刻没有任何校验诊断，
        // 只认「有没有诊断」的分支会原样重发，第二次照样写超。
        if (String(issue?.code || error?.code || "") === "MODEL_OUTPUT_TRUNCATED") {
          return retryPromptFor({ originalPrompt, truncated: true });
        }
        const last = rejections[rejections.length - 1];
        // 没有结构化诊断时退回原提示词：只说「你错了」不说错在哪，第二次只会重复第一次。
        return last?.details?.length ? retryPromptFor({ originalPrompt, details: last.details }) : originalPrompt;
      },
      validate: (candidate) => {
        try { return validate(candidate); } catch (error) {
          if (error instanceof OutputContractError) {
            rejections.push({ message: error.message, details: Array.isArray(error.details) ? error.details : [] });
          }
          throw error;
        }
      }
    });
  } catch (error) {
    // The coordinator may wrap a provider's post-response conflict. Preserve
    // task lineage semantics by checking the frozen context outside that layer.
    await currentDurableTaskContext()?.assertFrozenContextCurrent();
    throw storyboardPipelineFailure(error, rejections);
  } finally {
    // 服务端拦过一次就必须说出来，成功失败都记。
    if (Array.isArray(telemetry)) {
      telemetry.push({ stage, providerCalls, rejections: rejections.map((row, index) => ({ ...row, attempt: index + 1 })) });
    }
  }
}

function characterReferenceRow(row, projected) {
  const bible = projected.characterRegistry;
  const primary = row.name === bible.protagonist.name;
  const known = primary ? bible.protagonist : bible.supportingCharacters.find(item => item.name === row.name);
  return { characterName: row.name, storyRole: primary ? "主角" : known?.storyRole || "", identity: known?.identity || "",
    appearancePrompt: row.appearance, consistencyTags: primary ? [...(known.traits || [])] : [...(known.personalityFacts || [])],
    forbiddenChanges: primary ? projected.characterSettings.forbiddenTraits.map(trait => trait.canonicalName) : [] };
}

// 签发用的角色参考，与下面的提前检查共用这一份拼装，两边不会各拼各的。
function storyboardCharacterReferences(design, projected, visualGuardrails) {
  const characterReferencePrompts = design.visualDesign.characters.map(row => characterReferenceRow(row, projected));
  // 剧情的 characterBible.protagonist.traits 从来没有「必须逐条镜像边界」的契约，所以
  // 直接拿它当 consistencyTags 会丢掉全局必需角色事实——实测《迷路的蒲公英》缺了 identity 类的
  // 「学生或村民身份」，5 次模型调用全部一次通过却在这里硬失败、¥1.37 作废。
  //
  // 与 AGENTS.md §2.8 给 /api/refine-character-reference 定的同一条既有策略：缺哪条就在
  // consistencyTags **尾部按签发顺序**补它的 exact canonicalName，冻结 appearancePrompt，
  // 不用同义词、不重排。判定与扫描共用 characterReferenceRestorableMissingTraits，不另建第二套。
  //
  // **补写只覆盖非 appearance scope**（由该 helper 过滤）：外观必需事实缺失意味着模型真把
  // 长相写错了，补个标签不会让图里长出猫耳，那一档必须继续硬失败。这条不对称是
  // 整个机制不沦为免检后门的唯一原因，由构造保证。
  //
  // 对每一行都调用即可：helper 在 characterName !== boundary.characterName 时恒返回 []，
  // 对配角是 no-op，不需要在这里再判断谁是固定角色。
  const boundaryRestores = [];
  for (const reference of characterReferencePrompts) {
    const restoredTraits = characterReferenceRestorableMissingTraits(reference, visualGuardrails);
    if (!restoredTraits.length) continue;
    reference.consistencyTags = [...reference.consistencyTags, ...restoredTraits];
    boundaryRestores.push({ characterName: reference.characterName, restoredTraits });
  }
  return { characterReferencePrompts, boundaryRestores };
}

// 签发时那条固定角色边界检查，提前到设计与修订之后跑（2026-10-24）。判定逐字不变：同一份拼装、
// 先补非外观事实、再用签发用的同一组函数比对，外观事实照旧不补。改的只是「什么时候发现」——
// 原来要等设计、审阅、修订、终审 4 次调用全部跑完才在签发时硬失败（run-702dbf0c：126k token、
// 约 15 分钟作废），现在第 1 次调用就报出来，并把可接受写法写进诊断，走这一步已有的那次重试。
//
// 只拼固定角色这一行：设计还没过角色覆盖检查时可能多出未登记的名字，给它拼行会在 known 上抛错。
export function fixedCharacterBoundaryErrors(design, projected, visualGuardrails) {
  const boundary = visualGuardrails?.fixedCharacterBoundary;
  const characters = design?.visualDesign?.characters || [];
  const index = characters.findIndex(row => row?.name === boundary?.characterName);
  if (!boundary || index < 0) return [];
  const bible = projected.characterRegistry;
  if (characters[index].name !== bible.protagonist.name && !bible.supportingCharacters.some(item => item.name === characters[index].name)) return [];
  const reference = characterReferenceRow(characters[index], projected);
  reference.consistencyTags.push(...characterReferenceRestorableMissingTraits(reference, visualGuardrails));
  const path = `/visualDesign/characters/${index}/appearance`;
  const traits = new Map((boundary.requiredTraits || []).map(trait => [trait.canonicalName, trait]));
  const errors = characterReferenceMissingRequiredTraits(reference, visualGuardrails).map(name => ({
    code: STORYBOARD_DIAGNOSTIC_CODES.FIXED_CHARACTER_TRAIT_MISSING, path,
    reason: `固定角色「${reference.characterName}」这一行（appearance，加上剧情角色表里的身份与特征）没有写出全局必需角色事实「${name}」。签发时逐字比对，同义改写算缺失；剧情那部分这里改不了，请在 appearance 里原样写出下列写法之一：${requiredTraitAcceptedWordings(traits.get(name)).join(" / ")}`
  }));
  const forbiddenHits = characterReferenceForbiddenHits(reference, visualGuardrails);
  if (forbiddenHits.length) errors.push({
    code: STORYBOARD_DIAGNOSTIC_CODES.FIXED_CHARACTER_FORBIDDEN_TRAIT, path,
    reason: `固定角色「${reference.characterName}」这一行（appearance，加上剧情角色表里的身份与特征）写进了全局角色边界禁止的特征：${forbiddenHits.join("、")}。请从 appearance 里去掉这些写法。`
  });
  return errors;
}

export async function createStoryboardPlan(workflow, input, { storyEntry = null } = {}) {
  // 每个阶段的实际调用次数与被拦诊断都记在这里，最后如实进 metadata。
  const calls = [];
  const stepMax = (hasFullStoryCharacterRegistry(input.fullStory) ? 0 : 1) + 4;
  let stepIndex = 0;
  // Heartbeats merge progress under the Run lock. Reset only this step's counts;
  // provider heartbeats retain the stage and all other existing progress fields.
  const onStep = (step) => durableTaskHeartbeat({ step, stepIndex: ++stepIndex, stepMax, streamedChars: 0, reasoningChars: 0 });
  const { projected, visualGuardrails } = await storyboardInput(workflow, input, calls, onStep, { storyEntry });
  // 粘贴完整故事的 Run：Full Story 的台词逐字来自用户原文，分镜设计与修订都不得改动。
  // 参考视频的 Run 选中剧本格式的主题变体时（2026-10-24）同理：台词逐字来自那篇剧本。
  const dialogueLocked = storyEntry?.storySource?.storyMode === STORY_MODE_FULL_TEXT || isScriptVariant(input.variant);
  const settings = workflow.resolveStage("animationPlan", input);
  const reviewSettings = resolveStoryboardEditorialStageSettings(workflow, input);
  let design, initialReview = null, finalReview = null, repairs = [], guidance = [];
  if (!workflow.hasLiveClient) {
    design = mockStoryboardDesign(projected);
    guidance = ["演示模式：未进行真实 AI 分镜审查或修订。"];
  } else {
    workflow.assertStageClient(settings, "自主分镜");
    workflow.assertStageClient(reviewSettings, "分镜审阅与修订");
    const boundaryErrors = (value) => fixedCharacterBoundaryErrors(value, projected, visualGuardrails);
    design = await call(workflow, settings, "storyboardDesign", (dialogueLocked ? storyboardPromptWithLockedDialogue : storyboardPrompt)(projected), value => ensureStoryboardDesign(value, projected, { extraErrors: boundaryErrors }), { telemetry: calls, responseSchema: STORYBOARD_DESIGN_RESPONSE_SCHEMA, onStep });
    initialReview = await call(workflow, reviewSettings, "storyboardReview", storyboardReviewPrompt({ input: projected, plan: design }), value => validateStoryboardReview(value, { input: projected, plan: design }), { telemetry: calls, onStep, ...STORYBOARD_REVIEW_CALL_OPTIONS });
    guidance.push(...initialReview.guidance);
    if (initialReview.items.length) {
      const context = { input: projected, plan: design, items: initialReview.items, keptContent: [
        "核心目标、关键选择、主要因果、角色身份关系与结局不变；保留已经成立的观看关系。",
        "保留片段时长、beat 结构、全片角色名单、说话人与来源；逐拍可补登同场已在构图中可见的角色，合理简写只给引导。",
        ...(dialogueLocked ? [STORYBOARD_LOCKED_DIALOGUE_KEPT_CONTENT] : []), ...initialReview.strengths
      ] };
      const merged = await call(workflow, reviewSettings, "storyboardRevision", storyboardRevisionPrompt(context), value => {
        const result = applyEditorial(value, context);
        // 诊断带 code + 指针，否则这一档的重试只能原样重发。判据逐字未改。
        if (result.errors.length) throw new OutputContractError(result.errors.join("；"), result.errors.map(reason => ({ code: "STORYBOARD_REVISION_INVALID", path: "/repairs", reason })));
        // 修订能改 visualDesign，改掉固定角色的必需写法也要在这一步拦下，走这一步自己那次重试。
        const boundary = boundaryErrors(result.result);
        if (boundary.length) throw new OutputContractError(`修订后的分镜未沿用全局角色边界：${boundary.map(entry => `${entry.path} ${entry.reason}`).join("；")}`, boundary);
        return result;
      }, { systemPrompt: revisionSystem, telemetry: calls, onStep });
      design = merged.result;
      repairs = merged.rows;
      guidance.push(...repairs.map(row => row.note));
      if (repairs.some(row => row.status === "applied")) {
        finalReview = await call(workflow, reviewSettings, "storyboardReviewFinal", storyboardReviewPrompt({ input: projected, plan: design }), value => validateStoryboardReview(value, { input: projected, plan: design }), { telemetry: calls, onStep, ...STORYBOARD_REVIEW_CALL_OPTIONS });
        guidance.push(...finalReview.guidance);
      }
    }
  }
  const { characterReferencePrompts, boundaryRestores } = storyboardCharacterReferences(design, projected, visualGuardrails);
  const plan = {
    promptSchemaVersion: STORYBOARD_PLAN_VERSION, selectedVariantId: projected.fullStory.selectedVariantId, title: projected.fullStory.title,
    productionStrategy: { format: "storyboard_video", targetAspectRatio: projected.targetAspectRatio, targetRuntimeSeconds: projected.targetDurationSeconds,
      backgroundMusicMode: projected.backgroundMusicMode, visualStyle: projected.visualStyle, characterExpressionRules: projected.characterExpressionRules,
      // 服务端按请求签发，模型写不到；空串表示这一份分镜没有指定画风。
      artStyle: projected.artStyle || "",
      sourceSceneIds: projected.fullStory.sceneScript.map(scene => scene.sceneId), characterNames: storyCharacterNames(projected.fullStory) },
    ...design, shotPlan: design.shotPlan.map((shot, i) => ({ shotId: `A${String(i + 1).padStart(2, "0")}`, ...shot })),
    characterReferencePrompts, characterRegistry: projected.characterRegistry,
    editorial: { initialReview, repairs, finalReview, guidance: [...guidance, ...((finalReview || initialReview)?.items || []).map(row => row.reportedProblem)] }
  };
  ensureStoryboardPlan(plan, projected);
  for (const reference of characterReferencePrompts) ensureCharacterReferenceMatchesBoundary(reference, visualGuardrails);
  const reviewDiffers = reviewSettings.provider !== settings.provider
    || reviewSettings.model !== settings.model
    || (reviewSettings.thinkingLevel || "") !== (settings.thinkingLevel || "");
  return { animationPlan: plan, metadata: { storyboard: {
    version: STORYBOARD_PLAN_VERSION, provider: settings.provider, model: settings.model,
    ...(reviewDiffers ? {
      reviewProvider: reviewSettings.provider,
      reviewModel: reviewSettings.model,
      ...(reviewSettings.thinkingLevel ? { reviewThinkingLevel: reviewSettings.thinkingLevel } : {})
    } : {}),
    // 服务端拦过一次就必须说出来，不能让用户以为模型一次就写对了。
    providerCalls: calls.reduce((total, row) => total + row.providerCalls, 0),
    calls,
    // 服务端改了模型输出同样必须说出来。放 metadata 而不是 Plan 里：§2.8 要求这类提示
    // 只用于展示、不进入 Artifact，而分镜这条路没有「浏览器写回前剥离」那一步——
    // Plan 由服务端一次构造并签发，放 metadata 才是由构造保证干净。
    boundaryRestores
  } } };
}

export function singleShotPromptInput(plan, shotId, target, styleBibleAttachment) {
  ensureStoryboardPlan(plan);
  const index = plan.shotPlan.findIndex(shot => shot.shotId === shotId);
  if (index < 0) throw new InputError("镜头不在当前分镜中");
  const design = storyboardDesignFromPlan(plan);
  const styleBible = normalizeStyleBibleAttachment(styleBibleAttachment);
  return {
    shot: design.shotPlan[index], previousShot: index > 0 ? design.shotPlan[index - 1] : null, nextShot: design.shotPlan[index + 1] || null,
    visualDesign: design.visualDesign,
    characterReferences: plan.characterReferencePrompts.map(({ characterName, storyRole, identity, appearancePrompt, consistencyTags, forbiddenChanges }) => ({ characterName, storyRole, identity, appearancePrompt, consistencyTags, forbiddenChanges })),
    targetAspectRatio: plan.productionStrategy.targetAspectRatio, visualStyle: plan.productionStrategy.visualStyle,
    characterExpressionRules: plan.productionStrategy.characterExpressionRules, backgroundMusicMode: plan.productionStrategy.backgroundMusicMode, target,
    ...(styleBible ? { styleBible } : {}),
    // 旧分镜没有画风，单镜提示词的输入与之前逐字相同。
    ...(normalizeCharacterArtStyle(plan.productionStrategy.artStyle) ? { artStyle: normalizeCharacterArtStyle(plan.productionStrategy.artStyle) } : {})
  };
}

// 写稿时写出来的素材编号都是猜的：附哪几张、编号是几，要到生成视频那一刻才由素材清单
// （buildReferenceManifestText）按本次实际附带的素材写定。只认编号写法，不认「图片」「视频」这类普通词。
const SHOT_PROMPT_REFERENCE_TOKEN = /@\s*(?:图片|视频|音频)\s*\d*|参考(?:图|视频|音频)\s*\d+|图片\s*\d+|<\s*(?:Subject|Picture|Video|Audio)\s*\d+\s*>/giu;

// 台词原话、画风、出镜角色名是同一份判据要求逐字写出的分镜内容，不是写稿猜的编号。它们本身含编号写法时
// （用户台词「快看图片 3！」），写进去被判素材编号、不写被判漏写，两条判据互相矛盾、永远过不了。
// 所以扫编号之前先把这类片段遮掉，只查其余文字。只遮本身含编号写法的片段：不含时扫描的文字与原来逐字相同。
// 长的先遮，免得短片段先占掉长片段的一部分；遮成 \u0000（不是空白、不是数字），前后文字拼不出新的编号。
function isBoundReferenceToken(token, { referenceVideoCount = 0, referenceAudioIndices = null, target = null } = {}) {
  const videoCount = Math.max(0, Math.floor(Number(referenceVideoCount) || 0));
  const audioSet = referenceAudioIndices instanceof Set ? referenceAudioIndices : new Set();
  if (!videoCount && !audioSet.size) return false;
  if (isGoogleVideoPromptTarget(target)) return false;
  const trimmed = String(token || "").trim();
  if (isMiniMaxH3PromptTarget(target)) {
    const vidMatch = /^<\s*Video\s+(\d+)\s*>$/iu.exec(trimmed);
    if (vidMatch) {
      const index = Number(vidMatch[1]);
      return Number.isInteger(index) && index >= 1 && index <= videoCount;
    }
    const audMatch = /^<\s*Audio\s+(\d+)\s*>$/iu.exec(trimmed);
    if (audMatch) {
      return audioSet.has(Number(audMatch[1]));
    }
    return false;
  }
  const vidMatch = /^(?:@\s*视频|参考视频)\s*(\d+)$/u.exec(trimmed);
  if (vidMatch) {
    const index = Number(vidMatch[1]);
    return Number.isInteger(index) && index >= 1 && index <= videoCount;
  }
  const audMatch = /^(?:@\s*音频|参考音频)\s*(\d+)$/u.exec(trimmed);
  if (audMatch) {
    return audioSet.has(Number(audMatch[1]));
  }
  return false;
}

function missingBoundVideoReferenceNumbers(videoPrompt, { referenceVideoCount = 0, target = null } = {}) {
  const count = Math.max(0, Math.floor(Number(referenceVideoCount) || 0));
  if (!count) return [];
  const text = String(videoPrompt || "");
  if (isGoogleVideoPromptTarget(target)) {
    return /参考视频/u.test(text) ? [] : [1];
  }
  const missing = [];
  for (let i = 1; i <= count; i += 1) {
    const referenced = isMiniMaxH3PromptTarget(target)
      ? new RegExp(`<\\s*Video\\s+${i}\\s*>`, "iu").test(text)
      : new RegExp(`(?:@\\s*视频|参考视频)\\s*${i}(?!\\d)`, "u").test(text);
    if (!referenced) missing.push(i);
  }
  return missing;
}

function missingBoundAudioReferenceNumbers(videoPrompt, { referenceAudios = [], target = null } = {}) {
  const audios = Array.isArray(referenceAudios) ? referenceAudios : [];
  if (!audios.length) return [];
  const text = String(videoPrompt || "");
  if (isGoogleVideoPromptTarget(target)) {
    return /参考音频/u.test(text) ? [] : [Number(audios[0]?.index) || 1];
  }
  const missing = [];
  for (const item of audios) {
    const idx = Number(item?.index) || 1;
    const referenced = isMiniMaxH3PromptTarget(target)
      ? new RegExp(`<\\s*Audio\\s+${idx}\\s*>`, "iu").test(text)
      : new RegExp(`(?:@\\s*音频|参考音频)\\s*${idx}(?!\\d)`, "u").test(text);
    if (!referenced && !missing.includes(idx)) missing.push(idx);
  }
  return missing;
}

function unboundReferenceTokens(videoPrompt, requiredFragments, { referenceVideoCount = 0, referenceAudioIndices = null, target = null } = {}) {
  const tokenLike = [...new Set(requiredFragments)].filter(fragment => fragment && fragment.match(SHOT_PROMPT_REFERENCE_TOKEN)).sort((a, b) => b.length - a.length);
  const scanned = tokenLike.reduce((text, fragment) => text.replaceAll(fragment, "\u0000"), videoPrompt);
  return [...new Set((scanned.match(SHOT_PROMPT_REFERENCE_TOKEN) || []).filter(token => !isBoundReferenceToken(token, { referenceVideoCount, referenceAudioIndices, target })))];
}

function formatH3Timecode(seconds = 0) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = String(Math.floor(safe / 60)).padStart(2, "0");
  const secs = (safe % 60).toFixed(3).padStart(6, "0");
  return `${mins}:${secs}`;
}

function miniMaxH3DialogueTagged(videoPrompt, lineText) {
  const matches = [...String(videoPrompt || "").matchAll(/<d>([\s\S]*?)<\/d>/gu)];
  return matches.some((match) => match[1].includes(lineText));
}

function miniMaxH3StructureValid(videoPrompt) {
  const text = String(videoPrompt || "");
  const iDesc = text.search(/(?:^|\n)integrated_multimodal_description:/u);
  const iSound = text.search(/\n\s*\n?\s*overall_soundscape:/u);
  const iMusic = text.search(/\n\s*\n?\s*non_diegetic_music:/u);
  if (iDesc < 0 || iSound <= iDesc || iMusic <= iSound) return false;
  const descSlice = text.slice(iDesc, iSound);
  return /\[Shot 1\]/u.test(descSlice);
}

/**
 * 单镜视频提示词的判据，按先后顺序列出全部问题。
 * 生成（createSingleShotPrompt，2026-10-12 起一次报出全部）与一句话修改（2026-10-11）共用这一份，
 * 两边不会各说各话；一句话修改改之前的那道检查只报第一条。2026-10-12 新加的两条
 * （出镜角色名、素材编号）排在原有四条之后，已经不合格的旧提示词报出的第一条诊断不变。
 * value 是 { videoPrompt }；projected 来自 singleShotPromptInput。
 */
export function shotVideoPromptViolations(value, projected, { referenceVideoCount = 0, referenceAudios = [] } = {}) {
  const issue = (code, reason) => ({ code, path: "/videoPrompt", reason });
  if (!value || Object.keys(value).join(",") !== "videoPrompt" || typeof value.videoPrompt !== "string" || !value.videoPrompt.trim()) {
    return [issue("SHOT_PROMPT_STRUCTURE_INVALID", "单镜提示词结构无效：只允许一个非空字符串键 videoPrompt")];
  }
  const h3Target = isMiniMaxH3PromptTarget(projected?.target);
  const boundAudios = Array.isArray(referenceAudios) ? referenceAudios : [];
  const referenceAudioIndices = new Set(boundAudios.map((a, idx) => Number(a?.index) || (idx + 1)));
  const issues = [];
  const dialogueLines = [];
  for (const beat of projected.shot.beats) {
    for (const line of beat.dialogue) {
      const replacedBy = boundAudios.find(a =>
        a?.replacesDialogue?.speaker === line.speaker && a?.replacesDialogue?.text === line.text
      );
      if (replacedBy) {
        const idx = Number(replacedBy.index) || 1;
        const stillQuoted = value.videoPrompt.includes(`“${line.text}”`)
          || value.videoPrompt.includes(`"${line.text}"`)
          || miniMaxH3DialogueTagged(value.videoPrompt, line.text);
        if (stillQuoted) {
          const audioLabel = h3Target ? `<Audio ${idx}>` : `参考音频${idx}（或 @音频${idx}）`;
          issues.push(issue(
            "SHOT_PROMPT_REPLACED_DIALOGUE_CONFLICT",
            `角色「${line.speaker}」的原台词「${line.text}」已指定由 ${audioLabel} 接管发声，提示词不得再将该句写进朗读引号或 <d> 标签（避免视频模型在参考音频上叠配冲突的 TTS 人声）`
          ));
        }
        continue;
      }
      dialogueLines.push(line.text);
      if (!value.videoPrompt.includes(line.text)) issues.push(issue("SHOT_PROMPT_DIALOGUE_MISSING", `单镜提示词未逐字保留对白：${line.text}`));
    }
  }
  if (projected.backgroundMusicMode === "none") {
    if (h3Target) {
      if (!/(?:^|\n)non_diegetic_music:\s*N\/A\s*$/u.test(value.videoPrompt)) {
        issues.push(issue("SHOT_PROMPT_BACKGROUND_MUSIC_SENTENCE", "MiniMax H3 关闭背景音乐时，单镜提示词末尾必须只写：non_diegetic_music: N/A"));
      }
    } else if (!value.videoPrompt.endsWith(NO_BACKGROUND_MUSIC_SENTENCE)) {
      issues.push(issue("SHOT_PROMPT_BACKGROUND_MUSIC_SENTENCE", `关闭背景音乐时，单镜提示词必须以这句话逐字收尾：${NO_BACKGROUND_MUSIC_SENTENCE}`));
    }
  }
  // 画风只在分镜签发了它时校验：每个镜头都要逐字写出同一个画风，否则没有角色参考图约束的
  // 空镜和场景会自己挑风格，和角色对不上。
  if (projected.artStyle && !value.videoPrompt.includes(projected.artStyle)) issues.push(issue("SHOT_PROMPT_ART_STYLE_MISSING", `单镜提示词必须逐字写出分镜的画风：${projected.artStyle}`));
  // 出镜角色名必须原样写出：生成视频时按同一组名字挑角色参考图，素材清单再用这个名字把图对到人。
  // 画外说话者不在 characters 里，不要求。名字是分镜里签发的事实，不是关键词表。
  const characterNames = storyboardShotCharacterNames(projected.shot);
  for (const name of characterNames) {
    if (!value.videoPrompt.includes(name)) issues.push(issue("SHOT_PROMPT_CHARACTER_NAME_MISSING", `单镜提示词没有写出出镜角色的登记名「${name}」：生成视频时素材清单按这个名字把角色参考图对应到角色，必须原样写出`));
  }
  const requiredVerbatim = [...dialogueLines, projected.artStyle || "", ...characterNames];
  const tokens = unboundReferenceTokens(value.videoPrompt, requiredVerbatim, {
    referenceVideoCount,
    referenceAudioIndices,
    target: projected?.target
  });
  if (tokens.length) {
    const allowedTokens = [];
    if (referenceVideoCount > 0 && !isGoogleVideoPromptTarget(projected?.target)) {
      allowedTokens.push(h3Target
        ? Array.from({ length: referenceVideoCount }, (_, i) => `<Video ${i + 1}>`).join("、")
        : Array.from({ length: referenceVideoCount }, (_, i) => `参考视频${i + 1}/@视频${i + 1}`).join("、"));
    }
    if (referenceAudioIndices.size > 0 && !isGoogleVideoPromptTarget(projected?.target)) {
      allowedTokens.push(h3Target
        ? [...referenceAudioIndices].map(i => `<Audio ${i}>`).join("、")
        : [...referenceAudioIndices].map(i => `参考音频${i}/@音频${i}`).join("、"));
    }
    const allowedHint = allowedTokens.length
      ? `（本镜仅允许引用已连线的 ${allowedTokens.join("，")}，其余图片或越界视频/音频编号一律禁写）`
      : "——附哪些参考素材、编号是几由生成视频时的素材清单决定，角色只用登记名称呼";
    issues.push(issue("SHOT_PROMPT_UNBOUND_REFERENCE_TOKEN", `单镜提示词不能写未绑定素材编号：${tokens.join("、")}${allowedHint}`));
  }
  if (referenceVideoCount > 0) {
    const missingVideos = missingBoundVideoReferenceNumbers(value.videoPrompt, { referenceVideoCount, target: projected?.target });
    if (missingVideos.length) {
      const labelHint = h3Target
        ? missingVideos.map(i => `<Video ${i}>`).join("、")
        : isGoogleVideoPromptTarget(projected?.target)
          ? "参考视频"
          : missingVideos.map(i => `参考视频${i}（或 @视频${i}）`).join("、");
      issues.push(issue(
        "SHOT_PROMPT_REFERENCE_VIDEO_UNREFERENCED",
        `本镜已连接参考视频，提示词正文必须明确写出并落实 ${labelHint} 的画面内容与出现位置（如电脑屏幕内清晰播放参考视频1中的画面），不得只泛写模糊画面而漏掉已连线的参考视频`
      ));
    }
  }
  if (boundAudios.length > 0) {
    const missingAudios = missingBoundAudioReferenceNumbers(value.videoPrompt, { referenceAudios: boundAudios, target: projected?.target });
    if (missingAudios.length) {
      const labelHint = h3Target
        ? missingAudios.map(i => `<Audio ${i}>`).join("、")
        : isGoogleVideoPromptTarget(projected?.target)
          ? "参考音频"
          : missingAudios.map(i => `参考音频${i}（或 @音频${i}）`).join("、");
      issues.push(issue(
        "SHOT_PROMPT_REFERENCE_AUDIO_UNREFERENCED",
        `本镜已连接参考音频，提示词正文必须在匹配的节拍处明确写出 ${labelHint} 的发声时机、归属或用途（如角色伴随 参考音频1 的旋律轻柔哼唱），不得漏掉已连线的参考音频`
      ));
    }
  }
  if (h3Target) {
    if (!miniMaxH3StructureValid(value.videoPrompt)) {
      issues.push(issue(
        "SHOT_PROMPT_H3_STRUCTURE_MISSING",
        "MiniMax H3 提示词必须按顺序包含三段标题 integrated_multimodal_description:（内含 [Shot 1]）、overall_soundscape:、non_diegetic_music:"
      ));
    }
    for (const text of dialogueLines) {
      if (value.videoPrompt.includes(text) && !miniMaxH3DialogueTagged(value.videoPrompt, text)) {
        issues.push(issue(
          "SHOT_PROMPT_H3_DIALOGUE_TAG_MISSING",
          `MiniMax H3 提示词里的对白必须放进 <d>[Language] ...</d> 标签中：${text}`
        ));
      }
    }
  }
  return issues;
}

function demoMiniMaxH3ShotVideoPrompt(projected) {
  const speakerIds = new Map();
  const speakerIdFor = (name) => {
    const key = String(name || "").trim() || "Speaker";
    if (!speakerIds.has(key)) speakerIds.set(key, `S${speakerIds.size + 1}`);
    return speakerIds.get(key);
  };
  const shotsText = projected.shot.beats.map((beat, index) => {
    const stylePrefix = index === 0
      ? `${projected.artStyle ? `Visual style: ${projected.artStyle}. ` : ""}Stable lighting with fixed light direction. `
      : `At ${formatH3Timecode(beat.startSeconds)}, the camera cuts to `;
    const shotHeader = `[Shot ${index + 1}] ${index === 0 ? stylePrefix : stylePrefix}`;
    const castClause = beat.characters.length
      ? `Subjects present: ${beat.characters.join(", ")}. `
      : "Empty scene without on-screen characters. ";
    const visualClause = `Location: ${beat.location || "scene"}. Composition: ${beat.framing || "medium shot"}, camera: ${beat.camera || "Static Shot"}. Action: ${beat.visibleAction || "holds steady"}. `;
    const dialogueClause = (beat.dialogue || []).map((line) => {
      const id = speakerIdFor(line.speaker);
      const lang = /[A-Za-z]/u.test(line.text) && !/[\u4e00-\u9fff]/u.test(line.text) ? "English" : "Chinese";
      if (line.source === "offscreen") {
        return `${line.speaker} (${id}) says in an off-screen voiceover: <d>[${lang}] ${line.text}</d> while on-screen characters keep their lips closed. `;
      }
      return `${line.speaker} (${id}) speaks in a clear natural voice: <d>[${lang}] ${line.text}</d> `;
    }).join("");
    return `${shotHeader}${castClause}${visualClause}${dialogueClause}`.trim();
  }).join(" ");
  const soundSummary = projected.shot.beats.map((beat) => beat.soundDesign).filter(Boolean).join("; ");
  const soundscape = `overall_soundscape: ${soundSummary ? `Ambient room tone and physical action sounds synced to the beats (${soundSummary}).` : "Natural indoor/outdoor room tone and light physical foley."}`;
  const music = projected.backgroundMusicMode === "none"
    ? "non_diegetic_music: N/A"
    : "non_diegetic_music: Subtle acoustic underscore at a moderate tempo supporting the scene pacing.";
  return `integrated_multimodal_description: ${shotsText}\n\n${soundscape}\n\n${music}`;
}

// 演示模式的单镜稿：沿用原来的逐 beat 一行（一句话修改的测试夹具依赖其中「固定机位」、每句台词、
// 画风各出现一次），每个 beat 补一句「画面里：……」写出出镜角色名。测试替身会把它当模型回复送回，
// 所以它必须天然过 shotVideoPromptViolations，生成后照样过一遍。
function demoShotVideoPrompt(projected) {
  if (isMiniMaxH3PromptTarget(projected?.target)) return demoMiniMaxH3ShotVideoPrompt(projected);
  return (projected.artStyle ? `画风：${projected.artStyle}。\n` : "")
    + projected.shot.beats.map(beat => `${beat.startSeconds}–${beat.endSeconds}秒：${beat.characters.length ? `画面里：${beat.characters.join("、")}。` : ""}${beat.framing} ${beat.camera} ${beat.visibleAction} ${beat.dialogue.map(line => `${line.speaker}：${line.text}`).join("；")} ${beat.soundDesign}`).join("\n")
    + (projected.backgroundMusicMode === "none" ? `\n${NO_BACKGROUND_MUSIC_SENTENCE}` : "");
}

function resolveStoryboardEditorialStageSettings(workflow, input) {
  const hasReviewOverride = Boolean(input?.modelOverrides?.storyboardEditorial || input?.modelSelection?.storyboardEditorial);
  const useReviewStage = workflow.hasExplicitStoryboardEditorialDefault !== false || hasReviewOverride;
  return workflow.resolveStage(useReviewStage ? "storyboardEditorial" : "animationPlan", input);
}

function resolveShotVideoPromptStageSettings(workflow, input) {
  const hasShotPromptOverride = Boolean(input?.modelOverrides?.shotVideoPrompt || input?.modelSelection?.shotVideoPrompt);
  const useShotPromptStage = workflow.hasExplicitShotVideoPromptDefault !== false || hasShotPromptOverride;
  return workflow.resolveStage(useShotPromptStage ? "shotVideoPrompt" : "animationPlan", input);
}

function resolveShotVideoPromptReviewStageSettings(workflow, input) {
  const hasReviewOverride = Boolean(input?.modelOverrides?.shotVideoPromptReview || input?.modelSelection?.shotVideoPromptReview);
  if (workflow.hasExplicitShotVideoPromptReviewDefault !== false || hasReviewOverride) {
    return workflow.resolveStage("shotVideoPromptReview", input);
  }
  return resolveShotVideoPromptStageSettings(workflow, input);
}

function shotPromptReferenceFrames(images = [], videos = [], audios = [], { allowAudioInline = false } = {}) {
  const imageFrames = images.map(({ role, name, dataUrl, cameraBeat }) => ({
    label: `${promptImageRoles[role]}${cameraBeat ? " · 专用于 " + rangeLabel(cameraBeat) : ""} · ${name}`,
    dataUrl
  }));
  const videoFrames = [];
  for (const [videoIndex, video] of (Array.isArray(videos) ? videos : []).entries()) {
    const frames = Array.isArray(video?.frames) ? video.frames : [];
    const durationPart = Number.isFinite(Number(video?.durationSeconds)) && Number(video.durationSeconds) > 0
      ? ` · 时长 ${Number(video.durationSeconds).toFixed(1)} 秒`
      : "";
    frames.forEach((frame, frameIndex) => {
      const ts = Number.isFinite(Number(frame?.timestampSeconds)) ? ` · ${Number(frame.timestampSeconds).toFixed(1)}s` : "";
      videoFrames.push({
        label: `参考视频 · 视频${videoIndex + 1}（${video.name || "参考视频"}${durationPart} · 关键帧 ${frameIndex + 1}/${frames.length}${ts}）`,
        dataUrl: frame.dataUrl
      });
    });
  }
  const audioFrames = [];
  if (allowAudioInline) {
    for (const [i, audio] of (Array.isArray(audios) ? audios : []).entries()) {
      if (!audio?.dataUrl) continue;
      const idx = Number(audio.index) || (i + 1);
      const durationPart = Number.isFinite(Number(audio.durationSeconds)) && Number(audio.durationSeconds) > 0
        ? ` · 时长 ${Number(audio.durationSeconds).toFixed(1)} 秒`
        : "";
      const notePart = audio.note ? ` · 说明：${audio.note}` : "";
      audioFrames.push({
        label: `参考音频 · 音频${idx}（${audio.name || `参考音频${idx}`}${durationPart}${notePart}）`,
        dataUrl: audio.dataUrl
      });
    }
  }
  return [...imageFrames, ...videoFrames, ...audioFrames];
}

function summarizePromptReferenceVideos(videos = []) {
  return (Array.isArray(videos) ? videos : []).map((video, index) => ({
    index: index + 1,
    name: String(video?.name || `参考视频${index + 1}`),
    durationSeconds: Number(video?.durationSeconds) || 0,
    frameCount: Array.isArray(video?.frames) ? video.frames.length : 0
  }));
}

function summarizePromptReferenceAudios(audios = [], { hasInlineAudio = false } = {}) {
  return (Array.isArray(audios) ? audios : []).map((audio, i) => {
    const index = Number(audio?.index) || (i + 1);
    return {
      index,
      name: String(audio?.name || `参考音频${index}`),
      durationSeconds: Number(audio?.durationSeconds) || 0,
      hasInlineAudio: Boolean(hasInlineAudio && audio?.dataUrl),
      ...(audio?.note ? { note: String(audio.note).trim() } : {}),
      ...(audio?.replacesDialogue?.speaker && audio?.replacesDialogue?.text
        ? { replacesDialogue: { speaker: String(audio.replacesDialogue.speaker), text: String(audio.replacesDialogue.text) } }
        : {})
    };
  });
}

function normalizeShotPromptReviewStatus(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "fixed" || raw === "已修" || raw === "modified") return "fixed";
  if (raw === "warning" || raw === "warn" || raw === "提醒" || raw === "警告") return "warning";
  return "pass";
}

function normalizeShotPromptReviewResult(candidate, projected, { referenceVideoCount = 0, referenceAudios = [] } = {}) {
  if (!candidate || typeof candidate !== "object") {
    throw new OutputContractError("单镜提示词终审返回必须是 JSON 对象", [{ code: "SHOT_PROMPT_REVIEW_INVALID", path: "", reason: "终审结果不是对象" }]);
  }
  const issues = shotVideoPromptViolations({ videoPrompt: candidate.videoPrompt }, projected, { referenceVideoCount, referenceAudios });
  const rawList = Array.isArray(candidate.auditChecklist) ? candidate.auditChecklist : [];
  const auditChecklist = rawList
    .filter(item => item && typeof item === "object")
    .map((item, index) => ({
      dimension: String(item.dimension || SHOT_PROMPT_REVIEW_DIMENSIONS[index] || `检查项 ${index + 1}`).trim(),
      status: normalizeShotPromptReviewStatus(item.status),
      detail: String(item.detail || "通过").trim() || "通过"
    }))
    .filter(item => item.dimension);
  if (!auditChecklist.length) {
    issues.push({ code: "SHOT_PROMPT_REVIEW_CHECKLIST_MISSING", path: "auditChecklist", reason: "终审结果缺少 auditChecklist 排雷清单" });
  }
  const connectionWarnings = [...new Set(
    (Array.isArray(candidate.connectionWarnings) ? candidate.connectionWarnings : [])
      .map(entry => String(entry || "").trim())
      .filter(Boolean)
  )];
  if (issues.length) throw new OutputContractError(issues.map(entry => entry.reason).join("；"), issues);
  return {
    videoPrompt: String(candidate.videoPrompt).trim(),
    auditChecklist,
    connectionWarnings
  };
}

function demoReviewSingleShotPrompt(projected, draftPrompt, images = []) {
  let videoPrompt = String(draftPrompt || "").trim();
  const connectionWarnings = [];
  const checklist = [];
  checklist.push({ dimension: SHOT_PROMPT_REVIEW_DIMENSIONS[0], status: "pass", detail: "通过" });

  const hasContinuity = images.some(image => image.role === "continuity");
  const transitionType = String(projected?.shot?.transitionIn?.type || "");
  if (hasContinuity && (transitionType === "cut" || transitionType === "start")) {
    const warn = "检测到本镜连接了上一镜尾帧，但分镜为硬切/新起场，建议确认是否需要断开尾帧再生成视频。";
    connectionWarnings.push(warn);
    checklist.push({ dimension: SHOT_PROMPT_REVIEW_DIMENSIONS[1], status: "warning", detail: warn });
  } else {
    checklist.push({ dimension: SHOT_PROMPT_REVIEW_DIMENSIONS[1], status: "pass", detail: "通过" });
  }

  let fixedText = false;
  if (/“啵”地浮现/u.test(videoPrompt)) {
    videoPrompt = videoPrompt.replace(/“啵”地浮现/gu, "轻快浮现");
    fixedText = true;
  }
  checklist.push({
    dimension: SHOT_PROMPT_REVIEW_DIMENSIONS[2],
    status: fixedText ? "fixed" : "pass",
    detail: fixedText ? "已移除气泡框前的带引号拟声词“啵”，防止画进对话框。" : "通过"
  });

  let fixedExpr = false;
  const negPattern = /不眯眼、不鼓腮帮子、不皱眉、不哭/gu;
  if (negPattern.test(videoPrompt)) {
    videoPrompt = videoPrompt.replace(negPattern, "眼睛睁得圆圆亮晶晶、眉毛高高舒展放松、嘴角柔和微扬、神情平和天真");
    fixedExpr = true;
  }
  checklist.push({
    dimension: SHOT_PROMPT_REVIEW_DIMENSIONS[3],
    status: fixedExpr ? "fixed" : "pass",
    detail: fixedExpr ? "已将负向表情禁用词改写为正向舒展表情词。" : "通过"
  });
  checklist.push({ dimension: SHOT_PROMPT_REVIEW_DIMENSIONS[4], status: "pass", detail: "通过" });
  checklist.push({ dimension: SHOT_PROMPT_REVIEW_DIMENSIONS[5], status: "pass", detail: "通过" });
  return { videoPrompt, auditChecklist: checklist, connectionWarnings };
}

export async function reviewSingleShotPrompt(workflow, input) {
  const { plan, shotId, planDigest, target } = input;
  const draftPrompt = String(input?.draftPrompt || "").trim();
  if (!draftPrompt) throw new InputError("请先填写或生成本镜提示词后再进行终审。");
  const projected = singleShotPromptInput(plan, shotId, target, input.styleBible);
  const settings = resolveShotVideoPromptReviewStageSettings(workflow, input);
  const images = input.referenceImages || [];
  const videos = input.referenceVideos || [];
  const audios = input.referenceAudios || [];
  const hasVisualReferences = images.length > 0 || videos.length > 0;
  const hasReferences = hasVisualReferences || audios.length > 0;
  if (hasVisualReferences && workflow.hasLiveClient && settings.provider === "DeepSeek") {
    throw new InputError("本镜连接了参考图或参考视频。请在模型设置中为「单镜提示词终审」选择支持图片输入的模型。");
  }
  const allowAudioInline = settings.provider === "Gemini";
  const frames = shotPromptReferenceFrames(images, videos, audios, { allowAudioInline });
  const referenceRoles = images.map(image => image.role);
  const referenceLabels = frames.map(frame => frame.label);
  const referenceVideos = summarizePromptReferenceVideos(videos);
  const referenceAudios = summarizePromptReferenceAudios(audios, { hasInlineAudio: allowAudioInline });
  let reviewed;
  if (!workflow.hasLiveClient) {
    reviewed = normalizeShotPromptReviewResult(demoReviewSingleShotPrompt(projected, draftPrompt, images), projected, { referenceVideoCount: videos.length, referenceAudios });
  } else {
    workflow.assertStageClient(settings, "单镜提示词终审");
    reviewed = await call(
      workflow,
      settings,
      "shotVideoPrompt",
      shotPromptFinalReviewPrompt(projected, draftPrompt, { referenceRoles, referenceLabels, referenceVideos, referenceAudios }),
      value => normalizeShotPromptReviewResult(value, projected, { referenceVideoCount: videos.length, referenceAudios }),
      {
        systemPrompt: shotPromptFinalReviewSystem,
        frames,
        retryPromptFor: shotPromptFinalReviewRetryPrompt
      }
    );
  }
  const reviewer = {
    provider: settings.provider,
    model: settings.model,
    ...(settings.thinkingLevel ? { thinkingLevel: settings.thinkingLevel } : {})
  };
  const fixedCount = reviewed.auditChecklist.filter(item => item.status === "fixed").length;
  const warningCount = reviewed.auditChecklist.filter(item => item.status === "warning").length + reviewed.connectionWarnings.length;
  return {
    shotId,
    planDigest,
    target: structuredClone(target),
    reviewer,
    ...(hasReferences && input.referenceImagesDigest ? { referenceImagesDigest: input.referenceImagesDigest } : {}),
    initialVideoPrompt: draftPrompt,
    videoPrompt: reviewed.videoPrompt,
    finalReview: {
      applied: true,
      checklist: reviewed.auditChecklist,
      connectionWarnings: reviewed.connectionWarnings,
      fixedCount,
      warningCount,
      reviewer
    }
  };
}

export async function createSingleShotPrompt(workflow, input) {
  const { plan, shotId, planDigest, target } = input;
  const projected = singleShotPromptInput(plan, shotId, target, input.styleBible);
  const settings = resolveShotVideoPromptStageSettings(workflow, input);
  const images = input.referenceImages || [];
  const videos = input.referenceVideos || [];
  const audios = input.referenceAudios || [];
  const hasVisualReferences = images.length > 0 || videos.length > 0;
  const hasReferences = hasVisualReferences || audios.length > 0;
  if (hasVisualReferences && (!workflow.hasLiveClient || settings.provider === "DeepSeek")) {
    throw new InputError("本镜连接了参考图或参考视频。请在模型设置中为「单镜视频提示词」选择支持图片输入的写稿模型。");
  }
  if (audios.length > 0 && !workflow.hasLiveClient) {
    throw new InputError("本镜连接了参考音频。请在真实模型模式下为「单镜视频提示词」生成提示词。");
  }
  const timedViews = images.filter(i=>i.role==="view" && i.cameraBeat).map(i=>i.cameraBeat);
  const allowAudioInline = settings.provider === "Gemini";
  const frames = shotPromptReferenceFrames(images, videos, audios, { allowAudioInline });
  const referenceVideos = summarizePromptReferenceVideos(videos);
  const referenceAudios = summarizePromptReferenceAudios(audios, { hasInlineAudio: allowAudioInline });
  let result;
  if (!workflow.hasLiveClient) {
    result = { videoPrompt: demoShotVideoPrompt(projected) };
    const [demoIssue] = shotVideoPromptViolations(result, projected, { referenceVideoCount: videos.length, referenceAudios });
    if (demoIssue) throw new Error(`演示模式的单镜提示词没有通过校验：${demoIssue.reason}`);
  } else {
    workflow.assertStageClient(settings, "单镜视频提示词");
    result = await call(workflow, settings, "shotVideoPrompt", shotPrompt(projected, { referenceRoles: images.map(image => image.role), timedViews, referenceVideos, referenceAudios }), value => {
      // 一次报出全部问题（2026-10-12 起）：两次调用的预算里，第二次要能把漏写的台词、角色名一并补齐，
      // 只报第一条时第二次可能补了这条又漏那条。判据写在 shotVideoPromptViolations，一句话修改共用。
      const issues = shotVideoPromptViolations(value, projected, { referenceVideoCount: videos.length, referenceAudios });
      if (issues.length) throw new OutputContractError(issues.map(entry => entry.reason).join("；"), issues);
      return value;
    }, { frames, retryPromptFor: shotPromptRetryPrompt,
      ...(images.some(image => image.role === "view") ? {
        systemPrompt: timedViews.length ? storyboardSystem+"\n按每张取景图标明的时间段独立写出该段的机位、可见陈设与建筑边界。切换到下一段时换用它自己的机位；无对应图时遵照分镜。" : storyboardSystem + "\n用户选定的取景图决定开场与主要动作的机位。各段沿图中同一视线拍摄，可按切点取近。分镜中的表演、动作与台词仍须保留。"
      } : {}) });
  }
  let finalVideoPrompt = result.videoPrompt;
  let initialVideoPrompt = null;
  let finalReview = null;
  if (input.enableFinalReview === true) {
    const reviewed = await reviewSingleShotPrompt(workflow, { ...input, draftPrompt: result.videoPrompt });
    initialVideoPrompt = result.videoPrompt;
    finalVideoPrompt = reviewed.videoPrompt;
    finalReview = reviewed.finalReview;
  }
  return {
    schemaVersion: SHOT_VIDEO_PROMPT_VERSION,
    shotId,
    planDigest,
    target: structuredClone(target),
    writer: {
      provider: settings.provider,
      model: settings.model,
      ...(settings.thinkingLevel ? { thinkingLevel: settings.thinkingLevel } : {})
    },
    ...(hasReferences ? { referenceImagesDigest: input.referenceImagesDigest } : {}),
    videoPrompt: finalVideoPrompt,
    ...(initialVideoPrompt !== null ? { initialVideoPrompt } : {}),
    ...(finalReview ? { finalReview } : {})
  };
}

function mockStoryboardDesign(input) {
  const story = input.fullStory;
  const names = storyCharacterNames(story);
  const count = Math.max(story.sceneScript.length, Math.ceil(input.targetDurationSeconds / 12));
  const lengths = Array.from({ length: count }, (_, i) => Math.floor(input.targetDurationSeconds / count) + (i < input.targetDurationSeconds % count ? 1 : 0));
  return {
    viewingIntent: story.shootingSynopsis,
    visualDesign: {
      characters: names.map(name => ({ name, appearance: name === input.characterRegistry.protagonist.name ? input.characterSettings.canonicalDescription : input.characterRegistry.supportingCharacters.find(row => row.name === name)?.appearanceFacts.join("、") || "", designedDetails: [] })),
      locations: story.sceneScript.map(scene => ({ name: scene.location, sourceSceneIds: [scene.sceneId], layout: scene.location, lighting: "演示场景的自然光" })),
      props: story.keyProps.map(prop => ({ name: prop.prop, appearanceAndSupport: prop.visualUse }))
    }, adaptations: [], blockedIssues: [],
    shotPlan: lengths.map((durationSeconds, i) => {
      const scene = story.sceneScript[Math.min(i, story.sceneScript.length - 1)];
      return { sourceSceneIds: [scene.sceneId], durationSeconds, storyPurpose: scene.dramaticFunction, emotionalTarget: scene.emotionNode,
        transitionIn: { type: i === 0 ? "start" : "cut", description: scene.location },
        beats: [{ startSeconds: 0, endSeconds: durationSeconds, sourceSceneIds: [scene.sceneId], location: scene.location, characters: scene.characters,
          framing: "演示中景", camera: "固定机位", visibleAction: scene.visibleAction,
          dialogue: scene.dialogue.map(line => ({ speaker: line.speaker, text: line.line, source: "onscreen", timing: "本段内自然交流" })), soundDesign: scene.shotAndSound }],
        continuityOut: scene.visibleAction, acceptanceCriteria: ["演示内容，未经过真实模型设计"] };
    })
  };
}
