import test from "node:test";
import assert from "node:assert/strict";
import {clipboardFiles, mountCanvasClipboard, readPastedMaterials} from "../public/storyboard-clipboard.js";

function transfer(files = [], text = "") {
  const data = new Map([["text/plain", text]]);
  return {files, items:[], getData:key => data.get(key) || "", setData:(key, value) => data.set(key, value)};
}

test("粘贴混合文件保留顺序，截图附带的同一文件和说明文字不会生成重复节点", async () => {
  const image = new File(["png"], "截屏.png", {type:"image/png"});
  const video = new File(["mov"], "样例.MOV");
  const audio = new File(["mp3"], "伴月同眠.mp3");
  const note = new File(["第一行\r\n第二行"], "说明.md");
  const data = transfer([image, video, audio, note], "截屏.png");
  data.items.push({kind:"file", getAsFile:() => image});
  const files = clipboardFiles(data);
  assert.deepEqual(files.map(f => f.type), ["image/png", "video/quicktime", "audio/mpeg", "text/markdown"]);
  const result = await readPastedMaterials(files, {
    readImage:file => ({mediaType:"image", name:file.name}),
    readVideo:file => ({mediaType:"video", name:file.name}),
    readAudio:file => ({mediaType:"audio", name:file.name})
  });
  assert.deepEqual(result, [
    {mediaType:"image", name:"截屏.png"},
    {mediaType:"video", name:"样例.MOV"},
    {mediaType:"audio", name:"伴月同眠.mp3"},
    {mediaType:"text", name:"说明.md", text:"第一行\n第二行"}
  ]);
  data.files = [];
  assert.deepEqual(clipboardFiles(data), [image]);
});

test("粘贴纯文字保留原文，混入不支持或无效文件时整批拒绝", async () => {
  const [note] = await readPastedMaterials(clipboardFiles(transfer([], " a\rb ")), {});
  assert.equal(note.text, " a\nb ");
  assert.deepEqual(clipboardFiles(transfer([], "  ")), []);
  const png = new File(["x"], "1.png");
  assert.throws(() => clipboardFiles(transfer([png, new File(["x"], "2.zip", {type:"application/zip"})])), /支持粘贴/);
  assert.throws(() => clipboardFiles(transfer([new File(["x"], "1.png", {type:"application/pdf"})])), /支持粘贴/);
  assert.throws(() => clipboardFiles(transfer([new File([], "空.mov")])), /空文件/);
  assert.throws(() => clipboardFiles(transfer([], "x".repeat(512 * 1024 + 1))), /512 KB/);
  await assert.rejects(readPastedMaterials([png, new File(["x"], "2.mov", {type:"video/quicktime"})], {
    readImage:() => ({mediaType:"image"}), readVideo:async () => { throw Error("无法读取视频"); }
  }), /无法读取视频/);
});

test("复制画布节点后读取最新系统剪贴板，尊重文本选择、输入框、弹窗及卸载", async () => {
  const handlers = new Map();
  let enabled = true, selection = "";
  const doc = {
    body:{closest:() => null}, getSelection:() => selection,
    addEventListener:(name, fn) => handlers.set(name, fn),
    removeEventListener:(name, fn) => { if (handlers.get(name) === fn) handlers.delete(name); }
  };
  const root = {ownerDocument:doc, contains:target => target.inside};
  const node = {type:"image", label:"参考图", asset:{dataUrl:"原图数据"}};
  const pasted = [], errors = [];
  const dispose = mountCanvasClipboard(root, {
    enabled:() => enabled, copyNode:() => node, pasteNode:n => pasted.push(n),
    pasteFiles:files => pasted.push(...files), reportError:message => errors.push(message)
  });
  async function fire(type, clipboardData, target = doc.body) {
    const event = {target, clipboardData, defaultPrevented:false, preventDefault() { this.defaultPrevented = true; }};
    await handlers.get(type)(event);
    return event.defaultPrevented;
  }
  const internal = transfer();
  selection = "选中文案";
  assert.equal(await fire("copy", internal), false);
  selection = "";
  assert.equal(await fire("copy", internal), true);
  assert.equal(internal.getData("text/plain"), "参考图");
  assert.equal(await fire("paste", internal), true);
  const photo = new File(["x"], "截图.webp", {type:"image/webp"});
  assert.equal(await fire("paste", transfer([photo])), true);
  const text = transfer([], "外部文案");
  assert.equal(await fire("paste", text, {inside:true, closest:() => ({})}), false);
  assert.equal(await fire("paste", text, {inside:false}), false);
  enabled = false;
  assert.equal(await fire("paste", text), false);
  enabled = true;
  assert.equal(await fire("paste", text), true);
  assert.deepEqual(pasted.slice(0, 2), [node, photo]);
  assert.equal(await pasted[2].text(), "外部文案");
  assert.equal(pasted.length, 3);
  assert.deepEqual(errors, []);
  dispose();
  assert.equal(handlers.size, 0);
});
