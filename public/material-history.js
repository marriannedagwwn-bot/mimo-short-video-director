const limit = 10;

export function imageVersions(node) {
  const asset = node.asset?.dataUrl ? node.asset : node.slotImage && {
    mediaType:"image", source:"upload", name:node.slot?.fileName || node.label, dataUrl:node.slotImage
  };
  const older = node.imageHistory || [];
  return asset ? [{asset, at:node.imageAt}, ...older.filter(v=>v.asset.dataUrl !== asset.dataUrl)] : older;
}

export function setNodeImage(node, asset, at = Date.now()) {
  const versions = imageVersions(node);
  if (asset?.dataUrl && versions[0]?.asset.dataUrl === asset.dataUrl && (node.asset?.dataUrl || node.slotImage)) {
    node.asset = asset;
    return;
  }
  node.imageHistory = versions.filter(v=>v.asset.dataUrl !== asset?.dataUrl).slice(0,limit-1);
  node.asset = asset;
  node.imageAt = asset ? at : null;
}

function dateLabel(at) {
  if (!at) return "原始图片";
  const d = new Date(at);
  const pad = n => String(n).padStart(2,"0");
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+" "+pad(d.getHours())+":"+pad(d.getMinutes());
}

export function openImageHistory(anchor, node, locked, apply) {
  const entries = imageVersions(node);
  let preview;
  const {pop,close,show} = historyPanel(anchor,entries.length+"/"+limit+" ⓘ","含当前图片，最多保留最近 10 版",()=>!!preview,()=>preview?.remove());
  function enlarge(entry, index) {
    preview = document.createElement("dialog");
    preview.className = "sc-history-preview";
    preview.innerHTML = '<img alt="历史图片预览"><footer><span></span><button type="button">关闭</button></footer>';
    preview.querySelector("img").src = entry.asset.dataUrl;
    preview.querySelector("span").textContent = dateLabel(entry.at);
    preview.querySelector("button").onclick = () => preview.close();
    if (index && !locked()) {
      const use = document.createElement("button");
      use.textContent = "使用此版";
      use.onclick = () => adopt(entry);
      preview.querySelector("footer").append(use);
    }
    document.body.append(preview);
    preview.onclose = () => { preview.remove(); preview = null; };
    preview.showModal();
  }
  function adopt(entry) {
    close();
    if (!locked() && node.imageHistory?.includes(entry)) apply(entry);
  }
  entries.forEach((entry,index)=>{
    const {row,use,expand} = historyRow();
    use.querySelector("img").src = entry.asset.dataUrl;
    use.querySelector("span").textContent = dateLabel(entry.at);
    use.disabled = !!index && locked();
    use.title = !index ? "预览当前图片" : use.disabled ? "节点使用中，暂不可切换" : "使用此版"+(node.slot ? "（同步同名节点）" : "");
    use.onclick = () => index ? adopt(entry) : enlarge(entry,index);
    if (!index) use.insertAdjacentHTML("beforeend","<em>当前</em>");
    expand.onclick = () => enlarge(entry,index);
    pop.append(row);
  });
  return show();
}

export function historyRow() {
  const row = document.createElement("div");
  row.innerHTML = '<button type="button"><img alt=""><span></span></button><button type="button" aria-label="放大预览"><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3h5v5M17 3l-6 6M8 17H3v-5m0 5 6-6"/></svg></button>';
  const [use,expand] = row.querySelectorAll("button");
  return {row,use,expand};
}

export function historyPanel(anchor,summary,hint,hasPreview=()=>false,cleanup=()=>{}) {
  const pop = document.createElement("section");
  pop.className = "sc-image-history";
  pop.setAttribute("role","dialog");
  pop.setAttribute("aria-label","节点历史");
  pop.innerHTML = '<header>节点历史<small></small></header>';
  pop.querySelector("small").textContent = summary;
  pop.querySelector("small").title = hint;
  const controller = new AbortController();
  const signal = controller.signal;

  function close() {
    controller.abort();
    cleanup();
    pop.remove();
    anchor.setAttribute("aria-expanded","false");
  }
  function show() {
    document.body.append(pop);
    anchor.setAttribute("aria-expanded","true");
    const rect = anchor.getBoundingClientRect();
    const left = rect.right+14+pop.offsetWidth <= innerWidth ? rect.right+14 : anchor.closest(".sc-material,.sc-node-preview").getBoundingClientRect().left-pop.offsetWidth-14;
    pop.style.left = Math.max(8,Math.min(innerWidth-pop.offsetWidth-8,left < 8 ? rect.right-pop.offsetWidth : left))+"px";
    pop.style.top = Math.max(8,Math.min(rect.top,innerHeight-pop.offsetHeight-8))+"px";
    document.addEventListener("pointerdown",event=>{
      if (!hasPreview() && !pop.contains(event.target) && !anchor.contains(event.target)) close();
    },{capture:true,signal});
    document.addEventListener("keydown",event=>{
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!hasPreview()) { close(); anchor.focus({preventScroll:true}); }
      }
    },{capture:true,signal});
    window.addEventListener("resize",close,{signal});
    window.addEventListener("wheel",event=>{
      if (!hasPreview() && !pop.contains(event.target)) close();
    },{signal,passive:true});
    pop.querySelector("button").focus({preventScroll:true});
    return close;
  }
  return {pop,close,show};
}
