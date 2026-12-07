import {beatForCamera,rangeLabel} from "../public/shot-camera.js";
import fs from "node:fs/promises";
import path from "node:path";
import {
  ANIMATION_PLAN_VERSION_UNSUPPORTED,
  legacyAnimationPlanMessage,
  legacyAnimationPlanVersion,
  storyboardShotForVideo
} from "../public/storyboard-plan.js";
import {
  mediaFilenameSegment,
  SHOT_VIDEO_CONTINUITY_NONE,
  SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
} from "../public/shot-video-continuity.js";
import { lineageRef, ProductionStateError } from "./production-lineage.js";
import { isGoogleVideoPromptTarget, isMiniMaxH3PromptTarget } from "./storyboard-prompts.js";

export const DIALOGUE_DRIVE_AUDIO_SOURCE = "dialogue_drive_audio";
import { characterReferenceBoundaryMismatch, InputError } from "./validation.js";
import {
  characterReferenceAudioClips,
  shotRelatedCharacterAudioClips
} from "../public/character-reference-audio.js";
import { planLocationReferences, shotLocationReferences } from "../public/location-references.js";

export {
  mediaFilenameSegment,
  SHOT_VIDEO_CONTINUITY_NONE,
  SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
};

export function normalizeShotVideoContinuityReferenceMode(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized || normalized === SHOT_VIDEO_CONTINUITY_NONE) return SHOT_VIDEO_CONTINUITY_NONE;
  if (normalized === SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES) {
    return SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES;
  }
  throw new ProductionStateError(`不支持的视频连续性参考模式“${value}”`, {
    code: "SHOT_VIDEO_CONTINUITY_MODE_INVALID"
  });
}

export function resolveAuthoritativeShotVideoInput({
  planArtifactId,
  planEntry,
  currentShotId,
  promptOverride,
  requestedSchemaVersion,
  selectedVariantId,
  requirePromptOverride = true
} = {}) {
  const plan = planEntry?.content;
  // 2026-10-11 起只支持 4.0 自主分镜：旧 2.0/3.0 Plan 不再当成镜头来源读取。
  const legacyVersion = legacyAnimationPlanVersion(plan);
  if (legacyVersion) {
    throw new ProductionStateError(legacyAnimationPlanMessage(legacyVersion), {
      code: ANIMATION_PLAN_VERSION_UNSUPPORTED,
      httpStatus: 409,
      details: [{ promptSchemaVersion: legacyVersion }]
    });
  }
  const shots = Array.isArray(plan?.shotPlan) ? plan.shotPlan : [];
  const shotId = String(currentShotId || "").trim();
  const matches = shots.filter((shot) => String(shot?.shotId || "") === shotId);
  if (!shotId || matches.length !== 1) {
    throw new ProductionStateError("当前镜头不在已签发 Animation Plan 中，拒绝生成视频。", {
      code: "SHOT_VIDEO_CURRENT_SHOT_NOT_IN_PLAN",
      httpStatus: 409
    });
  }
  const authoritativeSchemaVersion = String(plan?.promptSchemaVersion || "").trim();
  const requestedSchema = String(requestedSchemaVersion || "").trim();
  if (requestedSchema && requestedSchema !== authoritativeSchemaVersion) {
    throw new ProductionStateError("视频请求声明的 Prompt Schema 与当前 Animation Plan 不一致。", {
      code: "SHOT_VIDEO_PLAN_SCHEMA_MISMATCH",
      httpStatus: 409
    });
  }
  const planVariantId = String(planArtifactId || "").startsWith("animationPlan:")
    ? String(planArtifactId).slice("animationPlan:".length)
    : "";
  if (String(selectedVariantId || "").trim() && String(selectedVariantId) !== planVariantId) {
    throw new ProductionStateError("视频请求的主题变体与当前 Animation Plan 不一致。", {
      code: "SHOT_VIDEO_PLAN_VARIANT_MISMATCH",
      httpStatus: 409
    });
  }
  const override = String(promptOverride || "").trim();
  // 4.0 分镜本身没有 videoPrompt：每镜的视频提示词由单镜写稿单独生成并确认，随请求作为 promptOverride 带来。
  if (requirePromptOverride && !override) {
    throw new ProductionStateError("请先生成并确认此镜头的视频提示词", { code: "SHOT_VIDEO_PROMPT_REQUIRED" });
  }
  const shot = structuredClone(storyboardShotForVideo(matches[0]));
  if (override) shot.videoPrompt = override;
  return {
    shot,
    // 上面在 requirePromptOverride=true 时已要求必须带 promptOverride，所以视频生成来源恒为 runtime_override（回执字段取值不变）。
    promptSource: override ? "runtime_override" : "plan_shot_only",
    promptSchemaVersion: authoritativeSchemaVersion,
    characterReferences: structuredClone(plan?.characterReferencePrompts || []),
    planVariantId
  };
}

// 镜头视频这一步对角色参考的写法偏差只提醒、不拦截（2026-10-25，用户决定）。判定仍是
// characterReferenceBoundaryMismatch 那一份，一字未改；返回空串即合规，非空就是给用户看的偏差原文，
// 调用方照常生成视频。起因：固定角色穿企鹅连体衣，精修写出「（服装配套，非真实企鹅脚）」——
// 模型在服从边界，否定判定却不认「非」，整镜在调供应商之前被拦死。代价：真写错也照常出片、
// 照常计费，只剩这条提示。这段文字本来也不发给视频供应商，只有单镜写稿会读它。
// 仍然硬失败的只有「镜头里有固定角色、请求却没带它的角色参考」：那是缺数据，不是写法偏差。
export function shotVideoCharacterBoundaryWarning(characterReferences, visualGuardrails, shot = {}) {
  const references = Array.isArray(characterReferences) ? characterReferences : [];
  const boundaryName = String(visualGuardrails?.fixedCharacterBoundary?.characterName || "").trim();
  if (boundaryName && shotShowsCharacter(shot, boundaryName) && !references.some((reference) => (
    String(reference?.characterName || "").trim() === boundaryName
  ))) {
    throw new InputError(`当前镜头包含固定角色「${boundaryName}」，但请求未携带其全局角色参考边界`);
  }
  return references
    .map((reference) => characterReferenceBoundaryMismatch(reference, visualGuardrails))
    .filter(Boolean)
    .join("；");
}

// 原来还先看 v2 的 startFrame/endFrame 结构化角色与首尾帧提示词。4.0 镜头行受严格 Schema 约束，
// 没有这四个键（投影出的视频镜头同样没有），所以对 4.0 只剩下面两项，结果不变。
function shotShowsCharacter(shot, characterName) {
  return [shot?.videoPrompt, shot?.characterAction]
    .some((value) => String(value || "").includes(characterName));
}

export function registeredUploadAudioCharacter(asset, index, plan) {
  if (asset?.audioRole === undefined || (String(asset.source || "").trim() || "upload") !== "upload") return null;
  const character = Array.isArray(plan.characterReferencePrompts) && plan.characterReferencePrompts.find(reference =>
    typeof reference?.characterName === "string" && reference.characterName && reference.characterName === asset.subjectName);
  if (asset.mediaType !== "audio" || !/^data:audio\/[a-z0-9.+-]+;base64,/iu.test(String(asset.dataUrl || "").trim())
    || asset.audioRole !== "character" || !character) {
    throw new ProductionStateError(`referenceAssets[${index}] 的音色用途无效，角色须对应当前分镜中的登记名。`,
      { code: "SHOT_VIDEO_AUDIO_BINDING_INVALID", httpStatus: 400 });
  }
  return character.characterName;
}

export function resolveAuthoritativeShotVideoReferenceAssets(referenceAssets, plan = {}, shot = {}) {
  const assets = Array.isArray(referenceAssets) ? referenceAssets : [];
  const characterReferences = Array.isArray(plan.characterReferencePrompts)
    ? plan.characterReferencePrompts
    : [];
  const signedCharacterImages = characterReferences
    .filter((reference) => String(reference?.referenceImageDataUrl || "").trim())
    .map((reference) => ({
      characterName: String(reference.characterName || "").trim(),
      dataUrl: String(reference.referenceImageDataUrl || "").trim()
    }));
  const signedCharacterAudio = characterReferences
    .flatMap((reference) => characterReferenceAudioClips(reference).map((clip) => ({
      characterName: String(reference.characterName || "").trim(),
      dataUrl: clip.dataUrl
    })));
  const currentShotCharacterAudio = shotRelatedCharacterAudioClips(shot, characterReferences)
    .map(({ characterName, clip }) => ({ characterName, dataUrl: clip.dataUrl }));
  // 场景参考图只认本镜所属地点在分镜里的那张：地点按场次编号对上（public/location-references.js），
  // 名字按分镜覆写，页面送来的名字不进素材清单。
  const currentShotLocationImages = shotLocationReferences(plan, shot);
  return assets.map((asset, index) => {
    const source = String(asset?.source || "upload").trim() || "upload";
    if (["previous_shot_frame", "previous_shot_frames"].includes(source)) {
      throw new ProductionStateError(
        `referenceAssets[${index}].source=${source} 是服务端保留来源；上一镜参考只能由当前 Plan lineage 解析。`,
        { code: "SHOT_VIDEO_REFERENCE_SOURCE_RESERVED", httpStatus: 409 }
      );
    }
    const dataUrl = String(asset?.dataUrl || "").trim();
    const audioCharacter = registeredUploadAudioCharacter(asset, index, plan);
    if (audioCharacter) {
      return { ...structuredClone(asset), source, mediaType: "audio", audioRole: "character",
        subjectName: audioCharacter, sourceCharacterName: audioCharacter };
    }
    if (source === "upload" && asset.imageRole !== undefined) {
      const role = asset.imageRole;
      if (asset.cameraBeat !== undefined && (role !== "view" || !beatForCamera(plan.shotPlan?.find(s=>s.shotId===shot.shotId),asset.cameraBeat))) {
        throw new ProductionStateError("机位图的时间段与当前视频分镜不符。",{code:"SHOT_VIDEO_IMAGE_BINDING_INVALID",httpStatus:400});
      }
      const character = role === "character" && characterReferences.find(r => r.characterName === asset.subjectName);
      const location = role === "location" && plan.visualDesign?.locations?.find(r => r.name === asset.subjectName);
      if (asset.mediaType !== "image" || !dataUrl.startsWith("data:image/")
        || !["character","location","panorama","view","continuity","image"].includes(role)
        || (role === "character" && !character) || (role === "location" && !location)) {
        throw new ProductionStateError(`referenceAssets[${index}] 的图片用途无效，角色与地点须对应当前分镜中的登记名。`,
          { code: "SHOT_VIDEO_IMAGE_BINDING_INVALID", httpStatus: 400 });
      }
      const sourceShotId = role === "continuity" ? String(asset.tailFrameSource?.shotId || asset.sourceShotId || "").trim() : "";
      return { ...asset, source, sourceCharacterName: character?.characterName || "", sourceLocationName: location?.name || "",
        ...(sourceShotId ? { sourceShotId } : {}) };
    }
    if (source === DIALOGUE_DRIVE_AUDIO_SOURCE) {
      const declaredType = String(asset?.mediaType || "audio").trim().toLowerCase();
      if (declaredType !== "audio" || !/^data:audio\//iu.test(dataUrl)) {
        throw new ProductionStateError(
          `referenceAssets[${index}] 声明为对白驱动音频（dialogue_drive_audio），但缺少有效的 audio data URL。`,
          { code: "SHOT_VIDEO_DIALOGUE_DRIVE_AUDIO_INVALID", httpStatus: 400 }
        );
      }
      return {
        ...structuredClone(asset),
        mediaType: "audio",
        name: "本镜对白驱动音频",
        source: DIALOGUE_DRIVE_AUDIO_SOURCE
      };
    }
    if (source === "character_audio_reference") {
      const matches = signedCharacterAudio.filter((reference) => reference.dataUrl === dataUrl);
      if (matches.length !== 1) {
        throw new ProductionStateError(
          `referenceAssets[${index}] 声明为 character_audio_reference，但内容不属于当前签发 Animation Plan 的唯一角色参考声音。`,
          { code: "SHOT_VIDEO_CHARACTER_AUDIO_REFERENCE_UNTRUSTED", httpStatus: 409 }
        );
      }
      const currentShotMatches = currentShotCharacterAudio.filter((reference) => (
        reference.dataUrl === dataUrl && reference.characterName === matches[0].characterName
      ));
      if (currentShotMatches.length !== 1) {
        throw new ProductionStateError(
          `角色「${matches[0].characterName || "未知"}」没有在当前镜头的 dialogueOrSubtitle 中明确发声，拒绝附带其角色参考声音。`,
          { code: "SHOT_VIDEO_CHARACTER_AUDIO_REFERENCE_NOT_SPEAKER", httpStatus: 409 }
        );
      }
      return {
        ...structuredClone(asset),
        mediaType: "audio",
        name: `${matches[0].characterName || "角色"}参考声音`,
        source: "character_audio_reference",
        sourceCharacterName: matches[0].characterName
      };
    }
    if (source === "location_reference") {
      const matches = currentShotLocationImages.filter((reference) => reference.referenceImageDataUrl === dataUrl);
      if (matches.length !== 1) {
        const inPlan = planLocationReferences(plan).some((reference) => reference?.referenceImageDataUrl === dataUrl);
        throw new ProductionStateError(inPlan
          ? `referenceAssets[${index}] 是分镜里别的地点的场景参考图，本镜的场次不在那个地点。`
          : `referenceAssets[${index}] 声明为 location_reference，但内容不属于当前签发 Animation Plan 的场景参考图。`, {
          code: inPlan ? "SHOT_VIDEO_LOCATION_REFERENCE_NOT_IN_SHOT" : "SHOT_VIDEO_LOCATION_REFERENCE_UNTRUSTED",
          httpStatus: 409
        });
      }
      return {
        ...structuredClone(asset),
        mediaType: "image",
        name: `${matches[0].locationName}场景参考图`,
        source: "location_reference",
        sourceLocationName: matches[0].locationName
      };
    }
    if (source !== "character_reference") return structuredClone(asset);
    const matches = signedCharacterImages.filter((reference) => reference.dataUrl === dataUrl);
    if (matches.length !== 1) {
      throw new ProductionStateError(
        `referenceAssets[${index}] 声明为 character_reference，但内容不属于当前签发 Animation Plan 的唯一角色参考图。`,
        { code: "SHOT_VIDEO_CHARACTER_REFERENCE_UNTRUSTED", httpStatus: 409 }
      );
    }
    return {
      ...structuredClone(asset),
      name: `${matches[0].characterName || "角色"}参考图`,
      source: "character_reference",
      sourceCharacterName: matches[0].characterName
    };
  });
}

export async function resolvePreviousShotFrameReference({
  continuityReferenceMode,
  generationMode,
  currentShotId,
  planArtifactId,
  planEntry,
  latestArtifacts,
  videoOutputRoot,
  videoPublicBasePath,
  filenamePrefix
} = {}) {
  const mode = normalizeShotVideoContinuityReferenceMode(continuityReferenceMode);
  if (mode === SHOT_VIDEO_CONTINUITY_NONE) return null;
  if (String(generationMode || "").trim() !== "all_reference") {
    throw new ProductionStateError("上一镜抽帧只能用于显式 all_reference 模式。", {
      code: "SHOT_VIDEO_CONTINUITY_MODE_MISMATCH"
    });
  }

  const planLineage = planEntry?.lineage;
  const shots = Array.isArray(planEntry?.content?.shotPlan) ? planEntry.content.shotPlan : [];
  const matches = shots
    .map((shot, index) => ({ shot, index }))
    .filter(({ shot }) => String(shot?.shotId || "") === String(currentShotId || ""));
  if (matches.length !== 1) {
    throw new ProductionStateError("当前镜头不在已签发 Animation Plan 中，无法确定上一业务镜头。", {
      code: "SHOT_VIDEO_CURRENT_SHOT_NOT_IN_PLAN",
      httpStatus: 409
    });
  }
  const currentIndex = matches[0].index;
  if (currentIndex < 1) {
    throw new ProductionStateError("当前镜头是计划中的第一镜，没有可用的上一业务镜头。", {
      code: "SHOT_VIDEO_PREVIOUS_SHOT_MISSING",
      httpStatus: 409
    });
  }

  const previousShot = shots[currentIndex - 1];
  const variantId = String(planArtifactId || "").startsWith("animationPlan:")
    ? String(planArtifactId).slice("animationPlan:".length)
    : "";
  if (!variantId) {
    throw new ProductionStateError("Animation Plan artifactId 无法确定主题变体。", {
      code: "SHOT_VIDEO_PLAN_VARIANT_INVALID",
      httpStatus: 409
    });
  }
  const sourceArtifactId = `shotVideo:${variantId}:${previousShot.shotId}`;
  const sourceEntry = latestArtifacts?.[sourceArtifactId];
  const sourceLineage = sourceEntry?.lineage;
  if (
    !sourceLineage
    || sourceLineage.artifactType !== "shotVideo"
    || sourceLineage.status !== "current"
  ) {
    throw new ProductionStateError(`${previousShot.shotId} 没有当前可用的镜头视频。`, {
      code: "SHOT_VIDEO_PREVIOUS_ARTIFACT_UNAVAILABLE",
      httpStatus: 409
    });
  }
  const consumesCurrentPlan = (sourceLineage.dependencies || []).some((dependency) => (
    dependency.artifactId === planLineage?.artifactId
    && dependency.revision === planLineage?.revision
    && dependency.contentDigest === planLineage?.contentDigest
  ));
  if (!consumesCurrentPlan) {
    throw new ProductionStateError(`${previousShot.shotId} 的视频不属于当前 Animation Plan。`, {
      code: "SHOT_VIDEO_PREVIOUS_PLAN_MISMATCH",
      httpStatus: 409
    });
  }

  const sourceContent = sourceEntry.content || {};
  const candidate = selectedCandidate(sourceContent);
  if (!candidate) {
    throw new ProductionStateError(`${previousShot.shotId} 尚未选择可用的视频候选。`, {
      code: "SHOT_VIDEO_PREVIOUS_CANDIDATE_UNAVAILABLE",
      httpStatus: 409
    });
  }
  const sourcePath = await resolveTrustedGeneratedVideoPath({
    outputUrl: candidate.outputUrl,
    videoOutputRoot,
    videoPublicBasePath,
    expectedFilenamePrefix: `${mediaFilenameSegment(filenamePrefix)}-${mediaFilenameSegment(previousShot.shotId)}-`
  });

  return {
    mode,
    continuityType: "intentional_next_shot",
    sourceShotId: String(previousShot.shotId || ""),
    sourceSceneId: String(previousShot.sourceSceneId || ""),
    sceneId: String(previousShot.sceneId || ""),
    selectedIndex: candidate.selectedIndex,
    sourceOutputUrl: candidate.outputUrl,
    sourcePath,
    sourceArtifact: lineageRef(sourceLineage)
  };
}

function selectedCandidate(content = {}) {
  if (content.status !== "ready") return null;
  const result = content.result || {};
  const videos = Array.isArray(result.videos) && result.videos.length
    ? result.videos
    : result.outputUrl || result.url
      ? [result]
      : [];
  const selectedIndex = Number(content.selectedIndex ?? result.selectedIndex ?? 0);
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || !videos[selectedIndex]) return null;
  const selected = videos[selectedIndex];
  const outputUrl = String(selected.outputUrl || selected.url || "").trim();
  return outputUrl ? { outputUrl, selectedIndex } : null;
}

export async function resolveTrustedGeneratedVideoPath({
  outputUrl,
  videoOutputRoot,
  videoPublicBasePath,
  expectedFilenamePrefix
}) {
  const normalizedUrl = String(outputUrl || "").trim();
  const publicPrefix = `${String(videoPublicBasePath || "").replace(/\/$/u, "")}/`;
  if (
    !normalizedUrl.startsWith(publicPrefix)
    || normalizedUrl.includes("?")
    || normalizedUrl.includes("#")
    || normalizedUrl.includes("\\")
  ) {
    throw unsafePreviousVideoError();
  }
  const encodedFilename = normalizedUrl.slice(publicPrefix.length);
  if (!encodedFilename || encodedFilename.includes("/")) throw unsafePreviousVideoError();
  let filename;
  try {
    filename = decodeURIComponent(encodedFilename);
  } catch {
    throw unsafePreviousVideoError();
  }
  if (
    !filename
    || filename === "."
    || filename === ".."
    || filename.includes("/")
    || filename.includes("\\")
    || path.extname(filename).toLowerCase() !== ".mp4"
    || !filename.startsWith(expectedFilenamePrefix)
  ) {
    throw unsafePreviousVideoError();
  }

  const rootPath = path.resolve(videoOutputRoot);
  const candidatePath = path.resolve(rootPath, filename);
  if (path.dirname(candidatePath) !== rootPath) throw unsafePreviousVideoError();
  let candidateStat;
  try {
    candidateStat = await fs.lstat(candidatePath);
  } catch {
    throw new ProductionStateError("上一镜当前视频文件不存在，请重新生成或重新选择上一镜候选。", {
      code: "SHOT_VIDEO_PREVIOUS_FILE_MISSING",
      httpStatus: 409
    });
  }
  if (!candidateStat.isFile() || candidateStat.isSymbolicLink() || candidateStat.size < 8) {
    throw unsafePreviousVideoError();
  }
  const [realRoot, realCandidate] = await Promise.all([
    fs.realpath(rootPath),
    fs.realpath(candidatePath)
  ]);
  if (path.dirname(realCandidate) !== realRoot) throw unsafePreviousVideoError();
  return realCandidate;
}

function unsafePreviousVideoError() {
  return new ProductionStateError("上一镜视频地址不属于当前 Plan 的受信媒体目录。", {
    code: "SHOT_VIDEO_PREVIOUS_URL_UNTRUSTED",
    httpStatus: 409
  });
}

// 运行时参考素材清单：把服务端已经验证过的素材身份写进提示词正文。
//
// 只允许使用受控来源枚举、Plan 权威的 sourceCharacterName 和 lineage 解析出的
// sourceShotId。**绝不能**写入 upload 素材的 name/logicalName——那是原始用户
// 文件名。画布上传只通过已校验的用途与 Plan 登记名表明身份。
const REFERENCE_MEDIA_WORDS = Object.freeze({
  image: "参考图",
  video: "参考视频",
  audio: "参考音频"
});

// 抽帧 Artifact 的 source 是单数形态；运行时开关常量是复数形态，两个都认。
const PREVIOUS_SHOT_FRAME_SOURCE = "previous_shot_frame";
const CONTROL_CHARACTER_PATTERN = /[\p{Cc}\p{Cf}]/gu;

function manifestSafeTerm(value, maxLength) {
  // Plan 权威值仍然过一遍消毒：控制字符和超长内容不该进提示词。
  return String(value || "").replace(CONTROL_CHARACTER_PATTERN, "").trim().slice(0, maxLength);
}

function manifestSource(artifact) {
  if (artifact.source === "upload" && artifact.mediaType === "audio" && artifact.audioRole === "character") return "character_audio_reference";
  if (artifact.source === "upload" && artifact.mediaType === "image") {
    if (artifact.imageRole === "character") return "character_reference";
    if (artifact.imageRole === "location") return "location_reference";
  }
  return artifact.source;
}

// The worker's file manifest carries source and the validated character name, but drops audioRole.
export function shotVideoWorkerReferenceAsset(asset) {
  if (asset.mediaType !== "audio") return asset;
  const source = manifestSource(asset);
  return source === asset.source ? asset : { ...asset, source };
}

function manifestGroupKey(artifact = {}) {
  return [
    String(artifact.mediaType || ""),
    String(manifestSource(artifact) || ""),
    manifestSafeTerm(artifact.sourceCharacterName, 40),
    manifestSafeTerm(artifact.sourceLocationName, 40),
    manifestSafeTerm(artifact.sourceShotId, 16)
  ].join(" ");
}

function manifestClause(artifact, label, {
  hasCharacterReference = false,
  hasLocationReference = false,
  hasView = false,
  provider,
  googleOrdered = false
} = {}) {
  const source = manifestSource(artifact);
  const gap = googleOrdered ? "" : " ";
  if (source === "upload" && artifact.imageRole === "view") return `${label}${gap}是用户选定的取景图${artifact.cameraBeat ? "，仅用于第"+rangeLabel(artifact.cameraBeat)+"这一段" : ""}：匹配图中的机位高度、朝向和透视构图，保留建筑边界、离地高度及前后遮挡`;
  if (source === "upload" && artifact.imageRole === "panorama") return `${label}${gap}是场景全景展开图，用于对照房间布局与物件方位，成片使用正常透视`;
  if (source === "upload" && artifact.imageRole === "continuity") {
    const shotId = manifestSafeTerm(artifact.sourceShotId || artifact.tailFrameSource?.shotId, 16);
    const title = shotId ? `上一镜 ${shotId} 的尾帧` : "上一镜尾帧";
    const appearanceRule = hasCharacterReference ? "；角色的长相与服装一律以角色参考图为准，不要沿用尾帧里的角色外观" : "";
    const locationRule = hasView ? "；机位和可见建筑以该段取景图为准" : hasLocationReference ? "；地点外观以场景参考图为准" : "";
    return `${label}${gap}是${title}，本镜开场及本场中这些人物或道具首次接续出现时，严格承接该图中人物的画面位置、姿态、朝向与道具状态起步${locationRule}${appearanceRule}；再按本镜提示词推进动作与构图，按本镜画风与光线重新描绘表面质感，忽略尾帧中的压缩斑块与噪纹`;
  }
  if ([PREVIOUS_SHOT_FRAME_SOURCE, SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES].includes(source)) {
    const shotId = manifestSafeTerm(artifact.sourceShotId, 16) || "上一镜";
    const appearanceRule = hasCharacterReference
      ? "；角色的长相与服装一律以角色参考图为准，不要沿用尾帧里的角色外观"
      : "";
    if (provider === "LibTV") {
      const locationRule = hasView ? "；机位和可见建筑以该段取景图为准" : hasLocationReference ? "；地点外观以场景参考图为准" : "";
      return `${label}${gap}是上一镜 ${shotId} 的尾帧，只参考开场时人物的相对位置、姿态和道具状态${locationRule}${appearanceRule}；按本镜描述安排构图和动作，按本镜画风与光线重新描绘表面质感，忽略尾帧中的压缩斑块与噪纹`;
    }
    const sceneRule = hasLocationReference
      ? "用它承接道具状态与光线，地点的样子以场景参考图为准"
      : "用它承接场景、道具与光线";
    return `${label}${gap}是上一镜 ${shotId} 的尾帧，本镜从这张图中的状态与位置继续；${sceneRule}${appearanceRule}，不要复制它的构图与动作`;
  }
  // 场景参考图（2026-10-25）管的是地点固定的样子与位置；镜头角度归本镜描述，图里的人不进本镜
  // （图常常是从别的镜头截的，里面有人）。道具会随剧情变（布盖上了、伞拿走了），所以只说固定的房屋、门、墙和树。
  if (source === "location_reference") {
    const name = manifestSafeTerm(artifact.sourceLocationName, 40);
    const subject = name ? `「${name}」` : "本镜地点";
    if (hasView) return `${label}${gap}是${subject}的场景参考图，用于辨认环境与陈设；机位和可见建筑细节以选定取景图为准`;
    if (googleOrdered) {
      return `${label}是${subject}的环境参考图：只采用其中的固定房屋、门、墙、围栏、树木与光线氛围；镜头角度和景别按本镜描述，不要照抄它的构图和道路透视方向，也不要保留图里原本出现的人物、无关空车或临时摆件`;
    }
    return `${label} 是${subject}的场景参考图：这个地点固定的房屋、门、墙和树的样子与位置以它为准；镜头角度和景别按本镜的描述，不要照抄它的构图；图里如果有人物，不要带进本镜`;
  }
  if (source === "character_reference") {
    const name = manifestSafeTerm(artifact.sourceCharacterName, 40);
    const subject = name ? `「${name}」的` : "";
    if (artifact.imageRole === "character") return `${label}${gap}是${subject}角色参考图，是该角色长相与服装的唯一依据；全程保持图示头身比、四肢长短与服装轮廓，不要保留三视图或白底排版`;
    const scope = googleOrdered ? "（只采用角色外观与服装，不要保留三视图或白底排版）" : "";
    return `${label}${gap}是${subject}角色参考图，是${name || googleOrdered ? "该角色" : "角色"}长相与服装的唯一依据${scope}`;
  }
  // 参考音频只说「用于保持音色」是不够的，实测会被当成可以直接播放的素材。
  //
  // 2026-09-03 的 A01 成片里，芙芙猫在整段背景中持续喵叫，与上传的 4.73 秒样音在
  // 相同时间位置高度相关——供应商把样音直接混进了成片，而不是提取音色再合成。
  // 官方文档也确认 `audio_url` 只是「参考音频（仅多模态参考场景）」，**没有任何
  // 把音色定向到画面中某个主体的机制**，所以这句话是我们唯一能约束它的地方。
  //
  // 因此除了说明这是谁的声音，还必须显式排除观察到的那两种误用：当成背景音铺满全片、
  // 在该角色不发声的时间里重复。这是 Prompt 约束，**没有确定性校验兜底**——判断成片里
  // 有没有把样音当环境声播放需要听觉判断。真正的兜底是上游那道说话人闸门：
  // 该角色不是本镜明确说话人时，这段音频根本不会被发送。
  if (source === DIALOGUE_DRIVE_AUDIO_SOURCE) {
    return `${label}${gap}是本镜的原始对白驱动音频，所有角色的台词发声、语气节奏与口型表演必须严格以它为准直接执行，不要额外再合成冲突的对白人声`;
  }
  if (source === "character_audio_reference") {
    const name = manifestSafeTerm(artifact.sourceCharacterName, 40);
    const subject = name ? `「${name}」` : "该角色";
    return `${label}${gap}是${subject}的声音样本，${subject}在本镜确实会发声；只用它决定${subject}发声时的音色，不要把它当作背景音或环境声播放，也不要在${subject}不发声的时间里重复它`;
  }
  // 原来还有「本镜已选的首帧 / 尾帧画面」两种来源，已随首尾帧出图删除；
  // 其余来源（含已删除的那两种）一律按用户上传素材描述，不写入任何文件名。
  // 2026-12-07（A05 走廊瞬移回室外石板路回归）：本镜已有场景图或取景图时，额外上传的道具/状态截图
  // 常截自上一镜的不同地点（如室外石板路上的破损纸箱）；必须显式限制只取局部物件/状态、禁抄原背景。
  if (artifact.mediaType === "image" && (hasLocationReference || hasView)) {
    const sceneAuthority = hasView ? "选定取景图与正文描述" : "场景参考图与正文描述";
    return `${label}${gap}是用户上传的参考素材，仅参考其中与本镜正文匹配的局部物件或状态；本镜的场地背景、地面材质与光线氛围一律以${sceneAuthority}为准，不要照抄该图中的原场景背景或地面`;
  }
  return `${label}${gap}是用户上传的参考素材`;
}

function googleOrderedReferenceLabel(mediaType, first, last) {
  if (mediaType === "image") {
    return first === last ? `第${first}张图` : `第${first}-${last}张图`;
  }
  const word = REFERENCE_MEDIA_WORDS[mediaType];
  return first === last ? `${word}${first}` : `${word}${first}-${last}`;
}

function h3ReferenceTag(mediaType, first, last) {
  const tagWord = mediaType === "video" ? "Video" : mediaType === "audio" ? "Audio" : "Picture";
  return first === last ? `<${tagWord} ${first}>` : `<${tagWord} ${first}-${last}>`;
}

function h3ManifestClause(artifact, label, {
  hasCharacterReference = false,
  hasLocationReference = false, hasView = false
} = {}) {
  const source = manifestSource(artifact);
  if (source === "upload" && artifact.imageRole === "view") return `${label} is the selected camera view${artifact.cameraBeat ? ` for seconds ${artifact.cameraBeat.startSeconds}–${artifact.cameraBeat.endSeconds} only` : ""}; match its camera height, direction, perspective, framing and visible architectural boundaries above the floor`;
  if (source === "upload" && artifact.imageRole === "panorama") return `${label} is an unwrapped panorama for room layout and object positions; render with normal perspective`;
  if (source === "upload" && artifact.imageRole === "continuity") {
    const shotId = manifestSafeTerm(artifact.sourceShotId || artifact.tailFrameSource?.shotId, 16);
    const title = shotId ? `the final frame of previous shot ${shotId}` : "the previous shot's final frame";
    const locationScope = hasView ? "; camera framing and architecture follow the selected view" : hasLocationReference ? "; location appearance follows the environment reference" : "";
    const appearanceScope = hasCharacterReference ? "; character appearance follows the character reference" : "";
    return `${label} is ${title}; start second 0 and the first beat where those characters or props reappear in the same space strictly from its character positions, poses, facing directions, and prop states${locationScope}${appearanceScope}, then continue into this shot's actions and framing`;
  }
  if ([PREVIOUS_SHOT_FRAME_SOURCE, SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES].includes(source)) {
    const shotId = manifestSafeTerm(artifact.sourceShotId, 16) || "previous shot";
    const sceneScope = hasLocationReference ? "lighting and prop continuity" : "scene, prop, and lighting continuity";
    const appearanceScope = hasCharacterReference ? "; character appearance follows the character reference" : "";
    return `${label} is the final frame of previous shot ${shotId}; continue from its position and state for ${sceneScope}${appearanceScope}, without copying its framing`;
  }
  if (source === "location_reference") {
    const name = manifestSafeTerm(artifact.sourceLocationName, 40);
    if (hasView) return `${label} is the environment reference for ${name || "the scene"}; the selected view determines framing and visible architectural details`;
    return `${label} is the environment reference for ${name || "the scene"} (fixed architecture, doors, walls, trees, and lighting mood only; use this shot's camera angle and exclude stray figures)`;
  }
  if (source === "character_reference") {
    const name = manifestSafeTerm(artifact.sourceCharacterName, 40);
    return `${label} is the character reference for ${name || "the character"} (sole authority for identity, head-to-body ratio, limb lengths, silhouette and costume)`;
  }
  if (source === DIALOGUE_DRIVE_AUDIO_SOURCE) {
    return `${label} is the primary original dialogue audio track to copy verbatim (fully_copy)`;
  }
  if (source === "character_audio_reference") {
    const name = manifestSafeTerm(artifact.sourceCharacterName, 40);
    return `${label} is a voice-timbre reference for ${name || "the speaker"} (reference only during speaking moments; do not loop as ambient sound)`;
  }
  const kindWord = String(artifact.mediaType || "asset");
  if (kindWord === "image" && (hasLocationReference || hasView)) {
    const authority = hasView ? "the selected view and shot description" : "the environment reference and shot description";
    return `${label} is a user-supplied reference image for matching local props or states only; keep the scene background, floor surface, and lighting strictly aligned with ${authority}, and do not copy the source image's original background`;
  }
  return `${label} is a user-supplied reference ${kindWord}`;
}

/**
 * Builds the deterministic reference manifest prepended to the runtime video prompt.
 * Input is the already-assembled, already-validated artifact list; ordering and
 * numbering come from that array so the text always matches what the provider receives.
 */
export function buildReferenceManifestText(inputArtifacts = [], options = {}) {
  const artifacts = Array.isArray(inputArtifacts) ? inputArtifacts : [];
  const googleOrdered = isGoogleVideoPromptTarget({ provider: options?.provider });
  const h3Target = isMiniMaxH3PromptTarget({ provider: options?.provider });
  const perTypeCount = { image: 0, video: 0, audio: 0 };
  const numbered = [];
  for (const artifact of artifacts) {
    const mediaType = String(artifact?.mediaType || "");
    if (!Object.hasOwn(REFERENCE_MEDIA_WORDS, mediaType)) continue;
    perTypeCount[mediaType] += 1;
    numbered.push({ artifact, mediaType, index: perTypeCount[mediaType] });
  }
  if (!numbered.length) return "";

  // 只有本次确实带了角色参考图，才让抽帧把外观权威让给它——否则等于指向一个
  // 不存在的素材，反而让模型无所适从。
  const hasCharacterReference = numbered.some(
    (entry) => manifestSource(entry.artifact) === "character_reference"
  );
  const hasLocationReference = numbered.some(
    (entry) => manifestSource(entry.artifact) === "location_reference"
  );
  const hasView = numbered.some(({artifact}) => artifact.source === "upload" && artifact.imageRole === "view");

  const clauses = [];
  const h3DriveAudioTags = [];
  let run = null;
  const flush = () => {
    if (!run) return;
    if (h3Target) {
      const label = h3ReferenceTag(run.mediaType, run.first, run.last);
      if (run.mediaType === "audio" && String(run.artifact?.source || "") === DIALOGUE_DRIVE_AUDIO_SOURCE) {
        h3DriveAudioTags.push(label);
      }
      clauses.push(h3ManifestClause(run.artifact, label, {
        hasCharacterReference,
        hasLocationReference, hasView
      }));
    } else {
      const word = REFERENCE_MEDIA_WORDS[run.mediaType];
      const label = googleOrdered
        ? googleOrderedReferenceLabel(run.mediaType, run.first, run.last)
        : (run.first === run.last ? `${word}${run.first}` : `${word}${run.first}-${run.last}`);
      clauses.push(manifestClause(run.artifact, label, {
        hasCharacterReference,
        hasLocationReference, hasView,
        provider: options?.provider,
        googleOrdered
      }));
    }
    run = null;
  };
  for (const entry of numbered) {
    const key = manifestGroupKey(entry.artifact);
    if (run && !run.artifact.imageRole && !entry.artifact.imageRole && run.key === key && entry.index === run.last + 1) {
      run.last = entry.index;
      continue;
    }
    flush();
    run = { key, mediaType: entry.mediaType, artifact: entry.artifact, first: entry.index, last: entry.index };
  }
  flush();
  if (h3Target) {
    const drivePrefix = h3DriveAudioTags.length
      ? `[audio reuse + reference generation] Use ${h3DriveAudioTags.join(", ")} directly (fully_copy) as the primary original dialogue audio track; drive all character lip-sync, vocal delivery, facial performance, actions, and shot pacing strictly from ${h3DriveAudioTags.join(", ")} without generating conflicting synthetic speech.\n`
      : "";
    return `${drivePrefix}Reference alignment: ${clauses.join("; ")}.`;
  }
  const prefix = googleOrdered ? "本次提供的参考素材按顺序对应如下：" : "本次提供的参考素材：";
  return `${prefix}${clauses.join("；")}。`;
}
