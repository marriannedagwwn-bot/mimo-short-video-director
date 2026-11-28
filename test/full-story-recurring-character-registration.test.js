import test from "node:test";
import assert from "node:assert/strict";
import { mockFullStory, mockNarrativeFullStory } from "../src/mock.js";
import { fullStoryPrompt } from "../src/prompts.js";
import { WorkflowService } from "../src/workflow.js";
import { fullStoryCharacterRegistryInput, mockFullStoryCharacterRegistry } from "../src/full-story-character-registry.js";
import {
  FULL_STORY_RECURRING_CHARACTER_MIN_SCENES,
  ensureOutputContract,
  OutputContractError
} from "../src/validation.js";

const context = Object.freeze({
  creatorProfile: { fixedCharacter: "小白子，q版狼耳少女", vertical: "治愈/温情/日常", constraints: "" },
  variant: { id: "V1", title: "测试变体" }
});

const story = () => mockFullStory(context);

function putInScenes(value, name, sceneIndexes) {
  sceneIndexes.forEach((index) => {
    const scene = value.sceneScript[index];
    if (!scene.characters.includes(name)) scene.characters.push(name);
  });
  return value;
}

function registrationReasons(value) {
  try {
    ensureOutputContract(value, "fullStory");
    return [];
  } catch (error) {
    if (!(error instanceof OutputContractError)) throw error;
    return error.details
      .filter((detail) => detail.code === "FULL_STORY_SCENE_CHARACTER_NOT_REGISTERED")
      .map((detail) => detail.reason);
  }
}

test("门槛是「出镜 ≥ 2 场」", () => {
  assert.equal(FULL_STORY_RECURRING_CHARACTER_MIN_SCENES, 2);
});

// 既有明确契约：一次性场次型配角允许不登记。给「放学孩童们」填 helpingAction 是荒谬的。
// 按 124 份历史 Full Story 标定，这个区分本来就在数据里：只出镜 1 场的角色 51% 未登记，
// 出镜 2 场以上未登记只占 4%–11%。
test("只出镜一场的临时配角不需要登记", () => {
  assert.deepEqual(registrationReasons(putInScenes(story(), "放学孩童们", [0])), []);
});

test("跨场复现的未登记角色明确失败，并报出他出镜了哪几场", () => {
  const reasons = registrationReasons(putInScenes(story(), "奶奶", [1, 2, 3]));
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /「奶奶」在 3 场里出镜/u);
  assert.match(reasons[0], /只出镜一场的临时配角不受此约束/u);
});

test("同一个角色只报一条，不是每场报一次", () => {
  assert.equal(registrationReasons(putInScenes(story(), "奶奶", [0, 1, 2, 3, 4])).length, 1);
});

test("登记进 helpers 之后通过", () => {
  const value = putInScenes(story(), "奶奶", [1, 2, 3]);
  value.characterBible.helpers.push({
    nameOrLabel: "奶奶",
    functionInStory: "一起劳作的邻居长辈",
    relationshipToProtagonist: "邻居长辈",
    helpingAction: "用竹竿敲高处的柿子"
  });
  assert.deepEqual(registrationReasons(value), []);
});

// 这条检查真正的价值不是补一张登记表，而是让 visibleAction 扫描重新能工作：
// 扫描名单只来自 characterBible，未登记的角色对它完全隐形。
test("未登记会让可见事实扫描隐形，补上登记后同一句话立刻被抓住", () => {
  const value = story();
  value.sceneScript[0].characters = [value.characterBible.protagonist.name];
  value.sceneScript[0].visibleAction = "小白子走过院子。远处，奶奶正拿着长竹竿打柿子。";
  putInScenes(value, "奶奶", [1, 2]);

  const codes = (input) => {
    try { ensureOutputContract(input, "fullStory"); return []; }
    catch (error) { return error.details.map((detail) => detail.code); }
  };

  const before = codes(value);
  assert.ok(before.includes("FULL_STORY_SCENE_CHARACTER_NOT_REGISTERED"));
  assert.ok(
    !before.includes("FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING"),
    "未登记时扫描看不见这个名字——这正是要修的隐形"
  );

  value.characterBible.helpers.push({
    nameOrLabel: "奶奶",
    functionInStory: "邻居长辈",
    relationshipToProtagonist: "邻居长辈",
    helpingAction: "打柿子"
  });
  assert.ok(
    codes(value).includes("FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING"),
    "补上登记后，S1 里那句「奶奶正拿着长竹竿打柿子」必须被抓住"
  );
});

test("带身份后缀的标准名只报名称不精确，不重复报未登记", () => {
  const value = story();
  const name = value.characterBible.protagonist.name;
  value.sceneScript[0].characters = [`${name}（穿校服）`];
  value.sceneScript[1].characters = [`${name}（穿校服）`];
  assert.throws(
    () => ensureOutputContract(value, "fullStory"),
    (error) => error.details.some((d) => d.code === "FULL_STORY_SCENE_CHARACTER_NAME_INEXACT")
      && !error.details.some((d) => d.code === "FULL_STORY_SCENE_CHARACTER_NOT_REGISTERED")
  );
});

// 校验器硬失败必须同时出现在提示词里，否则模型不知道规则，只会反复撞死在最贵的阶段：
// 实测有一版直接失败在「芙芙猫出镜 6 场未登记」，补上这条后同一份通过。
test("跨场登记规则必须写进提示词，不能只在校验器里", () => {
  const text = fullStoryPrompt({ variant: {}, creativeBrief: {}, creatorProfile: {} });
  assert.match(text, /在两场或更多场次里出镜的角色必须登记进 characterBible/u);
  assert.match(text, /只出镜一场的临时角色不需要硬凑 helpingAction/u);
});

async function fullStoryWorkflowFixture() {
  const creatorProfile = { fixedCharacter: "小白子，q版狼耳少女", vertical: "治愈/温情/日常", constraints: "" };
  const media = {
    frames: Array.from({ length: 3 }, (_, timestamp) => ({ timestamp, dataUrl: "data:image/jpeg;base64,AA==" })),
    metadata: { name: "fixture", duration: 76, width: 1280, height: 720 }
  };
  const demo = new WorkflowService({ clients: {}, stageDefaults: {} });
  const upstream = await demo.run({ ...media, count: 3, creatorProfile });
  const variant = upstream.themeVariants.variants[0];
  const baseInput = { ...media, creatorProfile, ...upstream, variant };
  const keys = { groundingKey: demo.groundingKey, characterBoundaryKey: demo.characterBoundaryKey };

  const draftWithRecurringUncle = () => {
    const draft = mockNarrativeFullStory({ creatorProfile, variant });
    draft.characterBible.helpers = [{
      nameOrLabel: "小鲸鱼",
      functionInStory: "固定搭档",
      relationshipToProtagonist: "好朋友",
      helpingAction: "一起扫落叶"
    }];
    draft.sceneScript = [
      {
        sceneId: "S1",
        timeRange: "00:00-00:12",
        location: "街角红薯摊",
        characters: ["小白子", "小鲸鱼", "摊主大叔"],
        offscreenSoundSources: [],
        visibleAction: "小白子和小鲸鱼扫落叶，摊主大叔递来烤红薯。",
        dialogue: [{ speaker: "摊主大叔", line: "趁热吃吧！", deliveryOrSubtext: "亲切" }],
        shotAndSound: "扫帚沙沙声与烤炉炭火声。",
        emotionNode: "温暖",
        dramaticFunction: "开端",
        shootingNotes: ""
      },
      {
        sceneId: "S2",
        timeRange: "00:12-00:25",
        location: "街道拐角",
        characters: ["小白子", "小鲸鱼"],
        offscreenSoundSources: [],
        visibleAction: "寒风吹过，小鲸鱼冻得直跺脚，小白子拉着她折返。",
        dialogue: [],
        shotAndSound: "冬风呼啸声。",
        emotionNode: "瑟缩",
        dramaticFunction: "转折",
        shootingNotes: ""
      },
      {
        sceneId: "S3",
        timeRange: "00:25-00:48",
        location: "红薯摊前",
        characters: ["小白子", "小鲸鱼", "摊主大叔"],
        offscreenSoundSources: [],
        visibleAction: "摊主大叔背身添炭火，小白子和小鲸鱼放下红薯抱走耳套，摊主大叔转身大笑。",
        dialogue: [{ speaker: "摊主大叔", line: "算你们聪明！", deliveryOrSubtext: "宠溺大笑" }],
        shotAndSound: "秤盘轻响与笑声。",
        emotionNode: "诙谐",
        dramaticFunction: "交换",
        shootingNotes: ""
      },
      {
        sceneId: "S4",
        timeRange: "00:48-01:16",
        location: "飘雪小巷",
        characters: ["小白子", "小鲸鱼", "摊主大叔"],
        offscreenSoundSources: [],
        visibleAction: "小白子掏出糖炒栗子喂给小鲸鱼，远处摊主大叔咬着红薯笑出了声。",
        dialogue: [{ speaker: "摊主大叔", line: "原来还藏着后手呢！", deliveryOrSubtext: "开怀" }],
        shotAndSound: "飘雪环境音与笑声。",
        emotionNode: "治愈",
        dramaticFunction: "收尾",
        shootingNotes: ""
      }
    ];
    return draft;
  };

  const makeLiveWorkflow = (reply) => {
    const calls = [];
    const client = {
      requestCompletion: async (request) => {
        calls.push(request);
        const value = reply(request.prompt, calls.length);
        return { content: JSON.stringify(value), finishReason: "stop", usage: null };
      }
    };
    const workflow = new WorkflowService({
      ...keys,
      clients: { Qwen: client },
      stageDefaults: { fullStory: { provider: "Qwen", model: "story-fixture" } }
    });
    return { workflow, calls };
  };

  return { creatorProfile, baseInput, draftWithRecurringUncle, makeLiveWorkflow };
}

test("full_story/1.2 第一轮漏把跨场配角写进 helpers[] 时，第二轮完整角色表收口并签发通过；1.1 仍硬失败", async () => {
  const { creatorProfile, baseInput, draftWithRecurringUncle, makeLiveWorkflow } = await fullStoryWorkflowFixture();
  const draft = draftWithRecurringUncle();

  // 独立 1.1（无完整角色表第二轮）必须保持原有硬拦截，不放松契约。
  const { workflow: legacyWorkflow, calls: legacyCalls } = makeLiveWorkflow(() => draft);
  await assert.rejects(
    () => legacyWorkflow.createFullStory(baseInput),
    (error) => error?.cause instanceof OutputContractError
      && error.cause.details.some((d) => d.code === "FULL_STORY_SCENE_CHARACTER_NOT_REGISTERED")
  );
  assert.equal(legacyCalls.length, 1);

  // 1.2 两阶段生成：第一轮把跨场登记交给第二轮完整角色表，第二轮把「摊主大叔」收进 supportingCharacters 并过完整复验。
  const { workflow: castWorkflow, calls: castCalls } = makeLiveWorkflow((prompt) => {
    if (prompt.includes("任务：整理本次 Full Story")) {
      return mockFullStoryCharacterRegistry(fullStoryCharacterRegistryInput(draft, creatorProfile));
    }
    return draft;
  });
  const result = await castWorkflow.createFullStory({ ...baseInput, fullStorySchemaVersion: "full_story/1.2" });
  assert.equal(castCalls.length, 2);
  assert.equal(result.schemaVersion, "full_story/1.2");
  assert.deepEqual(
    result.characterBible.supportingCharacters.map((row) => row.name),
    ["小鲸鱼", "摊主大叔"]
  );
  assert.equal(ensureOutputContract(result, "fullStory"), result);
});

test("full_story/1.2 第一轮延后登记不产生可见事实扫描盲区：未出镜场次泄漏名字仍在第一轮直接拦截", async () => {
  const { creatorProfile, baseInput, draftWithRecurringUncle, makeLiveWorkflow } = await fullStoryWorkflowFixture();
  const leaked = draftWithRecurringUncle();
  leaked.sceneScript[1].visibleAction = "寒风吹过，小鲸鱼冻得直跺脚，远处的摊主大叔正添炭火，小白子拉着她折返。";

  const { workflow, calls } = makeLiveWorkflow((prompt) => {
    if (prompt.includes("任务：整理本次 Full Story")) {
      return mockFullStoryCharacterRegistry(fullStoryCharacterRegistryInput(leaked, creatorProfile));
    }
    return leaked;
  });
  await assert.rejects(
    () => workflow.createFullStory({ ...baseInput, fullStorySchemaVersion: "full_story/1.2" }),
    (error) => error?.cause instanceof OutputContractError
      && error.cause.details.some((d) => d.code === "FULL_STORY_SCENE_VISUAL_CHARACTER_MISSING" && d.path === "fullStory.sceneScript[1].visibleAction")
  );
  assert.equal(calls.length, 1, "应在第一轮立刻失败，不浪费第二轮角色表调用");
});

test("full_story/1.2 第一轮延后登记仍拦截跨场角色带修饰后缀的写法", async () => {
  const { creatorProfile, baseInput, draftWithRecurringUncle, makeLiveWorkflow } = await fullStoryWorkflowFixture();
  const suffixed = draftWithRecurringUncle();
  suffixed.sceneScript[2].characters = ["小白子", "小鲸鱼", "摊主大叔（穿白围裙）"];
  suffixed.sceneScript[2].dialogue[0].speaker = "摊主大叔（穿白围裙）";

  const { workflow, calls } = makeLiveWorkflow((prompt) => {
    if (prompt.includes("任务：整理本次 Full Story")) {
      return mockFullStoryCharacterRegistry(fullStoryCharacterRegistryInput(suffixed, creatorProfile));
    }
    return suffixed;
  });
  await assert.rejects(
    () => workflow.createFullStory({ ...baseInput, fullStorySchemaVersion: "full_story/1.2" }),
    (error) => error?.cause instanceof OutputContractError
      && error.cause.details.some((d) => d.code === "FULL_STORY_SCENE_CHARACTER_NAME_INEXACT" && d.path === "fullStory.sceneScript[2].characters[2]")
  );
  assert.equal(calls.length, 1);
});

test("full_story/1.2 第二轮若漏登记角色必须明确失败，deferRecurringRegistrationToCastPass 不能放过已升级为 1.2 的稿件", async () => {
  const { creatorProfile, baseInput, draftWithRecurringUncle, makeLiveWorkflow } = await fullStoryWorkflowFixture();
  const draft = draftWithRecurringUncle();
  const fullRegistry = mockFullStoryCharacterRegistry(fullStoryCharacterRegistryInput(draft, creatorProfile));

  const { workflow } = makeLiveWorkflow((prompt) => {
    if (prompt.includes("任务：整理本次 Full Story")) {
      return { supportingCharacters: fullRegistry.supportingCharacters.filter((row) => row.name !== "摊主大叔") };
    }
    return draft;
  });
  await assert.rejects(
    () => workflow.createFullStory({ ...baseInput, fullStorySchemaVersion: "full_story/1.2" }),
    /必须逐字覆盖所有实际出镜或发声的非主角/u
  );

  // 即便直接给 1.2 对象传 deferRecurringRegistrationToCastPass，也不允许跳过完整角色表覆盖校验。
  const brokenCastStory = {
    ...draft,
    schemaVersion: "full_story/1.2",
    characterBible: {
      protagonist: draft.characterBible.protagonist,
      supportingCharacters: fullRegistry.supportingCharacters.filter((row) => row.name !== "摊主大叔")
    }
  };
  assert.throws(
    () => ensureOutputContract(brokenCastStory, "fullStory", { deferRecurringRegistrationToCastPass: true }),
    /角色「摊主大叔」未登记到完整角色表/u
  );
});
