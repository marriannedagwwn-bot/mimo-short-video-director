import {canvasImageAsset, cameraRenderer, cameraModeOptions, defaultCameraMode} from "./canvas-panorama.js";
import {cameraSheets, cameraSheetsForModel, connectedPanoramas, rangeLabel} from "./shot-camera.js";

export function openCameraDialog({shot, view, material, position, imageTools, root, popup, escape:e}) {
  const id = shot.shotId;
  const sources = connectedPanoramas(material.nodes,id);
  if (!sources.length) return popup(id+" · AI 选机位","<p>请先将一张 720° 全景图连接到这个视频节点。</p>","camera");
  const options = sources.map((n,i)=>`<option value="${i}">${e(n.asset.name || n.label)} · ${e(n.home)}</option>`).join("");
  const rows = shot.beats.map(beat=>`<section><label><input type="checkbox" value="${beat.startSeconds}" checked> ${rangeLabel(beat)} · ${e(beat.framing)}</label>
    <input type="text" aria-label="${rangeLabel(beat)}取景要求" maxlength="500" placeholder="取景要求（可选）"></section>`).join("");
  popup(id+" · AI 选机位",`<div class="sc-camera-form"><label>已连接的全景图 <select data-camera-source>${options}</select></label>
    <label>取景方式 <select data-camera-mode>${cameraModeOptions}</select></label>${rows}</div>
    <div class="sc-camera-results"></div><footer><span role="status"></span><button type="button" data-camera-choose>按分镜取景</button></footer>`,"camera");
  const dialog=root.querySelector(".sc-dialog"), form=dialog.querySelector(".sc-camera-form");
  const result=dialog.querySelector(".sc-camera-results"), status=dialog.querySelector("[role=status]"), go=dialog.querySelector("[data-camera-choose]");
  const sourceSelect=form.querySelector("[data-camera-source]"), modeSelect=form.querySelector("[data-camera-mode]");
  const ratio=imageTools.viewAspectRatio();
  const current=()=> form.isConnected && dialog.open && root.isConnected && view.shotId===id && ratio===imageTools.viewAspectRatio();
  let pending=false, proposed=null, loaded=null, loadingId=0;
  function reset() {
    proposed=null; result.replaceChildren(); status.textContent=""; go.textContent="按分镜取景";
    go.disabled=pending || !loaded || !form.querySelector("input:checked");
  }
  async function loadSource() {
    const version=++loadingId;
    loaded=null;
    reset();
    modeSelect.disabled=true;
    const node=sources[Number(sourceSelect.value)], url=node.asset?.dataUrl;
    try {
      const source=await imageTools.loadCameraSource(node,url);
      if (!current() || version!==loadingId) return;
      loaded={source,url,node};
      modeSelect.value=defaultCameraMode(source.aspect);
      modeSelect.disabled=false;
      reset();
    } catch (error) { if (current() && version===loadingId) status.textContent=error.message; }
  }
  form.oninput=reset;
  sourceSelect.onchange=loadSource;
  void loadSource();
  go.onclick=async()=>{
    if (!loaded) return;
    const {node:source, url}=loaded;
    const linked=()=>current() && !source.removed && source.asset?.dataUrl===url && source.targets.has(id) && material.nodes.get(source.id)===source;
    try {
      if (!linked()) throw Error("全景连线或镜头已变化，请重新打开。");
      if (proposed) {
        if (proposed.url !== url) throw Error("全景图已替换，请重新取景。");
        material.addImages(id, proposed.assets, position(id),2,source,true);
        dialog.close();
        return;
      }
      result.replaceChildren();
      const requests=[...form.querySelectorAll("section")].filter(row=>row.querySelector("input").checked).map(row=>({
        startSeconds:Number(row.querySelector("input").value),requirement:row.querySelector("input[type=text]").value.trim()
      }));
      if (!requests.length || pending) return;
      pending=true; go.disabled=true;
      for (const control of form.querySelectorAll("input,select")) control.disabled=true;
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
        proposed={url,assets}; go.textContent="采用并连接本镜";
        status.textContent="采用后替换所选时段及未分段的旧机位连线。";
      } else status.textContent="有时段找不到匹配画面。请调整取景要求或全景图后重选。";
    } catch(error) {if(current()) status.textContent=error.message;}
    finally {
      pending=false;
      if(current()) {
        for(const control of form.querySelectorAll("input,select"))control.disabled=false;
        go.disabled=!form.querySelector("input:checked");
      }
    }
  };
}
