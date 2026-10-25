import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { shotVideoCharacterBoundaryWarning } from "../src/shot-video-continuity.js";
import { CHARACTER_BOUNDARY_WARNING_PREFIX, InputError } from "../src/validation.js";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";

// 镜头视频的角色边界检查只提醒、不拦截（2026-10-25，用户决定）。起因：固定角色「咕嘎」穿企鹅连体衣，
// 边界禁止「真实企鹅」「企鹅脚」，人物精修写出「脚下是橙黄色脚套（服装配套，非真实企鹅脚）」——
// 模型在服从边界，否定判定却不认「非」，那一镜在调供应商之前就被拦死。判定一字未改，只是不再抛错：
// 照常生成，偏差作为任务提醒显示在镜头卡上，不进 Artifact。

const FORBIDDEN_PENGUIN = {
  canonicalName: "真实企鹅动物形态",
  terms: ["真实企鹅动物形态", "真实企鹅", "企鹅身体", "企鹅脚"],
  scope: "appearance",
  evidenceLevel: "inferred",
  reason: "测试夹具：固定角色是穿企鹅连体衣的人类小女孩"
};
const GUGA_FOOT = "短发小女孩，穿黑白企鹅连体衣（帽子上有黄色的嘴），脚下是橙黄色脚套（服装配套，非真实企鹅脚）。";

const guardrails = Object.freeze({
  fixedCharacterBoundary: {
    schemaVersion: "2.0",
    characterName: "咕嘎",
    requiredTraits: [{ canonicalName: "企鹅连体衣", terms: ["企鹅连体衣"], scope: "appearance" }],
    allowedTraits: [],
    forbiddenTraits: [FORBIDDEN_PENGUIN]
  }
});
const reference = (characterName, appearancePrompt) => ({
  characterName, storyRole: "主角", identity: "小女孩", appearancePrompt, consistencyTags: [], forbiddenChanges: []
});

test("镜头视频的角色边界：禁止写法与缺必需事实都只返回提醒，不抛错", () => {
  const warning = shotVideoCharacterBoundaryWarning([reference("咕嘎", GUGA_FOOT)], guardrails, { videoPrompt: "咕嘎跑过院子。" });
  assert.equal(warning, "characterReference 未沿用全局角色边界：混入全局边界禁止特征：真实企鹅、企鹅脚");
  assert.match(
    shotVideoCharacterBoundaryWarning([reference("咕嘎", "短发小女孩，斜挎绿色小包")], guardrails, {}),
    /缺少全局必需角色事实：企鹅连体衣/u
  );
});

test("镜头视频的角色边界：判定没变——否定语境照旧放行，配角不查，合规时是空串", () => {
  assert.equal(shotVideoCharacterBoundaryWarning([reference("咕嘎", "穿企鹅连体衣，无企鹅脚")], guardrails, {}), "");
  assert.equal(shotVideoCharacterBoundaryWarning([reference("奶奶", "真实企鹅一样的围裙")], guardrails, {}), "");
  assert.equal(shotVideoCharacterBoundaryWarning([], guardrails, { videoPrompt: "院子里只有风。" }), "");
});

test("镜头视频的角色边界：镜头里有固定角色却没带它的角色参考，仍然硬失败", () => {
  assert.throws(
    () => shotVideoCharacterBoundaryWarning([reference("奶奶", "灰发")], guardrails, { videoPrompt: "咕嘎跑过院子。" }),
    (error) => error instanceof InputError && /当前镜头包含固定角色「咕嘎」，但请求未携带其全局角色参考边界/u.test(error.message)
  );
});

test("服务端接线：镜头视频任务把提醒转成 notices，写 Artifact 前剥掉；三处提醒共用一份前缀", () => {
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const workflow = fs.readFileSync(new URL("../src/workflow.js", import.meta.url), "utf8");
  const definition = server.slice(server.indexOf("function shotVideoTaskDefinition"), server.indexOf("function artifactRouteTaskDefinition"));
  assert.match(definition, /noticesForResult: \(generated\) => \[generated\?\.boundaryWarning\]\.filter\(Boolean\)/u);
  assert.match(definition, /const \{ boundaryWarning: _boundaryWarning, \.\.\.result \} = generated \|\| \{\};/u);
  assert.match(server, /shotVideoCharacterBoundaryWarning\(request\.characterReferences, visualGuardrails, request\.shot\)/u);
  assert.doesNotMatch(server, /ensureCharacterReferencesMatchBoundary|ensureCharacterReferenceMatchesBoundary/u, "镜头视频这一步不再调用抛错的版本");
  assert.doesNotMatch(server + workflow, /模型输出未通过校验：\$\{boundaryWarning/u, "只提醒的地方不再写成失败");
  assert.equal(CHARACTER_BOUNDARY_WARNING_PREFIX, "角色边界提醒（未拦截）：");
});

test("真实 HTTP：分镜里固定角色外观命中禁止写法，镜头视频任务不再被角色边界拦下", async () => {
  const runtime = await createStoryboardRuntime({
    env: { SEEDANCE_VIDEO_RESOLUTION: "", MINIMAX_VIDEO_RESOLUTION: "" },
    transformBoundary: (boundary) => ({
      ...boundary,
      forbiddenTraits: [{ ...FORBIDDEN_PENGUIN, triggerEvidence: boundary.requiredTraits[0].triggerEvidence }]
    })
  });
  try {
    const { api, wait, run, variant, input } = runtime;
    const loaded = await api("/api/production/run/load", { ...run, includeContent: true });
    const copies = {
      creatorProfile: input.creatorProfile,
      referenceAnalysis: loaded.latestArtifacts.referenceAnalysis.content,
      sourceScriptReconstruction: loaded.latestArtifacts.sourceScriptReconstruction.content,
      creativeBrief: loaded.latestArtifacts.creativeBrief.content,
      visualGuardrails: loaded.latestArtifacts.visualGuardrails.content
    };
    assert.equal(copies.visualGuardrails.fixedCharacterBoundary.forbiddenTraits[0].canonicalName, "真实企鹅动物形态");

    const planTask = await wait((await api("/api/tasks/create", { ...run, kind: "animationPlan", input: {
      variantId: variant.id, creatorProfile: input.creatorProfile, animationPlanVersion: "4.0", targetAspectRatio: "16:9", backgroundMusicEnabled: false
    } })).task);
    assert.equal(planTask.status, "completed", JSON.stringify(planTask.error));

    // 照「设为人物参考图」那样提交一版分镜：固定角色的外观写成用户 Run 里那句。
    const planId = `animationPlan:${variant.id}`;
    const planEntry = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts[planId];
    const fixedName = copies.visualGuardrails.fixedCharacterBoundary.characterName;
    const content = structuredClone(planEntry.content);
    const fixedIndex = content.characterReferencePrompts.findIndex((row) => row.characterName === fixedName);
    assert.ok(fixedIndex >= 0, "分镜里有固定角色的角色参考");
    content.characterReferencePrompts[fixedIndex].appearancePrompt = `${fixedName}，${GUGA_FOOT}`;
    const committed = await api("/api/production/artifact/commit", {
      ...run, artifactId: planId, artifactType: "animationPlan", content, requestId: "request-guga-foot",
      expectedCurrentRevision: planEntry.lineage.revision, dependencies: planEntry.lineage.dependencies, createMediaNamespace: true
    });
    const lineage = committed.lineage;
    const productionContext = { projectId: run.projectId, runId: run.runId, planArtifactId: planId,
      planRevision: lineage.revision, planDigest: lineage.contentDigest, mediaNamespace: lineage.mediaNamespace };

    const created = await api("/api/tasks/create", { ...run, kind: "shotVideo", input: {
      ...copies, variantId: variant.id, selectedVariantId: variant.id, shotId: content.shotPlan[0].shotId,
      count: 1, generationMode: "all_reference", continuityReferenceMode: "none", aspectRatio: "16:9",
      animationPromptSchemaVersion: "4.0", promptOverride: `${fixedName}抱起小猫。`, productionContext,
      modelOverrides: { shotVideo: { provider: "Seedance", model: "doubao-seedance-2-0-260128" } }, resolution: "720p",
      referenceAssets: [{ mediaType: "image", name: "ref.png", dataUrl: "data:image/png;base64,AA==", source: "upload" }]
    } });
    const done = await wait(created.task);
    // 测试服务器没有视频密钥，所以任务仍会失败——但必须是越过角色边界之后、在供应商那一步失败。
    assert.notEqual(done.status, "completed");
    assert.doesNotMatch(String(done.error?.message), /未沿用全局角色边界|全局角色参考边界/u, JSON.stringify(done.error));
    assert.match(String(done.error?.message), /Seedance|SEEDANCE|密钥|API Key/iu, JSON.stringify(done.error));
  } finally {
    await runtime.close();
  }
});

// ---- 页面 ----

const SHOT_ID = "A01";
const PLAN_LINEAGE = { artifactId: "animationPlan:V2", status: "current", revision: "animationPlan-V2-r1",
  contentDigest: "d".repeat(64), mediaNamespace: "project/run/animationPlan-V2-r1", createdAt: "2026-10-25T00:00:03Z", dependencies: [] };
const READY_VIDEO = { status: "ready", selectedIndex: 0,
  result: { videos: [{ outputUrl: "/media/a01-1.mp4" }, { outputUrl: "/media/a01-2.mp4" }], selectedIndex: 0, outputUrl: "/media/a01-1.mp4" } };
const WARNING = `${CHARACTER_BOUNDARY_WARNING_PREFIX}characterReference 未沿用全局角色边界：混入全局边界禁止特征：真实企鹅、企鹅脚`;

function pageFetch(app, { notices }) {
  const requests = [];
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });
  const fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url === "/api/tasks/create") {
      return ok({ task: { taskId: "task-shot", projectId: "project", runId: "run", kind: "shotVideo", status: "completed",
        targetArtifactIds: ["shotVideo:V2:A01"], notices, createdAt: "2026-10-25T00:00:04Z", updatedAt: "2026-10-25T00:00:05Z" } });
    }
    if (url === "/api/production/run/load") {
      const entry = (artifactId, content, createdAt) => ({ content, lineage: { artifactId, status: "current", revision: `${artifactId}-r1`,
        contentDigest: "a".repeat(64), createdAt, dependencies: [] } });
      return ok({ projectId: "project", runId: "run", lineageSchemaVersion: "1.0", latestArtifacts: {
        themeVariants: entry("themeVariants", app.fixture.themeVariants, "2026-10-25T00:00:01Z"),
        "variant:V2": entry("variant:V2", app.fixture.themeVariants.variants[1], "2026-10-25T00:00:01Z"),
        "fullStory:V2": entry("fullStory:V2", app.fixture.fullStory, "2026-10-25T00:00:02Z"),
        "animationPlan:V2": { content: app.fixture.animationPlan, lineage: PLAN_LINEAGE },
        "shotVideo:V2:A01": entry("shotVideo:V2:A01", READY_VIDEO, "2026-10-25T00:00:05Z")
      } });
    }
    return { ok: false, status: 500, json: async () => ({ ok: false, error: "UI 测试桩：不放行这个请求" }) };
  };
  return { fetch, requests };
}

async function shotVideoPage(notices) {
  let network;
  const app = await loadAppUi({ story: true, plan: true, windowSetTimeout: (fn) => setTimeout(fn, 0),
    fetch: (...args) => network.fetch(...args) });
  network = pageFetch(app, { notices });
  app.state.modelOverrides = { shotVideo: { provider: "Seedance", model: "doubao-seedance-2-0-260128" } };
  app.state.production.artifacts = { "animationPlan:V2": structuredClone(PLAN_LINEAGE) };
  Object.assign(app.state.shotVideoGeneration, { includePreviousShotFrames: false, includeCharacterReferences: false,
    referenceAssets: [{ id: "upload-1", mediaType: "image", name: "ref.png", dataUrl: "data:image/png;base64,AA==", sizeBytes: 3, durationSeconds: 0, source: "upload" }] });
  return { app, network };
}

test("页面：镜头视频任务完成且带角色边界提醒时，镜头卡显示 warn 提示、视频照常可用", async () => {
  const { app } = await shotVideoPage([WARNING]);
  assert.equal(await app.generateShotVideo(SHOT_ID, "阿岚抱起小猫。", { count: 2 }), true);
  const item = app.shotVideoStateItem(SHOT_ID);
  assert.equal(item.status, "ready");
  assert.equal(item.boundaryWarning, WARNING);
  const html = app.renderShotVideoResult(SHOT_ID);
  assert.match(html, /\/media\/a01-1\.mp4/u, "视频照常显示");
  assert.ok(html.includes(`<p class="warn">${WARNING}</p>`), html);
});

test("页面：没有提醒时不显示 warn 行", async () => {
  const { app } = await shotVideoPage([]);
  assert.equal(await app.generateShotVideo(SHOT_ID, "阿岚抱起小猫。", { count: 2 }), true);
  assert.equal(Object.hasOwn(app.shotVideoStateItem(SHOT_ID), "boundaryWarning"), false);
  assert.doesNotMatch(app.renderShotVideoResult(SHOT_ID), /class="warn"/u);
});

test("页面：「设为当前」提交这一镜时剥掉角色边界提醒，不进 Artifact", async () => {
  const { app, network } = await shotVideoPage([WARNING]);
  await app.generateShotVideo(SHOT_ID, "阿岚抱起小猫。", { count: 2 });
  network.requests.length = 0;
  await app.selectShotVideoCandidate(SHOT_ID, "1");
  const commit = network.requests.find((request) => request.url === "/api/production/artifact/commit");
  assert.ok(commit, "发出了提交请求");
  assert.equal(commit.body.content.selectedIndex, 1);
  assert.equal(Object.hasOwn(commit.body.content, "boundaryWarning"), false);
});
