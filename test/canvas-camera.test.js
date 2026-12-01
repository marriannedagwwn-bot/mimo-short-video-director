import test from "node:test";
import assert from "node:assert/strict";
import { selectCanvasCameras } from "../src/canvas-camera-selection.js";
import { cameraSheets, connectedPanoramas } from "../public/shot-camera.js";
import { connectedPromptImages, promptImagesDigest, samePromptImages } from "../public/shot-prompt-images.js";
import { buildReferenceManifestText, resolveAuthoritativeShotVideoReferenceAssets } from "../src/shot-video-continuity.js";
import { shotPrompt } from "../src/storyboard-prompts.js";

const shot = {shotId:"A02", transitionIn:{type:"continuous"}, beats:[
  {startSeconds:0, endSeconds:2, framing:"贴地特写", camera:"沿地毯跟拍", characters:["星","刃"],dialogue:[],visibleAction:"星跑入"},
  {startSeconds:2, endSeconds:6, framing:"中景", camera:"旧抱猫机位", characters:["星","刃"],dialogue:[],visibleAction:"刃托猫"},
  {startSeconds:9, endSeconds:12, framing:"全景", camera:"旧结尾机位", characters:["星","刃"],dialogue:[],visibleAction:"走向沙发"}
]};
const requests = [{startSeconds:2, requirement:""}, {startSeconds:9, requirement:"右窗下沿和实墙"}];
const sheets = cameraSheets.map(()=> "data:image/jpeg;base64,/9j/AA==");
const reply = [{startSeconds:9, id:17, visible:"右侧窗台下有实墙"}, {startSeconds:2, id:4, visible:"沙发前有空位"}];
function selector(choices, calls) {
  return {hasLiveClient:true, resolveStage:()=>({provider:"Gemini"}),
    async generateStageJson(stage, settings, options) {
      calls.push({stage, settings, options});
      return options.validate({choices});
    }
  };
}

test("取景模型接收带号的投影图、指定分镜和拍摄要求，结果按签发时间排序", async () => {
  const calls=[];
  const result=await selectCanvasCameras(selector(reply,calls),shot,{requests,sheets});
  assert.deepEqual(result.map(r=>[r.startSeconds,r.endSeconds,r.id]),[[2,6,4],[9,12,17]]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].stage,"shotVideoPrompt");
  assert.deepEqual(calls[0].options.frames.map(f=>f.dataUrl),sheets);
  assert.match(calls[0].options.prompt,/刃托猫/);
  assert.match(calls[0].options.prompt,/右窗下沿和实墙/);
  assert.doesNotMatch(calls[0].options.prompt,/沿地毯跟拍/);
  assert.deepEqual(cameraSheets.flat().map(c=>c.id),Array.from({length:60},(_,i)=>i+1));
});

test("无图可匹配时允许返回空机位；拒绝未知缩略图、重复时间及非本镜分段", async () => {
  const result=await selectCanvasCameras(selector([{...reply[1],id:0,visible:"看不见沙发"}],[]),shot,{requests:requests.slice(0,1),sheets});
  assert.equal(result[0].id,0);
  for (const choices of [[{...reply[0],id:61},reply[1]], [reply[0],reply[0]]]) {
    await assert.rejects(selectCanvasCameras(selector(choices,[]),shot,{requests,sheets}),/无效/);
  }
  const calls=[];
  for (const input of [{requests:[requests[0],requests[0]],sheets},{requests:[{startSeconds:7,requirement:""}],sheets},{requests,sheets:[]}]) {
    await assert.rejects(selectCanvasCameras(selector(reply,calls),shot,input));
  }
  assert.equal(calls.length,0);
});

test("全景连线、取景图说明与分段随镜头取用；修改分段使旧写稿缓存失效",async () => {
  const cameraBeat = {shotId:"A02",startSeconds:9,endSeconds:12};
  const node = (asset,targets,extra={})=>({type:"image",home:"A02",asset,targets:new Set(targets),...extra});
  const panorama={projection:"equirectangular",dataUrl:"pan"};
  const nodes=new Map([
    ["p",node(panorama,["A02"])], ["other",node(panorama,["A03"])], ["removed",node(panorama,["A02"],{removed:true})],
    ["v",node({projection:"perspective",dataUrl:"view",name:"结尾",cameraBeat,cameraNote:"窗台下方为实墙"},["A02","A03"])]
  ]);
  assert.deepEqual(connectedPanoramas(nodes,"A02"),[nodes.get("p")]);
  const refs=connectedPromptImages(nodes,"A02");
  assert.deepEqual(refs.map(i=>i.role),["panorama","view"]);
  assert.deepEqual(refs[1].cameraBeat,cameraBeat);
  assert.match(refs[1].name,/实墙/);
  assert.equal(connectedPromptImages(nodes,"A03")[1].cameraBeat,undefined);
  const ref={...refs[1],dataUrl:"same pixels"}, other={...ref,cameraBeat:{...cameraBeat,startSeconds:2,endSeconds:6}};
  assert.equal(samePromptImages([ref],[other]),false);
  assert.notEqual(await promptImagesDigest([ref]),await promptImagesDigest([other]));
});

test("仅在所选段替换分镜机位，视频图例将两张图标为各自时间段",() => {
  const timedViews=shot.beats.slice(1).map(({startSeconds,endSeconds})=>({shotId:shot.shotId,startSeconds,endSeconds}));
  const prompt=shotPrompt({shot, target:{}},{referenceRoles:["view","view"],timedViews});
  assert.match(prompt,/沿地毯跟拍/);
  assert.doesNotMatch(prompt,/旧抱猫机位|旧结尾机位/);
  const inputs=timedViews.map(cameraBeat=>({mediaType:"image",source:"upload",imageRole:"view",dataUrl:"data:image/png;base64,YQ==",cameraBeat}));
  const plan={shotPlan:[shot]};
  const resolved=resolveAuthoritativeShotVideoReferenceAssets(inputs,plan,shot);
  const manifest=buildReferenceManifestText(resolved,{provider:"LibTV"});
  assert.match(manifest,/参考图1[^；]*第2–6 秒/);
  assert.match(manifest,/参考图2[^；]*第9–12 秒/);
  assert.match(buildReferenceManifestText(resolved,{provider:"LocalH3"}),/seconds 9–12 only/);
  for (const binding of [{...timedViews[0],shotId:"A03"},{...timedViews[0],startSeconds:0}]) {
    assert.throws(()=>resolveAuthoritativeShotVideoReferenceAssets([{...inputs[0],cameraBeat:binding}],plan,shot),{code:"SHOT_VIDEO_IMAGE_BINDING_INVALID"});
  }
});

test("等比机位在原图和旧 2:1 缓存上均保持原始比例，候选覆盖边缘且不越界", async () => {
  const {cameraRenderer, defaultCameraMode} = await import("../public/canvas-panorama.js");
  const aspect=2752/1536;
  assert.equal(defaultCameraMode(aspect),"flat");
  assert.equal(defaultCameraMode(2),"sphere");
  for (const height of [1376,1536]) {
    const image={width:2752,height};
    const render=cameraRenderer({image,aspect},"flat");
    for (const [w,h] of [[960,540],[540,960],[600,600]]) {
      for (const choice of cameraSheets.flat()) {
        let args;
        const canvas={width:w,height:h,getContext:()=>({drawImage:(...a)=>{args=a;}})};
        render(canvas,choice);
        const [source,x,y,sw,sh,...dest]=args;
        assert.equal(source,image);
        assert.deepEqual(dest,[0,0,w,h]);
        assert.ok(x>=0 && y>=0 && x+sw<=image.width+.001 && y+sh<=height+.001);
        assert.ok(Math.abs((sw/image.width*aspect)/(sh/height)-w/h)<1e-9);
      }
    }
  }
});

test("球形机位按画幅长边限制视角，预览与导出的视锥一致", async () => {
  const {focalPixels} = await import("../public/canvas-panorama.js");
  for (const [w,h] of [[960,540],[540,960],[960,960],[960,411]]) {
    for (const {fov} of cameraSheets.flat()) {
      const focal=focalPixels(w,h,fov);
      const widestAngle=2*Math.atan(Math.max(w,h)/(2*focal))*180/Math.PI;
      assert.ok(widestAngle<=82.00001);
      assert.ok(Math.abs(widestAngle-fov)<1e-9);
      assert.ok(Math.abs(focalPixels(w/3,h/3,fov)*3-focal)<1e-8);
    }
  }
});

test("旧全景只恢复与当前节点同一张原图的比例，换图或原来源缺失时用节点自身",async t=>{
  const {cameraSource} = await import("../public/canvas-panorama.js");
  const sizes = {saved:[2752,1376], original:[2752,1536], unrelated:[3000,2000]};
  class FakeImage {
    async decode() {
      if (!sizes[this.src]) throw new Error("missing image");
      [this.width,this.height]=sizes[this.src];
    }
  }
  const oldImage=Object.getOwnPropertyDescriptor(globalThis,"Image");
  const oldDocument=Object.getOwnPropertyDescriptor(globalThis,"document");
  t.after(()=>{
    if (oldImage) Object.defineProperty(globalThis,"Image",oldImage); else delete globalThis.Image;
    if (oldDocument) Object.defineProperty(globalThis,"document",oldDocument); else delete globalThis.document;
  });
  globalThis.Image=FakeImage;
  globalThis.document={createElement:()=>({
    getContext(){return {drawImage:image=>{this.normalized=image.src==="original"?"saved":"other";}};},
    toDataURL(){return this.normalized;}
  })};
  const asset={projection:"equirectangular"};
  assert.equal((await cameraSource("saved",asset,"original")).aspect,2752/1536);
  assert.equal((await cameraSource("saved",asset,"unrelated")).aspect,2);
  assert.equal((await cameraSource("saved",asset,"missing")).aspect,2);
  assert.equal((await cameraSource("saved",{...asset,nativeAspect:1.8},null)).aspect,1.8);
});
