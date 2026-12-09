import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  addBgmDuckRange,
  applyCanvasShotSync,
  bgmGainAtTime,
  buildInitialTimeline,
  computeBgmPlaybackTime,
  computeTimelineLayout,
  deleteClip,
  detectCanvasShotUpdates,
  duplicateSegmentToFront,
  inferTimelineSourceResolution,
  invalidateStaleLastExport,
  isLastExportFresh,
  moveClip,
  normalizeTimelineExportResolution,
  resolveTimelineExportSpec,
  setClipSpeed,
  splitClipAtTimelineTime,
  timelineSignature,
  trimClip
} from "../public/timeline-editor-model.js";
import {
  buildFfmpegTimelineArgs,
  createTimelineEditorService,
  probeMediaFile,
  resolveTrustedTimelineMediaPath
} from "../src/timeline-editor-service.js";

const execFileAsync = promisify(execFile);

test("timeline model: auto-collect, trim, split, reorder, speed, hook copy, and delete guard", () => {
  const initial = buildInitialTimeline([
    { shotId: "A01", url: "/generated-videos/p/r/v/a01.mp4", durationSeconds: 8 },
    { shotId: "A02", url: "/generated-videos/p/r/v/a02.mp4", durationSeconds: 10 }
  ]);
  assert.equal(initial.clips.length, 2);
  assert.equal("review" in initial, false);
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

  // Duplicate segment to front as hook copy
  const hooked = duplicateSegmentToFront(sped, sped.clips[0].id, { localStart: 0, localEnd: 3 });
  assert.ok(hooked.createdClipId);
  assert.equal(hooked.timeline.clips[0].isHookCopy, true);
  assert.equal(hooked.timeline.clips[0].trimEnd - hooked.timeline.clips[0].trimStart, 3);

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

test("timeline model: export resolution inference and spec resolution (auto / 1080p / 2k / 4k)", () => {
  assert.equal(normalizeTimelineExportResolution(""), "auto");
  assert.equal(normalizeTimelineExportResolution("2K"), "2k");
  assert.equal(normalizeTimelineExportResolution("4K"), "4k");
  assert.throws(() => normalizeTimelineExportResolution("8k", { strict: true }), /不支持的导出分辨率/);

  assert.equal(inferTimelineSourceResolution([{ width: 1280, height: 720 }]), "1080p");
  assert.equal(inferTimelineSourceResolution([{ width: 1920, height: 1080 }]), "1080p");
  assert.equal(inferTimelineSourceResolution([{ width: 1920, height: 1080 }, { width: 2560, height: 1440 }]), "2k");
  assert.equal(inferTimelineSourceResolution([{ width: 1440, height: 2560 }]), "2k");
  assert.equal(inferTimelineSourceResolution([{ width: 3840, height: 2160 }]), "4k");

  // Auto follows 2K landscape source
  const auto2k = resolveTimelineExportSpec({
    resolution: "auto",
    clips: [{ width: 2560, height: 1440 }],
    targetAspectRatio: "16:9"
  });
  assert.deepEqual(auto2k, {
    requested: "auto",
    resolution: "2k",
    label: "2K",
    width: 2560,
    height: 1440,
    videoBitrate: "20000k"
  });

  // Auto follows 2K portrait source (9:16)
  const auto2kPortrait = resolveTimelineExportSpec({
    resolution: "auto",
    clips: [{ width: 1440, height: 2560 }],
    targetAspectRatio: "9:16"
  });
  assert.deepEqual(auto2kPortrait, {
    requested: "auto",
    resolution: "2k",
    label: "2K",
    width: 1440,
    height: 2560,
    videoBitrate: "20000k"
  });

  // Explicit 1080p override on 2K source
  const forced1080 = resolveTimelineExportSpec({
    resolution: "1080p",
    clips: [{ width: 2560, height: 1440 }],
    targetAspectRatio: "16:9"
  });
  assert.equal(forced1080.width, 1920);
  assert.equal(forced1080.height, 1080);
  assert.equal(forced1080.videoBitrate, "12000k");

  // Explicit 4K override
  const forced4k = resolveTimelineExportSpec({
    resolution: "4k",
    clips: [{ width: 1920, height: 1080 }],
    targetAspectRatio: "16:9"
  });
  assert.equal(forced4k.width, 3840);
  assert.equal(forced4k.height, 2160);
  assert.equal(forced4k.videoBitrate, "35000k");
});

test("timeline model: non-destructive canvas sync detection and storyboard-order insertion", () => {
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

  // Storyboard-order insertion on canvas sync (A06 inserted between A05 and A07)
  const partial = buildInitialTimeline([
    { shotId: "A05", url: "/v/a05.mp4", durationSeconds: 11.28 },
    { shotId: "A07", url: "/v/a07.mp4", durationSeconds: 8.08 }
  ]);
  const inserted = applyCanvasShotSync(partial, ["A06"], [
    { shotId: "A05", url: "/v/a05.mp4", durationSeconds: 11.28 },
    { shotId: "A06", url: "/v/a06.mp4", durationSeconds: 10.0 },
    { shotId: "A07", url: "/v/a07.mp4", durationSeconds: 8.08 }
  ]);
  assert.deepEqual(inserted.clips.map((c) => c.shotId), ["A05", "A06", "A07"]);
});

test("ffmpeg args include audio micro-fades and lanczos scaling", () => {
  const { args } = buildFfmpegTimelineArgs({
    resolvedClips: [
      { filePath: "/tmp/hook.mp4", trimStart: 0, trimEnd: 2.9, speed: 1, volume: 1, hasAudio: true, isHookCopy: true },
      { filePath: "/tmp/a01.mp4", trimStart: 0, trimEnd: 8.0, speed: 1.06, volume: 1, hasAudio: true, isHookCopy: false }
    ],
    outputPath: "/tmp/out.mp4",
    targetWidth: 2560,
    targetHeight: 1440,
    videoBitrate: "20000k"
  });
  const fc = args[args.indexOf("-filter_complex") + 1];
  assert.match(fc, /scale=2560:1440:force_original_aspect_ratio=decrease:flags=lanczos/);
  assert.match(fc, /afade=t=in:st=0:d=0\.06,afade=t=out:st=2\.78:d=0\.12/);
  assert.match(fc, /afade=t=in:st=0:d=0\.06,afade=t=out:st=7\.47:d=0\.08/);
  assert.equal(args[args.indexOf("-b:v") + 1], "20000k");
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

test("timeline backend service: load/save, upload-bgm, auto 2K export, explicit 1080p export, and review route removed", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "te-e2e-"));
  const publicDir = path.join(root, "public");
  const runDir = path.join(root, "runs", "proj1", "run1");
  const ns = ["proj1", "run1", "V1"];
  const videoRoot = path.join(publicDir, "generated-videos", ...ns);
  await fs.mkdir(videoRoot, { recursive: true });
  await fs.mkdir(runDir, { recursive: true });

  try {
    // Generate one 2K clip (simulating local Real-ESRGAN 2K upscale) and one 1080p-or-lower clip + WAV BGM
    const clip1Path = path.join(videoRoot, "r1-A01-2k.mp4");
    const clip2Path = path.join(videoRoot, "r1-A02.mp4");
    const wavPath = path.join(root, "bgm.wav");
    const codec = process.platform === "darwin" ? "h264_videotoolbox" : "libx264";

    await execFileAsync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "color=c=navy:s=2560x1440:d=2:r=25",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:v", codec, "-b:v", "2000k", "-pix_fmt", "yuv420p", "-c:a", "aac", clip1Path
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

    const service = createTimelineEditorService({
      store: fakeStore,
      workspaces: null,
      publicDir
    });

    const ids = { projectId: "proj1", runId: "run1", variantId: "V1", revision: "r1" };
    const initialLoad = await service.request("load", ids);
    assert.equal(initialLoad.timeline, null);

    // Removed AI review route returns 404 TIMELINE_ROUTE_NOT_FOUND
    await assert.rejects(
      () => service.request("review", ids),
      (err) => err?.code === "TIMELINE_ROUTE_NOT_FOUND" && err?.httpStatus === 404
    );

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
      { shotId: "A01", url: `/generated-videos/${ns.join("/")}/r1-A01-2k.mp4`, durationSeconds: 2 },
      { shotId: "A02", url: `/generated-videos/${ns.join("/")}/r1-A02.mp4`, durationSeconds: 2 }
    ]);
    tl.bgm = bgmRes.bgm;
    const ducked = addBgmDuckRange(tl, { start: 1.5, end: 2.5, gain: 0, label: "定格留白" }).timeline;

    // Save + Load round-trip (legacy review field is stripped on save/load)
    const saved = await service.request("save", { ...ids, timeline: { ...ducked, review: { issues: [] } } });
    assert.equal(saved.version, 1);
    const loaded = await service.request("load", ids);
    assert.equal(loaded.timeline.clips.length, 2);
    assert.equal(loaded.timeline.bgm.duckRanges.length, 1);
    assert.equal("review" in loaded.timeline, false);

    // Probe real durations & dimensions
    const probed = await service.request("probe", { ...ids, clips: ducked.clips });
    assert.equal(probed.clips.length, 2);
    assert.ok(probed.clips[0].sourceDuration >= 1.9);
    assert.equal(probed.clips[0].width, 2560);
    assert.equal(probed.clips[0].height, 1440);

    // Invalid resolution explicitly rejected
    const exportClips = setClipSpeed(trimClip(ducked, ducked.clips[0].id, { trimEnd: 1.5 }), ducked.clips[1].id, 1.25).clips;
    await assert.rejects(
      () => service.request("export", { ...ids, clips: exportClips, bgm: ducked.bgm, resolution: "8k" }),
      (err) => err?.code === "TIMELINE_EXPORT_RESOLUTION_INVALID" && err?.httpStatus === 400
    );

    // Auto export detects 2K source clip and renders 2560x1440 MP4 (never downsamples 2K to 1080p)
    const exp2k = await service.request("export", { ...ids, clips: exportClips, bgm: ducked.bgm, resolution: "auto" });
    assert.equal(exp2k.ok, true);
    assert.equal(exp2k.export.resolution, "2k");
    assert.equal(exp2k.export.resolutionLabel, "2K");
    assert.equal(exp2k.export.width, 2560);
    assert.equal(exp2k.export.height, 1440);
    assert.match(exp2k.export.filename, /-2k-/);
    // Expected duration: 1.5s + (2.0 / 1.25 = 1.6s) = ~3.1s
    assert.ok(exp2k.export.durationSeconds >= 2.8 && exp2k.export.durationSeconds <= 3.5, `unexpected duration ${exp2k.export.durationSeconds}`);

    const exported2kFile = path.join(videoRoot, "timeline-exports", exp2k.export.filename);
    const probedOut2k = await probeMediaFile(exported2kFile);
    assert.equal(probedOut2k.hasVideo, true);
    assert.equal(probedOut2k.hasAudio, true);
    assert.equal(probedOut2k.width, 2560);
    assert.equal(probedOut2k.height, 1440);

    // Explicit 1080p export downscales cleanly to 1920x1080
    const exp1080 = await service.request("export", { ...ids, clips: exportClips, bgm: ducked.bgm, resolution: "1080p" });
    assert.equal(exp1080.ok, true);
    assert.equal(exp1080.export.resolution, "1080p");
    assert.equal(exp1080.export.width, 1920);
    assert.equal(exp1080.export.height, 1080);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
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
      publicDir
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
    assert.equal(exp.export.width, 1920);
    assert.equal(exp.export.height, 1080);
    assert.ok(exp.export.durationSeconds >= 1.3);
    assert.equal(
      exp.export.timelineSignature,
      timelineSignature([{ ...up.clip, id: "c1", trimStart: 0, trimEnd: up.clip.sourceDuration, speed: 1, volume: 1, isHookCopy: false }], null)
    );

    // Saving a modified timeline with stale lastExport must clear lastExport on the server
    const baseClip = { ...up.clip, id: "c1", trimStart: 0, trimEnd: up.clip.sourceDuration, speed: 1, volume: 1, isHookCopy: false };
    const savedValid = await service.request("save", {
      ...ids,
      timeline: { schema: 1, clips: [baseClip], bgm: null, lastExport: exp.export }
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
    lastExport: { url: "/generated-videos/p/r/v/out.mp4", filename: "out.mp4", timelineSignature: sig }
  };

  assert.equal(isLastExportFresh(exported), true);
  assert.equal(isLastExportFresh({ ...base, lastExport: { url: "/generated-videos/p/r/v/out.mp4" } }), false);
  assert.equal(isLastExportFresh({ ...base, lastExport: { url: "/generated-videos/p/r/v/out.mp4", timelineSignature: "stale" } }), false);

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
      publicDir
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
    assert.equal(exp.clips[0].width, 320);
    assert.equal(exp.clips[0].height, 180);

    // Verify lastExport was persisted even though save was never called beforehand
    const loaded = await service.request("load", ids);
    assert.equal(loaded.timeline?.lastExport?.url, exp.export.url);
    assert.equal(isLastExportFresh(loaded.timeline), true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("regression: timeline CSS full-bleed overlay, hidden rules, AI review removed, and export resolution selector present", async () => {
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

  // AI review UI completely removed from timeline editor
  assert.doesNotMatch(teJs, /data-te-run-review|data-te-model|te-ai-band|triggerAiReview|TIMELINE_AI_ACTIONS/);
  assert.doesNotMatch(teCss, /\.te-btn-ai|\.te-ai-band|\.te-model-chip|\.te-issue-card/);

  // Export resolution selector present
  assert.match(teJs, /data-te-export-res/);
  assert.match(teCss, /\.te-export-select/);
});
