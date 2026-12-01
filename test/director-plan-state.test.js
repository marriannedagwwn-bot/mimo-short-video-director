import test from "node:test";
import assert from "node:assert/strict";
import {
  DIRECTOR_PLAN_LIMITS,
  DIRECTOR_PLAN_MEDIA_LIMITS,
  DIRECTOR_PLAN_STATE_SCHEMA_VERSION,
  DirectorPlanInputError,
  DirectorPlanPatchError,
  applyDirectorPlanPatch,
  createEmptyDirectorPlanState,
  formatDirectorPlanMarkdown,
  normalizeDirectorPlanCreatorContext,
  normalizeDirectorPlanDraftInput,
  normalizeDirectorPlanMedia,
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
