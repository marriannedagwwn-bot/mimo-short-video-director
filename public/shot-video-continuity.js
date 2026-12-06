export const SHOT_VIDEO_CONTINUITY_NONE = "none";
export const SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES = "previous_shot_frames";

export function shouldIncludePreviousShotFrames({ requested = false, available = false } = {}) {
  return Boolean(requested && available);
}

/**
 * Resolves whether a reopened canvas draft should include the previous shot's tail frame.
 * Drafts saved before the previous shot was ready store `includePreviousShotFrames: false`
 * with `previousShotFramesTouched` unset/false, so once the previous shot becomes ready,
 * a continuous shot auto-enables it unless the user explicitly unchecked it.
 */
export function resolveDraftIncludePreviousShotFrames({ draft = null, requested = false, available = false } = {}) {
  if (!available) return false;
  if (draft?.includePreviousShotFrames === true) return true;
  if (draft?.previousShotFramesTouched === true) return Boolean(draft.includePreviousShotFrames);
  return shouldIncludePreviousShotFrames({ requested, available });
}

function normalizedList(values = []) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean))];
}

export function sameSceneShots(previousShot = null, currentShot = null) {
  if (!previousShot || !currentShot) return false;
  const prevScenes = new Set(normalizedList(previousShot.sourceSceneIds));
  if (normalizedList(currentShot.sourceSceneIds).some((sceneId) => prevScenes.has(sceneId))) return true;
  const prevLocations = new Set(normalizedList((previousShot.beats || []).map((beat) => beat?.location)));
  return normalizedList((currentShot.beats || []).map((beat) => beat?.location)).some((loc) => prevLocations.has(loc));
}

function formatModelLabel(provider, model) {
  const p = String(provider || "").trim();
  const m = String(model || "").trim();
  return m ? `${p} / ${m}` : p;
}

const RETURN_MASTER_CAMERA_PATTERN = /切回|回到|同一机位|同机位|同一构图|主全景/u;
const OPENING_CAMERA_CUT_PATTERN = /(?:硬切|跳切|切镜头|切至|切到|切回|切换至|切换到|反打)/u;

function openingBeatCutsAwayFromPrevious(shot = null, previousShot = null) {
  if (previousShot && !sameSceneShots(previousShot, shot)) return true;
  const firstBeat = Array.isArray(shot?.beats) ? shot.beats[0] : null;
  if (!firstBeat) return false;
  return OPENING_CAMERA_CUT_PATTERN.test(String(firstBeat.camera || ""));
}

/**
 * Computes non-blocking continuity warnings shown in the shot video reference panel.
 */
export function shotVideoContinuityWarnings({
  shot = null,
  previousShot = null,
  previousAvailable = false,
  includePreviousShotFrames = false,
  previousResult = null,
  currentVideoSetting = null,
  referenceAssets = []
} = {}) {
  if (!shot) return [];
  const warnings = [];
  const transitionType = String(shot?.transitionIn?.type || "").trim().toLowerCase();
  if (transitionType === "continuous" && !includePreviousShotFrames && !openingBeatCutsAwayFromPrevious(shot, previousShot)) {
    const prevId = String(previousShot?.shotId || "").trim() || "上一镜";
    warnings.push(
      previousAvailable
        ? `提醒：本镜分镜衔接为 continuous，但尚未接入上一镜（${prevId}）的尾帧，直接生成容易出现人物位置或布景跳变；可点「插入尾帧」。`
        : `提醒：本镜分镜衔接为 continuous，但上一镜（${prevId}）尚无可用成片，无法带入尾帧参考；建议先生成并采纳上一镜后再生成本镜。`
    );
  }
  const prevProvider = String(previousResult?.provider || "").trim();
  const currProvider = String(currentVideoSetting?.provider || "").trim();
  if (previousShot && sameSceneShots(previousShot, shot) && prevProvider && currProvider) {
    const prevModel = String(previousResult?.model || "").trim();
    const currModel = String(currentVideoSetting?.model || "").trim();
    const providerDiff = prevProvider.toLowerCase() !== currProvider.toLowerCase();
    const modelDiff = Boolean(prevModel && currModel && prevModel.toLowerCase() !== currModel.toLowerCase());
    if (providerDiff || modelDiff) {
      warnings.push(
        `提醒：同场上一镜（${previousShot.shotId}）使用了「${formatModelLabel(prevProvider, prevModel)}」，当前选择为「${formatModelLabel(currProvider, currModel)}」；同场连续镜头跨视频模型容易放大画风、角色比例与布景跳变。`
      );
    }
  }
  const beats = Array.isArray(shot?.beats) ? shot.beats : [];
  const hasReturnMaster = beats.some((beat, index) => (
    (index > 0 || Number(beat?.startSeconds) > 0)
    && (RETURN_MASTER_CAMERA_PATTERN.test(String(beat?.camera || "")) || RETURN_MASTER_CAMERA_PATTERN.test(String(beat?.framing || "")))
  ));
  const hasViewReference = (Array.isArray(referenceAssets) ? referenceAssets : []).some((asset) => asset?.imageRole === "view");
  if (hasReturnMaster && !hasViewReference) {
    warnings.push("提醒：本镜包含回切主全景或同机位段落，建议从本场首次主全景成片中抽帧并作为该时段的机位图连入本镜，以稳住人物站位与场景布局。");
  }
  return warnings;
}

export function shotVideoArtifactIdFor(variantId, shotId) {
  return `shotVideo:${String(variantId || "")}:${String(shotId || "")}`;
}

export function shotVideoResultKey(variantId, shotId) {
  return `${String(variantId || "")}:${String(shotId || "")}`;
}

export function mediaFilenameSegment(value) {
  return String(value || "item")
    .trim()
    .replace(/\s+/gu, "_")
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 60) || "item";
}

export function dropStaleMediaResults(mediaState = {}, artifactIdValue = "") {
  const artifactId = String(artifactIdValue || "");
  const videoResults = mediaState.shotVideoResults || {};
  if (artifactId.startsWith("animationPlan:")) {
    const prefix = `${artifactId.slice("animationPlan:".length)}:`;
    for (const key of Object.keys(videoResults)) if (key.startsWith(prefix)) delete videoResults[key];
    return;
  }
  const parts = artifactId.split(":");
  if (parts[0] === "shotVideo" && parts.length >= 3) {
    delete videoResults[shotVideoResultKey(parts[1], parts.slice(2).join(":"))];
  }
}

export function previousShotInPlan(plan = {}, currentShotId = "") {
  const shots = Array.isArray(plan.shotPlan) ? plan.shotPlan : [];
  const matches = shots
    .map((shot, index) => ({ shot, index }))
    .filter(({ shot }) => String(shot?.shotId || "") === String(currentShotId || ""));
  if (matches.length !== 1) return null;
  return matches[0].index > 0 ? shots[matches[0].index - 1] : null;
}

export function selectedShotVideoCandidate(stateItem = {}) {
  if (stateItem?.status !== "ready") return null;
  const result = stateItem.result || {};
  const videos = Array.isArray(result.videos) && result.videos.length
    ? result.videos
    : result.outputUrl || result.url
      ? [result]
      : [];
  const selectedIndex = Number(stateItem.selectedIndex ?? result.selectedIndex ?? 0);
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || !videos[selectedIndex]) return null;
  const selected = videos[selectedIndex];
  const outputUrl = String(selected.outputUrl || selected.url || "").trim();
  return outputUrl ? { ...selected, outputUrl, selectedIndex } : null;
}

// 当前选中视频的尾帧占一个普通参考图名额。
export const PREVIOUS_SHOT_REFERENCE_FRAME_COUNT = 1;

export function previousShotReferenceFrameCount(durationSeconds) {
  const duration = Number(durationSeconds);
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return PREVIOUS_SHOT_REFERENCE_FRAME_COUNT;
}
