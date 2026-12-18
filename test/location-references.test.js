import { canvasDefaultNodes } from "../public/storyboard-canvas.js";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  LOCATION_REFERENCE_MAX_BYTES,
  locationReferenceErrors,
  locationReferenceImageBytes,
  locationReferenceSources,
  locationShotIds,
  shotLocationNames,
  shotLocationReferences,
  withLocationReference,
  withoutLocationReference
} from "../public/location-references.js";
import { buildLocationReferenceImagePrompt, defaultReferenceLocation, layoutWithoutCharacters, locationImageSize, openingLighting, sceneArtStyleForLocationImage } from "../public/location-reference-prompt.js";
import { buildJimengImageRequestBody } from "../src/jimeng-client.js";
import { ensureStoryboardPlan } from "../src/storyboard-contract.js";
import { OutputContractError } from "../src/validation.js";
import {
  buildReferenceManifestText,
  resolveAuthoritativeShotVideoReferenceAssets,
  SHOT_VIDEO_CONTINUITY_PREVIOUS_SHOT_FRAMES
} from "../src/shot-video-continuity.js";
import { generateShotVideo } from "../src/shot-video-generator.js";
import { minimalStoryboardPlan } from "./helpers/minimal-storyboard-plan.js";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";

// 场景参考图（2026-10-25）：分镜的可选顶层键 locationReferences，按场次编号对上地点，生成镜头视频时
// 自动附上，素材清单说明它管什么。起因：run-cf9e4c2c 的 A01、A02 把同一个院子画成了两样。
// 图的来源：即梦按地点设计生成的空景，或用户上传。原来还能从镜头视频截一帧，截到的帧里有人和当时的道具，同日去掉。

const png = (text) => `data:image/png;base64,${Buffer.from(text).toString("base64")}`;
const YARD = png("yard");
const GATE = png("gate");
const ref = (locationName, referenceImageDataUrl, notes = "") => ({
  locationName, referenceImageDataUrl, referenceImageName: `${locationName}.png`, referenceImageNotes: notes
});

function yardPlan(extra = {}) {
  return {
    visualDesign: { locations: [
      { name: "爷爷家小院院子", sourceSceneIds: ["S1", "S2"] },
      { name: "爷爷家小院院门口", sourceSceneIds: ["S3"] },
      { name: "屋檐下", sourceSceneIds: ["S2", "S4"] }
    ] },
    shotPlan: [
      { shotId: "A01", sourceSceneIds: ["S1"], beats: [] },
      { shotId: "A02", sourceSceneIds: ["S2"], beats: [] },
      { shotId: "A03", sourceSceneIds: ["S3"], beats: [] },
      { shotId: "A04", sourceSceneIds: ["S5"], beats: [] }
    ],
    ...extra
  };
}

// ---- 共用判定 ----

test("按场次编号对上地点：一镜可以落在两个地点，没有交集就是空", () => {
  const plan = yardPlan({ locationReferences: [ref("爷爷家小院院子", YARD), ref("爷爷家小院院门口", GATE)] });
  assert.deepEqual(shotLocationNames(plan, plan.shotPlan[0]), ["爷爷家小院院子"]);
  assert.deepEqual(shotLocationNames(plan, plan.shotPlan[1]), ["爷爷家小院院子", "屋檐下"]);
  assert.deepEqual(shotLocationNames(plan, plan.shotPlan[3]), []);
  // 屋檐下没设图，A02 只附院子那张。
  assert.deepEqual(shotLocationReferences(plan, plan.shotPlan[1]).map((row) => row.locationName), ["爷爷家小院院子"]);
  assert.deepEqual(shotLocationReferences(plan, plan.shotPlan[2]).map((row) => row.referenceImageDataUrl), [GATE]);
  assert.deepEqual(locationShotIds(plan, "爷爷家小院院子"), ["A01", "A02"]);
});

test("校验：没有这个键合规；未知地点、同名地点、重复、非图片、超限、多余字段都拒", () => {
  assert.deepEqual(locationReferenceErrors(yardPlan()), []);
  assert.deepEqual(locationReferenceErrors(yardPlan({ locationReferences: [ref("爷爷家小院院子", YARD)] })), []);
  const errorsOf = (locationReferences, plan = yardPlan()) => locationReferenceErrors({ ...plan, locationReferences }).join("；");
  assert.match(errorsOf([ref("胡同", YARD)]), /「胡同」不是分镜里的地点/u);
  assert.match(errorsOf([ref("爷爷家小院院子", YARD), ref("爷爷家小院院子", GATE)]), /重复/u);
  assert.match(errorsOf([ref("爷爷家小院院子", "data:image/gif;base64,R0lG")]), /只收 PNG、JPEG、WebP/u);
  assert.match(errorsOf([ref("爷爷家小院院子", "https://example.com/a.png")]), /只收 PNG、JPEG、WebP/u);
  assert.match(errorsOf([{ ...ref("爷爷家小院院子", YARD), extra: 1 }]), /必须恰好包含/u);
  assert.match(errorsOf("院子"), /必须是数组/u);
  const twins = yardPlan();
  twins.visualDesign.locations.push({ name: "屋檐下", sourceSceneIds: ["S6"] });
  assert.match(errorsOf([ref("屋檐下", YARD)], twins), /有 2 个同名地点/u);
  const huge = `data:image/jpeg;base64,${"A".repeat(Math.ceil((LOCATION_REFERENCE_MAX_BYTES + 3) * 4 / 3))}`;
  assert.ok(locationReferenceImageBytes(huge) > LOCATION_REFERENCE_MAX_BYTES);
  assert.match(errorsOf([ref("爷爷家小院院子", huge)]), /超过 8MB/u);
});

test("设与移除：替换同一地点的图；一张都不剩时去掉这个键，原分镜不被改", () => {
  const plan = yardPlan();
  const first = withLocationReference(plan, ref("爷爷家小院院子", YARD, "用户上传"));
  const second = withLocationReference(first, ref("爷爷家小院院子", GATE, "取自 A02 视频第 0.5 秒"));
  assert.equal(Object.hasOwn(plan, "locationReferences"), false);
  assert.deepEqual(second.locationReferences, [ref("爷爷家小院院子", GATE, "取自 A02 视频第 0.5 秒")]);
  const removed = withoutLocationReference(second, "爷爷家小院院子");
  assert.equal(Object.hasOwn(removed, "locationReferences"), false);
  assert.equal(second.locationReferences.length, 1);
});

test("分镜契约：旧分镜照常通过；合法的场景参考图通过，不合法的拒；其它多余键照旧拒", () => {
  const plan = minimalStoryboardPlan();
  assert.equal(ensureStoryboardPlan(plan), plan);
  assert.doesNotThrow(() => ensureStoryboardPlan({ ...plan, locationReferences: [ref("屋檐下", YARD)] }));
  assert.throws(() => ensureStoryboardPlan({ ...plan, locationReferences: [ref("院子", YARD)] }),
    (error) => error instanceof OutputContractError && /场景参考图无效：.*「院子」不是分镜里的地点/u.test(error.message));
  assert.throws(() => ensureStoryboardPlan({ ...plan, sceneReferences: [] }), /字段或版本无效/u);
});

// ---- 镜头视频 ----

test("权威解析：本镜地点的图通过并按分镜覆写名字；别的地点的图、篡改的图都 409", () => {
  const plan = yardPlan({ locationReferences: [ref("爷爷家小院院子", YARD), ref("爷爷家小院院门口", GATE)] });
  const shot = plan.shotPlan[0];
  const [resolved] = resolveAuthoritativeShotVideoReferenceAssets(
    [{ mediaType: "image", name: "页面送来的名字", dataUrl: YARD, source: "location_reference", sourceLocationName: "随便" }], plan, shot);
  assert.equal(resolved.name, "爷爷家小院院子场景参考图");
  assert.equal(resolved.sourceLocationName, "爷爷家小院院子");
  assert.throws(() => resolveAuthoritativeShotVideoReferenceAssets([{ mediaType: "image", dataUrl: GATE, source: "location_reference" }], plan, shot),
    (error) => error.code === "SHOT_VIDEO_LOCATION_REFERENCE_NOT_IN_SHOT" && error.httpStatus === 409);
  assert.throws(() => resolveAuthoritativeShotVideoReferenceAssets([{ mediaType: "image", dataUrl: png("tampered"), source: "location_reference" }], plan, shot),
    (error) => error.code === "SHOT_VIDEO_LOCATION_REFERENCE_UNTRUSTED" && error.httpStatus === 409);
});

const character = { mediaType: "image", source: "character_reference", sourceCharacterName: "咕嘎" };
const location = { mediaType: "image", source: "location_reference", sourceLocationName: "爷爷家小院院子" };
const tailFrame = { mediaType: "image", source: "previous_shot_frame", sourceShotId: "A01" };

test("素材清单：带了场景图时，尾帧承接道具状态与光线", () => {
  assert.equal(buildReferenceManifestText([character, location, tailFrame]),
    "本次提供的参考素材：参考图1 是「咕嘎」的角色参考图，是该角色长相与服装的唯一依据；"
    + "参考图2 是「爷爷家小院院子」的场景参考图：这个地点固定的房屋、门、墙和树的样子与位置以它为准；镜头角度和景别按本镜的描述，不要照抄它的构图；图里如果有人物，不要带进本镜；"
    + "参考图3 是上一镜 A01 的尾帧，本镜从这张图中的状态与位置继续；"
    + "用它承接道具状态与光线，地点的样子以场景参考图为准；角色的长相与服装一律以角色参考图为准，不要沿用尾帧里的角色外观，不要复制它的构图与动作。");
});

test("素材清单：没带场景图时用尾帧承接场景、道具与光线", () => {
  assert.equal(buildReferenceManifestText([character, tailFrame]),
    "本次提供的参考素材：参考图1 是「咕嘎」的角色参考图，是该角色长相与服装的唯一依据；"
    + "参考图2 是上一镜 A01 的尾帧，本镜从这张图中的状态与位置继续；"
    + "用它承接场景、道具与光线；角色的长相与服装一律以角色参考图为准，不要沿用尾帧里的角色外观，不要复制它的构图与动作。");
});

test("生成器：场景参考图的地点名带进素材，清单发给供应商", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "location-reference-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const configPath = path.join(root, "provider.json");
  await fs.writeFile(configPath, JSON.stringify({ videoEndpoint: "https://provider.invalid/video",
    providerPreset: "modelark_content_generation", videoModel: "doubao-seedance-2-0-260128", apiKey: "test-key" }));
  let providerRequest = null;
  const result = await generateShotVideo({
    configPath, outputRoot: path.join(root, "out"), publicBasePath: "/generated-videos/test",
    videoProvider: "Seedance", videoModel: "doubao-seedance-2-0-260128", generationMode: "all_reference",
    referenceAssets: [
      { mediaType: "image", name: "x.png", dataUrl: png("char"), source: "character_reference", sourceCharacterName: "咕嘎" },
      { mediaType: "image", name: "y.png", dataUrl: YARD, source: "location_reference", sourceLocationName: "爷爷家小院院子" }
    ],
    workerRunner: async ({ request, output, receipt }) => {
      providerRequest = JSON.parse(await fs.readFile(request, "utf8"));
      await fs.writeFile(output, Buffer.alloc(600, 3));
      await fs.writeFile(receipt, JSON.stringify({ ok: true }));
    },
    videoOutputProbe: async () => {},
    shot: { shotId: "A01", durationSeconds: 5, videoPrompt: "咕嘎跑进院子。" }
  });
  assert.match(result.referenceManifest, /参考图2 是「爷爷家小院院子」的场景参考图/u);
  assert.equal(providerRequest.prompt, result.effectiveVideoPrompt);
});

test("真实 HTTP：提交口校验场景参考图；本镜地点的图越过素材校验，篡改的图 409", async () => {
  const runtime = await createStoryboardRuntime({ env: { SEEDANCE_VIDEO_RESOLUTION: "", MINIMAX_VIDEO_RESOLUTION: "" } });
  try {
    const { api, wait, run, variant, input } = runtime;
    const planTask = await wait((await api("/api/tasks/create", { ...run, kind: "animationPlan", input: {
      variantId: variant.id, creatorProfile: input.creatorProfile, animationPlanVersion: "4.0", targetAspectRatio: "16:9", backgroundMusicEnabled: false
    } })).task);
    assert.equal(planTask.status, "completed", JSON.stringify(planTask.error));
    const planId = `animationPlan:${variant.id}`;
    const loaded = await api("/api/production/run/load", { ...run, includeContent: true });
    const planEntry = loaded.latestArtifacts[planId];
    const firstShot = planEntry.content.shotPlan[0];
    const [locationName] = shotLocationNames(planEntry.content, firstShot);
    assert.ok(locationName, "第一镜落在某个地点");
    const commit = (content, requestId, expectedCurrentRevision) => api("/api/production/artifact/commit", {
      ...run, artifactId: planId, artifactType: "animationPlan", content, requestId, expectedCurrentRevision,
      dependencies: planEntry.lineage.dependencies, createMediaNamespace: true
    });

    await assert.rejects(commit({ ...planEntry.content, locationReferences: [ref("不存在的地点", YARD)] }, "request-bad-location", planEntry.lineage.revision),
      (error) => error.status === 400 && error.response.code === "LOCATION_REFERENCE_INVALID");
    const committed = await commit(withLocationReference(planEntry.content, ref(locationName, YARD, "用户上传")), "request-location", planEntry.lineage.revision);
    const lineage = committed.lineage;

    const shotTask = async (dataUrl) => wait((await api("/api/tasks/create", { ...run, kind: "shotVideo", input: {
      creatorProfile: input.creatorProfile,
      referenceAnalysis: loaded.latestArtifacts.referenceAnalysis.content,
      sourceScriptReconstruction: loaded.latestArtifacts.sourceScriptReconstruction.content,
      creativeBrief: loaded.latestArtifacts.creativeBrief.content,
      visualGuardrails: loaded.latestArtifacts.visualGuardrails.content,
      variantId: variant.id, selectedVariantId: variant.id, shotId: firstShot.shotId, count: 1,
      generationMode: "all_reference", continuityReferenceMode: "none", aspectRatio: "16:9", animationPromptSchemaVersion: "4.0",
      promptOverride: "阿岚抱起小猫。", resolution: "720p",
      modelOverrides: { shotVideo: { provider: "Seedance", model: "doubao-seedance-2-0-260128" } },
      productionContext: { projectId: run.projectId, runId: run.runId, planArtifactId: planId,
        planRevision: lineage.revision, planDigest: lineage.contentDigest, mediaNamespace: lineage.mediaNamespace },
      referenceAssets: [{ mediaType: "image", name: "院子.png", dataUrl, source: "location_reference" }]
    } })).task);
    const trusted = await shotTask(YARD);
    // 测试服务器没有视频密钥，任务仍会失败——但必须是越过参考素材校验之后、在供应商那一步。
    assert.notEqual(trusted.status, "completed");
    assert.doesNotMatch(String(trusted.error?.message), /场景参考图|location_reference/u, JSON.stringify(trusted.error));
    assert.match(String(trusted.error?.message), /Seedance|SEEDANCE|密钥|API Key/iu, JSON.stringify(trusted.error));
    const tampered = await shotTask(png("tampered"));
    assert.match(String(tampered.error?.message), /不属于当前签发 Animation Plan 的场景参考图/u, JSON.stringify(tampered.error));
  } finally {
    await runtime.close();
  }
});

// ---- 页面 ----

const PLAN_LINEAGE = { artifactId: "animationPlan:V2", status: "current", revision: "animationPlan-V2-r1",
  contentDigest: "d".repeat(64), mediaNamespace: "project/run/animationPlan-V2-r1", dependencies: [] };

// 生成图的地址读成 data URL 要用 FileReader，沙箱里没有，给一个只认 data URL 的替身。
class DataUrlReader {
  addEventListener(type, listener) { this[type] = listener; }
  readAsDataURL(blob) { blob.text().then((text) => { this.result = text; this.load(); }); }
}

async function locationPage({ confirm = () => true } = {}) {
  const requests = [];
  const fetch = async (url, options = {}) => {
    if (String(url).startsWith("data:")) return { ok: true, status: 200, blob: async () => new Blob([url]) };
    requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
    return { ok: false, status: 500, json: async () => ({ ok: false, error: "UI 测试桩：不放行这个请求" }) };
  };
  const app = await loadAppUi({ story: true, plan: true, fetch, confirm, globals: { FileReader: DataUrlReader } });
  app.state.production.artifacts = { "animationPlan:V2": structuredClone(PLAN_LINEAGE) };
  return { app, requests };
}

test("页面：场景与道具里每个地点有参考图一行；设了图显示缩略图、来历与会用到的镜头", async () => {
  const { app } = await locationPage();
  const plan = app.fixture.animationPlan;
  app.renderAnimationPlan(plan);
  assert.match(app.elements.animationPlan.innerHTML, /data-location-image-generate="出发点"[^>]*>用即梦生成</u);
  assert.match(app.elements.animationPlan.innerHTML, /data-location-reference-upload="出发点"[^>]*>上传</u);
  assert.match(app.elements.animationPlan.innerHTML, /生成 A01 的视频时自动附上/u);
  app.renderAnimationPlan(withLocationReference(plan, ref("出发点", YARD, "取自 A02 视频第 0.5 秒")));
  const html = app.elements.animationPlan.innerHTML;
  assert.ok(html.includes(`<img class="location-reference-thumb" src="${YARD}"`), "显示缩略图");
  assert.match(html, /取自 A02 视频第 0\.5 秒。生成 A01 的视频时自动附上/u);
  assert.match(html, /data-location-reference-remove="出发点"/u);
});

test("页面：设场景参考图提交分镜新版本（签新媒体命名空间），内容只多了这一张图", async () => {
  const { app, requests } = await locationPage();
  const plan = app.fixture.animationPlan;
  const outcome = await app.setLocationReferenceImage("出发点", { dataUrl: YARD, imageName: "A02-0.5s.jpg", notes: "取自 A02 视频第 0.5 秒" });
  assert.equal(outcome, "failed", "测试桩不放行提交");
  const commit = requests.find((request) => request.url === "/api/production/artifact/commit");
  assert.ok(commit, "发出了提交");
  assert.equal(commit.body.artifactId, "animationPlan:V2");
  assert.equal(commit.body.createMediaNamespace, true);
  assert.deepEqual(commit.body.content.locationReferences, [{ locationName: "出发点", referenceImageDataUrl: YARD,
    referenceImageName: "A02-0.5s.jpg", referenceImageNotes: "取自 A02 视频第 0.5 秒" }]);
  const { locationReferences: _added, ...rest } = commit.body.content;
  assert.deepEqual(rest, JSON.parse(JSON.stringify(plan)));
});

test("页面：这篇已有镜头视频时先确认，取消就不提交；不合法的地点在本地就拦下", async () => {
  let asked = "";
  const { app, requests } = await locationPage({ confirm: (message) => { asked = message; return false; } });
  app.state.production.artifacts["shotVideo:V2:A01"] = { artifactId: "shotVideo:V2:A01", status: "current" };
  assert.equal(await app.setLocationReferenceImage("出发点", { dataUrl: YARD, imageName: "a.png", notes: "" }), "cancelled");
  assert.match(asked, /会让这篇已经生成的 1 个镜头视频过期/u);
  assert.equal(requests.some((request) => request.url === "/api/production/artifact/commit"), false);
  assert.equal(await app.setLocationReferenceImage("不存在的地点", { dataUrl: YARD, imageName: "a.png", notes: "" }), "failed");
  assert.equal(requests.some((request) => request.url === "/api/production/artifact/commit"), false);
});

test("页面：镜头视频弹窗按场次附上本镜的场景图，排在角色图之后；切断场景连线就不附", async () => {
  const { app } = await locationPage();
  const plan = withLocationReference(app.fixture.animationPlan, ref("出发点", YARD));
  plan.characterReferencePrompts[0].referenceImageDataUrl = png("protagonist");
  app.state.animationPlans.V2 = plan;
  const sources = (shotId) => app.allReferenceAssetDescriptors(shotId).map((asset) => `${asset.source}:${asset.sourceLocationName || asset.sourceCharacterName || ""}`);
  const a01 = sources("A01");
  assert.ok(a01.includes("location_reference:出发点"), a01.join(","));
  assert.ok(a01.indexOf("location_reference:出发点") > a01.findIndex((row) => row.startsWith("character_reference")));
  assert.equal(sources("A02").some((row) => row.startsWith("location_reference")), false, "A02 的场次不在出发点");
  const nodes = canvasDefaultNodes(plan, plan.shotPlan[0]);
  nodes.find(n => n.slot?.name === "出发点").targets.clear();
  app.setCanvasNodesForTest(new Map(nodes.map(n => [n.id, n])));
  assert.equal(sources("A01").some((row) => row.startsWith("location_reference")), false);
});

test("页面：镜头视频弹窗对未绑定人物参考图的出镜角色给出明确提醒，绑定后消失", async () => {
  const { app } = await locationPage();
  const plan = app.fixture.animationPlan;
  plan.characterReferencePrompts = [
    { characterName: "小白子", referenceImageDataUrl: png("shiroko") },
    { characterName: "摊主大叔", referenceImageDataUrl: "" }
  ];
  plan.shotPlan[0].beats = [
    { ...plan.shotPlan[0].beats[0], characters: ["小白子", "摊主大叔"] }
  ];
  app.state.animationPlans.V2 = plan;
  const warnedHtml = app.renderShotVideoReferenceList("A01");
  assert.match(warnedHtml, /提醒：本镜出场的「摊主大叔」尚未设置人物参考图/u);
  plan.characterReferencePrompts[1].referenceImageDataUrl = png("uncle");
  const cleanHtml = app.renderShotVideoReferenceList("A01");
  assert.doesNotMatch(cleanHtml, /尚未设置人物参考图/u);
  plan.characterReferencePrompts[1].referenceImageDataUrl = "";
  const nodes = canvasDefaultNodes(plan, plan.shotPlan[0]);
  nodes.find(n => n.slot?.name === "摊主大叔").targets.clear();
  app.setCanvasNodesForTest(new Map(nodes.map(n => [n.id, n])));
  assert.doesNotMatch(app.renderShotVideoReferenceList("A01"), /尚未设置人物参考图/u, "断开该角色的图片连线后不提醒");
});

test("页面：视频截帧已经去掉（截到的帧里有人和当时的道具）", async () => {
  const source = await fs.readFile(new URL("../public/app.js", import.meta.url), "utf8");
  const html = await fs.readFile(new URL("../public/index.html", import.meta.url), "utf8");
  for (const removed of ["captureVideoFrameDataUrl", "setLocationReferenceFromPreview", "shotVideoPreviewLocation", "data-preview-shot-id"]) {
    assert.equal(source.includes(removed) || html.includes(removed), false, removed);
  }
});

// ---- 即梦空景 ----

const YARD_LOCATION = {
  name: "爷爷家小院院子", sourceSceneIds: ["S1"],
  layout: "院门在画面左前方；院中央铺一大块蓝白条塑料布，摊满带壳沾泥的花生；右侧是屋檐；院里一棵树。咕嘎最后坐在摊花生那块布的前右角上。",
  lighting: "午后暖黄的光"
};

test("空景提示词：删掉写到登记角色名的分句，画风为空整行省略，画幅定尺寸", () => {
  assert.equal(layoutWithoutCharacters(YARD_LOCATION.layout, ["咕嘎", "爷爷"]),
    "院门在画面左前方；院中央铺一大块蓝白条塑料布，摊满带壳沾泥的花生；右侧是屋檐；院里一棵树。");
  assert.equal(layoutWithoutCharacters("左边有树；咕嘎在右边", ["咕嘎"]), "左边有树。");
  const prompt = buildLocationReferenceImagePrompt({ location: YARD_LOCATION, characterNames: ["咕嘎", "爷爷"], artStyle: "二维日系动画", count: 2 });
  assert.equal(prompt, [
    "生成一张场景参考图：只画地点本身，画面里不要出现任何人物或动物。",
    "地点：爷爷家小院院子",
    "布局：院门在画面左前方；院中央铺一大块蓝白条塑料布，摊满带壳沾泥的花生；右侧是屋檐；院里一棵树。",
    "光线：午后暖黄的光",
    "画风：二维日系动画",
    "构图：电影级正常透视平视取景，机位置于场景内部自然取景，优先采用横平竖直的正面或微偏平视舞台构图与标准中焦视角，避免夸张广角畸变与尖锐大斜墙（室内场景必须有完整天花板、四周封闭墙面与地面，严禁画成无天花板的微缩模型盒、建筑剖面图或三面舞台箱；室外场景自然延展通透天空与层次远景），前景地面平整开阔、留出角色表演空间，不在画面底缘凭空切入遮挡主体的前景台面。\n质感与氛围：电影级高精致度场景美术，真实物理材质与细腻光影过渡（室内空间自然呈现深浅温润实木纹理与地板柔光反光、厚实蓬松长毛地毯与布艺织物褶皱、瓷砖与金属自然高光、通透窗景与贴合空间格调的精装软装如简约装饰画、大型真叶绿植、垂坠窗帘等，饱满温暖有生活气息；室外空间注重自然材质肌理、植被层次与通透天光空气感）；光影突出明确主光方向、明暗纵深与冷暖色温层次（日景与开灯室内突出明朗斜射阳光光斑、地板柔光反射与温暖琥珀色台灯/壁灯微光烘托；暗场及剧情明确关闭的灯具、未点名亮起的电子屏幕一律保持熄灭不发光），画面中不要出现多余文字、招牌字母或水印。",
    "本次需要输出 2 张候选图，都是同一个地点、同样的布局，取景角度可以轻微变化。"
  ].join("\n"));
  assert.doesNotMatch(buildLocationReferenceImagePrompt({ location: YARD_LOCATION, characterNames: [], artStyle: "" }), /画风|候选图/u);
  assert.equal(buildLocationReferenceImagePrompt({ location: {} }), "");
  assert.equal(locationImageSize("16:9"), "2560x1440");
  assert.equal(locationImageSize("9:16"), "1440x2560");
  assert.equal(locationImageSize("4:3"), "");
});

test("空景光线保留开场静态细节与设备熄灭状态，同时截断后续天气/开关变化", () => {
  // run-cf9e4c2c 第一张空景：整段光线写进去，晴天、乌云和积水画进了同一张图。
  const yard = "午后暖黄的光，随乌云压来转为灰蓝；大雨时整体偏暗，只剩湿润的反光。";
  assert.equal(openingLighting(yard), "午后暖黄的光");
  assert.equal(openingLighting("雨中檐下偏暗但有锅里的热气和暖色；傍晚是柔和的橘灰光。"), "雨中檐下偏暗但有锅里的热气和暖色");
  assert.equal(openingLighting("毛毛雨中的灰亮柔光。"), "毛毛雨中的灰亮柔光");
  // 静态开场细节完整保留，不再在第一个逗号处一刀切掉。
  assert.equal(openingLighting("清晨低角度阳光，暖黄色斜光，屋檐下留柔和阴影"), "清晨低角度阳光，暖黄色斜光，屋檐下留柔和阴影");
  assert.equal(
    openingLighting("开场全屋陷入柔和深暗的夜色，书桌电脑、充电掌机与右侧小夜灯均处于关闭熄灭状态、不发光；房门推开时左侧走廊暖金光斜切入室。"),
    "开场全屋陷入柔和深暗的夜色，书桌电脑、充电掌机与右侧小夜灯均处于关闭熄灭状态、不发光"
  );
  assert.equal(openingLighting(""), "");
  const prompt = buildLocationReferenceImagePrompt({ location: { ...YARD_LOCATION, lighting: yard }, characterNames: ["咕嘎"] });
  assert.match(prompt, /^光线：午后暖黄的光$/mu);
  assert.doesNotMatch(prompt, /乌云|大雨|湿润/u);

  // 2026-12-06（银狼的卧室实测）：自动带入开场固定陈设熄灭/黑屏状态，踢掉后续按亮和手持奶瓶，并禁止微缩剖面盒构图。
  const bedroomPrompt = buildLocationReferenceImagePrompt({
    location: {
      name: "银狼的卧室",
      sourceSceneIds: ["S2", "S3"],
      layout: "房门位于最左侧；中左书桌放着电脑显示器与掌机充电座；右侧大床旁床头柜摆着蘑菇形床头小夜灯。",
      lighting: "开场全屋陷入柔和深暗的夜色，书桌电脑、充电掌机与右侧小夜灯均处于关闭熄灭状态、不发光；两秒静音定格后，右侧床头小夜灯被按亮。"
    },
    characterNames: ["刃", "星", "银狼"],
    props: [
      {
        name: "空奶瓶（后变为温热的奶瓶）",
        appearanceAndSupport: "透明玻璃奶瓶。S1至S4被星抱在怀中，S4稳稳立放在刃卧室床头柜上。"
      },
      {
        name: "银狼房间的电脑、游戏掌机与小夜灯",
        appearanceAndSupport: "书桌中央的电脑显示器与桌角充电座上竖直安放的游戏掌机在S2至S3全程处于屏幕漆黑熄灭、无任何背光与画面的关闭状态；右侧床头柜的圆润小夜灯在S2开场处于关闭熄灭不发光状态，在两秒静音定格结束后亮起柔和暖黄光并持续至S3结束。"
      }
    ],
    artStyle: "日系 2.5D 暖色系 Q 版动画"
  });
  assert.match(bedroomPrompt, /屏幕漆黑熄灭、无任何背光与画面的关闭状态/u);
  assert.match(bedroomPrompt, /小夜灯在S2开场处于关闭熄灭不发光状态/u);
  assert.doesNotMatch(bedroomPrompt, /亮起柔和暖黄光|空奶瓶/u);
  assert.match(bedroomPrompt, /完整天花板.*严禁画成无天花板的微缩模型盒/u);

  // 2026-12-06（午夜薯片拆弹行动 run-b543a64d 客厅回归）：
  // 1) 括号里的角色占位说明（供银狼倒挂、星熟睡、黑猫趴着）只剥括号，不能连带把「深蓝暖调布艺三人沙发」整句删掉；
  // 2) 光线第一句若仅为画风总起，跳过它取真正描述首场开场光线的下一句，并剥离 S1至S3破门前、角色夜视仪光源与 S3破门后门大开。
  const livingRoomPrompt = buildLocationReferenceImagePrompt({
    location: {
      name: "银狼与同伴同住家的客厅",
      sourceSceneIds: ["S1", "S2", "S3", "S4"],
      layout: "日系2.5D宫崎骏式温馨手绘居家客厅，木质地板配暖米色编织地毯。画面中后景偏中至右侧摆放一张深蓝暖调布艺三人沙发（沙发左侧供银狼倒挂靠背，沙发最右侧供星头朝右扶手熟睡，中右坐垫处趴着黑猫芝麻酥）；沙发左前方偏左为低矮暖木色茶几（沙发正前方中左至右侧留出宽敞地毯过道），茶几下方地毯前缘偏左散放游戏卡带；客厅最左侧后墙为通往走廊的紧闭卧室门；沙发后方墙壁偏左挂着红字电子钟与警告便签；墙面右上角安装一台白色壁挂空调。",
      lighting: "日系2.5D暖色系动画融合少量新海诚式通透微光。S1至S3破门前全屋熄灯漆黑，仅靠窗外微弱青灰月色、墙上红色电子钟数字光与银狼战术夜视仪的幽绿微光勾勒轮廓，最左侧卧室门缝完全漆黑不发光；S3破门后至S4，最左侧卧室门大开，走廊清冷微白光自画面最左侧向右斜斜切入客厅，在暗暖色系沙发与地毯上形成冷暖交错的戏剧光影。"
    },
    characterNames: ["银狼", "星", "芝麻酥", "刃"],
    props: [
      {
        name: "电子钟与警告便签",
        appearanceAndSupport: "挂于客厅后墙偏左处；黑色方形电子钟屏幕亮着清晰红字「01:00」，紧邻右侧贴着一张鹅黄色手写便签，上面画有醒目大红叉并写着「半夜吵醒点刀哥＝死」（文字仅作画面图形显示）。"
      }
    ],
    artStyle: "日系 2.5D 暖色系 Q 版动画，宫崎骏电影风格，少量新海诚光景"
  });
  const layoutLine = livingRoomPrompt.split("\n").find((line) => line.startsWith("布局：")) || "";
  const lightingLine = livingRoomPrompt.split("\n").find((line) => line.startsWith("光线：")) || "";
  assert.match(layoutLine, /画面中后景偏中至右侧摆放一张深蓝暖调布艺三人沙发；/u);
  assert.match(layoutLine, /（沙发正前方中左至右侧留出宽敞地毯过道）/u);
  assert.doesNotMatch(layoutLine, /银狼|星|芝麻酥|刃|倒挂|熟睡/u);
  assert.equal(lightingLine, "光线：全屋熄灯漆黑，仅靠窗外微弱青灰月色、墙上红色电子钟数字光勾勒轮廓，最左侧卧室门缝完全漆黑不发光");
  assert.doesNotMatch(lightingLine, /破门|夜视仪|银狼|门大开|走廊清冷微白光/u);

  // 合法反例：逗号分句中的角色说明不误删家具、纯括号角色句不留孤立标点、单句画风光线与自带具体光态的首句不被误跳。
  assert.equal(
    layoutWithoutCharacters("中景摆放原木长餐桌，配有普通木餐椅与一把专供星坐着晃脚的矮小木板凳；（银狼的专属角落）。", ["银狼", "星"]),
    "中景摆放原木长餐桌。"
  );
  assert.equal(openingLighting("日系2.5D暖色系动画融合少量新海诚式通透微光。"), "日系2.5D暖色系动画融合少量新海诚式通透微光");
  assert.equal(
    openingLighting("全片统一为暖金色斜射午后日光搭配少量新海诚式通透光晕。后续转为深蓝夜色。"),
    "全片统一为暖金色斜射午后日光搭配少量新海诚式通透光晕"
  );
  assert.equal(
    openingLighting("S2为明亮清透的午后暖阳由右侧落地窗斜洒入客厅，室内吊灯保持熄灭不发光；S4经过四十分钟后转为晚阳。", { firstSceneId: "S2" }),
    "明亮清透的午后暖阳由右侧落地窗斜洒入客厅，室内吊灯保持熄灭不发光"
  );

  // 2026-12-19（run-9e779154 走廊矮柜实测回归）：S1 句首无「在」字的动态推碰/滑落描述不能漏进开场空景，
  // 仅保留开场静置礼盒状态；合法反例：同场 S1 静态平放/闭合描述照常保留。
  const corridorPrompt = buildLocationReferenceImagePrompt({
    location: {
      name: "住宅走廊矮柜旁",
      sourceSceneIds: ["S1", "S2", "S3"],
      layout: "走廊靠墙摆放胡桃木矮柜，台面中段放着小狐狸图案礼盒，右角摆着陶瓷花瓶。",
      lighting: "午后明朗阳光斜射入走廊，在木地板上投出柔和光斑。"
    },
    characterNames: ["银狼", "刃", "芝麻酥"],
    props: [
      {
        name: "小狐狸图案礼盒与狐狸限定掌机",
        appearanceAndSupport: "浅米底印有小狐狸轮廓图案的方形硬质礼盒，平放于走廊矮柜台面中段；S1被热瓷盘推碰后盒盖滑落至矮柜台面右缘斜放，敞开的盒底托盘内平躺着崭新锃亮、屏幕完整熄灭的深灰配橙狐狸限定掌机。"
      },
      {
        name: "陶瓷花瓶",
        appearanceAndSupport: "S1开场整齐静置在住宅走廊矮柜台面右角的米白哑光陶瓷花瓶。"
      }
    ],
    artStyle: "2.5D日系Q版轻喜剧动画"
  });
  assert.match(corridorPrompt, /浅米底印有小狐狸轮廓图案的方形硬质礼盒，平放于走廊矮柜台面中段/u);
  assert.doesNotMatch(corridorPrompt, /推碰|滑落|敞开的盒底托盘|深灰配橙狐狸限定掌机/u);
  assert.match(corridorPrompt, /S1开场整齐静置在住宅走廊矮柜台面右角的米白哑光陶瓷花瓶/u);

  // 2026-12-19（run-7b48f0c2 厨房退回描边实测回归）：2.5D 混合画风生空景时剥离人物赛璐璐/描边/动画词，
  // 防止厨房等线条密集场景退回动漫线稿；合法反例：纯 2D/水彩/3D 统一画风原样保留。
  const hybridNew = "2.5D日系Q版轻喜剧动画（清晰深色描边2D赛璐璐Q版角色，搭配电影级暖光3D精装实景摄影背景、明亮阳光光斑、暖黄氛围灯与浅景深奶油虚化）";
  const hybridOld = "2.5D 日系动画风格，赛璐璐人物，半写实 3D 背景，低饱和度配色，柔和电影级光影。";
  for (const style of [hybridNew, hybridOld]) {
    const kitchenPrompt = buildLocationReferenceImagePrompt({
      location: { name: "温馨厨房", sourceSceneIds: ["S1"], layout: "胡桃木橱柜配奶白石台面，右侧明亮窗户。", lighting: "清晨阳光斜射入室，台面暖黄灯带开启" },
      artStyle: style
    });
    assert.match(kitchenPrompt, /^画风：电影级3D精装建筑室内渲染与电影实景摄影质感/mu);
    assert.doesNotMatch(kitchenPrompt, /赛璐璐|描边|Q版|低饱和/u);
  }
  assert.equal(sceneArtStyleForLocationImage("二维日系动画"), "二维日系动画");
  assert.equal(sceneArtStyleForLocationImage("水彩绘本"), "水彩绘本");
  assert.equal(sceneArtStyleForLocationImage("三维卡通动画"), "三维卡通动画");
  assert.equal(sceneArtStyleForLocationImage(""), "");

  // 2026-12-19（run-7b48f0c2 实测回归）：即使 layout 未点名道具名、且道具说明后半句提到角色名或后续变化，
  // 只要道具开场静态部分明确点名了本场地，就必须带入开场初态；同时绝不漏入手持道具或后续带入/推开/碎屏态。
  const run7bProps = [
    {
      name: "不锈钢自动喂食器（带凹痕金属食盆）",
      appearanceAndSupport: "圆润银白色机身配半圆形不锈钢金属食盆，稳稳摆放在温馨厨房料理台左端桌角；不锈钢食盆内壁完全干燥光洁、无任何食物残留。"
    },
    {
      name: "烤盘与金属夹子",
      appearanceAndSupport: "深灰色长方形不粘烘焙烤盘与细长银色不锈钢食品夹；S1开场稳放于温馨厨房料理台中右侧，烤盘内排列着刚出炉、冒着细密热气的金黄小鱼干，刃夹完最后一条后烤盘内无剩余鱼干。"
    },
    {
      name: "限定掌机礼盒与限定掌机本体",
      appearanceAndSupport: "印有银紫色几何线条的硬质哑光白限量版掌机方盒；S1开场礼盒刚拆封、盒盖虚扣摆在走廊尽头矮柜台面中央，被热白瓷盘边缘推开后白色盒盖滑落至矮柜左侧台面；S3掌机屏面彻底碎裂成密布蛛网状裂纹。"
    },
    {
      name: "白瓷盘与金黄小鱼干",
      appearanceAndSupport: "温润釉面圆形浅口白瓷盘；S1盛满金黄小鱼干，由银狼单手端出厨房并稳放于走廊尽头矮柜台面右后靠墙一侧。"
    },
    {
      name: "易拉罐汽水",
      appearanceAndSupport: "蓝银撞色金属易拉罐汽水；S1至S2前半段始终稳握在银狼左手中。"
    }
  ];
  const kitchenWithProps = buildLocationReferenceImagePrompt({
    location: { name: "温馨厨房", sourceSceneIds: ["S1", "S2"], layout: "料理台左端留有宠物喂食区桌角，中右侧为备餐区。", lighting: "清晨阳光斜射入室" },
    characterNames: ["银狼", "刃", "芝麻酥", "星"],
    props: run7bProps
  });
  assert.match(kitchenWithProps, /不锈钢自动喂食器（.*稳稳摆放在温馨厨房料理台左端桌角/u);
  assert.match(kitchenWithProps, /烤盘与金属夹子（.*S1开场稳放于温馨厨房料理台中右侧，烤盘内排列着刚出炉、冒着细密热气的金黄小鱼干）/u);
  assert.doesNotMatch(kitchenWithProps, /刃夹完|限定掌机|易拉罐汽水/u);

  const corridorWithProps = buildLocationReferenceImagePrompt({
    location: { name: "走廊尽头矮柜旁", sourceSceneIds: ["S1", "S3"], layout: "左侧靠墙摆着浅胡桃木低矮边柜，柜面平整宽阔。", lighting: "清晨阳光斜洒入走廊" },
    characterNames: ["银狼", "刃", "芝麻酥", "星"],
    props: run7bProps
  });
  assert.match(corridorWithProps, /限定掌机礼盒与限定掌机本体（.*S1开场礼盒刚拆封、盒盖虚扣摆在走廊尽头矮柜台面中央）/u);
  assert.doesNotMatch(corridorWithProps, /被热白瓷盘边缘推开|盒盖滑落|彻底碎裂|白瓷盘|不锈钢自动喂食器|易拉罐汽水/u);
});

test("空景参照另一个地点的场景图：多一行说明参考图管什么，不带时逐字不变", () => {
  // run-7494cdb4：院子已设空景，屋檐下只发文字，即梦画成了瓦色、墙色都不一样的另一栋房子。
  const eaves = { name: "爷爷家屋檐下", sourceSceneIds: ["S2"], layout: "屋檐下放着小桌和藤椅。", lighting: "柔和的暖影" };
  const withReference = buildLocationReferenceImagePrompt({ location: eaves, referenceLocationName: "爷爷家小院院子" });
  assert.equal(withReference.split("\n")[2],
    "参考图：本片另一个地点「爷爷家小院院子」的场景参考图，和这里连在一起。画面里看得到的房屋、屋顶、墙、门窗和地面，样式、材质和颜色都照参考图画，画风和色调与参考图一致；取景按下面的布局来，不要照抄参考图的构图。");
  assert.equal(withReference.split("\n")[1], "地点：爷爷家屋檐下");
  assert.equal(buildLocationReferenceImagePrompt({ location: eaves, referenceLocationName: "  " }), buildLocationReferenceImagePrompt({ location: eaves }));
  assert.doesNotMatch(buildLocationReferenceImagePrompt({ location: eaves }), /^参考图：/mu);
});

test("能当参照的地点：已设图、名字唯一、不是目标本身；默认选同一场戏里出现过的那个", () => {
  const plan = yardPlan({ locationReferences: [ref("爷爷家小院院子", YARD), ref("爷爷家小院院门口", GATE)] });
  assert.deepEqual(locationReferenceSources(plan, 2).map((row) => [row.index, row.location.name, row.reference.referenceImageDataUrl]),
    [[0, "爷爷家小院院子", YARD], [1, "爷爷家小院院门口", GATE]]);
  assert.deepEqual(locationReferenceSources(plan, 0).map((row) => row.index), [1], "不列目标地点自己");
  assert.deepEqual(locationReferenceSources(yardPlan(), 2), [], "没设图的地点不列");
  const duplicate = yardPlan({ locationReferences: [ref("爷爷家小院院门口", GATE)] });
  duplicate.visualDesign.locations.push({ name: "爷爷家小院院门口", sourceSceneIds: ["S9"] });
  assert.deepEqual(locationReferenceSources(duplicate, 2), [], "同名地点对不上是哪一个，不列");
  // 屋檐下 S2/S4 与院子 S1/S2 同场；与院门口 S3 不同场。
  const locations = plan.visualDesign.locations;
  const candidates = locationReferenceSources(plan, 2).map((row) => row.location);
  assert.equal(defaultReferenceLocation(locations[2], candidates)?.name, "爷爷家小院院子");
  assert.equal(defaultReferenceLocation(locations[1], [locations[0]]), null, "不同场就不默认带");
  assert.equal(defaultReferenceLocation(locations[2], []), null);
});

test("即梦请求体：场景图按次指定尺寸与 JPEG；角色图不传时与原来逐字相同", () => {
  const config = { model: "seedream", size: "1728x2304", outputFormat: "png", maxImages: 6, imageField: "image" };
  const scene = buildJimengImageRequestBody(config, { prompt: "空景", count: 2, size: "2560x1440", outputFormat: "jpeg" });
  assert.equal(scene.size, "2560x1440");
  assert.equal(scene.output_format, "jpeg");
  assert.equal(Object.hasOwn(scene, "image"), false, "空景不带参考图");
  const character = buildJimengImageRequestBody(config, { prompt: "角色", count: 1 });
  assert.deepEqual(character, { model: "seedream", prompt: "角色", size: "1728x2304", stream: true, response_format: "b64_json",
    watermark: false, sequential_image_generation: "disabled", output_format: "png" });
});

async function fakeJimeng() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    requests.push({ url: req.url, body });
    const count = Number(body.sequential_image_generation_options?.max_images) || 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ model: body.model, created: 1, data: Array.from({ length: count }, (_, index) => ({
      b64_json: Buffer.from(`scene-${index}`).toString("base64"), size: body.size })) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { requests, base: `http://127.0.0.1:${server.address().port}/api/v3`, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("真实 HTTP：即梦空景任务发出的请求、落盘的产物，以及地点不对时的拒绝", async () => {
  const jimeng = await fakeJimeng();
  const runtime = await createStoryboardRuntime({ env: { JIMENG_BASE_URL: jimeng.base, JIMENG_API_KEY: "fake-jimeng-key", JIMENG_IMAGE_MODEL: "doubao-seedream-test" } });
  try {
    const { api, wait, run, variant, input } = runtime;
    const planTask = await wait((await api("/api/tasks/create", { ...run, kind: "animationPlan", input: {
      variantId: variant.id, creatorProfile: input.creatorProfile, animationPlanVersion: "4.0", targetAspectRatio: "16:9", backgroundMusicEnabled: false
    } })).task);
    assert.equal(planTask.status, "completed", JSON.stringify(planTask.error));
    const planId = `animationPlan:${variant.id}`;
    const planEntry = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts[planId];
    const plan = planEntry.content;
    const locations = plan.visualDesign.locations;
    const index = locations.findIndex((row) => locations.filter((other) => other.name === row.name).length === 1);
    assert.ok(index >= 0, "有名字唯一的地点");
    const productionContext = { projectId: run.projectId, runId: run.runId, planArtifactId: planId,
      planRevision: planEntry.lineage.revision, planDigest: planEntry.lineage.contentDigest, mediaNamespace: planEntry.lineage.mediaNamespace };

    const done = await wait((await api("/api/tasks/create", { ...run, kind: "locationReferenceImages", input: {
      variantId: variant.id, locationIndex: index, count: 2, productionContext
    } })).task);
    assert.equal(done.status, "completed", JSON.stringify(done.error));
    const [request] = jimeng.requests;
    assert.equal(request.body.size, "2560x1440");
    assert.equal(request.body.output_format, "jpeg");
    assert.equal(Object.hasOwn(request.body, "image"), false);
    assert.equal(request.body.prompt, buildLocationReferenceImagePrompt({ location: locations[index],
      characterNames: plan.productionStrategy.characterNames, artStyle: plan.productionStrategy.artStyle, count: 2 }), "没传提示词时用同一份构建器");
    const artifact = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts[`locationImages:${variant.id}:${index}`];
    assert.equal(artifact.content.locationName, locations[index].name);
    assert.equal(artifact.content.results.length, 2);
    assert.match(artifact.content.results[0].url, /scene-\d+-reference-.*\.jpg$/u);
    assert.equal(artifact.content.results[0].locationName, locations[index].name);

    // 页面传来的提示词原样发出。
    await wait((await api("/api/tasks/create", { ...run, kind: "locationReferenceImages", input: {
      variantId: variant.id, locationIndex: index, count: 1, prompt: "只画一个空院子。", outputAspectRatio:"9:16", imageSize:"3K", productionContext
    } })).task);
    assert.equal(jimeng.requests.at(-1).body.prompt, "只画一个空院子。");
    assert.equal(jimeng.requests.at(-1).body.size, "2160x3840");

    await assert.rejects(api("/api/tasks/create", { ...run, kind: "locationReferenceImages", input: {
      variantId: variant.id, locationIndex: locations.length + 3, count: 1, productionContext } }),
      (error) => error.response.code === "TASK_LOCATION_MISSING");
  } finally {
    await runtime.close();
    await jimeng.close();
  }
});

test("真实 HTTP：空景参照另一个地点时，那张图从分镜里取、随请求发给即梦；参照不对就拒绝", async () => {
  const jimeng = await fakeJimeng();
  const runtime = await createStoryboardRuntime({ env: { JIMENG_BASE_URL: jimeng.base, JIMENG_API_KEY: "fake-jimeng-key", JIMENG_IMAGE_MODEL: "doubao-seedream-test" } });
  try {
    const { api, wait, run, variant, input } = runtime;
    const planTask = await wait((await api("/api/tasks/create", { ...run, kind: "animationPlan", input: {
      variantId: variant.id, creatorProfile: input.creatorProfile, animationPlanVersion: "4.0", targetAspectRatio: "16:9", backgroundMusicEnabled: false
    } })).task);
    assert.equal(planTask.status, "completed", JSON.stringify(planTask.error));
    const planId = `animationPlan:${variant.id}`;
    const planEntry = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts[planId];
    const locations = planEntry.content.visualDesign.locations;
    const unique = locations.map((row, index) => index).filter((index) => locations.filter((other) => other.name === locations[index].name).length === 1);
    assert.ok(unique.length >= 3, "至少有三个名字唯一的地点");
    const [source, target, unset] = unique;
    const committed = await api("/api/production/artifact/commit", {
      ...run, artifactId: planId, artifactType: "animationPlan", requestId: "request-yard-reference",
      content: withLocationReference(planEntry.content, ref(locations[source].name, YARD, "用户上传")),
      expectedCurrentRevision: planEntry.lineage.revision, dependencies: planEntry.lineage.dependencies, createMediaNamespace: true
    });
    const productionContext = { projectId: run.projectId, runId: run.runId, planArtifactId: planId,
      planRevision: committed.lineage.revision, planDigest: committed.lineage.contentDigest, mediaNamespace: committed.lineage.mediaNamespace };
    const create = (extra) => api("/api/tasks/create", { ...run, kind: "locationReferenceImages", input: {
      variantId: variant.id, locationIndex: target, count: 1, productionContext, ...extra } });

    const done = await wait((await create({ referenceLocationIndex: source })).task);
    assert.equal(done.status, "completed", JSON.stringify(done.error));
    const request = jimeng.requests.at(-1).body;
    assert.equal(request.image, YARD, "参照图是分镜里那张");
    assert.equal(request.prompt, buildLocationReferenceImagePrompt({ location: locations[target],
      characterNames: planEntry.content.productionStrategy.characterNames, artStyle: planEntry.content.productionStrategy.artStyle,
      count: 1, referenceLocationName: locations[source].name }), "回退提示词带上参照那一行");
    const artifact = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts[`locationImages:${variant.id}:${target}`];
    assert.equal(artifact.content.results[0].referenceLocationName, locations[source].name);
    const tasks = await fs.readFile(path.join(runtime.root, "state", run.projectId, run.runId, "tasks", "index.json"), "utf8");
    assert.equal(tasks.includes(YARD.slice(22)), false, "Task Store 不存参照图");

    // 不带参照时请求体与原来一样，没有 image。
    await wait((await create({})).task);
    assert.equal(Object.hasOwn(jimeng.requests.at(-1).body, "image"), false);

    await assert.rejects(create({ referenceLocationIndex: target }), (error) => error.response.code === "TASK_LOCATION_REFERENCE_INVALID");
    await assert.rejects(create({ referenceLocationIndex: unset }), (error) => error.response.code === "TASK_LOCATION_REFERENCE_MISSING"
      && /还没有设场景参考图/u.test(error.response.error));
    await assert.rejects(create({ referenceLocationIndex: locations.length + 3 }), (error) => error.response.code === "TASK_LOCATION_REFERENCE_MISSING");
    await assert.rejects(create({ referenceLocationIndex: "院子" }), (error) => error.response.code === "TASK_INPUT_INVALID");
  } finally {
    await runtime.close();
    await jimeng.close();
  }
});

test("页面：生成场景参考图弹窗预填提示词，生成时发出地点序号与可编辑的提示词", async () => {
  const { app, requests } = await locationPage();
  app.openLocationImageGenerator("临时受阻点");
  assert.equal(app.elements.locationImageLocation.value, "2");
  assert.match(app.elements.locationImagePromptPreview.value, /^生成一张场景参考图：只画地点本身/u);
  assert.match(app.elements.locationImagePromptPreview.value, /地点：临时受阻点/u);
  app.elements.locationImagePromptPreview.value = "只画空街口。";
  app.elements.locationImageCount.value = "3";
  await app.generateLocationReferenceImages();
  const created = requests.find((request) => request.url === "/api/tasks/create");
  assert.equal(created.body.kind, "locationReferenceImages");
  assert.equal(created.body.input.locationIndex, 2);
  assert.equal(created.body.input.count, 3);
  assert.equal(created.body.input.prompt, "只画空街口。");
  assert.equal(created.body.input.productionContext.planArtifactId, "animationPlan:V2");
  assert.match(app.elements.locationImageStatus.textContent, /测试桩/u, "失败原样显示");
});

test("页面：挑一张空景设为场景参考图，提交的分镜里写明是即梦生成的空景", async () => {
  const { app, requests } = await locationPage();
  app.openLocationImageGenerator("出发点");
  app.state.locationImageGeneration.resultsTarget = "V2:0";
  app.state.locationImageGeneration.results = [{ status: "ready", url: YARD, filename: "scene-1.jpg", model: "doubao-seedream-5-0-260128" }];
  await app.useGeneratedLocationImage("0");
  const commit = requests.find((request) => request.url === "/api/production/artifact/commit");
  assert.ok(commit, "发出了提交");
  const [entry] = commit.body.content.locationReferences;
  assert.equal(entry.locationName, "出发点");
  assert.equal(entry.referenceImageName, "scene-1.jpg");
  assert.match(entry.referenceImageNotes, /生成的空景$/u);
  assert.match(entry.referenceImageDataUrl, /^data:image\/png;base64,/u);
});

test("页面：参照已设的场景图——只列已设图的别的地点，默认选同场那个，请求只带序号不带图", async () => {
  const { app, requests } = await locationPage();
  const plan = structuredClone(app.fixture.animationPlan);
  // 临时受阻点（S3）与途中第一段空间同场；出发点不同场。两处都设了图，临时避让处没设。
  plan.visualDesign.locations[1].sourceSceneIds = ["S2", "S3"];
  const withRefs = withLocationReference(withLocationReference(plan, ref("出发点", GATE)), ref("途中第一段空间", YARD));
  app.state.animationPlans.V2 = withRefs;
  app.openLocationImageGenerator("临时受阻点");
  const options = [...app.elements.locationImageReference.innerHTML.matchAll(/<option value="([^"]*)">([^<]*)</gu)].map((match) => [match[1], match[2]]);
  assert.deepEqual(options, [["", "不带"], ["0", "出发点"], ["1", "途中第一段空间"]]);
  assert.equal(app.elements.locationImageReference.value, "1", "默认选同场的那个");
  assert.equal(app.elements.locationImageReferenceThumb.src, YARD);
  assert.match(app.elements.locationImagePromptPreview.value, /^参考图：本片另一个地点「途中第一段空间」的场景参考图/mu);
  await app.generateLocationReferenceImages();
  const created = requests.find((request) => request.url === "/api/tasks/create");
  assert.equal(created.body.input.referenceLocationIndex, 1);
  assert.equal(JSON.stringify(created.body).includes("data:image"), false, "请求里没有图");

  app.elements.locationImageReference.value = "";
  app.handleLocationImageReferenceChange();
  assert.doesNotMatch(app.elements.locationImagePromptPreview.value, /^参考图：/mu);
  requests.length = 0;
  await app.generateLocationReferenceImages();
  assert.equal(Object.hasOwn(requests.find((request) => request.url === "/api/tasks/create").body.input, "referenceLocationIndex"), false);

  // 换到不同场的地点：默认不带。
  app.elements.locationImageLocation.value = "4";
  app.handleLocationImageLocationChange();
  assert.equal(app.elements.locationImageReference.value, "");
});

test("页面：参照别的地点生成的空景，设为场景参考图时备注写明参照了哪里", async () => {
  const { app, requests } = await locationPage();
  app.openLocationImageGenerator("出发点");
  app.state.locationImageGeneration.resultsTarget = "V2:0";
  app.state.locationImageGeneration.results = [{ status: "ready", url: YARD, filename: "scene-1.jpg", model: "doubao-seedream-5-0-260128", referenceLocationName: "途中第一段空间" }];
  await app.useGeneratedLocationImage("0");
  const [entry] = requests.find((request) => request.url === "/api/production/artifact/commit").body.content.locationReferences;
  assert.match(entry.referenceImageNotes, /参照「途中第一段空间」生成的空景$/u);
});
