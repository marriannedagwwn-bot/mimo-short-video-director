import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  dropStaleMediaResults,
  previousShotReferenceFrameCount,
  mediaFilenameSegment,
  previousShotInPlan,
  resolveDraftIncludePreviousShotFrames,
  selectedShotVideoCandidate,
  shouldIncludePreviousShotFrames,
  shotVideoArtifactIdFor,
  shotVideoContinuityWarnings,
  shotVideoResultKey
} from "../public/shot-video-continuity.js";
import {
  resolveAuthoritativeShotVideoInput,
  resolveAuthoritativeShotVideoReferenceAssets,
  resolvePreviousShotFrameReference,
  SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
} from "../src/shot-video-continuity.js";
import {
  extractPreviousShotTailFrame,
  generateShotVideo
} from "../src/shot-video-generator.js";
import {
  ANIMATION_PLAN_VERSION_UNSUPPORTED,
  legacyAnimationPlanMessage
} from "../public/storyboard-plan.js";
import { ProductionStateError } from "../src/production-lineage.js";
import { ensureStoryboardPlan } from "../src/storyboard-contract.js";
import { minimalStoryboardPlan } from "./helpers/minimal-storyboard-plan.js";

const PLAN_DIGEST = "a".repeat(64);
const VIDEO_DIGEST = "b".repeat(64);

test("上一镜视频可用时才默认加入普通参考图", () => {
  assert.equal(shouldIncludePreviousShotFrames({ requested: true, available: true }), true);
  assert.equal(shouldIncludePreviousShotFrames({ requested: true, available: false }), false);
  assert.equal(shouldIncludePreviousShotFrames({ requested: false, available: true }), false);
});

test("重开画布草稿时，上一镜未就绪存下的 false 在就绪后自动恢复勾选，手动取消则保留", () => {
  assert.equal(resolveDraftIncludePreviousShotFrames({
    draft: { includePreviousShotFrames: false },
    requested: true,
    available: true
  }), true);
  assert.equal(resolveDraftIncludePreviousShotFrames({
    draft: { includePreviousShotFrames: false, previousShotFramesTouched: true },
    requested: true,
    available: true
  }), false);
  assert.equal(resolveDraftIncludePreviousShotFrames({
    draft: { includePreviousShotFrames: true, previousShotFramesTouched: true },
    requested: false,
    available: false
  }), false);
});

test("单镜参考面板连续性提醒覆盖 continuous 漏尾帧、同场跨模型与回切主全景缺机位图", () => {
  const prevShot = {
    shotId: "A02",
    sourceSceneIds: ["S2"],
    beats: [{ startSeconds: 0, endSeconds: 4, location: "客厅", camera: "固定机位", framing: "低机位中全景" }]
  };
  const currShot = {
    shotId: "A03",
    sourceSceneIds: ["S2"],
    transitionIn: { type: "continuous" },
    beats: [
      { startSeconds: 0, endSeconds: 2, location: "客厅", camera: "固定机位", framing: "平视近景" },
      { startSeconds: 2, endSeconds: 6, location: "客厅", camera: "硬切回客厅主全景", framing: "低机位中全景" }
    ]
  };
  const readyWarn = shotVideoContinuityWarnings({
    shot: currShot,
    previousShot: prevShot,
    previousAvailable: true,
    includePreviousShotFrames: false,
    previousResult: { provider: "LibTV", model: "wanx3.0" },
    currentVideoSetting: { provider: "LibTV", model: "magi-2" },
    referenceAssets: []
  });
  assert.equal(readyWarn.length, 3);
  assert.match(readyWarn[0], /continuous.*尚未接入上一镜（A02）的尾帧.*插入尾帧/);
  assert.match(readyWarn[1], /同场上一镜（A02）使用了「LibTV \/ wanx3\.0」.*「LibTV \/ magi-2」/);
  assert.match(readyWarn[2], /回切主全景或同机位段落/);

  const notReadyWarn = shotVideoContinuityWarnings({
    shot: { ...currShot, beats: [currShot.beats[0]] },
    previousShot: prevShot,
    previousAvailable: false,
    includePreviousShotFrames: false
  });
  assert.equal(notReadyWarn.length, 1);
  assert.match(notReadyWarn[0], /尚无可用成片/);

  const clean = shotVideoContinuityWarnings({
    shot: currShot,
    previousShot: { ...prevShot, sourceSceneIds: ["S9"], beats: [{ startSeconds: 0, endSeconds: 4, location: "走廊" }] },
    previousAvailable: true,
    includePreviousShotFrames: true,
    previousResult: { provider: "LibTV", model: "wanx3.0" },
    currentVideoSetting: { provider: "LibTV", model: "magi-2" },
    referenceAssets: [{ imageRole: "view" }]
  });
  assert.deepEqual(clean, []);

  // 时间连续但第 0 秒已明确切新机位（如双人中景硬切单人近景），或跨场 continuous，不再瞎催插尾帧
  const cutAwayShot = {
    shotId: "A04",
    sourceSceneIds: ["S2"],
    transitionIn: { type: "continuous" },
    beats: [
      { startSeconds: 0, endSeconds: 3, location: "客厅", camera: "切至床边星的单人中近景，固定机位。", framing: "星的半身中近景" }
    ]
  };
  assert.deepEqual(shotVideoContinuityWarnings({
    shot: cutAwayShot,
    previousShot: prevShot,
    previousAvailable: true,
    includePreviousShotFrames: false
  }), []);

  const crossSceneShot = {
    shotId: "A06",
    sourceSceneIds: ["S4"],
    transitionIn: { type: "continuous" },
    beats: [
      { startSeconds: 0, endSeconds: 4, location: "刃的卧室", camera: "固定中景", framing: "室内中景" }
    ]
  };
  assert.deepEqual(shotVideoContinuityWarnings({
    shot: crossSceneShot,
    previousShot: prevShot,
    previousAvailable: true,
    includePreviousShotFrames: false
  }), []);
});

test("视频生成只从当前 4.0 Plan 解析 exact shot，运行时只允许显式覆盖 videoPrompt", () => {
  const plan = twoShotStoryboardPlan({ secondAction: "Plan 权威动作", secondTransition: "cut" });
  assert.equal(ensureStoryboardPlan(plan), plan, "夹具是能过全量校验的 4.0 分镜");
  const planEntry = { content: plan };
  const resolved = resolveAuthoritativeShotVideoInput({
    planArtifactId: "animationPlan:V1",
    planEntry,
    currentShotId: "A02",
    promptOverride: "用户在生成弹窗确认的临时提示词",
    requestedSchemaVersion: "4.0",
    selectedVariantId: "V1"
  });
  assert.equal(resolved.shot.videoPrompt, "用户在生成弹窗确认的临时提示词");
  assert.equal(resolved.shot.characterAction, "Plan 权威动作");
  assert.equal(resolved.shot.durationSeconds, 5);
  assert.equal(resolved.promptSource, "runtime_override");
  assert.equal(resolved.promptSchemaVersion, "4.0");
  assert.deepEqual(resolved.characterReferences, plan.characterReferencePrompts);
  assert.equal(resolved.characterReferences[0].characterName, "小白子");
  assert.equal(Object.hasOwn(planEntry.content.shotPlan[1], "videoPrompt"), false, "运行时提示词不写回 Plan");
  assert.throws(() => resolveAuthoritativeShotVideoInput({
    planArtifactId: "animationPlan:V1",
    planEntry,
    currentShotId: "A99",
    promptOverride: "已确认的提示词"
  }), /不在已签发 Animation Plan/u);
  assert.throws(() => resolveAuthoritativeShotVideoInput({
    planArtifactId: "animationPlan:V1",
    planEntry,
    currentShotId: "A02",
    promptOverride: "已确认的提示词",
    requestedSchemaVersion: "3.0"
  }), /Prompt Schema/u);
  assert.throws(() => resolveAuthoritativeShotVideoInput({
    planArtifactId: "animationPlan:V1",
    planEntry,
    currentShotId: "A02",
    promptOverride: "已确认的提示词",
    selectedVariantId: "V2"
  }), /主题变体/u);
});

// 2026-10-11 起只支持 4.0：旧 Run 里的 2.0 / 3.0 / 无版本 Plan 不再当成镜头来源，
// 即使请求带了已确认的运行时提示词也不放行，统一 409 + ANIMATION_PLAN_VERSION_UNSUPPORTED。
test("旧 2.0 / 3.0 / 无版本 Plan 不能作为镜头视频来源：409 + 版本错误码，带了提示词也不放行", () => {
  for (const [content, version] of [
    [{ promptSchemaVersion: "3.0", shotPlan: [{ shotId: "A02", durationSeconds: 5, videoPrompt: "旧 3.0 提示词" }] }, "3.0"],
    [{ promptSchemaVersion: "2.0", shotPlan: [{ shotId: "A02", durationSeconds: 5, startFrame: {}, endFrame: {} }] }, "2.0"],
    [{ shotPlan: [{ shotId: "A02", durationSeconds: 5 }] }, "unversioned"]
  ]) {
    assert.throws(() => resolveAuthoritativeShotVideoInput({
      planArtifactId: "animationPlan:V1",
      planEntry: { content },
      currentShotId: "A02",
      promptOverride: "已确认的提示词",
      requestedSchemaVersion: content.promptSchemaVersion || "",
      selectedVariantId: "V1"
    }), (error) => error instanceof ProductionStateError
      && error.code === ANIMATION_PLAN_VERSION_UNSUPPORTED
      && error.httpStatus === 409
      && error.message === legacyAnimationPlanMessage(version), version);
  }
  assert.equal(legacyAnimationPlanMessage("3.0"), "这是旧版 3.0 分镜，已不再支持（只支持 4.0 自主分镜）。请重新生成分镜。");
});

test("character_reference 只能绑定当前签发 Plan 的 exact 角色图，服务端保留来源不能伪造", () => {
  const signedDataUrl = "data:image/png;base64,c2lnbmVk";
  const plan = {
    characterReferencePrompts: [{
      characterName: "小白子",
      referenceImageDataUrl: signedDataUrl
    }]
  };
  const resolved = resolveAuthoritativeShotVideoReferenceAssets([{
    mediaType: "image",
    name: "客户端自报名称",
    dataUrl: signedDataUrl,
    source: "character_reference"
  }, {
    mediaType: "image",
    name: "普通氛围参考",
    dataUrl: "data:image/png;base64,d2Vhaw==",
    source: "upload"
  }], plan);
  assert.equal(resolved[0].sourceCharacterName, "小白子");
  assert.equal(resolved[0].name, "小白子参考图");
  assert.equal(resolved[1].source, "upload");

  assert.throws(
    () => resolveAuthoritativeShotVideoReferenceAssets([{
      mediaType: "image",
      dataUrl: "data:image/png;base64,Zm9yZ2Vk",
      source: "character_reference"
    }], plan),
    /不属于当前签发 Animation Plan/u
  );
  assert.throws(
    () => resolveAuthoritativeShotVideoReferenceAssets([{
      mediaType: "image",
      dataUrl: signedDataUrl,
      source: "previous_shot_frame"
    }], plan),
    /服务端保留来源/u
  );
});

test("character_audio_reference 只能绑定当前镜头明确说话人的 exact 角色声音", () => {
  const signedDataUrl = "data:audio/mpeg;base64,c2lnbmVk";
  const plan = {
    characterReferencePrompts: [{
      characterName: "芙芙猫",
      referenceAudioClips: [{
        id: "meow",
        label: "喵喵",
        fileName: "meow.mp3",
        mimeType: "audio/mpeg",
        dataUrl: signedDataUrl,
        durationSeconds: 3,
        sizeBytes: 64
      }]
    }]
  };
  const resolved = resolveAuthoritativeShotVideoReferenceAssets([{
    mediaType: "audio",
    name: "客户端自报名称",
    dataUrl: signedDataUrl,
    source: "character_audio_reference"
  }], plan, {
    shotId: "A02",
    dialogueOrSubtitle: "芙芙猫：「喵～」"
  });
  assert.equal(resolved[0].mediaType, "audio");
  assert.equal(resolved[0].sourceCharacterName, "芙芙猫");
  assert.equal(resolved[0].name, "芙芙猫参考声音");

  assert.throws(
    () => resolveAuthoritativeShotVideoReferenceAssets([{
      mediaType: "audio",
      dataUrl: signedDataUrl,
      source: "character_audio_reference"
    }], plan, {
      shotId: "A01",
      videoPrompt: "芙芙猫始终完整出镜，跟在小白子脚边。",
      dialogueOrSubtitle: "果园爷爷：「小白子来啦，正好帮爷爷摘几个果子。」小白子：「嗷呜～」"
    }),
    (error) => error.code === "SHOT_VIDEO_CHARACTER_AUDIO_REFERENCE_NOT_SPEAKER"
      && /没有在当前镜头的 dialogueOrSubtitle 中明确发声/u.test(error.message)
  );

  assert.throws(
    () => resolveAuthoritativeShotVideoReferenceAssets([{
      mediaType: "audio",
      dataUrl: "data:audio/mpeg;base64,Zm9yZ2Vk",
      source: "character_audio_reference"
    }], plan, {
      shotId: "A02",
      dialogueOrSubtitle: "芙芙猫：「喵～」"
    }),
    /不属于当前签发 Animation Plan/u
  );
});

test("上一业务镜头按当前 Plan 顺序解析，结果状态按 variant 隔离", () => {
  const plan = {
    shotPlan: [
      { shotId: "A09", durationSeconds: 4 },
      { shotId: "A02", durationSeconds: 6 }
    ]
  };
  assert.equal(previousShotInPlan(plan, "A02").shotId, "A09");
  assert.equal(previousShotInPlan(plan, "A09"), null);
  assert.equal(previousShotInPlan({ shotPlan: [{ shotId: "A01" }, { shotId: "A01" }] }, "A01"), null);
  assert.equal(shotVideoArtifactIdFor("V1", "A01"), "shotVideo:V1:A01");
  assert.notEqual(shotVideoResultKey("V1", "A01"), shotVideoResultKey("V2", "A01"));
  assert.equal(mediaFilenameSegment("animationPlan-V.1-r1"), "animationPlan-V_1-r1");
  // 抽帧数固定为 5 张，不再随时长变化；时长无效时才是 0。
  assert.equal(previousShotReferenceFrameCount(6.08), 1);
  assert.equal(previousShotReferenceFrameCount(15), 1);
  assert.equal(previousShotReferenceFrameCount(0), 0);
  assert.equal(selectedShotVideoCandidate({
    status: "ready",
    selectedIndex: 1,
    result: {
      videos: [{ outputUrl: "/one.mp4" }, { outputUrl: "/two.mp4" }]
    }
  }).outputUrl, "/two.mp4");

  const mediaState = {
    shotVideoResults: {
      "V1:A01": { status: "ready" },
      "V1:A02": { status: "ready" },
      "V2:A01": { status: "ready" }
    }
  };
  dropStaleMediaResults(mediaState, "shotVideo:V1:A02");
  assert.deepEqual(Object.keys(mediaState.shotVideoResults).sort(), ["V1:A01", "V2:A01"]);
  dropStaleMediaResults(mediaState, "animationPlan:V1");
  assert.deepEqual(Object.keys(mediaState.shotVideoResults), ["V2:A01"]);
});

test("服务端只从当前 Plan 的上一镜 current Artifact 解析受信视频", async (t) => {
  const fixture = await continuityFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));

  const resolved = await resolvePreviousShotFrameReference(fixture.request);
  assert.equal(resolved.sourceShotId, "A01");
  assert.equal(resolved.sourceOutputUrl, fixture.outputUrl);
  assert.equal(resolved.sourcePath, await fs.realpath(fixture.outputPath));
  assert.equal(resolved.continuityType, "intentional_next_shot");
  assert.deepEqual(resolved.sourceArtifact, {
    artifactId: "shotVideo:V1:A01",
    revision: "shotVideo-V1-A01-r2",
    contentDigest: VIDEO_DIGEST
  });

  await assert.rejects(
    () => resolvePreviousShotFrameReference({ ...fixture.request, currentShotId: "A01" }),
    /第一镜/u
  );
  await assert.rejects(
    () => resolvePreviousShotFrameReference({ ...fixture.request, generationMode: "first_last_frame" }),
    /只能用于显式 all_reference/u
  );

  const staleArtifacts = structuredClone(fixture.request.latestArtifacts);
  staleArtifacts["shotVideo:V1:A01"].lineage.status = "stale";
  await assert.rejects(
    () => resolvePreviousShotFrameReference({ ...fixture.request, latestArtifacts: staleArtifacts }),
    /没有当前可用/u
  );

  const wrongPlanArtifacts = structuredClone(fixture.request.latestArtifacts);
  wrongPlanArtifacts["shotVideo:V1:A01"].lineage.dependencies[0].revision = "animationPlan-V1-r0";
  await assert.rejects(
    () => resolvePreviousShotFrameReference({ ...fixture.request, latestArtifacts: wrongPlanArtifacts }),
    /不属于当前 Animation Plan/u
  );

  const outsideArtifacts = structuredClone(fixture.request.latestArtifacts);
  outsideArtifacts["shotVideo:V1:A01"].content.result.videos[0].outputUrl = "/generated-videos/other/run/old/A01.mp4";
  await assert.rejects(
    () => resolvePreviousShotFrameReference({ ...fixture.request, latestArtifacts: outsideArtifacts }),
    /不属于当前 Plan 的受信媒体目录/u
  );

  const traversalArtifacts = structuredClone(fixture.request.latestArtifacts);
  traversalArtifacts["shotVideo:V1:A01"].content.result.videos[0].outputUrl = `${fixture.request.videoPublicBasePath}/${fixture.request.filenamePrefix}-A01-%2F..%2Fescape.mp4`;
  await assert.rejects(
    () => resolvePreviousShotFrameReference({ ...fixture.request, latestArtifacts: traversalArtifacts }),
    /不属于当前 Plan 的受信媒体目录/u
  );

  const dottedVariantFixture = await continuityFixture({ variantId: "V.1" });
  t.after(() => fs.rm(dottedVariantFixture.root, { recursive: true, force: true }));
  const dottedVariantResolved = await resolvePreviousShotFrameReference(dottedVariantFixture.request);
  assert.equal(dottedVariantResolved.sourceShotId, "A01");
  assert.equal(dottedVariantResolved.sourcePath, await fs.realpath(dottedVariantFixture.outputPath));
});

test("最后一帧变色且音轨更长时，上传的视频尾帧仍来自最后一张画面", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "previous-shot-tail-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const sourcePath = path.join(root, "source.mp4");
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x64:r=25:d=1",
    "-f", "lavfi", "-i", "anullsrc=d=2", "-vf", "drawbox=color=blue:t=fill:enable='eq(n,24)'",
    "-c:v", "mpeg4", "-c:a", "aac", sourcePath
  ]);
  const { frames, durationSeconds } = await extractPreviousShotTailFrame({ sourcePath, outputDirectory: root, sourceShotId: "A01" });
  assert.equal(durationSeconds, 1);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].timestampSeconds, 0.96);
  const [red, green, blue] = execFileSync("ffmpeg", [
    "-v", "error", "-i", frames[0].path, "-vf", "scale=1:1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"
  ]);
  assert.ok(blue > 240 && red < 10 && green < 10, "最后一帧为蓝色，前面所有帧为红色");
  const audioOnly = path.join(root, "audio.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-i", sourcePath, "-vn", "-c:a", "copy", audioOnly]);
  await assert.rejects(extractPreviousShotTailFrame({ sourcePath: audioOnly, outputDirectory: root, sourceShotId: "A02" }), /尾帧提取失败/u);
});

test("上一镜尾帧作为 reference_image，并把精确源 lineage 写入回执", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shot-video-previous-frames-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, "provider.json");
  const sourcePath = path.join(root, "source-A01.mp4");
  await Promise.all([
    fs.writeFile(configPath, JSON.stringify({
      videoEndpoint: "https://provider.invalid/video",
      providerPreset: "modelark_content_generation",
      videoModel: "doubao-seedance-2-0-260128",
      apiKey: "test-key"
    })),
    fs.writeFile(sourcePath, Buffer.alloc(32, 2))
  ]);
  let providerRequest = null;
  let outputProbeCalls = 0;
  const result = await generateShotVideo({
    configPath,
    outputRoot: path.join(root, "generated-videos"),
    publicBasePath: "/generated-videos/test",
    videoProvider: "Seedance",
    videoModel: "doubao-seedance-2-0-260128",
    generationMode: "all_reference",
    continuityReferenceMode: SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES,
    trustedPreviousShotReference: trustedPreviousShotReference(sourcePath),
    previousShotFrameExtractor: async ({ outputDirectory }) => {
      const framePath = path.join(outputDirectory, "tail.jpg");
      await fs.writeFile(framePath, Buffer.alloc(24, 1));
      return { durationSeconds: 6.08, frames: [{ path: framePath, timestampSeconds: 6.04 }] };
    },
    referenceAssets: [{
      mediaType: "image",
      name: "canonical-character.png",
      dataUrl: `data:image/png;base64,${Buffer.from("canonical").toString("base64")}`,
      source: "character_reference"
    }],
    workerRunner: async ({ request, output, receipt }) => {
      providerRequest = JSON.parse(await fs.readFile(request, "utf8"));
      await fs.writeFile(output, Buffer.alloc(600, 3));
      await fs.writeFile(receipt, JSON.stringify({ ok: true }));
    },
    videoOutputProbe: async () => { outputProbeCalls += 1; },
    shot: {
      shotId: "A02",
      sourceSceneId: "S1",
      durationSeconds: 5,
      videoPrompt: "当前镜头只执行 A02 的剧情动作。"
    }
  });

  assert.deepEqual(result.referenceSummary, { image: 2, video: 0, audio: 0 });
  assert.equal(result.continuityReferenceReceipt.sourceShotId, "A01");
  assert.equal(result.continuityReferenceReceipt.frameCount, 1);
  assert.equal(result.continuityReferenceReceipt.sourceDurationSeconds, 6.08);
  assert.match(result.continuityReferenceReceipt.sourceVideoSha256, /^[a-f0-9]{64}$/u);
  assert.equal(result.continuityReferenceReceipt.frameSelection, "last_decoded_frame");
  assert.deepEqual(result.continuityReferenceReceipt.frames.map((frame) => frame.timestampSeconds), [6.04]);
  assert.equal(result.continuityReferenceReceipt.frames.every((frame) => /^[a-f0-9]{64}$/u.test(frame.sha256)), true);
  assert.deepEqual(result.continuityReferenceReceipt.sourceArtifact, trustedPreviousShotReference(sourcePath).sourceArtifact);
  assert.equal(Object.hasOwn(result.continuityReferenceReceipt, "sourcePath"), false);
  assert.equal(providerRequest.inputArtifacts.length, 2);
  assert.deepEqual(providerRequest.inputArtifacts.slice(1).map((item) => item.role), ["reference_image"]);
  assert.deepEqual(providerRequest.inputArtifacts.slice(1).map((item) => item.source), ["previous_shot_frame"]);
  assert.equal(outputProbeCalls, 1);
});

test("上一镜抽帧计入合并后的 9 图上限，不能静默挤掉既有参考图", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shot-video-previous-overflow-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, "provider.json");
  const sourcePath = path.join(root, "source-A01.mp4");
  await Promise.all([
    fs.writeFile(configPath, JSON.stringify({
      videoEndpoint: "https://provider.invalid/video",
      providerPreset: "modelark_content_generation",
      videoModel: "doubao-seedance-2-0-260128",
      apiKey: "test-key"
    })),
    fs.writeFile(sourcePath, Buffer.alloc(32, 2))
  ]);
  const referenceAssets = Array.from({ length: 9 }, (_, index) => ({
    mediaType: "image",
    name: `reference-${index + 1}.png`,
    dataUrl: `data:image/png;base64,${Buffer.from(`image-${index + 1}`).toString("base64")}`
  }));
  await assert.rejects(() => generateShotVideo({
    configPath,
    outputRoot: path.join(root, "generated-videos"),
    videoProvider: "Seedance",
    videoModel: "doubao-seedance-2-0-260128",
    generationMode: "all_reference",
    continuityReferenceMode: SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES,
    trustedPreviousShotReference: trustedPreviousShotReference(sourcePath),
    previousShotFrameExtractor: async ({ outputDirectory }) => {
      const framePath = path.join(outputDirectory, "injected-1.jpg");
      await fs.writeFile(framePath, Buffer.alloc(24, 1));
      return { durationSeconds: 1, frames: [{ path: framePath, timestampSeconds: 0 }] };
    },
    referenceAssets,
    workerRunner: async () => {
      throw new Error("图片超限时不应调用 worker");
    },
    shot: { shotId: "A02", durationSeconds: 5, videoPrompt: "测试" }
  }), /全能参考图片最多 9 张，当前 10 张/u);
});

test("同一镜头的并发视频请求使用不可碰撞的输出文件名", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shot-video-unique-output-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, "provider.json");
  await fs.writeFile(configPath, JSON.stringify({
    videoEndpoint: "https://provider.invalid/video",
    providerPreset: "modelark_content_generation",
    videoModel: "doubao-seedance-2-0-260128",
    apiKey: "test-key"
  }));
  const options = {
    configPath,
    outputRoot: path.join(root, "generated-videos"),
    publicBasePath: "/generated-videos/test",
    filenamePrefix: "animationPlan-V1-r1-abcdef123456",
    videoProvider: "Seedance",
    videoModel: "doubao-seedance-2-0-260128",
    generationMode: "all_reference",
    referenceAssets: [{
      mediaType: "image",
      name: "reference.png",
      dataUrl: `data:image/png;base64,${Buffer.from("reference").toString("base64")}`
    }],
    workerRunner: async ({ output, receipt }) => {
      await fs.writeFile(output, Buffer.alloc(600, 4));
      await fs.writeFile(receipt, JSON.stringify({ ok: true }));
    },
    videoOutputProbe: async () => {},
    shot: { shotId: "A02", durationSeconds: 5, videoPrompt: "测试" }
  };
  const [first, second] = await Promise.all([
    generateShotVideo(options),
    generateShotVideo(options)
  ]);
  assert.notEqual(first.outputPath, second.outputPath);
  assert.notEqual(first.outputUrl, second.outputUrl);
});

// 生产上下文过期复验：server.js 传入 assertProductionContextCurrent，
// 生成器必须在供应商调用前后真的执行它，过期时删除本次已写入的候选。
test("候选之间生产上下文过期时立即停手，并删除本次已写入的候选文件", async (t) => {
  const fixture = await staleCheckFixture(t);
  const stale = new Error("Animation Plan 已更新，拒绝把媒体写入旧版本");
  stale.code = "MEDIA_PLAN_LINEAGE_STALE";
  stale.httpStatus = 409;
  let checks = 0;

  const rejected = await generateShotVideo({
    ...fixture.options,
    count: 2,
    // 调用顺序：① try 开头 → ② 第 1 条提交前 → ③ 第 1 条落盘后 → ② 第 2 条提交前。
    // 在第 4 次抛错，等于「第 1 条已经落盘、第 2 条还没提交供应商」。
    assertProductionContextCurrent: async () => {
      checks += 1;
      if (checks === 4) throw stale;
    }
  }).then(() => null, (error) => error);

  // 错误对象逐字上抛：包装成 ShotVideoConfigError/ProviderError 会让服务端判不出 409。
  assert.equal(rejected, stale);
  assert.equal(rejected.code, "MEDIA_PLAN_LINEAGE_STALE");
  assert.equal(checks, 4);
  // 第 2 条候选没有提交给供应商：省下的是真金白银。
  assert.equal(fixture.workerCalls(), 1);
  // 第 1 条已经落盘的文件必须被删掉，不留孤儿。
  assert.deepEqual(await fixture.remainingVideos(), []);
});

test("全程 current 时四个复验点都执行，产物与既有行为一致", async (t) => {
  const fixture = await staleCheckFixture(t);
  let checks = 0;

  const result = await generateShotVideo({
    ...fixture.options,
    count: 2,
    assertProductionContextCurrent: async () => { checks += 1; }
  });

  // ① 1 次 + 每条候选（提交前 + 落盘后）2 次 * 2 条 + ④ 1 次。
  assert.equal(checks, 6);
  assert.equal(fixture.workerCalls(), 2);
  assert.equal(result.actualCount, 2);
  assert.equal((await fixture.remainingVideos()).length, 2);
});

test("供应商失败不触发清理，产物留在原地便于排查", async (t) => {
  const fixture = await staleCheckFixture(t, {
    workerRunner: async ({ output, receipt }) => {
      await fs.writeFile(output, Buffer.alloc(600, 7));
      await fs.writeFile(receipt, JSON.stringify({ ok: true }));
      throw new Error("供应商返回 502");
    }
  });

  await assert.rejects(() => generateShotVideo({
    ...fixture.options,
    assertProductionContextCurrent: async () => {}
  }), /供应商返回 502/u);

  // 只有过期才删文件；供应商错误维持既有语义。
  assert.equal((await fixture.remainingVideos()).length, 1);
});

test("没有传入复验回调时行为与既有调用方完全一致", async (t) => {
  const fixture = await staleCheckFixture(t);
  const result = await generateShotVideo(fixture.options);
  assert.equal(result.actualCount, 1);
  assert.equal(fixture.workerCalls(), 1);
  assert.equal((await fixture.remainingVideos()).length, 1);
});

async function staleCheckFixture(t, { workerRunner = null } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "shot-video-stale-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, "provider.json");
  await fs.writeFile(configPath, JSON.stringify({
    videoEndpoint: "https://provider.invalid/video",
    providerPreset: "modelark_content_generation",
    videoModel: "doubao-seedance-2-0-260128",
    apiKey: "test-key"
  }));
  const outputRoot = path.join(root, "generated-videos");
  let workerCalls = 0;
  return {
    workerCalls: () => workerCalls,
    remainingVideos: async () => {
      const entries = await fs.readdir(outputRoot).catch(() => []);
      return entries.filter((name) => name.endsWith(".mp4")).sort();
    },
    options: {
      configPath,
      outputRoot,
      publicBasePath: "/generated-videos/test",
      filenamePrefix: "animationPlan-V1-r1-abcdef123456",
      videoProvider: "Seedance",
      videoModel: "doubao-seedance-2-0-260128",
      generationMode: "all_reference",
      referenceAssets: [{
        mediaType: "image",
        name: "reference.png",
        dataUrl: `data:image/png;base64,${Buffer.from("reference").toString("base64")}`
      }],
      workerRunner: workerRunner || (async ({ output, receipt }) => {
        workerCalls += 1;
        await fs.writeFile(output, Buffer.alloc(600, 4));
        await fs.writeFile(receipt, JSON.stringify({ ok: true }));
      }),
      videoOutputProbe: async () => {},
      shot: { shotId: "A02", durationSeconds: 5, videoPrompt: "测试" }
    }
  };
}

async function continuityFixture({ variantId = "V1" } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "continuity-resolver-"));
  const videoOutputRoot = path.join(root, "generated-videos", "project", "run", "plan");
  const videoPublicBasePath = "/generated-videos/project/run/plan";
  const planArtifactId = `animationPlan:${variantId}`;
  const planRevision = `animationPlan-${variantId}-r1`;
  const sourceArtifactId = `shotVideo:${variantId}:A01`;
  const filenamePrefix = `${planRevision}-${PLAN_DIGEST.slice(0, 12)}`;
  const filename = `${mediaFilenameSegment(filenamePrefix)}-A01-20260812T120000000.mp4`;
  const outputPath = path.join(videoOutputRoot, filename);
  const outputUrl = `${videoPublicBasePath}/${filename}`;
  await fs.mkdir(videoOutputRoot, { recursive: true });
  await fs.writeFile(outputPath, Buffer.alloc(32, 1));
  const planLineage = {
    artifactId: planArtifactId,
    artifactType: "animationPlan",
    revision: planRevision,
    contentDigest: PLAN_DIGEST,
    status: "current"
  };
  const planEntry = {
    lineage: planLineage,
    content: twoShotStoryboardPlan({ firstSeconds: 6, secondAction: "本镜动作", secondTransition: "continuous" })
  };
  const latestArtifacts = {
    [sourceArtifactId]: {
      lineage: {
        artifactId: sourceArtifactId,
        artifactType: "shotVideo",
        revision: `shotVideo-${variantId}-A01-r2`,
        contentDigest: VIDEO_DIGEST,
        status: "current",
        dependencies: [{
          artifactId: planLineage.artifactId,
          revision: planLineage.revision,
          contentDigest: planLineage.contentDigest
        }]
      },
      content: {
        status: "ready",
        selectedIndex: 0,
        result: { videos: [{ outputUrl }] }
      }
    }
  };
  return {
    root,
    outputPath,
    outputUrl,
    request: {
      continuityReferenceMode: SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES,
      generationMode: "all_reference",
      currentShotId: "A02",
      planArtifactId,
      planEntry,
      latestArtifacts,
      videoOutputRoot,
      videoPublicBasePath,
      filenamePrefix
    }
  };
}

function trustedPreviousShotReference(sourcePath) {
  return {
    mode: SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES,
    continuityType: "intentional_next_shot",
    sourceShotId: "A01",
    sourceSceneId: "S1",
    sceneId: "LOC01",
    selectedIndex: 0,
    sourceOutputUrl: "/generated-videos/current/A01.mp4",
    sourcePath,
    sourceArtifact: {
      artifactId: "shotVideo:V1:A01",
      revision: "shotVideo-V1-A01-r2",
      contentDigest: VIDEO_DIGEST
    }
  };
}

// 最小合法 4.0 自主分镜（test/helpers/minimal-storyboard-plan.js 那份扩成两个片段，同一场、同一角色），
// 能过 ensureStoryboardPlan 全量校验。上一镜、本镜各一个 beat，覆盖各自整段时长。
function twoShotStoryboardPlan({ firstSeconds = 5, secondSeconds = 5, secondAction, secondTransition }) {
  const plan = minimalStoryboardPlan({ characterName: "小白子", durationSeconds: firstSeconds + secondSeconds });
  const [template] = plan.shotPlan;
  const shot = (shotId, seconds, transitionIn, visibleAction) => ({
    ...structuredClone(template),
    shotId,
    durationSeconds: seconds,
    transitionIn,
    beats: [{ ...structuredClone(template.beats[0]), startSeconds: 0, endSeconds: seconds, visibleAction }]
  });
  plan.shotPlan = [
    shot("A01", firstSeconds, { type: "start", description: "开场" }, "上一镜动作"),
    shot("A02", secondSeconds, { type: secondTransition, description: "承接上一段" }, secondAction)
  ];
  return plan;
}
