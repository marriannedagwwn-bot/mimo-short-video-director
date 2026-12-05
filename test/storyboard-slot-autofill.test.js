import test from "node:test";
import assert from "node:assert/strict";
import {
  materialNodesForShot,
  fillEmptySlotNodes,
  syncMatchingSlotNodes,
  mountMaterialNodes,
  shotNodeInputs
} from "../public/storyboard-material-nodes.js";

function setupNodes() {
  const nodes = new Map();
  materialNodesForShot(nodes, { shotId: "A01" }, [
    { type: "角色", name: "渔夫大叔" },
    { type: "角色", name: "小白子" },
    { type: "场景", name: "海边农家小院" }
  ]);
  materialNodesForShot(nodes, { shotId: "A02" }, [
    { type: "角色", name: "渔夫大叔" },
    { type: "场景", name: "渔夫大叔" },
    { type: "场景", name: "海边农家小院" }
  ]);
  materialNodesForShot(nodes, { shotId: "A03" }, [
    { type: "角色", name: "渔夫大叔" },
    { type: "角色", name: "小白子" }
  ]);
  nodes.set("custom-img", {
    id: "custom-img",
    home: "A01",
    type: "image",
    custom: true,
    label: "自由上传图",
    text: "",
    targets: new Set(["A01"])
  });
  return nodes;
}

const findSlot = (nodes, shotId, slotType, slotName) =>
  [...nodes.values()].find(n => n.home === shotId && n.slot?.type === slotType && n.slot?.name === slotName);

test("源槽位传图后自动填充其他镜头同名同类型的空节点，不碰非同名、异类型和自由节点", () => {
  const nodes = setupNodes();
  const a01Fisher = findSlot(nodes, "A01", "角色", "渔夫大叔");
  a01Fisher.asset = { mediaType: "image", source: "upload", name: "fisher.png", dataUrl: "data:image/png;base64,Zm9v" };

  const filled = fillEmptySlotNodes(nodes, { sourceNode: a01Fisher });
  assert.deepEqual(
    filled.map(item => [item.shotId, item.slotType, item.slotName]),
    [["A02", "角色", "渔夫大叔"], ["A03", "角色", "渔夫大叔"]]
  );

  const a02Fisher = findSlot(nodes, "A02", "角色", "渔夫大叔");
  const a03Fisher = findSlot(nodes, "A03", "角色", "渔夫大叔");
  assert.equal(a02Fisher.asset.dataUrl, "data:image/png;base64,Zm9v");
  assert.equal(a03Fisher.asset.dataUrl, "data:image/png;base64,Zm9v");
  assert.notEqual(a02Fisher.asset, a01Fisher.asset);

  // 同名但类型不同（场景·渔夫大叔）和不同角色、自定义图片节点均不被填充
  assert.equal(findSlot(nodes, "A02", "场景", "渔夫大叔").asset, undefined);
  assert.equal(findSlot(nodes, "A03", "角色", "小白子").asset, undefined);
  assert.equal(nodes.get("custom-img").asset, undefined);

  // A02 进入视频生成时自动拿到带槽位信息的参考图
  assert.deepEqual(shotNodeInputs(nodes, "A02").images.map(img => [img.slotType, img.slotName, img.dataUrl]), [
    ["角色", "渔夫大叔", "data:image/png;base64,Zm9v"]
  ]);
});

test("只自动填充空节点：目标镜头已有资产图或共用槽位图时绝不覆盖", () => {
  const nodes = setupNodes();
  const a01Fisher = findSlot(nodes, "A01", "角色", "渔夫大叔");
  const a02Fisher = findSlot(nodes, "A02", "角色", "渔夫大叔");
  const a03Fisher = findSlot(nodes, "A03", "角色", "渔夫大叔");

  a02Fisher.asset = { mediaType: "image", source: "upload", name: "custom-a02.png", dataUrl: "data:image/png;base64,YTJfMQ==" };
  a01Fisher.asset = { mediaType: "image", source: "upload", name: "new-a01.png", dataUrl: "data:image/png;base64,YTFfMg==" };

  const filled = fillEmptySlotNodes(nodes, { sourceNode: a01Fisher });
  assert.deepEqual(filled.map(item => item.shotId), ["A03"]);
  assert.equal(a02Fisher.asset.dataUrl, "data:image/png;base64,YTJfMQ==", "已有 asset 的 A02 不可被覆盖");
  assert.equal(a03Fisher.asset.dataUrl, "data:image/png;base64,YTFfMg==");

  // 若某个镜头节点已有 slotImage，同样视为非空且不覆盖
  const a02Yard = findSlot(nodes, "A02", "场景", "海边农家小院");
  a02Yard.slotImage = "data:image/png;base64,c2hared";
  const a01Yard = findSlot(nodes, "A01", "场景", "海边农家小院");
  a01Yard.asset = { mediaType: "image", source: "upload", name: "yard.png", dataUrl: "data:image/png;base64,eWFyZA==" };
  assert.deepEqual(fillEmptySlotNodes(nodes, { sourceNode: a01Yard }), []);
  assert.equal(a02Yard.asset, undefined);
});

test("打开画布全量补齐时可读取已有 node.asset 与 slotImage，并保持原有连线与 seedSlots 排除规则", () => {
  const nodes = setupNodes();
  const a01Fisher = findSlot(nodes, "A01", "角色", "渔夫大叔");
  a01Fisher.slotImage = "data:image/png;base64,c2xvdEltZ0Ex";
  a01Fisher.slot.fileName = "a01-override.png";

  const a02Fisher = findSlot(nodes, "A02", "角色", "渔夫大叔");
  a02Fisher.targets.delete("A02"); // 模拟用户曾主动断开 A02 的连线

  const filled = fillEmptySlotNodes(nodes);
  assert.deepEqual(filled.map(item => [item.shotId, item.slotName]), [
    ["A02", "渔夫大叔"],
    ["A03", "渔夫大叔"]
  ]);
  assert.equal(a02Fisher.asset.dataUrl, "data:image/png;base64,c2xvdEltZ0Ex");
  assert.equal(a02Fisher.asset.name, "a01-override.png");
  assert.equal(a02Fisher.targets.has("A02"), false, "补齐图片不擅自恢复用户断开的连线");

  // seedSlots 可跳过当前镜（excludeShotId）仅填充其余空镜头
  const seedFilled = fillEmptySlotNodes(nodes, {
    seedSlots: [{
      slotType: "角色",
      slotName: "小白子",
      excludeShotId: "A01",
      asset: { mediaType: "image", source: "upload", name: "bai.png", dataUrl: "data:image/png;base64,YmFp" }
    }]
  });
  assert.deepEqual(seedFilled.map(item => [item.shotId, item.slotName]), [["A03", "小白子"]]);
  assert.equal(findSlot(nodes, "A01", "角色", "小白子").asset, undefined);
  assert.equal(findSlot(nodes, "A03", "角色", "小白子").asset.dataUrl, "data:image/png;base64,YmFp");
});

test("syncMatchingSlotNodes 替换源槽位后同步覆盖其他镜头同名同类型已有图与共用图，并跳过锁定、已删除和无关节点", () => {
  const nodes = new Map();
  materialNodesForShot(nodes, { shotId: "A01" }, [
    { type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" },
    { type: "场景", name: "点心铺", image: "data:image/png;base64,U0hPUA==" }
  ]);
  materialNodesForShot(nodes, { shotId: "A02" }, [
    { type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" },
    { type: "场景", name: "芝麻酥", image: "data:image/png;base64,U0NFTkU=" }
  ]);
  materialNodesForShot(nodes, { shotId: "A03" }, [
    { type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" }
  ]);
  materialNodesForShot(nodes, { shotId: "A04" }, [
    { type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" }
  ]);
  materialNodesForShot(nodes, { shotId: "A05" }, [
    { type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" }
  ]);
  nodes.set("custom-img", {
    id: "custom-img",
    home: "A01",
    type: "image",
    custom: true,
    label: "芝麻酥",
    text: "",
    asset: { mediaType: "image", source: "upload", name: "custom.png", dataUrl: "data:image/png;base64,Q1VTVE9N" },
    targets: new Set(["A01"])
  });

  const a01 = findSlot(nodes, "A01", "角色", "芝麻酥");
  const a02 = findSlot(nodes, "A02", "角色", "芝麻酥");
  const a03 = findSlot(nodes, "A03", "角色", "芝麻酥");
  const a04 = findSlot(nodes, "A04", "角色", "芝麻酥");
  const a05 = findSlot(nodes, "A05", "角色", "芝麻酥");

  // A02 已有旧 asset、旧候选图且主动断开了连线；A03 仅有 Plan 的 slotImage；A04 锁定中；A05 已被删除
  a02.asset = { mediaType: "image", source: "upload", name: "old-a02.png", dataUrl: "data:image/png;base64,T0xEX0EwMg==" };
  a02.imageCandidates = [a02.asset, { mediaType: "image", source: "upload", name: "cand.png", dataUrl: "data:image/png;base64,Q0FORA==" }];
  a02.targets.delete("A02");
  a05.removed = true;
  a05.targets.clear();

  a01.asset = { mediaType: "image", source: "upload", name: "sesame-v2.png", dataUrl: "data:image/png;base64,TkVX", width: 1024, height: 1024 };

  const result = syncMatchingSlotNodes(nodes, a01, {
    canUpdate: peer => peer !== a04
  });

  assert.deepEqual(
    result.updated.map(item => [item.shotId, item.slotType, item.slotName, item.replaced]),
    [
      ["A02", "角色", "芝麻酥", true],
      ["A03", "角色", "芝麻酥", true]
    ]
  );
  assert.deepEqual(
    result.skipped.map(item => [item.shotId, item.slotType, item.slotName]),
    [["A04", "角色", "芝麻酥"]]
  );

  // A02/A03 均换成了新图副本，清理旧候选图，且保留各自原有连线
  assert.equal(a02.asset.dataUrl, "data:image/png;base64,TkVX");
  assert.equal(a02.asset.width, 1024);
  assert.equal(a02.asset.height, 1024);
  assert.notEqual(a02.asset, a01.asset);
  assert.equal(a02.imageCandidates, undefined);
  assert.equal(a02.targets.has("A02"), false);

  assert.equal(a03.asset.dataUrl, "data:image/png;base64,TkVX");
  assert.equal(shotNodeInputs(nodes, "A03").images[0].dataUrl, "data:image/png;base64,TkVX");

  // 锁定节点、已删除节点、异类型同名节点、自定义图片节点均未被覆盖
  assert.equal(a04.asset, undefined);
  assert.equal(a05.removed, true);
  assert.equal(a05.asset, undefined);
  assert.equal(findSlot(nodes, "A02", "场景", "芝麻酥").asset, undefined);
  assert.equal(nodes.get("custom-img").asset.dataUrl, "data:image/png;base64,Q1VTVE9N");

  // 再次用相同图片同步时，A02/A03 已是同图不重复上报，仅锁定且仍是旧图的 A04 报告跳过
  const second = syncMatchingSlotNodes(nodes, a01, { canUpdate: peer => peer !== a04 });
  assert.deepEqual(second.updated, []);
  assert.deepEqual(second.skipped.map(item => item.shotId), ["A04"]);

  // 替换自由图片节点不会影响任何角色/场景槽位
  assert.deepEqual(syncMatchingSlotNodes(nodes, nodes.get("custom-img")), { updated: [], skipped: [] });
});

function makeFakeElement(tagName = "div") {
  const classes = new Set();
  const listeners = new Map();
  const children = [];
  let html = "";
  const el = {
    tagName: tagName.toUpperCase(),
    className: "",
    dataset: {},
    style: {},
    hidden: false,
    children,
    files: [],
    clientWidth: 960,
    clientHeight: 640,
    offsetWidth: 320,
    offsetHeight: 200,
    classList: {
      add: (...ts) => ts.forEach(t => classes.add(t)),
      remove: (...ts) => ts.forEach(t => classes.delete(t)),
      toggle: (t, force) => {
        if (force === undefined) {
          if (classes.has(t)) { classes.delete(t); return false; }
          classes.add(t); return true;
        }
        if (force) classes.add(t); else classes.delete(t);
        return Boolean(force);
      },
      contains: t => classes.has(t)
    },
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); },
    insertAdjacentHTML(_pos, v) { html += String(v); },
    append(...items) { children.push(...items); },
    remove() {
      const idx = children.indexOf(el);
      if (idx >= 0) children.splice(idx, 1);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    dispatchEvent(ev) {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
    },
    click() {
      el.clicked = true;
    },
    focus() {},
    setAttribute() {},
    matches: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 320, bottom: 200, width: 320, height: 200 }),
    querySelector: sel => sel === "[data-material-image-prompt]" ? { value: "新芝麻酥特写" }
      : sel === "[data-material-status]" ? { textContent: "" }
      : null,
    querySelectorAll: () => []
  };
  return el;
}

test("画布替换素材按钮、拖图、资料库选图、重新生图与切换候选图均同步替换所有同名节点", async () => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;

  const listeners = new Map();
  const layer = makeFakeElement("div");
  const panel = makeFakeElement("section");
  const viewport = makeFakeElement("div");
  const cutSvg = makeFakeElement("svg");
  cutSvg.firstElementChild = makeFakeElement("polyline");
  viewport.querySelector = sel => sel === ".sc-cut-trail" ? cutSvg : null;
  const menu = makeFakeElement("div");
  const addBtn = makeFakeElement("button");
  const inputLines = makeFakeElement("svg");
  const pickNotice = makeFakeElement("div");
  pickNotice.hidden = true;
  const createdInputs = [];

  globalThis.document = {
    createElement: tag => {
      const el = makeFakeElement(tag);
      if (tag === "input") createdInputs.push(el);
      return el;
    }
  };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};

  try {
    const root = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener() {},
      querySelector: sel => ({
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
        { shotId: "A02", beats: [{ startSeconds: 0, endSeconds: 4, framing: "近景", visibleAction: "动作2", dialogue: [] }] },
        { shotId: "A03", beats: [{ startSeconds: 0, endSeconds: 4, framing: "特写", visibleAction: "动作3", dialogue: [] }] }
      ]
    };
    const view = { shotId: "A01", x: 0, y: 0, scale: 1, nodes: new Map() };
    const lockedNodes = new Set();
    const syncEvents = [];
    let libraryAsset = { mediaType: "image", source: "upload", name: "lib-sesame.png", dataUrl: "data:image/png;base64,TElC" };

    const material = mountMaterialNodes({
      root,
      plan,
      view,
      position: () => ({ x: 0, y: 0, width: 200, height: 120 }),
      sourceOrigin: () => ({ x: 0, y: 0, height: 120 }),
      references: shot => shot.shotId === "A01"
        ? [{ type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" }, { type: "角色", name: "小白子", image: "data:image/png;base64,QkFJ" }]
        : [{ type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" }],
      settingsChanged: () => {},
      escape: s => String(s ?? ""),
      selectShot: id => { view.shotId = id; },
      resizeLane: () => {},
      layoutChanged: () => {},
      redrawGraph: () => {},
      mediaResized: () => {},
      selectionChanged: () => {},
      inputsChanged: () => {},
      slotsAutoFilled: (filled, meta) => syncEvents.push({ filled, meta }),
      shotLocked: () => false,
      nodeLocked: n => lockedNodes.has(n.id),
      readImage: async file => ({ mediaType: "image", source: "upload", name: file.name, dataUrl: file.dataUrl }),
      basePrompt: { running: () => false, read: () => undefined, write: () => {}, draft: async () => "" },
      imageTools: {
        choices: [{ type: "角色", name: "芝麻酥", image: "data:image/png;base64,T0xE" }],
        parameters: () => ({ count: 2, size: "", outputAspectRatio: "", supported: true, summary: ["16:9", "默认", "2 张"], groups: [] }),
        prompt: () => "芝麻酥提示词",
        modelButtonContent: () => "LibTV",
        chooseModel: () => {},
        task: () => null,
        generate: async () => [
          { mediaType: "image", source: "upload", name: "gen-1.png", dataUrl: "data:image/png;base64,R0VOMQ==" },
          { mediaType: "image", source: "upload", name: "gen-2.png", dataUrl: "data:image/png;base64,R0VOMg==" }
        ],
        pickFromLibrary: async () => libraryAsset
      }
    });

    const a01 = material.nodes.get(JSON.stringify(["A01", "角色", "芝麻酥"]));
    const a01Bai = material.nodes.get(JSON.stringify(["A01", "角色", "小白子"]));
    const a02 = material.nodes.get(JSON.stringify(["A02", "角色", "芝麻酥"]));
    const a03 = material.nodes.get(JSON.stringify(["A03", "角色", "芝麻酥"]));
    a02.asset = { mediaType: "image", source: "upload", name: "old-a02.png", dataUrl: "data:image/png;base64,T0xEQTAy" };
    material.render();

    // 悬停文案区分多镜同名槽位与单镜槽位
    const cardOf = node => layer.children[[...material.nodes.values()].filter(n => !n.removed).indexOf(node)];
    assert.match(cardOf(a01).innerHTML, /aria-label="替换素材（同步同名节点）"/u);
    assert.match(cardOf(a01Bai).innerHTML, /aria-label="替换素材"/u);

    const clickButton = dataset => {
      for (const fn of listeners.get("click") || []) {
        fn({ target: { closest: sel => sel === "button" ? { dataset, closest: () => null } : null } });
      }
    };

    // 1. 点击卡片右上角替换素材按钮 -> A01/A02/A03 全部换成新图
    clickButton({ materialReplace: a01.id });
    const picker = createdInputs.at(-1);
    assert.equal(picker.clicked, true);
    picker.files = [{ name: "upload-v2.png", dataUrl: "data:image/png;base64,VVBWMg==" }];
    picker.dispatchEvent({ type: "change" });
    await new Promise(r => setTimeout(r, 10));

    assert.equal(a01.asset.dataUrl, "data:image/png;base64,VVBWMg==");
    assert.equal(a02.asset.dataUrl, "data:image/png;base64,VVBWMg==");
    assert.equal(a03.asset.dataUrl, "data:image/png;base64,VVBWMg==");
    assert.match(cardOf(a02).innerHTML, /data:image\/png;base64,VVBWMg==/);
    assert.match(cardOf(a03).innerHTML, /data:image\/png;base64,VVBWMg==/);
    assert.equal(syncEvents.at(-1).meta.replaced, true);
    assert.deepEqual(syncEvents.at(-1).filled.map(i => i.shotId), ["A02", "A03"]);

    // 2. 拖图入 A01（且 A02 锁定）-> A01/A03 换新图，A02 保留旧图并报告 skipped
    lockedNodes.add(a02.id);
    material.dropFile(a01, { name: "drop-v3.png", dataUrl: "data:image/png;base64,RFJPUA==" });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(a01.asset.dataUrl, "data:image/png;base64,RFJPUA==");
    assert.equal(a02.asset.dataUrl, "data:image/png;base64,VVBWMg==");
    assert.equal(a03.asset.dataUrl, "data:image/png;base64,RFJPUA==");
    assert.deepEqual(syncEvents.at(-1).filled.map(i => i.shotId), ["A03"]);
    assert.deepEqual(syncEvents.at(-1).meta.skipped.map(i => i.shotId), ["A02"]);
    lockedNodes.delete(a02.id);

    // 3. 从资料库选图 -> 覆盖已有图的 A02/A03
    material.selectNode(a01);
    clickButton({ materialLibrary: "" });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(a01.asset.dataUrl, "data:image/png;base64,TElC");
    assert.equal(a02.asset.dataUrl, "data:image/png;base64,TElC");
    assert.equal(a03.asset.dataUrl, "data:image/png;base64,TElC");

    // 4. 节点内重新生图（返回 2 张候选图）并切换候选图 -> A02/A03 同步跟随，且仅 A01 保留候选列表
    clickButton({ materialGenerate: "" });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(a01.asset.dataUrl, "data:image/png;base64,R0VOMQ==");
    assert.equal(a02.asset.dataUrl, "data:image/png;base64,R0VOMQ==");
    assert.equal(a03.asset.dataUrl, "data:image/png;base64,R0VOMQ==");
    assert.equal(a01.imageCandidates.length, 2);
    assert.equal(a02.imageCandidates, undefined);

    clickButton({ materialCandidate: "1" });
    assert.equal(a01.asset.dataUrl, "data:image/png;base64,R0VOMg==");
    assert.equal(a02.asset.dataUrl, "data:image/png;base64,R0VOMg==");
    assert.equal(a03.asset.dataUrl, "data:image/png;base64,R0VOMg==");
    assert.equal(syncEvents.at(-1).meta.replaced, true);
    assert.deepEqual(syncEvents.at(-1).filled.map(i => i.shotId), ["A02", "A03"]);

    material.dispose();
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});
