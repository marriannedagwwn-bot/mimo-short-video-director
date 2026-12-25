import assert from "node:assert/strict";
import test from "node:test";
import { installReview, reviewProjection, reviewStamp, siteOrigin } from "../public/framecat-review.js";

const pack = {
  packageType:"story-production-test-package", packageVersion:"3.1",
  productionLineage:{projectId:"p",runId:"run",artifacts:{fullStory:{revision:"f",contentDigest:"1",status:"current"}}},
  fullStory:{selectedVariantId:"V1",title:"早餐"}, modelInfo:{}, packageSignature:"omit", storySource:{storyText:"omit"}
};
test("review payload excludes raw input, signing and model metadata", () => {
  const data=reviewProjection(pack);
  for(const field of ["packageSignature","modelInfo","storySource"]) assert.ok(!(field in data));
  assert.equal(reviewStamp(data),reviewStamp(pack));
  assert.throws(()=>siteOrigin("https://example.chatgpt.site.invalid"));
  assert.throws(()=>siteOrigin("http://example.chatgpt.site"));
});
test("handshake binds origin, window, run and revision; notes only fill a draft",async (t)=>{
  const origin="https://example.chatgpt.site", messages=[], drafts=[], button={};
  let event,tick,current=structuredClone(pack);
  const child={postMessage:(data,to)=>{assert.equal(to,origin);messages.push(data)}};
  const mocks={location:{hostname:"localhost"},document:{createElement:()=>button},localStorage:{getItem:()=>origin,setItem(){}},
    prompt:()=>origin,confirm:()=>true,window:{open:()=>child,addEventListener:(_,fn)=>{event=fn}},
    setInterval:fn=>{tick=fn;return 0},clearInterval:()=>{}};
  for(const [key,value] of Object.entries(mocks)){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key]});
  }
  button.addEventListener=(_,fn)=>{button.click=fn};
  installReview({anchor:{after(){}},currentPackage:()=>current,seal:async p=>p,fill:s=>drafts.push(s),report(){}});
  await button.click();tick();
  const data={type:"framecat:notes",stamp:reviewStamp(current),text:"A01 修改"};
  await event({source:child,origin,data:{type:"framecat:ready"}});
  assert.equal(messages[1].type,"mimo:review");
  await event({source:child,origin:"https://example.com",data});
  await event({source:{},origin,data});
  assert.equal(drafts.length,0);
  await event({source:child,origin,data});
  current.productionLineage.artifacts.fullStory.revision="new";
  await event({source:child,origin,data});
  assert.deepEqual(drafts,["A01 修改"]);
});
