import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { DIRECTOR_PLAN_MEDIA_LIMITS } from "../public/director-plan-state.js";
import { InputError } from "../src/validation.js";
import { DirectorPlanLibrary, explicitLibraryRequest, validateSuggestions } from "../src/director-plan-library.js";
import { BUILTIN_STYLE_BIBLE_PRESETS, STYLE_BIBLE_TOPICS_MAX_CHARS, buildStyleBibleDraftGuide, buildStyleBibleTopicsGuide } from "../src/director-plan-style-bibles.js";
import { memeInstructions } from "../src/director-plan-memes.js";
import { WorkflowService } from "../src/workflow.js";
import { buildDirectorPlanProviderFrames, mockDirectorPlanTurn, normalizeDirectorPlanTurnRequest } from "../src/director-plan.js";

const image = {
  id: "img-1",
  label: "图 1",
  kind: "image",
  name: "星.png",
  dataUrl: "data:image/png;base64,AQ=="
};
const thumb = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const creatorContext = { fixedCharacter: "小满，学生", vertical: "日常故事" };
const source = "这是星的二创形象，她也叫星宝。";
const card = {
  kind: "character",
  subject: "星",
  facet: "默认形象",
  detail: "星的圆脸睡衣造型",
  terms: [],
  aliases: ["星宝"],
  imageId: image.id,
  source,
  intent: "suggest"
};

async function setup(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "director-plan-library-"));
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

function turn(freeText, media = [], series = "星穹") {
  return { series, creatorContext, media, userInput: { freeText } };
}

test("同系列新规划：确认才入库，显式记住直接保存，聊天、成稿和改稿的引用对应实际请求", async (t) => {
  const open = await setup(t);
  const library = open();
  const captured = [];
  let next;
  const workflow = new WorkflowService({
    clients: {
      Gemini: {
        async requestCompletion(req) {
          captured.push(req);
          return { content: JSON.stringify(next), finishReason: "stop" };
        }
      }
    },
    stageDefaults: {
      storyPlanner: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 32768 }
    },
    directorPlanLibrary: library
  });
  async function ask(input, suggestions = []) {
    const { series, ...request } = input;
    next = {
      ...mockDirectorPlanTurn(normalizeDirectorPlanTurnRequest(request)),
      librarySuggestions: suggestions
    };
    return (await workflow.createDirectorPlanTurn(input)).planTurn;
  }

  const proposal = (await ask(turn(source, [image]), [card])).libraryOffers[0];
  assert.equal(proposal.saved, undefined);
  assert.deepEqual(library.current("星穹"), []); // An ignored or declined suggestion is never written.
  assert.throws(() => library.accept(proposal.ticket, "data:image/png;base64,Ag=="), /不一致/);
  library.accept(proposal.ticket, image.dataUrl);
  library.accept(proposal.ticket, image.dataUrl);
  assert.equal(library.current("星穹").length, 1);

  const command = "记住：星宝要叫刃二舅。";
  const setting = {
    kind: "setting",
    subject: "星宝与刃",
    facet: "称谓",
    detail: "星宝称刃为二舅。",
    source: command,
    terms: ["星", "刃"],
    aliases: [],
    imageId: "",
    intent: "remember"
  };
  const saved = await ask(turn(command), [setting]);
  assert.equal(saved.libraryOffers[0].saved, true);
  workflow.directorPlanLibrary = open(); // New service handle reads committed facts and image bytes.
  const follow = await ask(turn("给星宝写个新的日常故事。"));
  assert.equal(follow.libraryRefs.length, 2);
  assert.equal(captured.at(-1).frames, undefined);
  assert.ok(follow.libraryRefs.every((x) => !x.imageSent));
  assert.ok(captured.at(-1).prompt.includes(setting.detail));
  const visualTurn = await ask(turn("星宝穿睡衣的形象怎么拍？"));
  assert.equal(captured.at(-1).frames[0].dataUrl, image.dataUrl);
  assert.equal(visualTurn.libraryRefs.find((x) => x.imageSent).source, source);
  const state = { ...follow.planState, premise: "星宝出门找刃。" };
  const draft = {
    title: "找二舅",
    storyText: "小满看见星宝出门找刃。",
    estimatedSeconds: 30,
    suggestedFixedCharacter: "",
    suggestedVertical: "",
    dialogueLines: [],
    aiFilledDetails: [],
    notes: []
  };
  next = draft;
  const result = await workflow.createDirectorPlanDraft({ series: "星穹", creatorContext, planState: state });
  assert.equal(captured.at(-1).frames[0].dataUrl, image.dataUrl);
  assert.deepEqual(
    result.draft.libraryRefs.map((x) => x.id).sort(),
    follow.libraryRefs.map((x) => x.id).sort()
  );
  const revision = await workflow.createDirectorPlanDraft({
    series: "星穹",
    creatorContext,
    planState: state,
    existingDraft: { title: draft.title, storyText: draft.storyText },
    revisionInstruction: "只改台词"
  });
  assert.ok(revision.draft.libraryRefs.length);
  assert.ok(revision.draft.libraryRefs.every((x) => !x.imageSent));
  assert.equal(captured.at(-1).frames, undefined);
  assert.deepEqual((await ask(turn("来一集星宝和刃的故事", [], "另一个系列"))).libraryRefs, []);
  assert.deepEqual((await ask(turn("换个题材，拍一段雨后的星空。"))).libraryRefs, []);
});

test("默认形象更新保留历史引用，两份并发修改重新确认，命名造型单独使用", async (t) => {
  const lib = (await setup(t))();
  const input = normalizeDirectorPlanTurnRequest({
    creatorContext,
    media: [image],
    userInput: { freeText: source }
  });
  const one = lib.offer("甲", card, input, []);
  const two = lib.offer("甲", { ...card, detail: "新造型" }, input, []);
  lib.accept(one.ticket, image.dataUrl);
  const old = lib.current("甲")[0];
  const conflict = lib.accept(two.ticket, image.dataUrl);
  assert.ok(conflict.conflict);
  assert.equal(conflict.previous, card.detail);
  lib.accept(conflict.ticket, image.dataUrl);
  const uniform = { ...card, facet: "校服版", detail: "校服领口" };
  lib.accept(lib.offer("甲", uniform, input, lib.current("甲")).ticket, image.dataUrl);
  assert.equal(lib.current("甲").length, 2);
  assert.deepEqual([...lib.picture("甲", old.id).bytes], [1]);
  assert.equal(lib.picture("乙", old.id), undefined);
  assert.equal(
    lib.context("甲", { ...input, userInput: { freeText: "星穿校服版", answers: [] } }, true).refs[0].facet,
    "校服版"
  );
  assert.equal(lib.context("甲", input, true).refs[0].facet, "默认形象");
  const aliasUpdate = lib.offer(
    "甲",
    { ...card, subject: "星宝", aliases: [], imageId: "", detail: "袖口有月牙" },
    input,
    lib.current("甲")
  );
  assert.equal(aliasUpdate.subject, "星");
  assert.equal(aliasUpdate.previous, "新造型");
  lib.accept(aliasUpdate.ticket);
  const updatedLook = lib.current("甲").find((row) => row.facet === "默认形象");
  assert.deepEqual(updatedLook.aliases, ["星宝"]);
  assert.deepEqual([...lib.picture("甲", updatedLook.id).bytes], [1]);
  assert.throws(() => lib.accept(one.ticket + "x", image.dataUrl), /无效/);
});

test("保存意图核对作者原话，拒绝引用、否定、假设和询问", () => {
  for (const text of [
    "不要记住星的睡衣。",
    "如果我说记住星的睡衣。",
    "她说「记住星的睡衣」。",
    "她说：记住星的睡衣。",
    "我很难记住星的睡衣。",
    "你能记住星的睡衣吗？"
  ]) {
    assert.equal(explicitLibraryRequest("记住星的睡衣", text), false, text);
  }
  assert.equal(explicitLibraryRequest("记住：星穿黄色。", "记住：星穿黄色。"), true);
});

test("turn 与 draft 默认不塞入未点名的系列梗；仅作者点名的梗才进入候选且核对落笔原句", async t => {
  const lib = (await setup(t))();
  const spoken = "记住：买奶茶时可以让爻光在柜台按节拍摇茶。";
  const entry = { ...card, kind: "meme", subject: "爻光摇茶", facet: "用梗", imageId: "", source: spoken,
    detail: "让柜台后的爻光按节拍摇杯。", terms: ["奶茶", "点单"], aliases: [], intent: "remember",
    origin: "作者提供的联动梗", scene: "有人在茶饮柜台点单或等取餐", sourceRef: "" };
  let next;
  const requests = [];
  const workflow = new WorkflowService({ directorPlanLibrary: lib, clients: { Gemini: { async requestCompletion(req) {
    requests.push(req); return { content: JSON.stringify(next), finishReason: "stop" };
  } } }, stageDefaults: { storyPlanner: { provider: "Gemini", model: "gemini-4-argon", maxCompletionTokens: 32768 } } });
  async function ask(freeText, extras, series = "甲", libraryControl) {
    const input = { ...turn(freeText, [], series), ...(libraryControl ? { libraryControl } : {}) };
    const { series: _, libraryControl: __, ...request } = input;
    next = { ...mockDirectorPlanTurn(normalizeDirectorPlanTurnRequest(request)), librarySuggestions: [], ...extras };
    return (await workflow.createDirectorPlanTurn(input)).planTurn;
  }
  const first = await ask(spoken, { librarySuggestions: [entry] });
  assert.equal(first.libraryOffers[0].saved, true);
  const stored = lib.current("甲")[0];
  assert.equal(stored.kind, "meme");
  // 未点名 pinnedMemeIds 时，即使命中词「奶茶」，turn 也不主动把系列梗塞进上下文或 schema
  const unpinnedTurn = await ask("去买奶茶", {});
  assert.equal(unpinnedTurn.memeCandidateCount, 0);
  assert.deepEqual(unpinnedTurn.libraryRefs, []);
  assert.ok(!requests.at(-1).prompt.includes(entry.scene));
  assert.ok(!Object.hasOwn(requests.at(-1).responseSchema.schema.properties, "memeUses"));

  const quote = "爻光在柜台后踩着节拍摇杯。";
  const use = { id: stored.id, reason: "正在柜台前等饮品", quote };
  const pinControl = { pinnedMemeIds: [stored.id] };
  const tea = await ask("去买奶茶", { memeUses: [use], reply: quote }, "甲", pinControl);
  assert.ok(requests.at(-1).prompt.includes(entry.scene));
  assert.equal(tea.memeCandidateCount, 1);
  assert.equal(tea.libraryRefs[0].meme.origin, entry.origin);
  assert.equal(tea.libraryRefs[0].quote, quote);
  const excluded = await ask("这次只谈回家路上的风景。", { memeUses: [] }, "甲", pinControl);
  assert.equal(excluded.memeCandidateCount, 1);
  assert.deepEqual(excluded.libraryRefs, []);
  const elsewhere = await ask("去买奶茶", {}, "乙", pinControl);
  assert.deepEqual(elsewhere.libraryRefs, []);
  assert.equal(elsewhere.memeCandidateCount, 0);
  assert.ok(!requests.at(-1).prompt.includes(entry.scene));

  const draft = { title: "柜台前", storyText: "小满去买奶茶。" + quote, estimatedSeconds: 30,
    suggestedFixedCharacter: "", suggestedVertical: "", dialogueLines: [], aiFilledDetails: [], notes: [] };
  const draftInput = { series: "甲", creatorContext, planState: { ...tea.planState, premise: "小满想让今天过得特别一点。" } };
  // 未点名时 draft 同样不自动塞梗
  next = draft;
  const unpinnedDraft = (await workflow.createDirectorPlanDraft(draftInput)).draft;
  assert.equal(unpinnedDraft.memeCandidateCount, 0);
  assert.ok(!Object.hasOwn(requests.at(-1).responseSchema.schema.properties, "memeUses"));

  // 点名时 draft 注入候选并核对落笔原句
  next = { ...draft, memeUses: [use] };
  const firstDraft = (await workflow.createDirectorPlanDraft({ ...draftInput, libraryControl: pinControl })).draft;
  assert.equal(firstDraft.memeCandidateCount, 1);
  assert.equal(firstDraft.libraryRefs[0].id, stored.id);
  assert.deepEqual(requests.at(-1).responseSchema.schema.properties.memeUses.items.properties.id.enum, [stored.id]);
  next = { ...draft, storyText: "小满取走奶茶。", memeUses: [] };
  const revision = await workflow.createDirectorPlanDraft({
    ...draftInput,
    libraryControl: pinControl,
    existingDraft: { title: draft.title, storyText: draft.storyText },
    revisionInstruction: "删掉摇杯"
  });
  assert.deepEqual(revision.draft.libraryRefs, []);
  assert.equal(revision.draft.memeCandidateCount, 1);

  next = draft;
  await workflow.createDirectorPlanDraft({ ...draftInput, libraryControl: { ...pinControl, disableMemes: true } });
  assert.ok(!Object.hasOwn(requests.at(-1).responseSchema.schema.properties, "memeUses"));
  const video = { id: "vid-1", label: "视频 1", kind: "video", frames: [], thumbnailDataUrl: thumb };
  const files = new Map([[video.id, { fileUri: "https://example.com/file-one", mimeType: "video/mp4" }]]);
  const input = turn("本集不用梗", [video], "甲");
  const { series, ...request } = input;
  next = { ...mockDirectorPlanTurn(normalizeDirectorPlanTurnRequest(request, files)), librarySuggestions: [] };
  let prefix, cachedVideos;
  const session = {
    context: async (_model, system, videos) => {
      prefix = system;
      cachedVideos = videos;
      return "cachedContents/series";
    }
  };
  await workflow.createDirectorPlanTurn({ ...input, libraryControl: { disableMemes: true } }, files, session);
  assert.ok(prefix.includes("librarySuggestions"));
  assert.ok(!prefix.includes(memeInstructions), "禁用梗时系统提示词不附带梗录入指令");
  assert.equal(requests.at(-1).cachedContent, "cachedContents/series");
  assert.equal(requests.at(-1).systemPrompt, prefix);
  assert.equal(cachedVideos.length, 1);
  assert.deepEqual(requests.at(-1).frames, cachedVideos);
  assert.ok(!JSON.stringify(requests.at(-1)).includes(thumb));
  assert.ok(!requests.at(-1).responseSchema.schema.required.includes("memeUses"));
});

test("梗库默认不向规划和成稿倾倒候选，仅作者点名必用时附带该梗及配图", async t => {
  const lib = (await setup(t))();
  const series = "有图的梗库";
  const item = { ...card, kind: "meme", facet: "用梗", aliases: [], terms: ["奶茶"],
    meme: { origin: "作者提供", scene: "去柜台点单" } };
  const input = normalizeDirectorPlanTurnRequest({ creatorContext, media: [image], userInput: { freeText: "介绍一个系列梗" } });
  for (let n = 0; n < 12; n++) {
    const offer = lib.offer(series, { ...item, subject: "柜台笑话" + n, imageId: n === 0 ? image.id : "" }, input, []);
    assert.ok(lib.accept(offer.ticket, n === 0 ? image.dataUrl : undefined).saved);
  }
  const zero = lib.current(series).find(row => row.subject === "柜台笑话0");
  const contextFor = (freeText, control) => lib.context(series, normalizeDirectorPlanTurnRequest({ creatorContext, userInput: { freeText } }), true, control);
  const anyIdea = contextFor("周末的安排你来定");
  assert.equal(anyIdea.memeCandidates.length, 0);
  assert.equal(anyIdea.media.length, 0);
  const pinned = contextFor("去奶茶店", { pinnedMemeIds: [zero.id] });
  assert.equal(pinned.memeCandidates.length, 1);
  assert.equal(pinned.memeCandidates[0].id, zero.id);
  assert.equal(pinned.media.length, 1);
  assert.equal(pinned.media[0].name, image.name);
  assert.equal(pinned.memeCandidates.filter(m => m.imageSent).length, 1);
});

test("人物资料 terms 中写到其他角色名或别名时不会引发跨角色连环召回，地点设定和非角色触发词仍正常召回", async t => {
  const lib = (await setup(t))();
  const series = "跨角色召回隔离";
  const pic = n => "data:image/png;base64," + Buffer.from([n]).toString("base64");
  await lib.save({ series, kind: "character", subject: "星", facet: "性格与家庭定位", detail: "2-3岁幼年星，默认穿幽灵睡衣", aliases: ["星宝"], terms: ["星宝", "二舅", "小姨"], dataUrl: pic(1), imageName: "星.png" });
  await lib.save({ series, kind: "character", subject: "银狼", facet: "性格与家庭定位", detail: "爱打游戏的小姨", aliases: [], terms: ["刃", "刀哥", "点刀哥", "星宝"], dataUrl: pic(2), imageName: "银狼.png" });
  await lib.save({ series, kind: "character", subject: "刃", facet: "性格与家庭定位", detail: "沉默寡言的二舅", aliases: ["刀哥", "点刀哥"], terms: ["银狼", "刀哥", "点刀哥", "芝麻酥"], dataUrl: pic(3), imageName: "刃.png" });
  await lib.save({ series, kind: "character", subject: "流萤", facet: "默认形象", detail: "温柔照顾星宝", aliases: [], terms: ["星宝"], dataUrl: pic(4), imageName: "流萤.png" });
  await lib.save({ series, kind: "character", subject: "卡芙卡", facet: "性格与家庭定位", detail: "从容的大家长", aliases: [], terms: ["芝麻酥", "刃"], dataUrl: pic(5), imageName: "卡芙卡.png" });
  await lib.save({ series, kind: "setting", subject: "家里客厅", facet: "默认环境", detail: "茶几旁摆着游戏机和沙发", terms: ["银狼"] });

  const twoChar = lib.context(series, contextInput("2岁星穿着宽松日常小T恤，抱着空奶瓶找小姨银狼泡奶"), true);
  assert.deepEqual(
    twoChar.refs.map(r => `${r.kind}:${r.subject}`).sort(),
    ["character:星", "character:银狼", "setting:家里客厅"]
  );
  assert.deepEqual(twoChar.media.map(m => m.name).sort(), ["星.png", "银狼.png"]);
  assert.ok(twoChar.prompt.includes("作者本轮或右侧创作宇宙明确写出的外貌、服装与出场人物优先"));

  const aliasOnly = lib.context(series, contextInput("刀哥在厨房泡茶"), true);
  assert.deepEqual(aliasOnly.refs.map(r => `${r.kind}:${r.subject}`), ["character:刃"]);
  assert.deepEqual(aliasOnly.media.map(m => m.name), ["刃.png"]);
});

const fact = { series: "苇湾", kind: "character", subject: "林叔", facet: "默认形象", detail: "戴草帽" };
const joke = { series: fact.series, kind: "meme", subject: "看表", facet: "姿势", detail: "趁人转身看表",
  terms: ["点单"], meme: { origin: "作者提供", scene: "赶着赴约" } };
const contextInput = freeText => normalizeDirectorPlanTurnRequest({ creatorContext, userInput: { freeText } });

const voice = { audioDataUrl: "data:audio/wav;base64,AQIDBA==", audioName: "林叔.wav", audioDurationSeconds: 2 };

test("人物音色按修订保存、沿用、替换和清除，历史字节与其他系列隔离", async t => {
  const open = await setup(t), lib = open(), { series } = fact;
  const { item: first } = await lib.save({ ...fact, ...voice });
  const audioUrl = id => "/api/director-agent/plan/library/audio/" + id + "?series=" + encodeURIComponent(series);
  const metadata = item => [item.audioHash, item.audioName, item.audioMime, item.audioDurationSeconds, item.audioSizeBytes];
  assert.deepEqual(metadata(first), [createHash("sha256").update(voice.audioDataUrl).digest("hex"), voice.audioName, "audio/wav", 2, 4]);
  assert.equal(first.audioUrl, audioUrl(first.id));
  const { item: kept } = await lib.save({ ...fact, detail: "换了帽子", expectedId: first.id });
  assert.deepEqual(metadata(kept), metadata(first));
  assert.equal(kept.audioUrl, audioUrl(kept.id));
  const { item: replaced } = await lib.save({ ...fact, expectedId: kept.id, audioAction: "replace",
    audioDataUrl: "data:audio/mp4;base64,BQ", audioDurationSeconds: 15 });
  assert.deepEqual(metadata(replaced).slice(1), ["", "audio/mp4", 15, 1]);
  const { item: cleared } = await lib.save({ ...fact, expectedId: replaced.id, audioAction: "clear" });
  assert.deepEqual(metadata(cleared), ["", "", "", 0, 0]);
  assert.equal(cleared.audioUrl, "");
  const reopened = open();
  for (const id of [first.id, kept.id]) assert.deepEqual(reopened.audio(series, id).bytes, Uint8Array.of(1, 2, 3, 4));
  assert.deepEqual(reopened.audio(series, replaced.id).bytes, Uint8Array.of(5));
  assert.equal(reopened.audio(series, cleared.id), undefined);
  assert.equal(reopened.audio("其他系列", first.id), undefined);
  const { item: restored } = reopened.restore({ series, id: first.id, overwrite: true });
  const { item: setting } = await reopened.save({ ...fact, expectedId: restored.id, kind: "setting" });
  assert.deepEqual(metadata(setting), metadata(cleared));
  assert.equal(reopened.db.prepare("SELECT count(*) AS n FROM audios").get().n, 2);
});

test("参考音色只接受人物、支持的 MIME、规范 base64 和限定的字节数、时长及名称", async t => {
  const lib = (await setup(t))();
  const { maxAudioBytes, maxAudioDataUrlChars, maxNameChars, minAudioDurationSeconds, maxAudioDurationSeconds } = DIRECTOR_PLAN_MEDIA_LIMITS;
  assert.deepEqual([maxAudioBytes, maxAudioDataUrlChars, minAudioDurationSeconds, maxAudioDurationSeconds],
    [8 * 1024 * 1024, 11_500_000, 2, 15]);
  for (const nonCharacter of [{ ...fact, kind: "setting" }, joke]) {
    for (const fields of [{ audioAction: "replace" }, { audioDataUrl: voice.audioDataUrl }, { audioDurationSeconds: 3 }])
      await assert.rejects(lib.save({ ...nonCharacter, ...fields }), { name: "InputError", message: "仅人物资料可附带参考音色" });
  }
  for (const audioAction of ["keep", "clear"])
    await assert.rejects(lib.save({ ...fact, ...voice, audioAction }), { name: "InputError", message: "更换音色须使用 replace" });
  for (const audioDurationSeconds of [undefined, null, 1.99, 15.01, "2", Infinity, NaN])
    await assert.rejects(lib.save({ ...fact, ...voice, audioDurationSeconds }), InputError);
  for (const audioDataUrl of [undefined, null, "", "data:audio/wav;base64,", "data:audio/ogg;base64,AQ==",
    "data:audio/wav;base64,A", "data:audio/wav;base64,AR==", "data:audio/wav;base64,AQ=", "data:audio/wav;base64,@@",
    "data:audio/wav;base64," + Buffer.alloc(maxAudioBytes + 1).toString("base64"), "A".repeat(maxAudioDataUrlChars + 1)])
    await assert.rejects(lib.save({ ...fact, ...voice, audioAction: "replace", audioDataUrl }), InputError);
  for (const fields of [{ audioName: 2 }, { audioName: "音".repeat(maxNameChars + 1) }, { audioAction: "other" }])
    await assert.rejects(lib.save({ ...fact, ...voice, ...fields }), InputError);
  assert.deepEqual(lib.items(fact.series), []);
  assert.equal(lib.db.prepare("SELECT count(*) AS n FROM audios").get().n, 0);
  const { item } = await lib.save({ ...fact, ...voice, audioName: "音".repeat(maxNameChars),
    audioDataUrl: "data:audio/x-wav;base64," + Buffer.alloc(maxAudioBytes).toString("base64") });
  assert.equal(item.audioSizeBytes, maxAudioBytes);
});

test("角色提议重新确认后保留最新音色，规划上下文仅发送参考图，删除后重新建档从空音色开始", async t => {
  const lib = (await setup(t))(), { series } = fact;
  const original = (await lib.save({ ...fact, ...voice, dataUrl: image.dataUrl })).item;
  const input = contextInput(fact.subject);
  const suggest = () => lib.offer(series, { ...card, imageId: "", subject: fact.subject, detail: "总戴着帽子" }, input, lib.current(series));
  const offer = suggest();
  const updated = (await lib.save({ ...fact, expectedId: original.id, audioAction: "replace",
    audioName: "新音色.mp3", audioDataUrl: "data:audio/mpeg;base64,Aw==", audioDurationSeconds: 8.75 })).item;
  const conflict = lib.accept(offer.ticket);
  assert.equal(conflict.conflict, true);
  assert.equal(lib.accept(conflict.ticket).saved, true);
  const [saved] = lib.items(series);
  for (const key of ["audioHash", "audioName", "audioMime", "audioDurationSeconds", "audioSizeBytes"])
    assert.equal(saved[key], updated[key]);
  assert.deepEqual(lib.audio(series, saved.id).bytes, Uint8Array.of(3));
  const context = lib.context(series, input, true);
  assert.deepEqual(context.media.map(m => [m.kind, m.dataUrl]), [["image", image.dataUrl]]);
  assert.deepEqual(context.refs.map(r => r.id), [saved.id]);
  assert.doesNotMatch(JSON.stringify([context.refs, context.media, context.prompt]), /新音色|data:audio|audioHash/);
  lib.delete({ series, id: saved.id });
  assert.equal(lib.accept(suggest().ticket).saved, true);
  assert.equal(lib.items(series)[0].audioUrl, "");
});

test("withAudio 和 withImage 可组合，删除的带音色资料不进入选择列表", async t => {
  const lib = (await setup(t))(), { series } = fact;
  const both = (await lib.save({ ...fact, ...voice, dataUrl: image.dataUrl })).item;
  const audio = (await lib.save({ ...fact, ...voice, subject: "另一人物" })).item;
  await lib.save({ ...fact, kind: "setting", dataUrl: image.dataUrl });
  await lib.save(joke);
  const list = options => lib.items(series, true, options).map(row => row.id).sort();
  assert.deepEqual(list({ withAudio: true }), [both.id, audio.id].sort());
  assert.deepEqual(list({ withImage: true, withAudio: true }), [both.id]);
  lib.delete({ series, id: both.id });
  assert.deepEqual(list({ withAudio: true }), [audio.id]);
  assert.deepEqual(list({ withImage: true, withAudio: true }), []);
});

const clip = { id: "clip", kind: "video", label: "视频 2", name: "看表.mp4", frames: [],
  videoDataUrl: "data:video/mp4;base64,Aw==" };

test("视频梗提议与自动保存绑定出处缩略图；显式选图优先，缺图仍可保存", async t => {
  const open = await setup(t);
  const lib = open();
  const author = "记住：等人时偷偷看表。";
  const other = { ...clip, id: "other", label: "视频 1", thumbnailDataUrl: image.dataUrl };
  function offer(series, intent, video, imageId = "") {
    const input = normalizeDirectorPlanTurnRequest({ creatorContext, userInput: { freeText: author }, media: [other, video, image] });
    const [item] = validateSuggestions([{ ...card, kind: "meme", subject: "看表", origin: "作者演示", scene: "等人赴约",
      source: author, sourceRef: clip.id, terms: ["看表"], imageId, intent }], input);
    return lib.offer(series, item, input, lib.current(series));
  }
  const video = { ...clip, thumbnailDataUrl: thumb };
  const saved = offer("自动", "remember", video);
  assert.equal(saved.saved, true);
  assert.equal(saved.thumbnailMediaId, clip.id);
  const reopened = open();
  const [row] = reopened.items("自动");
  assert.equal(row.imageName, "看表.mp4 缩略图");
  assert.equal(row.imageUrl, "/api/director-agent/plan/library/image/" + row.id + "?series=" + encodeURIComponent("自动"));
  const picture = reopened.picture("自动", row.id);
  assert.equal(picture.mime, "image/gif");
  assert.deepEqual(Buffer.from(picture.bytes), Buffer.from(thumb.split(",")[1], "base64"));
  const raw = JSON.parse(lib.db.prepare("SELECT data FROM revisions WHERE id=?").get(row.id).data);
  assert.deepEqual(raw.meme, { origin: "作者演示", scene: "等人赴约", videoName: clip.name, status: "active" });
  assert.ok(!Object.hasOwn(raw, "sourceVideoId") && !Object.hasOwn(raw, "thumbnailMediaId"));

  const proposed = offer("待确认", "suggest", { ...video, name: "" });
  assert.equal(proposed.imageId, "");
  assert.equal(proposed.thumbnailMediaId, clip.id);
  assert.equal(proposed.imageName, clip.label + " 缩略图");
  assert.throws(() => lib.accept(proposed.ticket, image.dataUrl), /不一致/u);
  assert.deepEqual(lib.items("待确认"), []);
  assert.equal(lib.accept(proposed.ticket, thumb).saved, true);
  assert.equal(lib.items("待确认")[0].imageHash, row.imageHash);

  const picked = offer("指定图", "remember", video, image.id);
  assert.ok(!Object.hasOwn(picked, "thumbnailMediaId"));
  assert.equal(picked.imageName, image.name);
  assert.deepEqual([...lib.picture("指定图", lib.items("指定图")[0].id).bytes], [1]);
  const without = offer("无图", "remember", clip);
  assert.equal(without.saved, true);
  assert.ok(!Object.hasOwn(without, "thumbnailMediaId"));
  assert.equal(lib.items("无图")[0].imageUrl, "");
});

test("切换视频缩略图不会改变提供给模型的原视频、Gemini 文件引用或采样帧", () => {
  const frames = [{ timestamp: 1, dataUrl: image.dataUrl }];
  const file = new Map([[clip.id, { fileUri: "https://example.com/video", mimeType: "video/mp4" }]]);
  for (const [provider, video, originals] of [
    ["Gemini", clip], ["Gemini", { ...clip, videoDataUrl: "" }, file], ["MiMo", { ...clip, videoDataUrl: "", frames }]
  ]) {
    const parts = (asset) => {
      const input = normalizeDirectorPlanTurnRequest({ creatorContext, userInput: { freeText: "参考动作" }, media: [asset] }, originals);
      return buildDirectorPlanProviderFrames(input.media, { provider });
    };
    const expected = parts(video);
    assert.equal(expected.length, 1);
    assert.deepEqual(parts({ ...video, thumbnailDataUrl: thumb }), expected);
  }
});

test("withImage 只列当前有图资料，includeArchived 可加入有图的归档梗", async t => {
  const lib = (await setup(t))();
  const { series } = fact;
  const { item: drawn } = await lib.save({ ...fact, dataUrl: image.dataUrl, aliases: ["阿叔"], alwaysInclude: true });
  await lib.save({ ...fact, subject: "无图角色" });
  const { item: removed } = await lib.save({ ...fact, subject: "旧角色", dataUrl: image.dataUrl });
  lib.delete({ series, id: removed.id });
  const { item: archived } = await lib.save({ ...joke, dataUrl: thumb, meme: { ...joke.meme, status: "archived" } });
  await lib.save({ ...fact, series: "另一个系列", dataUrl: image.dataUrl });
  assert.deepEqual(lib.items(series, false, { withImage: true }), [drawn]);
  assert.deepEqual(lib.items(series, true, { withImage: true }), [drawn, archived]);
  assert.equal(lib.items(series, true).length, 4);
});

test("旧 SQLite 原样打开，默认值、图片、历史使用记录与系列配置重开后可读", async t => {
  const open = await setup(t);
  const lib = open();
  const old = new DatabaseSync(lib.file);
  old.exec(`CREATE TABLE series(name TEXT PRIMARY KEY);
    CREATE TABLE pictures(hash TEXT PRIMARY KEY,mime TEXT NOT NULL,bytes BLOB NOT NULL);
    CREATE TABLE revisions(seq INTEGER PRIMARY KEY,id TEXT UNIQUE NOT NULL,series TEXT NOT NULL,
      kind TEXT NOT NULL,subject TEXT NOT NULL,facet TEXT NOT NULL,data TEXT NOT NULL)`);
  old.prepare("INSERT INTO series VALUES(?)").run(joke.series);
  old.prepare("INSERT INTO pictures VALUES(?,?,?)").run("old-hash", "image/png", Buffer.from([9]));
  const data = JSON.stringify({ ...joke, id: "legacy", facet: "用梗", aliases: [], source: "出处", imageHash: "old-hash", imageName: "旧.png" });
  old.prepare("INSERT INTO revisions(id,series,kind,subject,facet,data) VALUES(?,?,?,?,?,?)")
    .run("legacy", joke.series, "meme", joke.subject, "用梗", data);
  const schema = old.prepare("SELECT sql FROM sqlite_master WHERE name='revisions'").get().sql;
  old.close();

  const [item] = lib.items(joke.series);
  assert.deepEqual([item.audioUrl, item.audioName, item.audioMime, item.audioDurationSeconds, item.audioSizeBytes], ["", "", "", 0, 0]);
  assert.deepEqual([item.deleted, item.alwaysInclude, item.updatedAt, item.meme.status, item.meme.useCount], [false, false, "", "active", 0]);
  assert.equal(lib.seriesInfo().meta[joke.series].counts.meme, 1);
  assert.deepEqual(lib.picture(joke.series, "legacy").bytes, Uint8Array.of(9));
  lib.recordMemeUse({ series: joke.series, memeIds: ["legacy"], episodeTitle: "老一集" });
  const { item: edited } = await lib.save({ ...joke, expectedId: "legacy", subject: "换了梗名" });
  assert.equal(edited.meme.useCount, 1);
  lib.setProfile({ series: joke.series, profile: creatorContext });
  const reopened = open();
  assert.equal(reopened.seriesInfo().meta[joke.series].profile.fixedCharacter, creatorContext.fixedCharacter);
  assert.equal(reopened.items(joke.series)[0].meme.lastEpisodeTitle, "老一集");
  assert.equal(reopened.db.prepare("SELECT data FROM revisions WHERE id='legacy'").get().data, data);
  assert.equal(reopened.db.prepare("SELECT sql FROM sqlite_master WHERE name='revisions'").get().sql, schema);
  assert.deepEqual(reopened.picture(joke.series, edited.id).bytes, Uint8Array.of(9));
});

test("手动编辑与跨槽覆盖是原子追加，删除、恢复和换图都保留旧版本", async t => {
  const open = await setup(t);
  const lib = open(), other = open();
  const { series } = fact;
  const { item: original } = await lib.save({ ...fact, dataUrl: image.dataUrl, imageName: image.name });
  assert.equal(new Date(original.updatedAt).toISOString(), original.updatedAt);
  const dest = { ...fact, kind: "setting", subject: "店门", facet: "规矩" };
  const { item: target } = await other.save(dest);
  const count = () => lib.db.prepare("SELECT count(*) AS n FROM revisions").get().n;
  assert.deepEqual(await lib.save(fact), { conflict: true, existing: original });
  assert.deepEqual(await lib.save({ ...dest, expectedId: original.id }), { conflict: true, existing: target });
  assert.equal(count(), 2);
  const { item: moved } = await lib.save({ ...dest, expectedId: original.id, overwrite: true });
  assert.equal(moved.imageHash, original.imageHash);
  const tombstone = lib.items(series, true).find(r => r.deleted);
  assert.deepEqual(await other.save({ ...fact, expectedId: original.id, overwrite: true }), { conflict: true, existing: tombstone });
  assert.equal(count(), 4);
  assert.equal(lib.items(series).length, 1);
  assert.deepEqual(lib.seriesInfo().meta[series].counts, { character: 0, setting: 1, meme: 0 });

  const { item: cleared } = await lib.save({ ...dest, expectedId: moved.id, imageAction: "clear" });
  assert.deepEqual([cleared.imageHash, cleared.imageName, cleared.imageUrl], ["", "", ""]);
  const { item: replaced } = await lib.save({ ...dest, expectedId: cleared.id, imageAction: "replace", dataUrl: "data:image/png;base64,Ag==" });
  assert.deepEqual(lib.picture(series, replaced.id).bytes, Uint8Array.of(2));
  for (const id of [original.id, moved.id, tombstone.id]) assert.deepEqual(lib.picture(series, id).bytes, Uint8Array.of(1));
  assert.throws(() => lib.delete({ series, id: moved.id }), error => error.httpStatus === 409);
  const deleted = lib.delete({ series, id: replaced.id });
  assert.deepEqual(lib.items(series), []);
  const restored = lib.restore({ series, id: deleted.id }).item;
  assert.equal(restored.deleted, false);
  assert.deepEqual(lib.restore({ series, id: moved.id }), { conflict: true, existing: restored });
  assert.deepEqual(lib.picture(series, lib.restore({ series, id: moved.id, overwrite: true }).item.id).bytes, Uint8Array.of(1));
  assert.equal(lib.restore({ series, id: original.id }).item.subject, fact.subject);
  assert.throws(() => lib.restore({ series: "乙", id: original.id }), InputError);
});

test("六条常驻优先召回并共享十条事实和图片配额，超限恢复回滚", async t => {
  const lib = (await setup(t))();
  const { series } = fact;
  const pins = [];
  for (let i = 0; i < 6; i++) {
    pins.push((await lib.save({ ...fact, facet: "造型" + i, alwaysInclude: true,
      dataUrl: "data:image/png;base64," + Buffer.from([i]).toString("base64") })).item);
  }
  const extra = { ...fact, kind: "setting", subject: "货栈", alwaysInclude: true };
  await assert.rejects(lib.save(extra), /6 条/);
  const tombstone = lib.delete({ series, id: pins[0].id });
  const seventh = (await lib.save(extra)).item;
  assert.throws(() => lib.restore({ series, id: tombstone.id }), /6 条/);
  assert.equal(lib.items(series).length, 6);
  assert.equal(lib.items(series, true).find(row => row.deleted).id, tombstone.id);
  for (let n = 0; n < 12; n++) await lib.save({ ...fact, subject: "邻居" + n, terms: ["走亲戚"] });
  const context = lib.context(series, contextInput("走亲戚"), true);
  assert.equal(context.refs.length, 10);
  assert.deepEqual(new Set(context.refs.slice(0, 6).map(r => r.id)), new Set([...pins.slice(1), seventh].map(r => r.id)));
  assert.equal(context.media.length, 1);
  assert.equal(context.refs.filter(r => r.imageSent).length, 1);
  assert.equal(new Set(context.refs.map(r => r.id)).size, 10);
  const media = Array.from({ length: 6 }, (_, n) => ({ ...image, id: "image-" + n }));
  assert.equal(lib.context(series, { ...contextInput("走亲戚"), media }, true).media.length, 0);

  const input = contextInput("换袖口颜色");
  const offer = lib.offer(series, { ...card, imageId: "", subject: fact.subject, facet: pins[1].facet }, input, lib.current(series));
  lib.accept(offer.ticket);
  assert.equal(lib.items(series).find(row => row.facet === pins[1].facet).alwaysInclude, true);
});

test("context 仅透传作者点名的有效梗（含已归档）并附带使用统计，未点名或禁用时清空", async t => {
  const lib = (await setup(t))();
  const { series } = joke;
  const rows = [];
  const save = async (n, options = {}) => (await lib.save({ ...joke, subject: "手势" + n,
    detail: "演法" + n, terms: n < 11 ? ["赶集"] : ["散场"], ...options })).item;
  const archived = await save("归档", { meme: { ...joke.meme, status: "archived" } });
  const deleted = await save("已删");
  lib.delete({ series, id: deleted.id });
  const foreign = await save("外部", { series: "乙" });
  const read = (control, word = "赶集") => lib.context(series, contextInput(word), false, control);
  const cards = ctx => JSON.parse(ctx.prompt.split("本集作者点名参考的系列梗（写作素材）：\n")[1].split("\n")[0]);
  for (let i = 0; i < 20; i++) rows.push(await save(i));
  // 未点名时，即便梗库有 20 条且命中词「赶集」，也不自动倾倒
  assert.deepEqual(read({}).memeCandidates, []);
  assert.equal(read({}).prompt, "");

  // 点名已归档 + 已删 + 外系列：仅保留当前系列未删除的已点名梗
  const control = { pinnedMemeIds: [archived.id, deleted.id, foreign.id] };
  const pinnedOnly = cards(read(control));
  assert.equal(pinnedOnly.length, 1);
  assert.equal(pinnedOnly[0].id, archived.id);
  assert.equal(pinnedOnly[0].pinned, true);
  assert.ok(pinnedOnly[0].delivery);

  lib.recordMemeUse({ series, episodeTitle: "赶早集", memeIds: [rows[19].id] });
  const used = cards(read({ pinnedMemeIds: [archived.id, rows[19].id] }));
  assert.deepEqual(used.map(c => c.id), [archived.id, rows[19].id]);
  assert.equal(used[1].useCount, 1);
  assert.ok(Date.parse(used[1].lastUsed));

  const off = read({ ...control, disableMemes: true });
  assert.deepEqual(off.memeCandidates, []);
  assert.equal(off.prompt, "");
});

test("使用记录按修订归属，批内去重，换名后收录旧引用，混入非法 id 时全部回滚", async t => {
  const lib = (await setup(t))();
  const { series } = joke;
  const one = (await lib.save(joke)).item;
  const foreign = (await lib.save({ ...joke, series: "乙" })).item;
  const character = (await lib.save(fact)).item;
  const use = (ids, episodeTitle = "第一集") => lib.recordMemeUse({ series, memeIds: ids, episodeTitle });
  assert.deepEqual(use([one.id, one.id]), { recorded: 1 });
  for (const id of [foreign.id, character.id, "missing"]) assert.throws(() => use([one.id, id]), InputError);
  assert.throws(() => use(Array.from({ length: 11 }, (_, i) => "id" + i)), /10 条/);
  const moved = (await lib.save({ ...joke, expectedId: one.id, subject: "新名字" })).item;
  use([one.id], "第二集");
  const newOccupant = (await lib.save(joke)).item;
  assert.equal(newOccupant.meme.useCount, 0);
  const tracked = lib.items(series).find(row => row.id === moved.id);
  assert.equal(tracked.meme.useCount, 2);
  assert.equal(tracked.meme.lastEpisodeTitle, "第二集");
  assert.ok(Date.parse(tracked.meme.lastUsedAt));
  assert.equal(lib.items("乙")[0].meme.useCount, 0);
});

test("手动表单校验字段、图片与出处；梗的栏位和常驻值由服务端确定", async t => {
  const lib = (await setup(t))();
  for (const bad of [
    { subject: " " }, { kind: "other" }, { detail: "x".repeat(701) }, { terms: [""] }, { aliases: null },
    { terms: Array(13).fill("x") }, { source: 1 }, { overwrite: 1 }, { expectedId: "" },
    { imageAction: "unknown" }, { imageAction: "replace" }, { dataUrl: "data:image/png;base64,A===" },
    { imageAction: "clear", dataUrl: image.dataUrl }, { alwaysInclude: "true" }, { extra: true }
  ]) await assert.rejects(lib.save({ ...fact, ...bad }), InputError);
  for (const bad of [
    { terms: [] }, { meme: {} }, { meme: { ...joke.meme, scene: 42 } },
    { meme: { ...joke.meme, url: "file:///path" } }, { meme: { ...joke.meme, status: "hidden" } }
  ]) await assert.rejects(lib.save({ ...joke, ...bad }), InputError);
  const url = "https://example.com/clip";
  const { item } = await lib.save({ ...joke, alwaysInclude: true, meme: { ...joke.meme, url, videoName: "原片.mp4" } });
  assert.equal(item.facet, "用梗");
  assert.equal(item.alwaysInclude, false);
  assert.equal(item.meme.title, url);
  const updated = (await lib.save({ ...joke, expectedId: item.id })).item;
  assert.equal(updated.meme.url, url);
  assert.equal(updated.meme.videoName, "原片.mp4");
});

test("系列风格圣经持久化、禁用隔离与 topicsContext 聚合", async t => {
  const open = await setup(t);
  const lib = open();
  const series = "星穹圣经测试";
  const preset = BUILTIN_STYLE_BIBLE_PRESETS[0];
  assert.ok(preset && preset.id === "comedy-contrast-45ep");

  const libInput = (word = "买菜") => ({ creatorContext, media: [], userInput: { freeText: word, answers: [] } });
  const info0 = lib.seriesInfo();
  assert.ok(info0.styleBiblePresets.some(p => p.id === preset.id));
  assert.equal(lib.getStyleBible(series), null);
  assert.equal(lib.context(series, libInput("你好"), false).styleBible, null);

  for (const bad of [
    { series, styleBible: { title: "", content: "正文" } },
    { series, styleBible: { title: "标题", content: " " } },
    { series, styleBible: { title: "标题", content: "正文", extra: 1 } },
    { series, styleBible: { title: "标题", content: "正文", enabled: "yes" } }
  ]) {
    assert.throws(() => lib.setStyleBible(bad), InputError);
  }

  const saved = lib.setStyleBible({
    series,
    styleBible: { presetId: preset.id, title: preset.title, content: preset.content, enabled: true }
  });
  assert.equal(saved.styleBible.title, preset.title);
  assert.equal(saved.styleBible.enabled, true);

  // 重开 SQLite 后依然可读
  const reopened = open();
  assert.equal(reopened.getStyleBible(series).content, preset.content);
  assert.equal(reopened.seriesInfo().styleBibles[series].title, preset.title);

  // 开启时 context 与 topicsContext 均带入圣经；disableStyleBible=true 或 enabled=false 时完全不注入
  const ctxOn = reopened.context(series, libInput("买菜"), false);
  assert.equal(ctxOn.styleBible.title, preset.title);
  assert.ok(ctxOn.prompt.includes(preset.content));

  const ctxPaused = reopened.context(series, libInput("买菜"), false, { disableStyleBible: true });
  assert.equal(ctxPaused.styleBible, null);
  assert.equal(ctxPaused.prompt.includes(preset.content), false);

  await reopened.save({ ...fact, series });
  await reopened.save({ ...joke, series });
  const topicCtx = reopened.topicsContext(series);
  assert.equal(topicCtx.counts.character, 1);
  assert.equal(topicCtx.counts.meme, 1);
  assert.equal(topicCtx.styleBible.title, preset.title);
  assert.ok(topicCtx.prompt.includes(fact.detail));
  assert.ok(topicCtx.prompt.includes(joke.detail));
  assert.ok(topicCtx.prompt.includes(preset.content));

  const topicNoMeme = reopened.topicsContext(series, { disableMemes: true, disableStyleBible: true });
  assert.equal(topicNoMeme.counts.meme, 0);
  assert.equal(topicNoMeme.styleBible, null);
  assert.equal(topicNoMeme.prompt.includes(joke.detail), false);
  assert.equal(topicNoMeme.prompt.includes(preset.content), false);

  // 停用与清除
  reopened.setStyleBible({ series, styleBible: { title: preset.title, content: preset.content, enabled: false } });
  assert.equal(reopened.context(series, libInput("买菜"), false).styleBible, null);
  assert.deepEqual(reopened.setStyleBible({ series, styleBible: null }), { series, styleBible: null });
  assert.equal(reopened.getStyleBible(series), null);
});

test("topicsContext 精简超长圣经、过滤参考音色、轮换梗库并把梗素材放在圣经之后", async t => {
  const lib = (await setup(t))();
  const series = "星铁回放";
  const longBible = [
    "1. 系列定位\n一句话定位：冷面角色放进生活鸡毛蒜皮里产生高密度温差反差。\n基调与节奏：轻快荒诞、零说教无内耗。",
    "2. 常驻角色小传与人设边界\n" + "某角色小传档案细节。".repeat(320),
    "3. 选题与前 5 秒钩子公式\n标题规律：短促抓人。\n" + "前 5 秒视觉立钩说明。".repeat(40),
    "4. 叙事与喜剧推进机制\n四拍微喜剧弧光：立钩、错位、升级、回旋镖定格。\n" + "升级力学细节。".repeat(60),
    "5. 对白与留白规范\n极简口语短平快，善用静音气口。",
    "6. 标准分场剧本格式\n场号行：**1　内　客厅　日　（0–18 秒）**",
    "7. 严禁出现的普通 AI 套路（Anti-Patterns）\n严禁机械复读老梗、严禁慢热铺垫、严禁强行包饺子说教。",
    "8. 原创角色与新 IP 迁移法则\n核心原则：从角色职业与日常痛点提取原生道具，不要照抄旧梗。",
    "完整剧本：\n1　内　客厅　日　（0–30 秒）\n" + "示范剧本甲长段落。".repeat(250),
    "完整剧本 2：\n1　内　客厅　夜　（0–30 秒）\n" + "示范剧本乙长段落。".repeat(250)
  ].join("\n");

  const guide = buildStyleBibleTopicsGuide({ title: "长圣经", content: longBible, enabled: true });
  assert.ok(guide.length > 0 && guide.length <= STYLE_BIBLE_TOPICS_MAX_CHARS);
  assert.ok(guide.includes("系列定位"));
  assert.ok(guide.includes("常驻角色小传与人设边界"));
  assert.ok(guide.includes("角色小传档案细节"));
  assert.ok(!guide.includes("严禁出现的普通 AI 套路"), "预防性反模式清单应从选题圣经中剥离");
  assert.ok(!guide.includes("完整剧本"));
  assert.ok(!guide.includes("标准分场剧本格式"));

  lib.setStyleBible({ series, styleBible: { title: "12000字长圣经", content: longBible, enabled: true } });

  // 人物：较旧的文字栏位 + 较新的参考音色；另有纯音色角色
  await lib.save({ series, kind: "character", subject: "流萤", facet: "默认形象", detail: "常穿发箍幽灵睡衣，温柔治愈。" });
  await lib.save({ series, kind: "character", subject: "流萤", facet: "学生服", detail: "上学时穿学生服，拿草莓蛋糕投喂。" });
  await lib.save({ series, kind: "character", subject: "流萤", facet: "参考音色", ...voice, audioName: "03_流萤_关于刃.wav", detail: "流萤 的参考音色（03_流萤_关于刃.wav）" });
  await lib.save({ series, kind: "character", subject: "流萤", facet: "参考音色 2", ...voice, audioName: "03b_流萤.wav", detail: "流萤 的参考音色（03b_流萤.wav）" });
  await lib.save({ series, kind: "character", subject: "纯音色路人", facet: "参考音色", ...voice, audioName: "99_路人.wav", detail: "纯音色路人 的参考音色（99_路人.wav）" });

  // 写入 25 条 useCount=0 的梗，并置顶其中 1 条
  const memes = [];
  for (let i = 0; i < 25; i++) {
    const saved = (await lib.save({
      series,
      kind: "meme",
      subject: `系列梗-${String(i).padStart(2, "0")}`,
      detail: `梗用法-${i}`,
      terms: [`词${i}`],
      meme: { origin: "测试", scene: `场景-${i}` }
    })).item;
    memes.push(saved);
  }
  const pinnedId = memes[0].id;

  const ctxA = lib.topicsContext(series, { pinnedMemeIds: [pinnedId], random: () => 0.11 });
  const ctxB = lib.topicsContext(series, { pinnedMemeIds: [pinnedId], random: () => 0.89 });

  assert.equal(ctxA.counts.character, 2);
  assert.equal(ctxA.counts.meme, 25);
  assert.ok(!ctxA.prompt.includes("03_流萤_关于刃.wav"));
  assert.ok(!ctxA.prompt.includes("99_路人.wav"));
  assert.ok(ctxA.prompt.includes("默认形象：常穿发箍幽灵睡衣"));
  assert.ok(ctxA.prompt.includes("学生服：上学时穿学生服"));
  assert.ok(!ctxA.prompt.includes("示范剧本甲长段落"));

  const bibleIdx = ctxA.prompt.indexOf("选题风格参考");
  const memeIdx = ctxA.prompt.indexOf("本系列可用梗素材");
  assert.ok(bibleIdx > 0 && memeIdx > bibleIdx, "梗素材应放在风格圣经之后以免被淹没");

  const extractMemes = (prompt) => JSON.parse(prompt.split("## 本系列可用梗素材")[1].split("\n")[1]);
  const listA = extractMemes(ctxA.prompt);
  const listB = extractMemes(ctxB.prompt);
  assert.equal(listA.length, 18);
  assert.equal(listB.length, 18);
  assert.equal(listA[0].name, "系列梗-00");
  assert.equal(listA[0].pinned, true);
  assert.equal(listB[0].name, "系列梗-00");
  assert.notDeepEqual(listA.map(m => m.name), listB.map(m => m.name), "未使用梗应在轮换中切换");
  const unionNames = new Set([...listA, ...listB].map(m => m.name));

  // onlyPinnedMemes=true（选题降噪默认模式）：未置顶时不灌入外部梗，置顶时仅注入置顶梗
  const ctxCleanNoPin = lib.topicsContext(series, { onlyPinnedMemes: true });
  assert.equal(ctxCleanNoPin.counts.meme, 25);
  assert.equal(ctxCleanNoPin.prompt.includes("## 本系列可用梗素材"), false);
  const ctxCleanWithPin = lib.topicsContext(series, { pinnedMemeIds: [pinnedId], onlyPinnedMemes: true });
  const pinnedOnlyList = extractMemes(ctxCleanWithPin.prompt);
  assert.equal(pinnedOnlyList.length, 1);
  assert.equal(pinnedOnlyList[0].name, "系列梗-00");
  assert.equal(pinnedOnlyList[0].pinned, true);
  assert.ok(unionNames.size > 18, "跨批次应能覆盖原本被截断的旧梗");

  // context() 用于 draft：剥离末尾长范例剧本以防锚死不同题材的新故事，保留定位/红线/分场规范与 SQLite 原文；梗按需点名注入并放在圣经之后
  const draftCtx = lib.context(series, { creatorContext, media: [], userInput: { freeText: "流萤出场", answers: [] } }, false);
  assert.ok(draftCtx.prompt.includes("风格参考"));
  assert.ok(draftCtx.prompt.includes("标准分场剧本格式"));
  assert.ok(!draftCtx.prompt.includes("严禁出现的普通 AI 套路"), "预防性反模式清单应从成稿圣经中剥离");
  assert.ok(!draftCtx.prompt.includes("示范剧本甲长段落"));
  assert.ok(!draftCtx.prompt.includes("03_流萤_关于刃.wav"));
  assert.ok(draftCtx.refs.every(r => !/^参考音色/u.test(r.facet)));
  assert.equal(draftCtx.memeCandidates.length, 0);

  const draftPinnedCtx = lib.context(
    series,
    { creatorContext, media: [], userInput: { freeText: "流萤出场", answers: [] } },
    false,
    { pinnedMemeIds: [pinnedId] }
  );
  const draftBibleIdx = draftPinnedCtx.prompt.indexOf("风格参考");
  const draftMemeIdx = draftPinnedCtx.prompt.indexOf("本集作者点名参考的系列梗（写作素材）");
  assert.ok(draftBibleIdx > 0 && draftMemeIdx > draftBibleIdx, "draft 中点名梗素材应放在风格参考之后");
  assert.ok(lib.getStyleBible(series).content.includes("示范剧本甲长段落"), "SQLite 原始圣经保持完整未修改");
  assert.equal(buildStyleBibleDraftGuide(BUILTIN_STYLE_BIBLE_PRESETS[0]), BUILTIN_STYLE_BIBLE_PRESETS[0].content);

  // 风格圣经按当前系列角色名单自动提纯：过滤无关剧组角色小传，释放预算给喜剧语法与本班底化学反应
  const multiCastBible = [
    "1. 系列定位\n高反差轻喜剧。",
    "2. 常驻角色小传与人设边界",
    "刃（星核猎手班底）（冷面猫奴）\n反差魅力：表面酷哥实则双标护猫。\nOOC 红线：绝不写成话痨。",
    "星宝 / 小星（星核猎手班底）（直球幼崽）\n反差魅力：奶音直球拿捏长辈。\nOOC 红线：绝不写成恶意熊孩子。",
    "哥伦比娅 / 小鸽子 / 月神（愚人众班底）（天然黑吃货）\n反差魅力：高冷月神实则吃货。\nOOC 红线：绝不大喊大叫。",
    "桑多涅（愚人众班底）（易燃傲娇）\n反差魅力：嘴硬心软一秒炸毛。\nOOC 红线：保留傲娇底色。",
    "3. 叙事与喜剧推进机制\n四拍微喜剧弧光与回旋镖闭环。"
  ].join("\n");
  const filteredForHsr = buildStyleBibleTopicsGuide(
    { title: "跨班底圣经", content: multiCastBible, enabled: true },
    { characterNames: ["星", "刃"] }
  );
  assert.ok(filteredForHsr.includes("刃（星核猎手班底）"));
  assert.ok(filteredForHsr.includes("星宝 / 小星"));
  assert.ok(!filteredForHsr.includes("哥伦比娅"), "应过滤掉无关剧组的角色小传");
  assert.ok(!filteredForHsr.includes("桑多涅"), "应过滤掉无关剧组的角色小传");
  assert.ok(filteredForHsr.includes("叙事与喜剧推进机制"));

  const filteredForOriginal = buildStyleBibleDraftGuide(
    { title: "跨班底圣经", content: multiCastBible, enabled: true },
    { characterNames: ["阿岚", "小满"] }
  );
  assert.ok(!filteredForOriginal.includes("哥伦比娅"));
  assert.ok(!filteredForOriginal.includes("刃（星核猎手班底）"));
  assert.ok(filteredForOriginal.includes("独立角色班底"));
  assert.ok(filteredForOriginal.includes("叙事与喜剧推进机制"));

  // context() 用于 turn：保留角色小传、对白与禁区红线（只剥离末尾示范剧本）且纯剧情对话不自动附人物资料图
  const turnCtx = lib.context(series, { creatorContext, media: [], userInput: { freeText: "流萤出场", answers: [] } }, true, { mode: "turn" });
  assert.ok(turnCtx.prompt.includes("常驻角色小传与人设边界"));
  assert.ok(turnCtx.prompt.includes("对白与留白规范"));
  assert.ok(!turnCtx.prompt.includes("示范剧本甲长段落"));
  assert.equal(turnCtx.media.length, 0);
  assert.equal(turnCtx.memeCandidates.length, 0);
});

test("梗模具字段（meaning / pattern / variants）持久化、归档保留、校验拦截及点名透传与查梗上下文", async t => {
  const lib = (await setup(t))();
  const series = "梗工坊系列";
  await lib.save({ series, kind: "character", subject: "刃", facet: "默认形象", detail: "沉默寡言的二舅，说话肃杀。", aliases: ["刀哥"] });
  await lib.save({ series, kind: "character", subject: "刃", facet: "参考音色", ...voice, audioName: "01_刃.wav", detail: "刃的参考音色" });
  await lib.save({ series, kind: "setting", subject: "客厅电子秤", facet: "常驻道具", detail: "肥猫每次上秤都会数字跳动。" });

  const variants = [
    { name: "瘦来！", axis: "谐音替字", angle: "给肥猫称重或减肥时", delivery: "刃盯着电子秤低喝一声「瘦来！」，电子秤反而往上涨了两格。" },
    { name: "奶来！", axis: "人设错位", angle: "幼年星抱着空奶瓶催小姨", delivery: "星学着大人的肃杀腔调举起空奶瓶郑重一喊「奶来！」。" }
  ];
  const saved = (await lib.save({
    series,
    kind: "meme",
    subject: "寿来",
    detail: variants[0].delivery,
    terms: ["称重", "许愿", "谐音"],
    meme: {
      origin: "网络与二创谐音召唤梗",
      scene: "角色用最严肃的语气祈求一件极其日常的小事",
      meaning: "用隆重召唤口号反衬鸡毛蒜皮的日常执念",
      pattern: "「X来！」——同音替字 + 严肃召唤腔调配生活小愿望",
      variants
    }
  })).item;

  assert.equal(saved.meme.meaning, "用隆重召唤口号反衬鸡毛蒜皮的日常执念");
  assert.equal(saved.meme.pattern, "「X来！」——同音替字 + 严肃召唤腔调配生活小愿望");
  assert.deepEqual(saved.meme.variants, variants);

  // 归档时不重传 meaning/pattern/variants 必须保留原梗模具字段
  const archived = (await lib.save({
    series,
    expectedId: saved.id,
    kind: "meme",
    subject: saved.subject,
    detail: saved.detail,
    terms: saved.terms,
    meme: { origin: saved.meme.origin, scene: saved.meme.scene, status: "archived" }
  })).item;
  assert.equal(archived.meme.status, "archived");
  assert.equal(archived.meme.pattern, saved.meme.pattern);
  assert.deepEqual(archived.meme.variants, variants);

  // 恢复后校验点名透传到 turn/draft prompt，以及未点名不倾倒
  const active = (await lib.save({
    series,
    expectedId: archived.id,
    kind: "meme",
    subject: saved.subject,
    detail: saved.detail,
    terms: saved.terms,
    meme: { origin: saved.meme.origin, scene: saved.meme.scene, status: "active" }
  })).item;
  assert.equal(lib.context(series, contextInput("给肥猫称重"), false).memeCandidates.length, 0);
  const pinnedCtx = lib.context(series, contextInput("给肥猫称重"), false, { pinnedMemeIds: [active.id] });
  assert.equal(pinnedCtx.memeCandidates.length, 1);
  assert.ok(pinnedCtx.prompt.includes("「X来！」"));
  assert.ok(pinnedCtx.prompt.includes("瘦来！"));
  assert.ok(pinnedCtx.prompt.includes("沿同一个变形机制"));

  // topicsContext 带上精简 pattern 与变体名
  const tCtx = lib.topicsContext(series, { pinnedMemeIds: [active.id] });
  assert.ok(tCtx.prompt.includes("瘦来！"));
  assert.ok(tCtx.prompt.includes("「X来！」"));

  // memeResearchContext 只含纯文字人物与设定，过滤参考音色
  const rCtx = lib.memeResearchContext(series);
  assert.equal(rCtx.counts.character, 1);
  assert.equal(rCtx.counts.setting, 1);
  assert.ok(rCtx.prompt.includes("沉默寡言的二舅"));
  assert.ok(rCtx.prompt.includes("客厅电子秤"));
  assert.ok(!rCtx.prompt.includes("01_刃.wav"));

  // 非法 variants 校验拦截（超过 8 条 / 缺 delivery / 未知字段）
  const tooMany = Array.from({ length: 9 }, (_, i) => ({ name: `变体${i}`, delivery: `演法${i}` }));
  await assert.rejects(() => lib.save({
    series, kind: "meme", subject: "超限梗", detail: "演法", terms: ["词"],
    meme: { origin: "出处", scene: "场景", variants: tooMany }
  }), InputError);
  await assert.rejects(() => lib.save({
    series, kind: "meme", subject: "坏字段梗", detail: "演法", terms: ["词"],
    meme: { origin: "出处", scene: "场景", variants: [{ name: "瘦来", delivery: "演法", extra: 1 }] }
  }), InputError);
});

test("topic_history 跨会话持久去重、草稿保护、滚动上限与 topicsContext 防复刻提示", async t => {
  const reopen = await setup(t);
  const lib = reopen();
  const series = "星铁防撞车";
  await lib.save({ series, kind: "character", subject: "刃", facet: "默认形象", detail: "冷面猫奴" });
  await lib.save({ series, kind: "character", subject: "银狼", facet: "默认形象", detail: "吐槽小姨" });
  await lib.save({ series, kind: "character", subject: "流萤", facet: "默认形象", detail: "温柔队友" });
  lib.setStyleBible({
    series,
    styleBible: { title: "45集圣经", content: "1. 系列定位\n轻喜剧反差。\n3. 选题与前 5 秒钩子公式\n旧案例：称猫超重。", enabled: true }
  });

  // 写入草稿与多批选题，验证同名不降级 draft、按系列隔离与 maxKeep 淘汰旧 topic 保留 draft
  lib.recordTopicHistory(series, [{ title: "雨天公交伞不够大", tagline: "三人挤一把折叠伞", cast: ["刃", "银狼"] }], { source: "draft", maxKeep: 5 });
  lib.recordTopicHistory(series, [
    { title: "雨天公交伞不够大！", tagline: "重复标题不应把已出稿降级为 topic", cast: ["刃"] },
    { title: "超市自助结账扫码翻车", tagline: "把猫条扫成十倍价格", cast: ["银狼", "流萤"] },
    { title: "阳台风吹跑晾衣架", tagline: "接力抢救外套", cast: ["刃", "流萤"] },
    { title: "停电半小时找手电筒", tagline: "客厅变成探险现场", cast: ["银狼"] },
    { title: "理发店排队认错人", tagline: "理发师热心推荐造型", cast: ["刃"] },
    { title: "快递驿站关门前三分钟", tagline: "三人接力取包裹", cast: ["流萤"] }
  ], { source: "topic", maxKeep: 5 });
  lib.recordTopicHistory("另一系列", [{ title: "别系列标题", tagline: "不应串台" }], { source: "topic" });

  const reopened = reopen();
  const history = reopened.recentTopicHistory(series, { limit: 20 });
  assert.equal(history.length, 5, "超出 maxKeep 应自动裁剪");
  const draftEntry = history.find(item => item.title.startsWith("雨天公交伞不够大"));
  assert.ok(draftEntry, "滚动裁剪应优先保留已出稿记录");
  assert.equal(draftEntry.source, "draft", "同名 topic 不得覆盖降级已有 draft");
  assert.ok(!history.some(item => item.title === "别系列标题"), "不同系列历史严格隔离");

  const ctx = reopened.topicsContext(series);
  assert.deepEqual([...ctx.characterNames].sort(), ["刃", "流萤", "银狼"]);
  assert.equal(ctx.recentTopics.length, 5);
  assert.match(ctx.prompt, /选题风格参考（参考其中的气质、冷热温差、多层推进与收尾力度来构思全新故事）/u);

  // 角色 terms 里点名提到的宠物/同伴（如「芝麻酥」）在过滤风格圣经角色小传时必须保留，不被误删
  await reopened.save({ series, kind: "character", subject: "刃", facet: "性格", detail: "极度护短肥猫芝麻酥", terms: ["芝麻酥", "刀哥"] });
  reopened.setStyleBible({
    series,
    styleBible: {
      title: "45集圣经",
      content: "1. 系列定位\n轻喜剧反差。\n2. 常驻角色小传与人设边界\n刃（冷面猫奴）\n反差魅力：嘴硬护猫。\n芝麻酥（物理法则破坏者）\n反差魅力：体重堪比铅块，唯独在刃面前轻盈。\n陌生客串（无关角色）\n反差魅力：不应保留。",
      enabled: true
    }
  });
  const petTopicsCtx = reopened.topicsContext(series, { onlyPinnedMemes: true });
  assert.match(petTopicsCtx.prompt, /芝麻酥（物理法则破坏者）.*体重堪比铅块/su, "挂在角色 terms 中的宠物小传必须完整保留进选题圣经");
  assert.doesNotMatch(petTopicsCtx.prompt, /陌生客串（无关角色）/u);
  const petTurnCtx = reopened.context(series, { creatorContext: { fixedCharacter: "" }, media: [], userInput: { freeText: "刃抱猫", answers: [] } }, false, { mode: "turn" });
  assert.match(petTurnCtx.prompt, /芝麻酥（物理法则破坏者）.*体重堪比铅块/su, "挂在角色 terms 中的宠物小传必须保留进规划/成稿圣经");
});
