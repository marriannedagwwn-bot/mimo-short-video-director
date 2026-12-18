import test from "node:test";
import assert from "node:assert/strict";
import { imageVersions, setNodeImage } from "../public/material-history.js";
import { captureCanvas, restoreCanvas } from "../public/storyboard-canvas-draft.js";
import { syncMatchingSlotNodes } from "../public/storyboard-material-nodes.js";

const asset = n => ({dataUrl:"data:image/png;base64,"+n,name:String(n),mediaType:"image"});
const node = id => ({id,home:"A01",custom:true,type:"image",text:"",label:id,targets:new Set(["A01"]),slotImage:asset(0).dataUrl});

test("图片历史保留原图、切回前的版本与原有连线，重复图片不占位",()=>{
  const n = node("img");
  setNodeImage(n,asset(1),123);
  setNodeImage(n,asset(1),124);
  assert.equal(n.imageAt,123);
  const original = imageVersions(n)[1];
  setNodeImage(n,original.asset,null);
  assert.equal(imageVersions(n).length,2);
  assert.equal(n.imageHistory[0].at,123);
  assert.deepEqual([...n.targets],["A01"]);
});

test("最近十版随画布草稿保存并恢复",()=>{
  const n = node("img");
  for(let i=1;i<=12;i++) setNodeImage(n,asset(i),i);
  const draft=JSON.parse(JSON.stringify(captureCanvas({nodes:new Map([[n.id,n]]),shotId:"A01"},new Map())));
  const view={};
  restoreCanvas(view,draft,{shotPlan:[{shotId:"A01"}]},new Map(),()=>[]);
  assert.deepEqual(imageVersions(view.nodes.get("img")).map(v=>v.at),[12,11,10,9,8,7,6,5,4,3]);
});

test("同名节点同步前分别保留旧图",()=>{
  const slot={type:"场景",name:"厨房"};
  const a={...node("a"),slot,asset:asset(1)}, b={...node("b"),slot,asset:asset(2),home:"A02"};
  syncMatchingSlotNodes(new Map([["a",a],["b",b]]),a);
  assert.deepEqual(imageVersions(b).map(v=>v.asset.dataUrl),[asset(1).dataUrl,asset(2).dataUrl]);
});
