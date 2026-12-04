import test from "node:test";
import assert from "node:assert/strict";
import {
  ensureProductionImageDataUrl,
  openLibraryImagePicker,
  rankLibraryImageItems
} from "../public/library-image-picker.js";
import { mountMaterialNodes } from "../public/storyboard-material-nodes.js";

function makeFakeElement(tag = "div") {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    innerHTML: "",
    textContent: "",
    value: "",
    hidden: false,
    disabled: false,
    dataset: {},
    style: {},
    children: [],
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle: (c, f) => {
        const next = f === undefined ? !classes.has(c) : Boolean(f);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      }
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch: async (type, event = {}) => {
      for (const fn of listeners.get(type) || []) {
        await fn({ preventDefault() {}, ...event });
      }
    },
    append: (...nodes) => el.children.push(...nodes),
    insertAdjacentHTML: (_pos, html) => { el.innerHTML += html; },
    remove: () => { el.removed = true; },
    querySelector: () => null,
    querySelectorAll: () => [],
    focus: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 })
  };
  return el;
}

test("rankLibraryImageItems：过滤无图或已删条目，精确匹配人物和默认形象排在最前", () => {
  const items = [
    { id: "del", kind: "character", subject: "流萤", facet: "默认形象", imageUrl: "/img/del", deleted: true },
    { id: "noimg", kind: "character", subject: "流萤", facet: "性格", imageUrl: "", deleted: false },
    { id: "meme1", kind: "meme", subject: "摇茶", facet: "用梗", terms: ["奶茶"], imageUrl: "/img/m1", deleted: false },
    { id: "school", kind: "character", subject: "流萤", facet: "学生服版", aliases: ["萤宝"], imageUrl: "/img/s", deleted: false },
    { id: "def", kind: "character", subject: "流萤", facet: "默认形象", aliases: ["萤宝"], imageUrl: "/img/d", deleted: false },
    { id: "other", kind: "character", subject: "小满", facet: "默认形象", imageUrl: "/img/c", deleted: false }
  ];
  const ranked = rankLibraryImageItems(items, { matchName: "萤宝", preferredKind: "character" });
  assert.deepEqual(ranked.map((x) => x.id), ["def", "school", "other", "meme1"]);
  assert.equal(ranked[0].matched, true);
  assert.equal(ranked[1].matched, true);
  assert.equal(ranked[2].matched, false);
});

test("ensureProductionImageDataUrl：PNG/JPEG/WEBP 原样放行，非法格式报错", async () => {
  const png = "data:image/png;base64,AQ==";
  const jpg = "data:image/jpeg;base64,AQ==";
  const webp = "data:image/webp;base64,AQ==";
  assert.equal(await ensureProductionImageDataUrl(png), png);
  assert.equal(await ensureProductionImageDataUrl(jpg), jpg);
  assert.equal(await ensureProductionImageDataUrl(webp), webp);
  await assert.rejects(() => ensureProductionImageDataUrl("data:text/plain;base64,AQ=="), /不受支持/);
});

test("openLibraryImagePicker：拉取系列与 withImage=1，切换系列与采用选图，关闭返回 null", async () => {
  const docListeners = new Map();
  const host = makeFakeElement("body");
  const fakeDoc = {
    body: host,
    createElement: (tag) => makeFakeElement(tag),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      docListeners.set(type, (docListeners.get(type) || []).filter((f) => f !== fn));
    }
  };
  host.ownerDocument = fakeDoc;

  const urls = [];
  const itemsBySeries = {
    默认系列: [
      { id: "d1", series: "默认系列", kind: "character", subject: "小满", facet: "默认形象", detail: "蓝外套", imageName: "xm.png", imageUrl: "/img/d1", deleted: false }
    ],
    星穹: [
      { id: "x1", series: "星穹", kind: "character", subject: "流萤", facet: "学生服版", detail: "水手服", aliases: ["萤宝"], imageName: "ly.png", imageUrl: "/img/x1", deleted: false }
    ]
  };
  const fetcher = async (url) => {
    urls.push(url);
    if (url === "/api/director-agent/plan/series") {
      return { ok: true, json: async () => ({ ok: true, series: ["默认系列", "星穹"] }) };
    }
    const u = new URL(url, "http://localhost");
    const s = u.searchParams.get("series");
    assert.equal(u.searchParams.get("withImage"), "1");
    return { ok: true, json: async () => ({ ok: true, series: s, items: itemsBySeries[s] || [] }) };
  };

  const promise = openLibraryImagePicker({
    preferredSeries: "默认系列",
    matchName: "萤宝",
    preferredKind: "character",
    fetcher,
    loadImageDataUrl: async () => "data:image/png;base64,AQ==",
    mountRoot: host
  });
  await new Promise((r) => setTimeout(r, 10));
  const modal = host.children[0];
  assert.match(modal.innerHTML, /小满 · 默认形象/u);

  // 切换到「星穹」系列
  await modal.dispatch("change", { target: { dataset: { libPickerSeries: "" }, value: "星穹" } });
  await new Promise((r) => setTimeout(r, 10));
  assert.match(modal.innerHTML, /流萤 · 学生服版/u);
  assert.match(modal.innerHTML, /推荐匹配/u);

  // 点击采用
  await modal.dispatch("click", { target: { closest: (sel) => sel === "[data-lib-picker-pick]" ? { dataset: { libPickerPick: "x1" } } : null } });
  const picked = await promise;
  assert.equal(picked.id, "x1");
  assert.equal(picked.series, "星穹");
  assert.equal(picked.dataUrl, "data:image/png;base64,AQ==");
  assert.equal(modal.removed, true);

  // Esc 取消返回 null
  const cancelPromise = openLibraryImagePicker({
    preferredSeries: "默认系列",
    fetcher,
    mountRoot: host
  });
  await new Promise((r) => setTimeout(r, 10));
  for (const fn of docListeners.get("keydown") || []) fn({ key: "Escape" });
  assert.equal(await cancelPromise, null);
});

test("storyboard-material-nodes：接入 pickFromLibrary 后展示「从资料库选图」，选图后同步填充同角色空槽位", async () => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  const listeners = new Map();
  const layer = makeFakeElement("div");
  const panel = makeFakeElement("div");
  panel.querySelector = () => null;
  const viewport = makeFakeElement("div");
  viewport.clientWidth = 800;
  viewport.clientHeight = 600;
  const cutSvg = makeFakeElement("svg");
  cutSvg.firstElementChild = makeFakeElement("polyline");
  viewport.querySelector = (sel) => (sel === ".sc-cut-trail" ? cutSvg : null);
  const menu = makeFakeElement("div");
  menu.hidden = true;
  menu.querySelector = () => makeFakeElement("button");
  const inputLines = makeFakeElement("svg");
  const addBtn = makeFakeElement("button");
  const pickNotice = makeFakeElement("div");
  pickNotice.hidden = true;

  globalThis.document = { createElement: (tag) => makeFakeElement(tag) };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};

  try {
    const root = {
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener: () => {},
      querySelector: (sel) => ({
        ".sc-materials": layer,
        ".sc-material-editor": panel,
        ".sc-viewport": viewport,
        ".sc-add-menu": menu,
        ".sc-input-lines": inputLines,
        ".sc-pick-notice": pickNotice,
        "[data-sc-add]": addBtn
      })[sel] || null
    };
    const plan = {
      shotPlan: [
        { shotId: "A01", beats: [{ startSeconds: 0, endSeconds: 4, framing: "中景", visibleAction: "动作1", dialogue: [] }] },
        { shotId: "A02", beats: [{ startSeconds: 0, endSeconds: 4, framing: "近景", visibleAction: "动作2", dialogue: [] }] }
      ]
    };
    const view = { shotId: "A01", x: 0, y: 0, scale: 1, nodes: new Map() };
    const autoFilledCalls = [];
    let pickedForNode = null;
    const material = mountMaterialNodes({
      root,
      plan,
      view,
      position: () => ({ x: 0, y: 0, width: 200, height: 120 }),
      sourceOrigin: () => ({ x: 0, y: 0, height: 120 }),
      references: () => [{ type: "角色", name: "流萤", image: "" }],
      settingsChanged: () => {},
      escape: (s) => String(s ?? ""),
      selectShot: (id) => { view.shotId = id; },
      resizeLane: () => {},
      layoutChanged: () => {},
      redrawGraph: () => {},
      mediaResized: () => {},
      selectionChanged: () => {},
      inputsChanged: () => {},
      slotsAutoFilled: (filled) => autoFilledCalls.push(filled),
      shotLocked: () => false,
      nodeLocked: () => false,
      readImage: async () => ({}),
      basePrompt: { running: () => false, read: () => undefined, write: () => {}, draft: async () => "" },
      imageTools: {
        choices: [{ type: "角色", name: "流萤", image: "" }],
        parameters: () => ({ count: 1, size: "", outputAspectRatio: "", supported: true, summary: ["16:9", "默认", "1 张"], groups: [] }),
        prompt: () => "生图提示词",
        modelButtonContent: () => "LibTV",
        chooseModel: () => {},
        task: () => null,
        generate: async () => [],
        pickFromLibrary: async (node) => {
          pickedForNode = node;
          return { mediaType: "image", source: "upload", name: "流萤学生服.png", dataUrl: "data:image/png;base64,AQ==" };
        }
      }
    });

    const a01Role = material.nodes.get(JSON.stringify(["A01", "角色", "流萤"]));
    const a02Role = material.nodes.get(JSON.stringify(["A02", "角色", "流萤"]));
    material.render();
    material.selectNode(a01Role);
    assert.match(panel.innerHTML, /data-material-library/u);
    assert.match(panel.innerHTML, /从资料库选图/u);

    for (const fn of listeners.get("click") || []) {
      fn({ target: { closest: (sel) => sel === "button" ? { dataset: { materialLibrary: "" }, closest: () => null } : null } });
    }
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(pickedForNode, a01Role);
    assert.equal(a01Role.asset.dataUrl, "data:image/png;base64,AQ==");
    assert.equal(a02Role.asset.dataUrl, "data:image/png;base64,AQ==");
    assert.equal(autoFilledCalls.length, 1);
    material.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});
