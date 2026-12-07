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
