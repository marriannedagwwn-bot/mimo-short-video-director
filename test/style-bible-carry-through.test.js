import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import replay from "./fixtures/black-garlic-style-bible.json" with { type: "json" };
import { normalizeStorySource, StoryEntryInputError } from "../public/story-entry.js";
import {
  normalizeStyleBibleAttachment, findStyleBiblePreset, buildStyleBibleDirectingGuide,
  STYLE_BIBLE_ID_MAX_CHARS, STYLE_BIBLE_TITLE_MAX_CHARS, STYLE_BIBLE_CONTENT_MAX_CHARS
} from "../src/director-plan-style-bibles.js";
import { storyboardPrompt, storyboardPromptWithLockedDialogue, shotPrompt } from "../src/storyboard-prompts.js";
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
  // Baseline without a style bible. Updated 2026-12-06 after adding flashback visual distinction,
  // positive relaxed-brow wording, trimmed micro-SFX, graphic-only bubble text, unquoted SFX
  // onomatopoeia, silent-hold stillness, explicit gender+age voice-timbre requirement on dialogue,
  // and banning variety/electronic stinger SFX while keeping physical/dramatic foley.
  const golden = {
    design: "b4cc6f337f60a6d310f66c6006efb35541a32c47e5c23b021be8fb19c4ee663f",
    locked: "0517ee1384eadae87ad749babc750f81f257c543236c35432e27493f7ac6d57e",
    review: "a88dab015ae1fb04695046815f8ab734f87d7695870d395ee4f326f9de30410c",
    revision: "171fea266b2664fbaf8348889176549cd7cb9629e962ae022ecb9c9f9d8ea7ef",
    Seedance: "ed9f944eb2734f2cd789469fab3d4d6bcc114e2cf5de51fbac7c738cb6047938",
    MiniMax: "d2a3d2877c495223045f3e6b6d1990458cc6412c70a4aa87ffb17f5c41da3ba7",
    Veo: "3796c1f8609955e1fbfeccf65cfd7a734766dd69e848cdd8732681021d2ef453"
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
  assert.match(preset.content, /单句尽量不超过 15 字，每 10 秒镜头对白合计尽量不超过 22 字/u);
  assert.match(preset.content, /轮廓.*包装小字/u);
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
