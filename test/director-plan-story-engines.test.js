import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DirectorPlanLibrary, normalizeLibraryControl } from "../src/director-plan-library.js";
import {
  DIRECTOR_PLAN_ENGINE_EXTRACT_MARKER,
  buildStoryEnginesTopicsSection,
  mockDirectorPlanEngineExtract,
  normalizeStoryEngineRecord
} from "../src/director-plan-story-engines.js";
import { WorkflowService } from "../src/workflow.js";

async function setupLibrary(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "director-plan-engines-"));
  const file = path.join(dir, "library.sqlite");
  const stores = [];
  function open() {
    const store = new DirectorPlanLibrary(file, "test-secret");
    stores.push(store);
    return store;
  }
  t.after(async () => {
    for (const store of stores) store.database?.close();
    await rm(dir, { recursive: true, force: true });
  });
  return open;
}

test("故事引擎库 CRUD、停用/恢复、跨系列独立轮换与 topicsContext 注入", async (t) => {
  const open = await setupLibrary(t);
  const lib = open();

  // 写入 2 张自定义引擎卡
  const savedA = lib.saveStoryEngine({
    engineName: "敷衍甩手反被夺爱",
    category: "关系博弈",
    coreHumanMisalignment: "A敷衍甩手C，B无心给出顶配体验，C偏心倒戈让A吃醋破防。",
    roleSlotTraits: {
      A: "爱偷懒但极在意专属地位的负责人",
      B: "温和靠谱无心竞争的接手者",
      C: "谁体验好就贴谁的被照料对象"
    },
    infoGapPattern: "观众知情，A直到撞见才情绪逆转。",
    rhythmBudget: { idealScenes: "4场", maxDialogueLines: "14句", pacingKey: "2秒静音定格" },
    antiCopyGuard: {
      bannedDomains: ["带娃托管", "网咖偷玩"],
      bannedEventMechanics: ["外貌雷同认错人"],
      bannedSurfaceWords: ["垃圾桶", "两个小姨"]
    },
    sourceTitle: "示例参考片A"
  }).engine;
  const savedB = lib.saveStoryEngine({
    engineName: "心软违心招致善意加倍",
    category: "善意反噬",
    coreHumanMisalignment: "B误把劣质品当好物送A，A心软违心夸赞结果喜提加倍奉上。",
    roleSlotTraits: { A: "嘴硬心软受赠者", B: "真诚直球分享者", C: "同源异质物品X" },
    infoGapPattern: "A与观众知情，B以为真的很好。",
    antiCopyGuard: { bannedDomains: ["采摘水果"], bannedEventMechanics: [], bannedSurfaceWords: ["苹果"] }
  }).engine;

  assert.ok(savedA.id && savedB.id);
  const listA = lib.storyEngines("星铁");
  assert.ok(listA.some((e) => e.id === savedA.id && e.useCount === 0));
  assert.ok(listA.some((e) => e.id === savedB.id && e.useCount === 0));

  // 记录系列「星铁」使用过 savedA，不影响系列「原神」的 useCount
  assert.equal(lib.recordStoryEngineUse("星铁", [{ engineId: savedA.id, episodeTitle: "二舅敷衍丢球" }]), 1);
  const starList = lib.storyEngines("星铁");
  const genshinList = lib.storyEngines("原神");
  assert.equal(starList.find((e) => e.id === savedA.id).useCount, 1);
  assert.equal(genshinList.find((e) => e.id === savedA.id).useCount, 0);

  // 停用后不再出现在默认列表与 topicsContext
  lib.setStoryEngineStatus({ id: savedB.id, status: "archived" });
  assert.equal(lib.storyEngines("星铁").some((e) => e.id === savedB.id), false);
  assert.equal(lib.storyEngines("星铁", { includeArchived: true }).some((e) => e.id === savedB.id && e.status === "archived"), true);

  // 重新打开持久化核对 + topicsContext 注入（因已有 36 张 useCount=0 的内置种子，刚用过 1 次的 savedA 会被轮换排到后面！）
  const reopened = open();
  const ctx = reopened.topicsContext("星铁", { count: 4 });
  assert.equal(ctx.storyEngines.length, 8);
  assert.equal(ctx.storyEngines.some((e) => e.id === savedB.id), false, "已停用引擎不得进入候选");
  assert.equal(ctx.storyEngines.some((e) => e.id === savedA.id), false, "存在足够多未用引擎时，刚用过的引擎应让位轮换");
  assert.ok(ctx.prompt.includes("## 可选故事引擎库"));
  assert.ok(!ctx.prompt.includes("antiCopyGuard"), "选题注入不再附带预防性 antiCopyGuard 黑名单");
  assert.ok(!ctx.prompt.includes("bannedSurfaceWords"), "选题注入不再附带禁用表层词清单");

  // disableStoryEngines=true 时完全跳过
  const control = normalizeLibraryControl({ disableStoryEngines: true });
  assert.equal(control.disableStoryEngines, true);
  const ctxOff = reopened.topicsContext("星铁", { disableStoryEngines: true });
  assert.deepEqual(ctxOff.storyEngines, []);
  assert.equal(ctxOff.prompt.includes("## 可选脱皮故事引擎库"), false);

  // 删除引擎不会在重启后死灰复燃；调用 restoreSeedStoryEngines 可补回被删的内置种子
  reopened.deleteStoryEngine({ id: savedA.id });
  const seedToDelete = reopened.storyEngines("星铁").find((e) => e.isSeed);
  assert.ok(seedToDelete);
  reopened.deleteStoryEngine({ id: seedToDelete.id });
  const reopened2 = open();
  assert.equal(reopened2.storyEngines("星铁", { includeArchived: true }).some((e) => e.id === savedA.id), false);
  assert.equal(reopened2.storyEngines("星铁", { includeArchived: true }).some((e) => e.id === seedToDelete.id), false);
  const restored = reopened2.restoreSeedStoryEngines();
  assert.equal(restored.restored, 1);
  assert.equal(reopened2.storyEngines("星铁").some((e) => e.id === seedToDelete.id), true);
});

test("WorkflowService：从参考视频提炼故事引擎 + 无参考刷选题记录引擎使用", async (t) => {
  const open = await setupLibrary(t);
  const lib = open();
  // 清空内置种子，确保只剩这一张待测自定义引擎，100% 确定性命中
  for (const seed of lib.storyEngines("星铁", { includeArchived: true })) {
    lib.deleteStoryEngine({ id: seed.id });
  }
  const eng = lib.saveStoryEngine({
    engineName: "深情服软却成垫脚石",
    category: "信息差误会",
    coreHumanMisalignment: "A控诉说重话后心虚服软，B靠近只是为了拿走A手边小物件。",
    roleSlotTraits: { A: "爱念叨又易心虚", B: "单线程专注行动派", C: "无" },
    infoGapPattern: "情绪投入度错位",
    antiCopyGuard: { bannedDomains: ["书房喝下午茶"], bannedEventMechanics: [], bannedSurfaceWords: ["柠檬水"] }
  }).engine;

  const captured = [];
  let nextResponse;
  const workflow = new WorkflowService({
    clients: {
      Gemini: {
        async requestCompletion(req) {
          captured.push(req);
          return { content: JSON.stringify(nextResponse), finishReason: "stop" };
        }
      }
    },
    stageDefaults: {
      storyPlanner: { provider: "Gemini", model: "gemini-4-neon", maxCompletionTokens: 32768 }
    },
    directorPlanLibrary: lib
  });

  // 1. 提炼故事引擎
  nextResponse = mockDirectorPlanEngineExtract({ sourceTitle: "示例片.mp4" });
  delete nextResponse.sourceTitle;
  delete nextResponse.status;
  const extracted = await workflow.extractDirectorPlanStoryEngine({
    sourceTitle: "示例片.mp4",
    sourceText: "甲把东西随便一放去玩，乙顺手照顾得更好，甲回来吃醋。"
  });
  assert.ok(captured[0].prompt.includes(DIRECTOR_PLAN_ENGINE_EXTRACT_MARKER));
  assert.equal(extracted.engine.engineName, "敷衍甩手反被夺爱");
  assert.equal(extracted.engine.sourceTitle, "示例片.mp4");

  // 2. 无参考刷选题：注入引擎、透传 engineId/engineName 并自动记入 useCount
  nextResponse = {
    topics: [
      {
        id: "T1",
        title: "银狼骂完娃心虚放软话，星宝靠近只为顺走布丁",
        tagline: "银狼以为把娃骂哭刚心虚服软，星宝凑过来只是顺走布丁。",
        openingHook: "银狼在沙发缝翻出歪掉卡带数落星宝。",
        coreConflict: "星宝扁嘴慢慢走近，银狼心虚放软语气哄。",
        escalationSecond: "星宝踮脚端走牛奶布丁奶声说「小姨，你讲」。",
        endingTwist: "卡芙卡端咖啡探头，银狼尬笑认领。",
        cast: ["银狼", "星宝", "卡芙卡"],
        estimatedSeconds: 75,
        narrativeMode: "dramatic",
        engineId: eng.id,
        engineName: "随便写错的名称会被对齐"
      },
      {
        id: "T2",
        title: "午后阳台的安静小憩",
        tagline: "轻松治愈的日常小片段。",
        openingHook: "午后暖阳洒在阳台上，流萤轻轻盖好毛毯。",
        coreConflict: "星宝踮脚递来一颗草莓糖。",
        escalationSecond: "芝麻酥慢悠悠翻身晒肚皮。",
        endingTwist: "全员安安静静享受午后茶香。",
        cast: ["流萤", "星宝", "芝麻酥"],
        estimatedSeconds: 70,
        narrativeMode: "slice_of_life",
        engineId: "",
        engineName: ""
      }
    ]
  };
  const topicsRes = await workflow.createDirectorPlanTopics({
    series: "星铁",
    count: 2,
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" }
  });
  assert.equal(topicsRes.topics[0].engineId, eng.id);
  assert.equal(topicsRes.topics[0].engineName, eng.engineName);
  assert.equal(topicsRes.topics[1].engineId, undefined);
  assert.equal(lib.storyEngines("星铁").find((e) => e.id === eng.id).useCount, 1);

  // 3. 辅助校验：选题注入剥离预防性 antiCopyGuard，仅保留正向引擎结构
  const section = buildStoryEnginesTopicsSection([normalizeStoryEngineRecord(eng)]);
  assert.ok(section.includes("coreHumanMisalignment"));
  assert.ok(!section.includes("antiCopyGuard"));
  assert.ok(!section.includes("bannedDomains"));
});

test("V7 故事引擎裁剪与场数契约规范化：对齐 3–5 场红线、明示剔除角色名后的避开旧领域、去除原片动作 pacingKey", async () => {
  const {
    normalizeEngineIdealScenes,
    sanitizeEngineAvoidDomains,
    buildV7StoryEnginesSection,
    buildV7SelectedEngineContext
  } = await import("../src/director-plan-story-engines.js");

  assert.equal(normalizeEngineIdealScenes("1-2场"), "3场");
  assert.equal(normalizeEngineIdealScenes("2-3场"), "3场");
  assert.equal(normalizeEngineIdealScenes("3-4场"), "3-4场");
  assert.equal(normalizeEngineIdealScenes("4-6场"), "4-5场");
  assert.equal(normalizeEngineIdealScenes("5-6场"), "4-5场");

  const sampleEngine = {
    id: "seed-engine-11",
    engineName: "护短滤镜硬刚客观铁证",
    category: "嘴硬打脸",
    coreHumanMisalignment: "角色A对着客观铁证强行护短",
    roleSlotTraits: { A: "嘴硬护短家长", B: "毒舌拆台搭档", C: "天真补刀幼崽" },
    infoGapPattern: "真相在眼前但A死不承认",
    rhythmBudget: {
      idealScenes: "2-3场",
      maxDialogueLines: "10-16句",
      pacingKey: "搬离目标物X的过程可加入一次脱力滑落的二次打击"
    },
    antiCopyGuard: {
      bannedDomains: ["居家宠物称重", "电子台秤量体重", "刃的卧室"],
      bannedEventMechanics: ["抬起宠物时脱力手滑二次砸扁受害者"],
      bannedSurfaceWords: ["刃", "银狼", "200斤"]
    }
  };

  const domains = sanitizeEngineAvoidDomains(sampleEngine, { characterNames: ["刃", "银狼", "星"] });
  assert.deepEqual(domains, ["居家宠物称重", "电子台秤量体重"]);

  const v7Section = buildV7StoryEnginesSection([sampleEngine], { count: 2, characterNames: ["刃", "银狼", "星"] });
  assert.match(v7Section, /候选故事引擎库/u);
  assert.match(v7Section, /"idealScenes":"3场"/u);
  assert.match(v7Section, /居家宠物称重/u);
  assert.doesNotMatch(v7Section, /脱力滑落的二次打击/u, "Must strip narrow source-episode pacingKey action hints");
  assert.doesNotMatch(v7Section, /bannedEventMechanics|roleSlotTraits/u);

  const selectedCtx = buildV7SelectedEngineContext(sampleEngine, { characterNames: ["刃", "银狼", "星"] });
  assert.match(selectedCtx, /当前延续的故事引擎/u);
  assert.match(selectedCtx, /护短滤镜硬刚客观铁证/u);
  assert.match(selectedCtx, /避开旧题材领域：居家宠物称重 \/ 电子台秤量体重/u);
});

test("清空故事引擎堆叠补丁后恢复 6 套对话喜剧机关与 4.0 分镜防拖沓收尾指引", async () => {
  const { PURE_COMEDY_STANDARD, COMEDY_PLOT_ENGINES } = await import("../src/director-plan-comedy-engines.js");
  const { directorPlanTurnPrompt, directorPlanTopicsPrompt, directorPlanDraftPrompt, directorPlanDraftPolishPrompt } = await import("../src/director-plan-prompts.js");
  const { buildStyleBibleDirectingGuide } = await import("../src/director-plan-style-bibles.js");

  assert.equal(COMEDY_PLOT_ENGINES.length, 6);
  assert.doesNotMatch(PURE_COMEDY_STANDARD, /温水教育片收尾/u);

  const turnPrompt = directorPlanTurnPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { confirmed: [], delegated: [], openingPremises: [], lockedDialogue: [], openTopics: [], beatPreview: [] },
    history: [],
    userInput: { freeText: "来个轻喜剧" }
  });
  assert.match(turnPrompt, /暗箱假成功与延迟揭底/u);
  assert.match(turnPrompt, /单线程直球与字面卡 Bug/u);
  assert.match(turnPrompt, /节奏加速器/u);
  assert.match(turnPrompt, /45–75 秒短片优先聚焦 2–3 位核心人物/u);

  const topicsPrompt = directorPlanTopicsPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    hasStoryEngines: true
  });
  assert.doesNotMatch(topicsPrompt, /反藏底|温水妥协|严禁「藏底式寻物/u);

  const draftPrompt = directorPlanDraftPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] }
  });
  assert.doesNotMatch(draftPrompt, /喜剧血肉与笑点密度硬标尺|反藏底铁律/u);

  const polishPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    initialDraft: { title: "测试", storyText: "**1 内 餐厅 日 （0-10 秒）**\n\n星抬头。", estimatedSeconds: 50, dialogueLines: [] }
  });
  assert.doesNotMatch(polishPrompt, /第一碰撞者|温水妥协收尾|警惕「反差过头变恶意」/u);
  assert.match(polishPrompt, /Cold Open/u);
  assert.match(polishPrompt, /压缩冗余台词（约 20%–30%/u);

  const guide = buildStyleBibleDirectingGuide({ presetId: "comedy-contrast-45ep", title: "45 集高反差轻喜剧圣经（盲评 9.1 分）" });
  assert.match(guide.storyboardGuide, /最后 1 条 6–10 秒片段内干脆切黑/u);
  assert.match(guide.shotPromptGuide, /绝不演成慢悠悠闭眼轻叹/u);
});

test("Q 版个性表情、开心飘花氛围与萌系动作人声在剧本、风格圣经、4.0 分镜与单镜终审全链路保留", async () => {
  const { directorPlanDraftPrompt, directorPlanDraftPolishPrompt } = await import("../src/director-plan-prompts.js");
  const { buildStyleBibleDirectingGuide } = await import("../src/director-plan-style-bibles.js");
  const { storyboardPrompt, shotPrompt, shotPromptFinalReviewPrompt } = await import("../src/storyboard-prompts.js");

  const draftPrompt = directorPlanDraftPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] }
  });
  assert.match(draftPrompt, /O_O/u);
  assert.match(draftPrompt, /粉红小花/u);
  assert.match(draftPrompt, /嘿咻嘿咻/u);

  const polishPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    initialDraft: { title: "测试", storyText: "**1 内 餐厅 日 （0-10 秒）**\n\n星抬头。", estimatedSeconds: 50, dialogueLines: [] }
  });
  assert.match(polishPrompt, /O_O/u);
  assert.match(polishPrompt, /背景飘花\/星光/u);
  assert.match(polishPrompt, /嘿咻嘿咻/u);

  const guide = buildStyleBibleDirectingGuide({ presetId: "comedy-contrast-45ep", title: "45 集高反差轻喜剧圣经（盲评 9.1 分）" });
  assert.match(guide.storyboardGuide, /粉红小花/u);
  assert.match(guide.storyboardGuide, /O_O/u);
  assert.match(guide.storyboardGuide, /嘿咻嘿咻/u);
  assert.match(guide.shotPromptGuide, /粉红小花/u);
  assert.match(guide.shotPromptGuide, /O_O/u);
  assert.match(guide.shotPromptGuide, /嘿咻嘿咻/u);

  const design = storyboardPrompt({ durationWindow: { min: 45, max: 60 }, targetDurationSeconds: 52, targetAspectRatio: "16:9", fullStory: {} });
  assert.match(design, /O_O 空心白圈眼/u);
  assert.match(design, /柔和漂浮的粉红小花、暖金星光/u);
  assert.match(design, /轻快嘿咻嘿咻/u);
  assert.match(design, /禁止在人物身后硬叠漫画冲击放射线、速度线、集中线/u);

  for (const provider of ["Seedance", "MiniMax", "Veo"]) {
    const sp = shotPrompt({ durationWindow: { min: 45, max: 60 }, targetDurationSeconds: 52, targetAspectRatio: "16:9", target: { provider } });
    assert.match(sp, /轻快嘿咻嘿咻/u, provider);
    if (provider !== "MiniMax") {
      assert.match(sp, /O_O 空白圆圈眼/u, provider);
      assert.match(sp, /柔和漂浮的粉红小花/u, provider);
    }
  }

  const review = shotPromptFinalReviewPrompt({ shot: { shotId: "A01", beats: [] }, target: { provider: "Seedance" } }, "测试草稿");
  assert.match(review, /O_O 空白圆圈眼.*粉红小花/u);
  assert.match(review, /轻快嘿咻嘿咻/u);
});

test("按原文拆场贴合节奏、分镜审阅/修订与单镜瞬发喜剧反应防慢动作", async () => {
  const { findStyleBiblePreset, buildStyleBibleDirectingGuide } = await import("../src/director-plan-style-bibles.js");
  const { storySceneScriptPrompt } = await import("../src/story-entry-prompts.js");
  const { storyboardPrompt, shotPrompt, shotPromptFinalReviewPrompt } = await import("../src/storyboard-prompts.js");
  const { storyboardReviewPrompt } = await import("../src/storyboard-review.js");
  const { storyboardRevisionPrompt } = await import("../src/storyboard-revision-prompt.js");

  const preset = findStyleBiblePreset("comedy-contrast-45ep");
  assert.match(preset.content, /45–120 秒/u);

  const sceneScriptPrompt = storySceneScriptPrompt({
    creatorProfile: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧", constraints: "" },
    visualGuardrails: { fixedCharacterBoundary: { characterName: "星", requiredTraits: [], allowedTraits: [], forbiddenTraits: [] }, dialogueRules: [] },
    storySource: {
      storyMode: "fullStoryText",
      storyText: "**1 内 餐厅 日 （0–12 秒）**\n\n星抱紧碗。",
      styleBible: { presetId: preset.id, title: preset.title, content: preset.content }
    }
  });
  assert.match(sceneScriptPrompt, /若原文场头已标有秒数范围/u);
  assert.match(sceneScriptPrompt, /当前剧本挂载了风格圣经/u);

  const styledDesign = storyboardPrompt({
    durationWindow: { min: 45, max: 60 },
    targetDurationSeconds: 52,
    targetAspectRatio: "16:9",
    fullStory: {},
    styleBible: { presetId: preset.id, title: preset.title, content: preset.content }
  });
  assert.match(styledDesign, /以 storyboardGuide 为准，不按慢日常番强行放慢/u);
  assert.match(styledDesign, /同一喜剧意图下的一气呵成短动作/u);

  const sbReview = storyboardReviewPrompt({
    input: { styleBible: { presetId: preset.id, title: preset.title, content: preset.content } },
    plan: {}
  });
  assert.match(sbReview, /柔和漂浮粉红小花与暖金星光/u);
  assert.match(sbReview, /结尾包袱被拆成两段慢动作拖长/u);

  const sbRevision = storyboardRevisionPrompt({
    input: { styleBible: { presetId: preset.id, title: preset.title, content: preset.content } },
    plan: {},
    items: [{ ref: "I1" }],
    keptContent: []
  });
  assert.match(sbRevision, /不把慢动作注水当成有效停留保住/u);

  const sp = shotPrompt({ durationWindow: { min: 45, max: 60 }, targetDurationSeconds: 52, targetAspectRatio: "16:9", target: { provider: "Seedance" } });
  assert.match(sp, /原地喜剧瞬发反应/u);
  assert.match(sp, /两颗极小的纯黑实心小圆点（无眼白与彩色虹膜）/u);
  const spWithChar = shotPrompt(
    { durationWindow: { min: 45, max: 60 }, targetDurationSeconds: 52, targetAspectRatio: "16:9", target: { provider: "Seedance" } },
    { referenceRoles: ["character"] }
  );
  assert.match(spWithChar, /绝不硬塞「明亮清晰的双眼」或「大眼睛」覆盖卡通变形眼/u);
  const spH3 = shotPrompt({ durationWindow: { min: 45, max: 60 }, targetDurationSeconds: 52, targetAspectRatio: "16:9", target: { provider: "MiniMax" } });
  assert.match(spH3, /two tiny solid black dot eyes with no whites or irises/u);
  const doctor = shotPromptFinalReviewPrompt({ shot: { shotId: "A01", beats: [] }, target: { provider: "Seedance" } }, "测试草稿");
  assert.match(doctor, /保留其干脆短拍，绝不强行匀秒拉慢/u);
  assert.match(doctor, /严禁用「明亮清晰的双眼」或「大眼睛」覆盖/u);
  assert.match(doctor, /立刻删去矛盾词并强制展开成纯视觉几何形态——豆豆眼写纯黑实心小圆点/u);
  assert.match(doctor, /彻底删改一切非物理的虚拟卡通\/喜剧\/综艺\/电子贴片音效（包括惊呆喜剧重音噔、气泡轻响啵、石化咔嚓/u);
  assert.doesNotMatch(doctor, /保留[^，。；\n]*惊呆喜剧重音噔|短促动漫戏剧拟音/u);
  assert.match(sp, /全员同步 O_O 拍必须对包括冷面主角在内的每一位角色逐一点名写出/u);
  assert.match(sp, /严禁写入任何非物理的虚拟卡通\/喜剧\/综艺\/电子贴片音效（如惊呆喜剧重音噔、气泡轻响啵、石化咔嚓/u);
  assert.doesNotMatch(sp, /保留[^，。；\n]*惊呆喜剧重音噔|短促动漫戏剧拟音/u);
  assert.match(spH3, /严禁生成任何非物理的虚拟卡通\/喜剧\/综艺\/电子贴片音效（如惊呆喜剧重音噔、气泡轻响啵、石化咔嚓/u);
  assert.doesNotMatch(spH3, /保留[^，。；\n]*惊呆喜剧重音噔|短促动漫戏剧拟音/u);
  const spGoogle = shotPrompt({ durationWindow: { min: 45, max: 60 }, targetDurationSeconds: 52, targetAspectRatio: "16:9", target: { provider: "Veo" } });
  assert.match(spGoogle, /严禁使用任何非物理的虚拟卡通\/喜剧\/综艺\/电子贴片音效（如惊呆喜剧重音噔、气泡轻响啵、石化咔嚓/u);
  assert.doesNotMatch(spGoogle, /保留[^，。；\n]*惊呆喜剧重音噔|短促动漫戏剧拟音/u);
  const guide = buildStyleBibleDirectingGuide({ presetId: preset.id, title: preset.title, content: preset.content });
  assert.match(styledDesign, /严禁给惊呆、O_O 变眼、脑补气泡或漫画符号硬配任何非物理的虚拟卡通\/喜剧\/综艺\/电子贴片音效/u);
  assert.doesNotMatch(styledDesign, /短促动漫戏剧拟音/u);
  assert.match(guide.storyboardGuide, /严禁给呆愣、惊呆、冒符号或冷场强配任何非物理的虚拟卡通\/喜剧\/综艺贴片音效/u);
  assert.match(guide.shotPromptGuide, /严禁写入任何非物理的虚拟卡通\/喜剧\/综艺贴片音效/u);
  assert.doesNotMatch(guide.storyboardGuide, /允许使用[^，。；\n]*惊呆喜剧重音/u);
  assert.doesNotMatch(guide.shotPromptGuide, /保留[^，。；\n]*惊呆喜剧重音/u);

  // 按需触发头顶云朵/虚线联想气泡，并与独立全屏闪回区分开
  const { DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, directorPlanDraftPolishPrompt } = await import("../src/director-plan-prompts.js");
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /按需用「头顶留白处浮现白色云朵\/虚线联想气泡/u);
  const polishPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic" },
    initialDraft: { title: "测试", storyText: "**1　内　客厅　日　（0–10 秒）**\n\n星抬头。" },
    styleBible: { presetId: preset.id, title: preset.title, content: preset.content }
  });
  assert.match(polishPrompt, /按需在头顶留白处浮现白色云朵\/虚线联想气泡/u);
  assert.match(styledDesign, /头顶留白充足处弹出白色云朵\/虚线联想气泡.*不强行切成全屏闪回/u);
  assert.match(sp, /头顶弹出云朵\/虚线联想气泡.*只让气泡内部带柔和暖白柔焦/u);
  assert.match(spH3, /头顶云朵\/虚线联想气泡.*仅气泡内部呈柔和暖白柔焦/u);
  assert.match(spGoogle, /头顶弹出云朵\/虚线联想气泡.*只让气泡内部带柔和暖白柔焦/u);
  assert.match(doctor, /绝不误把头顶联想气泡强改成全屏薄雾闪回/u);
});

test("局部改稿提示词区分范围锁死与单拍导演扩写，且反软收尾不压制中段温情萌点", async () => {
  const {
    DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT,
    directorPlanDraftPrompt,
    directorPlanDraftPolishPrompt
  } = await import("../src/director-plan-prompts.js");

  const existingDraft = {
    title: "深夜泡奶",
    storyText: "**1　内　厨房　夜　（0–18 秒）**\n\n银狼把温热的奶瓶塞回星怀里。\n\n> 银狼：行了，喝完赶紧回去睡觉",
    estimatedSeconds: 18,
    dialogueLines: [{ speaker: "银狼", line: "行了，喝完赶紧回去睡觉" }]
  };
  const instruction = "让她给银狼道谢，说谢谢小姨";

  const comedyDraftRev = directorPlanDraftPrompt({
    creatorContext: { fixedCharacter: "银狼，姐姐", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    existingDraft,
    revisionInstruction: instruction
  });
  assert.match(comedyDraftRev, /局部修改执行纪律：未涉及的场次与已成立台词保持稳定、不乱动别场/u);
  assert.match(comedyDraftRev, /严禁只做干巴巴的字面插句，必须把它当成完整一小拍来导/u);
  assert.match(comedyDraftRev, /严禁千篇一律只写飘小花.*暖金柔光晕.*飘小音符.*晃小脚丫.*蹭脸颊/u);

  const quietDraftRev = directorPlanDraftPrompt({
    creatorContext: { fixedCharacter: "银狼，姐姐", vertical: "写实温情短片", characterArtStyle: "水彩手绘" },
    planState: { narrativeMode: "slice_of_life", confirmed: [], openingPremises: [], lockedDialogue: [] },
    existingDraft,
    revisionInstruction: instruction
  });
  assert.match(quietDraftRev, /严禁只做干巴巴的字面插句，必须把它当成完整一小拍来导/u);
  assert.match(quietDraftRev, /近景微表情或停顿特写/u);
  assert.doesNotMatch(quietDraftRev, /飘小粉花|暖金柔光晕|弯月笑眼/u);

  const comedyPolishRev = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "银狼，姐姐", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    initialDraft: existingDraft,
    revisionInstruction: instruction
  });
  assert.match(DIRECTOR_PLAN_DRAFT_POLISH_SYSTEM_PROMPT, /此红线仅管全片最终结局，不压制中段自然需要或作者点名的温情\/萌系反差拍/u);
  assert.match(comedyPolishRev, /局部修改执行纪律：未涉及的场次与已成立台词保持稳定、不乱动别场/u);
  assert.match(comedyPolishRev, /严禁只做干巴巴的字面插句或一笔带过，必须把它当成完整一小拍来导/u);
  assert.match(comedyPolishRev, /严禁千篇一律只写飘小花.*暖金柔光晕.*抱紧心爱物件蹭脸颊/u);
  assert.match(comedyPolishRev, /仅拦截全片最终结局泄气，不压制中段剧情自然需要或作者点名的温情\/萌系反差拍/u);

  // 反例：无局部修改意见时，不注入局部修改执行纪律
  const polishWithoutRev = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "银狼，姐姐", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    initialDraft: existingDraft
  });
  assert.doesNotMatch(polishWithoutRev, /局部修改执行纪律/u);
  assert.match(polishWithoutRev, /开心、满足或幸福时刻严禁千篇一律只写飘小花.*暖金光晕.*抱紧物件蹭脸颊/u);
});
