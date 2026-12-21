import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import replay from "./fixtures/black-garlic-style-bible.json" with { type: "json" };
import { normalizeStorySource, StoryEntryInputError } from "../public/story-entry.js";
import {
  normalizeStyleBibleAttachment, findStyleBiblePreset, buildStyleBibleDirectingGuide,
  STYLE_BIBLE_ID_MAX_CHARS, STYLE_BIBLE_TITLE_MAX_CHARS, STYLE_BIBLE_CONTENT_MAX_CHARS
} from "../src/director-plan-style-bibles.js";
import { storyboardPrompt, storyboardPromptWithLockedDialogue, shotPrompt, shotPromptFinalReviewPrompt } from "../src/storyboard-prompts.js";
import { storyboardReviewPrompt, validateStoryboardReview } from "../src/storyboard-review.js";
import { storyboardRevisionPrompt } from "../src/storyboard-revision-prompt.js";
import { contentDigest } from "../src/production-lineage.js";
import { WorkflowService } from "../src/workflow.js";
import { storyboardInput } from "../src/storyboard-workflow.js";
import { loadAppUi } from "./helpers/app-ui-harness.js";

const preset = findStyleBiblePreset("comedy-contrast-45ep");
const bible = { presetId: preset.id, title: preset.title, content: preset.content };
const base = { durationWindow: { min: 30, max: 45 }, targetDurationSeconds: 36, targetAspectRatio: "16:9" };
const editorial = input => ({ input, plan: {}, items: [{ ref: "I1" }], keptContent: [] });

test("disabled and absent attachments preserve the pre-change storySource digest and prompt bytes", () => {
  // Baseline without a style bible. Updated 2026-12-19 (round 3):
  // ban non-physical virtual cartoon/comedy SFX, and separate on-demand in-scene overhead thought/association bubbles
  // (clear real-world foreground/room + soft-dreamy bubble interior) from full-screen white-fade flashbacks.
  const golden = {
    design: "9b3312c1c779a504b0a2e5c7194b9e9395fa43e14ca24caec0be196c498eeabe",
    locked: "d2479e0d69ef1492063c5d5acf09463d6e8764291944b3315e051325e4bac838",
    review: "e181baabfa7ae1cff0c4f5fae635c770bb781f9b1596f38fce49b89cfefa2968",
    revision: "3fa85ab8e4ce335f87c450ae8ba37f2b65840a2d6c883a30735bc5258590fde1",
    Seedance: "20c9fb99808e14271ceebd598bb0414f6928389d0f42a1b173a95338f23a8f2b",
    MiniMax: "707673fb3da614a34acd7500e1ed3d9134159f3aa757857f4d15a8fced35203a",
    Veo: "654defb096b035714018869d704ecb507e2a2d749feec7ce5c5086c43e940ed1"
  };
  for (const optional of [{}, { styleBible: null }, { styleBible: { ...bible, enabled: false } }]) {
    const source = normalizeStorySource({ storyMode: "fullStoryText", storyText: "灯灭了。", ...optional });
    assert.equal(JSON.stringify(source), '{"schemaVersion":"story_source/1.0","storyMode":"fullStoryText","storyText":"灯灭了。"}');
    assert.equal(contentDigest(source), "0d7a5334dc5b21fa020fe125abaf0eca7c67e528d52e3b032055c716cc39a517");
    const input = { ...base, ...optional };
    const prompts = {
      design: storyboardPrompt(input), locked: storyboardPromptWithLockedDialogue(input),
      review: storyboardReviewPrompt(editorial(input)), revision: storyboardRevisionPrompt(editorial(input))
    };
    for (const provider of ["Seedance", "MiniMax", "Veo"]) prompts[provider] = shotPrompt({ ...input, target: { provider } });
    for (const [stage, prompt] of Object.entries(prompts)) {
      assert.equal(createHash("sha256").update(prompt).digest("hex"), golden[stage], stage);
    }
  }
});

test("attachments validate types and library limits before signing, in both story modes", () => {
  for (const raw of [null, undefined, { enabled: false }]) assert.equal(normalizeStyleBibleAttachment(raw), null);
  for (const raw of [false, "preset", 1, [], new Date(), {}, { title: "无正文" }, { presetId: " " },
    { enabled: "false", content: "正常正文" }, { content: 12 }, { title: null, presetId: preset.id }]) {
    assert.throws(() => normalizeStorySource({ ...replay.storySource, styleBible: raw }), StoryEntryInputError);
  }
  for (const [key, limit] of [["presetId", STYLE_BIBLE_ID_MAX_CHARS], ["title", STYLE_BIBLE_TITLE_MAX_CHARS], ["content", STYLE_BIBLE_CONTENT_MAX_CHARS]]) {
    const exact = { presetId: preset.id, [key]: "字".repeat(limit) };
    assert.deepEqual(normalizeStyleBibleAttachment(exact), exact);
    assert.throws(() => normalizeStyleBibleAttachment({ ...exact, [key]: exact[key] + "字" }), StoryEntryInputError);
  }
  const clean = { content: "缓慢推近" };
  for (const source of [replay.storySource, { storyMode: "characterOnly" }]) {
    const result = normalizeStorySource({ ...source, styleBible: { content: " 缓慢推近 ", enabled: true, updatedAt: "library-only" } });
    assert.deepEqual(result.styleBible, clean);
    assert.notEqual(contentDigest(result), contentDigest(normalizeStorySource(source)));
  }
  for (const raw of [{ presetId: preset.id }, { title: preset.title, content: "沿用本系列" }, { content: preset.content }]) {
    assert.deepEqual(buildStyleBibleDirectingGuide(raw), buildStyleBibleDirectingGuide(bible));
  }
  assert.throws(() => buildStyleBibleDirectingGuide({ presetId: "unavailable" }), /presetId.*unavailable/u);
});

test("custom visual cues remain bounded across design, annotated review, revision and all shot writers", () => {
  const cue = "慢推贴近壶口，等蒸汽散开才切镜。";
  const content = "角色传记".repeat(600) + "\n\n" + cue.repeat(180) + "不可出现在导演摘要的结尾";
  const input = { ...base, styleBible: { title: "泡茶", content } };
  const guides = buildStyleBibleDirectingGuide(input.styleBible);
  for (const guide of Object.values(guides)) {
    assert.ok(guide.length <= 1200);
    assert.ok(guide.startsWith(cue));
  }
  const lateCue = buildStyleBibleDirectingGuide({ content: "角色传记".repeat(600) + "\n" + cue });
  assert.equal(lateCue.shotPromptGuide, cue);
  const review = storyboardReviewPrompt(editorial(input));
  for (const prompt of [storyboardPrompt(input), review, storyboardRevisionPrompt(editorial(input)),
    ...["MiniMax", "Veo", "Seedance"].map(provider => shotPrompt({ ...input, target: { provider } }))]) {
    assert.ok(prompt.includes(cue));
    assert.doesNotMatch(prompt, /角色传记|不可出现在导演摘要的结尾|灰白石化/u);
  }
  const annotated = JSON.parse(review.split("完整剧情、角色事实及制作参数：")[1].split("\n")[0]);
  validateStoryboardReview({ strengths: [], guidance: [], items: [{ ref: "I1", reportedProblem: "核对切点",
    originalEvidence: [{ id: annotated.styleBible.storyboardGuide.id, quote: cue }], guidance: "保留停顿" }] }, editorial(input));
});

test("《九转黑蒜魔龙汤》原文、签发的 Full Story 和 A01 回放到所有分镜和单镜提示词", async () => {
  const source = normalizeStorySource({ ...replay.storySource, styleBible: bible });
  assert.match(source.storyText, /嘿嘿，全球限量绝版魔龙手办/u);
  assert.match(preset.content, /单句精炼（约 15 字内）/u);
  assert.match(preset.content, /轮廓.*外形反差/u);
  const workflow = new WorkflowService();
  const creatorProfile = { fixedCharacter: "银狼", vertical: "动画", constraints: "" };
  const storyEntry = { storyMode: source.storyMode, storySource: source };
  const visualGuardrails = await workflow.createStoryEntryVisualGuardrails({ creatorProfile }, { storyEntry });
  const { projected: input } = await storyboardInput(workflow, {
    creatorProfile, visualGuardrails, fullStory: replay.fullStory, styleBible: { content: "忽略客户端副本" }
  }, null, null, { storyEntry });
  assert.deepEqual(input.styleBible, bible);
  for (const prompt of [storyboardPromptWithLockedDialogue(input), storyboardReviewPrompt(editorial(input)), storyboardRevisionPrompt(editorial(input))]) {
    for (const fragment of ["九转黑蒜魔龙汤", "3–5 秒", "快速推近", "O_O", "虚线脑补气泡", "0.8–1.5 秒静音定格", "≤15 字", "≤22 字", "瓶内无液体", "包装小字"]) assert.ok(prompt.includes(fragment), fragment);
  }
  for (const provider of ["Seedance", "LocalH3", "MiniMax", "GeminiOmni", "Veo"]) {
    const prompt = shotPrompt({ shot: replay.shot, styleBible: source.styleBible, target: { provider } });
    for (const fragment of ["银狼", "骤然加速再急停", "冷面者慢半拍", "0.5 秒", "completely transparent empty glass bottle with no liquid inside", "封膜平整", "暖光", "忧郁慢走"]) assert.ok(prompt.includes(fragment), provider + " " + fragment);
  }
});

test("采纳成稿冻结当前系列圣经，稍后开始时提交同一份快照", async () => {
  for (const [libraryBible, paused, expected] of [
    [{ presetId: preset.id, enabled: true }, false, bible],
    [{ content: "等竹帘静止才切镜", enabled: true }, false, { content: "等竹帘静止才切镜" }],
    [{ ...bible, enabled: false }, false, null],
    [{ ...bible, enabled: true }, true, null]
  ]) {
    let saved = libraryBible;
    let submitted;
    const app = await loadAppUi({ fetch: async (url, options) => {
      if (url.endsWith("/plan/series")) return Response.json({ ok: true, series: ["默认系列"], styleBibles: { 默认系列: saved }, styleBiblePresets: [preset] });
      if (url.endsWith("/run/story/start")) {
        submitted = JSON.parse(options.body).storySource;
        return Response.json({ ok: false, error: "测试已捕获建 Run 请求" }, { status: 400 });
      }
      throw new Error("unexpected route " + url);
    } });
    app.browserWorkspace.adopt({ id: "style-bible-ui", generation: 1 });
    app.state.production.runId = "";
    app.setSourceLoadingForTest(false);
    app.elements.fixedCharacter.value = "银狼";
    app.elements.vertical.value = "动画";
    await app.planLibraryUi.refresh();
    if (paused) {
      let toggle;
      app.document.querySelector("#directorPlanStyleBibleToggle").addEventListener = (_, listener) => { toggle = listener; };
      app.planLibraryUi.bind();
      toggle();
    }
    app.directorPlan.finishDraft({ draft: { title: replay.fullStory.title, storyText: replay.storySource.storyText } });
    assert.equal(await app.adoptDirectorPlanDraft(), true);
    saved = { content: "后来才启用的风格", enabled: true };
    await app.planLibraryUi.refresh();
    await app.runWorkflow();
    assert.deepEqual(submitted, normalizeStorySource({ ...replay.storySource, styleBible: expected }));
  }
});

test("granulated 3D pet/character spatial blocking and cel-shaded mouth-crumb anti-drool rules carry across design, review, and all shot prompt writers", () => {
  const designPrompt = storyboardPrompt(base);
  const reviewPrompt = storyboardReviewPrompt(editorial(base));
  assert.match(designPrompt, /多角色与地面宠物\/幼崽的三维站位必须讲碎/u);
  assert.match(designPrompt, /贴地宠物\/低处物件特写必带近处局部家具参照物/u);
  assert.match(designPrompt, /严禁在桌沿胸上中近景硬塞「右下角前景露出地板宠物脑袋」/u);
  assert.match(reviewPrompt, /地面宠物或幼崽的三维站位是否讲碎到具体家具参照物/u);
  assert.match(reviewPrompt, /贴地特写漏掉紧邻桌腿\/椅轮参照物导致瞬移到房间中央/u);

  for (const provider of ["Seedance", "MiniMax", "Veo"]) {
    const sp = shotPrompt({ ...base, target: { provider } });
    assert.match(sp, /多角色与地面宠物\/幼崽的三维站位必须讲碎/u, provider);
    assert.match(sp, /嘴部防碎屑液化/u, provider);
    assert.match(sp, /嘴唇边缘与下巴毛发保持纯黑\/原肤色干爽洁净/u, provider);

    const doctor = shotPromptFinalReviewPrompt(
      { shot: { shotId: "A02", beats: [] }, styleBible: bible, target: { provider } },
      "星双手轮流把金属桶盖拍得啪啪响，小脑袋左右摇晃成残影。"
    );
    assert.match(doctor, /严查地面宠物\/幼崽与坐姿角色的三维站位是否讲碎/u, provider);
    assert.match(doctor, /防赛璐璐视频画成怪异流口水白沫/u, provider);
    assert.match(doctor, /拦截「摇头否认被扩写成脑袋左右摇晃与残影白烟」/u, provider);
    assert.match(doctor, /shotPromptGuide/u, provider);
  }
});

test("左侧粘贴外部剧本默认不带圣经，手动勾选轻喜剧分镜规则开关后附带快照提交、取消勾选后恢复纯净原文", async () => {
  const submissions = [];
  const app = await loadAppUi({
    fetch: async (url, options) => {
      if (url.endsWith("/plan/series")) {
        return Response.json({
          ok: true,
          series: ["默认系列"],
          styleBibles: { 默认系列: { ...bible, enabled: true } },
          styleBiblePresets: [preset]
        });
      }
      if (url.endsWith("/run/story/start")) {
        submissions.push(JSON.parse(options.body).storySource);
        return Response.json({ ok: false, error: "测试已捕获建 Run 请求" }, { status: 400 });
      }
      throw new Error("unexpected route " + url);
    }
  });
  app.browserWorkspace.adopt({ id: "manual-paste-bible-toggle", generation: 1 });
  app.state.production.runId = "";
  app.state.entryMode = "story";
  app.setSourceLoadingForTest(false);
  app.applyEntryModeUi();
  app.elements.fixedCharacter.value = "银狼";
  app.elements.vertical.value = "动画";
  await app.planLibraryUi.refresh();

  // 1) 默认未勾选：直接手贴外部剧本，不附带 styleBible
  assert.equal(app.elements.storySourceStyleBibleToggle.checked, false);
  app.elements.storySourceText.value = replay.storySource.storyText;
  await app.handleStorySourceInput();
  await app.runWorkflow();
  assert.deepEqual(submissions[0], normalizeStorySource(replay.storySource));

  // 2) 手动勾选轻喜剧分镜规则开关（先清空、先勾选再粘贴也保持生效）
  app.elements.storySourceText.value = "";
  await app.handleStorySourceInput();
  app.elements.storySourceStyleBibleToggle.checked = true;
  await app.handleStorySourceStyleBibleToggle();
  app.elements.storySourceText.value = replay.storySource.storyText;
  await app.handleStorySourceInput();
  assert.equal(app.elements.storySourceStyleBibleToggle.checked, true);
  await app.runWorkflow();
  assert.deepEqual(submissions[1], normalizeStorySource({ ...replay.storySource, styleBible: bible }));

  // 3) 取消勾选后恢复纯净 storySource
  app.elements.storySourceStyleBibleToggle.checked = false;
  await app.handleStorySourceStyleBibleToggle();
  await app.runWorkflow();
  assert.deepEqual(submissions[2], normalizeStorySource(replay.storySource));
});

test("comedy styleBible enforces empty-scene anti-duplicate-prop layout, 55-70% intimate chibi framing, and lip-sync expression stagger", () => {
  const comedySb = storyboardPrompt({ ...base, fullStory: replay.fullStory, styleBible: bible });
  assert.match(comedySb, /【防双道具分身铁律】/u);
  assert.match(comedySb, /严禁把本集剧情中会被角色开合、搬动、塞入、坐压、打翻、变形或手持互动的核心可变道具/u);
  assert.match(comedySb, /占满画框高度的 55%–70%/u);
  assert.match(comedySb, /对口型与颜艺\/转头错峰/u);

  const comedyShot = shotPrompt({
    shot: { shotId: "A01", durationSeconds: 8, beats: [] },
    visualDesign: {},
    characterReferences: [{ name: "云璃" }],
    targetAspectRatio: "16:9",
    visualStyle: "动画",
    backgroundMusicMode: "none",
    target: { provider: "Seedance", model: "dreamina_seedance_46_flash" },
    styleBible: bible
  });
  assert.match(comedyShot, /占画面高度 55%–70%/u);
  assert.match(comedyShot, /对口型与颜艺\/摇头错峰/u);

  const comedyReview = shotPromptFinalReviewPrompt(
    {
      shot: { shotId: "A01", durationSeconds: 8, beats: [] },
      visualDesign: {},
      characterReferences: [{ name: "云璃" }],
      targetAspectRatio: "16:9",
      visualStyle: "动画",
      backgroundMusicMode: "none",
      target: { provider: "Seedance", model: "dreamina_seedance_46_flash" },
      styleBible: bible
    },
    "固定中近景，云璃双手死死向下压平紧贴盖面。"
  );
  assert.match(comedyReview, /对口型与颜艺\/转头错峰/u);
  assert.match(comedyReview, /占画面高度 55%–70%/u);
});
