import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DirectorPlanLibrary, explicitLibraryRequest } from "../src/director-plan-library.js";
import { WorkflowService } from "../src/workflow.js";
import { mockDirectorPlanTurn, normalizeDirectorPlanTurnRequest } from "../src/director-plan.js";

const image = {
  id: "img-1",
  label: "图 1",
  kind: "image",
  name: "星.png",
  dataUrl: "data:image/png;base64,AQ=="
};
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
  next = {...draft, storyText:"小满取走奶茶。", memeUses:[]};
  const revision = await workflow.createDirectorPlanDraft({...draftInput, existingDraft:{title:draft.title,storyText:draft.storyText}, revisionInstruction:"删掉摇杯"});
  assert.deepEqual(revision.draft.libraryRefs, []);
  assert.equal(revision.draft.memeCandidateCount, 1);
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
