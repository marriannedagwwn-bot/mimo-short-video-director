import test from "node:test";
import assert from "node:assert/strict";
import {
  DIRECTOR_PLAN_LIMITS,
  DIRECTOR_PLAN_MEDIA_LIMITS,
  DIRECTOR_PLAN_STATE_SCHEMA_VERSION,
  DIRECTOR_PLAN_TOPICS_LIMITS,
  DirectorPlanInputError,
  DirectorPlanPatchError,
  applyDirectorPlanPatch,
  buildPlanStateFromTopic,
  createEmptyDirectorPlanState,
  formatDirectorPlanMarkdown,
  normalizeDirectorPlanCreatorContext,
  normalizeDirectorPlanDraftInput,
  normalizeDirectorPlanMedia,
  normalizeDirectorPlanState,
  normalizeDirectorPlanTopicsInput,
  normalizeDirectorPlanTurnInput,
  turnAllowsModifyingExistingConfirmed
} from "../public/director-plan-state.js";

test("空态与 creatorContext 校验：未填固定角色或赛道也能开始构思，但非法时长或未知字段直接拒收", () => {
  const empty = createEmptyDirectorPlanState();
  assert.equal(empty.schemaVersion, DIRECTOR_PLAN_STATE_SCHEMA_VERSION);
  assert.deepEqual(empty.confirmed, []);

  const ctx = normalizeDirectorPlanCreatorContext({
    fixedCharacter: "小满，10岁小女孩",
    vertical: "",
    aspectRatio: "9:16",
    targetDurationSeconds: 60
  });
  assert.equal(ctx.fixedCharacter, "小满，10岁小女孩");
  assert.equal(ctx.aspectRatio, "9:16");
  assert.equal(ctx.targetDurationSeconds, 60);

  assert.throws(() => normalizeDirectorPlanCreatorContext({ extra: 1 }), DirectorPlanInputError);
  assert.throws(() => normalizeDirectorPlanCreatorContext({ aspectRatio: "4:3" }), DirectorPlanInputError);
  assert.throws(() => normalizeDirectorPlanCreatorContext({ targetDurationSeconds: 999 }), DirectorPlanInputError);
});

test("301 秒的视频可用于故事讨论与成稿，附件时长须为有限正数", () => {
  const video = {
    id: "vid-1", kind: "video", label: "视频 1", durationSeconds: 301,
    frames: [{ timestamp: 290, dataUrl: "data:image/jpeg;base64,AQ==" }]
  };
  const turn = { media: [video], userInput: { attachmentIds: [video.id] } };
  assert.equal(normalizeDirectorPlanTurnInput(turn).media[0].durationSeconds, 301);
  const planState = { ...createEmptyDirectorPlanState(), premise: "角色回到家中" };
  assert.equal(normalizeDirectorPlanDraftInput({ planState, media: [video] }).media[0].durationSeconds, 301);
  for (const durationSeconds of [0, -1, Infinity, NaN]) {
    assert.throws(() => normalizeDirectorPlanTurnInput({ ...turn, media: [{ ...video, durationSeconds }] }), /时长必须为有限正数/u);
  }
});

test("视频缩略图校验类型、格式和单图上限，省略或传空串都兼容旧附件", () => {
  const video = { id: "v1", kind: "video", label: "原片", frames: [], videoDataUrl: "data:video/mp4;base64,AQ==" };
  const media = thumbnailDataUrl => normalizeDirectorPlanMedia([{ ...video, thumbnailDataUrl }]);
  const prefix = "data:image/png;base64,";
  const atLimit = prefix.padEnd(500_000, "A");
  assert.equal(DIRECTOR_PLAN_MEDIA_LIMITS.maxVideoThumbnailDataUrlChars, 500_000);
  assert.equal(media(atLimit)[0].thumbnailDataUrl, atLimit);
  assert.deepEqual(media(""), normalizeDirectorPlanMedia([video]));
  for (const bad of [null, false, 7, {}, " ", "data:video/mp4;base64,AQ==", "data:image/png;base64,*", atLimit + "A"]) {
    assert.throws(() => media(bad), error => error instanceof DirectorPlanInputError && /缩略图|thumbnailDataUrl/u.test(error.message));
  }
  assert.throws(() => normalizeDirectorPlanMedia([{ ...video, frames: [], videoDataUrl: "", thumbnailDataUrl: atLimit }]), /抽样画面/u);
});

test("两个视频的缩略图都计入附件总量，恰好达到上限时通过", () => {
  const { maxTotalPayloadChars } = DIRECTOR_PLAN_MEDIA_LIMITS;
  const half = maxTotalPayloadChars / 2;
  const thumb = "data:image/png;base64,AQ==";
  const videos = ["1", "2"].map(id => ({
    id, kind: "video", label: "视频 " + id, frames: [], thumbnailDataUrl: thumb,
    videoDataUrl: "data:video/mp4;base64,".padEnd(half - thumb.length, "A")
  }));
  assert.equal(normalizeDirectorPlanMedia(videos).length, 2);
  videos[1].videoDataUrl += "A";
  assert.throws(() => normalizeDirectorPlanMedia(videos), error => error instanceof DirectorPlanInputError && /总体积/u.test(error.message));
});

test("输入校验：turn 必须含自由文字或询问卡作答，draft 必须至少有故事核/决定/成稿", () => {
  assert.throws(() => normalizeDirectorPlanTurnInput({
    planState: createEmptyDirectorPlanState(),
    userInput: { freeText: "  ", answers: [] }
  }), DirectorPlanInputError);

  assert.throws(() => normalizeDirectorPlanTurnInput({
    userInput: { freeText: "字".repeat(DIRECTOR_PLAN_LIMITS.freeTextChars + 1) }
  }), DirectorPlanInputError);

  assert.throws(() => normalizeDirectorPlanDraftInput({
    planState: createEmptyDirectorPlanState()
  }), DirectorPlanInputError);

  const valid = normalizeDirectorPlanTurnInput({
    userInput: {
      answers: [{
        questionId: "Q1",
        header: "核心阻力",
        question: "卡在哪里？",
        choiceType: "option",
        selectedOptionId: "A",
        selectedLabel: "猫躲进花坛"
      }]
    }
  });
  assert.equal(valid.userInput.answers.length, 1);
  assert.equal(turnAllowsModifyingExistingConfirmed(valid.userInput), false);
});

test("增量合并：自动签发递增 D/G 编号，未点名旧决定 100% 保留，空数组不会误清开场事实与锁定台词", () => {
  const r1 = applyDirectorPlanPatch(createEmptyDirectorPlanState(), {
    addConfirmed: [
      { topic: "起点", statement: "雨天捡到橘猫" },
      { topic: "阻力", statement: "猫太怕生不肯出来" }
    ],
    addDelegated: [{ topic: "过渡", scope: "AI 决定书包里翻出什么" }],
    setWorkingTitle: "雨天的纸箱",
    setNarrativeMode: "dramatic",
    setPremise: "小满用纸箱把橘猫带去门卫室避雨",
    setOpeningPremises: ["刚放学下起暴雨", "小猫躲在花坛里"],
    setLockedDialogue: ["别怕，我只把纸箱放这儿。"],
    setOpenTopics: ["结尾落点"],
    setBeatPreview: [{ order: 1, label: "开场", summary: "发现小猫", status: "confirmed", approxSeconds: 15 }]
  });
  assert.deepEqual(r1.state.confirmed.map((i) => i.id), ["D1", "D2"]);
  assert.deepEqual(r1.state.delegated.map((i) => i.id), ["G1"]);

  // 第二轮点选询问卡（不允许修改旧决定），且模型返回 setOpeningPremises: [] / setLockedDialogue: []
  const r2 = applyDirectorPlanPatch(r1.state, {
    addConfirmed: [{ topic: "结尾落点", statement: "纸箱变成猫窝" }],
    updateConfirmed: [],
    removeConfirmed: [],
    addDelegated: [],
    setWorkingTitle: "",
    setNarrativeMode: "",
    setPremise: "",
    setOpeningPremises: [],
    setLockedDialogue: [],
    setOpenTopics: [],
    setBeatPreview: []
  }, { allowModifyExisting: false });

  assert.deepEqual(r2.state.confirmed.map((i) => i.id), ["D1", "D2", "D3"]);
  assert.equal(r2.state.confirmed[0].statement, "雨天捡到橘猫");
  assert.deepEqual(r2.state.openingPremises, ["刚放学下起暴雨", "小猫躲在花坛里"]);
  assert.deepEqual(r2.state.lockedDialogue, ["别怕，我只把纸箱放这儿。"]);
  assert.deepEqual(r2.state.openTopics, []);
});

test("防篡改保护：纯点选询问卡时禁止删改已有决定；反悔修改必须提供 reasonFromAuthor", () => {
  const base = applyDirectorPlanPatch(createEmptyDirectorPlanState(), {
    addConfirmed: [{ topic: "天气", statement: "暴雨天" }]
  }).state;

  assert.throws(() => applyDirectorPlanPatch(base, {
    updateConfirmed: [{ id: "D1", topic: "天气", statement: "晴天", reasonFromAuthor: "随便改的" }]
  }, { allowModifyExisting: false }), (error) => (
    error instanceof DirectorPlanPatchError
    && error.details[0].code === "STORY_PLANNER_UNSOLICITED_MUTATION"
  ));

  assert.throws(() => applyDirectorPlanPatch(base, {
    updateConfirmed: [{ id: "D1", topic: "天气", statement: "下雪天", reasonFromAuthor: " " }]
  }, { allowModifyExisting: true }), (error) => (
    error instanceof DirectorPlanPatchError
    && error.details[0].code === "STORY_PLANNER_MUTATION_REASON_MISSING"
  ));

  const updated = applyDirectorPlanPatch(base, {
    updateConfirmed: [{ id: "D1", topic: "天气", statement: "下雪天的傍晚", reasonFromAuthor: "作者说改成下雪天" }]
  }, { allowModifyExisting: true });
  assert.equal(updated.state.confirmed[0].statement, "下雪天的傍晚");
  assert.equal(updated.diff.updatedConfirmed.length, 1);

  const md = formatDirectorPlanMarkdown(updated.state, { title: "雪夜", storyText: "雪夜故事" });
  assert.match(md, /\[D1\] 天气：下雪天的傍晚/u);
  assert.match(md, /## 完整故事成稿：雪夜/u);
});

test("选题请求校验与选题转策划单：count 边界、未知字段拦截、4 拍秒数配比合法", () => {
  const defaults = normalizeDirectorPlanTopicsInput({});
  assert.equal(defaults.count, DIRECTOR_PLAN_TOPICS_LIMITS.defaultCount);
  assert.equal(defaults.direction, "");
  assert.deepEqual(defaults.excludeTitles, []);

  const custom = normalizeDirectorPlanTopicsInput({
    creatorContext: { fixedCharacter: "顾沉舟，高冷作家" },
    direction: "猫咪偷吃零食",
    count: 6,
    excludeTitles: ["旧标题1", "旧标题1", "旧标题2"]
  });
  assert.equal(custom.count, 6);
  assert.deepEqual(custom.excludeTitles, ["旧标题1", "旧标题2"]);

  assert.throws(() => normalizeDirectorPlanTopicsInput({ extra: 1 }), DirectorPlanInputError);
  assert.throws(() => normalizeDirectorPlanTopicsInput({ count: 1 }), DirectorPlanInputError);
  assert.throws(() => normalizeDirectorPlanTopicsInput({ count: DIRECTOR_PLAN_TOPICS_LIMITS.maxCount + 1 }), DirectorPlanInputError);
  assert.throws(() => normalizeDirectorPlanTopicsInput({ direction: "a".repeat(DIRECTOR_PLAN_TOPICS_LIMITS.directionChars + 1) }), DirectorPlanInputError);

  const planState = buildPlanStateFromTopic({
    id: "T1",
    title: "顾沉舟：我这只橘猫只是毛蓬松",
    tagline: "死鸭子嘴硬坚称猫没胖，结果连环压坏设备",
    openingHook: "电子秤红字显示98.8斤，顾沉舟微笑摸猫说不胖",
    coreConflict: "小满抱着猫反复过秤对比",
    endingTwist: "茶几突然发出咔嚓裂响定格",
    cast: ["顾沉舟", "小满", "大黄"],
    estimatedSeconds: 80,
    narrativeMode: "dramatic"
  });
  const checked = normalizeDirectorPlanState(planState);
  assert.equal(checked.workingTitle, "顾沉舟：我这只橘猫只是毛蓬松");
  assert.equal(checked.confirmed.length, 5);
  assert.equal(checked.beatPreview.length, 4);
  assert.equal(checked.beatPreview.reduce((s, b) => s + b.approxSeconds, 0), 80);
  // 短单句 coreConflict 不应原样复制到第 2、3 拍
  assert.equal(checked.beatPreview[1].summary, "小满抱着猫反复过秤对比");
  assert.notEqual(checked.beatPreview[2].summary, checked.beatPreview[1].summary);

  // 多轮分句 coreConflict 应按语义边界自然拆成第 2 拍（起势）与第 3 拍（升级），无重复无丢失
  const multiRound = buildPlanStateFromTopic({
    title: "刃：人有五名，筷子只有三双",
    tagline: "野餐拆外卖少两双筷子",
    openingHook: "刃盯着外卖袋低沉开口",
    coreConflict: "第一轮，银狼指着肥猫说是应急食品被刃冷眼驳回；第二轮，星宝提议猜拳手抓被卡芙卡按住；第三轮，流萤从包里掏出两根棒棒糖。",
    endingTwist: "掀开野餐垫发现猫在筷子帐篷里吃饼干",
    cast: ["刃", "银狼", "星", "流萤", "卡芙卡"],
    estimatedSeconds: 75,
    narrativeMode: "slice_of_life"
  });
  const checkedMulti = normalizeDirectorPlanState(multiRound);
  assert.notEqual(checkedMulti.beatPreview[1].summary, checkedMulti.beatPreview[2].summary);
  assert.ok(checkedMulti.beatPreview[1].summary.includes("第一轮"));
  assert.ok(checkedMulti.beatPreview[2].summary.includes("第三轮"));
  assert.equal(
    checkedMulti.beatPreview[1].summary + checkedMulti.beatPreview[2].summary,
    "第一轮，银狼指着肥猫说是应急食品被刃冷眼驳回；第二轮，星宝提议猜拳手抓被卡芙卡按住；第三轮，流萤从包里掏出两根棒棒糖。"
  );

  // 「选这个，接着细聊」使用 lockConfirmed: false，只锚定核心选题和出镜角色，节拍保持可改 proposed
  const chatDraft = buildPlanStateFromTopic({
    title: "星：小姨，奶",
    tagline: "幼年星找打游戏的银狼泡奶",
    openingHook: "空奶瓶挡住电视屏幕",
    coreConflict: "银狼想打完这局，星举瓶子左右跟着挡视线",
    endingTwist: "两人都把脚翘到茶几上",
    cast: ["星", "银狼"],
    estimatedSeconds: 50,
    narrativeMode: "slice_of_life"
  }, { lockConfirmed: false });
  const checkedChat = normalizeDirectorPlanState(chatDraft);
  assert.equal(checkedChat.confirmed.length, 2);
  assert.deepEqual(checkedChat.confirmed.map((d) => d.topic), ["核心选题", "出镜角色"]);
  assert.ok(checkedChat.openTopics.length >= 2);
  assert.ok(checkedChat.beatPreview.every((b) => b.status === "proposed"));

  // 新版四拍时间轴选题（含 escalationSecond）：精确映射 0–12 / 12–35 / 35–60 / 60–80 秒并全部落入 confirmed 与 beatPreview
  const fourBeat = buildPlanStateFromTopic({
    title: "电梯超重警报",
    tagline: "全员下光剩一只肥猫电梯还狂闪红灯",
    openingHook: "全家站进电梯刚好，最后抱猫迈入瞬间超载报警",
    coreConflict: "嘴硬甩锅让最矮成员下去，结果红灯照样狂闪",
    escalationSecond: "全员陆续下光连主人也退出来，只剩肥猫在电梯里照样响",
    endingTwist: "屏幕跳出禁止运送大型水泥雕像，主人扛猫走十八楼楼梯",
    cast: ["刃", "银狼", "卡芙卡"],
    estimatedSeconds: 80,
    narrativeMode: "dramatic"
  });
  const checkedFour = normalizeDirectorPlanState(fourBeat);
  assert.equal(checkedFour.confirmed.length, 6);
  assert.deepEqual(checkedFour.confirmed.slice(2).map((d) => d.topic), [
    "起手（0–12 秒）",
    "升级一（12–35 秒）",
    "升级二（35–60 秒）",
    "狠收尾（60–80 秒）"
  ]);
  assert.equal(checkedFour.beatPreview[1].summary, "嘴硬甩锅让最矮成员下去，结果红灯照样狂闪");
  assert.equal(checkedFour.beatPreview[2].summary, "全员陆续下光连主人也退出来，只剩肥猫在电梯里照样响");
  assert.equal(checkedFour.beatPreview[2].status, "confirmed");
  assert.deepEqual(checkedFour.beatPreview.map((b) => b.approxSeconds), [12, 23, 25, 20]);
});

test("可选字段向后兼容：confirmed[].source 与 selectedEngine 缺省兼容旧快照，并正确区分作者硬锁与 AI 软填充", () => {
  // 1) 严格向后兼容：不含 source 与 selectedEngine 的旧 planState 正常过检
  const legacy = normalizeDirectorPlanState({
    workingTitle: "旧版蛋糕卷",
    narrativeMode: "dramatic",
    premise: "抢最后半块蛋糕",
    openingPremises: [],
    confirmed: [{ id: "D1", topic: "核心选题", statement: "旧版无 source 字段" }],
    delegated: [],
    lockedDialogue: [],
    openTopics: [],
    beatPreview: []
  });
  assert.equal(legacy.confirmed[0].source, undefined);
  assert.equal(legacy.selectedEngine, undefined);

  // 2) buildPlanStateFromTopic 产出 source: "ai_topic" 并保留 selectedEngine
  const fromCard = buildPlanStateFromTopic({
    title: "银狼：最后一卷蛋糕",
    tagline: "抢最后半块草莓蛋糕卷",
    openingHook: "两人死盯盘中蛋糕",
    coreConflict: "流萤拿刀切一半引发假笑",
    escalationSecond: "骗星看鞋却与猫爪拔河",
    endingTwist: "猫一口吞掉并回扣旧规矩",
    cast: ["银狼", "星", "芝麻酥", "流萤"],
    estimatedSeconds: 80,
    narrativeMode: "dramatic",
    engineId: "seed-engine-03",
    engineName: "文明谈判遭本能截胡"
  });
  const checkedCard = normalizeDirectorPlanState(fromCard);
  assert.ok(checkedCard.confirmed.every((d) => d.source === "ai_topic"));
  assert.deepEqual(checkedCard.selectedEngine, { id: "seed-engine-03", name: "文明谈判遭本能截胡" });

  // 3) 共创补丁可按 decisionSource 标成 author，并原样保留 selectedEngine
  const patched = applyDirectorPlanPatch(checkedCard, {
    addConfirmed: [{ topic: "中段博弈", statement: "银狼跟铅块猫爪拔河撬不动盘子" }],
    updateConfirmed: [{ id: "D6", statement: "猫吃掉蛋糕后银狼翻倒，星补刀旧规则", reasonFromAuthor: "作者改由猫吃并保留拔河" }],
    removeConfirmed: [],
    addDelegated: []
  }, { allowModifyExisting: true, decisionSource: "author" });
  const updatedD6 = patched.state.confirmed.find((d) => d.id === "D6");
  const added = patched.state.confirmed.find((d) => d.topic === "中段博弈");
  assert.equal(updatedD6?.source, "author");
  assert.equal(added?.source, "author");
  assert.deepEqual(patched.state.selectedEngine, { id: "seed-engine-03", name: "文明谈判遭本能截胡" });

  // 4) 非法 source 显式拒收
  assert.throws(() => normalizeDirectorPlanState({
    ...legacy,
    confirmed: [{ id: "D1", topic: "核心", statement: "内容", source: "unknown" }]
  }), DirectorPlanInputError);
});
