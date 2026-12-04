import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  normalizeAudioDataUrl,
  openLibraryAudioPicker,
  rankLibraryAudioItems
} from "../public/library-audio-picker.js";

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

test("normalizeAudioDataUrl：规范化 mpeg/mp4/wav/x-wav 并去除 codecs 参数，拒绝非音频", () => {
  assert.equal(normalizeAudioDataUrl("data:audio/mpeg;base64,AQ=="), "data:audio/mpeg;base64,AQ==");
  assert.equal(normalizeAudioDataUrl("data:audio/mp3;base64,AQ=="), "data:audio/mpeg;base64,AQ==");
  assert.equal(normalizeAudioDataUrl("data:audio/mp4;codecs=mp4a.40.2;base64,AQ=="), "data:audio/mp4;base64,AQ==");
  assert.equal(normalizeAudioDataUrl("data:audio/wav;base64,AQ=="), "data:audio/wav;base64,AQ==");
  assert.equal(normalizeAudioDataUrl("data:audio/x-wav;base64,AQ=="), "data:audio/x-wav;base64,AQ==");
  assert.equal(normalizeAudioDataUrl("data:application/octet-stream;base64,AQ==", "audio/mpeg"), "data:audio/mpeg;base64,AQ==");
  assert.throws(() => normalizeAudioDataUrl("data:image/png;base64,AQ=="), /不受支持/);
  assert.throws(() => normalizeAudioDataUrl("not-a-data-url"), /格式无效/);
});

test("rankLibraryAudioItems：过滤无音色或已删条目，匹配本镜说话人并优先「参考音色」栏位", () => {
  const items = [
    { id: "del", kind: "character", subject: "流萤", facet: "参考音色", audioUrl: "/aud/del", deleted: true },
    { id: "noaud", kind: "character", subject: "流萤", facet: "默认形象", audioUrl: "", deleted: false },
    { id: "other", kind: "character", subject: "小满", facet: "参考音色", audioUrl: "/aud/xm", deleted: false },
    { id: "bio", kind: "character", subject: "流萤", facet: "性格与关系", aliases: ["萤宝"], audioUrl: "/aud/bio", deleted: false },
    { id: "voice", kind: "character", subject: "流萤", facet: "参考音色", aliases: ["萤宝"], audioUrl: "/aud/v1", deleted: false }
  ];
  const ranked = rankLibraryAudioItems(items, { matchNames: ["萤宝"] });
  assert.deepEqual(ranked.map((x) => x.id), ["voice", "bio", "other"]);
  assert.equal(ranked[0].matched, true);
  assert.equal(ranked[0].matchedName, "萤宝");
  assert.equal(ranked[2].matched, false);
});

test("openLibraryAudioPicker：拉取 withAudio=1、切换系列与目标角色、支持「用于本镜」和「同步所有说话镜头」、Esc 返回 null", async () => {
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

  const itemsBySeries = {
    默认系列: [
      {
        id: "a1",
        series: "默认系列",
        kind: "character",
        subject: "小满",
        facet: "参考音色",
        detail: "元气少女声线",
        audioName: "xiaoman.mp3",
        audioMime: "audio/mpeg",
        audioDurationSeconds: 4.2,
        audioSizeBytes: 12000,
        audioUrl: "/api/director-agent/plan/library/audio/a1?series=%E9%BB%98%E8%AE%A4%E7%B3%BB%E5%88%97",
        deleted: false
      }
    ],
    星穹: [
      {
        id: "a2",
        series: "星穹",
        kind: "character",
        subject: "流萤",
        facet: "参考音色",
        detail: "温柔治愈声线",
        aliases: ["萤宝"],
        audioName: "firefly.wav",
        audioMime: "audio/wav",
        audioDurationSeconds: 5.5,
        audioSizeBytes: 24000,
        audioUrl: "/api/director-agent/plan/library/audio/a2?series=%E6%98%9F%E7%A9%B9",
        deleted: false
      }
    ]
  };
  const fetcher = async (url) => {
    if (url === "/api/director-agent/plan/series") {
      return { ok: true, json: async () => ({ ok: true, series: ["默认系列", "星穹"] }) };
    }
    const u = new URL(url, "http://localhost");
    const s = u.searchParams.get("series");
    assert.equal(u.searchParams.get("withAudio"), "1");
    return { ok: true, json: async () => ({ ok: true, series: s, items: itemsBySeries[s] || [] }) };
  };

  const promise = openLibraryAudioPicker({
    preferredSeries: "默认系列",
    matchNames: ["流萤"],
    targetCharacters: [
      { name: "流萤", speaking: true },
      { name: "小满", speaking: false }
    ],
    defaultTargetCharacter: "流萤",
    allowSyncAllSpeakingShots: true,
    fetcher,
    loadAudioDataUrl: async () => "data:audio/x-wav;base64,AQID",
    mountRoot: host
  });
  await new Promise((r) => setTimeout(r, 10));
  const modal = host.children[0];
  assert.match(modal.innerHTML, /<audio[^>]+src="\/api\/director-agent\/plan\/library\/audio\/a1/u);
  assert.match(modal.innerHTML, /小满 · 参考音色/u);
  assert.match(modal.innerHTML, /同步该角色所有说话镜头/u);

  // 切换到「星穹」并点「同步该角色所有说话镜头」
  await modal.dispatch("change", { target: { dataset: { libAudioSeries: "" }, value: "星穹" } });
  await new Promise((r) => setTimeout(r, 10));
  assert.match(modal.innerHTML, /流萤 · 参考音色/u);
  assert.match(modal.innerHTML, /推荐匹配/u);

  await modal.dispatch("click", {
    target: { closest: (sel) => sel === "[data-lib-audio-pick]" ? { dataset: { libAudioPick: "a2", libAudioScope: "all" } } : null }
  });
  const picked = await promise;
  assert.equal(picked.id, "a2");
  assert.equal(picked.series, "星穹");
  assert.equal(picked.targetCharacter, "流萤");
  assert.equal(picked.scope, "all");
  assert.equal(picked.audioDurationSeconds, 5.5);
  assert.equal(picked.dataUrl, "data:audio/x-wav;base64,AQID");
  assert.equal(modal.removed, true);

  // 手动改选目标角色后点「用于本镜」
  const promise2 = openLibraryAudioPicker({
    preferredSeries: "星穹",
    matchNames: ["流萤"],
    targetCharacters: [{ name: "流萤", speaking: true }, { name: "小满", speaking: true }],
    defaultTargetCharacter: "流萤",
    allowSyncAllSpeakingShots: true,
    fetcher,
    loadAudioDataUrl: async () => "data:audio/wav;base64,AQID",
    mountRoot: host
  });
  await new Promise((r) => setTimeout(r, 10));
  const modal2 = host.children.at(-1);
  await modal2.dispatch("change", { target: { dataset: { libAudioTarget: "" }, value: "小满" } });
  await modal2.dispatch("click", {
    target: { closest: (sel) => sel === "[data-lib-audio-pick]" ? { dataset: { libAudioPick: "a2", libAudioScope: "single" } } : null }
  });
  const picked2 = await promise2;
  assert.equal(picked2.targetCharacter, "小满");
  assert.equal(picked2.scope, "single");

  // Esc 关闭返回 null
  const cancelPromise = openLibraryAudioPicker({ preferredSeries: "默认系列", fetcher, mountRoot: host });
  await new Promise((r) => setTimeout(r, 10));
  for (const fn of docListeners.get("keydown") || []) fn({ key: "Escape" });
  assert.equal(await cancelPromise, null);
});

test("选音色弹窗 UI 样式完整且局部切换播放/选中不重建 audio 元素", async () => {
  const css = await fs.readFile(new URL("../public/styles.css", import.meta.url), "utf8");
  for (const selector of [
    ".lib-audio-picker-modal",
    ".lib-audio-target-bar",
    ".lib-audio-target-pill",
    ".lib-audio-play-btn svg",
    ".lib-audio-wave",
    ".lib-audio-bar",
    ".lib-audio-radio svg",
    ".lib-audio-player-native",
    ".lib-audio-foot",
    ".lib-audio-confirm-btn"
  ]) {
    assert.ok(css.includes(selector), `styles.css 应包含 ${selector}`);
  }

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

  const fetcher = async (url) => {
    if (url === "/api/director-agent/plan/series") {
      return { ok: true, json: async () => ({ ok: true, series: ["默认系列"] }) };
    }
    return {
      ok: true,
      json: async () => ({
        ok: true,
        series: "默认系列",
        items: [
          {
            id: "v1",
            series: "默认系列",
            kind: "character",
            subject: "流萤",
            facet: "参考音色",
            detail: "清亮柔和",
            audioName: "firefly.mp3",
            audioMime: "audio/mpeg",
            audioDurationSeconds: 5,
            audioSizeBytes: 10000,
            audioUrl: "/api/director-agent/plan/library/audio/v1",
            deleted: false
          },
          {
            id: "v2",
            series: "默认系列",
            kind: "character",
            subject: "小满",
            facet: "参考音色",
            detail: "活泼明亮",
            audioName: "xiaoman.mp3",
            audioMime: "audio/mpeg",
            audioDurationSeconds: 4,
            audioSizeBytes: 9000,
            audioUrl: "/api/director-agent/plan/library/audio/v2",
            deleted: false
          }
        ]
      })
    };
  };

  const promise = openLibraryAudioPicker({
    preferredSeries: "默认系列",
    matchNames: ["流萤"],
    targetCharacters: [{ name: "流萤", speaking: true }],
    defaultTargetCharacter: "流萤",
    allowSyncAllSpeakingShots: true,
    fetcher,
    loadAudioDataUrl: async () => "data:audio/mpeg;base64,AQID",
    mountRoot: host
  });
  await new Promise((r) => setTimeout(r, 10));
  const modal = host.children[0];

  // 模拟真实 DOM 节点以验证播放与选中走局部更新，不重写 backdrop.innerHTML
  const playCalls = [];
  const pauseCalls = [];
  const audioElV1 = makeFakeElement("audio");
  audioElV1.dataset = { libAudioEl: "v1" };
  audioElV1.duration = 5;
  audioElV1.currentTime = 0;
  audioElV1.play = () => { playCalls.push("v1"); return Promise.resolve(); };
  audioElV1.pause = () => { pauseCalls.push("v1"); };

  const playBtnV1 = makeFakeElement("button");
  const cardV1 = makeFakeElement("article");
  cardV1.dataset = { libAudioCard: "v1" };
  cardV1.querySelector = (sel) => (sel === "[data-lib-audio-play]" ? playBtnV1 : null);

  const cardV2 = makeFakeElement("article");
  cardV2.dataset = { libAudioCard: "v2" };
  const footSlot = makeFakeElement("div");

  modal.querySelector = (sel) => {
    if (sel === '[data-lib-audio-el="v1"]') return audioElV1;
    if (sel === '[data-lib-audio-card="v1"]') return cardV1;
    if (sel === ".lib-audio-foot-slot") return footSlot;
    return null;
  };
  modal.querySelectorAll = (sel) => {
    if (sel === "[data-lib-audio-el]") return [audioElV1];
    if (sel === "[data-lib-audio-card]") return [cardV1, cardV2];
    return [];
  };

  const snapshotHtml = modal.innerHTML;
  await modal.dispatch("click", {
    target: { closest: (sel) => (sel === "[data-lib-audio-play]" ? { dataset: { libAudioPlay: "v1" } } : null) }
  });
  assert.deepEqual(playCalls, ["v1"]);
  assert.equal(cardV1.classList.contains("is-playing"), true);
  assert.equal(modal.innerHTML, snapshotHtml, "播放试听时不应重建整个弹窗 DOM");

  // 选中 v2 时只做局部选中更新，不打断 v1 播放
  await modal.dispatch("click", {
    target: { closest: (sel) => (sel === "[data-lib-audio-card]" ? { dataset: { libAudioCard: "v2" } } : null) }
  });
  assert.equal(cardV2.classList.contains("is-selected"), true);
  assert.equal(cardV1.classList.contains("is-selected"), false);
  assert.equal(pauseCalls.length, 0, "点击切换选中卡片不应中断当前试听");
  assert.match(footSlot.innerHTML, /小满 · 参考音色/u);

  // 双击卡片快速确认选用 v2
  await modal.dispatch("dblclick", {
    target: { closest: (sel) => (sel === "[data-lib-audio-card]" ? { dataset: { libAudioCard: "v2" } } : null) }
  });
  const picked = await promise;
  assert.equal(picked.id, "v2");
  assert.equal(picked.scope, "all");
  assert.deepEqual(pauseCalls, ["v1"]);
});
