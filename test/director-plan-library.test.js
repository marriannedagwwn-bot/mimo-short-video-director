import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { InputError } from "../src/validation.js";
import { DirectorPlanLibrary, explicitLibraryRequest, validateSuggestions } from "../src/director-plan-library.js";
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
  assert.equal(captured.at(-1).frames[0].dataUrl, image.dataUrl);
  assert.ok(captured.at(-1).prompt.includes(setting.detail));
  assert.equal(follow.libraryRefs.find((x) => x.imageSent).source, source);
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

test("梗可从纯场景召回；只有模型采用且能核对落笔原句的梗才显示在聊天和成稿来源", async t => {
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
  async function ask(freeText, extras, series = "甲") {
    const input = turn(freeText, [], series);
    const { series: _, ...request } = input;
    next = { ...mockDirectorPlanTurn(normalizeDirectorPlanTurnRequest(request)), librarySuggestions: [], ...extras };
    return (await workflow.createDirectorPlanTurn(input)).planTurn;
  }
  const first = await ask(spoken, {librarySuggestions:[entry]});
  assert.equal(first.libraryOffers[0].saved, true);
  const stored = lib.current("甲")[0];
  assert.equal(stored.kind, "meme");
  const quote = "爻光在柜台后踩着节拍摇杯。";
  const use = { id: stored.id, reason: "正在柜台前等饮品", quote };
  const tea = await ask("去买奶茶", { memeUses: [use], reply: quote });
  assert.ok(requests.at(-1).prompt.includes(entry.scene)); // No character name in this request from the author.
  assert.equal(tea.memeCandidateCount, 1);
  assert.equal(tea.libraryRefs[0].meme.origin, entry.origin);
  assert.equal(tea.libraryRefs[0].quote, quote);
  const freshIdea = await ask("下雨了，写一段家里的小故事。", { memeUses: [use], reply: quote });
  assert.equal(freshIdea.libraryRefs[0].id, stored.id);
  const excluded = await ask("这次只谈回家路上的风景。", {memeUses: []});
  assert.equal(excluded.memeCandidateCount, 1);
  assert.deepEqual(excluded.libraryRefs, []);
  const elsewhere = await ask("去买奶茶", {}, "乙");
  assert.deepEqual(elsewhere.libraryRefs, []);
  assert.equal(elsewhere.memeCandidateCount, 0);
  assert.ok(!requests.at(-1).prompt.includes(entry.scene));
  const draft = { title: "柜台前", storyText: "小满去买奶茶。" + quote, estimatedSeconds: 30,
    suggestedFixedCharacter: "", suggestedVertical: "", dialogueLines: [], aiFilledDetails: [], notes: [] };
  const draftInput = { series: "甲", creatorContext, planState: {...freshIdea.planState, premise:"小满想让今天过得特别一点。"} };
  next = {...draft, memeUses:[use]};
  const firstDraft = (await workflow.createDirectorPlanDraft(draftInput)).draft;
  assert.equal(firstDraft.memeCandidateCount, 1);
  assert.equal(firstDraft.libraryRefs[0].id, stored.id);
  assert.deepEqual(requests.at(-1).responseSchema.schema.properties.memeUses.items.properties.id.enum, [stored.id]);
  next = {...draft, storyText:"小满取走奶茶。", memeUses:[]};
  const revision = await workflow.createDirectorPlanDraft({...draftInput, existingDraft:{title:draft.title,storyText:draft.storyText}, revisionInstruction:"删掉摇杯"});
  assert.deepEqual(revision.draft.libraryRefs, []);
  assert.equal(revision.draft.memeCandidateCount, 1);
  next = draft;
  await workflow.createDirectorPlanDraft({ ...draftInput, libraryControl: { disableMemes: true } });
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
  assert.equal(requests.at(-1).cachedContent, "cachedContents/series");
  assert.equal(requests.at(-1).systemPrompt, prefix);
  assert.equal(cachedVideos.length, 1);
  assert.deepEqual(requests.at(-1).frames, cachedVideos);
  assert.ok(!JSON.stringify(requests.at(-1)).includes(thumb));
  assert.ok(!requests.at(-1).responseSchema.schema.required.includes("memeUses"));
});

test("编剧能看到超过十条的系列梗，只为相关卡片附图", async t => {
  const lib = (await setup(t))();
  const series = "有图的梗库";
  const item = { ...card, kind: "meme", facet: "用梗", aliases: [], terms: ["奶茶"],
    meme: { origin: "作者提供", scene: "去柜台点单" } };
  const input = normalizeDirectorPlanTurnRequest({ creatorContext, media: [image], userInput: { freeText: "介绍一个系列梗" } });
  for (let n = 0; n < 12; n++) {
    const offer = lib.offer(series, { ...item, subject: "柜台笑话" + n, imageId: n === 0 ? image.id : "" }, input, []);
    assert.ok(lib.accept(offer.ticket, n === 0 ? image.dataUrl : undefined).saved);
  }
  const contextFor = freeText => lib.context(series, normalizeDirectorPlanTurnRequest({ creatorContext, userInput: { freeText } }), true);
  const anyIdea = contextFor("周末的安排你来定");
  assert.equal(anyIdea.memeCandidates.length, 12);
  assert.equal(anyIdea.media.length, 0);
  assert.ok(anyIdea.memeCandidates.every(m => anyIdea.prompt.includes(m.id)));
  const named = contextFor("去奶茶店找柜台笑话0");
  assert.equal(named.memeCandidates.length, 12);
  assert.equal(named.media[0].name, image.name);
  assert.equal(named.memeCandidates.filter(m => m.imageSent).length, 1);
});

const fact = { series: "苇湾", kind: "character", subject: "林叔", facet: "默认形象", detail: "戴草帽" };
const joke = { series: fact.series, kind: "meme", subject: "看表", facet: "姿势", detail: "趁人转身看表",
  terms: ["点单"], meme: { origin: "作者提供", scene: "赶着赴约" } };
const contextInput = freeText => normalizeDirectorPlanTurnRequest({ creatorContext, userInput: { freeText } });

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

test("小梗库全卡，大梗库按点名、命中、采用次数与新旧排序，禁用时清空", async t => {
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
  const cards = ctx => JSON.parse(ctx.prompt.split("本系列已保存的梗（写作素材）：\n")[1].split("\n")[0]);
  for (let i = 0; i < 20; i++) rows.push(await save(i));
  const control = { pinnedMemeIds: [archived.id, deleted.id, foreign.id] };
  const small = cards(read(control));
  assert.equal(small.length, 21);
  assert.ok(small.every(c => c.delivery && typeof c.pinned === "boolean"));
  assert.deepEqual(small.filter(c => c.pinned).map(c => c.id), [archived.id]);
  assert.equal(cards(read({})).length, 20);

  for (let i = 20; i < 57; i++) rows.push(await save(i));
  lib.recordMemeUse({ series, episodeTitle: "赶早集", memeIds: [rows[56].id, rows[55].id] });
  const large = cards(read({ pinnedMemeIds: [archived.id, rows[54].id] }));
  assert.equal(large.length, 42);
  assert.equal(new Set(large.map(c => c.id)).size, large.length);
  assert.deepEqual(new Set(large.filter(c => c.delivery).map(c => c.id)),
    new Set([archived.id, rows[54].id, ...rows.slice(1, 11).map(row => row.id)]));
  const index = large.filter(c => !c.delivery);
  assert.equal(index.length, 30);
  assert.deepEqual(index.map(c => c.id), rows.slice(24, 54).reverse().map(r => r.id));
  for (const c of index) assert.deepEqual(Object.keys(c).sort(), ["id", "lastUsed", "name", "scene", "useCount"]);
  const used = cards(read({ pinnedMemeIds: [rows[56].id] })).find(c => c.id === rows[56].id);
  assert.equal(used.useCount, 1);
  assert.ok(Date.parse(used.lastUsed));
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
