import {canvasImageAsset, cameraRenderer, cameraModeOptions, defaultCameraMode} from "./canvas-panorama.js";
import {cameraSheets, cameraSheetsForModel, connectedCameraSources, cameraSourceUrl, rangeLabel} from "./shot-camera.js";

export function openCameraDialog({shot, view, material, position, imageTools, root, popup, escape:e}) {
  const id = shot.shotId;
  const sources = connectedCameraSources(material.nodes,id);
  if (!sources.length) return popup(id+" · AI 选机位","<p>请先将场景图片或 720° 全景图连接到这个视频节点。</p>","camera");
  const options = sources.map((n,i)=>`<option value="${i}">${e(n.asset?.name || n.label)} · ${e(n.home)}</option>`).join("");
  const rows = shot.beats.map(beat=>`<section><label><input type="checkbox" value="${beat.startSeconds}" checked> ${rangeLabel(beat)} · ${e(beat.framing)}</label>
    <input type="text" aria-label="${rangeLabel(beat)}取景要求" maxlength="500" placeholder="取景要求（可选）"></section>`).join("");
  popup(id+" · AI 选机位",`<div class="sc-camera-form"><label>已连接的场景或全景图 <select data-camera-source>${options}</select></label>
    <label>取景方式 <select data-camera-mode>${cameraModeOptions}</select></label><button type="button" data-camera-model aria-label="选择重绘图片模型"></button>${rows}</div>
    <div class="sc-camera-results"></div><footer><span role="status"></span><button type="button" data-camera-redraw hidden></button><button type="button" data-camera-choose>按分镜取景</button></footer>`,"camera");
  const dialog=root.querySelector(".sc-dialog"), form=dialog.querySelector(".sc-camera-form");
  const result=dialog.querySelector(".sc-camera-results"), status=dialog.querySelector("[role=status]"), go=dialog.querySelector("[data-camera-choose]");
  const model=form.querySelector("[data-camera-model]");
  model.textContent="重绘模型 · "+imageTools.redrawModel().model;
  const redraw=dialog.querySelector("[data-camera-redraw]");
  const sourceSelect=form.querySelector("[data-camera-source]"), modeSelect=form.querySelector("[data-camera-mode]");
  const ratio=imageTools.viewAspectRatio();
  const current=()=> form.isConnected && dialog.open && root.isConnected && view.shotId===id && ratio===imageTools.viewAspectRatio();
  let pending=false, proposed=null, loaded=null, loadingId=0;
  function reset() {
    proposed=null; redraw.hidden=true; result.replaceChildren(); status.textContent=""; go.textContent="按分镜取景";
    go.disabled=pending || !loaded || !form.querySelector("input:checked");
  }
  async function loadSource() {
    const version=++loadingId;
    loaded=null;
    reset();
    modeSelect.disabled=true;
    const node=sources[Number(sourceSelect.value)], url=cameraSourceUrl(node);
    try {
      const source=await imageTools.loadCameraSource(node,url);
      if (!current() || version!==loadingId) return;
      loaded={source,url,node};
      modeSelect.value=node.asset?.projection === "equirectangular" ? defaultCameraMode(source.aspect) : "flat";
      modeSelect.disabled=false;
      reset();
    } catch (error) { if (current() && version===loadingId) status.textContent=error.message; }
  }
  model.onclick=()=>imageTools.chooseModel(model,()=>{
    model.textContent="重绘模型 · "+imageTools.redrawModel().model;
    if (proposed) {
      if (proposed.completed) {reset(); return;}
      proposed.setting=imageTools.redrawModel();
      redraw.textContent="用 "+proposed.setting.model+" 重绘 "+proposed.assets.length+" 张";
    }
  });
  form.oninput=reset;
  sourceSelect.onchange=loadSource;
  void loadSource();
  redraw.onclick=async()=>{
    if (pending || !proposed || !loaded) return;
    const batch=proposed, node=loaded.node;
    const linked=()=>current() && proposed===batch && !node.removed && material.nodes.get(node.id)===node &&
      cameraSourceUrl(node)===batch.url && node.targets.has(id);
    if (!linked()) {reset(); status.textContent="素材连线已变化，请重新取景。"; return;}
    pending=true; go.disabled=true; redraw.disabled=true;
    for (const control of form.querySelectorAll("input,select,button")) control.disabled=true;
    try {
      if (batch.setting.provider==="LibTV") {
        const count=batch.assets.length-batch.completed;
        const cost=await imageTools.redrawQuote(batch.setting,ratio,count);
        if (!linked() || !window.confirm("用 "+batch.setting.model+" 重绘 "+count+" 张机位图，预计 "+cost+" 积分？")) return;
      }
      while (batch.completed<batch.assets.length && linked()) {
        const index=batch.completed, asset=batch.assets[index];
        status.textContent="正在重绘 "+(index+1)+"/"+batch.assets.length+" · "+rangeLabel(asset.cameraBeat);
        const requirement=batch.requests.find(row=>row.startSeconds===asset.cameraBeat.startSeconds)?.requirement || "";
        const edited=await imageTools.redrawCamera({nodeId:node.id,shotId:id,asset,requirement,ratio,setting:batch.setting});
        if (!linked()) throw Error("素材连线已变化，请重新取景。");
        const image=new Image(); image.src=edited.dataUrl; await image.decode();
        if (!linked()) return;
        result.children[index].querySelector("canvas").replaceWith(image);
        batch.assets[index]=edited;
        batch.completed++;
      }
      if (linked()) {redraw.hidden=true; status.textContent="机位图已重绘，可预览后采用。";}
    } catch(error) {
      if (current()) {status.textContent=error.message; redraw.textContent="继续重绘剩余 "+(batch.assets.length-batch.completed)+" 张";}
    } finally {
      pending=false;
      if(current()) {
        for(const control of form.querySelectorAll("input,select,button")) control.disabled=false;
        go.disabled=false; redraw.disabled=false;
      }
    }
  };
  go.onclick=async()=>{
    if (!loaded) return;
    const {node:source, url}=loaded;
    const linked=()=>current() && !source.removed && cameraSourceUrl(source)===url && source.targets.has(id) && material.nodes.get(source.id)===source;
    try {
      if (!linked()) throw Error("全景连线或镜头已变化，请重新打开。");
      if (proposed) {
        if (proposed.url !== url) throw Error("全景图已替换，请重新取景。");
        material.addImages(id, proposed.assets, position(id),2,{panoramaSource:source,replaceViews:true});
        dialog.close();
        return;
      }
      result.replaceChildren();
      const requests=[...form.querySelectorAll("section")].filter(row=>row.querySelector("input").checked).map(row=>({
        startSeconds:Number(row.querySelector("input").value),requirement:row.querySelector("input[type=text]").value.trim()
      }));
      if (!requests.length || pending) return;
      pending=true; go.disabled=true;
      for (const control of form.querySelectorAll("input,select,button")) control.disabled=true;
      status.textContent="正在准备候选画面…";
      const render=cameraRenderer(loaded.source,modeSelect.value);
      const sheets=cameraSheetsForModel(render,ratio);
      if (!linked()) throw Error("全景图已变化，请重新取景。");
      status.textContent="AI 正在按分镜检查画面…";
      const {choices}=await imageTools.chooseCameras(source,id,requests,sheets);
      if (!linked()) throw Error("全景连线或镜头已变化，请重新打开。");
      const [rw,rh]=ratio.split(":").map(Number);
      const assets=[];
      for (const choice of choices) {
        const card=document.createElement("figure"), caption=document.createElement("figcaption");
        caption.textContent=rangeLabel(choice)+" · "+choice.visible;
        const camera=cameraSheets.flat().find(c=>c.id===choice.id);
        if (camera) {
          const canvas=document.createElement("canvas");
          canvas.width=Math.round(960*rw/Math.max(rw,rh)); canvas.height=Math.round(960*rh/Math.max(rw,rh));
          render(canvas,camera);
          const cameraBeat={shotId:id,startSeconds:choice.startSeconds,endSeconds:choice.endSeconds};
          const asset={...canvasImageAsset(canvas,id+" "+rangeLabel(choice)+" 机位.png"),projection:"perspective",cameraBeat,cameraNote:choice.visible};
          assets.push(asset); card.append(canvas);
        }
        card.append(caption); result.append(card);
      }
      if (assets.length===requests.length) {
        const setting=imageTools.redrawModel();
        proposed={url,assets,requests,setting,completed:0};
        redraw.textContent="用 "+setting.model+" 重绘 "+assets.length+" 张";
        redraw.hidden=false; go.textContent="采用并连接本镜";
        status.textContent="采用后替换所选时段及未分段的旧机位连线。";
      } else status.textContent="有时段找不到匹配画面。请调整取景要求或全景图后重选。";
    } catch(error) {if(current()) status.textContent=error.message;}
    finally {
      pending=false;
      if(current()) {
        for(const control of form.querySelectorAll("input,select,button"))control.disabled=false;
        go.disabled=!form.querySelector("input:checked");
      }
    }
  };
}
