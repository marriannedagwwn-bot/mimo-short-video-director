// Pure shared timeline state & deterministic editing operations for the Canvas Timeline Editor.
// Used by both the browser UI and Node tests/backend validation.

export const TIMELINE_SCHEMA_VERSION = 1;
export const TIMELINE_MIN_CLIP_DURATION = 0.25;
export const TIMELINE_MIN_SPEED = 0.5;
export const TIMELINE_MAX_SPEED = 2.0;

export const TIMELINE_EXPORT_RESOLUTION_SPECS = Object.freeze({
  "1080p": Object.freeze({ id: "1080p", label: "1080P", longEdge: 1920, shortEdge: 1080, videoBitrate: "12000k" }),
  "2k": Object.freeze({ id: "2k", label: "2K", longEdge: 2560, shortEdge: 1440, videoBitrate: "20000k" }),
  "4k": Object.freeze({ id: "4k", label: "4K", longEdge: 3840, shortEdge: 2160, videoBitrate: "35000k" })
});

export const TIMELINE_EXPORT_RESOLUTION_CHOICES = Object.freeze([
  Object.freeze({ id: "auto", label: "自动（跟随素材）" }),
  TIMELINE_EXPORT_RESOLUTION_SPECS["1080p"],
  TIMELINE_EXPORT_RESOLUTION_SPECS["2k"],
  TIMELINE_EXPORT_RESOLUTION_SPECS["4k"]
]);

export function normalizeTimelineExportResolution(raw = "auto", { strict = false } = {}) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!text || text === "auto") return "auto";
  if (Object.hasOwn(TIMELINE_EXPORT_RESOLUTION_SPECS, text)) return text;
  if (strict) {
    throw new RangeError(`不支持的导出分辨率：${raw}（仅支持 auto / 1080p / 2k / 4k）`);
  }
  return "auto";
}

export function inferTimelineSourceResolution(clips = []) {
  let maxLongEdge = 0;
  for (const clip of clips || []) {
    const w = Number(clip?.width) || 0;
    const h = Number(clip?.height) || 0;
    const longEdge = Math.max(w, h);
    if (longEdge > maxLongEdge) maxLongEdge = longEdge;
  }
  if (maxLongEdge > 3000) return "4k";
  if (maxLongEdge > 2000) return "2k";
  return "1080p";
}

export function resolveTimelineExportSpec({ resolution = "auto", clips = [], targetAspectRatio = "" } = {}) {
  const requested = normalizeTimelineExportResolution(resolution, { strict: true });
  const resolvedId = requested === "auto" ? inferTimelineSourceResolution(clips) : requested;
  const spec = TIMELINE_EXPORT_RESOLUTION_SPECS[resolvedId];
  const aspect = String(targetAspectRatio || "").trim();
  const firstWithDims = (clips || []).find((c) => Number(c?.width) > 0 && Number(c?.height) > 0) || {};
  const portrait = aspect === "9:16" || (aspect !== "16:9" && Number(firstWithDims.height) > Number(firstWithDims.width));
  return {
    requested,
    resolution: spec.id,
    label: spec.label,
    width: portrait ? spec.shortEdge : spec.longEdge,
    height: portrait ? spec.longEdge : spec.shortEdge,
    videoBitrate: spec.videoBitrate
  };
}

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
    lastExport: null
  };
}

export function cloneTimeline(timeline) {
  return structuredClone({
    schema: TIMELINE_SCHEMA_VERSION,
    clips: Array.isArray(timeline?.clips) ? timeline.clips.map((c, i) => normalizeClip(c, i)) : [],
    bgm: normalizeBgm(timeline?.bgm),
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

export function addBgmDuckRange(timeline, { start, end, gain = 0, label = "定格静音留白" }) {
  const next = cloneTimeline(timeline);
  if (!next.bgm) return { timeline: next, added: false, reason: "请先在左侧「素材库」区上传 BGM 音轨，再添加静音留白点。" };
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
