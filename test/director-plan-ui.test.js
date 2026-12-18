import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { loadAppUi } from "./helpers/app-ui-harness.js";
import { computeDraftDiffModel, parseDraftScriptSections, renderDraftDiffHtml, renderDraftScriptHtml } from "../public/director-plan-draft-canvas.js";
import { normalizeDirectorPlanDraftInput } from "../public/director-plan-state.js";
import { summarizeDirectorPlanSheetTrigger } from "../public/director-plan-ui.js";

// 故事规划助手（2026-11-29）UI 集成验证：
// 1. 顶栏与分镜画布去掉重复的「导演助手」按钮，改由右下角悬浮气泡打开居中大弹窗；
// 2. 初始化不自动弹出；打开/收起不写任何浏览器存储；
// 3. 询问卡推荐项不会自动提交；自由改口坍缩旧询问卡；
// 4. 成稿采纳回填左侧「粘贴完整故事」，触发既有的旧 Run 校验，请求不混入 api() 阶段用量。

function stubFetch(routes = {}) {
  const requests = [];
  const fetch = async (path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ path, body });
    const handler = routes[path];
    const answer = typeof handler === "function" ? await handler(body) : await handler;
    if (!answer) return { ok: false, status: 500, json: async () => ({ ok: false, error: "UI 测试桩：未匹配路由" }) };
    return { ok: answer.status ? answer.status < 400 : true, status: answer.status || 200, json: async () => answer.json || answer };
  };
  return { fetch, requests };
}

test("UI 布局规范：顶栏与分镜画布去掉旧导演助手按钮，右下角悬浮气泡弹出居中大弹窗且默认不展开", async () => {
  const html = await fs.readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const topbarSection = html.split('<div class="topbar-actions">')[1].split("</div>")[0];
  assert.doesNotMatch(topbarSection, /directorAgentToggle/u);
  assert.match(html, /class="director-agent-fab" id="directorAgentToggle"/u);
  assert.match(html, /class="modal-backdrop director-agent-backdrop hidden" id="directorAgentPanel"/u);
  for (const id of [
    "directorPlanSuggestTopics",
    "directorPlanStyleBibleToggle",
    "directorPlanLibraryBtn",
    "directorPlanMemeToggle",
    "directorPlanFinalReviewToggle",
    "terminateAnimationPlan",
    "directorPlanPinnedMemes",
    "directorPlanLibraryCount",
    "directorPlanLibraryEdit",
    "directorPlanLibrarySkipAll",
    "directorPlanLibraryDrawer",
    "directorPlanHistoryToggle",
    "directorPlanHistoryCol",
    "directorPlanHistoryList",
    "directorPlanStoryLinkBar"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`, "u"), id);
  }
  assert.doesNotMatch(html, /id="directorPlanDelegateAll"/u);
  const universeBarIdx = html.indexOf('id="directorPlanUniverseBar"');
  const composerIdx = html.indexOf('id="directorPlanComposer"');
  const quickRowIdx = html.indexOf('id="directorPlanQuickRow"');
  assert.ok(universeBarIdx > 0 && composerIdx > universeBarIdx && quickRowIdx > composerIdx,
    "已承接主页设定条应位于输入框外部上方，功能工具栏应收纳在输入框内部底部");
  const toolbarHtml = html.slice(quickRowIdx, html.indexOf("</form>", quickRowIdx));
  for (const id of [
    "directorPlanSuggestTopics",
    "directorPlanBringLeft",
    "directorPlanStyleBibleToggle",
    "directorPlanFinalReviewToggle",
    "directorPlanMemeToggle",
    "directorPlanSend"
  ]) {
    assert.ok(toolbarHtml.includes(`id="${id}"`), `输入框底栏应包含 ${id}`);
  }

  const canvasJs = await fs.readFile(new URL("../public/storyboard-canvas.js", import.meta.url), "utf8");
  assert.doesNotMatch(canvasJs, /data-sc-agent/u);

  for (const file of [
    "director-plan-state.js",
    "director-plan-controller.js",
    "director-plan-draft-canvas.js",
    "director-plan-ui.js",
    "director-plan-library-drawer.js",
    "director-plan-history-ui.js",
    "library-image-picker.js"
  ]) {
    const src = await fs.readFile(new URL(`../public/${file}`, import.meta.url), "utf8");
    assert.equal(/\b(?:localStorage|sessionStorage|indexedDB)\s*\./u.test(src), false, file);
  }

  const writes = [];
  const app = await loadAppUi({ storage: { getItem: () => null, setItem: (k) => writes.push(k), removeItem() {} } });
  app.elements.directorAgentPanel.className = "modal-backdrop director-agent-backdrop hidden";
  assert.equal(app.elements.directorAgentPanel.classList.contains("hidden"), true);
  app.setDirectorAgentOpen(true);
  assert.equal(app.elements.directorAgentPanel.classList.contains("hidden"), false);
  assert.equal(app.elements.directorAgentPanel.getAttribute("aria-hidden"), "false");
  assert.equal(app.elements.directorAgentToggle.getAttribute("aria-expanded"), "true");
  app.setDirectorAgentOpen(false);
  assert.equal(app.elements.directorAgentPanel.classList.contains("hidden"), true);
  assert.deepEqual(writes, []);
});

test("渐进规划全流程：承接左侧宇宙、推荐项不自动提交、可反悔可授权、成稿回填「粘贴完整故事」", async () => {
  const network = stubFetch({
    "/api/director-agent/plan/turn": (body) => {
      if (!body.planState.premise) {
        return {
          ok: true,
          result: {
            planTurn: {
              reply: "收到！我们先定核心阻力。",
              planPatch: {},
              planState: {
                schemaVersion: "story_plan_state/1.0",
                workingTitle: "雨夜的猫",
                narrativeMode: "dramatic",
                premise: "阿岚在雨夜帮助小猫",
                openingPremises: ["刚下起大雨"],
                confirmed: [{ id: "D1", topic: "起点", statement: "雨夜发现小猫" }],
                delegated: [],
                lockedDialogue: [],
                openTopics: ["核心阻力"],
                beatPreview: [{ order: 1, label: "开场", summary: "雨夜遇猫", status: "confirmed", approxSeconds: 15 }]
              },
              diff: { addedConfirmed: [{ id: "D1", topic: "起点", statement: "雨夜发现小猫" }], updatedConfirmed: [], removedConfirmed: [], addedDelegated: [] },
              questions: [{
                id: "Q1",
                header: "核心阻力",
                question: "小猫为什么不过来？",
                allowDelegate: true,
                options: [
                  { id: "A", label: "太怕生往里缩", reason: "动作直观", recommended: true },
                  { id: "B", label: "被水洼挡住", reason: "环境感强", recommended: false }
                ]
              }],
              readiness: { status: "gathering", summary: "还差核心阻力", missingTopics: ["核心阻力"] }
            }
          },
          usage: { calls: 1, promptTokens: 20, completionTokens: 30, totalTokens: 50 }
        };
      }
      return {
        ok: true,
        result: {
          planTurn: {
            reply: "已记录你的选择，现在可以生成完整故事了。",
            planPatch: {},
            planState: {
              schemaVersion: "story_plan_state/1.0",
              workingTitle: "雨夜的猫",
              narrativeMode: "dramatic",
              premise: "阿岚在雨夜帮助小猫",
              openingPremises: ["刚下起大雨"],
              confirmed: [
                { id: "D1", topic: "起点", statement: "雨夜发现小猫" },
                { id: "D2", topic: "核心阻力", statement: "太怕生往里缩" }
              ],
              delegated: [{ id: "G1", topic: "收尾", scope: "AI 发挥" }],
              lockedDialogue: ["别怕，毛巾在这。"],
              openTopics: [],
              beatPreview: [
                { order: 1, label: "开场", summary: "雨夜遇猫", status: "confirmed", approxSeconds: 15 },
                { order: 2, label: "破局", summary: "用干毛巾引出小猫", status: "delegated", approxSeconds: 45 }
              ]
            },
            diff: { addedConfirmed: [{ id: "D2", topic: "核心阻力", statement: "太怕生往里缩" }], updatedConfirmed: [], removedConfirmed: [], addedDelegated: [] },
            questions: [],
            readiness: { status: "ready_for_draft", summary: "主干已齐", missingTopics: [] }
          }
        },
        usage: { calls: 1, promptTokens: 25, completionTokens: 35, totalTokens: 60 }
      };
    },
    "/api/director-agent/plan/draft": () => ({
      ok: true,
      result: {
        draft: {
          title: "雨夜的猫",
          storyText: "**1　外　楼道口　雨夜　（0–30 秒）**\n\n阿岚蹲在屋檐下递出干毛巾。\n\n> 阿岚：别怕，毛巾在这。",
          estimatedSeconds: 45,
          suggestedFixedCharacter: "阿岚，社区修理师，热心细致",
          suggestedVertical: "治愈系日常动画",
          dialogueLines: [{ speaker: "阿岚", line: "别怕，毛巾在这。" }],
          aiFilledDetails: ["补了干毛巾道具"],
          notes: ["成稿可直接拆镜头"]
        }
      },
      usage: { calls: 1, promptTokens: 40, completionTokens: 60, totalTokens: 100 }
    })
  });

  const app = await loadAppUi({ fetch: network.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-plan", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "阿岚，社区修理师";
  app.elements.vertical.value = "治愈系日常";
  app.elements.characterArtStyle.value = "二维日系动画";
  app.state.modelOverrides = { storyPlanner: { provider: "Gemini", model: "gemini-4-argon", thinkingLevel: "medium" } };

  const ctx = app.directorPlanCreatorContext();
  assert.equal(ctx.fixedCharacter, "阿岚，社区修理师");
  assert.equal(ctx.characterArtStyle, "二维日系动画");
  assert.equal(ctx.targetDurationSeconds, null, "默认按剧情事件自然决定，不再硬按 60 秒");

  // 第一轮输入：出询问卡，推荐项不自动变成已选答案
  const t1 = await app.sendDirectorPlanTurn({ freeText: "雨夜捡到猫" });
  assert.equal(t1.questions.length, 1);
  assert.deepEqual(app.directorPlan.collectActiveAnswers(), [], "推荐项不能未点就自动选中");
  assert.equal(network.requests[0].body.modelOverrides.storyPlanner.model, "gemini-4-argon");
  assert.equal(app.state.stageUsage?.storyPlanner, undefined, "规划请求不混入 api() 阶段用量");

  // 选中询问卡选项并提交第二轮
  app.directorPlan.setQuestionChoice("Q1", {
    choiceType: "option",
    selectedOptionId: "A",
    selectedLabel: "太怕生往里缩"
  });
  await app.sendDirectorPlanTurn({ freeText: "", useActiveAnswers: true });
  assert.equal(app.directorPlan.messages[1].questionCardState, "answered");
  assert.equal(app.directorPlan.planState.confirmed.length, 2);

  // 生成成稿
  const draft = await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  assert.equal(draft.title, "雨夜的猫");
  assert.equal(app.directorPlan.viewMode, "draft");
  assert.equal(app.directorPlan.usageTotal.calls, 3);
  assert.equal(app.directorPlan.usageTotal.totalTokens, 210);

  // 采纳填入左侧故事正文：从 video 切回 story/fullStoryText 并回填正文、关闭弹窗
  app.state.entryMode = "video";
  app.state.production.runId = "";
  app.elements.directorAgentPanel.className = "modal-backdrop director-agent-backdrop";
  const adopted = await app.adoptDirectorPlanDraft({ autoStart: false });
  assert.equal(adopted, true);
  assert.equal(app.state.entryMode, "story");
  assert.equal(app.state.storyMode, "fullStoryText");
  assert.match(app.elements.storySourceText.value, /阿岚蹲在屋檐下递出干毛巾/u);
  assert.equal(app.elements.directorAgentPanel.classList.contains("hidden"), true);
  // 用户已填过的右侧字段不被覆盖
  assert.equal(app.elements.fixedCharacter.value, "阿岚，社区修理师");

  // 右侧原本空白时，采纳自动补填建议的角色与赛道，不覆写用户选定内容
  app.elements.fixedCharacter.value = "";
  app.elements.vertical.value = "";
  app.state.production.runId = "";
  const autoAdopted = await app.adoptDirectorPlanDraft({ autoStart: false });
  assert.equal(autoAdopted, true);
  assert.equal(app.elements.fixedCharacter.value, "阿岚，社区修理师，热心细致");
  assert.equal(app.elements.vertical.value, "治愈系日常动画");
});

test("系列用梗控制与成稿采纳上报：默认不传 libraryControl，点梗/禁梗透传，meme-used 失败不阻断采纳", async () => {
  const network = stubFetch({
    "/api/director-agent/plan/turn": () => ({
      ok: true,
      result: {
        planTurn: {
          reply: "已记录。",
          planPatch: {},
          planState: {
            schemaVersion: "story_plan_state/1.0",
            workingTitle: "奶茶铺奇遇",
            narrativeMode: "dramatic",
            premise: "主角去柜台点单",
            openingPremises: [],
            confirmed: [{ id: "D1", topic: "起点", statement: "去点奶茶" }],
            delegated: [],
            lockedDialogue: [],
            openTopics: [],
            beatPreview: [{ order: 1, label: "开场", summary: "点单", status: "confirmed", approxSeconds: 12 }]
          },
          diff: { addedConfirmed: [], updatedConfirmed: [], removedConfirmed: [], addedDelegated: [] },
          questions: [],
          readiness: { status: "ready_for_draft", summary: "可出稿", missingTopics: [] }
        }
      },
      usage: { calls: 1, promptTokens: 10, completionTokens: 10, totalTokens: 20 }
    }),
    "/api/director-agent/plan/draft": () => ({
      ok: true,
      result: {
        draft: {
          title: "奶茶铺奇遇",
          storyText: "**1　内　奶茶店　下午　（0–25 秒）**\n\n小满看着柜台后摇杯的店员。\n\n> 小满：来杯少冰。",
          estimatedSeconds: 25,
          suggestedFixedCharacter: "",
          suggestedVertical: "",
          dialogueLines: [{ speaker: "小满", line: "来杯少冰。" }],
          aiFilledDetails: [],
          notes: [],
          memeCandidateCount: 2,
          libraryRefs: [
            {
              id: "meme-1",
              series: "默认系列",
              kind: "meme",
              subject: "爻光摇茶",
              facet: "用梗",
              detail: "按节拍摇杯",
              source: "记住摇茶梗",
              imageName: "",
              imageSent: false,
              pinned: true,
              reason: "柜台点单情境吻合",
              quote: "小满看着柜台后摇杯的店员。",
              meme: { origin: "作者提供", scene: "柜台点单" }
            }
          ]
        }
      },
      usage: { calls: 1, promptTokens: 20, completionTokens: 30, totalTokens: 50 }
    }),
    "/api/director-agent/plan/library/meme-used": () => ({
      status: 500,
      json: { ok: false, error: "临时记录失败" }
    })
  });

  const app = await loadAppUi({ fetch: network.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-meme", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "小满，学生";
  app.elements.vertical.value = "日常喜剧";

  const planReqs = () => network.requests.filter((r) => r.path === "/api/director-agent/plan/turn" || r.path === "/api/director-agent/plan/draft");
  assert.equal(app.planLibraryUi.libraryControl, undefined);
  await app.sendDirectorPlanTurn({ freeText: "去买奶茶" });
  assert.equal("libraryControl" in planReqs()[0].body, false);

  app.planLibraryUi.setDisableMemes(true);
  await app.sendDirectorPlanTurn({ freeText: "这次先不用梗" });
  assert.deepEqual(planReqs()[1].body.libraryControl, { disableMemes: true });

  const pinned = app.planLibraryUi.togglePinnedMeme({ id: "meme-1", subject: "爻光摇茶" });
  assert.equal(pinned.ok, true);
  assert.equal(app.planLibraryUi.disableMemes, false);
  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  assert.deepEqual(planReqs()[2].body.libraryControl, { pinnedMemeIds: ["meme-1"] });

  app.state.entryMode = "story";
  app.state.production.runId = "";
  const adopted = await app.adoptDirectorPlanDraft({ autoStart: false });
  assert.equal(adopted, true);
  const memeUsedReq = network.requests.find((r) => r.path === "/api/director-agent/plan/library/meme-used");
  assert.ok(memeUsedReq);
  assert.deepEqual(memeUsedReq.body, {
    series: "默认系列",
    episodeTitle: "奶茶铺奇遇",
    memeIds: ["meme-1"]
  });
  const sessionSaveReqs = network.requests.filter((r) => r.path === "/api/director-agent/plan/sessions");
  assert.ok(sessionSaveReqs.length >= 1, "每轮规划与采纳后应自动向服务端保存会话快照");
});

test("分镜角色参考图接入「从资料库选图」：渲染入口按钮并把选中资料图签发写入 Animation Plan", async () => {
  const prevDoc = globalThis.document;
  const bodyChildren = [];
  const makeEl = (tag = "div") => {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      innerHTML: "",
      textContent: "",
      className: "",
      dataset: {},
      classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      dispatch: async (t, ev = {}) => {
        for (const fn of listeners.get(t) || []) await fn({ preventDefault() {}, ...ev });
      },
      append: (...nodes) => bodyChildren.push(...nodes),
      remove: () => { el.removed = true; },
      querySelector: () => null,
      querySelectorAll: () => []
    };
    return el;
  };
  globalThis.document = {
    body: makeEl("body"),
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {}
  };

  class FakeFileReader {
    addEventListener(type, fn) {
      if (type === "load") this._onload = fn;
    }
    readAsDataURL() {
      this.result = "data:image/png;base64,AQID";
      this._onload?.();
    }
  }

  try {
    const requests = [];
    const customFetch = async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      requests.push({ url, body });
      if (url === "/api/director-agent/plan/series") {
        return { ok: true, status: 200, json: async () => ({ ok: true, series: ["默认系列"] }) };
      }
      if (url.startsWith("/api/director-agent/plan/library/items")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            series: "默认系列",
            items: [
              {
                id: "lib-char-1",
                series: "默认系列",
                kind: "character",
                subject: "角色甲",
                facet: "学生服版",
                detail: "蓝白水手服",
                imageName: "jiaxue.png",
                imageUrl: "/api/director-agent/plan/library/image/lib-char-1?series=%E9%BB%98%E8%AE%A4%E7%B3%BB%E5%88%97",
                deleted: false
              }
            ]
          })
        };
      }
      if (url.startsWith("/api/director-agent/plan/library/image/")) {
        return { ok: true, status: 200, blob: async () => new Blob(["png"], { type: "image/png" }) };
      }
      if (url === "/api/production/artifact/commit") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            run: {
              projectId: "project",
              runId: "run",
              latestArtifacts: {
                "animationPlan:V2": { artifactId: "animationPlan:V2", revision: 2, content: body.content }
              }
            }
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };

    const app = await loadAppUi({
      story: true,
      plan: true,
      fetch: customFetch,
      globals: { FileReader: FakeFileReader }
    });
    app.browserWorkspaceForTest.adopt({ id: "ws-lib-pick", generation: 1 });
    app.state.production.artifacts["animationPlan:V2"] = {
      artifactId: "animationPlan:V2",
      revision: 1,
      status: "current",
      dependencies: [{ artifactId: "fullStory:V2", revision: 1 }]
    };
    const plan = app.state.animationPlans.V2;
    plan.characterReferencePrompts[0].characterName = "角色甲";
    app.renderAnimationPlan(plan);
    assert.match(app.elements.animationPlan.innerHTML, /data-character-reference-library="0"/u);
    assert.match(app.elements.animationPlan.innerHTML, /从资料库选图/u);

    const pickPromise = app.pickCharacterReferenceFromLibrary(0);
    await new Promise((r) => setTimeout(r, 15));
    const modal = bodyChildren[0];
    assert.ok(modal);
    await modal.dispatch("click", {
      target: { closest: (sel) => sel === "[data-lib-picker-pick]" ? { dataset: { libPickerPick: "lib-char-1" } } : null }
    });
    await pickPromise;

    const commitReq = requests.find((r) => r.url === "/api/production/artifact/commit");
    assert.ok(commitReq);
    const updatedRole = commitReq.body.content.characterReferencePrompts[0];
    assert.equal(updatedRole.referenceImageAdded, true);
    assert.equal(updatedRole.referenceImageName, "jiaxue.png");
    assert.equal(updatedRole.referenceImageDataUrl, "data:image/png;base64,AQID");
    assert.match(updatedRole.referenceImageNotes, /来自系列资料库（默认系列 · 角色甲 \/ 学生服版）/u);
  } finally {
    globalThis.document = prevDoc;
  }
});

test("AI 批量出选题全流程：请求出题、换一批自动传 excludeTitles、选中直接出完整剧本", async () => {
  const topic1 = {
    id: "T1",
    title: "小满：这次考试绝对不偏科",
    tagline: "考前信誓旦旦押对全部语文题，结果拿错成数学卷子",
    openingHook: "小满自信合上笔记本说稳了，转身抽屉露出数学草稿本",
    coreConflict: "监考老师来回巡视时小满强装镇定口算",
    escalationSecond: "越算越觉得公式不对劲，抬头看黑板才发现写着高等代数",
    endingTwist: "交卷铃响小满把准考证翻过来发现走错考场",
    cast: ["小满", "小姨"],
    estimatedSeconds: 60,
    narrativeMode: "dramatic"
  };
  const topic2 = { ...topic1, id: "T2", title: "小姨的秘制减肥水" };
  const topic3 = { ...topic1, id: "T3", title: "深夜零食柜守卫战" };
  const topic4 = { ...topic1, id: "T4", title: "谁把作业塞进猫窝了" };

  let topicCall = 0;
  const network = stubFetch({
    "/api/director-agent/plan/topics": (body) => {
      topicCall += 1;
      return {
        ok: true,
        result: {
          topics: topicCall === 1 ? [topic1, topic2] : [topic3, topic4],
          styleBible: { presetId: "comedy-contrast-45ep", title: "45 集高反差轻喜剧圣经（盲评 9.1 分）" }
        },
        usage: { calls: 1, promptTokens: 40, completionTokens: 60, totalTokens: 100 }
      };
    },
    "/api/director-agent/plan/draft": () => ({
      ok: true,
      result: {
        draft: {
          title: topic1.title,
          storyText: "**1　内　教室　日　（0–30 秒）**\n\n小满自信合上笔记本。\n\n> 小满：稳了。",
          estimatedSeconds: 60,
          suggestedFixedCharacter: "",
          suggestedVertical: "",
          dialogueLines: [{ speaker: "小满", line: "稳了。" }],
          aiFilledDetails: [],
          notes: [],
          styleBible: { presetId: "comedy-contrast-45ep", title: "45 集高反差轻喜剧圣经（盲评 9.1 分）" }
        }
      },
      usage: { calls: 1, promptTokens: 50, completionTokens: 80, totalTokens: 130 }
    })
  });

  const app = await loadAppUi({ fetch: network.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-topics", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "小满，学生";
  app.elements.vertical.value = "校园日常喜剧";

  const topicReqs = () => network.requests.filter((r) => r.path === "/api/director-agent/plan/topics");
  const firstTopics = await app.requestDirectorPlanTopics({ direction: "校园日常", count: 2 });
  assert.equal(firstTopics.length, 2);
  assert.equal(topicReqs()[0].path, "/api/director-agent/plan/topics");
  assert.equal("libraryControl" in topicReqs()[0].body, false);
  assert.match(app.elements.directorPlanMessages.innerHTML, /小满：这次考试绝对不偏科/u);
  assert.match(app.elements.directorPlanMessages.innerHTML, /起手（0–9 秒）：/u);
  assert.match(app.elements.directorPlanMessages.innerHTML, /升级一（9–26 秒）：/u);
  assert.match(app.elements.directorPlanMessages.innerHTML, /升级二（26–45 秒）：/u);
  assert.match(app.elements.directorPlanMessages.innerHTML, /狠收尾（45–60 秒）：/u);
  assert.match(app.elements.directorPlanMessages.innerHTML, /已按《45 集高反差轻喜剧圣经/u);

  const moreTopics = await app.requestDirectorPlanTopics({ more: true, count: 2 });
  assert.equal(moreTopics.length, 2);
  assert.deepEqual(topicReqs()[1].body.excludeTitles, ["小满：这次考试绝对不偏科", "小姨的秘制减肥水"]);

  // 即使再次点顶部「AI 帮我想选题」（more=false），也应自动带上当前会话已出过的全部选题防撞车
  const topAgainTopics = await app.requestDirectorPlanTopics({ count: 2 });
  assert.equal(topAgainTopics.length, 2);
  assert.deepEqual(topicReqs()[2].body.excludeTitles, [
    "小满：这次考试绝对不偏科",
    "小姨的秘制减肥水",
    "深夜零食柜守卫战",
    "谁把作业塞进猫窝了"
  ]);

  const firstMsgId = app.directorPlan.messages.find((m) => Array.isArray(m.topics)).id;
  await app.pickDirectorPlanTopic(firstMsgId, "T1", { autoDraft: true });
  const draftReqs = network.requests.filter((r) => r.path === "/api/director-agent/plan/draft");
  assert.equal(draftReqs.length, 1);
  assert.equal(app.directorPlan.planState.workingTitle, topic1.title);
  assert.equal(app.directorPlan.draft.title, topic1.title);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /已按圣经《45 集高反差轻喜剧圣经/u);
});

test("成稿终审精修 UI：默认开启并透传 enableFinalReview、渲染五维排雷清单、支持初稿/精修稿切换与关闭开关", async () => {
  const network = stubFetch({
    "/api/director-agent/plan/draft": (body) => {
      if (!body.enableFinalReview) {
        return {
          ok: true,
          result: {
            draft: {
              title: "单步初稿",
              storyText: "**1　外　院子　日　（0–20 秒）**\n\n小满直接开干。",
              estimatedSeconds: 20,
              suggestedFixedCharacter: "",
              suggestedVertical: "",
              dialogueLines: [],
              aiFilledDetails: [],
              notes: []
            }
          },
          usage: { calls: 1, promptTokens: 20, completionTokens: 30, totalTokens: 50 }
        };
      }
      return {
        ok: true,
        result: {
          draft: {
            title: "精修终稿标题",
            storyText: "**1　内　客厅　日　（0–25 秒）**\n\n小满举起空碗，静音两秒定格。\n\n> 小满：稳了。",
            estimatedSeconds: 25,
            suggestedFixedCharacter: "",
            suggestedVertical: "",
            dialogueLines: [{ speaker: "小满", line: "稳了。" }],
            aiFilledDetails: ["补了空碗道具"],
            notes: ["终审完成"],
            initialDraft: {
              title: "初稿备份标题",
              storyText: "**1　内　客厅　日　（0–35 秒）**\n\n今天天气真好。小满举起碗说真好玩。\n\n> 小满：稳了。",
              estimatedSeconds: 35,
              suggestedFixedCharacter: "",
              suggestedVertical: "",
              dialogueLines: [{ speaker: "小满", line: "稳了。" }],
              aiFilledDetails: ["初稿细节"],
              notes: ["初稿说明"]
            },
            finalReview: {
              summary: "砍掉开场寒暄与结尾嘴替，节奏更干脆",
              revisedCount: 2,
              auditItems: [
                { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
                { dimension: "黄金开场与收尾节奏", status: "revised", finding: "开场写天气太慢热", action: "切掉天气句，直接从举碗冲突切入" },
                { dimension: "精简台词与视听翻译", status: "revised", finding: "结尾多了一句嘴替台词", action: "删去嘴替，改为静音两秒定格" }
              ]
            }
          }
        },
        usage: { calls: 2, promptTokens: 80, completionTokens: 120, totalTokens: 200 }
      };
    }
  });

  const app = await loadAppUi({ fetch: network.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-polish", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "小满，学生";
  app.elements.vertical.value = "二次元 Q 版日常轻喜剧";
  app.directorPlan.adoptTopicToPlan({
    title: "测试选题",
    tagline: "一句话",
    openingHook: "开场",
    coreConflict: "冲突",
    endingTwist: "反转",
    cast: ["小满"],
    estimatedSeconds: 30,
    narrativeMode: "dramatic"
  });

  // 默认开启终审精修，请求自动携带 enableFinalReview: true
  assert.equal(app.directorPlan.finalReviewEnabled, true);
  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  assert.equal(network.requests[0].body.enableFinalReview, true);
  assert.equal(app.directorPlan.draftVersion, "polished");
  assert.match(app.elements.directorPlanDraftView.innerHTML, /终审排雷清单/u);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /已精修 2 项/u);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /精修终稿/u);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /初稿备份/u);

  // 切换到初稿备份，正文与标题切换为初稿，并且再切回精修稿保留内容
  assert.equal(app.directorPlan.selectDraftVersion("initial"), true);
  assert.equal(app.directorPlan.draftVersion, "initial");
  assert.equal(app.directorPlan.draft.title, "初稿备份标题");
  assert.match(app.directorPlan.draft.storyText, /今天天气真好/u);
  assert.equal(app.directorPlan.selectDraftVersion("polished"), true);
  assert.equal(app.directorPlan.draft.title, "精修终稿标题");
  assert.match(app.directorPlan.draft.storyText, /静音两秒定格/u);

  // 关闭终审精修开关后，再次请求不传 enableFinalReview
  assert.equal(app.directorPlan.toggleFinalReview(), false);
  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript", revisionInstruction: "改成单步" });
  assert.equal("enableFinalReview" in network.requests[1].body, false);
  assert.equal(app.directorPlan.draft.title, "单步初稿");
});

test("流式请求中途停止：导演台、导演助手与分镜 4.0 均可在进行中点击停止并恢复干净状态", async () => {
  const abortedSignals = [];
  const controlCalls = [];
  const startedWaiters = new Map();
  const waitForFetch = (url) => {
    const p = Promise.withResolvers();
    startedWaiters.set(url, p);
    return p.promise;
  };
  const customFetch = async (url, options = {}) => {
    if (url === "/api/director-agent/plan/turn" || url === "/api/director-agent/turn") {
      return new Promise((_resolve, reject) => {
        const signal = options.signal;
        assert.ok(signal, `${url} 必须传递 AbortSignal`);
        startedWaiters.get(url)?.resolve();
        const onAbort = () => {
          abortedSignals.push(url);
          reject(Object.assign(new Error("The operation was aborted."), { name: "AbortError" }));
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
      });
    }
    if (url === "/api/tasks/task-anim-1/control") {
      const body = JSON.parse(options.body);
      controlCalls.push(body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          result: {
            taskId: "task-anim-1",
            projectId: "proj-stop",
            runId: "run-stop",
            kind: "animationPlan",
            status: "cancelled",
            targetArtifactIds: ["animationPlan:V1"],
            error: { code: "ANIMATION_PLAN_TERMINATED", message: "分镜生成已停止；当前连接已中断。" },
            progress: { controlState: "terminating" },
            updatedAt: "2026-12-06T02:20:05.000Z"
          }
        })
      };
    }
    return { ok: false, status: 500, json: async () => ({ ok: false, error: `未匹配 ${url}` }) };
  };

  const app = await loadAppUi({ fetch: customFetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-stop", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);

  // 1. 导演台发送中变成「停止」按钮，点停止立刻中止 fetch 且不报红错
  const planFetchStarted = waitForFetch("/api/director-agent/plan/turn");
  const turnPromise = app.sendDirectorPlanTurn({ freeText: "测试中途停止" });
  await planFetchStarted;
  assert.equal(app.directorPlan.pendingKind, "turn");
  assert.equal(app.elements.directorPlanSend.classList.contains("is-stop"), true);
  assert.equal(app.elements.directorPlanSend.disabled, false);
  assert.match(app.elements.directorPlanMessages.innerHTML, /data-dp-stop-pending/u);
  assert.equal(app.stopDirectorPlanPending(), true);
  await turnPromise;
  assert.deepEqual(abortedSignals, ["/api/director-agent/plan/turn"]);
  assert.equal(app.directorPlan.pendingKind, "");
  assert.equal(app.elements.directorPlanSend.classList.contains("is-stop"), false);
  assert.equal(app.directorPlan.messages.at(-1).role, "system");
  assert.match(app.directorPlan.messages.at(-1).text, /已停止/u);

  // 2. 导演助手发送中变成「停止」按钮，点停止立刻中止 fetch 且推送系统提示
  const agentFetchStarted = waitForFetch("/api/director-agent/turn");
  const agentPromise = app.sendDirectorAgentMessage("帮我改一下第三场");
  await agentFetchStarted;
  assert.equal(app.directorAgent.pendingTurn, true);
  assert.equal(app.elements.directorAgentSend.classList.contains("is-stop"), true);
  assert.equal(app.elements.directorAgentSend.disabled, false);
  assert.equal(app.stopDirectorAgentPending(), true);
  await agentPromise;
  assert.equal(abortedSignals.at(-1), "/api/director-agent/turn");
  assert.equal(app.directorAgent.pendingTurn, false);
  assert.equal(app.elements.directorAgentSend.classList.contains("is-stop"), false);
  assert.equal(app.directorAgent.messages.at(-1).role, "system");
  assert.match(app.directorAgent.messages.at(-1).text, /已停止/u);

  // 3. 分镜 4.0 运行中显示停止按钮，点停止向服务端发 terminate 控制并收敛为已取消
  app.state.production = { projectId: "proj-stop", runId: "run-stop", artifacts: {}, checkpoint: null };
  app.state.output.themeVariants = { variants: [{ id: "V1", title: "测试篇" }] };
  app.state.selectedVariantId = "V1";
  app.state.taskSnapshots = {
    "task-anim-1": {
      taskId: "task-anim-1",
      projectId: "proj-stop",
      runId: "run-stop",
      kind: "animationPlan",
      status: "running",
      targetArtifactIds: ["animationPlan:V1"],
      progress: { step: "storyboardDesign", stepIndex: 1, stepMax: 4, streamedChars: 120 },
      updatedAt: "2026-12-06T02:20:00.000Z"
    }
  };
  app.renderAnimationControls();
  assert.equal(app.elements.terminateAnimationPlan.classList.contains("hidden"), false);
  assert.equal(app.elements.terminateAnimationPlan.disabled, false);

  await app.controlAnimationPlan("terminate");
  assert.equal(controlCalls.length, 1);
  assert.equal(controlCalls[0].action, "terminate");
  assert.equal(app.state.taskSnapshots["task-anim-1"].status, "cancelled");
  assert.equal(app.elements.terminateAnimationPlan.classList.contains("hidden"), true);
});

test("成稿画布与划词引用：分场解析、初稿/精修对比 Diff、跨版本多段引用与行内编辑指令组装", async () => {
  const initialStory = [
    "**1　内　餐桌　晨　（0–16 秒）**",
    "",
    "今天天气真好。冬冬夹住最后一个锅贴。",
    "",
    "> 周宁：最后这个锅贴你还要不要？",
    "",
    "**2　内　餐桌　晨　（16–35 秒）**",
    "",
    "冬冬低头说其实我舍不得你。"
  ].join("\n");
  const polishedStory = [
    "**1　内　餐桌　晨　（0–12 秒）**",
    "",
    "冬冬筷子稳稳夹住最后一个锅贴，眼皮都没抬。",
    "",
    "> 周宁：最后这个锅贴你还要不要？",
    "",
    "**2　内　餐桌　晨　（12–25 秒）**",
    "",
    "冬冬把进度条往回拖了一点，单听后半句。",
    "",
    "> 冬冬：前面那句我有时候听不见。"
  ].join("\n");

  // 1. 分场剧本解析与阅读画布渲染
  const sections = parseDraftScriptSections(polishedStory);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].num, "1");
  assert.equal(sections[0].time, "0–12 秒");
  assert.equal(sections[0].blocks[1].type, "dialogue");
  assert.equal(sections[0].blocks[1].speaker, "周宁");
  const canvasHtml = renderDraftScriptHtml(polishedStory);
  assert.match(canvasHtml, /第 1 场/u);
  assert.match(canvasHtml, /data-dp-quote-scene="第 1 场"/u);
  assert.match(canvasHtml, /dp-canvas-dialogue/u);

  // 2. 初稿 vs 精修终稿轻量 Diff：区分红删/绿增与来源版本标记
  const diffModel = computeDraftDiffModel(initialStory, polishedStory);
  assert.ok(diffModel.changedCount >= 3);
  const diffRendered = renderDraftDiffHtml(initialStory, polishedStory);
  assert.match(diffRendered.html, /class="dp-diff-del" data-diff-origin="initial"/u);
  assert.match(diffRendered.html, /class="dp-diff-add" data-diff-origin="polished"/u);
  assert.match(diffRendered.html, /今天天气真好/u);
  assert.match(diffRendered.html, /前面那句我有时候听不见/u);

  // 3. 控制器跨版本引用、行内编辑拼接、视图切换与服务端长指令契约
  const network = stubFetch({
    "/api/director-agent/plan/draft": (body) => ({
      ok: true,
      result: {
        draft: {
          title: "最后一个锅贴",
          storyText: polishedStory,
          estimatedSeconds: 25,
          suggestedFixedCharacter: "",
          suggestedVertical: "",
          dialogueLines: [
            { speaker: "周宁", line: "最后这个锅贴你还要不要？" },
            { speaker: "冬冬", line: "前面那句我有时候听不见。" }
          ],
          aiFilledDetails: ["补了进度条往回拖细节"],
          notes: [],
          initialDraft: {
            title: "最后一个锅贴（初稿）",
            storyText: initialStory,
            estimatedSeconds: 35,
            suggestedFixedCharacter: "",
            suggestedVertical: "",
            dialogueLines: [{ speaker: "周宁", line: "最后这个锅贴你还要不要？" }],
            aiFilledDetails: [],
            notes: []
          },
          finalReview: {
            summary: "砍掉开场闲聊与结尾嘴替",
            revisedCount: 2,
            auditItems: [
              { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "黄金开场与收尾节奏", status: "revised", finding: "开头说天气太慢", action: "直接从夹锅贴切入" },
              { dimension: "精简台词与视听翻译", status: "revised", finding: "结尾直白嘴替", action: "改成拖进度条回听" }
            ]
          }
        }
      },
      usage: { calls: 2, promptTokens: 60, completionTokens: 90, totalTokens: 150 }
    })
  });

  const app = await loadAppUi({ fetch: network.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-canvas", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "周宁，高三姐姐";
  app.elements.vertical.value = "日常轻喜剧";
  app.directorPlan.adoptTopicToPlan({
    title: "最后一个锅贴",
    tagline: "姐姐住校前用录音换最后一个锅贴",
    openingHook: "抢锅贴",
    coreConflict: "录语音",
    endingTwist: "只听后半句",
    cast: ["周宁", "冬冬"],
    estimatedSeconds: 25,
    narrativeMode: "dramatic"
  });

  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  assert.equal(app.directorPlan.draftViewMode, "read");
  assert.match(app.elements.directorPlanDraftView.innerHTML, /data-dp-sel-add-quote/u);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /data-dp-sel-inline-edit/u);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /改动对比/u);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /看改动 →/u);

  // 切到初稿备份引用一段，再切回精修终稿引用一段：两条跨版本引用都应保留
  assert.equal(app.directorPlan.selectDraftVersion("initial"), true);
  const q1 = app.directorPlan.addDraftQuote({ text: "今天天气真好。", scene: "第 1 场", version: "initial" });
  assert.equal(q1.ok, true);
  assert.equal(app.directorPlan.selectDraftVersion("polished"), true);
  const q2 = app.directorPlan.addDraftQuote({ text: "冬冬把进度条往回拖了一点", scene: "第 2 场", version: "polished" });
  assert.equal(q2.ok, true);
  assert.equal(app.directorPlan.draftQuotes.length, 2);

  // 重复引用自动去重，上限 4 条
  assert.equal(app.directorPlan.addDraftQuote({ text: "今天天气真好。", scene: "第 1 场", version: "initial" }).duplicate, true);
  assert.equal(app.directorPlan.addDraftQuote({ text: "第三段引用", scene: "第 2 场", version: "polished" }).ok, true);
  assert.equal(app.directorPlan.addDraftQuote({ text: "第四段引用", scene: "第 2 场", version: "polished" }).ok, true);
  assert.equal(app.directorPlan.addDraftQuote({ text: "第五段引用", scene: "第 2 场", version: "polished" }).ok, false);

  // 行内快捷编辑指令格式化
  const inlineInstruction = app.directorPlan.buildRevisionInstruction("这个设定不喜欢", {
    inlineQuote: { text: "冬冬筷子稳稳夹住最后一个锅贴", scene: "第 1 场", version: "polished" }
  });
  assert.match(inlineInstruction, /针对以下选中片段修改（来自精修终稿·第 1 场）/u);
  assert.match(inlineInstruction, /这个设定不喜欢/u);

  // 多段跨版本引用指令格式化，且超过旧 600 字限制但仍在 1800 字内时可通过契约校验
  const multiInstruction = app.directorPlan.buildRevisionInstruction("把初稿情绪补一点回来，节奏保持紧凑。" + "细化动作细节。".repeat(80));
  assert.match(multiInstruction, /引用片段 1（来自初稿备份·第 1 场）/u);
  assert.match(multiInstruction, /引用片段 2（来自精修终稿·第 2 场）/u);
  assert.ok(multiInstruction.length > 600);
  const validated = normalizeDirectorPlanDraftInput({
    planState: app.directorPlan.planState,
    existingDraft: { title: "最后一个锅贴", storyText: polishedStory },
    revisionInstruction: multiInstruction
  });
  assert.equal(validated.revisionInstruction, multiInstruction);

  // 切到改动对比视图并渲染
  assert.equal(app.directorPlan.setDraftViewMode("diff"), true);
  app.renderDirectorPlan({ forceDraftRender: true });
  assert.match(app.elements.directorPlanDraftView.innerHTML, /dp-diff-del/u);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /dp-diff-add/u);

  // 在 diff 状态下点「精修终稿」应自动退回 read 模式
  assert.equal(app.directorPlan.selectDraftVersion("polished"), true);
  assert.equal(app.directorPlan.draftViewMode, "read");

  // 切到「手改原文」模式，原始 textarea 展示且无 hidden
  assert.equal(app.directorPlan.setDraftViewMode("edit"), true);
  app.renderDirectorPlan({ forceDraftRender: true });
  assert.match(app.elements.directorPlanDraftView.innerHTML, /id="directorPlanDraftText" class="dp-raw-textarea"/u);

  // 提交改稿成功后，自动清空旧引用并回到 read 视图
  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript", revisionInstruction: inlineInstruction });
  assert.equal(app.directorPlan.draftQuotes.length, 0);
  assert.equal(app.directorPlan.draftViewMode, "read");
});

test("小屏响应规范：顶栏更多菜单/策划单抽屉入口与成稿吸底送拍条协同同步", async () => {
  const html = await fs.readFile(new URL("../public/index.html", import.meta.url), "utf8");
  for (const id of [
    "directorAgentModal",
    "directorPlanMobileSheetBtn",
    "directorPlanMobileSheetLabel",
    "directorPlanMoreWrap",
    "directorPlanMoreBtn",
    "directorPlanMoreMenu",
    "directorPlanSheetBackdrop"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`, "u"), `index.html 缺少小屏挂载点 #${id}`);
  }

  assert.deepEqual(
    summarizeDirectorPlanSheetTrigger({ planState: { confirmed: [], openTopics: [] }, draft: null }),
    { label: "策划单 0/3", tone: "idle", hasDraft: false }
  );
  assert.deepEqual(
    summarizeDirectorPlanSheetTrigger({
      planState: { confirmed: [{ id: "c1" }, { id: "c2" }], openTopics: ["节奏", "反转"] },
      draft: null
    }),
    { label: "策划单 2/4", tone: "progress", hasDraft: false }
  );
  assert.deepEqual(
    summarizeDirectorPlanSheetTrigger({
      planState: { confirmed: [{ id: "c1" }], openTopics: [] },
      draft: { title: "已有成稿", storyText: "正文" }
    }),
    { label: "查看成稿", tone: "ready", hasDraft: true }
  );

  const stub = stubFetch({
    "/api/director-agent/plan/draft": () => ({
      ok: true,
      result: {
        draft: {
          title: "阳台绷带奇案",
          storyText: "第 1 场 内 阳台 0-10秒\n刃站在晾衣架前皱眉。\n银狼：「别看了，我真没拿。」",
          estimatedSeconds: 45,
          dialogueLines: [{ speaker: "银狼", line: "别看了，我真没拿。" }],
          aiFilledDetails: ["补齐阳台阳光细节"],
          notes: [],
          suggestedFixedCharacter: "刃（冷面剑客）",
          suggestedVertical: "星铁反差轻喜剧",
          finalReview: {
            summary: "五维检查全部通过",
            revisedCount: 0,
            auditItems: [
              { dimension: "人设与口癖", status: "passed", finding: "", action: "" },
              { dimension: "空间防穿帮", status: "passed", finding: "", action: "" }
            ]
          }
        }
      },
      usage: { calls: 1, promptTokens: 100, completionTokens: 120, totalTokens: 220 }
    })
  });
  const app = await loadAppUi({ fetch: stub.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-mobile-ui", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "刃（冷面剑客）";
  app.elements.vertical.value = "星铁反差轻喜剧";
  app.directorPlan.adoptTopicToPlan({
    title: "阳台绷带奇案",
    tagline: "白绷带莫名失踪，刃顺藤摸瓜找到银狼",
    openingHook: "晾衣架空了",
    coreConflict: "审问嫌疑人",
    endingTwist: "银狼拿掌机换绷带",
    cast: ["刃", "银狼"],
    estimatedSeconds: 45,
    narrativeMode: "dramatic"
  });

  // 规划态未进成稿，modal 不带 is-in-draft，策划单胶囊显示已拍板进度
  app.renderDirectorPlan();
  assert.equal(app.elements.directorAgentModal.classList.contains("is-in-draft"), false);
  assert.match(app.elements.directorPlanMobileSheetLabel.textContent, /^策划单 \d+\/\d+$/u);

  // 生成成稿进入成稿审阅态：modal 标上 is-in-draft，渲染吸底条、SLATE 抽屉与纸张内紧凑工具
  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  assert.equal(app.elements.directorAgentModal.classList.contains("is-in-draft"), true);
  const draftHtml = app.elements.directorPlanDraftView.innerHTML;
  assert.match(draftHtml, /dp-draft-sticky-bar/u);
  assert.match(draftHtml, /data-dp-toggle-draft-sheet/u);
  assert.match(draftHtml, /排雷 0\/2 · 台词 1/u);
  assert.match(draftHtml, /dp-sticky-cta" data-dp-adopt="start"/u);
  assert.match(draftHtml, /data-dp-close-draft-sheet/u);
  assert.match(draftHtml, /dp-paper-mobile-tools/u);

  // 切回规划态：is-in-draft 移除，策划单入口切为「查看成稿」
  app.directorPlan.setViewMode("plan");
  app.renderDirectorPlan();
  assert.equal(app.elements.directorAgentModal.classList.contains("is-in-draft"), false);
  assert.equal(app.elements.directorPlanMobileSheetLabel.textContent, "查看成稿");
});

test("新版导演终审卡片：展示本篇戏眼、最值得记住的画面、逐拍导演加戏与精简腾空间，并支持一键跳改动对比", async () => {
  const initialStory = "**1　内　客厅　夜　（0–20 秒）**\n\n哥伦比娅盯着蛋糕，冒出虚线几何气泡。\n\n> 哥伦比娅：嗯。";
  const polishedStory = "**1　内　客厅　夜　（0–20 秒）**\n\n哥伦比娅黑瞳里三个小白点微微高频颤动，嘴角挂着透明口水，耳边回响起叮嘱猛地急刹，随后脑袋亮起暖黄小电灯泡开心坐稳木椅挪过去。\n\n> 哥伦比娅：嗯。";
  const network = stubFetch({
    "/api/director-agent/plan/draft": () => ({
      ok: true,
      result: {
        draft: {
          title: "哥伦比娅：不许下椅子，那就带着椅子吧",
          storyText: polishedStory,
          estimatedSeconds: 74,
          suggestedFixedCharacter: "",
          suggestedVertical: "",
          dialogueLines: [{ speaker: "哥伦比娅", line: "嗯。" }],
          aiFilledDetails: [],
          notes: [],
          initialDraft: {
            title: "哥伦比娅：不许下椅子，那就带着椅子吧",
            storyText: initialStory,
            estimatedSeconds: 85,
            suggestedFixedCharacter: "",
            suggestedVertical: "",
            dialogueLines: [{ speaker: "哥伦比娅", line: "嗯。" }],
            aiFilledDetails: [],
            notes: []
          },
          finalReview: {
            reviewVersion: 2,
            reviewOutcome: "revised",
            storySoul: {
              coreIntent: "哥伦比娅嘴馋草莓蛋糕，却把不许离开椅子的禁令按字面死守到荒谬。",
              signatureMoment: "满嘴奶油端正坐好，轻拍屁股下椅面证明自己一步没下来。"
            },
            creativeEdits: [
              {
                beatLabel: "第 1 场 · 渴望到歪理灵机一动",
                beforeAnchor: "哥伦比娅盯着蛋糕，冒出虚线几何气泡。",
                diagnosis: "直接端出几何答案示意图，跳过了生理馋相与规矩急刹。",
                upgradePlan: "先演黑瞳三白点微颤与口水，再遇禁令回响急刹，最后亮灯泡转喜。",
                expectedEffect: "让观众亲眼看见她怎么一步步想出这个坏主意。"
              }
            ],
            cuts: [
              {
                target: "第 3 场厨房念统计数据平行切镜",
                reason: "打断挪椅偷吃主线张力，砍掉后给核心微演出留足呼吸。"
              }
            ],
            summary: "围绕一本正经钻空子戏眼升级渴望转念微动作，并删减厨房无关过场",
            revisedCount: 2,
            auditItems: [
              { dimension: "首尾闭环与连续性", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "外貌、物理设定与 OOC 红线", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "去硬塞老梗与强行道具", status: "passed", finding: "通过", action: "无须修改" },
              { dimension: "黄金开场与收尾节奏", status: "revised", finding: "中段厨房切镜分散戏眼", action: "删减厨房过场" },
              { dimension: "精简台词与视听翻译", status: "revised", finding: "开场虚线示意图太干瘪", action: "升级渴望急刹转念表演" }
            ]
          }
        }
      },
      usage: { calls: 2, promptTokens: 120, completionTokens: 180, totalTokens: 300 }
    })
  });

  const app = await loadAppUi({ fetch: network.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-director-soul", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "哥伦比娅，少女";
  app.elements.vertical.value = "原神日常轻喜剧";
  app.directorPlan.adoptTopicToPlan({
    title: "哥伦比娅：不许下椅子，那就带着椅子吧",
    tagline: "死守不离开椅子的字面规矩挪椅吃蛋糕",
    openingHook: "叮嘱不许下椅",
    coreConflict: "连人带椅挪过去",
    endingTwist: "拍椅面证明没下来",
    cast: ["哥伦比娅", "菈乌玛"],
    estimatedSeconds: 75,
    narrativeMode: "dramatic"
  });

  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  const html = app.elements.directorPlanDraftView.innerHTML;
  assert.match(html, /导演终审 · 戏眼与画面升维/u);
  assert.match(html, /已精修 2 处/u);
  assert.match(html, /本篇主要想表现什么/u);
  assert.match(html, /最值得记住的一帧画面/u);
  assert.match(html, /导演加戏：/u);
  assert.match(html, /精简腾空间 · 第 3 场厨房念统计数据平行切镜/u);
  assert.match(html, /底线防穿帮复核（3\/5 项通过 · 修正 2 项）/u);
});

test("UI 同卡共创保护：已采用卡片改显「继续共创 / 按最新策划出稿」，再点出稿直传最新共创策划单", async () => {
  const draftBodies = [];
  const turnBodies = [];
  const network = stubFetch({
    "/api/director-agent/plan/sessions": () => ({
      ok: true,
      session: { id: "plan-same-topic-guard", series: "星铁" }
    }),
    "/api/director-agent/plan/turn": (body) => {
      turnBodies.push(body);
      return {
        ok: true,
        result: {
          planTurn: {
            reply: "切换新方向开聊",
            planPatch: {},
            planState: body.planState,
            questions: []
          }
        },
        usage: { calls: 1, promptTokens: 20, completionTokens: 20, totalTokens: 40 }
      };
    },
    "/api/director-agent/plan/draft": (body) => {
      draftBodies.push(body);
      return {
        ok: true,
        result: {
          draft: {
            title: body.planState?.workingTitle || "出稿标题",
            storyText: "**1　内　餐厅　日　（0–20 秒）**\n银狼跟芝麻酥拔河抢盘子。\n> 银狼：松爪！",
            estimatedSeconds: 75,
            suggestedFixedCharacter: "",
            suggestedVertical: "",
            dialogueLines: [{ speaker: "银狼", line: "松爪！" }],
            aiFilledDetails: [],
            notes: []
          }
        },
        usage: { calls: 1, promptTokens: 40, completionTokens: 60, totalTokens: 100 }
      };
    }
  });
  const app = await loadAppUi({ fetch: network.fetch, confirm: () => true });
  app.browserWorkspaceForTest.adopt({ id: "ws-same-topic-guard", generation: 1 });
  app.setSourceLoadingForTest(false);
  app.setDirectorAgentStartedForTest(true);
  app.elements.fixedCharacter.value = "银狼，星核猎手黑客少女";
  app.elements.vertical.value = "星铁日常轻喜剧";

  app.directorPlan.beginTopics({ count: 2 });
  const topicMsg = app.directorPlan.finishTopics({
    topics: [
      {
        id: "T1",
        title: "刃：别碰我的猫粮",
        tagline: "另一张未选中卡",
        openingHook: "开场A",
        coreConflict: "冲突A",
        escalationSecond: "升级A",
        endingTwist: "结尾A",
        cast: ["刃", "星"],
        estimatedSeconds: 75,
        narrativeMode: "dramatic"
      },
      {
        id: "T2",
        title: "银狼：最后一卷蛋糕",
        tagline: "初始卡片文案",
        openingHook: "两人死盯蛋糕",
        coreConflict: "流萤想切一半",
        escalationSecond: "原始扎空盘",
        endingTwist: "原始 O_O 收尾",
        cast: ["银狼", "星", "芝麻酥"],
        estimatedSeconds: 80,
        narrativeMode: "dramatic"
      }
    ]
  });

  // 选中 T2 进入共创后，再写入共创后的新节拍
  app.directorPlan.prepareTopicPick(topicMsg.id, "T2", { autoDraft: false });
  app.directorPlan.beginTurn({ freeText: "改成跟铅块猫爪拔河" });
  app.directorPlan.finishTurn({
    planTurn: {
      reply: "已更新拔河中段",
      planState: {
        ...app.directorPlan.planState,
        beatPreview: [
          { order: 1, label: "起手", summary: "盯蛋糕", status: "confirmed", approxSeconds: 20 },
          { order: 2, label: "拔河", summary: "银狼跟铅块猫爪拔河撬不动盘子", status: "confirmed", approxSeconds: 30 },
          { order: 3, label: "回扣", summary: "猫松爪银狼翻倒被星补刀旧规矩", status: "confirmed", approxSeconds: 25 }
        ]
      },
      questions: []
    }
  });
  app.renderDirectorPlan();

  // 检查 UI 按钮文案（T2 为已采用卡，T1 为未采用卡）
  const html = app.elements.directorPlanMessages.innerHTML;
  assert.match(html, /data-dp-pick-topic-plan="[^"]+:T2"[^>]*>继续共创<\/button>/u);
  assert.match(html, /data-dp-pick-topic-draft="[^"]+:T2"[^>]*>按最新策划出稿 →<\/button>/u);
  assert.match(html, /data-dp-pick-topic-plan="[^"]+:T1"[^>]*>选这个，接着细聊<\/button>/u);

  // 1. 再次点同一张卡 T2「继续共创」：不应发重复 turn，也不应重置已共创节拍
  await app.pickDirectorPlanTopic(topicMsg.id, "T2", { autoDraft: false });
  assert.equal(turnBodies.length, 0, "Clicking continue on same adopted topic should not resend opening turn");
  assert.ok(app.directorPlan.planState.beatPreview.some((b) => b.summary.includes("铅块猫爪拔河")));

  // 2. 再次点同一张卡 T2「按最新策划出稿」：走真实 pickDirectorPlanTopic，直传最新共创策划单而非退回初始卡
  await app.pickDirectorPlanTopic(topicMsg.id, "T2", { autoDraft: true });
  assert.equal(draftBodies.length, 1);
  assert.ok(
    draftBodies[0].planState.beatPreview.some((b) => b.summary.includes("铅块猫爪拔河")),
    `draft payload must keep co-created tug-of-war beat instead of resetting to T2: ${JSON.stringify(draftBodies[0].planState.beatPreview)}`
  );

  // 3. 切到另一张卡 T1：才真正切题并重开共创 turn
  app.directorPlan.setViewMode("plan");
  await app.pickDirectorPlanTopic(topicMsg.id, "T1", { autoDraft: false });
  assert.equal(turnBodies.length, 1, "Switching to another topic card should trigger a new turn");
  assert.equal(app.directorPlan.adoptedTopicRef?.topicId, "T1");
  assert.equal(app.directorPlan.planState.workingTitle, "刃：别碰我的猫粮");
});
