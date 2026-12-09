import test from "node:test";
import assert from "node:assert/strict";
import { loadAppUi } from "./helpers/app-ui-harness.js";
import {
  TOAST_DURATIONS,
  normalizeToastTone,
  classifyShotVideoToast,
  formatSlotSyncToast,
  toastIconMarkup,
  createCanvasToastController
} from "../public/canvas-toast.js";

function makeFakeElement(tag = "div") {
  const listeners = new Map();
  const children = [];
  const attributes = new Map();
  let html = "";
  let text = "";
  const el = {
    tagName: tag.toUpperCase(),
    className: "",
    dataset: {},
    children,
    parent: null,
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); },
    get textContent() { return text; },
    set textContent(v) { text = String(v); },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    append(...nodes) {
      for (const n of nodes) {
        n.parent = el;
        children.push(n);
      }
    },
    remove() {
      if (!el.parent) return;
      const idx = el.parent.children.indexOf(el);
      if (idx >= 0) el.parent.children.splice(idx, 1);
      el.parent = null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    dispatchEvent(event) {
      for (const fn of [...(listeners.get(event.type) || [])]) fn(event);
    }
  };
  return el;
}

test("classifyShotVideoToast 过滤被动就绪文案，并按镜头编号归并进度与结果", () => {
  assert.equal(normalizeToastTone("ready"), "success");
  assert.equal(normalizeToastTone("info"), "success");
  assert.equal(normalizeToastTone("active"), "loading");
  assert.equal(normalizeToastTone("warn"), "warn");
  assert.equal(normalizeToastTone("error"), "error");
  assert.equal(normalizeToastTone(""), "");

  assert.deepEqual(classifyShotVideoToast("", "", { shotId: "A01" }), { action: "dismiss", key: "shot-video:A01" });
  assert.deepEqual(
    classifyShotVideoToast("全能参考已就绪：4 图、0 视频、0 音频。", "", { shotId: "A01" }),
    { action: "dismiss", key: "shot-video:A01" }
  );
  assert.deepEqual(
    classifyShotVideoToast("正在校验视频参考素材…", "active", { shotId: "A01" }),
    { action: "dismiss", key: "shot-video:A01" }
  );

  // 视频生成、提示词起草与终审均已在画布节点/检查器原地反馈，顶部不再挂常驻 loading 弹窗
  assert.deepEqual(
    classifyShotVideoToast("正在生成镜头视频 · doubao-seedance-2-0", "active", { shotId: "A01" }),
    { action: "dismiss", key: "shot-video:A01" }
  );
  assert.deepEqual(
    classifyShotVideoToast("AI 正在对照当前参考图终审本镜提示词…", "active", { shotId: "A01" }),
    { action: "dismiss", key: "shot-video:A01" }
  );
  assert.deepEqual(
    classifyShotVideoToast("A01 生成完成", "ready", { shotId: "A01" }),
    { action: "show", key: "shot-video:A01", tone: "success", message: "A01 生成完成" }
  );
  assert.match(toastIconMarkup("success"), /#7bc89c/);
  assert.match(toastIconMarkup("error"), /#ff8e83/);
  assert.match(toastIconMarkup("warn"), /#f0a85c/);
  assert.match(toastIconMarkup("loading"), /sc-toast-spinner/);
});

test("formatSlotSyncToast 区分自动填充、同步替换与生成中跳过提示", () => {
  assert.equal(formatSlotSyncToast([]), null);
  assert.deepEqual(
    formatSlotSyncToast(
      [{ shotId: "A02", slotName: "芝麻酥" }, { shotId: "A03", slotName: "芝麻酥" }],
      { sourceNode: { slot: { name: "芝麻酥" } }, replaced: false }
    ),
    { key: "canvas-slot-autofill", tone: "ready", message: "「芝麻酥」已自动填充到 A02、A03" }
  );
  assert.deepEqual(
    formatSlotSyncToast(
      [{ shotId: "A02", slotName: "芝麻酥" }, { shotId: "A03", slotName: "芝麻酥" }],
      { sourceNode: { slot: { name: "芝麻酥" } }, replaced: true }
    ),
    { key: "canvas-slot-autofill", tone: "ready", message: "「芝麻酥」已同步替换到 A02、A03" }
  );
  assert.deepEqual(
    formatSlotSyncToast(
      [{ shotId: "A03", slotName: "芝麻酥" }],
      { sourceNode: { slot: { name: "芝麻酥" } }, skipped: [{ shotId: "A02", slotName: "芝麻酥" }], replaced: true }
    ),
    { key: "canvas-slot-autofill", tone: "warn", message: "「芝麻酥」已同步替换到 A03，A02 正在生成已跳过" }
  );
  assert.deepEqual(
    formatSlotSyncToast(
      [],
      { sourceNode: { slot: { name: "芝麻酥" } }, skipped: [{ shotId: "A02", slotName: "芝麻酥" }], replaced: false }
    ),
    { key: "canvas-slot-autofill", tone: "warn", message: "「芝麻酥」仅替换当前节点，A02 正在生成已跳过" }
  );
});

test("画布缺视觉素材时只在点击生成后短暂提示，重新校验不会续期，补图立即撤下", async (t) => {
  const app = await loadAppUi({ story: true, plan: true });
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: makeFakeElement };
  t.after(() => { globalThis.document = oldDocument; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stack = makeFakeElement();
  app.elements.canvasToastStack = stack;
  app.setCanvasNodesForTest(new Map(), { showShot() {}, refreshMaterials() {}, update() {}, imagePending: () => false });
  app.state.production.artifacts["animationPlan:V2"] = {
    artifactId: "animationPlan:V2", status: "current", revision: "animationPlan-V2-r1",
    contentDigest: "d".repeat(64), mediaNamespace: "project/run/animationPlan-V2-r1"
  };
  await app.openShotVideoGenerator("A01", { passive: true });
  const button = app.elements.confirmGenerateShotVideo;
  assert.equal(stack.children.length, 0);
  assert.equal(button.disabled, false, "提示词和素材都为空时仍可点击查看缺素材原因");
  await app.confirmGenerateShotVideo();
  assert.equal(stack.children.length, 1);
  assert.match(stack.children[0].children[1].textContent, /A01.*至少需要一张图片或一段视频。$/u);
  t.mock.timers.tick(3000);
  await app.updateShotVideoGeneratorPreview();
  assert.equal(stack.children.length, 1);
  t.mock.timers.tick(2000);
  assert.equal(stack.children.length, 0);

  app.state.modelOverrides = { shotVideo: { provider: "GeminiOmni", model: "gemini-omni-1.2-flash" } };
  app.state.shotVideoGeneration.referenceAssets = [{
    id: "voice", mediaType: "audio", name: "星.wav", durationSeconds: 4, source: "upload"
  }];
  await app.updateShotVideoGeneratorPreview();
  assert.equal(stack.children.length, 0);
  await app.confirmGenerateShotVideo();
  assert.match(stack.children[0].children[1].textContent, /不能只上传音频/u);
  app.state.shotVideoGeneration.referenceAssets = [{
    id: "image", mediaType: "image", name: "星.png", dataUrl: "data:image/png;base64,AA==", source: "upload"
  }];
  await app.updateShotVideoGeneratorPreview();
  assert.equal(stack.children.length, 0);
  assert.equal(button.disabled, true, "补图后恢复正常的提示词门槛");
  app.elements.shotVideoPromptPreview.value = "星走进客厅。";
  await app.updateShotVideoGeneratorPreview({ preservePrompt: true });
  assert.equal(button.disabled, false);
});

test("createCanvasToastController 支持同 key 就地更新、定时关闭、上限淘汰与安全文本转义", () => {
  const prevDocument = globalThis.document;
  globalThis.document = { createElement: tag => makeFakeElement(tag) };

  try {
    const container = makeFakeElement("div");
    let nextTimerId = 1;
    const timers = new Map();
    const setTimer = (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    };
    const clearTimer = id => { timers.delete(id); };

    const ctrl = createCanvasToastController({ container, maxVisible: 3, setTimer, clearTimer });

    const failure = classifyShotVideoToast("LibTV 生成失败 · FAILED", "error", { shotId: "A07" });
    assert.deepEqual(failure, { action: "show", key: "shot-video:A07", tone: "error", message: "A07 · LibTV 生成失败 · FAILED" });
    ctrl.show(failure);
    assert.equal(timers.size, 1);
    const [errTimerId, errTimer] = [...timers.entries()][0];
    assert.equal(errTimer.ms, TOAST_DURATIONS.error);
    ctrl.dismiss(failure.key, { keepError: true });
    assert.equal(ctrl.list()[0].message, failure.message);
    timers.delete(errTimerId);
    errTimer.fn();
    assert.equal(ctrl.list().length, 0);
    assert.equal(container.children.length, 0);

    // 1. 同 key 进度条更新不重复堆叠，且 loading 不自动关闭
    const id1 = ctrl.show({ key: "shot-video:A01", tone: "active", message: "A01 · 正在生成镜头视频" });
    assert.equal(timers.size, 0);
    assert.equal(ctrl.list().length, 1);

    // 重复相同文案不触发重建
    const id1Same = ctrl.show({ key: "shot-video:A01", tone: "active", message: "A01 · 正在生成镜头视频" });
    assert.equal(id1Same, id1);
    assert.equal(container.children.length, 1);

    // 转成 success 后安排自动关闭定时器
    ctrl.show({ key: "shot-video:A01", tone: "ready", message: "A01 · 已生成 1 条视频候选" });
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].dataset.tone, "success");
    assert.equal(timers.size, 1);
    const [timerId, timerEntry] = [...timers.entries()][0];
    assert.equal(timerEntry.ms, TOAST_DURATIONS.success);
    timers.delete(timerId);
    timerEntry.fn();
    assert.equal(ctrl.list().length, 0);
    assert.equal(container.children.length, 0);

    // 2. 无 key 的重复文案去重，不同消息堆叠并在超限时优先淘汰非 loading
    ctrl.show({ key: "keep", tone: "active", message: "A02 · 生成中" });
    ctrl.show({ tone: "error", message: "<img src=x onerror=alert(1)>" });
    ctrl.show({ tone: "error", message: "<img src=x onerror=alert(1)>" });
    assert.equal(ctrl.list().length, 2);
    const textEl = container.children[1].children[1];
    assert.equal(textEl.textContent, "<img src=x onerror=alert(1)>");
    assert.equal(textEl.innerHTML, "");

    ctrl.show({ tone: "warn", message: "警告 1" });
    ctrl.show({ tone: "ready", message: "完成 2" });
    assert.equal(ctrl.list().length, 3);
    assert.equal(ctrl.list()[0].key, "keep", "loading 提示在淘汰非 loading 时保留");

    // 3. 手动点击关闭与 clear
    const closeBtn = container.children[1].children[2];
    closeBtn.dispatchEvent({ type: "click" });
    assert.equal(ctrl.list().length, 2);

    ctrl.clear();
    assert.equal(ctrl.list().length, 0);
    assert.equal(container.children.length, 0);
    assert.equal(timers.size, 0);
  } finally {
    globalThis.document = prevDocument;
  }
});

test("画布找回远端成片失败时按 error 默认时长自动关闭", async (t) => {
  const fetch = async (url) => {
    if (String(url).includes("/libtv-recover")) {
      return new Response(JSON.stringify({ error: "LibTV 远端任务未成功：FAILED" }), {
        status: 409,
        headers: { "content-type": "application/json" }
      });
    }
    return new Response(JSON.stringify({ shots: {} }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  const app = await loadAppUi({ story: true, plan: true, fetch });
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: makeFakeElement };
  t.after(() => { globalThis.document = oldDocument; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stack = makeFakeElement();
  app.elements.canvasToastStack = stack;
  app.setCanvasNodesForTest(new Map(), { showShot() {}, refreshMaterials() {}, update() {}, imagePending: () => false });

  await app.recoverShotVideoForCanvas("V2", "A07", "task-a07", "LibTV");
  assert.equal(stack.children.length, 1);
  assert.equal(stack.children[0].dataset.tone, "error");
  assert.equal(stack.children[0].children[1].textContent, "LibTV 远端任务未成功：FAILED");

  t.mock.timers.tick(TOAST_DURATIONS.error - 100);
  assert.equal(stack.children.length, 1);
  t.mock.timers.tick(100);
  assert.equal(stack.children.length, 0);
});

test("画布重新起草单镜提示词期间切走再切回，新版提示词覆盖旧手改草稿与主文字节点、不被旧稿顶掉", async (t) => {
  const oldDocument = globalThis.document;
  globalThis.document = { createElement: makeFakeElement };
  t.after(() => { globalThis.document = oldDocument; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r1Original = "旧稿原文：明亮清晰的双眼瞳孔骤缩成豆豆眼。有事我先总走了！";
  const r1Edited = "旧稿手改版：明亮清晰的双眼瞳孔骤缩成豆豆眼。有事我先走了！";
  const r2Fresh = "新版纯黑豆豆眼提示词：整双大眼睛瞬间完全简化为两颗极小的纯黑实心小圆点，额角一侧冒出一颗浅蓝色卡通大水滴冷汗。";
  const planDigest = "d".repeat(64);
  let resolvePromptTask = null;
  let currentPromptContent = {
    schemaVersion: "shot_video_prompt/1.0",
    shotId: "A02",
    planDigest,
    referenceImagesDigest: "",
    target: { provider: "LibTV", model: "wanx3.0" },
    writer: { provider: "MiMo", model: "mimo-v2.5", thinkingLevel: "" },
    videoPrompt: r1Original
  };

  let planSnapshot = null;
  let fixtureSnapshot = null;
  const fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/api/tasks/create") && (init.method || "GET").toUpperCase() === "POST") {
      await new Promise((resolve) => { resolvePromptTask = resolve; });
      currentPromptContent = { ...currentPromptContent, videoPrompt: r2Fresh };
      return new Response(JSON.stringify({
        ok: true,
        result: {
          task: { taskId: "task-prompt-r2", kind: "shotVideoPrompt", status: "completed", projectId: "project", runId: "run", usage: null }
        }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (u.includes("/api/production/run/load")) {
      return new Response(JSON.stringify({
        ok: true,
        result: {
          projectId: "project",
          runId: "run",
          latestArtifacts: {
            themeVariants: {
              artifactId: "themeVariants",
              lineage: { status: "current", revision: "themeVariants-r1" },
              content: fixtureSnapshot.themeVariants
            },
            "fullStory:V2": {
              artifactId: "fullStory:V2",
              lineage: { status: "current", revision: "fullStory-V2-r1" },
              content: fixtureSnapshot.fullStory
            },
            "animationPlan:V2": {
              artifactId: "animationPlan:V2",
              lineage: { status: "current", revision: "animationPlan-V2-r1", contentDigest: planDigest, mediaNamespace: "project/run/animationPlan-V2-r1" },
              content: planSnapshot
            },
            "shotVideoPrompt:V2:A02": {
              artifactId: "shotVideoPrompt:V2:A02",
              lineage: { status: "current", revision: "shotVideoPrompt-V2-A02-r2" },
              content: currentPromptContent
            }
          }
        }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ ok: true, shots: {} }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };

  const app = await loadAppUi({ story: true, plan: true, fetch });
  fixtureSnapshot = app.fixture;
  const a02Shot = app.state.animationPlans.V2.shotPlan[1]
    ? app.state.animationPlans.V2.shotPlan[1]
    : (() => {
      const clone = structuredClone(app.state.animationPlans.V2.shotPlan[0]);
      clone.shotId = "A02";
      app.state.animationPlans.V2.shotPlan.push(clone);
      return clone;
    })();
  assert.equal(a02Shot.shotId, "A02");
  planSnapshot = app.state.animationPlans.V2;

  const nodes = new Map([
    [JSON.stringify(["A02", "text", null]), { id: JSON.stringify(["A02", "text", null]), home: "A02", type: "text", primary: true, text: r1Edited, targets: new Set(["A02"]) }]
  ]);
  app.setCanvasNodesForTest(nodes, { showShot() {}, refreshMaterials() {}, refreshJobs() {}, update() {}, syncPromptReader() {}, imagePending: () => false });
  app.canvasViewForTest().variantId = "V2";
  app.state.modelOverrides = {
    shotVideo: { provider: "LibTV", model: "wanx3.0" },
    shotVideoPrompt: { provider: "MiMo", model: "mimo-v2.5" }
  };
  app.state.production.artifacts["animationPlan:V2"] = {
    artifactId: "animationPlan:V2",
    status: "current",
    revision: "animationPlan-V2-r1",
    contentDigest: planDigest,
    mediaNamespace: "project/run/animationPlan-V2-r1"
  };
  app.state.shotVideoPrompts = { "shotVideoPrompt:V2:A02": currentPromptContent };

  // 1. 打开 A02 并模拟用户先手动改过旧 r1 提示词，再切去 A01 落盘旧手改草稿
  await app.openShotVideoGenerator("A02", { passive: true });
  app.elements.shotVideoPromptPreview.value = r1Edited;
  await app.openShotVideoGenerator("A01", { passive: true });
  await app.openShotVideoGenerator("A02", { passive: true });
  assert.equal(app.elements.shotVideoPromptPreview.value, r1Edited);

  // 2. 在 A02 点击「重新起草」，等待期间用户切去看 A01
  const regenPromise = app.updateShotVideoGeneratorPreview({ regeneratePrompt: true });
  for (let i = 0; i < 6 && typeof resolvePromptTask !== "function"; i += 1) {
    await Promise.resolve();
  }
  assert.ok(typeof resolvePromptTask === "function", "重新起草任务已发起并等待完成");
  await app.openShotVideoGenerator("A01", { passive: true });

  // 3. 后台 A02 新版 r2 起草完成
  resolvePromptTask();
  await regenPromise;

  // 4. 切回 A02：必须展示新版 r2，且主文字节点也已同步更新，旧手改 r1 不得复活
  await app.openShotVideoGenerator("A02", { passive: true });
  assert.equal(app.elements.shotVideoPromptPreview.value, r2Fresh);
  assert.equal(nodes.get(JSON.stringify(["A02", "text", null])).text, r2Fresh);
});
