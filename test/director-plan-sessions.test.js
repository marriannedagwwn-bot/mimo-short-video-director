import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { DirectorPlanSessionStore, computeDirectorPlanStoryDigest } from "../src/director-plan-sessions.js";
import { createDirectorPlanController } from "../public/director-plan-controller.js";
import { createPlanHistoryUi } from "../public/director-plan-history-ui.js";

const SAMPLE_PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function tempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "director-plan-sessions-"));
  const store = new DirectorPlanSessionStore(path.join(dir, "plan-sessions.sqlite"));
  return {
    store,
    cleanup: async () => {
      store.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  };
}

function sampleSnapshot({
  title = "刃：……不准碰罐头",
  premise = "凌晨两点星宝饿醒找刃泡奶",
  draftText = "【第1场】凌晨两点，卧室。星宝戳醒刃。",
  withImage = false,
  openTopics = []
} = {}) {
  return {
    sequence: 2,
    messages: [
      { id: "plan-msg-1", role: "user", text: "想写一个凌晨两点泡奶的故事" },
      { id: "plan-msg-2", role: "agent", text: "收到，已经梳理出前四场脉络。" }
    ],
    planState: {
      schemaVersion: "story_plan_state/1.0",
      workingTitle: title,
      narrativeMode: "dramatic",
      premise,
      openingPremises: ["凌晨02:15"],
      confirmed: [{ id: "D1", topic: "开场钩子", statement: "星宝拿空奶瓶连戳刃脸颊" }],
      delegated: [],
      lockedDialogue: ["二舅！泡奶，泡奶！"],
      openTopics,
      beatPreview: [{ order: 1, label: "爬床戳脸", summary: "星宝爬上床喊泡奶", status: "confirmed", approxSeconds: 12 }]
    },
    draft: draftText
      ? {
          title,
          storyText: draftText,
          estimatedSeconds: 65,
          suggestedFixedCharacter: "刃",
          suggestedVertical: "二次元同人日常",
          dialogueLines: [],
          aiFilledDetails: [],
          notes: [],
          initialDraft: { title, storyText: `${draftText}\n（初稿）`, estimatedSeconds: 65, dialogueLines: [], aiFilledDetails: [], notes: [] },
          polishedDraft: { title, storyText: draftText, estimatedSeconds: 65, dialogueLines: [], aiFilledDetails: [], notes: [] },
          editedLocally: false
        }
      : null,
    draftVersion: "polished",
    finalReviewEnabled: true,
    viewMode: "plan",
    activeQuestions: null,
    usageTotal: { calls: 2, promptTokens: 1000, completionTokens: 500, totalTokens: 1500, estimatedCostCny: 0, hasCost: false },
    mediaAssets: withImage
      ? [{ id: "img-1", kind: "image", label: "图 1", name: "cat.png", dataUrl: SAMPLE_PNG_DATA_URL }]
      : [],
    imageSeq: withImage ? 1 : 0,
    videoSeq: 0
  };
}

test("DirectorPlanSessionStore：保存、读取、搜索、按故事摘要/Run 匹配、复制另改与删除清理图片", async () => {
  const { store, cleanup } = await tempStore();
  try {
    // 空白快照拒绝保存
    assert.throws(
      () => store.save({ series: "星铁", snapshot: { messages: [], planState: {}, draft: null } }),
      /空白规划无需保存/u
    );

    const storyText = "【第1场】凌晨两点，卧室。\n星宝举着空奶瓶戳醒二舅刃。";
    const savedA = store.save({
      series: "星铁",
      snapshot: sampleSnapshot({ title: "刃：……不准碰罐头", draftText: storyText, withImage: true }),
      adoptedStoryText: storyText,
      adoptedRunId: "run-42",
      status: "adopted"
    });
    assert.equal(savedA.session.series, "星铁");
    assert.equal(savedA.session.title, "刃：……不准碰罐头");
    assert.equal(savedA.session.status, "adopted");
    assert.equal(savedA.session.turnCount, 1);
    assert.equal(savedA.session.hasDraft, true);
    assert.equal(savedA.session.adoptedRunId, "run-42");
    assert.equal(savedA.session.adoptedStoryDigest, computeDirectorPlanStoryDigest(storyText));

    const savedB = store.save({
      series: "默认系列",
      snapshot: sampleSnapshot({ title: "雨夜小橘猫", premise: "放学下暴雨偶遇小猫", draftText: "", openTopics: ["核心阻力", "结尾落点"] })
    });
    assert.equal(savedB.session.status, "planning");
    assert.equal(savedB.session.openTopicCount, 2);

    // 按当前系列查询
    const listSeries = store.list({ series: "星铁", runId: "run-42" });
    assert.equal(listSeries.sessions.length, 1);
    assert.equal(listSeries.totalAll, 2);
    assert.equal(listSeries.totalInSeries, 1);
    assert.equal(listSeries.matchedSessionId, savedA.session.id);
    assert.equal(listSeries.sessions[0].isCurrentStory, true);

    // 跨系列通过正文摘要也能匹配到原规划（比如用户在默认系列下但页面加载了星铁故事的分镜）
    const crossList = store.list({
      series: "默认系列",
      storyDigest: computeDirectorPlanStoryDigest(storyText)
    });
    assert.equal(crossList.matchedSessionId, savedA.session.id);
    assert.equal(crossList.matchedSessionSeries, "星铁");
    assert.equal(crossList.matchedBy, "storyDigest");

    // 全部系列 + 搜索关键词
    const searchRes = store.list({ allSeries: true, q: "小橘猫" });
    assert.equal(searchRes.sessions.length, 1);
    assert.equal(searchRes.sessions[0].id, savedB.session.id);

    // 读取详情并还原参考图 dataUrl 与 previewUrl
    const loadedA = store.get(savedA.session.id);
    assert.equal(loadedA.snapshot.mediaAssets.length, 1);
    assert.equal(loadedA.snapshot.mediaAssets[0].dataUrl, SAMPLE_PNG_DATA_URL);
    assert.match(loadedA.snapshot.mediaAssets[0].previewUrl, /^\/api\/director-agent\/plan\/sessions\/media\/[a-f0-9]{64}$/u);
    const mediaHash = loadedA.snapshot.mediaAssets[0].mediaHash;
    const blob = store.media(mediaHash);
    assert.equal(blob.mime, "image/png");
    assert.ok(blob.bytes.length > 0);

    // 复制另改：保留内容和图片引用，清除已采纳关联，自动加（修订版）标题
    const cloned = store.clone(savedA.session.id);
    assert.notEqual(cloned.session.id, savedA.session.id);
    assert.equal(cloned.session.title, "刃：……不准碰罐头（修订版）");
    assert.equal(cloned.session.status, "drafted");
    assert.equal(cloned.session.adoptedRunId, "");
    assert.equal(cloned.session.adoptedStoryDigest, "");
    assert.equal(cloned.snapshot.mediaAssets.length, 1);

    // 重命名
    const renamed = store.patch(cloned.session.id, { customTitle: "刃：猫罐头反击 v2" });
    assert.equal(renamed.session.title, "刃：猫罐头反击 v2");

    // 删除原版时，因克隆版还引用图片，图片仍在；删除克隆版后孤儿图片自动回收
    store.delete(savedA.session.id);
    assert.ok(store.media(mediaHash), "克隆会话仍引用该图片，不应提前删除");
    store.delete(cloned.session.id);
    assert.equal(store.media(mediaHash), null, "所有引用该图片的会话删除后应自动清理孤儿图片");
  } finally {
    await cleanup();
  }
});

test("director-plan-controller：exportSnapshot / loadSnapshot 完整往返并维持编号递增", () => {
  const controller = createDirectorPlanController({ enableFinalReview: true });
  assert.equal(controller.hasContent, false);

  const snap = sampleSnapshot({ withImage: true });
  controller.loadSnapshot(snap, { viewMode: "plan" });
  assert.equal(controller.hasContent, true);
  assert.equal(controller.messages.length, 2);
  assert.equal(controller.planState.workingTitle, "刃：……不准碰罐头");
  assert.equal(controller.draft?.title, "刃：……不准碰罐头");
  assert.equal(controller.viewMode, "plan");

  // 后续新增消息与图片槽位不能与历史编号冲突
  const slot = controller.allocateMediaSlot("image");
  assert.equal(slot.id, "img-2");
  const payload = controller.beginTurn({ freeText: "把第 3 场节奏再紧一点" });
  assert.ok(payload);
  assert.equal(controller.messages.at(-1).id, "plan-msg-3");

  const exported = controller.exportSnapshot();
  assert.equal(exported.sequence, 3);
  assert.equal(exported.messages.length, 3);
  assert.equal(exported.mediaAssets.length, 1);
});

test("P0 回归（蛋糕卷丢戏复现）：同选题卡共创后再点出稿不重置 planState，切新卡才重置，且 adoptedTopicRef 持久化与旧快照兼容", async () => {
  const controller = createDirectorPlanController({ enableFinalReview: true });
  controller.beginTopics({ count: 2 });
  const topicMsg = controller.finishTopics({
    topics: [
      {
        id: "T1",
        title: "银狼：点刀哥，你对我的键盘做了什么？",
        tagline: "键盘按键全被猫压歪",
        openingHook: "开场卡键",
        coreConflict: "互相甩锅",
        escalationSecond: "越修越歪",
        endingTwist: "猫一屁股通关",
        cast: ["银狼", "刃", "芝麻酥"],
        estimatedSeconds: 75,
        narrativeMode: "dramatic"
      },
      {
        id: "T2",
        title: "银狼：最后一卷蛋糕，凭本事说话",
        tagline: "原始卡片：骗星看鞋扎空盘",
        openingHook: "两人死盯半块蛋糕卷",
        coreConflict: "流萤来切一半",
        escalationSecond: "银狼骗星看鞋后盲扎空盘",
        endingTwist: "三人 O_O 看猫吃完",
        cast: ["银狼", "星", "芝麻酥", "流萤"],
        estimatedSeconds: 80,
        narrativeMode: "dramatic",
        engineId: "seed-engine-03",
        engineName: "文明谈判遭本能截胡"
      }
    ]
  });

  // 1) 首次点 T2「聊聊」：初始化策划单并记下 adoptedTopicRef
  const firstPick = controller.prepareTopicPick(topicMsg.id, "T2", { autoDraft: false });
  assert.equal(firstPick.ok, true);
  assert.equal(firstPick.action, "adopt_and_discuss");
  assert.equal(firstPick.preservedCoCreation, false);
  assert.deepEqual(controller.adoptedTopicRef, { messageId: topicMsg.id, topicId: "T2" });

  // 2) 模拟多轮共创：改标题、加上「铅块猫爪压盘拔河」与作者拍板
  controller.beginTurn({ freeText: "中段保留铅块猫爪压盘拔河，最后改由芝麻酥吃掉" });
  controller.finishTurn({
    planTurn: {
      reply: "已把拔河和猫吃收尾写入最新策划单！",
      planState: {
        ...controller.planState,
        workingTitle: "银狼：谁先松手谁是小狗",
        confirmed: [
          ...controller.planState.confirmed,
          { id: "D9", topic: "中段拔河", statement: "银狼拼老命跟铅块猫爪拔河抢盘子", source: "author" }
        ],
        beatPreview: [
          { order: 1, label: "起手", summary: "银狼和星死盯最后半块蛋糕卷", status: "confirmed", approxSeconds: 18 },
          { order: 2, label: "假笑", summary: "流萤路过想平分，转身两人继续亮餐具", status: "confirmed", approxSeconds: 18 },
          { order: 3, label: "铅块拔河", summary: "银狼骗星看鞋却和铅块猫爪拔河死活撬不动盘子", status: "confirmed", approxSeconds: 22 },
          { order: 4, label: "翻倒回扣", summary: "芝麻酥一口吞掉松爪，银狼向后翻倒被星补刀旧规则", status: "confirmed", approxSeconds: 22 }
        ]
      },
      questions: []
    }
  });

  // 3) 即使标题已在共创中改名，再次点同一张 T2 卡片「直接出稿」绝不能重置回原始 T2 卡片
  const sameCardDraft = controller.prepareTopicPick(topicMsg.id, "T2", { autoDraft: true });
  assert.equal(sameCardDraft.ok, true);
  assert.equal(sameCardDraft.action, "draft_existing_plan");
  assert.equal(sameCardDraft.preservedCoCreation, true);
  assert.equal(controller.planState.workingTitle, "银狼：谁先松手谁是小狗");
  assert.match(controller.planState.beatPreview[2].summary, /铅块猫爪拔河/u);
  assert.ok(controller.planState.confirmed.some((d) => d.id === "D9" && d.source === "author"));

  // 4) 同卡再点「继续共创」也不重置
  const sameCardChat = controller.prepareTopicPick(topicMsg.id, "T2", { autoDraft: false });
  assert.equal(sameCardChat.action, "continue_existing_plan");
  assert.equal(sameCardChat.preservedCoCreation, true);
  assert.match(controller.planState.beatPreview[2].summary, /铅块猫爪拔河/u);

  // 5) 持久化进 DirectorPlanSessionStore 再恢复，adoptedTopicRef 与 selectedEngine 完整往返
  const { store, cleanup } = await tempStore();
  try {
    const saved = store.save({ series: "星铁", snapshot: controller.exportSnapshot() });
    const loaded = store.get(saved.session.id);
    assert.deepEqual(loaded.snapshot.adoptedTopicRef, { messageId: topicMsg.id, topicId: "T2" });
    assert.deepEqual(loaded.snapshot.planState.selectedEngine, { id: "seed-engine-03", name: "文明谈判遭本能截胡" });

    const restored = createDirectorPlanController({ enableFinalReview: true });
    restored.loadSnapshot(loaded.snapshot);
    assert.deepEqual(restored.adoptedTopicRef, { messageId: topicMsg.id, topicId: "T2" });

    // 6) 旧历史快照（无 adoptedTopicRef 字段）也能凭 pickedTopicId 自动恢复防重置保护
    const legacySnapshot = structuredClone(loaded.snapshot);
    delete legacySnapshot.adoptedTopicRef;
    const restoredLegacy = createDirectorPlanController({ enableFinalReview: true });
    restoredLegacy.loadSnapshot(legacySnapshot);
    assert.deepEqual(restoredLegacy.adoptedTopicRef, { messageId: topicMsg.id, topicId: "T2" });
    const legacyDraftPick = restoredLegacy.prepareTopicPick(topicMsg.id, "T2", { autoDraft: true });
    assert.equal(legacyDraftPick.preservedCoCreation, true);

    // 7) 切换到另一张新卡 T1 时，应按新卡重新初始化并更新 adoptedTopicRef
    const switchCard = restored.prepareTopicPick(topicMsg.id, "T1", { autoDraft: true });
    assert.equal(switchCard.preservedCoCreation, false);
    assert.equal(switchCard.action, "adopt_and_draft");
    assert.deepEqual(restored.adoptedTopicRef, { messageId: topicMsg.id, topicId: "T1" });
    assert.equal(restored.planState.workingTitle, "银狼：点刀哥，你对我的键盘做了什么？");
  } finally {
    await cleanup();
  }
});

test("createPlanHistoryUi：自动恢复当前分镜故事对应规划、保存、另存修订、重命名与删除，且零浏览器存储", async () => {
  const src = await fs.readFile(new URL("../public/director-plan-history-ui.js", import.meta.url), "utf8");
  assert.equal(/\b(?:localStorage|sessionStorage|indexedDB)\s*\./u.test(src), false);

  const { store, cleanup } = await tempStore();
  try {
    const storyText = "【第1场】凌晨两点，星宝戳醒刃。";
    const saved = store.save({
      series: "星铁",
      snapshot: sampleSnapshot({ title: "刃：……不准碰罐头", draftText: storyText }),
      adoptedStoryText: storyText,
      adoptedRunId: "run-99",
      status: "adopted"
    });

    const controller = createDirectorPlanController({ enableFinalReview: true });
    let activeSeries = "默认系列";
    let renderCount = 0;
    let resetCount = 0;

    const nodes = new Map();
    const makeEl = () => ({
      className: "",
      innerHTML: "",
      textContent: "",
      hidden: false,
      disabled: false,
      attributes: new Map(),
      listeners: new Map(),
      classList: {
        set: new Set(),
        toggle(name, on) {
          if (on === undefined) {
            if (this.set.has(name)) this.set.delete(name);
            else this.set.add(name);
          } else if (on) this.set.add(name);
          else this.set.delete(name);
        },
        contains(name) { return this.set.has(name); }
      },
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      getAttribute(k) { return this.attributes.get(k) ?? null; },
      querySelector() { return null; },
      addEventListener(type, fn) { this.listeners.set(type, fn); }
    });
    const find = (sel) => {
      if (!nodes.has(sel)) nodes.set(sel, makeEl());
      return nodes.get(sel);
    };

    const fetcher = async (urlStr, options = {}) => {
      const url = new URL(urlStr, "http://localhost");
      const method = (options.method || "GET").toUpperCase();
      const body = options.body ? JSON.parse(options.body) : {};
      if (url.pathname === "/api/director-agent/plan/sessions" && method === "GET") {
        const res = store.list({
          series: url.searchParams.get("series") || undefined,
          allSeries: url.searchParams.get("all") === "1",
          q: url.searchParams.get("q") || "",
          runId: url.searchParams.get("runId") || "",
          storyDigest: url.searchParams.get("storyDigest") || ""
        });
        return { ok: true, status: 200, json: async () => ({ ok: true, ...res }) };
      }
      if (url.pathname === "/api/director-agent/plan/sessions" && method === "POST") {
        const res = store.save(body);
        return { ok: true, status: 200, json: async () => ({ ok: true, ...res }) };
      }
      if (url.pathname.endsWith("/clone") && method === "POST") {
        const id = decodeURIComponent(url.pathname.slice("/api/director-agent/plan/sessions/".length, -"/clone".length));
        const res = store.clone(id, body);
        return { ok: true, status: 200, json: async () => ({ ok: true, ...res }) };
      }
      const id = decodeURIComponent(url.pathname.slice("/api/director-agent/plan/sessions/".length));
      if (method === "GET") {
        const res = store.get(id);
        return { ok: Boolean(res), status: res ? 200 : 404, json: async () => (res ? { ok: true, ...res } : { ok: false, error: "not found" }) };
      }
      if (method === "PATCH") {
        const res = store.patch(id, body);
        return { ok: Boolean(res), status: res ? 200 : 404, json: async () => (res ? { ok: true, ...res } : { ok: false, error: "not found" }) };
      }
      if (method === "DELETE") {
        const res = store.delete(id);
        return { ok: true, status: 200, json: async () => ({ ok: true, ...res }) };
      }
      return { ok: false, status: 404, json: async () => ({ ok: false, error: "unknown" }) };
    };

    const ui = createPlanHistoryUi({
      find,
      plan: controller,
      getSeries: () => activeSeries,
      setSeries: (s) => { activeSeries = s; return true; },
      getCurrentStoryContext: () => ({ runId: "run-99", storyText, inStoryboard: true }),
      onResetToNew: () => { resetCount += 1; controller.reset(); },
      render: () => { renderCount += 1; ui.draw(); },
      confirm: () => true,
      prompt: () => "改名后的罐头故事",
      fetcher
    });

    // 打开弹窗：即使当时是空内存且选在「默认系列」，也会自动找回分镜故事所属「星铁」的原规划
    await ui.onModalOpen();
    assert.equal(ui.currentSessionId, saved.session.id);
    assert.equal(activeSeries, "星铁");
    assert.equal(controller.messages.length, 2);
    assert.equal(controller.draft?.title, "刃：……不准碰罐头");
    assert.equal(find("#directorPlanStoryLinkBar").hidden, false);
    assert.match(find("#directorPlanStoryLinkBar").innerHTML, /已自动找回当前分镜故事的原规划/u);
    assert.ok(renderCount >= 1);

    // 另存一版修订
    const clonedOk = await ui.cloneSession(saved.session.id);
    assert.equal(clonedOk, true);
    assert.notEqual(ui.currentSessionId, saved.session.id);
    assert.equal(ui.currentSessionMeta.title, "刃：……不准碰罐头（修订版）");
    assert.equal(find("#directorPlanStoryLinkBar").hidden, true);

    // 重命名
    const renamedOk = await ui.renameSession(ui.currentSessionId);
    assert.equal(renamedOk, true);
    assert.equal(ui.currentSessionMeta.title, "改名后的罐头故事");

    // 删除当前会话后回到空白新规划
    const deletedOk = await ui.deleteSession(ui.currentSessionId);
    assert.equal(deletedOk, true);
    assert.equal(ui.currentSessionId, "");
    assert.equal(resetCount, 1);
    assert.equal(controller.hasContent, false);
  } finally {
    await cleanup();
  }
});

test("HTTP 端到端：/api/director-agent/plan/sessions 全套增删改查、图片读取与复制接口", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "director-plan-sessions-http-"));
  const reservation = http.createServer();
  const port = await new Promise((resolve) => reservation.listen(0, "127.0.0.1", () => resolve(reservation.address().port)));
  await new Promise((resolve) => reservation.close(resolve));
  const baseUrl = `http://127.0.0.1:${port}`;
  let child = null;
  try {
    child = spawn(process.execPath, ["server.js"], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: {
        ...process.env,
        PORT: String(port),
        MIMO_BASE_URL: "", QWEN_API_KEY: "", DEEPSEEK_API_KEY: "", CLAUDE_API_KEY: "", GEMINI_API_KEY: "",
        GEMINI_IMAGE_API_KEY: "", JIMENG_API_KEY: "", MINIMAX_API_KEY: "", SEEDANCE_API_KEY: "", KLING_API_KEY: "",
        WORKFLOW_PRODUCTION_STATE_DIR: path.join(root, "state"),
        WORKFLOW_SYSTEM_PROXY_MODE: "off"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    for (let i = 0; i < 60; i += 1) {
      try {
        const health = await fetch(`${baseUrl}/api/health`);
        if (health.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    const storyText = "【第1场】凌晨两点，星宝戳醒二舅刃。";
    const saveRes = await fetch(`${baseUrl}/api/director-agent/plan/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        series: "星铁",
        snapshot: sampleSnapshot({ title: "刃：……不准碰罐头", draftText: storyText, withImage: true }),
        adoptedStoryText: storyText,
        adoptedRunId: "run-http-1",
        status: "adopted"
      })
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.ok, true);
    const id = saved.session.id;

    const listRes = await fetch(`${baseUrl}/api/director-agent/plan/sessions?series=${encodeURIComponent("星铁")}&runId=run-http-1`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.matchedSessionId, id);
    assert.equal(listData.sessions.length, 1);

    const getRes = await fetch(`${baseUrl}/api/director-agent/plan/sessions/${encodeURIComponent(id)}`);
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.equal(getData.snapshot.mediaAssets.length, 1);
    const mediaUrl = getData.snapshot.mediaAssets[0].previewUrl;
    const mediaRes = await fetch(`${baseUrl}${mediaUrl}`);
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.headers.get("content-type"), "image/png");

    const cloneRes = await fetch(`${baseUrl}/api/director-agent/plan/sessions/${encodeURIComponent(id)}/clone`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    });
    assert.equal(cloneRes.status, 200);
    const cloned = await cloneRes.json();
    assert.notEqual(cloned.session.id, id);
    assert.equal(cloned.session.title, "刃：……不准碰罐头（修订版）");

    const patchRes = await fetch(`${baseUrl}/api/director-agent/plan/sessions/${encodeURIComponent(cloned.session.id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customTitle: "HTTP重命名测试" })
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.session.title, "HTTP重命名测试");

    const delRes = await fetch(`${baseUrl}/api/director-agent/plan/sessions/${encodeURIComponent(cloned.session.id)}`, { method: "DELETE" });
    assert.equal(delRes.status, 200);
    const afterDel = await fetch(`${baseUrl}/api/director-agent/plan/sessions/${encodeURIComponent(cloned.session.id)}`);
    assert.equal(afterDel.status, 404);
  } finally {
    if (child) {
      child.kill("SIGTERM");
      await new Promise((r) => child.once("exit", r));
    }
    await fs.rm(root, { recursive: true, force: true });
  }
});
