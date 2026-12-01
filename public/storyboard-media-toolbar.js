import { cameraModeOptions, canvasImageAsset, loadCanvasImage, mountPanoramaViewer } from "./canvas-panorama.js";

const icons = {
  subtitles:"M3 5h18v14H3z M6 14h4m3 0h4M3 2l18 20",
  frame:"M4 8V4h4m8 0h4v4m0 8v4h-4M8 20H4v-4m3-7h3l1-2h3l1 2h2v7H7z",
  download:"M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  panorama:"M2 6q10-5 20 0v13q-10-5-20 0z M7 5v11m10-11v11",
  view:"M3 9V5h4m10 0h4v4m0 6v4h-4M7 19H3v-4 M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  original:"M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5",
  grid:"M3 3h18v18H3z M9 3v18m6-18v18M3 9h18M3 15h18"
};
function button(action,label,mode,title=label) {
  return `<button type="button" data-media-tool="${action}" data-for="${mode}" title="${title}" aria-label="${title}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[action]}"/></svg><span>${label}</span></button>`;
}
export function mediaToolbarHtml() {
  return `<div class="sc-media-tools" role="group" aria-label="节点媒体工具" hidden>
    ${button("subtitles","去字幕","video")}${button("frame","抽帧","video","抽取当前帧为图片节点")}
    ${button("panorama","生成 720° 全景","image")}${button("view","按全景图取景","image")}${button("grid","宫格切分","image")}${button("original","查看原图","image")}
    ${button("download","下载","both")}</div>`;
}

function download(url,name) {
  const link = document.createElement("a");
  link.href = url; link.download = name;
  link.click();
}

function currentFrame(video) {
  if (!video || video.readyState < 2 || video.seeking || !video.videoWidth) throw Error("请等画面载入，或暂停在需要的那一帧。");
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video,0,0);
  return canvas;
}

function selectRegion(surface,marker) {
  let region = {x:.12,y:.78,width:.76,height:.14}, start;
  function paint() {
    Object.assign(marker.style,{left:region.x*100+"%",top:region.y*100+"%",width:region.width*100+"%",height:region.height*100+"%"});
  }
  const point = ev=>{
    const r=surface.getBoundingClientRect();
    return {x:Math.max(0,Math.min(1,(ev.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(ev.clientY-r.top)/r.height))};
  };
  surface.onpointerdown = ev=>{
    if (ev.button!==0) return;
    start=point(ev); surface.setPointerCapture(ev.pointerId);
  };
  surface.onpointermove = ev=>{
    if (!start) return;
    const end=point(ev);
    region={x:Math.min(start.x,end.x),y:Math.min(start.y,end.y),width:Math.abs(start.x-end.x),height:Math.abs(start.y-end.y)};
    paint();
  };
  surface.onlostpointercapture = ()=>{start=null;};
  paint();
  return ()=>region;
}

export function mountMediaToolbar({root,view,material,position,columns,popup,escape:e,focus,removeSubtitles,imageTools}) {
  const bar = root.querySelector(".sc-media-tools"), dialog = root.querySelector(".sc-dialog");
  const viewport = root.querySelector(".sc-viewport"), body = dialog.querySelector("[data-sc-body]");
  function current() {
    if (view.deselected) return null;
    const mat = material.selectedTarget();
    if (mat) {
      const n = mat.node, url = n.asset?.dataUrl || n.slotImage;
      return mat.element && mat.kind === "image" && url && !mat.busy ? {kind:"image",node:n,url,home:n.home,box:material.box(n),name:n.asset?.name || n.slot?.fileName || n.label} : null;
    }
    const video = columns.get(view.shotId)?.querySelector(".sc-cover video");
    return video ? {kind:"video",video,url:video.getAttribute("src"),home:view.shotId,box:position(view.shotId),name:view.shotId} : null;
  }
  function dock() {
    const item=current();
    if (!item) {bar.hidden=true;return;}
    const b=item.box, x=view.x+b.x*view.scale, y=view.y+b.y*view.scale;
    bar.hidden = x+b.width*view.scale < 0 || x > viewport.clientWidth || y+b.height*view.scale < 0 || y > viewport.clientHeight;
    if (bar.hidden) return;
    bar.dataset.kind=item.kind;
    const isPanorama = item.node?.asset?.projection === "equirectangular";
    bar.querySelector("[data-media-tool=panorama]").hidden = isPanorama;
    const pick = bar.querySelector("[data-media-tool=view]");
    const label = isPanorama ? "选取视角" : "按全景图取景";
    pick.title = label; pick.setAttribute("aria-label",label); pick.querySelector("span").textContent=label;
    bar.style.left=Math.max(4,Math.min(viewport.clientWidth-bar.offsetWidth-4,x+(b.width*view.scale-bar.offsetWidth)/2))+"px";
    bar.style.top=Math.max(4, y-34-bar.offsetHeight)+"px";
  }
  function add(item,assets,cols) {
    const node=material.addImages(item.home,assets,item.box,cols);
    if (node) focus(node);
    return node;
  }
  function subtitleDialog(item) {
    const frame=currentFrame(item.video);
    popup("去字幕",`<label class="sc-media-mode">处理方式 <select data-subtitle-mode><option value="region">擦除画面字幕</option><option value="track">移除独立字幕轨</option></select></label>
      <div data-subtitle-region><p>拖动框选字幕。整段视频会用选区上下的背景填补这个位置。</p><div class="sc-caption-frame"><i></i></div></div>
      <footer><span role="status"></span><button type="button" data-subtitle-run>生成无字幕副本</button></footer>`,"subtitle");
    const surface=body.querySelector(".sc-caption-frame"),marker=surface.querySelector("i");
    surface.prepend(frame);
    const region=selectRegion(surface,marker), mode=body.querySelector("select"), go=body.querySelector("[data-subtitle-run]");
    mode.onchange=()=>{body.querySelector("[data-subtitle-region]").hidden=mode.value!=="region";};
    go.onclick=async ()=>{
      const status=body.querySelector("[role=status]");
      try {
        go.disabled=true;mode.disabled=true;status.textContent="正在处理视频…";
        const result=await removeSubtitles({url:item.url,mode:mode.value,region:region()});
        if (!go.isConnected || !dialog.open) return;
        body.innerHTML=`<video controls playsinline src="${e(result.url)}"></video><footer><span>无字幕副本已生成</span><button type="button">下载视频</button></footer>`;
        body.querySelector("button").onclick=()=>download(result.url,item.home+"-无字幕.mp4");
      } catch(error) {
        status.textContent=error.message;go.disabled=false;mode.disabled=false;
      }
    };
  }
  async function panoramaViewer(item) {
    popup("全景取景",`<label class="sc-media-mode">取景方式 <select data-camera-mode disabled>${cameraModeOptions}</select></label><canvas class="sc-pano-view" tabindex="0" width="960" height="540" aria-label="取景预览，可用方向键移动"></canvas>
      <p>拖动取景，滚轮缩放。用于本镜会同时连接全景图和取景画面。</p>
      <footer><span role="status"></span><button type="button" data-save-view disabled>仅保存视角</button><button type="button" data-use-view disabled>用于 ${e(item.home)}</button></footer>`,"panorama-view");
    const canvas=body.querySelector("canvas"), buttons=body.querySelectorAll("[data-save-view],[data-use-view]");
    const [w,h] = imageTools.viewAspectRatio().split(":").map(Number);
    canvas.width=Math.round(960*w/Math.max(w,h)); canvas.height=Math.round(960*h/Math.max(w,h));
    const mode=body.querySelector("[data-camera-mode]");
    let drawNow;
    try {
      const source=await imageTools.loadCameraSource(item.node,item.url);
      if (!canvas.isConnected || !dialog.open) return;
      drawNow=mountPanoramaViewer(canvas,source,mode);
      mode.disabled=false;
    } catch (error) {
      if (canvas.isConnected) body.querySelector("[role=status]").textContent=error.message;
      return;
    }
    for (const button of buttons) {
      button.disabled=false;
      button.onclick=()=>{
        try {
          if (current()?.node !== item.node || current()?.url !== item.url) throw Error("全景图已变化，请重新取景。");
          drawNow();
          const asset={...canvasImageAsset(canvas,item.home+"-全景视角.png"),projection:"perspective"};
          const use = button.hasAttribute("data-use-view");
          material.markPanorama(item.node);
          const node=material.addImages(item.home,[asset],item.box,1,use ? item.node : null);
          if (node) { dialog.close(); focus(node); }
        } catch(error) {body.querySelector("[role=status]").textContent=error.message;}
      };
    }
    canvas.focus({preventScroll:true});
  }
  async function panoramaDialog(item) {
    if (item.node.asset?.projection === "equirectangular") return panoramaViewer(item);
    const setting=imageTools.panoramaModel();
    popup("720° 全景图",`<img class="sc-pano-source" src="${e(item.url)}" alt="${e(item.name)}"><p>根据这张参考图补全四周、头顶和脚下的场景，生成一张可环视的全景图。</p>
      <footer><span role="status">${e(setting.model)} · 1 张</span><button type="button" data-pano-run>生成全景图</button></footer>`,"panorama-generate");
    const go=body.querySelector("[data-pano-run]"), status=body.querySelector("[role=status]");
    const quote=async ()=>{
      const price=await imageTools.panoramaQuote(setting);
      if (price!==null) status.textContent=`${setting.model} · 1 张 · ${price} 积分`;
    };
    go.disabled=true;
    try {await quote();go.disabled=false;} catch(error) {status.textContent=error.message;return;}
    go.onclick=async ()=>{
      go.disabled=true;
      try {
        await quote();
        if (!go.isConnected || !dialog.open || current()?.url!==item.url) return;
        dialog.close();
        const node=add(item,[null]);
        if (!node) return;
        await material.replaceImage(node,()=>imageTools.generatePanorama(item.url,node,setting),"正在生成 720° 全景图");
      } catch(error) {status.textContent=error.message;go.disabled=false;}
    };
  }
  function gridDialog(item) {
    popup("宫格切分",'<label class="sc-media-mode">宫格 <select><option value="2">2 × 2</option><option value="3">3 × 3</option></select></label><footer><span role="status">每格生成一个图片节点</span><button type="button">切分图片</button></footer>',"grid");
    const go=body.querySelector("button");
    go.onclick=async ()=>{
      try {
        go.disabled=true;
        const n=Number(body.querySelector("select").value), img=await loadCanvasImage(item.url);
        if (!go.isConnected || !dialog.open) return;
        if (Math.min(img.width,img.height)<n) throw Error("图片太小，无法按此宫格切分。");
        const assets=[];
        for(let i=0;i<n*n;i++) {
          const col=i%n,row=Math.floor(i/n),x=Math.floor(img.width*col/n),y=Math.floor(img.height*row/n);
          const cell=document.createElement("canvas");
          cell.width=Math.floor(img.width*(col+1)/n)-x; cell.height=Math.floor(img.height*(row+1)/n)-y;
          cell.getContext("2d").drawImage(img,x,y,cell.width,cell.height,0,0,cell.width,cell.height);
          assets.push(canvasImageAsset(cell,item.name.replace(/\.[^.]+$/,"")+"-"+(row+1)+"-"+(col+1)+".png"));
        }
        dialog.close();add(item,assets,n);
      } catch(error) {body.querySelector("[role=status]").textContent=error.message;go.disabled=false;}
    };
  }
  root.addEventListener("click",async ev=>{
    const b=ev.target.closest("[data-media-tool],[data-player-frame],[data-pick-panorama]");
    if (!b) return;
    if (b.dataset.pickPanorama) material.selectNode(material.nodes.get(b.dataset.pickPanorama));
    const item=current();
    if (!item) return;
    const action=b.dataset.mediaTool || (b.dataset.pickPanorama ? "view" : "frame");
    try {
      if (action==="download") {
        if (item.kind==="video") download(item.url,item.name+"."+(item.url.match(/\.(mp4|mov|webm)(?:$|[?#])/i)?.[1] || "mp4"));
        else {
          const response=await fetch(item.url);
          if (!response.ok) throw Error("图片下载失败。");
          const blob=await response.blob(), url=URL.createObjectURL(blob);
          const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[blob.type] || "png";
          download(url,item.name.replace(/\.(?:png|jpe?g|webp)$/i,"")+"."+ext);
          setTimeout(()=>URL.revokeObjectURL(url),1000);
        }
      }
      if (action==="original") popup(item.name,`<img class="sc-original-image" alt="${e(item.name)}" src="${e(item.url)}">`,"original");
      if (action==="grid") gridDialog(item);
      if (action==="frame") add(item,[canvasImageAsset(currentFrame(item.video),item.home+"-"+item.video.currentTime.toFixed(2)+"s.png")]);
      if (action==="subtitles") subtitleDialog(item);
      if (action==="view") await panoramaViewer(item);
      if (action==="panorama") await panoramaDialog(item);
    } catch(error) {if (root.isConnected) popup("媒体工具",`<p role="alert">${e(error.message)}</p>`,"media-error");}
  });
  return {dock};
}
