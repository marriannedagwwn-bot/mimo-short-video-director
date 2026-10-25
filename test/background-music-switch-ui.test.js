import test from "node:test";
import assert from "node:assert/strict";
import { loadAppUi, storyboardPlanFixture, uiTask } from "./helpers/app-ui-harness.js";
import { mockFullStory } from "../src/mock.js";

// 2026-10-25：V3 候选卡上的配乐开关被碰了一下、确认框点了确定，V3 已有的分镜被整份重新生成，
// 差点作废它的单镜提示词与镜头视频；同时在 V2 页上看到的是「V3 · 动画生产包生成中…」。
// 这里锁住三件事：开关只在分场页、拨的只能是正在看的这一篇；分镜一栏只显示这一篇的任务；
// 别的篇的分镜跑完时页面不跳、也不在当前这一篇下面报错。

function recordingFetch(responses = {}) {
  const requests = [];
  const fetch = async (path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body });
    const result = typeof responses[path] === "function" ? responses[path](body) : responses[path];
    if (result === undefined) return { ok: false, status: 500, json: async () => ({ ok: false, error: "UI 测试桩：不放行这个请求" }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
  };
  return { fetch, requests };
}

const lineage = (artifactId, extra = {}) => ({
  artifactId, status: "current", revision: `${artifactId.replace(/:/gu, "-")}-r1`, contentDigest: "e".repeat(64), dependencies: [], ...extra
});

// 给 V3 也放一份完整剧情和分镜（默认带配乐）；夹具里 V2 是当前打开的那篇，分镜无配乐。
function withV3Plan(app, { backgroundMusicMode = "allowed" } = {}) {
  const variant = app.state.output.themeVariants.variants.find((row) => row.id === "V3");
  const fullStory = mockFullStory({ variant });
  const plan = storyboardPlanFixture(fullStory);
  app.state.fullStories.V3 = fullStory;
  app.state.animationPlans.V3 = { ...plan, productionStrategy: { ...plan.productionStrategy, backgroundMusicMode } };
  return { variant, fullStory, plan: app.state.animationPlans.V3 };
}

test("候选卡上只显示配乐状态，没有开关；分场页的开关跟着正在看的这一篇", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  withV3Plan(app);
  app.renderVariants(app.state.output.themeVariants);
  const cards = app.elements.variants.innerHTML;
  assert.equal(cards.includes("data-background-music"), false, "卡片上不能再有能拨的开关");
  assert.match(cards, /class="variant-music-state is-on"[^>]*>配乐 开</u, "V3 的分镜带配乐");
  assert.match(cards, /class="variant-music-state"[^>]*>配乐 关</u, "V2 的分镜无配乐");

  app.state.selectedVariantId = "V3";
  app.renderStoryPage();
  assert.ok(app.elements.storyMusicControl.innerHTML.includes('data-background-music="V3"'));
  assert.match(app.elements.storyMusicControl.innerHTML, / checked/u);
  app.state.selectedVariantId = "V2";
  app.renderStoryPage();
  assert.ok(app.elements.storyMusicControl.innerHTML.includes('data-background-music="V2"'));
  assert.equal(app.elements.storyMusicControl.innerHTML.includes(" checked"), false);
});

test("剧本格式的候选卡同样只显示配乐状态", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  const scriptVariants = { schemaVersion: "theme_variants_script/1.0", original: { summary: "原片概要", dialogue: [], strengths: [] },
    variants: ["V1", "V2", "V3"].map((id) => ({ id, title: `剧本${id}`, direction: "方向", summary: "概要", script: "剧本正文" })) };
  app.state.output.themeVariants = scriptVariants;
  app.renderVariants(scriptVariants);
  const cards = app.elements.variants.innerHTML;
  assert.equal(cards.includes("data-background-music"), false);
  assert.equal((cards.match(/class="variant-music-state/gu) || []).length, 3);
});

test("拨的不是正在看的这一篇：不弹确认、不生成，选中篇不变", async () => {
  const { fetch, requests } = recordingFetch();
  const confirms = [];
  const app = await loadAppUi({ fetch, story: true, plan: true, confirm: (text) => { confirms.push(text); return true; } });
  withV3Plan(app);
  await app.handleBackgroundMusicToggle("V3", false);
  assert.deepEqual(confirms, []);
  assert.deepEqual(requests, []);
  assert.equal(app.state.selectedVariantId, "V2");
  assert.equal(Object.hasOwn(app.state.backgroundMusicDrafts, "V3"), false);
});

test("确认框写明是哪一篇、作废几镜的提示词和视频，只数这一篇当前有效的", async () => {
  const { fetch, requests } = recordingFetch();
  const confirms = [];
  const app = await loadAppUi({ fetch, story: true, plan: true, confirm: (text) => { confirms.push(text); return false; } });
  Object.assign(app.state.production.artifacts, {
    "shotVideoPrompt:V2:A01": lineage("shotVideoPrompt:V2:A01"),
    "shotVideoPrompt:V2:A02": lineage("shotVideoPrompt:V2:A02"),
    "shotVideo:V2:A01": lineage("shotVideo:V2:A01"),
    "shotVideo:V2:A02": lineage("shotVideo:V2:A02", { status: "stale" }),
    "shotVideo:V3:A01": lineage("shotVideo:V3:A01")
  });
  const title = app.state.output.themeVariants.variants.find((row) => row.id === "V2").title;
  await app.handleBackgroundMusicToggle("V2", true);
  assert.equal(confirms.length, 1);
  assert.ok(confirms[0].includes(`V2「${title}」`), confirms[0]);
  assert.match(confirms[0], /2 镜的视频提示词和1 镜的视频会失效/u);
  assert.match(confirms[0], /文件留在磁盘上，但页面上换不回来/u);
  assert.deepEqual(requests, [], "点取消不发请求");
  assert.equal(app.elements.storyMusicControl.innerHTML.includes(" checked"), false, "取消后开关回到分镜的值");
});

test("重新生成没成：分镜没变，开关回到分镜当前的值", async () => {
  const { fetch } = recordingFetch();
  const app = await loadAppUi({ fetch, story: true, plan: true, confirm: () => true });
  app.state.production.artifacts.themeVariants = lineage("themeVariants");
  await app.handleBackgroundMusicToggle("V2", true);
  assert.equal(app.state.animationPlans.V2.productionStrategy.backgroundMusicMode, "none");
  assert.equal(Object.hasOwn(app.state.backgroundMusicDrafts, "V2"), false);
  assert.equal(app.elements.storyMusicControl.innerHTML.includes(" checked"), false);
});

test("别的篇的分镜在生成：这一篇只写明在等谁，不显示那一篇的进度；跑完后复原", async () => {
  const app = await loadAppUi({ story: true, plan: false });
  const progress = { step: "storyboardDesign", stepIndex: 1, stepMax: 4, streamedChars: 0, reasoningChars: 4412 };
  app.updateTaskSnapshot(uiTask("animationPlan", "running", { targetArtifactIds: ["animationPlan:V3"], progress }), { render: false });
  app.renderStoryPage();
  app.syncStoryTaskStatus();
  assert.equal(app.elements.animationGenerate.disabled, true, "页面一次只跑一份分镜");
  assert.equal(app.elements.animationGenerate.textContent, "V3 的动画生产包还在生成…");
  assert.equal(app.elements.animationStatus.textContent, "V3 的动画生产包还在生成，完成后才能在这里生成。");
  assert.match(app.elements.storyMusicControl.innerHTML, / disabled/u, "等别的篇时开关也不能拨");

  app.updateTaskSnapshot(uiTask("animationPlan", "completed", { targetArtifactIds: ["animationPlan:V3"], progress }), { render: false });
  app.syncStoryTaskStatus();
  assert.equal(app.elements.animationStatus.textContent, "");
  assert.equal(app.elements.animationGenerate.disabled, false);
  assert.equal(app.elements.storyMusicControl.innerHTML.includes(" disabled"), false);
});

test("这一篇已有分镜时等别的篇，状态先说这一篇已生成", async () => {
  const app = await loadAppUi({ story: true, plan: true });
  app.updateTaskSnapshot(uiTask("animationPlan", "running", { targetArtifactIds: ["animationPlan:V3"] }), { render: false });
  app.renderStoryPage();
  app.syncStoryTaskStatus();
  assert.equal(app.elements.animationStatus.textContent, "已生成动画生产包；V3 的动画生产包还在生成，完成后才能在这里生成。");
});

test("V3 的分镜生成期间点进了 V2：跑完后仍停在 V2，V3 的分镜存进 V3，不在 V2 页上报错", async () => {
  let app;
  const v3Title = () => app.state.output.themeVariants.variants.find((row) => row.id === "V3").title;
  const latest = () => ({
    themeVariants: { lineage: lineage("themeVariants"), content: app.state.output.themeVariants },
    "fullStory:V2": { lineage: lineage("fullStory:V2"), content: app.state.fullStories.V2 },
    "fullStory:V3": { lineage: lineage("fullStory:V3"), content: app.state.fullStories.V3 },
    "animationPlan:V2": { lineage: lineage("animationPlan:V2"), content: app.state.animationPlans.V2 },
    "animationPlan:V3": { lineage: lineage("animationPlan:V3", { revision: "animationPlan-V3-r2" }), content: regenerated }
  });
  let regenerated;
  const { fetch } = recordingFetch({
    "/api/production/artifact/commit": { lineage: lineage("variant:V3"), staleArtifactIds: [] },
    "/api/tasks/create": () => {
      // 任务在服务端跑着，用户点进了 V2。
      app.state.selectedVariantId = "V2";
      return { task: { taskId: "task-plan-V3", projectId: "project", runId: "run", kind: "animationPlan", status: "completed",
        targetArtifactIds: ["animationPlan:V3"], createdAt: "2026-10-25T04:10:29Z", updatedAt: "2026-10-25T04:14:00Z",
        resultArtifactRefs: [{ artifactId: "animationPlan:V3", revision: "animationPlan-V3-r2", contentDigest: "e".repeat(64) }] } };
    },
    "/api/production/run/load": () => ({ projectId: "project", runId: "run", latestArtifacts: latest() })
  });
  app = await loadAppUi({ fetch, story: true, plan: true });
  const { plan } = withV3Plan(app);
  regenerated = { ...plan, productionStrategy: { ...plan.productionStrategy, backgroundMusicMode: "none" } };
  app.state.production.artifacts.themeVariants = lineage("themeVariants");
  app.state.selectedVariantId = "V3";
  await app.generateAnimationPlan({ force: true });
  assert.equal(app.state.selectedVariantId, "V2", "不能被悄悄切回 V3");
  assert.equal(app.state.animationPlans.V3.productionStrategy.backgroundMusicMode, "none", "V3 的新分镜存进了 V3");
  assert.equal(app.elements.animationStatus.textContent, "V3 的动画生产包已生成，回到 V3 查看。");
  assert.notEqual(app.elements.animationStatus.className, "story-status error");
  if (v3Title() !== app.state.output.themeVariants.variants.find((row) => row.id === "V2").title) {
    assert.equal(app.elements.animationPlan.innerHTML.includes(v3Title()), false, "V3 的分镜不画在 V2 页上");
  }
});
