import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  addBgmDuckRange,
  applyAiIssueToTimeline,
  applyAllSafeAiIssues,
  applyCanvasShotSync,
  bgmGainAtTime,
  buildInitialTimeline,
  computeBgmPlaybackTime,
  computeSafeSpeedForSegment,
  computeTimelineLayout,
  deleteClip,
  detectCanvasShotUpdates,
  invalidateStaleLastExport,
  isLastExportFresh,
  moveClip,
  projectIssuesOntoClips,
  setAiIssueStatus,
  setClipSpeed,
  splitClipAtTimelineTime,
  timelineSignature,
  trimClip
} from "../public/timeline-editor-model.js";
import {
  buildFfmpegTimelineArgs,
  buildTimelineReviewPrompts,
  createTimelineEditorService,
  probeMediaFile,
  resolveTrustedTimelineMediaPath,
  validateAndNormalizeTimelineReview
} from "../src/timeline-editor-service.js";

const execFileAsync = promisify(execFile);

test("timeline model: auto-collect, trim, split, reorder, speed, and delete guard", () => {
  const initial = buildInitialTimeline([
    { shotId: "A01", url: "/generated-videos/p/r/v/a01.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/generated-videos/p/r/v/a02.mp4", durationSeconds: 10 }
  ]);
  assert.equal(initial.clips.length, 2);
  let layout = computeTimelineLayout(initial.clips);
  assert.equal(layout.totalDuration, 18);
  assert.equal(layout.clips[1].timelineStart, 8);
  assert.equal(layout.clips[1].timelineEnd, 18);

  // Trim A01 tail by 2s
  const trimmed = trimClip(initial, initial.clips[0].id, { trimEnd: 6 });
  layout = computeTimelineLayout(trimmed.clips);
  assert.equal(layout.totalDuration, 16);

  // Split A02 in the middle at t=11 (5s into A02)
  const splitRes = splitClipAtTimelineTime(trimmed, 11);
  assert.equal(splitRes.split, true);
  assert.equal(splitRes.timeline.clips.length, 3);
  assert.equal(splitRes.timeline.clips[1].trimEnd, 5);
  assert.equal(splitRes.timeline.clips[2].trimStart, 5);

  // Speed up 2nd clip to 1.25x (5s / 1.25 = 4s)
  const sped = setClipSpeed(splitRes.timeline, splitRes.timeline.clips[1].id, 1.25);
  layout = computeTimelineLayout(sped.clips);
  assert.equal(layout.clips[1].effectiveDuration, 4);
  assert.equal(layout.totalDuration, 15);

  // Move last clip to front
  const reordered = moveClip(sped, 2, 0);
  assert.equal(reordered.clips[0].id, splitRes.newClipId);

  // Deleting clips works all the way down to an empty timeline (0 clips)
  let oneLeft = deleteClip(reordered, reordered.clips[0].id);
  oneLeft = deleteClip(oneLeft, oneLeft.clips[0].id);
  assert.equal(oneLeft.clips.length, 1);
  const empty = deleteClip(oneLeft, oneLeft.clips[0].id);
  assert.equal(empty.clips.length, 0);
});

test("timeline model: one-click adopt for trim, hook, speed, audio, and replace", () => {
  const base = buildInitialTimeline([
    { shotId: "A01", url: "/v/a01.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/v/a02.mp4", durationSeconds: 10 },
    { shotId: "A06", url: "/v/a06.mp4", durationSeconds: 10 }
  ]);
  base.review = {
    issues: [
      { id: "ISS-01", shotId: "A01", clipId: base.clips[0].id, timelineStart: 6, timelineEnd: 8, action: "trim", title: "拖尾", status: "pending" },
      { id: "ISS-02", shotId: "A02", clipId: base.clips[1].id, timelineStart: 8, timelineEnd: 12, action: "replace", title: "穿帮", status: "pending" },
      { id: "ISS-03", shotId: "A06", clipId: base.clips[2].id, timelineStart: 18, timelineEnd: 21, action: "hook", title: "鼻尖对视", status: "pending" },
      { id: "ISS-04", shotId: "A02", clipId: base.clips[1].id, timelineStart: 12, timelineEnd: 18, action: "speed", suggestion: "做1.25x提速", title: "节奏偏慢", status: "pending" },
      { id: "ISS-05", shotId: "A06", clipId: base.clips[2].id, timelineStart: 20, timelineEnd: 22, action: "audio", title: "定格留白", status: "pending" }
    ]
  };

  // Replace returns jumpToShotId without mutating clips
  const rep = applyAiIssueToTimeline(base, "ISS-02");
  assert.equal(rep.applied, false);
  assert.equal(rep.jumpToShotId, "A02");

  // Trim tail of A01 (6..8s)
  const trimmed = applyAiIssueToTimeline(base, "ISS-01");
  assert.equal(trimmed.applied, true);
  assert.equal(trimmed.timeline.clips[0].trimEnd, 6);
  assert.equal(trimmed.timeline.review.issues[0].status, "applied");

  // Hook copies A06 segment to 0s
  const hooked = applyAiIssueToTimeline(base, "ISS-03");
  assert.equal(hooked.applied, true);
  assert.equal(hooked.timeline.clips[0].shotId, "A06");
  assert.equal(hooked.timeline.clips[0].isHookCopy, true);
  assert.equal(hooked.timeline.clips[0].trimEnd - hooked.timeline.clips[0].trimStart, 3);

  // Speed splits slow sub-segment (12..18s -> 4..10s of A02) and applies 1.25x
  const sped = applyAiIssueToTimeline(base, "ISS-04");
  assert.equal(sped.applied, true);
  const spedPiece = sped.timeline.clips.find((c) => c.speed === 1.25);
  assert.ok(spedPiece);
  assert.equal(spedPiece.trimStart, 4);
  assert.equal(spedPiece.trimEnd, 10);

  // Audio duck fails cleanly when no BGM, succeeds when BGM exists
  const noBgm = applyAiIssueToTimeline(base, "ISS-05");
  assert.equal(noBgm.applied, false);

  const withBgm = { ...base, bgm: { id: "bgm-1", name: "t.mp3", url: "/v/t.mp3", duration: 60, trimStart: 0, trimEnd: 60, volume: 0.4, fadeIn: 0, fadeOut: 0, loop: true, duckRanges: [] } };
  const ducked = applyAiIssueToTimeline(withBgm, "ISS-05");
  assert.equal(ducked.applied, true);
  assert.equal(ducked.timeline.bgm.duckRanges.length, 1);
  assert.equal(bgmGainAtTime(ducked.timeline.bgm, 21, 28), 0);
  assert.equal(bgmGainAtTime(ducked.timeline.bgm, 10, 28), 0.4);
});

test("timeline model: non-destructive canvas sync detection and overlay projection", () => {
  let tl = buildInitialTimeline([
    { shotId: "A01", url: "/v/a01-v1.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/v/a02-v1.mp4", durationSeconds: 9 }
  ]);
  tl = trimClip(tl, tl.clips[0].id, { trimEnd: 6 });

  const updates = detectCanvasShotUpdates(tl.clips, [
    { shotId: "A01", url: "/v/a01-v1.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/v/a02-v2.mp4", durationSeconds: 10 },
    { shotId: "A03", url: "/v/a03-v1.mp4", durationSeconds: 7 }
  ]);
  assert.equal(updates.length, 2);
  assert.equal(updates[0].shotId, "A02");
  assert.equal(updates[1].shotId, "A03");
  assert.equal(updates[1].isNewShot, true);

  // Applying sync only to A02 preserves A01's manual trim
  const synced = applyCanvasShotSync(tl, ["A02"], [
    { shotId: "A01", url: "/v/a01-v1.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/v/a02-v2.mp4", durationSeconds: 10 }
  ]);
  assert.equal(synced.clips[0].trimEnd, 6);
  assert.equal(synced.clips[1].url, "/v/a02-v2.mp4");
  assert.equal(synced.clips[1].sourceDuration, 10);

  // Projecting issues skips ignored and calculates exact leftPct/widthPct
  const projected = projectIssuesOntoClips(synced.clips, [
    { id: "I1", shotId: "A01", clipId: synced.clips[0].id, timelineStart: 3, timelineEnd: 6, action: "trim", status: "pending" },
    { id: "I2", shotId: "A01", clipId: synced.clips[0].id, timelineStart: 0, timelineEnd: 2, action: "hook", status: "ignored" }
  ]);
  const bands = projected.get(synced.clips[0].id);
  assert.equal(bands.length, 1);
  assert.equal(bands[0].leftPct, 50);
  assert.equal(bands[0].widthPct, 50);
  assert.equal(bands[0].colorName, "red");
});

test("timeline review validator clamps cross-shot boundaries and rejects invalid schemas", () => {
  const tl = buildInitialTimeline([
    { shotId: "A01", url: "/v/a01.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/v/a02.mp4", durationSeconds: 10 }
  ]);
  const prompts = buildTimelineReviewPrompts({ title: "测试片", clips: tl.clips, platforms: ["douyin", "bilibili"] });
  assert.match(prompts.userPrompt, /A01: 时间轴 0\.00s - 8\.00s/);
  assert.match(prompts.userPrompt, /抖音、B站/);

  assert.throws(() => validateAndNormalizeTimelineReview({}, tl.clips), /issues/);

  // Cross-boundary issue (6.5 -> 10.0 on A01) gets clamped to A01's [6.5, 8.0]
  const normalized = validateAndNormalizeTimelineReview({
    overallScore: 78,
    hook2sScore: 55,
    hook5sScore: 65,
    summary: "不错",
    issues: [
      { shotId: "A01", timelineStart: 6.5, timelineEnd: 10.0, action: "trim", severity: "high", title: "拖尾" },
      { shotId: "A02", timelineStart: 9.0, timelineEnd: 12.0, action: "unknown_action", title: "应过滤" }
    ]
  }, tl.clips, { model: "gemini-4-hydrogen", thinkingLevel: "high" });

  assert.equal(normalized.issues.length, 1);
  assert.equal(normalized.issues[0].timelineStart, 6.5);
  assert.equal(normalized.issues[0].timelineEnd, 8.0);
  assert.equal(normalized.issues[0].shotLocalEnd, 8.0);
});

test("resolveTrustedTimelineMediaPath blocks traversal, query strings, and symlinks", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "te-sec-"));
  try {
    const validFile = path.join(dir, "shot.mp4");
    await fs.writeFile(validFile, Buffer.alloc(64, 1));
    const linkFile = path.join(dir, "link.mp4");
    await fs.symlink(validFile, linkFile);

    const ok = await resolveTrustedTimelineMediaPath({
      url: "/generated-videos/p/r/v/shot.mp4",
      videoOutputRoot: dir,
      videoPublicBasePath: "/generated-videos/p/r/v",
      allowedExts: [".mp4"]
    });
    assert.equal(ok, await fs.realpath(validFile));

    await assert.rejects(() => resolveTrustedTimelineMediaPath({
      url: "/generated-videos/p/r/v/../etc/passwd.mp4",
      videoOutputRoot: dir,
      videoPublicBasePath: "/generated-videos/p/r/v",
      allowedExts: [".mp4"]
    }), /TIMELINE_MEDIA_UNTRUSTED|层级|越界|不受支持/);

    await assert.rejects(() => resolveTrustedTimelineMediaPath({
      url: "/generated-videos/p/r/v/link.mp4",
      videoOutputRoot: dir,
      videoPublicBasePath: "/generated-videos/p/r/v",
      allowedExts: [".mp4"]
    }), /不可用/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("timeline backend service: load/save, upload-bgm, review stitching, and real ffmpeg 1080p export", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "te-e2e-"));
  const publicDir = path.join(root, "public");
  const runDir = path.join(root, "runs", "proj1", "run1");
  const ns = ["proj1", "run1", "V1"];
  const videoRoot = path.join(publicDir, "generated-videos", ...ns);
  await fs.mkdir(videoRoot, { recursive: true });
  await fs.mkdir(runDir, { recursive: true });

  try {
    // Generate two tiny real 2s MP4 clips and a 3s WAV BGM via ffmpeg
    const clip1Path = path.join(videoRoot, "r1-A01.mp4");
    const clip2Path = path.join(videoRoot, "r1-A02.mp4");
    const wavPath = path.join(root, "bgm.wav");
    const codec = process.platform === "darwin" ? "h264_videotoolbox" : "libx264";

    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "color=c=navy:s=640x360:d=2:r=25",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:v", codec, "-b:v", "800k", "-pix_fmt", "yuv420p", "-c:a", "aac", clip1Path
    ]);
    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "color=c=darkgreen:s=640x360:d=2:r=25",
      "-f", "lavfi", "-i", "sine=frequency=660:duration=2",
      "-c:v", codec, "-b:v", "800k", "-pix_fmt", "yuv420p", "-c:a", "aac", clip2Path
    ]);
    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=3", "-c:a", "pcm_s16le", wavPath
    ]);

    const fakeManifest = {
      latest: { "animationPlan:V1": "r1" },
      artifacts: [{ artifactId: "animationPlan:V1", revision: "r1", status: "current", mediaNamespace: ns.join("/") }],
      metadata: {}
    };
    const fakeStore = {
      readManifest: async () => fakeManifest,
      readArtifactContent: async () => ({ title: "测试短片", productionStrategy: { targetAspectRatio: "16:9" } }),
      runDirectory: () => runDir,
      withRunLock: async (_p, _r, fn) => fn()
    };

    let uploadedVideoSeen = false;
    const service = createTimelineEditorService({
      store: fakeStore,
      workspaces: null,
      publicDir,
      getConfig: () => ({ gemini: { enabled: true, apiKey: "test-key" } }),
      resolveTimelineReviewSetting: () => ({ provider: "Gemini", model: "gemini-4-hydrogen", thinkingLevel: "high" }),
      geminiClientFactory: () => ({
        withUploadedFile: async (spec, action) => {
          const stat = await fs.stat(spec.filePath);
          assert.ok(stat.size > 1000, "stitched preview MP4 should exist and be non-empty");
          uploadedVideoSeen = true;
          return action({ uri: "https://generativelanguage.googleapis.com/v1beta/files/fake", mimeType: "video/mp4" });
        },
        generateJson: async ({ prompt }) => {
          assert.match(prompt, /A01/);
          assert.match(prompt, /A02/);
          return {
            overallScore: 76,
            hook2sScore: 60,
            hook5sScore: 70,
            summary: "节奏不错，建议裁剪尾帧。",
            platformVerdict: { douyin: "前2秒可加钩子", bilibili: "画风好", xiaohongshu: "治愈" },
            issues: [
              { shotId: "A01", timelineStart: 1.0, timelineEnd: 2.0, action: "trim", severity: "medium", title: "A01 尾帧偏长", observation: "蓝色静帧", reason: "偏慢", suggestion: "剪掉后1秒" },
              { shotId: "A02", timelineStart: 2.0, timelineEnd: 3.5, action: "audio", severity: "high", title: "定格静音", observation: "绿色转折", reason: "喜剧反差", suggestion: "静音留白" }
            ]
          };
        }
      })
    });

    const ids = { projectId: "proj1", runId: "run1", variantId: "V1", revision: "r1" };
    const initialLoad = await service.request("load", ids);
    assert.equal(initialLoad.timeline, null);

    // Upload BGM
    const wavBase64 = (await fs.readFile(wavPath)).toString("base64");
    const bgmRes = await service.request("upload-bgm", {
      ...ids,
      filename: "test-bgm.wav",
      dataUrl: `data:audio/wav;base64,${wavBase64}`
    });
    assert.equal(bgmRes.ok, true);
    assert.ok(bgmRes.bgm.duration >= 2.8);

    const tl = buildInitialTimeline([
      { shotId: "A01", url: `/generated-videos/${ns.join("/")}/r1-A01.mp4`, durationSeconds: 2 },
      { shotId: "A02", url: `/generated-videos/${ns.join("/")}/r1-A02.mp4`, durationSeconds: 2 }
    ]);
    tl.bgm = bgmRes.bgm;
    const ducked = addBgmDuckRange(tl, { start: 1.5, end: 2.5, gain: 0, label: "定格留白" }).timeline;

    // Save + Load round-trip
    const saved = await service.request("save", { ...ids, timeline: ducked });
    assert.equal(saved.version, 1);
    const loaded = await service.request("load", ids);
    assert.equal(loaded.timeline.clips.length, 2);
    assert.equal(loaded.timeline.bgm.duckRanges.length, 1);

    // Probe real durations
    const probed = await service.request("probe", { ...ids, clips: ducked.clips });
    assert.equal(probed.clips.length, 2);
    assert.ok(probed.clips[0].sourceDuration >= 1.9);

    // AI review stitches preview + validates JSON + saves review
    const revRes = await service.request("review", { ...ids, clips: ducked.clips, bgm: ducked.bgm });
    assert.equal(uploadedVideoSeen, true);
    assert.equal(revRes.review.issues.length, 2);
    assert.equal(revRes.model, "gemini-4-hydrogen");

    // Export real 1080p MP4 with trimmed clip + speed + BGM + ducking
    const exportClips = setClipSpeed(trimClip(ducked, ducked.clips[0].id, { trimEnd: 1.5 }), ducked.clips[1].id, 1.25).clips;
    const expRes = await service.request("export", { ...ids, clips: exportClips, bgm: ducked.bgm });
    assert.equal(expRes.ok, true);
    assert.equal(expRes.export.width, 1920);
    assert.equal(expRes.export.height, 1080);
    // Expected duration: 1.5s + (2.0 / 1.25 = 1.6s) = ~3.1s
    assert.ok(expRes.export.durationSeconds >= 2.8 && expRes.export.durationSeconds <= 3.5, `unexpected duration ${expRes.export.durationSeconds}`);

    const exportedFile = path.join(videoRoot, "timeline-exports", expRes.export.filename);
    const probedOut = await probeMediaFile(exportedFile);
    assert.equal(probedOut.hasVideo, true);
    assert.equal(probedOut.hasAudio, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("regression: sequential AI one-click adopts do not drift downstream coordinates or colored bands", () => {
  const base = buildInitialTimeline([
    { shotId: "A01", url: "/v/a01.mp4", durationSeconds: 8.08 },
    { shotId: "A02", url: "/v/a02.mp4", durationSeconds: 9.04 },
    { shotId: "A03", url: "/v/a03.mp4", durationSeconds: 8.08 },
    { shotId: "A04", url: "/v/a04.mp4", durationSeconds: 10.0 },
    { shotId: "A05", url: "/v/a05.mp4", durationSeconds: 11.28 }
  ]);
  const review = validateAndNormalizeTimelineReview({
    overallScore: 68,
    hook2sScore: 54,
    hook5sScore: 60,
    summary: "test",
    issues: [
      { shotId: "A01", timelineStart: 6.0, timelineEnd: 8.08, action: "trim", title: "A01拖尾" },
      { shotId: "A02", timelineStart: 12.6, timelineEnd: 17.12, action: "replace", title: "A02草帽" },
      { shotId: "A03", timelineStart: 19.5, timelineEnd: 25.2, action: "speed", suggestion: "1.25倍速", title: "A03偏缓" },
      { shotId: "A05", timelineStart: 39.5, timelineEnd: 42.0, action: "hook", title: "A05木头人定格" },
      { shotId: "A05", timelineStart: 42.5, timelineEnd: 46.48, action: "trim", title: "A05尾段重复" }
    ]
  }, base.clips);
  let tl = { ...base, review };

  // Apply ISS-01 (trims A01 by -2.08s) -> ISS-03 (A03 speed) -> ISS-04 (A05 hook) -> ISS-05 (A05 trim)
  tl = applyAiIssueToTimeline(tl, "ISS-01").timeline;
  tl = applyAiIssueToTimeline(tl, "ISS-03").timeline;
  tl = applyAiIssueToTimeline(tl, "ISS-04").timeline;
  tl = applyAiIssueToTimeline(tl, "ISS-05").timeline;

  // A03 1.25x piece must start at exact 2.38s (19.5 - 17.12), NOT drifted 4.46s!
  const a03Fast = tl.clips.find((c) => c.shotId === "A03" && c.speed === 1.25);
  assert.ok(a03Fast);
  assert.equal(a03Fast.trimStart, 2.38);
  assert.equal(a03Fast.trimEnd, 8.08);

  // A05 hook copy at index 0 must be exact 4.30s..6.80s (39.5 - 35.2), NOT drifted 7.10s..9.60s!
  assert.equal(tl.clips[0].isHookCopy, true);
  assert.equal(tl.clips[0].shotId, "A05");
  assert.equal(tl.clips[0].trimStart, 4.3);
  assert.equal(tl.clips[0].trimEnd, 6.8);

  // A05 main clip must trim at exact 7.30s (42.5 - 35.2), NOT drifted 7.60s!
  const a05Main = tl.clips.find((c) => c.shotId === "A05" && !c.isHookCopy);
  assert.equal(a05Main.trimEnd, 7.3);

  // A02 yellow replace band must stay anchored to A02 (4.52..9.04 = 50%..100%) despite hook prepend and A01 trim!
  const a02Clip = tl.clips.find((c) => c.shotId === "A02");
  const bands = projectIssuesOntoClips(tl.clips, tl.review.issues).get(a02Clip.id);
  assert.equal(bands.length, 1);
  assert.equal(bands[0].leftPct, 50);
  assert.equal(bands[0].widthPct, 50);
});

test("regression: speech-safety guard protects character voice and laughter from AI auto-trim", () => {
  const base = buildInitialTimeline([
    { shotId: "A01", url: "/v/a01.mp4", durationSeconds: 8.08 }
  ]);
  const a01Id = base.clips[0].id;
  // Exact probed active audio ranges from real A01 (including uncle dialogue 0-4.22, cries 4.51-5.74, laugh 6.19-7.11, door click 7.71-8.08)
  const audioActivityByClipId = new Map([
    [a01Id, {
      activeRanges: [
        { start: 0.0, end: 1.38 },
        { start: 1.68, end: 4.22 },
        { start: 4.51, end: 5.03 },
        { start: 5.35, end: 5.74 },
        { start: 6.19, end: 7.11 },
        { start: 7.71, end: 8.08 }
      ]
    }]
  ]);

  const review = validateAndNormalizeTimelineReview({
    overallScore: 68,
    hook2sScore: 54,
    hook5sScore: 60,
    summary: "test",
    issues: [
      { shotId: "A01", timelineStart: 0.0, timelineEnd: 3.5, action: "trim", title: "开头铺垫偏慢" },
      { shotId: "A01", timelineStart: 6.0, timelineEnd: 8.08, action: "trim", title: "进屋转场拖尾偏长" }
    ]
  }, base.clips, { audioActivityByClipId });

  // Head trim 0..3.5 overlaps uncle speech (0..1.38) -> locked speechProtected=true and apply refuses to cut!
  const headIssue = review.issues[0];
  assert.equal(headIssue.speechProtected, true);
  assert.match(headIssue.speechGuardNote, /已锁定防一键误裁剪/);
  const blocked = applyAiIssueToTimeline({ ...base, review }, headIssue.id);
  assert.equal(blocked.applied, false);

  // Tail trim 6.0..8.08 overlaps uncle laugh (6.19..7.11) -> auto-shifted to 7.26..8.08 so laugh is 100% preserved!
  const tailIssue = review.issues[1];
  assert.equal(tailIssue.speechProtected, false);
  assert.equal(tailIssue.sourceStart, 7.26);
  assert.equal(tailIssue.sourceEnd, 8.08);
  assert.match(tailIssue.speechGuardNote, /6\.19s–7\.11s/);
  const applied = applyAiIssueToTimeline({ ...base, review }, tailIssue.id);
  assert.equal(applied.applied, true);
  assert.equal(applied.timeline.clips[0].trimEnd, 7.26);
});

test("speech-aware speed cap, batch safe apply, storyboard-order sync, and ffmpeg audio micro-fades", () => {
  // 1. Speech-aware speed cap
  const speechSpeed = computeSafeSpeedForSegment({
    suggestedSpeed: 1.25,
    sourceStart: 0,
    sourceEnd: 4.3,
    dialogueRanges: [{ start: 0.4, end: 3.8, label: "大叔台词" }]
  });
  assert.equal(speechSpeed.speechCapped, true);
  assert.equal(speechSpeed.speed, 1.08);

  const silentSpeed = computeSafeSpeedForSegment({
    suggestedSpeed: 1.22,
    sourceStart: 3.0,
    sourceEnd: 8.0,
    activeAudioRanges: [{ start: 0.2, end: 1.5 }],
    dialogueRanges: []
  });
  assert.equal(silentSpeed.speechCapped, false);
  assert.equal(silentSpeed.speed, 1.22);

  // 2. Storyboard-order insertion on canvas sync (A06 inserted between A05 and A07)
  const partial = buildInitialTimeline([
    { shotId: "A05", url: "/v/a05.mp4", durationSeconds: 11.28 },
    { shotId: "A07", url: "/v/a07.mp4", durationSeconds: 8.08 }
  ]);
  const synced = applyCanvasShotSync(partial, ["A06"], [
    { shotId: "A05", url: "/v/a05.mp4", durationSeconds: 11.28 },
    { shotId: "A06", url: "/v/a06.mp4", durationSeconds: 10.0 },
    { shotId: "A07", url: "/v/a07.mp4", durationSeconds: 8.08 }
  ]);
  assert.deepEqual(synced.clips.map((c) => c.shotId), ["A05", "A06", "A07"]);

  // 3. Batch safe apply skips replace / speechProtected / audio-without-BGM, applies safe speed+hook+trim cleanly
  const review = validateAndNormalizeTimelineReview({
    overallScore: 70,
    hook2sScore: 55,
    hook5sScore: 65,
    summary: "test",
    issues: [
      { shotId: "A05", timelineStart: 0, timelineEnd: 4, action: "speed", suggestion: "提速1.22x", title: "慢动作" },
      { shotId: "A06", timelineStart: 11.28, timelineEnd: 14.1, action: "hook", title: "A06高光" },
      { shotId: "A07", timelineStart: 22.0, timelineEnd: 25.0, action: "replace", title: "围裙穿帮" },
      { shotId: "A07", timelineStart: 26.0, timelineEnd: 28.0, action: "audio", title: "缺少BGM" }
    ]
  }, synced.clips, {
    dialogueByShotId: new Map([["A05", [{ start: 0.4, end: 1.5, label: "阿呜" }]]])
  });
  const batch = applyAllSafeAiIssues({ ...synced, review });
  assert.equal(batch.appliedCount, 2);
  assert.equal(batch.skippedCount, 2);
  assert.equal(batch.timeline.clips[0].isHookCopy, true);
  assert.equal(batch.timeline.clips[0].shotId, "A06");
  const a05Speed = batch.timeline.clips.find((c) => c.shotId === "A05" && c.speed > 1);
  assert.ok(a05Speed);
  assert.equal(a05Speed.speed, 1.08);

  // 4. FFmpeg micro-fades (0.12s out on hook copy, 0.08s out on normal clip)
  const { args } = buildFfmpegTimelineArgs({
    resolvedClips: [
      { filePath: "/tmp/hook.mp4", trimStart: 0, trimEnd: 2.9, speed: 1, volume: 1, hasAudio: true, isHookCopy: true },
      { filePath: "/tmp/a01.mp4", trimStart: 0, trimEnd: 8.0, speed: 1.06, volume: 1, hasAudio: true, isHookCopy: false }
    ],
    outputPath: "/tmp/out.mp4"
  });
  const fc = args[args.indexOf("-filter_complex") + 1];
  assert.match(fc, /afade=t=in:st=0:d=0\.06,afade=t=out:st=2\.78:d=0\.12/);
  assert.match(fc, /afade=t=in:st=0:d=0\.06,afade=t=out:st=7\.47:d=0\.08/);
});

test("timeline backend service: upload-video stores and exports uploaded local MP4 clip", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "te-upvid-"));
  const publicDir = path.join(root, "public");
  const runDir = path.join(root, "runs", "p1", "r1");
  const ns = ["p1", "r1", "V1"];
  const videoRoot = path.join(publicDir, "generated-videos", ...ns);
  await fs.mkdir(videoRoot, { recursive: true });
  await fs.mkdir(runDir, { recursive: true });

  try {
    const localSrc = path.join(root, "local-hook.mp4");
    const codec = process.platform === "darwin" ? "h264_videotoolbox" : "libx264";
    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "color=c=crimson:s=640x360:d=1.5:r=25",
      "-f", "lavfi", "-i", "sine=frequency=520:duration=1.5",
      "-c:v", codec, "-b:v", "600k", "-pix_fmt", "yuv420p", "-c:a", "aac", localSrc
    ]);
    const manifest = {
      latest: { "animationPlan:V1": "r1" },
      artifacts: [{ artifactId: "animationPlan:V1", revision: "r1", status: "current", mediaNamespace: ns.join("/") }],
      metadata: {}
    };
    const service = createTimelineEditorService({
      store: {
        readManifest: async () => manifest,
        readArtifactContent: async () => ({ title: "本地上传测试", productionStrategy: { targetAspectRatio: "16:9" } }),
        runDirectory: () => runDir,
        withRunLock: async (_p, _r, fn) => fn()
      },
      workspaces: null,
      publicDir,
      getConfig: () => ({ gemini: { enabled: false } }),
      resolveTimelineReviewSetting: () => ({ provider: "Gemini", model: "gemini-4-hydrogen", thinkingLevel: "high" })
    });

    const ids = { projectId: "p1", runId: "r1", variantId: "V1", revision: "r1" };
    const b64 = (await fs.readFile(localSrc)).toString("base64");
    const up = await service.request("upload-video", { ...ids, filename: "my-hook.mp4", dataUrl: `data:video/mp4;base64,${b64}` });
    assert.equal(up.ok, true);
    assert.ok(up.clip.url.includes("/timeline-assets/"));
    assert.ok(up.clip.sourceDuration >= 1.4);

    const exp = await service.request("export", {
      ...ids,
      clips: [{ ...up.clip, id: "c1", trimStart: 0, trimEnd: up.clip.sourceDuration, speed: 1, volume: 1, isHookCopy: false }]
    });
    assert.equal(exp.ok, true);
    assert.ok(exp.export.durationSeconds >= 1.3);
    assert.equal(
      exp.export.timelineSignature,
      timelineSignature([{ ...up.clip, id: "c1", trimStart: 0, trimEnd: up.clip.sourceDuration, speed: 1, volume: 1, isHookCopy: false }], null)
    );

    // Saving a modified timeline with stale lastExport must clear lastExport on the server
    const baseClip = { ...up.clip, id: "c1", trimStart: 0, trimEnd: up.clip.sourceDuration, speed: 1, volume: 1, isHookCopy: false };
    const savedValid = await service.request("save", {
      ...ids,
      timeline: { schema: 1, clips: [baseClip], bgm: null, review: null, lastExport: exp.export }
    });
    assert.equal(savedValid.ok, true);
    let loaded = await service.request("load", ids);
    assert.equal(loaded.timeline.lastExport?.url, exp.export.url);

    const savedTrimmed = await service.request("save", {
      ...ids,
      timeline: {
        schema: 1,
        clips: [{ ...baseClip, trimEnd: Math.max(0.5, Number((up.clip.sourceDuration - 0.3).toFixed(2))) }],
        bgm: null,
        review: null,
        lastExport: exp.export
      }
    });
    assert.equal(savedTrimmed.ok, true);
    loaded = await service.request("load", ids);
    assert.equal(loaded.timeline.lastExport, null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("timeline model: isLastExportFresh and invalidateStaleLastExport clear lastExport on edits or missing signature", () => {
  const base = buildInitialTimeline([
    { shotId: "A01", url: "/v/a01.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/v/a02.mp4", durationSeconds: 6 }
  ]);
  const sig = timelineSignature(base.clips, base.bgm);
  const exported = {
    ...base,
    review: {
      issues: [{ id: "ISS-1", shotId: "A01", timelineStart: 0, timelineEnd: 2, action: "trim", status: "pending", title: "开头慢" }]
    },
    lastExport: { url: "/generated-videos/p/r/v/out.mp4", filename: "out.mp4", timelineSignature: sig }
  };

  assert.equal(isLastExportFresh(exported), true);
  assert.equal(isLastExportFresh({ ...base, lastExport: { url: "/generated-videos/p/r/v/out.mp4" } }), false);
  assert.equal(isLastExportFresh({ ...base, lastExport: { url: "/generated-videos/p/r/v/out.mp4", timelineSignature: "stale" } }), false);

  // Non-audio/video metadata change (e.g. ignoring an AI issue) preserves fresh lastExport
  const ignoredOnly = setAiIssueStatus(exported, "ISS-1", "ignored");
  const afterIgnore = invalidateStaleLastExport(exported, ignoredOnly);
  assert.equal(afterIgnore.lastExport?.url, "/generated-videos/p/r/v/out.mp4");

  // Trim / speed / reset / BGM edit invalidates lastExport
  const afterTrim = invalidateStaleLastExport(exported, trimClip(exported, exported.clips[0].id, { trimStart: 1.0 }));
  assert.equal(afterTrim.lastExport, null);

  const afterSpeed = invalidateStaleLastExport(exported, setClipSpeed(exported, exported.clips[0].id, 1.25));
  assert.equal(afterSpeed.lastExport, null);

  const afterBgm = invalidateStaleLastExport(exported, {
    ...exported,
    bgm: { id: "bgm-1", name: "bgm.mp3", url: "/v/bgm.mp3", duration: 20, trimStart: 0, trimEnd: 20, volume: 0.3 }
  });
  assert.equal(afterBgm.lastExport, null);

  const legacyCleared = invalidateStaleLastExport(base, {
    ...base,
    lastExport: { url: "/generated-videos/p/r/v/legacy.mp4", filename: "legacy.mp4" }
  });
  assert.equal(legacyCleared.lastExport, null);
});

test("regression: computeBgmPlaybackTime and timelineSignature handle loop=false, trimStart, and fade edits", () => {
  const bgm = {
    id: "bgm-1",
    name: "loop.mp3",
    url: "/v/bgm.mp3",
    duration: 12,
    trimStart: 2,
    trimEnd: 7,
    volume: 0.4,
    fadeIn: 0.5,
    fadeOut: 1.0,
    loop: true,
    duckRanges: []
  };
  assert.deepEqual(computeBgmPlaybackTime(bgm, 0), { ended: false, time: 2 });
  assert.deepEqual(computeBgmPlaybackTime(bgm, 3.5), { ended: false, time: 5.5 });
  assert.deepEqual(computeBgmPlaybackTime(bgm, 6), { ended: false, time: 3 });

  const oneShot = { ...bgm, loop: false };
  assert.deepEqual(computeBgmPlaybackTime(oneShot, 4), { ended: false, time: 6 });
  assert.deepEqual(computeBgmPlaybackTime(oneShot, 5), { ended: true, time: 7 });
  assert.equal(bgmGainAtTime(oneShot, 5.5, 10), 0);

  const base = buildInitialTimeline([{ shotId: "A01", url: "/v/a01.mp4", durationSeconds: 8 }]);
  const sigBase = timelineSignature(base.clips, bgm);
  assert.notEqual(timelineSignature(base.clips, { ...bgm, fadeIn: 2.0 }), sigBase);
  assert.notEqual(timelineSignature(base.clips, { ...bgm, fadeOut: 3.0 }), sigBase);
  assert.notEqual(timelineSignature(base.clips, { ...bgm, loop: false }), sigBase);
});

test("regression: export on unsaved timeline persists lastExport and returns probed clips; octet-stream uploads work with allowlisted extension", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "te-reg-"));
  const publicDir = path.join(root, "public");
  const runDir = path.join(root, "runs", "p1", "r1");
  const ns = ["p1", "r1", "V1"];
  const videoRoot = path.join(publicDir, "generated-videos", ...ns);
  await fs.mkdir(videoRoot, { recursive: true });
  await fs.mkdir(runDir, { recursive: true });

  try {
    const srcVid = path.join(root, "clip.mp4");
    const srcWav = path.join(root, "bgm.wav");
    const codec = process.platform === "darwin" ? "h264_videotoolbox" : "libx264";
    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "color=c=teal:s=320x180:d=1.5:r=25",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5",
      "-c:v", codec, "-b:v", "500k", "-pix_fmt", "yuv420p", "-c:a", "aac", srcVid
    ]);
    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=1.5", "-c:a", "pcm_s16le", srcWav
    ]);

    const manifest = {
      latest: { "animationPlan:V1": "r1" },
      artifacts: [{ artifactId: "animationPlan:V1", revision: "r1", status: "current", mediaNamespace: ns.join("/") }],
      metadata: {}
    };
    const service = createTimelineEditorService({
      store: {
        readManifest: async () => manifest,
        readArtifactContent: async () => ({ title: "未保存直接导出", productionStrategy: { targetAspectRatio: "16:9" } }),
        runDirectory: () => runDir,
        withRunLock: async (_p, _r, fn) => fn()
      },
      workspaces: null,
      publicDir,
      getConfig: () => ({ gemini: { enabled: false } }),
      resolveTimelineReviewSetting: () => ({ provider: "Gemini", model: "gemini-4-hydrogen", thinkingLevel: "high" })
    });

    const ids = { projectId: "p1", runId: "r1", variantId: "V1", revision: "r1" };
    // Simulate macOS/browser generic MIME type with valid extension
    const vidB64 = (await fs.readFile(srcVid)).toString("base64");
    const upVid = await service.request("upload-video", {
      ...ids,
      filename: "sample.mp4",
      dataUrl: `data:application/octet-stream;base64,${vidB64}`
    });
    assert.equal(upVid.ok, true);

    const wavB64 = (await fs.readFile(srcWav)).toString("base64");
    const upBgm = await service.request("upload-bgm", {
      ...ids,
      filename: "music.wav",
      dataUrl: `data:application/octet-stream;base64,${wavB64}`
    });
    assert.equal(upBgm.ok, true);

    // Export directly without a prior save, with a deliberately overestimated duration (5s vs real 1.5s)
    const exp = await service.request("export", {
      ...ids,
      clips: [{ id: "c1", shotId: upVid.clip.shotId, url: upVid.clip.url, sourceDuration: 5, trimStart: 0, trimEnd: 5, speed: 1, volume: 1 }],
      bgm: { ...upBgm.bgm, fadeOut: 3.0 }
    });
    assert.equal(exp.ok, true);
    assert.ok(Array.isArray(exp.clips) && exp.clips.length === 1);
    assert.ok(exp.clips[0].sourceDuration < 2.0, "returned clip should carry real probed duration");

    // Verify lastExport was persisted even though save was never called beforehand
    const loaded = await service.request("load", ids);
    assert.equal(loaded.timeline?.lastExport?.url, exp.export.url);
    assert.equal(isLastExportFresh(loaded.timeline), true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("regression: timeline CSS full-bleed overlay, hidden rules, and frontend interaction invariants", async () => {
  const [teCss, scCss, teJs] = await Promise.all([
    fs.readFile(new URL("../public/timeline-editor.css", import.meta.url), "utf8"),
    fs.readFile(new URL("../public/storyboard-canvas.css", import.meta.url), "utf8"),
    fs.readFile(new URL("../public/timeline-editor.js", import.meta.url), "utf8")
  ]);

  // Layout & overlay fixes
  assert.match(teCss, /\.te-workspace\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?inset:\s*0;/);
  assert.doesNotMatch(teCss, /\.te-workspace\s*\{[\s\S]*?grid-column:\s*2;/);
  assert.match(teCss, /\.te-workspace \[hidden\]\s*\{[\s\S]*?display:\s*none\s*!important;/);
  assert.match(scCss, /\.sc-board:has\(>\s*\.te-workspace:not\(\[hidden\]\)\)\s*>\s*:is\(\.sc-head,\s*\.sc-rail,/);
  assert.match(scCss, /body:has\(\.te-workspace:not\(\[hidden\]\)\)\s+\.director-agent-fab\s*\{\s*display:\s*none;\s*\}/);

  // Playback precision, trim handle drag isolation, and inspector live-vs-commit separation
  assert.doesNotMatch(teJs, /playhead\s*=\s*roundSec\(playhead\s*\+\s*dt\)/);
  assert.match(teJs, /data-te-trim-drag="left"[\s\S]*?draggable="false"|draggable="false"[\s\S]*?data-te-trim-drag="left"/);
  assert.match(teJs, /tracksCanvas\.addEventListener\("dragend"/);
  assert.match(teJs, /container\.addEventListener\("change"/);
});
