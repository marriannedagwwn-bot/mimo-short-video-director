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
  assert.ok(ctx.prompt.includes("## 可选脱皮故事引擎库"));
  assert.ok(ctx.prompt.includes("人设适配优先、严禁 OOC"));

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

  // 3. 辅助校验
  assert.ok(buildStoryEnginesTopicsSection([normalizeStoryEngineRecord(eng)]).includes("antiCopyGuard"));
});

test("反温水喜剧红线与 4.0 分镜防拖沓收尾指引生效", async () => {
  const { PURE_COMEDY_STANDARD } = await import("../src/director-plan-comedy-engines.js");
  const { directorPlanTopicsPrompt, directorPlanDraftPolishPrompt } = await import("../src/director-plan-prompts.js");
  const { buildStyleBibleDirectingGuide } = await import("../src/director-plan-style-bibles.js");

  assert.match(PURE_COMEDY_STANDARD, /温水教育片收尾/u);
  assert.match(PURE_COMEDY_STANDARD, /45–60 秒/u);

  const topicsPrompt = directorPlanTopicsPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    hasStoryEngines: true
  });
  assert.match(topicsPrompt, /反温水妥协与反剧透红线/u);
  assert.match(topicsPrompt, /45–60 秒/u);

  const polishPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    initialDraft: { title: "测试", storyText: "**1 内 餐厅 日 （0-10 秒）**\n\n星抬头。", estimatedSeconds: 50, dialogueLines: [] }
  });
  assert.match(polishPrompt, /温水妥协收尾/u);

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

test("清理 80 秒锚点、按原文拆场贴合节奏、分镜审阅/修订与单镜瞬发喜剧反应防慢动作", async () => {
  const { directorPlanTurnPrompt, directorPlanDraftPrompt, directorPlanDraftPolishPrompt, directorPlanTopicsPrompt } = await import("../src/director-plan-prompts.js");
  const { findStyleBiblePreset } = await import("../src/director-plan-style-bibles.js");
  const { storySceneScriptPrompt } = await import("../src/story-entry-prompts.js");
  const { storyboardPrompt, shotPrompt, shotPromptFinalReviewPrompt } = await import("../src/storyboard-prompts.js");
  const { storyboardReviewPrompt } = await import("../src/storyboard-review.js");
  const { storyboardRevisionPrompt } = await import("../src/storyboard-revision-prompt.js");

  const turnPrompt = directorPlanTurnPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { confirmed: [], delegated: [], openingPremises: [], lockedDialogue: [], openTopics: [], beatPreview: [] },
    history: [],
    userInput: { freeText: "来个轻喜剧" }
  });
  assert.match(turnPrompt, /45–60 秒/u);
  assert.doesNotMatch(turnPrompt, /通常 70–100 秒最利落/u);

  const draftPrompt = directorPlanDraftPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] }
  });
  const polishPrompt = directorPlanDraftPolishPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" },
    planState: { narrativeMode: "dramatic", confirmed: [], openingPremises: [], lockedDialogue: [] },
    initialDraft: { title: "测试", storyText: "**1 内 餐厅 日 （0-10 秒）**\n\n星抬头。", estimatedSeconds: 50, dialogueLines: [] }
  });
  const topicsPrompt = directorPlanTopicsPrompt({
    creatorContext: { fixedCharacter: "星，幼崽", vertical: "日常轻喜剧" }
  });
  for (const p of [draftPrompt, polishPrompt, topicsPrompt]) {
    assert.match(p, /"estimatedSeconds": 55/u);
    assert.doesNotMatch(p, /"estimatedSeconds": 80/u);
  }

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
  assert.match(spWithChar, /绝不硬塞「明亮清晰的双眼」覆盖豆豆眼/u);
  const spH3 = shotPrompt({ durationWindow: { min: 45, max: 60 }, targetDurationSeconds: 52, targetAspectRatio: "16:9", target: { provider: "MiniMax" } });
  assert.match(spH3, /two tiny solid black dot eyes with no whites or irises/u);
  const doctor = shotPromptFinalReviewPrompt({ shot: { shotId: "A01", beats: [] }, target: { provider: "Seedance" } }, "测试草稿");
  assert.match(doctor, /保留其干脆短拍，绝不强行匀秒拉慢/u);
  assert.match(doctor, /严禁用「明亮清晰的双眼」覆盖/u);
  assert.match(doctor, /立刻删去矛盾词并改写为纯黑实心小圆点/u);
  assert.match(doctor, /气泡轻响啵、惊呆喜剧重音噔/u);

  // 喜剧血肉硬标尺与终审加辣检查（含反藏底与幼崽第一碰撞者）
  assert.match(draftPrompt, /喜剧血肉与笑点密度硬标尺/u);
  assert.match(draftPrompt, /反藏底铁律：前 3–8 秒荒诞直接拍脸 \+ 幼崽做第一碰撞者/u);
  assert.match(draftPrompt, /每 15–20 秒必有 1 个独立可见笑点/u);
  assert.match(draftPrompt, /严禁只在门缝闪 2 秒或把她藏到最后 5 秒当背景板/u);
  assert.match(polishPrompt, /严禁“无逻辑错就标 passed 放行平庸流水账”/u);
  assert.match(polishPrompt, /第一碰撞者/u);
  assert.match(topicsPrompt, /严禁「藏底式寻物\/审案\/猜真凶」骨架/u);
  assert.match(topicsPrompt, /前 10 秒内就必须炸出第一个带人物反差的笑点/u);
  assert.match(topicsPrompt, /第一碰撞者/u);
  assert.match(sp, /全员同步 O_O 拍必须对包括冷面主角在内的每一位角色逐一点名写出/u);
  assert.match(sp, /气泡轻响啵、惊呆喜剧重音噔/u);
});
