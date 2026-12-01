import test from "node:test";
import assert from "node:assert/strict";
import { memeLinks, usedMemeRefs } from "../src/director-plan-memes.js";
import { validateSuggestions } from "../src/director-plan-library.js";

test("链接出处仅绑定作者的地址，短链和元数据请求不跟随到任意主机", async () => {
  const bv = "https://www.bilibili.com/video/BV1XUoEBDEek/";
  const short = "https://b23.tv/abc";
  const other = "https://example.com/一首歌";
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, "manual");
    if (url === short)
      return new Response(null, { status: 302, headers: { location: "https://example.org/private" } });
    assert.equal(url, "https://api.bilibili.com/x/web-interface/view?bvid=BV1XUoEBDEek");
    return Response.json({
      code: 0,
      data: { title: "联动小曲", desc: "联动出处", owner: { name: "发布方" } }
    });
  };
  const links = await memeLinks([`梗来自 ${bv}。还有 ${short} 和 ${other}`, bv], fetcher);
  assert.deepEqual(links, [
    { url: bv, title: "联动小曲", by: "发布方", description: "联动出处" },
    { url: short },
    { url: other }
  ]);
  assert.equal(calls.length, 2);
  const turn = { userInput: { freeText: "柜台摇茶 " + bv, answers: [], attachmentIds: [] }, media: [] };
  const item = {
    kind: "meme",
    subject: "摇茶",
    facet: "用梗",
    detail: "摇杯",
    origin: "联动",
    scene: "买奶茶时",
    terms: ["奶茶"],
    aliases: [],
    imageId: "",
    intent: "suggest",
    source: "柜台摇茶",
    sourceRef: bv
  };
  assert.equal(validateSuggestions([item], turn, links)[0].meme.title, "联动小曲");
  assert.throws(
    () => validateSuggestions([{ ...item, sourceRef: "https://example.net/fake" }], turn, links),
    /梗引用/
  );
  assert.deepEqual(
    await memeLinks([bv], async () => {
      throw new Error("unreachable");
    }),
    [{ url: bv }]
  );
});

test("梗可绑定新视频原文件名，后续无文字不把旧视频当作新出处", () => {
  const turn = {
    userInput: { freeText: "", answers: [], attachmentIds: ["vid-2"] },
    media: [{ kind: "video", id: "vid-2", label: "视频 2", name: "摇茶.mp4" }]
  };
  const item = {
    kind: "meme",
    subject: "摇茶",
    facet: "动作",
    detail: "摇杯",
    origin: "视频中的演法",
    scene: "柜台上摇茶",
    terms: ["奶茶"],
    aliases: [],
    imageId: "",
    intent: "suggest",
    source: "视频 2",
    sourceRef: "vid-2"
  };
  assert.equal(validateSuggestions([item], turn)[0].meme.videoName, "摇茶.mp4");
  turn.userInput.attachmentIds = [];
  assert.throws(() => validateSuggestions([item], turn), /提议无法核对/);
});

test("没有采用、串系列的编号、凭空生成的出处与找不到的引文不会生成梗引用", () => {
  const row = { id: "original", kind: "meme" };
  const use = { id: "original", reason: "被夸后自夸", quote: "练习两年半的骇客" };
  assert.deepEqual(usedMemeRefs([], [row], [use.quote]), []);
  assert.throws(() => usedMemeRefs([{ ...use, id: "outside" }], [row], [use.quote]), /引用无法核对/);
  assert.throws(() => usedMemeRefs([use], [row], ["刚打开游戏。"]), /引用无法核对/);
  assert.throws(() => usedMemeRefs([use, use], [row], [use.quote]), /引用无法核对/);
});

test("引文先逐字匹配，标点和空白差异须同一段内至少四个归一化字符", () => {
  const row = { id: "joke", kind: "meme" };
  const refs = (quote, passages) => usedMemeRefs([{ id: row.id, quote, reason: "叫住同伴" }], [row], passages);
  assert.equal(refs("停", ["停。"])[0].quote, "停");
  assert.equal(refs("等等，我来！", ["他喊：「等等！我 来。」"])[0].quote, "等等，我来！");
  for (const quote of ["等，等", "！", "等我来呀", "𠀀，𠀁"]) {
    assert.throws(() => refs(quote, ["等等我来。𠀀𠀁"]), /引用无法核对/);
  }
  assert.throws(() => refs("等等，我来", ["等等。", "我来。"]), /引用无法核对/);
});
