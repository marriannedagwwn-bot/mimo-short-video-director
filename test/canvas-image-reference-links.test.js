import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { ProductionStateStore } from "../src/production-state-store.js";
import { createCanvasStore } from "../src/storyboard-canvas-store.js";
import { adaptCanvasImagePrompt } from "../src/canvas-image-prompt-adaptation.js";
import { captureCanvas, restoreCanvas } from "../public/storyboard-canvas-draft.js";
import { mountMaterialNodes, shotNodeInputs } from "../public/storyboard-material-nodes.js";
import { buildCharacterReferenceImagePrompt } from "../public/character-reference-prompt.js";
import { buildLocationReferenceImagePrompt } from "../public/location-reference-prompt.js";
import { buildCanvasShotImagePrompt, normalizeImageReferenceMode } from "../public/canvas-shot-image-prompt.js";
import { minimalStoryboardPlan } from "./helpers/minimal-storyboard-plan.js";
import { createStoryboardRuntime } from "./helpers/storyboard-runtime.js";

const STYLE_IMG = "data:image/png;base64," + Buffer.from("style-ref-png").toString("base64");
const ALT_IMG = "data:image/png;base64," + Buffer.from("alt-ref-png").toString("base64");

test("提示词构建：角色、场景与当前镜头画面支持「参考画风 / 参考画面内容」双模式且无参考时保持原语义", () => {
  assert.equal(normalizeImageReferenceMode("content"), "content");
  assert.equal(normalizeImageReferenceMode("style"), "style");
  assert.equal(normalizeImageReferenceMode(undefined), "style");

  const character = { characterName: "阿岚", appearancePrompt: "灰发青年，穿深蓝防风夹克与工装裤" };
  const charNoRef = buildCharacterReferenceImagePrompt({
    characterReference: character,
    withReferenceImage: false,
    artStyle: "2D日系赛璐璐动画"
  });
  assert.match(charNoRef, /^生成一张角色参考图。/u);
  assert.match(charNoRef, /^画风：2D日系赛璐璐动画$/mu);

  const charContent = buildCharacterReferenceImagePrompt({
    characterReference: character,
    withReferenceImage: true,
    artStyle: "2D日系赛璐璐动画"
  });
  assert.match(charContent, /^参考我上传的这张图片，生成一张角色参考图。/u);

  const charStyle = buildCharacterReferenceImagePrompt({
    characterReference: character,
    withReferenceImage: true,
    referenceMode: "style",
    artStyle: "2D日系赛璐璐动画"
  });
  assert.match(charStyle, /以所附参考图的视觉画风、渲染工艺、色彩质感与线条\/光影处理为最高准则/u);
  assert.match(charStyle, /不要照抄参考图中的原有角色或背景物件/u);
  assert.doesNotMatch(charStyle, /2D日系赛璐璐动画/u, "参考外部画风时不再注入冲突的分镜旧画风词");

  const location = {
    name: "街角书店",
    sourceSceneIds: ["S1"],
    layout: "木质书架沿墙排开，窗边摆着一张双人阅读桌。",
    lighting: "傍晚暖橙夕阳斜洒在木地板上"
  };
  const locNoRef = buildLocationReferenceImagePrompt({ location, artStyle: "水彩绘本" });
  assert.doesNotMatch(locNoRef, /^参考画风强制对齐规则/mu);
  assert.match(locNoRef, /^画风：水彩绘本$/mu);

  const locStyle = buildLocationReferenceImagePrompt({
    location,
    artStyle: "水彩绘本",
    withReferenceImage: true,
    referenceMode: "style"
  });
  assert.match(locStyle, /以所附参考图的视觉画风、渲染工艺、色彩色盘、光影色温与世界观材质美学为最高准则/u);
  assert.doesNotMatch(locStyle, /傍晚暖橙夕阳|水彩绘本|琴叶榕|长毛地毯/u, "外部参考画风模式下彻底剥离旧光线、旧画风和硬编码精装样板间词");

  const locContent = buildLocationReferenceImagePrompt({
    location,
    artStyle: "水彩绘本",
    withReferenceImage: true,
    referenceMode: "content"
  });
  assert.match(locContent, /以所附参考图中的实际场景空间、建筑环境、色彩光影与渲染画风为直接场地母本/u);

  const plan = minimalStoryboardPlan();
  const shot = plan.shotPlan[0];
  const shotNoRef = buildCanvasShotImagePrompt({ plan, shot, withReferenceImage: false });
  assert.match(shotNoRef, new RegExp(`^为镜头 ${shot.shotId} 生成一张单幅静态画面参考图。`, "u"));
  assert.match(shotNoRef, /单幅完整镜头画面，严禁画成分格漫画或多格拼图/u);

  const shotStyle = buildCanvasShotImagePrompt({
    plan,
    shot,
    count: 2,
    withReferenceImage: true,
    referenceMode: "style"
  });
  assert.match(shotStyle, /以所附参考图的视觉画风、渲染工艺、色彩色盘、光影色温与材质美学为最高准则/u);
  assert.match(shotStyle, /输出 2 张候选图/u);

  const shotContent = buildCanvasShotImagePrompt({
    plan,
    shot,
    withReferenceImage: true,
    referenceMode: "content"
  });
  assert.match(shotContent, /参考所附参考图中的主体造型、空间环境结构、光影色调与渲染画风/u);
});

test("画布草稿保存与校验：支持单上游图片连线与一图多投，拒绝自连、多上游入边、非图片连线与环路", async (t) => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-img-links-"));
  t.after(() => fs.rm(rootDir, { recursive: true, force: true }));
  const store = new ProductionStateStore({ rootDir });
  const { projectId, runId } = await store.createRun({});
  const plan = minimalStoryboardPlan();
  const artifact = await store.commitArtifact({
    projectId,
    runId,
    artifactType: "animationPlan",
    artifactId: "animationPlan:V1",
    expectedCurrentRevision: null,
    requestId: "plan-init",
    dependencies: [],
    content: plan
  });
  const scope = { projectId, runId, variantId: "V1", revision: artifact.lineage.revision };
  const api = createCanvasStore(store);
  const shotId = plan.shotPlan[0].shotId;

  const styleSource = {
    id: "img-style",
    home: shotId,
    type: "image",
    custom: true,
    label: "上传画风图",
    text: "",
    targets: new Set(),
    imageTargets: new Set(["img-a", "img-b"])
  };
  const targetA = {
    id: "img-a",
    home: shotId,
    type: "image",
    custom: true,
    label: "A01 场景图",
    text: "",
    choice: "shot",
    imageReferenceMode: "style",
    targets: new Set([shotId]),
    imageTargets: new Set(["img-c"])
  };
  const targetB = {
    id: "img-b",
    home: shotId,
    type: "image",
    custom: true,
    label: "A01 角色图",
    text: "",
    imageReferenceMode: "content",
    targets: new Set([shotId]),
    imageTargets: new Set()
  };
  const targetC = {
    id: "img-c",
    home: shotId,
    type: "image",
    custom: true,
    label: "派生镜头图",
    text: "",
    targets: new Set(),
    imageTargets: new Set()
  };
  const textNode = {
    id: "txt-1",
    home: shotId,
    type: "text",
    custom: true,
    label: "备注",
    text: "补充",
    targets: new Set([shotId]),
    imageTargets: new Set()
  };

  const viewBefore = {
    shotId,
    x: 0,
    y: 0,
    scale: 1,
    nodes: new Map([styleSource, targetA, targetB, targetC, textNode].map((n) => [n.id, n]))
  };
  const captured = captureCanvas(viewBefore, new Map());
  let version = 0;
  ({ version } = await api.request("save", { ...scope, version, requestId: randomUUID(), draft: captured }));
  assert.equal(version, 1);

  const loaded = await api.request("load", scope);
  const restored = {};
  restoreCanvas(restored, loaded.draft, plan, new Map(), () => []);
  assert.deepEqual([...restored.nodes.get("img-style").imageTargets], ["img-a", "img-b"]);
  assert.deepEqual([...restored.nodes.get("img-a").imageTargets], ["img-c"]);
  assert.equal(restored.nodes.get("img-a").imageReferenceMode, "style");
  assert.equal(restored.nodes.get("img-b").imageReferenceMode, "content");
  assert.equal(restored.nodes.get("img-a").choice, "shot");
  // 未连向镜头的风格参考图绝不能混入镜头视频输入
  assert.equal(shotNodeInputs(restored.nodes, shotId).images.some((img) => img.id === "img-style"), false);

  const rejectDraft = async (mutate, label) => {
    const bad = structuredClone(captured);
    mutate(bad);
    await assert.rejects(
      api.request("save", { ...scope, version, requestId: randomUUID(), draft: bad }),
      (err) => err.httpStatus === 400,
      label
    );
  };

  // 1. 自连拒绝
  await rejectDraft((d) => { d.nodes.find((n) => n.id === "img-c").imageTargets = ["img-c"]; }, "自连必须 400");
  // 2. 连向文字节点拒绝
  await rejectDraft((d) => { d.nodes.find((n) => n.id === "img-c").imageTargets = ["txt-1"]; }, "连向非图片节点必须 400");
  // 3. 文字节点发起 imageTargets 拒绝
  await rejectDraft((d) => { d.nodes.find((n) => n.id === "txt-1").imageTargets = ["img-c"]; }, "文字节点连图片必须 400");
  // 4. 同一目标节点接收两张上游图片拒绝
  await rejectDraft((d) => { d.nodes.find((n) => n.id === "img-b").imageTargets = ["img-c"]; }, "多条上游图片入边必须 400");
  // 5. 成环拒绝（img-style -> img-a -> img-c -> img-style）
  await rejectDraft((d) => { d.nodes.find((n) => n.id === "img-c").imageTargets = ["img-style"]; }, "图片环路必须 400");
  // 6. 非法 imageReferenceMode 拒绝
  await rejectDraft((d) => { d.nodes.find((n) => n.id === "img-a").imageReferenceMode = "guess"; }, "非法参考模式必须 400");
});

test("画布图片节点交互：单上游自动替换、双模式切换、保留手改提示词、空参考阻断与下游运行期锁定", async () => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};

  const escape = (s) => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  function makeStub(tag = "div") {
    const cls = new Set();
    return {
      tagName: tag.toUpperCase(),
      hidden: false,
      style: { setProperty() {} },
      dataset: {},
      children: [],
      innerHTML: "",
      value: "",
      textContent: "",
      classList: {
        add: (...names) => names.forEach((n) => cls.add(n)),
        remove: (...names) => names.forEach((n) => cls.delete(n)),
        toggle(name, force) {
          const on = force === undefined ? !cls.has(name) : Boolean(force);
          if (on) cls.add(name); else cls.delete(name);
          return on;
        },
        contains: (name) => cls.has(name)
      },
      append(...nodes) { this.children.push(...nodes); },
      remove() {},
      focus() {},
      setAttribute(k, v) { this[k] = v; },
      getAttribute(k) { return this[k] ?? null; },
      querySelector(sel) {
        if (sel === "img") return null;
        if (sel === "[data-material-image-prompt]" || sel === "textarea") {
          const match = /<textarea[^>]*data-material-image-prompt[^>]*>([\s\S]*?)<\/textarea>/.exec(this.innerHTML);
          if (!match) return null;
          this._promptField ||= { value: match[1] };
          return this._promptField;
        }
        if (sel === "[data-material-status]") {
          this._statusEl ||= { textContent: "" };
          return this._statusEl;
        }
        if (sel === "[data-material-target]") {
          this._targetSelect ||= { value: "A01", dataset: {} };
          return this._targetSelect;
        }
        return null;
      },
      insertAdjacentHTML(_pos, html) {
        this.innerHTML += html;
        this._promptField = null;
      },
      addEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 })
    };
  }

  globalThis.document = {
    createElement: (tag) => makeStub(tag),
    createElementNS: (_ns, tag) => makeStub(tag),
    elementFromPoint: () => null
  };

  try {
    const viewport = makeStub("div");
    viewport.clientWidth = 1000;
    viewport.clientHeight = 700;
    viewport.querySelector = () => ({ firstElementChild: { points: { appendItem() {}, clear() {} } }, createSVGPoint: () => ({}), getBoundingClientRect: () => ({ left: 0, top: 0 }) });
    viewport.matches = () => false;
    const layer = makeStub("div");
    const panel = makeStub("section");
    const panelListeners = new Map();
    panel.addEventListener = (type, fn) => {
      if (!panelListeners.has(type)) panelListeners.set(type, []);
      panelListeners.get(type).push(fn);
    };
    const menu = makeStub("div");
    menu.hidden = true;
    const inputLines = makeStub("svg");
    inputLines.namespaceURI = "http://www.w3.org/2000/svg";
    const pickNotice = makeStub("div");
    pickNotice.hidden = true;
    const addBtn = makeStub("button");
    const rootListeners = new Map();
    const root = {
      addEventListener(type, fn) {
        if (!rootListeners.has(type)) rootListeners.set(type, []);
        rootListeners.get(type).push(fn);
      },
      querySelector(sel) {
        return ({
          ".sc-viewport": viewport,
          ".sc-materials": layer,
          ".sc-material-editor": panel,
          ".sc-add-menu": menu,
          ".sc-input-lines": inputLines,
          ".sc-pick-notice": pickNotice,
          "[data-sc-add]": addBtn
        })[sel] || null;
      }
    };

    const plan = minimalStoryboardPlan();
    const shot = plan.shotPlan[0];
    const view = { shotId: shot.shotId, x: 0, y: 0, scale: 1, nodes: new Map() };
    const generatedCalls = [];
    let pendingResolve = null;

    const material = mountMaterialNodes({
      root,
      plan,
      view,
      position: () => ({ x: 400, y: 100, width: 240, height: 150 }),
      sourceOrigin: () => ({ x: 400, y: 100, height: 150 }),
      references: () => [{ type: "场景", name: "街角书店", image: "" }],
      settingsChanged: () => {},
      escape,
      selectShot: (id) => { view.shotId = id; },
      resizeLane: () => {},
      layoutChanged: () => {},
      redrawGraph: () => {},
      mediaResized: () => {},
      selectionChanged: () => {},
      inputsChanged: () => {},
      shotLocked: () => false,
      nodeLocked: () => false,
      readImage: async () => ({}),
      basePrompt: { running: () => false, read: () => undefined, write: () => {}, draft: async () => "" },
      imageTools: {
        supportsShotSubject: true,
        choices: [{ type: "场景", index: 0, name: "街角书店", image: "" }],
        parameters: () => ({ count: 1, size: "", outputAspectRatio: "", supported: true, summary: ["16:9", "2K", "1 张"], groups: [] }),
        prompt: (ref, refImg, count, mode) => `${ref.type}:${ref.name}|ref=${Boolean(refImg)}|mode=${mode}|n=${count}`,
        modelButtonContent: () => "即梦",
        chooseModel: () => {},
        task: () => null,
        generate: (ref, prompt, refUrl, refName, _node, _onCreated, mode) => new Promise((resolve) => {
          generatedCalls.push({ ref, prompt, refUrl, refName, mode });
          pendingResolve = resolve;
        })
      }
    });

    const clickButton = (dataset) => {
      for (const fn of rootListeners.get("click") || []) {
        fn({ target: { closest: (sel) => sel === "button" ? { dataset, closest: () => null } : null } });
      }
    };

    // 1. 新增三个自定义图片节点：风格图1、风格图2、空参考节点，以及 A01 镜头生图目标节点
    const styleA = material.addImages(shot.shotId, [{ mediaType: "image", source: "upload", name: "水彩参考A.png", dataUrl: STYLE_IMG }], { x: 400, y: 100, width: 240, height: 150 });
    const styleB = material.addImages(shot.shotId, [{ mediaType: "image", source: "upload", name: "赛博参考B.png", dataUrl: ALT_IMG }], { x: 400, y: 100, width: 240, height: 150 });
    const emptyRef = { id: "empty-ref", home: shot.shotId, type: "image", custom: true, label: "空参考节点", text: "", targets: new Set(), imageTargets: new Set() };
    const shotImgNode = { id: "shot-target", home: shot.shotId, type: "image", custom: true, label: "A01 镜头图", text: "", targets: new Set([shot.shotId]), imageTargets: new Set() };
    material.nodes.set(emptyRef.id, emptyRef);
    material.nodes.set(shotImgNode.id, shotImgNode);
    material.render();

    // 图片节点渲染了左侧输入口 data-image-input，文字节点不渲染
    const renderedHtml = layer.children.map((el) => el.innerHTML).join("\n");
    assert.match(renderedHtml, /data-image-input="shot-target"/);
    assert.doesNotMatch(renderedHtml, new RegExp(`data-image-input="${escape(JSON.stringify([shot.shotId, "text"]))}"`));

    // 2. 自定义图片节点默认选中「镜头 · A01（本镜画面）」
    material.selectNode(shotImgNode);
    assert.match(panel.innerHTML, /镜头:A01\|ref=false\|mode=content\|n=1/);
    assert.match(panel.innerHTML, /<option value="shot" selected>镜头 · A01（本镜画面）<\/option>/);

    // 3. 连接 styleA -> shotImgNode：默认模式为「参考画风」，提示词自动刷新；连入 styleB 时自动替换 styleA
    assert.equal(material.changeImageLink(styleA, shotImgNode, true), true);
    assert.equal(styleA.imageTargets.has(shotImgNode.id), true);
    assert.equal(material.incomingImageSource(shotImgNode)?.id, styleA.id);
    assert.match(panel.innerHTML, /镜头:A01\|ref=true\|mode=style\|n=1/);
    assert.match(panel.innerHTML, /data-material-ref-mode="style" aria-pressed="true"/);

    // 防环检查：禁止反向把 shotImgNode 连回 styleA
    assert.equal(material.changeImageLink(shotImgNode, styleA, true), false);
    assert.match(styleA.error, /环路/);

    // 连接 styleB -> shotImgNode 自动断开 styleA -> shotImgNode
    assert.equal(material.changeImageLink(styleB, shotImgNode, true), true);
    assert.equal(styleA.imageTargets.has(shotImgNode.id), false);
    assert.equal(styleB.imageTargets.has(shotImgNode.id), true);

    // 4. 切换为「参考画面内容」时未手改提示词自动同步；手改提示词后再切换不静默覆盖，并显示「重置提示词」按钮
    clickButton({ materialRefMode: "content" });
    assert.equal(shotImgNode.imageReferenceMode, "content");
    assert.match(panel.innerHTML, /镜头:A01\|ref=true\|mode=content\|n=1/);

    shotImgNode.imagePrompt = "用户手写的专属镜头构图描述";
    material.editor();
    clickButton({ materialRefMode: "style" });
    assert.equal(shotImgNode.imageReferenceMode, "style");
    assert.equal(shotImgNode.imagePrompt, "用户手写的专属镜头构图描述", "手改提示词不得被静默覆盖");
    assert.match(panel.innerHTML, /data-material-reset-image-prompt/);

    clickButton({ materialResetImagePrompt: "" });
    assert.equal(shotImgNode.imagePrompt, undefined);
    assert.match(panel.innerHTML, /镜头:A01\|ref=true\|mode=style\|n=1/);

    // 5. 连接空图片节点时点击生成必须显式报错阻断，绝不盲猜生图
    assert.equal(material.changeImageLink(emptyRef, shotImgNode, true), true);
    panel._statusEl = { textContent: "" };
    clickButton({ materialGenerate: "" });
    assert.equal(generatedCalls.length, 0, "上游参考节点无图时不得发起盲猜生图");
    assert.match(panel._statusEl.textContent, /空参考节点.*还没有图片/);

    // 6. 换回有图的 styleB 并启动生成：运行期间上游 styleB 被锁定不可替换/删除，完成后恢复
    assert.equal(material.changeImageLink(styleB, shotImgNode, true), true);
    clickButton({ materialGenerate: "" });
    assert.equal(generatedCalls.length, 1);
    assert.deepEqual(generatedCalls[0], {
      ref: { type: "镜头", shotId: shot.shotId, name: shot.shotId },
      prompt: `镜头:${shot.shotId}|ref=true|mode=style|n=1`,
      refUrl: ALT_IMG,
      refName: "赛博参考B.png",
      mode: "style"
    });
    assert.equal(material.nodeLocked(styleB), true, "下游正在生图时上游参考节点必须锁定");
    assert.equal(material.changeImageLink(styleB, shotImgNode, false), false, "下游生图期间不得断开参考连线");

    pendingResolve([{ mediaType: "image", source: "upload", name: "generated-a01.png", dataUrl: STYLE_IMG }]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(material.nodeLocked(styleB), false, "下游生图结束后上游节点自动解锁");
    assert.equal(shotImgNode.asset?.dataUrl, STYLE_IMG);

    material.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

async function fakeJimengServer() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    requests.push({ url: req.url, body });
    const count = Number(body.sequential_image_generation_options?.max_images) || 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      model: body.model,
      created: 1,
      data: Array.from({ length: count }, (_, index) => ({
        b64_json: Buffer.from(`img-${index}`).toString("base64"),
        size: body.size
      }))
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    requests,
    base: `http://127.0.0.1:${server.address().port}/api/v3`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("真实 HTTP：场景参考图支持画布外部参考图，canvasShotImage 支持带风格参考与无参考生图，且遵守服务端只写与 Task Store 脱敏契约", async () => {
  const jimeng = await fakeJimengServer();
  const runtime = await createStoryboardRuntime({
    env: {
      JIMENG_BASE_URL: jimeng.base,
      JIMENG_API_KEY: "fake-jimeng-key",
      JIMENG_IMAGE_MODEL: "doubao-seedream-test"
    }
  });
  try {
    const { api, wait, run, variant, input } = runtime;
    const planTask = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "animationPlan",
      input: {
        variantId: variant.id,
        creatorProfile: input.creatorProfile,
        animationPlanVersion: "4.0",
        targetAspectRatio: "16:9",
        backgroundMusicEnabled: false
      }
    })).task);
    assert.equal(planTask.status, "completed", JSON.stringify(planTask.error));

    const planId = `animationPlan:${variant.id}`;
    const planEntry = (await api("/api/production/run/load", { ...run, includeContent: true })).latestArtifacts[planId];
    const plan = planEntry.content;
    const shot = plan.shotPlan[0];
    const locations = plan.visualDesign.locations;
    const locationIndex = locations.findIndex((row) => locations.filter((other) => other.name === row.name).length === 1);
    assert.ok(locationIndex >= 0);

    const productionContext = {
      projectId: run.projectId,
      runId: run.runId,
      planArtifactId: planId,
      planRevision: planEntry.lineage.revision,
      planDigest: planEntry.lineage.contentDigest,
      mediaNamespace: planEntry.lineage.mediaNamespace
    };

    // 1. locationReferenceImages 携带画布连入的外部风格参考图
    const locDone = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "locationReferenceImages",
      input: {
        variantId: variant.id,
        locationIndex,
        count: 1,
        referenceImageDataUrl: STYLE_IMG,
        referenceMode: "style",
        productionContext
      }
    })).task);
    assert.equal(locDone.status, "completed", JSON.stringify(locDone.error));
    const locReq = jimeng.requests.at(-1).body;
    assert.equal(locReq.image, STYLE_IMG);
    assert.match(locReq.prompt, /以所附参考图的视觉画风、渲染工艺、色彩色盘、光影色温与世界观材质美学为最高准则/u);

    // 同时传 referenceLocationIndex 和外部 referenceImageDataUrl 必须显式报错拒绝
    await assert.rejects(
      api("/api/tasks/create", {
        ...run,
        kind: "locationReferenceImages",
        input: {
          variantId: variant.id,
          locationIndex,
          referenceLocationIndex: 0,
          referenceImageDataUrl: STYLE_IMG,
          productionContext
        }
      }),
      (err) => err.status === 400 && /不能同时指定/.test(err.response?.error || err.message)
    );

    // 2. canvasShotImage：带风格参考图生成 A01 镜头画面图
    const shotStyleDone = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "canvasShotImage",
      input: {
        variantId: variant.id,
        shotId: shot.shotId,
        nodeId: "node-a01-shot-image",
        count: 2,
        referenceImageDataUrl: STYLE_IMG,
        referenceMode: "style",
        productionContext
      }
    })).task);
    assert.equal(shotStyleDone.status, "completed", JSON.stringify(shotStyleDone.error));
    const shotStyleReq = jimeng.requests.at(-1).body;
    assert.equal(shotStyleReq.image, STYLE_IMG);
    assert.equal(shotStyleReq.size, "2560x1440");
    assert.match(shotStyleReq.prompt, new RegExp(`为镜头 ${shot.shotId} 设计一张静态画面参考图`, "u"));
    assert.equal(shotStyleDone.progress.readyCount, 2);

    // 3. 合法反例：canvasShotImage 不带参考图纯按本镜分镜设定生图
    const shotPlainDone = await wait((await api("/api/tasks/create", {
      ...run,
      kind: "canvasShotImage",
      input: {
        variantId: variant.id,
        shotId: shot.shotId,
        nodeId: "node-a01-plain",
        count: 1,
        productionContext
      }
    })).task);
    assert.equal(shotPlainDone.status, "completed", JSON.stringify(shotPlainDone.error));
    assert.equal(Object.hasOwn(jimeng.requests.at(-1).body, "image"), false);

    // 4. 未知镜头拒绝（409 TASK_SHOT_MISSING）与浏览器直写拦截（403 CANVAS_SHOT_IMAGE_SERVER_ONLY）
    await assert.rejects(
      api("/api/tasks/create", {
        ...run,
        kind: "canvasShotImage",
        input: {
          variantId: variant.id,
          shotId: "Z99",
          nodeId: "node-z99",
          count: 1,
          productionContext
        }
      }),
      (err) => err.status === 409 && err.response?.code === "TASK_SHOT_MISSING"
    );
    await assert.rejects(
      api("/api/production/artifact/commit", {
        ...run,
        artifactId: `canvasShotImage:${variant.id}:deadbeef`,
        artifactType: "canvasShotImage",
        requestId: "forged-shot-img",
        expectedCurrentRevision: null,
        dependencies: [],
        content: { shotId: shot.shotId, results: [] }
      }),
      (err) => err.status === 403 && err.response?.code === "CANVAS_SHOT_IMAGE_SERVER_ONLY"
    );

    // 5. Task Store 不得写入参考图 Base64 正文
    const taskStoreRaw = await fs.readFile(
      path.join(runtime.root, "state", run.projectId, run.runId, "tasks", "index.json"),
      "utf8"
    );
    assert.equal(taskStoreRaw.includes(STYLE_IMG.slice(22)), false, "Task Store 严禁落盘参考图二进制 Base64");
  } finally {
    await runtime.close();
    await jimeng.close();
  }
});

test("按参考图视觉融合提示词（adapt-image-prompt）：校验连线与源图摘要、剥离冲突家装词并禁止空景混入角色名，中途断线则 409 丢弃", async (t) => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "canvas-adapt-prompt-"));
  t.after(() => fs.rm(rootDir, { recursive: true, force: true }));
  const store = new ProductionStateStore({ rootDir });
  const { projectId, runId } = await store.createRun({});
  const plan = minimalStoryboardPlan();
  const loc = plan.visualDesign.locations[0];
  const roleName = plan.productionStrategy.characterNames[0];
  const artifact = await store.commitArtifact({
    projectId,
    runId,
    artifactType: "animationPlan",
    artifactId: "animationPlan:V1",
    expectedCurrentRevision: null,
    requestId: "plan-adapt",
    dependencies: [],
    content: plan
  });
  const scope = { projectId, runId, variantId: "V1", revision: artifact.lineage.revision };
  let duringCall = null;
  let capturedFrames = null;
  const fakeWorkflow = {
    hasLiveClient: true,
    resolveStage: () => ({ provider: "Gemini", model: "gemini-4-neon", client: {} }),
    async generateStageJson(_stage, _input, opts) {
      capturedFrames = opts.frames;
      await duringCall?.();
      return opts.validate({
        prompt: "无黑色描边的三维手绘材质渲染，靛蓝星夜冷调暮色，灰蓝雕纹石砖圆桌与三把半弧形靠背石椅，上方悬蓝金几何图腾织锦天幕，无人空景，画面中不要出现任何文字、图标或水印。"
      });
    }
  };
  const api = createCanvasStore(
    store,
    null,
    null,
    (loadedPlan, reqInput, refDataUrl) => adaptCanvasImagePrompt(fakeWorkflow, loadedPlan, reqInput, refDataUrl)
  );
  const { key } = await api.request("asset", { ...scope, dataUrl: STYLE_IMG });
  assert.equal(key, createHash("sha256").update(STYLE_IMG).digest("hex"));
  const shotId = plan.shotPlan[0].shotId;
  const draft = {
    schema: 1,
    shotId,
    x: 0,
    y: 0,
    scale: 1,
    prompts: [],
    offsets: [],
    nodes: [
      { id: "src-style", home: shotId, type: "image", custom: true, label: "参考图", text: "", asset: { dataUrl: { canvasMedia: key } }, targets: [], imageTargets: ["dst-scene"] },
      { id: "dst-scene", home: shotId, type: "image", custom: false, label: loc.name, text: "", targets: [shotId] }
    ]
  };
  let version = 0;
  const saveDraft = async () => {
    ({ version } = await api.request("save", { ...scope, version, requestId: randomUUID(), draft }));
  };
  await saveDraft();

  const res = await api.request("adapt-image-prompt", {
    ...scope,
    targetNodeId: "dst-scene",
    sourceNodeId: "src-style",
    sourceKey: key,
    subjectType: "场景",
    subjectName: loc.name,
    referenceMode: "style",
    count: 1
  });
  assert.match(res.prompt, /靛蓝星夜冷调暮色/);
  assert.equal(capturedFrames?.[0]?.dataUrl, STYLE_IMG);

  // 空景提示词若混入角色名应被契约校验拦截
  const badWorkflow = {
    ...fakeWorkflow,
    async generateStageJson(_s, _i, opts) {
      return opts.validate({ prompt: `空景里站着${roleName}，灰蓝石桌与三把石椅整齐排列在天幕下。` });
    }
  };
  await assert.rejects(
    adaptCanvasImagePrompt(badWorkflow, plan, { subjectType: "场景", subjectName: loc.name, referenceMode: "style", count: 1 }, STYLE_IMG),
    /不得包含角色名/
  );

  // 模型执行期间如果用户断开了图片连线，返回时必须 409 拒绝旧结果
  duringCall = async () => {
    draft.nodes[0].imageTargets = [];
    await saveDraft();
  };
  await assert.rejects(
    api.request("adapt-image-prompt", {
      ...scope,
      targetNodeId: "dst-scene",
      sourceNodeId: "src-style",
      sourceKey: key,
      subjectType: "场景",
      subjectName: loc.name,
      referenceMode: "style",
      count: 1
    }),
    { httpStatus: 409 }
  );
});
