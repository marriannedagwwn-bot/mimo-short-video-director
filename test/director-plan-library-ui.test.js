import test from "node:test";
import assert from "node:assert/strict";
import { libraryRefsHtml } from "../public/director-plan-ui.js";
import { createPlanLibraryUi } from "../public/director-plan-library-ui.js";
import { createPlanLibraryDrawer } from "../public/director-plan-library-drawer.js";

function createFakeEl(tag = "div") {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    checked: false,
    value: "",
    textContent: "",
    innerHTML: "",
    dataset: {},
    childrenList: [],
    classList: {
      contains: (c) => classes.has(c),
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        const next = force === undefined ? !classes.has(c) : Boolean(force);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      }
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    removeAttribute: (k) => attrs.delete(k),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch: async (type, event = {}) => {
      for (const fn of listeners.get(type) || []) {
        await fn({ preventDefault() {}, ...event });
      }
    },
    replaceChildren: (...nodes) => {
      el.childrenList = nodes;
    },
    querySelector: () => null,
    querySelectorAll: () => []
  };
  return el;
}

test("libraryRefsHtml 同时显示资料数、系列梗数以及常驻/必用徽标", () => {
  const refs = [
    {
      id: "f1",
      series: "甲",
      kind: "character",
      subject: "星",
      facet: "默认形象",
      detail: "圆脸睡衣",
      source: "记住星",
      imageName: "",
      imageSent: false,
      alwaysInclude: true
    },
    {
      id: "f2",
      series: "甲",
      kind: "setting",
      subject: "老茶馆",
      facet: "地点",
      detail: "门口挂铜铃",
      source: "门口有铜铃",
      imageName: "",
      imageSent: false
    },
    {
      id: "m1",
      series: "甲",
      kind: "meme",
      subject: "爻光摇茶",
      facet: "用梗",
      detail: "摇杯",
      source: "摇茶梗",
      imageName: "",
      imageSent: false,
      pinned: true,
      reason: "正在点奶茶",
      quote: "爻光按节拍摇杯。",
      meme: { origin: "联动", scene: "点单时" }
    }
  ];
  const html = libraryRefsHtml(refs, 5);
  assert.match(html, /本次参考 · 引用 2 条资料 · 系列梗 1\/5/u);
  assert.match(html, /常驻/u);
  assert.match(html, /本集必用/u);

  const emptyWithMemes = libraryRefsHtml([], 3);
  assert.match(emptyWithMemes, /系列梗 0\/3/u);
});

test("createPlanLibraryUi：不隐藏快捷按钮、多条确认队列进度与跳过、点梗上限 3 个", async () => {
  const dom = new Map();
  const find = (sel) => {
    if (!dom.has(sel)) dom.set(sel, createFakeEl());
    return dom.get(sel);
  };
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalOption = globalThis.Option;
  globalThis.Option = function Option(text, value) {
    return { text, value };
  };
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    if (url.endsWith("/series") && !body) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          series: ["默认系列", "星穹"],
          meta: {
            星穹: {
              counts: { character: 2, setting: 1, meme: 3 },
              profile: { fixedCharacter: "星，列车成员", vertical: "同人日常", constraints: "", characterArtStyle: "", aspectRatio: "16:9", targetDurationSeconds: null }
            }
          }
        })
      };
    }
    if (url.endsWith("/library/accept")) {
      return { ok: true, json: async () => ({ ok: true, saved: true }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  try {
    let appliedProfile = null;
    let resetCount = 0;
    const plan = { pendingKind: "", findMediaById: () => null };
    const ui = createPlanLibraryUi({
      find,
      plan,
      resetPlan: () => { resetCount += 1; },
      canReset: () => true,
      render: () => ui.draw(false),
      getCreatorContext: () => ({ fixedCharacter: "小满", vertical: "日常", aspectRatio: "16:9", targetDurationSeconds: null }),
      applyCreatorProfile: (p) => { appliedProfile = p; },
      confirm: () => true,
      prompt: () => ""
    });
    ui.bind();
    await ui.refresh();

    ui.receive([
      { ticket: "t1", kind: "character", subject: "星", facet: "默认形象", detail: "灰发" },
      { ticket: "t2", kind: "setting", subject: "列车", facet: "规则", detail: "准点发车" }
    ]);
    ui.draw(false);

    assert.equal(find("#directorPlanQuickRow").hidden, false);
    assert.equal(find("#directorPlanLibraryQuestion").hidden, false);
    assert.equal(find("#directorPlanLibraryCount").hidden, false);
    assert.equal(find("#directorPlanLibraryCount").textContent, "待确认 1/2");
    assert.equal(find("#directorPlanLibrarySkipAll").hidden, false);
    assert.equal(await ui.acceptTyped("记住"), false, "多条待确认时不走快捷键自动采纳");

    await find("#directorPlanLibraryNo").dispatch("click");
    assert.equal(find("#directorPlanLibraryCount").hidden, true);
    assert.equal(find("#directorPlanLibrarySkipAll").hidden, true);
    assert.match(find("#directorPlanLibraryText").textContent, /列车 · 规则/u);

    assert.equal(await ui.acceptTyped("记住"), true);
    assert.equal(calls.some((c) => c.url.endsWith("/library/accept") && c.body.ticket === "t2"), true);
    assert.equal(find("#directorPlanLibraryQuestion").hidden, true);

    ui.receive([{ ticket: "t3", kind: "setting", subject: "甲", facet: "乙", detail: "丙" }, { ticket: "t4", kind: "setting", subject: "丁", facet: "戊", detail: "己" }]);
    ui.draw(false);
    await find("#directorPlanLibrarySkipAll").dispatch("click");
    assert.equal(ui.offers.length, 0);

    // 点梗上限 3 个
    assert.equal(ui.togglePinnedMeme({ id: "m1", subject: "梗1" }).ok, true);
    assert.equal(ui.togglePinnedMeme({ id: "m2", subject: "梗2" }).ok, true);
    assert.equal(ui.togglePinnedMeme({ id: "m3", subject: "梗3" }).ok, true);
    assert.equal(ui.togglePinnedMeme({ id: "m4", subject: "梗4" }).ok, false);
    assert.deepEqual(ui.libraryControl, { pinnedMemeIds: ["m1", "m2", "m3"] });

    // 切换系列联动默认创作宇宙
    find("#directorPlanSeries").value = "星穹";
    await find("#directorPlanSeries").dispatch("change");
    assert.equal(resetCount, 1);
    assert.equal(appliedProfile.fixedCharacter, "星，列车成员");
    assert.equal(find("#directorPlanLibraryBtn").textContent, "资料库 (6)");
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.Option = originalOption;
  }
});

test("createPlanLibraryDrawer：列表加载、新建梗、槽位冲突覆盖、常驻切换、删改恢复与系列宇宙管理", async () => {
  const requests = [];
  let savedConflictOnce = true;
  let restoreConflictOnce = true;
  const mockItems = [
    {
      id: "c1",
      series: "星穹",
      kind: "character",
      subject: "星",
      facet: "默认形象",
      detail: "金瞳灰发",
      source: "介绍星",
      terms: ["星"],
      aliases: ["星宝"],
      alwaysInclude: false,
      imageHash: "",
      imageName: "",
      imageUrl: "",
      deleted: false,
      updatedAt: "2026-12-01T10:00:00.000Z"
    },
    {
      id: "m1",
      series: "星穹",
      kind: "meme",
      subject: "爻光摇茶",
      facet: "用梗",
      detail: "柜台摇杯",
      source: "摇茶",
      terms: ["奶茶"],
      aliases: [],
      alwaysInclude: false,
      imageHash: "",
      imageName: "",
      imageUrl: "",
      deleted: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
      meme: { origin: "联动", scene: "买奶茶", url: "https://www.bilibili.com/video/BV1XUoEBDEek", title: "联动视频", status: "active", useCount: 1, lastEpisodeTitle: "上一集" }
    },
    {
      id: "d1",
      series: "星穹",
      kind: "setting",
      subject: "旧咖啡馆",
      facet: "地点",
      detail: "街角玻璃门",
      source: "旧设定",
      terms: ["咖啡"],
      aliases: [],
      alwaysInclude: false,
      imageHash: "",
      imageName: "",
      imageUrl: "",
      deleted: true,
      updatedAt: "2026-12-01T09:00:00.000Z"
    }
  ];

  const fieldMap = new Map();
  const container = createFakeEl("aside");
  container.querySelector = (sel) => {
    const m = /^\[data-dpl-field="([^"]+)"\]$/.exec(sel);
    if (m) return fieldMap.get(m[1]) || null;
    if (sel === ".dp-lib-scroll") return createFakeEl();
    return null;
  };

  let dataChanges = 0;
  let applied = null;
  const drawer = createPlanLibraryDrawer({
    container,
    request: async (route, body) => {
      requests.push({ route, body });
      if (route.startsWith("library/items")) {
        return { ok: true, series: "星穹", items: mockItems };
      }
      if (route === "library/save") {
        if (savedConflictOnce && !body.expectedId && !body.overwrite) {
          savedConflictOnce = false;
          return { ok: true, conflict: true, existing: { subject: body.subject, facet: body.facet, detail: "旧演法" } };
        }
        return { ok: true, item: { id: "new-1", ...body } };
      }
      if (route === "library/delete") {
        return { ok: true, id: body.id };
      }
      if (route === "library/restore") {
        if (restoreConflictOnce && !body.overwrite) {
          restoreConflictOnce = false;
          return { ok: true, conflict: true, existing: { subject: "旧咖啡馆", facet: "地点", detail: "占用中" } };
        }
        return { ok: true, item: { id: body.id } };
      }
      if (route === "series/profile") {
        return { ok: true, series: body.series, profile: body.profile };
      }
      return { ok: true };
    },
    getSeries: () => "星穹",
    getCreatorContext: () => ({ fixedCharacter: "星", vertical: "日常", aspectRatio: "16:9", targetDurationSeconds: null }),
    applyCreatorProfile: (p) => { applied = p; },
    getPinnedMemeIds: () => ["m1"],
    togglePinnedMeme: () => ({ ok: true }),
    isDisabledMemes: () => false,
    onDataChanged: () => { dataChanges += 1; },
    confirm: () => true
  });
  drawer.bind();

  const flush = () => new Promise((r) => setTimeout(r, 0));
  const clickAction = async (action, extraDataset = {}) => {
    await container.dispatch("click", {
      target: {
        closest: () => ({ dataset: { dplAction: action, ...extraDataset } })
      }
    });
    await flush();
  };

  drawer.open("character");
  await flush();
  assert.equal(drawer.isOpen, true);
  assert.match(container.innerHTML, /金瞳灰发/u);
  assert.match(container.innerHTML, /人物 \(1\)/u);

  // 切换常驻
  await clickAction("toggle-always", { dplId: "c1" });
  const alwaysReq = requests.find((r) => r.route === "library/save" && r.body.expectedId === "c1");
  assert.equal(alwaysReq.body.alwaysInclude, true);
  assert.equal(alwaysReq.body.imageAction, "keep");

  // 切换到梗 tab 确认显示已用次数与必用徽标
  await container.dispatch("click", { target: { closest: () => ({ dataset: { dplTab: "meme" } }) } });
  await flush();
  assert.match(container.innerHTML, /已用 1 次 · 上一集/u);
  assert.match(container.innerHTML, /本集必用/u);

  // 新建梗并处理冲突覆盖
  drawer.openCreate("meme");
  for (const [k, v] of Object.entries({
    kind: "meme",
    subject: "摇茶新梗",
    detail: "按节拍摇",
    scene: "点单时",
    origin: "作者提供",
    url: "",
    termsText: "奶茶、摇杯"
  })) {
    const f = createFakeEl("input");
    f.value = v;
    fieldMap.set(k, f);
  }
  await container.dispatch("submit", { target: { dataset: { dplForm: "" } } });
  await flush();
  assert.match(container.innerHTML, /确认覆盖\/合并/u);
  await clickAction("save-overwrite");
  const overwriteReq = requests.find((r) => r.route === "library/save" && r.body.overwrite === true);
  assert.equal(overwriteReq.body.facet, "用梗");
  assert.equal(overwriteReq.body.alwaysInclude, false);
  assert.deepEqual(overwriteReq.body.terms, ["奶茶", "摇杯"]);

  // 软删与冲突恢复
  await clickAction("delete", { dplId: "c1" });
  assert.equal(requests.some((r) => r.route === "library/delete" && r.body.id === "c1"), true);

  await clickAction("restore", { dplId: "d1" });
  assert.equal(requests.some((r) => r.route === "library/restore" && r.body.id === "d1" && r.body.overwrite === true), true);

  // 保存与载入系列默认创作宇宙
  await clickAction("save-profile");
  await clickAction("apply-profile");
  assert.equal(applied.fixedCharacter, "星");
  assert.ok(dataChanges >= 4);
});

test("联调回归：编辑/归档/删除同步已点用梗 ID、保留视频梗 videoName、超长标题截断 80 字", async () => {
  const dom = new Map();
  const drawerEl = createFakeEl("aside");
  const fieldMap = new Map();
  drawerEl.querySelector = (sel) => {
    const m = /^\[data-dpl-field="([^"]+)"\]$/.exec(sel);
    if (m) return fieldMap.get(m[1]) || null;
    if (sel === ".dp-lib-scroll") return createFakeEl();
    return null;
  };
  dom.set("#directorPlanLibraryDrawer", drawerEl);
  const find = (sel) => {
    if (!dom.has(sel)) dom.set(sel, createFakeEl());
    return dom.get(sel);
  };

  let items = [
    {
      id: "m1",
      series: "默认系列",
      kind: "meme",
      subject: "摇茶梗",
      facet: "用梗",
      detail: "按节拍摇杯",
      source: "摇茶",
      terms: ["奶茶"],
      aliases: [],
      alwaysInclude: false,
      imageHash: "",
      imageName: "",
      imageUrl: "",
      deleted: false,
      meme: { origin: "作者提供", scene: "点单", videoName: "摇茶.mp4", url: "", title: "", status: "active", useCount: 0 }
    }
  ];
  const calls = [];
  const originalFetch = globalThis.fetch;
  const originalOption = globalThis.Option;
  globalThis.Option = function Option(text, value) {
    return { text, value };
  };
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, body });
    if (url.endsWith("/series")) {
      return { ok: true, json: async () => ({ ok: true, series: ["默认系列"], meta: {} }) };
    }
    if (url.includes("/library/items")) {
      return { ok: true, json: async () => ({ ok: true, series: "默认系列", items }) };
    }
    if (url.endsWith("/library/save")) {
      const nextId = body.expectedId === "m1" ? "m1-rev2" : "m2";
      const saved = {
        id: nextId,
        series: body.series,
        kind: body.kind,
        subject: body.subject,
        facet: body.facet,
        detail: body.detail,
        terms: body.terms,
        aliases: [],
        alwaysInclude: false,
        meme: { ...body.meme, status: body.meme?.status || "active", useCount: 0 }
      };
      items = [saved];
      return { ok: true, json: async () => ({ ok: true, item: saved }) };
    }
    if (url.endsWith("/library/delete") || url.endsWith("/library/meme-used")) {
      return { ok: true, json: async () => ({ ok: true }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  try {
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const ui = createPlanLibraryUi({
      find,
      plan: { pendingKind: "", findMediaById: () => null },
      resetPlan: () => {},
      canReset: () => true,
      render: () => ui.draw(false),
      confirm: () => true
    });
    ui.bind();
    ui.drawer.open("meme");
    await flush();

    // 点用 m1
    assert.equal(ui.togglePinnedMeme(items[0]).ok, true);
    assert.deepEqual(ui.libraryControl.pinnedMemeIds, ["m1"]);

    // 编辑 m1 -> 新 id m1-rev2，必用芯片与 libraryControl 同步更新
    ui.drawer.openEdit(items[0]);
    for (const [k, v] of Object.entries({
      kind: "meme",
      subject: "摇茶梗升级版",
      detail: "按节拍摇两下",
      scene: "柜台点单",
      origin: "作者提供",
      url: "",
      termsText: "奶茶"
    })) {
      const f = createFakeEl("input");
      f.value = v;
      fieldMap.set(k, f);
    }
    await drawerEl.dispatch("submit", { target: { dataset: { dplForm: "" } } });
    await flush();
    assert.deepEqual(ui.libraryControl.pinnedMemeIds, ["m1-rev2"]);
    assert.equal(ui.pinnedMemes[0].subject, "摇茶梗升级版");
    const editPayload = calls.find((c) => c.url.endsWith("/library/save") && c.body.expectedId === "m1").body;
    assert.equal(editPayload.meme.videoName, "摇茶.mp4");

    // 归档后自动从必用列表中移除
    await drawerEl.dispatch("click", {
      target: { closest: () => ({ dataset: { dplAction: "archive-meme", dplId: "m1-rev2" } }) }
    });
    await flush();
    assert.equal(ui.libraryControl, undefined);
    assert.deepEqual(ui.pinnedMemes, []);

    // 从确认条改一下再存保留视频梗 videoName
    let offerDone = false;
    ui.drawer.openFromOffer(
      {
        kind: "meme",
        subject: "视频梗",
        facet: "用梗",
        detail: "回头定格",
        terms: ["回头"],
        meme: { origin: "视频示范", scene: "转角相遇", videoName: "示范.mp4" }
      },
      () => {
        offerDone = true;
      }
    );
    for (const [k, v] of Object.entries({
      kind: "meme",
      subject: "视频梗",
      detail: "回头定格三秒",
      scene: "转角相遇",
      origin: "视频示范",
      url: "",
      termsText: "回头"
    })) {
      const f = createFakeEl("input");
      f.value = v;
      fieldMap.set(k, f);
    }
    await drawerEl.dispatch("submit", { target: { dataset: { dplForm: "" } } });
    await flush();
    assert.equal(offerDone, true);
    const offerSave = calls.findLast((c) => c.url.endsWith("/library/save")).body;
    assert.equal(offerSave.meme.videoName, "示范.mp4");

    // 超长标题截断至 80 字以内
    await ui.recordMemeUsage("长".repeat(100), [{ id: "m2", kind: "meme" }]);
    const usageCall = calls.find((c) => c.url.endsWith("/library/meme-used"));
    assert.equal(usageCall.body.episodeTitle.length, 80);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.Option = originalOption;
  }
});

test("人物 Tab 按人物分组显示多造型与「+ 添加新造型」，预设栏位芯片可填入表单", async () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const fieldMap = new Map();
  const container = createFakeEl("aside");
  container.querySelector = (sel) => {
    const m = /^\[data-dpl-field="([^"]+)"\]$/.exec(sel);
    if (m) return fieldMap.get(m[1]) || null;
    if (sel === ".dp-lib-scroll") return createFakeEl();
    return null;
  };
  const items = [
    {
      id: "f-bio",
      series: "默认系列",
      kind: "character",
      subject: "流萤",
      facet: "性格与家庭定位",
      detail: "家中的小辈，性格乖巧治愈",
      source: "介绍流萤",
      terms: ["草莓蛋糕"],
      aliases: ["萤宝"],
      alwaysInclude: false,
      imageHash: "",
      imageName: "",
      imageUrl: "",
      deleted: false
    },
    {
      id: "f-school",
      series: "默认系列",
      kind: "character",
      subject: "流萤",
      facet: "学生服版",
      detail: "深蓝水手服",
      source: "学生服图",
      terms: ["学生服"],
      aliases: [],
      alwaysInclude: false,
      imageHash: "h2",
      imageName: "school.png",
      imageUrl: "/api/director-agent/plan/library/image/f-school?series=%E9%BB%98%E8%AE%A4%E7%B3%BB%E5%88%97",
      deleted: false
    },
    {
      id: "f-default",
      series: "默认系列",
      kind: "character",
      subject: "流萤",
      facet: "默认形象",
      detail: "幽灵发箍睡衣",
      source: "睡衣图",
      terms: ["睡衣"],
      aliases: [],
      alwaysInclude: false,
      imageHash: "h1",
      imageName: "pajama.png",
      imageUrl: "/api/director-agent/plan/library/image/f-default?series=%E9%BB%98%E8%AE%A4%E7%B3%BB%E5%88%97",
      deleted: false
    }
  ];
  const savedPayloads = [];
  const drawer = createPlanLibraryDrawer({
    container,
    request: async (route, body) => {
      if (route.startsWith("library/items")) return { ok: true, series: "默认系列", items };
      if (route === "library/save") {
        savedPayloads.push(body);
        return { ok: true, item: { id: "f-new", ...body } };
      }
      return { ok: true };
    },
    getSeries: () => "默认系列"
  });
  drawer.bind();
  drawer.open("character");
  await flush();

  assert.match(container.innerHTML, /2 套造型图 · 3 条/u);
  assert.match(container.innerHTML, /\+ 添加新造型/u);
  assert.match(container.innerHTML, /别名：萤宝/u);
  const idxDefault = container.innerHTML.indexOf("<strong>默认形象</strong>");
  const idxSchool = container.innerHTML.indexOf("<strong>学生服版</strong>");
  const idxBio = container.innerHTML.indexOf("<strong>性格与家庭定位</strong>");
  assert.ok(idxDefault > -1 && idxDefault < idxSchool && idxSchool < idxBio, "默认形象排在最前，其余造型图次之，文字栏位在后");

  // 已有默认形象时点「+ 添加新造型」，预填流萤、facet 留空并显示预设芯片
  await container.dispatch("click", {
    target: { closest: () => ({ dataset: { dplAction: "add-look", dplSubject: "流萤" } }) }
  });
  assert.match(container.innerHTML, /value="流萤"/u);
  assert.match(container.innerHTML, /data-dpl-facet-preset="学生服版"/u);

  // 点击预设芯片「便服版」并保存
  for (const [k, v] of Object.entries({ kind: "character", subject: "流萤", facet: "", detail: "白衬衫牛仔裤", termsText: "便服", aliasesText: "" })) {
    const f = createFakeEl("input");
    f.value = v;
    fieldMap.set(k, f);
  }
  await container.dispatch("click", {
    target: { closest: () => ({ dataset: { dplFacetPreset: "便服版" } }) }
  });
  fieldMap.get("facet").value = "便服版";
  await container.dispatch("submit", { target: { dataset: { dplForm: "" } } });
  await flush();
    assert.equal(savedPayloads.length, 1);
  assert.equal(savedPayloads[0].subject, "流萤");
  assert.equal(savedPayloads[0].facet, "便服版");
});

test("视频梗缩略图：controller 透传 thumbnailDataUrl，确认条带 thumbnailMediaId 时显示并保存缩略图", async () => {
  const { createDirectorPlanController } = await import("../public/director-plan-controller.js");
  const controller = createDirectorPlanController();
  const slot = controller.allocateMediaSlot("video");
  const thumb = "data:image/jpeg;base64,AQID";
  controller.stageMedia({
    ...slot,
    kind: "video",
    name: "shake.mp4",
    frames: [],
    thumbnailDataUrl: thumb
  });
  const payload = controller.beginTurn({ freeText: "记住这个视频梗" }, { fixedCharacter: "小满" });
  assert.equal(payload.media[0].thumbnailDataUrl, thumb);
  controller.finishTurn({ planTurn: { reply: "收到", questions: [] } });

  const dom = new Map();
  const find = (sel) => {
    if (!dom.has(sel)) dom.set(sel, createFakeEl());
    return dom.get(sel);
  };
  const acceptBodies = [];
  const originalFetch = globalThis.fetch;
  const originalOption = globalThis.Option;
  globalThis.Option = function Option(text, value) { return { text, value }; };
  globalThis.fetch = async (url, init = {}) => {
    if (url.endsWith("/library/accept")) acceptBodies.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ ok: true, saved: true }) };
  };
  try {
    const ui = createPlanLibraryUi({
      find,
      plan: controller,
      resetPlan: () => {},
      canReset: () => true,
      render: () => ui.draw(false)
    });
    ui.bind();
    ui.receive([
      {
        ticket: "v-ticket",
        kind: "meme",
        subject: "摇茶视频梗",
        facet: "用梗",
        detail: "柜台摇茶",
        thumbnailMediaId: slot.id,
        meme: { origin: "视频示范", scene: "买奶茶", videoName: "shake.mp4" }
      }
    ]);
    ui.draw(false);
    assert.equal(find("#directorPlanLibraryThumb").hidden, false);
    assert.equal(find("#directorPlanLibraryThumb").src, thumb);

    await find("#directorPlanLibraryYes").dispatch("click");
    assert.equal(acceptBodies.length, 1);
    assert.equal(acceptBodies[0].ticket, "v-ticket");
    assert.equal(acceptBodies[0].dataUrl, thumb);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.Option = originalOption;
  }
});
