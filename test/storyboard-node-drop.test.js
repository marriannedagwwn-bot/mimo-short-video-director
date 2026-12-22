import test from "node:test";
import assert from "node:assert/strict";
import {
  TEXT_NODE_MAX_BYTES,
  NODE_DROP_SPECS,
  normalizeMime,
  resolveNodeDropMime,
  hasFileTransfer,
  inspectNodeDropTransfer,
  validateNodeDropFiles,
  mountCanvasNodeDrop
} from "../public/storyboard-node-drop.js";

function makeFile(name, type = "", content = "data") {
  return new File([content], name, { type });
}

function makeFakeElement(tagName = "div") {
  const classes = new Set();
  const listeners = new Map();
  const children = [];
  const attributes = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    children,
    parent: null,
    hidden: false,
    textContent: "",
    _className: "",
    get className() {
      return [...classes].join(" ");
    },
    set className(value) {
      classes.clear();
      for (const token of String(value || "").split(/\s+/).filter(Boolean)) classes.add(token);
    },
    classList: {
      add(...tokens) { for (const t of tokens) classes.add(t); },
      remove(...tokens) { for (const t of tokens) classes.delete(t); },
      contains(token) { return classes.has(token); },
      toggle(token, force) {
        if (force === undefined) {
          if (classes.has(token)) { classes.delete(token); return false; }
          classes.add(token); return true;
        }
        if (force) classes.add(token); else classes.delete(token);
        return Boolean(force);
      }
    },
    setAttribute(name, value) { attributes.set(name, String(value)); },
    getAttribute(name) { return attributes.get(name) ?? null; },
    append(...nodes) {
      for (const node of nodes) {
        node.parent = el;
        children.push(node);
      }
    },
    remove() {
      if (!el.parent) return;
      const idx = el.parent.children.indexOf(el);
      if (idx >= 0) el.parent.children.splice(idx, 1);
      el.parent = null;
    },
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parent;
      }
      return false;
    },
    closest(selector) {
      if (selector === "#shotVideoUploadShortcut") {
        let cur = el;
        while (cur) {
          if (cur.id === "shotVideoUploadShortcut") return cur;
          cur = cur.parent;
        }
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      event.target ??= el;
      event.currentTarget = el;
      for (const fn of [...(listeners.get(event.type) || [])]) fn(event);
    }
  };
  return el;
}

function makeDragEvent(type, { target, relatedTarget = null, dataTransfer = null } = {}) {
  let defaultPrevented = false;
  return {
    type,
    target,
    relatedTarget,
    dataTransfer,
    get defaultPrevented() { return defaultPrevented; },
    preventDefault() { defaultPrevented = true; }
  };
}

test("图片节点仅接收单张 PNG 或 JPG 图片，拒绝其他格式、多文件与目录", () => {
  assert.equal(normalizeMime("IMAGE/JPG; charset=binary"), "image/jpeg");
  assert.equal(resolveNodeDropMime(makeFile("a.png", "image/png"), NODE_DROP_SPECS.image), "image/png");
  assert.equal(resolveNodeDropMime(makeFile("a.jpg", "image/jpg"), NODE_DROP_SPECS.image), "image/jpeg");
  assert.equal(resolveNodeDropMime(makeFile("a.PNG", ""), NODE_DROP_SPECS.image), "image/png");
  assert.equal(resolveNodeDropMime(makeFile("a.jpeg", ""), NODE_DROP_SPECS.image), "image/jpeg");
  assert.equal(resolveNodeDropMime(makeFile("fake.png", "application/pdf"), NODE_DROP_SPECS.image), "");

  for (const [name, type, expectedType] of [
    ["hero.png", "image/png", "image/png"],
    ["hero.jpg", "image/jpeg", "image/jpeg"],
    ["hero.jpeg", "image/jpeg", "image/jpeg"],
    ["hero.jpg", "image/jpg", "image/jpeg"],
    ["no-mime.png", "", "image/png"],
    ["no-mime.jpg", "", "image/jpeg"],
    ["no-mime.jpeg", "", "image/jpeg"]
  ]) {
    const res = validateNodeDropFiles([makeFile(name, type)], "image");
    assert.equal(res.ok, true, `${name} (${type}) 应当通过`);
    assert.equal(res.files.length, 1);
    assert.equal(res.files[0].type, expectedType);
  }

  for (const bad of [
    makeFile("photo.webp", "image/webp"),
    makeFile("anim.gif", "image/gif"),
    makeFile("vec.svg", "image/svg+xml"),
    makeFile("clip.mp4", "video/mp4"),
    makeFile("voice.mp3", "audio/mpeg"),
    makeFile("note.txt", "text/plain"),
    makeFile("doc.pdf", "application/pdf"),
    makeFile("disguised.png", "application/pdf")
  ]) {
    const res = validateNodeDropFiles([bad], "image");
    assert.equal(res.ok, false, `${bad.name} (${bad.type}) 应当被拒绝`);
    assert.match(res.error, /PNG、JPG/);
  }

  assert.equal(validateNodeDropFiles([], "image").ok, false);
  const multi = validateNodeDropFiles([makeFile("a.png", "image/png"), makeFile("b.jpg", "image/jpeg")], "image");
  assert.equal(multi.ok, false);
  assert.match(multi.error, /1 张/);

  const dir = validateNodeDropFiles([makeFile("folder", "")], "image", {
    items: [{ kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }) }]
  });
  assert.equal(dir.ok, false);
  assert.match(dir.error, /PNG、JPG/);

  assert.equal(inspectNodeDropTransfer({ items: [{ kind: "file", type: "image/png" }] }, "image").ok, true);
  assert.equal(inspectNodeDropTransfer({ items: [{ kind: "file", type: "" }] }, "image").ok, true);
  assert.equal(inspectNodeDropTransfer({ items: [{ kind: "file", type: "image/webp" }] }, "image").ok, false);
  assert.equal(inspectNodeDropTransfer({ items: [{ kind: "file", type: "video/mp4" }] }, "image").ok, false);
  assert.equal(inspectNodeDropTransfer({
    items: [{ kind: "file", type: "image/png" }, { kind: "file", type: "image/jpeg" }]
  }, "image").ok, false);
});

test("文字节点仅接收单个 512 KB 以内的 TXT / MD 文本文件", () => {
  for (const [name, type, expected] of [
    ["prompt.txt", "text/plain", "text/plain"],
    ["prompt.md", "text/markdown", "text/markdown"],
    ["prompt.md", "text/x-markdown", "text/x-markdown"],
    ["prompt.md", "", "text/markdown"],
    ["notes.markdown", "", "text/markdown"]
  ]) {
    const res = validateNodeDropFiles([makeFile(name, type, "第一镜")], "text");
    assert.equal(res.ok, true);
    assert.equal(res.files[0].type, expected);
  }

  for (const bad of [
    makeFile("pic.png", "image/png"),
    makeFile("clip.mp4", "video/mp4"),
    makeFile("spec.pdf", "application/pdf")
  ]) {
    const res = validateNodeDropFiles([bad], "text");
    assert.equal(res.ok, false);
    assert.match(res.error, /TXT、MD/);
  }

  const tooMany = validateNodeDropFiles([makeFile("a.txt", "text/plain"), makeFile("b.txt", "text/plain")], "text");
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error, /1 个/);

  const tooBig = validateNodeDropFiles([makeFile("huge.txt", "text/plain", new Uint8Array(TEXT_NODE_MAX_BYTES + 1))], "text");
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error, /512 KB/);
});

test("视频节点接收多份参考图片、视频和音频，拒绝文本和 PDF", () => {
  const mixed = validateNodeDropFiles([
    makeFile("ref.png", "image/png"),
    makeFile("ref.webp", "image/webp"),
    makeFile("clip.mov", ""),
    makeFile("voice.m4a", ""),
    makeFile("lullaby.ogg", ""),
    makeFile("lullaby.flac", "")
  ], "video");
  assert.equal(mixed.ok, true);
  assert.deepEqual(mixed.files.map(f => f.type), ["image/png", "image/webp", "video/quicktime", "audio/mp4", "audio/ogg", "audio/flac"]);

  for (const bad of [
    makeFile("note.txt", "text/plain"),
    makeFile("doc.pdf", "application/pdf"),
    makeFile("anim.gif", "image/gif")
  ]) {
    const res = validateNodeDropFiles([bad], "video");
    assert.equal(res.ok, false);
  }
});

test("音频节点仅接收单个 MP3 / WAV / M4A / OGG / FLAC 音频文件，拒绝图片、视频与多文件", () => {
  for (const [name, type, expected] of [
    ["lullaby.mp3", "audio/mpeg", "audio/mpeg"],
    ["lullaby.mp3", "audio/mp3", "audio/mpeg"],
    ["lullaby.m4a", "audio/x-m4a", "audio/mp4"],
    ["lullaby.wav", "", "audio/wav"],
    ["lullaby.ogg", "", "audio/ogg"],
    ["lullaby.flac", "audio/x-flac", "audio/flac"]
  ]) {
    const res = validateNodeDropFiles([makeFile(name, type)], "referenceAudio");
    assert.equal(res.ok, true, `${name} (${type}) 应当通过`);
    assert.equal(res.files[0].type, expected);
  }
  for (const bad of [
    makeFile("pic.png", "image/png"),
    makeFile("clip.mp4", "video/mp4"),
    makeFile("note.txt", "text/plain")
  ]) {
    const res = validateNodeDropFiles([bad], "referenceAudio");
    assert.equal(res.ok, false);
    assert.match(res.error, /MP3、WAV、M4A/);
  }
  const multi = validateNodeDropFiles([makeFile("1.mp3", "audio/mpeg"), makeFile("2.wav", "audio/wav")], "referenceAudio");
  assert.equal(multi.ok, false);
  assert.match(multi.error, /1 个/);
});

test("mountCanvasNodeDrop 按选中节点状态处理拖入高亮、拒绝与清理", () => {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const windowListeners = new Map();
  globalThis.document = { createElement: tag => makeFakeElement(tag) };
  globalThis.window = {
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set());
      windowListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn);
    }
  };

  try {
    const viewport = makeFakeElement("div");
    const imageEl = makeFakeElement("div");
    const refDropZone = makeFakeElement("label");
    refDropZone.id = "shotVideoUploadShortcut";
    viewport.append(imageEl, refDropZone);

    let activeTarget = { kind: "image", title: "小鲸鱼", element: imageEl, disabledReason: "" };
    const drops = [];
    const rejects = [];
    const controller = mountCanvasNodeDrop({
      viewport,
      getTarget: () => activeTarget,
      onDrop: (target, files) => drops.push({ target, files }),
      onReject: (target, message) => rejects.push({ target, message })
    });

    const notice = viewport.children.find(c => c.classList.contains("sc-drop-notice"));
    assert.ok(notice);
    assert.equal(notice.hidden, true);

    // 1. 合法 PNG 拖入选中图片节点
    const pngTransfer = {
      types: ["Files"],
      items: [{ kind: "file", type: "image/png" }],
      files: [makeFile("whale.png", "")],
      dropEffect: ""
    };
    const overValid = makeDragEvent("dragover", { target: viewport, dataTransfer: pngTransfer });
    viewport.dispatchEvent(overValid);
    assert.equal(overValid.defaultPrevented, true);
    assert.equal(pngTransfer.dropEffect, "copy");
    assert.equal(imageEl.classList.contains("sc-drop-target"), true);
    assert.equal(imageEl.classList.contains("sc-drop-invalid"), false);
    assert.equal(notice.hidden, false);
    assert.match(notice.textContent, /小鲸鱼.*PNG \/ JPG/);

    const dropValid = makeDragEvent("drop", { target: viewport, dataTransfer: pngTransfer });
    viewport.dispatchEvent(dropValid);
    assert.equal(dropValid.defaultPrevented, true);
    assert.equal(drops.length, 1);
    assert.equal(drops[0].files[0].type, "image/png");
    assert.equal(imageEl.classList.contains("sc-drop-target"), false);
    assert.equal(notice.hidden, true);

    // 2. 不支持格式（WebP）拖入选中图片节点
    const webpTransfer = {
      types: ["Files"],
      items: [{ kind: "file", type: "image/webp" }],
      files: [makeFile("bad.webp", "image/webp")],
      dropEffect: ""
    };
    viewport.dispatchEvent(makeDragEvent("dragover", { target: viewport, dataTransfer: webpTransfer }));
    assert.equal(webpTransfer.dropEffect, "none");
    assert.equal(imageEl.classList.contains("sc-drop-invalid"), true);
    assert.equal(notice.classList.contains("sc-drop-notice-invalid"), true);

    viewport.dispatchEvent(makeDragEvent("drop", { target: viewport, dataTransfer: webpTransfer }));
    assert.equal(drops.length, 1);
    assert.equal(rejects.length, 1);
    assert.match(rejects[0].message, /PNG、JPG/);
    assert.equal(imageEl.classList.contains("sc-drop-invalid"), false);

    // 3. 未选中单节点时不接受也不报错
    activeTarget = null;
    const noneTransfer = { types: ["Files"], items: [{ kind: "file", type: "image/png" }], files: [makeFile("a.png", "image/png")], dropEffect: "" };
    const overNone = makeDragEvent("dragover", { target: viewport, dataTransfer: noneTransfer });
    viewport.dispatchEvent(overNone);
    assert.equal(overNone.defaultPrevented, true);
    assert.equal(noneTransfer.dropEffect, "none");
    assert.equal(notice.hidden, true);
    viewport.dispatchEvent(makeDragEvent("drop", { target: viewport, dataTransfer: noneTransfer }));
    assert.equal(drops.length, 1);
    assert.equal(rejects.length, 1);

    // 4. 锁定状态拒绝拖入
    activeTarget = { kind: "image", title: "小鲸鱼", element: imageEl, disabledReason: "正在生成中，暂不可拖入素材。" };
    viewport.dispatchEvent(makeDragEvent("drop", { target: viewport, dataTransfer: pngTransfer }));
    assert.equal(rejects.length, 2);
    assert.match(rejects[1].message, /正在生成中/);

    // 5. #shotVideoUploadShortcut 区域交由原有逻辑处理
    activeTarget = { kind: "video", title: "视频节点 · A01", element: imageEl, disabledReason: "" };
    const refChild = makeFakeElement("span");
    refDropZone.append(refChild);
    const overRefZone = makeDragEvent("dragover", { target: refChild, dataTransfer: pngTransfer });
    viewport.dispatchEvent(overRefZone);
    assert.equal(overRefZone.defaultPrevented, false);
    const dropRefZone = makeDragEvent("drop", { target: refChild, dataTransfer: pngTransfer });
    viewport.dispatchEvent(dropRefZone);
    assert.equal(dropRefZone.defaultPrevented, false);
    assert.equal(drops.length, 1);

    // 6. 非文件拖拽（如文本框选文字拖拽）不拦截默认行为
    assert.equal(hasFileTransfer({ types: ["text/plain"] }), false);
    const textDrag = makeDragEvent("dragover", { target: viewport, dataTransfer: { types: ["text/plain"] } });
    viewport.dispatchEvent(textDrag);
    assert.equal(textDrag.defaultPrevented, false);

    controller.dispose();
    assert.equal(viewport.children.includes(notice), false);
    assert.equal(windowListeners.get("dragend").size, 0);
    assert.equal(windowListeners.get("blur").size, 0);
  } finally {
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
  }
});
