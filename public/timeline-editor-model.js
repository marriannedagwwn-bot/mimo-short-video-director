// Pure shared timeline state & deterministic editing operations for the Canvas Timeline Editor.
// Used by both the browser UI and Node tests/backend validation.

export const TIMELINE_SCHEMA_VERSION = 1;
export const TIMELINE_MIN_CLIP_DURATION = 0.25;
export const TIMELINE_MIN_SPEED = 0.5;
export const TIMELINE_MAX_SPEED = 2.0;

export const TIMELINE_AI_ACTIONS = Object.freeze({
  trim: Object.freeze({
    id: "trim",
    label: "删减 / 裁剪",
    shortLabel: "删减",
    colorName: "red",
    ctaLabel: "一键裁剪该段"
  }),
  replace: Object.freeze({
    id: "replace",
    label: "替换 / 重抽",
    shortLabel: "替换",
    colorName: "yellow",
    ctaLabel: "回画布重抽"
  }),
  hook: Object.freeze({
    id: "hook",
    label: "高光前置",
    shortLabel: "高光前置",
    colorName: "purple",
    ctaLabel: "一键复制到片头"
  }),
  speed: Object.freeze({
    id: "speed",
    label: "提速压缩",
    shortLabel: "变速",
    colorName: "blue",
    ctaLabel: "一键应用 1.25x 提速"
  }),
  audio: Object.freeze({
    id: "audio",
    label: "音效 / 留白",
    shortLabel: "音效留白",
    colorName: "green",
    ctaLabel: "一键添加 BGM 静音留白"
  })
});

export const TIMELINE_AI_ACTION_IDS = Object.freeze(Object.keys(TIMELINE_AI_ACTIONS));
export const TIMELINE_AI_SEVERITIES = Object.freeze(["high", "medium", "low"]);
export const TIMELINE_PLATFORMS = Object.freeze([
  { id: "douyin", label: "抖音" },
  { id: "bilibili", label: "B 站" },
  { id: "xiaohongshu", label: "小红书" }
]);

export function roundSec(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

export function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

export function formatTimecode(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${String(mins).padStart(2, "0")}:${secs.toFixed(2).padStart(5, "0")}`;
}

export function formatShortSec(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  return `${safe.toFixed(1)}s`;
}

export function normalizeClip(raw = {}, index = 0) {
  const shotId = String(raw.shotId || `A${String(index + 1).padStart(2, "0")}`).trim();
  const sourceDuration = Math.max(TIMELINE_MIN_CLIP_DURATION, roundSec(raw.sourceDuration || raw.duration || 5));
  const trimStart = clamp(roundSec(raw.trimStart ?? 0), 0, Math.max(0, sourceDuration - TIMELINE_MIN_CLIP_DURATION));
  const trimEnd = clamp(
    roundSec(raw.trimEnd ?? sourceDuration),
    Math.min(sourceDuration, roundSec(trimStart + TIMELINE_MIN_CLIP_DURATION)),
    sourceDuration
  );
  const speed = clamp(roundSec(raw.speed ?? 1), TIMELINE_MIN_SPEED, TIMELINE_MAX_SPEED);
  const volume = clamp(roundSec(raw.volume ?? 1), 0, 2);
  return {
    id: String(raw.id || `clip-${shotId}-${index + 1}`),
    shotId,
    label: String(raw.label || (raw.isHookCopy ? `${shotId} · 钩子` : shotId)),
    url: String(raw.url || ""),
    sourceDuration,
    trimStart,
    trimEnd,
    speed,
    volume,
    isHookCopy: Boolean(raw.isHookCopy)
  };
}

export function clipEffectiveDuration(clip) {
  const trimmed = Math.max(TIMELINE_MIN_CLIP_DURATION, (Number(clip?.trimEnd) || 0) - (Number(clip?.trimStart) || 0));
  const speed = clamp(Number(clip?.speed) || 1, TIMELINE_MIN_SPEED, TIMELINE_MAX_SPEED);
  return roundSec(trimmed / speed);
}

export function computeTimelineLayout(clips = []) {
  let cursor = 0;
  const items = [];
  for (let i = 0; i < clips.length; i += 1) {
    const clip = normalizeClip(clips[i], i);
    const effectiveDuration = clipEffectiveDuration(clip);
    const timelineStart = roundSec(cursor);
    const timelineEnd = roundSec(cursor + effectiveDuration);
    cursor = timelineEnd;
    items.push({
      ...clip,
      index: i,
      effectiveDuration,
      timelineStart,
      timelineEnd
    });
  }
  return {
    clips: items,
    totalDuration: roundSec(cursor)
  };
}

export function normalizeBgm(raw) {
  if (!raw || typeof raw !== "object" || !raw.url) return null;
  const duration = Math.max(0.5, roundSec(raw.duration || 60));
  const trimStart = clamp(roundSec(raw.trimStart ?? 0), 0, Math.max(0, duration - 0.5));
  const trimEnd = clamp(roundSec(raw.trimEnd ?? duration), Math.min(duration, roundSec(trimStart + 0.5)), duration);
  const duckRanges = Array.isArray(raw.duckRanges)
    ? raw.duckRanges
      .map((item, idx) => {
        const start = Math.max(0, roundSec(item?.start));
        const end = Math.max(roundSec(start + 0.2), roundSec(item?.end));
        return {
          id: String(item?.id || `duck-${idx + 1}`),
          start,
          end,
          gain: clamp(roundSec(item?.gain ?? 0), 0, 1),
          label: String(item?.label || "静音留白").slice(0, 40)
        };
      })
      .sort((a, b) => a.start - b.start)
    : [];
  return {
    id: String(raw.id || "bgm-1"),
    name: String(raw.name || "背景音乐"),
    url: String(raw.url),
    duration,
    offsetSeconds: Math.max(0, roundSec(raw.offsetSeconds ?? 0)),
    trimStart,
    trimEnd,
    volume: clamp(roundSec(raw.volume ?? 0.28), 0, 1.5),
    fadeIn: clamp(roundSec(raw.fadeIn ?? 0.4), 0, 5),
    fadeOut: clamp(roundSec(raw.fadeOut ?? 1.2), 0, 8),
    loop: raw.loop !== false,
    duckRanges
  };
}

export function buildInitialTimeline(adoptedShots = []) {
  const clips = adoptedShots
    .filter((shot) => shot && shot.url)
    .map((shot, idx) => normalizeClip({
      id: `clip-${shot.shotId}-${idx + 1}`,
      shotId: shot.shotId,
      label: shot.shotId,
      url: shot.url,
      sourceDuration: shot.durationSeconds || shot.duration || 5,
      trimStart: 0,
      trimEnd: shot.durationSeconds || shot.duration || 5,
      speed: 1,
      volume: 1,
      isHookCopy: false
    }, idx));
  return {
    schema: TIMELINE_SCHEMA_VERSION,
    clips,
    bgm: null,
    review: null,
    lastExport: null
  };
}

export function cloneTimeline(timeline) {
  return structuredClone({
    schema: TIMELINE_SCHEMA_VERSION,
    clips: Array.isArray(timeline?.clips) ? timeline.clips.map((c, i) => normalizeClip(c, i)) : [],
    bgm: normalizeBgm(timeline?.bgm),
    review: timeline?.review ? structuredClone(timeline.review) : null,
    lastExport: timeline?.lastExport ? structuredClone(timeline.lastExport) : null
  });
}

export function timelineSignature(clips = [], bgm = null) {
  const layout = computeTimelineLayout(clips);
  const clipPart = layout.clips.map((c) => `${c.shotId}:${c.url}:${c.trimStart}-${c.trimEnd}@${c.speed}x:${c.volume}`).join("|");
  const bgmPart = bgm?.url
    ? `${bgm.url}:${bgm.trimStart}-${bgm.trimEnd}:${bgm.volume}:${roundSec(bgm.fadeIn ?? 0.4)}:${roundSec(bgm.fadeOut ?? 1.2)}:${bgm.loop !== false ? 1 : 0}:${(bgm.duckRanges || []).map((d) => `${d.start}-${d.end}@${d.gain}`).join(",")}`
    : "no-bgm";
  return `${clipPart}#${bgmPart}`;
}

/** Checks whether lastExport matches the current clips and BGM signature. */
export function isLastExportFresh(timeline) {
  const lastExport = timeline?.lastExport;
  if (!lastExport || typeof lastExport !== "object" || !lastExport.url) return false;
  if (!lastExport.timelineSignature) return false;
  return lastExport.timelineSignature === timelineSignature(timeline?.clips, timeline?.bgm);
}

/** Clears lastExport whenever clips/BGM changed or the export signature is stale/missing. */
export function invalidateStaleLastExport(prevTimeline, nextTimeline) {
  if (!nextTimeline || typeof nextTimeline !== "object") return nextTimeline;
  if (!nextTimeline.lastExport) return nextTimeline;
  const prevSig = timelineSignature(prevTimeline?.clips, prevTimeline?.bgm);
  const nextSig = timelineSignature(nextTimeline?.clips, nextTimeline?.bgm);
  if (prevSig !== nextSig || !isLastExportFresh(nextTimeline)) {
    return { ...nextTimeline, lastExport: null };
  }
  return nextTimeline;
}

export function findClipAtTimelineTime(clips = [], timeSec = 0) {
  const { clips: layoutClips, totalDuration } = computeTimelineLayout(clips);
  if (!layoutClips.length) return null;
  const t = clamp(timeSec, 0, totalDuration);
  for (let i = 0; i < layoutClips.length; i += 1) {
    const clip = layoutClips[i];
    const isLast = i === layoutClips.length - 1;
    if (t >= clip.timelineStart && (t < clip.timelineEnd || (isLast && t <= clip.timelineEnd))) {
      const localOffset = Math.max(0, t - clip.timelineStart);
      const sourceTime = clamp(clip.trimStart + localOffset * clip.speed, clip.trimStart, clip.trimEnd);
      return { clip, index: i, timelineTime: t, sourceTime };
    }
  }
  const last = layoutClips[layoutClips.length - 1];
  return { clip: last, index: layoutClips.length - 1, timelineTime: totalDuration, sourceTime: last.trimEnd };
}

export function computeBgmPlaybackTime(bgm, timelineTime = 0) {
  if (!bgm) return { ended: true, time: 0 };
  const t = Math.max(0, Number(timelineTime) || 0);
  const start = Math.max(0, Number(bgm.trimStart) || 0);
  const end = Math.max(start + 0.5, Number(bgm.trimEnd) || Number(bgm.duration) || 60);
  const span = Math.max(0.5, end - start);
  if (bgm.loop === false && t >= span) {
    return { ended: true, time: roundSec(end) };
  }
  const local = bgm.loop !== false ? (t % span) : t;
  return { ended: false, time: roundSec(start + local) };
}

export function bgmGainAtTime(bgm, timelineTime = 0, totalDuration = 0) {
  if (!bgm) return 0;
  if (computeBgmPlaybackTime(bgm, timelineTime).ended) return 0;
  let gain = clamp(bgm.volume ?? 0.28, 0, 1.5);
  const t = Math.max(0, Number(timelineTime) || 0);
  if (bgm.fadeIn > 0 && t < bgm.fadeIn) {
    gain *= clamp(t / bgm.fadeIn, 0, 1);
  }
  if (bgm.fadeOut > 0 && totalDuration > 0 && t > totalDuration - bgm.fadeOut) {
    gain *= clamp((totalDuration - t) / bgm.fadeOut, 0, 1);
  }
  for (const duck of bgm.duckRanges || []) {
    if (t >= duck.start && t <= duck.end) {
      gain = Math.min(gain, gain * clamp(duck.gain ?? 0, 0, 1));
    }
  }
  return clamp(gain, 0, 1.5);
}

// Detect when the user adopted a new video candidate on the storyboard canvas
// so we can show a non-destructive confirmation banner instead of silently overwriting trims.
export function detectCanvasShotUpdates(clips = [], latestAdoptedShots = []) {
  const latestMap = new Map(latestAdoptedShots.filter((s) => s?.shotId && s?.url).map((s) => [s.shotId, s]));
  const updates = [];
  const seen = new Set();
  for (const clip of clips) {
    const latest = latestMap.get(clip.shotId);
    if (!latest || seen.has(clip.shotId)) continue;
    if (latest.url !== clip.url) {
      seen.add(clip.shotId);
      updates.push({
        shotId: clip.shotId,
        oldUrl: clip.url,
        newUrl: latest.url,
        newDuration: latest.durationSeconds || latest.duration || clip.sourceDuration
      });
    }
  }
  // Also detect newly generated shots that don't exist in the timeline yet.
  const existingShots = new Set(clips.map((c) => c.shotId));
  const addedShots = latestAdoptedShots
    .filter((s) => s?.shotId && s?.url && !existingShots.has(s.shotId))
    .map((s) => ({
      shotId: s.shotId,
      oldUrl: "",
      newUrl: s.url,
      newDuration: s.durationSeconds || s.duration || 5,
      isNewShot: true
    }));
  return [...updates, ...addedShots];
}

export function applyCanvasShotSync(timeline, shotIdsToSync, latestAdoptedShots = []) {
  const next = cloneTimeline(timeline);
  const syncSet = new Set(shotIdsToSync);
  const latestMap = new Map(latestAdoptedShots.filter((s) => s?.shotId && s?.url).map((s) => [s.shotId, s]));
  const existingShots = new Set();

  next.clips = next.clips.map((clip, idx) => {
    existingShots.add(clip.shotId);
    if (!syncSet.has(clip.shotId)) return clip;
    const latest = latestMap.get(clip.shotId);
    if (!latest) return clip;
    const newDur = Math.max(TIMELINE_MIN_CLIP_DURATION, roundSec(latest.durationSeconds || latest.duration || clip.sourceDuration));
    if (clip.isHookCopy) {
      const trimStart = clamp(clip.trimStart, 0, Math.max(0, newDur - TIMELINE_MIN_CLIP_DURATION));
      const trimEnd = clamp(clip.trimEnd, Math.min(newDur, roundSec(trimStart + TIMELINE_MIN_CLIP_DURATION)), newDur);
      return normalizeClip({ ...clip, url: latest.url, sourceDuration: newDur, trimStart, trimEnd }, idx);
    }
    return normalizeClip({
      ...clip,
      url: latest.url,
      sourceDuration: newDur,
      trimStart: 0,
      trimEnd: newDur
    }, idx);
  });

  // Insert newly generated shots at their authoritative storyboard position (e.g. recovered A06 between A05 and A07).
  const shotRank = new Map(latestAdoptedShots.map((s, i) => [s.shotId, i]));
  for (const shot of latestAdoptedShots) {
    if (!shot?.shotId || !shot?.url || existingShots.has(shot.shotId) || !syncSet.has(shot.shotId)) continue;
    const dur = Math.max(TIMELINE_MIN_CLIP_DURATION, roundSec(shot.durationSeconds || shot.duration || 5));
    const targetRank = shotRank.get(shot.shotId) ?? Infinity;
    let insertIdx = next.clips.length;
    for (let i = 0; i < next.clips.length; i += 1) {
      const clip = next.clips[i];
      if (clip.isHookCopy) continue;
      const r = shotRank.get(clip.shotId);
      if (r !== undefined && r > targetRank) {
        insertIdx = i;
        break;
      }
    }
    const created = normalizeClip({
      id: makeUniqueClipId(next.clips, `clip-${shot.shotId}`),
      shotId: shot.shotId,
      label: shot.shotId,
      url: shot.url,
      sourceDuration: dur,
      trimStart: 0,
      trimEnd: dur,
      speed: 1,
      volume: 1,
      isHookCopy: false
    }, insertIdx);
    next.clips.splice(insertIdx, 0, created);
  }
  return next;
}

export function makeUniqueClipId(clips = [], prefix = "clip") {
  const ids = new Set(clips.map((c) => c.id));
  let seq = clips.length + 1;
  while (ids.has(`${prefix}-${seq}`)) seq += 1;
  return `${prefix}-${seq}`;
}

export function trimClip(timeline, clipId, { trimStart, trimEnd }) {
  const next = cloneTimeline(timeline);
  const idx = next.clips.findIndex((c) => c.id === clipId);
  if (idx < 0) return next;
  const clip = next.clips[idx];
  const nextStart = trimStart !== undefined ? clamp(roundSec(trimStart), 0, Math.max(0, clip.sourceDuration - TIMELINE_MIN_CLIP_DURATION)) : clip.trimStart;
  const nextEnd = trimEnd !== undefined ? clamp(roundSec(trimEnd), Math.min(clip.sourceDuration, roundSec(nextStart + TIMELINE_MIN_CLIP_DURATION)), clip.sourceDuration) : clip.trimEnd;
  const finalStart = Math.min(nextStart, Math.max(0, roundSec(nextEnd - TIMELINE_MIN_CLIP_DURATION)));
  next.clips[idx] = normalizeClip({ ...clip, trimStart: finalStart, trimEnd: nextEnd }, idx);
  return next;
}

export function setClipSpeed(timeline, clipId, speed) {
  const next = cloneTimeline(timeline);
  const idx = next.clips.findIndex((c) => c.id === clipId);
  if (idx < 0) return next;
  next.clips[idx] = normalizeClip({ ...next.clips[idx], speed: clamp(roundSec(speed), TIMELINE_MIN_SPEED, TIMELINE_MAX_SPEED) }, idx);
  return next;
}

export function setClipVolume(timeline, clipId, volume) {
  const next = cloneTimeline(timeline);
  const idx = next.clips.findIndex((c) => c.id === clipId);
  if (idx < 0) return next;
  next.clips[idx] = normalizeClip({ ...next.clips[idx], volume: clamp(roundSec(volume), 0, 2) }, idx);
  return next;
}

export function moveClip(timeline, fromIndex, toIndex) {
  const next = cloneTimeline(timeline);
  if (fromIndex < 0 || fromIndex >= next.clips.length) return next;
  const target = clamp(Math.round(toIndex), 0, next.clips.length - 1);
  if (fromIndex === target) return next;
  const [moved] = next.clips.splice(fromIndex, 1);
  next.clips.splice(target, 0, moved);
  return next;
}

export function deleteClip(timeline, clipId) {
  const next = cloneTimeline(timeline);
  next.clips = next.clips.filter((c) => c.id !== clipId);
  return next;
}

export function appendShotClip(timeline, shot) {
  if (!shot?.url) return cloneTimeline(timeline);
  const next = cloneTimeline(timeline);
  const dur = Math.max(TIMELINE_MIN_CLIP_DURATION, roundSec(shot.durationSeconds || shot.duration || 5));
  const clip = normalizeClip({
    id: makeUniqueClipId(next.clips, `clip-${shot.shotId}`),
    shotId: shot.shotId,
    label: shot.shotId,
    url: shot.url,
    sourceDuration: dur,
    trimStart: 0,
    trimEnd: dur,
    speed: 1,
    volume: 1,
    isHookCopy: false
  }, next.clips.length);
  next.clips.push(clip);
  return { timeline: next, createdClipId: clip.id };
}

export function splitClipAtTimelineTime(timeline, timelineTime) {
  const next = cloneTimeline(timeline);
  const hit = findClipAtTimelineTime(next.clips, timelineTime);
  if (!hit) return { timeline: next, split: false, newClipId: null };
  const clip = next.clips[hit.index];
  const cutSource = roundSec(hit.sourceTime);
  if (cutSource - clip.trimStart < TIMELINE_MIN_CLIP_DURATION || clip.trimEnd - cutSource < TIMELINE_MIN_CLIP_DURATION) {
    return { timeline: next, split: false, newClipId: null };
  }
  const firstHalf = normalizeClip({ ...clip, trimEnd: cutSource }, hit.index);
  const newClipId = makeUniqueClipId(next.clips, `clip-${clip.shotId}`);
  const secondHalf = normalizeClip({
    ...clip,
    id: newClipId,
    label: clip.label.includes("·") ? clip.label : `${clip.shotId} · 2`,
    trimStart: cutSource
  }, hit.index + 1);
  next.clips.splice(hit.index, 1, firstHalf, secondHalf);
  return { timeline: next, split: true, newClipId };
}

export function duplicateSegmentToFront(timeline, sourceClipId, { localStart, localEnd, sourceStart, sourceEnd, label } = {}) {
  const next = cloneTimeline(timeline);
  const source = next.clips.find((c) => c.id === sourceClipId);
  if (!source) return { timeline: next, createdClipId: null };
  let rawStart = source.trimStart;
  let rawEnd = Math.min(source.trimEnd, rawStart + 3.0);
  if (Number.isFinite(Number(sourceStart)) && Number.isFinite(Number(sourceEnd)) && Number(sourceEnd) > Number(sourceStart)) {
    rawStart = Number(sourceStart);
    rawEnd = Number(sourceEnd);
  } else {
    if (localStart !== undefined) rawStart = source.trimStart + Number(localStart) * source.speed;
    if (localEnd !== undefined) rawEnd = source.trimStart + Number(localEnd) * source.speed;
  }
  const trimStart = clamp(roundSec(rawStart), 0, Math.max(0, source.sourceDuration - TIMELINE_MIN_CLIP_DURATION));
  const trimEnd = clamp(roundSec(rawEnd), Math.min(source.sourceDuration, roundSec(trimStart + TIMELINE_MIN_CLIP_DURATION)), source.sourceDuration);
  const createdClipId = makeUniqueClipId(next.clips, `hook-${source.shotId}`);
  const hookClip = normalizeClip({
    id: createdClipId,
    shotId: source.shotId,
    label: label || `${source.shotId} · 片头钩子`,
    url: source.url,
    sourceDuration: source.sourceDuration,
    trimStart,
    trimEnd,
    speed: 1,
    volume: source.volume,
    isHookCopy: true
  }, 0);
  next.clips.unshift(hookClip);
  return { timeline: next, createdClipId };
}

// Resolve an issue's authoritative source-media coordinates [sourceStart, sourceEnd]
// so earlier trims, speed changes, or hook insertions NEVER drift downstream AI issues.
export function resolveIssueSourceRange(issue, fallbackClip = null) {
  if (!issue) return null;
  if (Number.isFinite(Number(issue.sourceStart)) && Number.isFinite(Number(issue.sourceEnd)) && Number(issue.sourceEnd) > Number(issue.sourceStart)) {
    return { sourceStart: roundSec(issue.sourceStart), sourceEnd: roundSec(issue.sourceEnd) };
  }
  if (Number.isFinite(Number(issue.shotLocalStart)) && Number.isFinite(Number(issue.shotLocalEnd)) && Number(issue.shotLocalEnd) > Number(issue.shotLocalStart)) {
    return { sourceStart: roundSec(issue.shotLocalStart), sourceEnd: roundSec(issue.shotLocalEnd) };
  }
  if (fallbackClip && Number.isFinite(Number(issue.timelineStart)) && Number.isFinite(Number(issue.timelineEnd))) {
    const start = clamp(roundSec(fallbackClip.trimStart + Math.max(0, Number(issue.timelineStart) - fallbackClip.timelineStart) * fallbackClip.speed), 0, fallbackClip.sourceDuration);
    const end = clamp(roundSec(fallbackClip.trimStart + Math.max(0, Number(issue.timelineEnd) - fallbackClip.timelineStart) * fallbackClip.speed), start, fallbackClip.sourceDuration);
    if (end > start) return { sourceStart: start, sourceEnd: end };
  }
  return null;
}

// Map an AI issue onto its LIVE current clip and timelineStart..timelineEnd after any prior edits.
export function resolveIssueLiveRange(clips = [], issue) {
  if (!issue) return null;
  const layout = computeTimelineLayout(clips);
  const candidates = layout.clips.filter((c) => {
    if (issue.clipId && c.id === issue.clipId) return true;
    return c.shotId === issue.shotId && !c.isHookCopy;
  });
  const ordered = [
    ...candidates.filter((c) => c.id === issue.clipId),
    ...candidates.filter((c) => c.id !== issue.clipId)
  ];
  const src = resolveIssueSourceRange(issue, ordered[0] || null);
  if (src) {
    for (const clip of ordered) {
      const ovStart = Math.max(clip.trimStart, src.sourceStart);
      const ovEnd = Math.min(clip.trimEnd, src.sourceEnd);
      if (ovEnd - ovStart >= 0.05) {
        const timelineStart = roundSec(clip.timelineStart + (ovStart - clip.trimStart) / clip.speed);
        const timelineEnd = roundSec(clip.timelineStart + (ovEnd - clip.trimStart) / clip.speed);
        return {
          clip,
          sourceStart: roundSec(ovStart),
          sourceEnd: roundSec(ovEnd),
          timelineStart,
          timelineEnd
        };
      }
    }
  }
  // Fallback when clip was already trimmed away or only global timeline coords exist
  const fallbackClip = ordered[0] || layout.clips.find((c) => c.shotId === issue.shotId) || null;
  return {
    clip: fallbackClip,
    sourceStart: src?.sourceStart ?? 0,
    sourceEnd: src?.sourceEnd ?? 0,
    timelineStart: roundSec(fallbackClip ? clamp(issue.timelineStart, fallbackClip.timelineStart, fallbackClip.timelineEnd) : issue.timelineStart),
    timelineEnd: roundSec(fallbackClip ? clamp(issue.timelineEnd, fallbackClip.timelineStart, fallbackClip.timelineEnd) : issue.timelineEnd),
    outOfVisibleTrim: Boolean(src && ordered.length > 0)
  };
}

// Deterministic speech-safety guard for AI "trim" issues:
// Ensures automated trimming NEVER slices through character dialogue, vocalizations, or laughter.
export function guardTrimRangeAgainstAudio({
  sourceStart,
  sourceEnd,
  clipTrimStart,
  clipTrimEnd,
  activeAudioRanges = [],
  dialogueRanges = [],
  breathPadSec = 0.15
}) {
  const start = roundSec(sourceStart);
  const end = roundSec(sourceEnd);
  const minSafeTrim = 0.45;
  const tol = 0.35;

  // Build protected intervals:
  // 1. All storyboard dialogue/vocalization intervals
  // 2. All detected audio bursts >= 0.40s (speech/laughter), excluding a tiny <=0.45s door/ambient click right at clipTrimEnd
  const protectedIntervals = [];
  for (const d of dialogueRanges || []) {
    const s = roundSec(d?.start);
    const e = roundSec(d?.end);
    if (e > s) protectedIntervals.push({ start: s, end: e, label: d.label || "台词" });
  }
  for (const a of activeAudioRanges || []) {
    const s = roundSec(a?.start);
    const e = roundSec(a?.end);
    const dur = e - s;
    const isTinyEndClick = Math.abs(e - clipTrimEnd) <= 0.15 && dur <= 0.45;
    if (dur >= 0.4 && !isTinyEndClick) {
      protectedIntervals.push({ start: s, end: e, label: "人声/有声段" });
    }
  }

  const overlapping = protectedIntervals
    .filter((b) => (b.end + breathPadSec) > start && (b.start - breathPadSec) < end)
    .sort((a, b) => a.start - b.start);

  if (!overlapping.length) {
    return { sourceStart: start, sourceEnd: end, adjusted: false, speechProtected: false, speechGuardNote: "" };
  }

  const atStart = start - clipTrimStart <= tol;
  const atEnd = clipTrimEnd - end <= tol;
  const descRange = (b) => `${b.start.toFixed(2)}s–${b.end.toFixed(2)}s`;

  if (atEnd && !atStart) {
    const lastVoice = overlapping[overlapping.length - 1];
    const safeStart = roundSec(lastVoice.end + breathPadSec);
    if (end - safeStart >= minSafeTrim) {
      return {
        sourceStart: safeStart,
        sourceEnd: end,
        adjusted: true,
        speechProtected: false,
        speechGuardNote: `已自动避开有声/人声区间（${descRange(lastVoice)}），裁剪起点已后移至 ${safeStart.toFixed(2)}s。`
      };
    }
    return {
      sourceStart: start,
      sourceEnd: end,
      adjusted: false,
      speechProtected: true,
      speechGuardNote: `该裁剪区间包含人物说话/人声（${descRange(lastVoice)}），已锁定防一键误裁剪，请先试听后再手动微调。`
    };
  }

  if (atStart && !atEnd) {
    const firstVoice = overlapping[0];
    const safeEnd = roundSec(firstVoice.start - breathPadSec);
    if (safeEnd - start >= minSafeTrim) {
      return {
        sourceStart: start,
        sourceEnd: safeEnd,
        adjusted: true,
        speechProtected: false,
        speechGuardNote: `已自动避开有声/人声区间（${descRange(firstVoice)}），裁剪终点已提前至 ${safeEnd.toFixed(2)}s。`
      };
    }
    return {
      sourceStart: start,
      sourceEnd: end,
      adjusted: false,
      speechProtected: true,
      speechGuardNote: `该裁剪区间包含人物说话/人声（${descRange(firstVoice)}），已锁定防一键误裁剪，请先试听后再手动微调。`
    };
  }

  // Middle cut or whole-clip trim overlapping speech: refuse blind auto-trim
  const firstVoice = overlapping[0];
  return {
    sourceStart: start,
    sourceEnd: end,
    adjusted: false,
    speechProtected: true,
    speechGuardNote: `该裁剪区间包含人物说话/人声（${descRange(firstVoice)}），已锁定防一键误裁剪，请先试听后再手动微调。`
  };
}

// Cap AI speed-up recommendations based on whether the segment contains dialogue/active speech.
// Speech/dialogue keeps a warm natural 1.04x-1.08x; silent/action segments can use 1.10x-1.30x.
export function computeSafeSpeedForSegment({
  suggestedSpeed = null,
  sourceStart = 0,
  sourceEnd = 0,
  activeAudioRanges = [],
  dialogueRanges = [],
  breathPadSec = 0.1
}) {
  const s = roundSec(sourceStart);
  const e = roundSec(sourceEnd);
  const hasDialogue = (dialogueRanges || []).some((d) => roundSec(d?.end) + breathPadSec > s && roundSec(d?.start) - breathPadSec < e);
  const hasVoiceBurst = (activeAudioRanges || []).some((a) => {
    const as = roundSec(a?.start);
    const ae = roundSec(a?.end);
    return (ae - as) >= 0.4 && (ae + breathPadSec) > s && (as - breathPadSec) < e;
  });
  const parsed = Number(suggestedSpeed);
  if (hasDialogue || hasVoiceBurst) {
    const safeSpeed = Number.isFinite(parsed) && parsed > 1.01
      ? clamp(roundSec(parsed), 1.04, 1.08)
      : 1.06;
    return { speed: safeSpeed, speechCapped: true };
  }
  const fastSpeed = Number.isFinite(parsed) && parsed > 1.01
    ? clamp(roundSec(parsed), 1.1, 1.3)
    : 1.22;
  return { speed: fastSpeed, speechCapped: false };
}

export function addBgmDuckRange(timeline, { start, end, gain = 0, label = "定格静音留白" }) {
  const next = cloneTimeline(timeline);
  if (!next.bgm) return { timeline: next, added: false, reason: "请先在左侧「素材」区上传 BGM 音轨，再添加静音留白点。" };
  const safeStart = Math.max(0, roundSec(start));
  const safeEnd = Math.max(roundSec(safeStart + 0.3), roundSec(end));
  const id = `duck-${Date.now().toString(36)}-${(next.bgm.duckRanges.length + 1)}`;
  next.bgm.duckRanges.push({
    id,
    start: safeStart,
    end: safeEnd,
    gain: clamp(roundSec(gain), 0, 1),
    label: String(label || "静音留白").slice(0, 40)
  });
  next.bgm.duckRanges.sort((a, b) => a.start - b.start);
  return { timeline: next, added: true, duckId: id };
}

export function removeBgmDuckRange(timeline, duckId) {
  const next = cloneTimeline(timeline);
  if (!next.bgm) return next;
  next.bgm.duckRanges = next.bgm.duckRanges.filter((d) => d.id !== duckId);
  return next;
}

// One-click adopt for AI review annotations on the timeline.
export function applyAiIssueToTimeline(timeline, issueId) {
  const next = cloneTimeline(timeline);
  const issues = next.review?.issues || [];
  const issue = issues.find((item) => item.id === issueId);
  if (!issue) return { timeline: next, applied: false, message: "未找到对应 AI 建议。" };

  if (issue.action === "replace") {
    return {
      timeline: next,
      applied: false,
      jumpToShotId: issue.shotId,
      message: `已定位到画布中的 ${issue.shotId}，重抽并采用新样片后返回剪辑即可一键同步。`
    };
  }

  const live = resolveIssueLiveRange(next.clips, issue);
  const targetClip = live?.clip || null;

  if (!targetClip && issue.action !== "audio") {
    return { timeline: next, applied: false, message: `时间轴上已找不到对应镜头 ${issue.shotId}。` };
  }

  if (issue.action === "hook") {
    const src = resolveIssueSourceRange(issue, targetClip);
    if (!src) return { timeline: next, applied: false, message: "无法解析该高光片段的时间范围。" };
    const hookStart = clamp(src.sourceStart, 0, Math.max(0, targetClip.sourceDuration - TIMELINE_MIN_CLIP_DURATION));
    const hookEnd = clamp(Math.min(src.sourceEnd, hookStart + 3.5), Math.min(targetClip.sourceDuration, roundSec(hookStart + TIMELINE_MIN_CLIP_DURATION)), targetClip.sourceDuration);
    const { timeline: updated, createdClipId } = duplicateSegmentToFront(next, targetClip.id, {
      sourceStart: hookStart,
      sourceEnd: hookEnd,
      label: `${targetClip.shotId} · 钩子前置`
    });
    markIssueStatus(updated, issueId, "applied");
    return {
      timeline: updated,
      applied: true,
      selectedClipId: createdClipId,
      message: `已将 ${targetClip.shotId} 高光（原片 ${formatShortSec(hookStart)}–${formatShortSec(hookEnd)}，共 ${roundSec(hookEnd - hookStart)}s）复制放到片头 0 秒处。`
    };
  }

  if (issue.action === "trim") {
    if (issue.speechProtected) {
      return {
        timeline: next,
        applied: false,
        message: issue.speechGuardNote || `该片段包含人物说话/人声，已锁定防一键误裁剪，请先试听后手动微调。`
      };
    }
    const idx = next.clips.findIndex((c) => c.id === targetClip.id);
    const clip = next.clips[idx];
    const src = resolveIssueSourceRange(issue, targetClip);
    if (!src) return { timeline: next, applied: false, message: "无法解析该裁剪区间。" };
    const cutStartSrc = clamp(roundSec(src.sourceStart), clip.trimStart, clip.trimEnd);
    const cutEndSrc = clamp(roundSec(src.sourceEnd), cutStartSrc, clip.trimEnd);
    if (cutEndSrc - cutStartSrc < 0.15) {
      return { timeline: next, applied: false, message: `${targetClip.shotId} 对应冗余区间已被裁剪，无需重复操作。` };
    }
    const tol = 0.35;
    const atStart = cutStartSrc - clip.trimStart <= tol;
    const atEnd = clip.trimEnd - cutEndSrc <= tol;

    if (atStart && atEnd) {
      // Whole clip marked redundant -> remove if >1 clips remain, else refuse
      if (next.clips.length > 1) {
        next.clips.splice(idx, 1);
      } else {
        return { timeline: next, applied: false, message: "时间轴只剩最后一个镜头，无法整段删除。" };
      }
    } else if (atStart) {
      next.clips[idx] = normalizeClip({ ...clip, trimStart: Math.min(cutEndSrc, roundSec(clip.trimEnd - TIMELINE_MIN_CLIP_DURATION)) }, idx);
    } else if (atEnd) {
      next.clips[idx] = normalizeClip({ ...clip, trimEnd: Math.max(cutStartSrc, roundSec(clip.trimStart + TIMELINE_MIN_CLIP_DURATION)) }, idx);
    } else {
      // Cut out a middle section cleanly by splitting into before + after clips
      const beforeDur = cutStartSrc - clip.trimStart;
      const afterDur = clip.trimEnd - cutEndSrc;
      if (beforeDur < TIMELINE_MIN_CLIP_DURATION && afterDur < TIMELINE_MIN_CLIP_DURATION) {
        return { timeline: next, applied: false, message: "裁剪后剩余片段过短，请手动微调起止点。" };
      }
      const pieces = [];
      if (beforeDur >= TIMELINE_MIN_CLIP_DURATION) {
        pieces.push(normalizeClip({ ...clip, trimEnd: cutStartSrc }, idx));
      }
      if (afterDur >= TIMELINE_MIN_CLIP_DURATION) {
        pieces.push(normalizeClip({
          ...clip,
          id: pieces.length ? makeUniqueClipId(next.clips, `clip-${clip.shotId}`) : clip.id,
          label: pieces.length ? `${clip.shotId} · 后段` : clip.label,
          trimStart: cutEndSrc
        }, idx + pieces.length));
      }
      next.clips.splice(idx, 1, ...pieces);
    }
    markIssueStatus(next, issueId, "applied");
    return {
      timeline: next,
      applied: true,
      message: `已裁剪 ${targetClip.shotId} 冗余片段（原片 ${formatShortSec(cutStartSrc)}–${formatShortSec(cutEndSrc)}）。${issue.speechGuardNote ? " " + issue.speechGuardNote : ""}`
    };
  }

  if (issue.action === "speed") {
    const suggestedMatch = String(issue.suggestion || "").match(/(1\.\d{1,2})\s*[xX倍]/);
    const parsedFromText = suggestedMatch ? clamp(roundSec(Number(suggestedMatch[1])), 1.04, 1.6) : 1.22;
    const explicit = Number(issue.recommendedSpeed);
    const targetSpeed = Number.isFinite(explicit) && explicit >= 1.02
      ? clamp(roundSec(explicit), 1.04, 1.6)
      : parsedFromText;
    const idx = next.clips.findIndex((c) => c.id === targetClip.id);
    const clip = next.clips[idx];
    const src = resolveIssueSourceRange(issue, targetClip);
    if (!src) return { timeline: next, applied: false, message: "无法解析该变速区间。" };
    const segStartSrc = clamp(roundSec(src.sourceStart), clip.trimStart, clip.trimEnd);
    const segEndSrc = clamp(roundSec(src.sourceEnd), segStartSrc, clip.trimEnd);
    const coversWhole = (segStartSrc - clip.trimStart <= 0.4) && (clip.trimEnd - segEndSrc <= 0.4);

    if (coversWhole || segEndSrc - segStartSrc < 0.8) {
      next.clips[idx] = normalizeClip({ ...clip, speed: targetSpeed }, idx);
    } else {
      // Split out the exact slow sub-segment and speed only that segment!
      const pieces = [];
      if (segStartSrc - clip.trimStart >= TIMELINE_MIN_CLIP_DURATION) {
        pieces.push(normalizeClip({ ...clip, trimEnd: segStartSrc }, idx));
      }
      pieces.push(normalizeClip({
        ...clip,
        id: pieces.length ? makeUniqueClipId(next.clips, `clip-${clip.shotId}`) : clip.id,
        label: `${clip.shotId} · ${targetSpeed}x`,
        trimStart: segStartSrc,
        trimEnd: segEndSrc,
        speed: targetSpeed
      }, idx + pieces.length));
      if (clip.trimEnd - segEndSrc >= TIMELINE_MIN_CLIP_DURATION) {
        pieces.push(normalizeClip({
          ...clip,
          id: makeUniqueClipId([...next.clips, ...pieces], `clip-${clip.shotId}`),
          label: `${clip.shotId} · 后段`,
          trimStart: segEndSrc
        }, idx + pieces.length));
      }
      next.clips.splice(idx, 1, ...pieces);
    }
    markIssueStatus(next, issueId, "applied");
    return {
      timeline: next,
      applied: true,
      message: `已对 ${targetClip.shotId} 原片 ${formatShortSec(segStartSrc)}–${formatShortSec(segEndSrc)} 应用 ${targetSpeed}x 提速。`
    };
  }

  if (issue.action === "audio") {
    const startSec = live ? live.timelineStart : issue.timelineStart;
    const endSec = live ? live.timelineEnd : issue.timelineEnd;
    const res = addBgmDuckRange(next, {
      start: startSec,
      end: endSec,
      gain: 0,
      label: issue.title || "定格静音留白"
    });
    if (!res.added) return { timeline: next, applied: false, message: res.reason };
    markIssueStatus(res.timeline, issueId, "applied");
    return {
      timeline: res.timeline,
      applied: true,
      message: `已在 ${formatShortSec(startSec)}–${formatShortSec(endSec)} 添加 BGM 静音留白点。`
    };
  }

  return { timeline: next, applied: false, message: "暂不支持该类型自动应用。" };
}

export function setAiIssueStatus(timeline, issueId, status) {
  const next = cloneTimeline(timeline);
  markIssueStatus(next, issueId, status);
  return next;
}

export function applyAllSafeAiIssues(timeline) {
  let current = cloneTimeline(timeline);
  const issues = current.review?.issues || [];
  let appliedCount = 0;
  let skippedCount = 0;

  for (const issue of issues) {
    if (!issue || issue.status !== "pending") continue;
    if (issue.action === "replace" || issue.speechProtected || (issue.action === "audio" && !current.bgm)) {
      skippedCount += 1;
      continue;
    }
    const res = applyAiIssueToTimeline(current, issue.id);
    if (res.applied) {
      current = res.timeline;
      appliedCount += 1;
    } else {
      skippedCount += 1;
    }
  }
  return { timeline: current, appliedCount, skippedCount };
}

function markIssueStatus(timeline, issueId, status) {
  if (!timeline?.review?.issues) return;
  const target = timeline.review.issues.find((item) => item.id === issueId);
  if (target) target.status = status;
}

// Compute where an AI issue sits inside each clip in percentage terms for rendering color bands.
// Uses immutable source-video coordinates so earlier trims or hook copies NEVER drift downstream bands!
export function projectIssuesOntoClips(clips = [], issues = []) {
  const layout = computeTimelineLayout(clips);
  const byClipId = new Map(layout.clips.map((c) => [c.id, []]));
  for (const issue of issues || []) {
    if (!issue || issue.status === "ignored") continue;
    const src = resolveIssueSourceRange(issue, null);
    for (const clip of layout.clips) {
      if (clip.isHookCopy && issue.clipId !== clip.id) continue;
      if (issue.shotId && clip.shotId !== issue.shotId && issue.clipId !== clip.id) continue;

      if (src) {
        const srcLen = Math.max(TIMELINE_MIN_CLIP_DURATION, clip.trimEnd - clip.trimStart);
        const ovStart = Math.max(clip.trimStart, src.sourceStart);
        const ovEnd = Math.min(clip.trimEnd, src.sourceEnd);
        if (ovEnd - ovStart <= 0.05) continue;
        const leftPct = clamp(((ovStart - clip.trimStart) / srcLen) * 100, 0, 100);
        const widthPct = clamp(((ovEnd - ovStart) / srcLen) * 100, 1, 100 - leftPct);
        const liveStart = roundSec(clip.timelineStart + (ovStart - clip.trimStart) / clip.speed);
        const liveEnd = roundSec(clip.timelineStart + (ovEnd - clip.trimStart) / clip.speed);
        byClipId.get(clip.id).push({
          issue,
          overlapStart: liveStart,
          overlapEnd: liveEnd,
          leftPct: Math.round(leftPct * 100) / 100,
          widthPct: Math.round(widthPct * 100) / 100,
          colorName: TIMELINE_AI_ACTIONS[issue.action]?.colorName || "red"
        });
      } else {
        const start = Number(issue.timelineStart);
        const end = Number(issue.timelineEnd);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        const overlapStart = Math.max(clip.timelineStart, start);
        const overlapEnd = Math.min(clip.timelineEnd, end);
        if (overlapEnd - overlapStart <= 0.05) continue;
        const leftPct = clamp(((overlapStart - clip.timelineStart) / clip.effectiveDuration) * 100, 0, 100);
        const widthPct = clamp(((overlapEnd - overlapStart) / clip.effectiveDuration) * 100, 1, 100 - leftPct);
        byClipId.get(clip.id).push({
          issue,
          overlapStart: roundSec(overlapStart),
          overlapEnd: roundSec(overlapEnd),
          leftPct: Math.round(leftPct * 100) / 100,
          widthPct: Math.round(widthPct * 100) / 100,
          colorName: TIMELINE_AI_ACTIONS[issue.action]?.colorName || "red"
        });
      }
    }
  }
  return byClipId;
}
