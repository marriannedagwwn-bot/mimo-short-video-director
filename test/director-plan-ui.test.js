import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { loadAppUi } from "./helpers/app-ui-harness.js";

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
    "directorPlanPinnedMemes",
    "directorPlanLibraryCount",
    "directorPlanLibraryEdit",
    "directorPlanLibrarySkipAll",
    "directorPlanLibraryDrawer"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`, "u"), id);
  }

  const canvasJs = await fs.readFile(new URL("../public/storyboard-canvas.js", import.meta.url), "utf8");
  assert.doesNotMatch(canvasJs, /data-sc-agent/u);

  for (const file of [
    "director-plan-state.js",
    "director-plan-controller.js",
    "director-plan-ui.js",
    "director-plan-library-drawer.js",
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

  assert.equal(app.planLibraryUi.libraryControl, undefined);
  await app.sendDirectorPlanTurn({ freeText: "去买奶茶" });
  assert.equal("libraryControl" in network.requests[0].body, false);

  app.planLibraryUi.setDisableMemes(true);
  await app.sendDirectorPlanTurn({ freeText: "这次先不用梗" });
  assert.deepEqual(network.requests[1].body.libraryControl, { disableMemes: true });

  const pinned = app.planLibraryUi.togglePinnedMeme({ id: "meme-1", subject: "爻光摇茶" });
  assert.equal(pinned.ok, true);
  assert.equal(app.planLibraryUi.disableMemes, false);
  await app.requestDirectorPlanDraftNow({ draftFormat: "sceneScript" });
  assert.deepEqual(network.requests[2].body.libraryControl, { pinnedMemeIds: ["meme-1"] });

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

  const firstTopics = await app.requestDirectorPlanTopics({ direction: "校园日常", count: 2 });
  assert.equal(firstTopics.length, 2);
  assert.equal(network.requests[0].path, "/api/director-agent/plan/topics");
  assert.equal("libraryControl" in network.requests[0].body, false);
  assert.match(app.elements.directorPlanMessages.innerHTML, /小满：这次考试绝对不偏科/u);
  assert.match(app.elements.directorPlanMessages.innerHTML, /已按《45 集高反差轻喜剧圣经/u);

  const moreTopics = await app.requestDirectorPlanTopics({ more: true, count: 2 });
  assert.equal(moreTopics.length, 2);
  assert.deepEqual(network.requests[1].body.excludeTitles, ["小满：这次考试绝对不偏科", "小姨的秘制减肥水"]);

  const firstMsgId = app.directorPlan.messages.find((m) => Array.isArray(m.topics)).id;
  await app.pickDirectorPlanTopic(firstMsgId, "T1", { autoDraft: true });
  assert.equal(network.requests[2].path, "/api/director-agent/plan/draft");
  assert.equal(app.directorPlan.planState.workingTitle, topic1.title);
  assert.equal(app.directorPlan.draft.title, topic1.title);
  assert.match(app.elements.directorPlanDraftView.innerHTML, /已按圣经《45 集高反差轻喜剧圣经/u);
});
