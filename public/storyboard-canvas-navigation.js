// View controls operate on the same world coordinates as the nodes and wires.
export const canvasBackground = ".sc-viewport,.sc-world,.sc-materials,.sc-column,.sc-link";

const paths = {
  list:"m3 8 9-5 9 5-9 5-9-5Zm0 7 9 5 9-5",
  assets:"M3 6h7l2 2h9v12H3V6Z",
  add:"M12 5v14M5 12h14",
  edit:"M6 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm0 8a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm14-7L8.1 14.9M14.5 14.5 20 17M8.1 9.1 12 12",
  pointer:"m5 3 15 10-7 1-3 7-5-18Z",
  hand:"M8 13V7a1.5 1.5 0 0 1 3 0v5-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-3a1.5 1.5 0 0 1 3 0v5c0 4-3 7-7 7-3 0-5-2-7-5l-3-5c-1-2 1-3 3-1l2 2Z",
  map:"m2 5 7-2 6 3 7-2v15l-7 2-6-3-7 2V5Zm7-2v15m6-12v15",
  wire:"M5 17c8 0 4-10 14-10M3 15h4v4H3zM17 5h4v4h-4z",
  arrange:"M3 4h6v6H3zM15 4h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z",
  keys:"M2 5h20v14H2zM5 9h2m2 0h2m2 0h2m2 0h2M6 14h12"
};
function symbol(name) {
  return '<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
}
export function canvasNavigationHtml() {
  return `<nav class="sc-rail" aria-label="画布工具">
    <button type="button" data-nav-list aria-expanded="false" title="节点列表" aria-label="节点列表">${symbol("list")}<span>节点列表</span></button>
    <button type="button" data-nav-assets aria-expanded="false" title="资产库" aria-label="资产库">${symbol("assets")}<span>资产库</span></button>
    <button type="button" data-sc-add aria-expanded="false" title="添加节点" aria-label="添加节点">${symbol("add")}<span>添加节点</span></button>
    <span class="sc-rail-sep" aria-hidden="true"></span>
    <button type="button" data-nav-wires aria-label="隐藏节点连线" title="隐藏节点连线" aria-pressed="true">${symbol("wire")}<span>连线</span></button>
    <button type="button" data-sc-arrange title="整理画布" aria-label="整理画布">${symbol("arrange")}<span>整理</span></button>
    <button type="button" data-nav-help title="快捷键" aria-label="快捷键">${symbol("keys")}</button>
  </nav>
  <aside class="sc-library" hidden aria-label="节点列表">
    <header><strong>节点列表</strong><button type="button" data-nav-list aria-label="收起节点列表">×</button></header>
    <div class="sc-library-filter"><input type="search" aria-label="搜索节点" placeholder="搜索节点"><select aria-label="筛选节点类型"><option value="">全部</option><option>文字</option><option>图片</option><option>视频</option><option>音频</option></select></div>
    <div class="sc-library-items"></div>
  </aside>
  <div class="sc-view-tools" aria-label="画布视图">
    <button type="button" data-nav-hand aria-label="切换抓手工具" title="选择 / 抓手" aria-pressed="false">${symbol("pointer")}</button>
    <button type="button" data-nav-map aria-label="切换小地图" title="小地图" aria-pressed="false">${symbol("map")}</button>
    <button type="button" data-nav-zoom aria-label="缩放选项" aria-expanded="false"><output></output></button>
    <button type="button" class="sc-fit-pill" data-sc-fit aria-label="适合屏幕" title="适合屏幕">适配</button>
  </div>
  <div class="sc-scale-menu" hidden>
    <label>缩放比例 <input type="number" min="8" max="800" aria-label="缩放比例"> %</label>
    <button type="button" data-sc-zoom="1">放大 <kbd>⌘ +</kbd></button><button type="button" data-sc-zoom="-1">缩小 <kbd>⌘ −</kbd></button>
    <button type="button" data-sc-fit>适合屏幕 <kbd>⌘ 0</kbd></button>
    ${[50,100,800].map(v=>`<button type="button" data-nav-scale="${v}">缩放至 ${v}%</button>`).join("")}
  </div><svg class="sc-minimap" hidden aria-label="小地图" role="img"></svg>`;
}

// The editor is outside the transformed world so that typing remains legible at every zoom.
export function dockNodeEditor(panel, box, viewport, view, { topClearance = 12, viewportTop = 6, viewportBottom = 6 } = {}) {
  if (panel.hidden || !box) return;
  const mid = view.x + (box.x + box.width / 2) * view.scale;
  const head = view.y + box.y * view.scale, foot = head + box.height * view.scale;
  const h = panel.offsetHeight, w = panel.offsetWidth;
  const below = viewport.clientHeight - foot - Math.max(12, viewportBottom), above = head - topClearance - viewportTop;
  const y = below < h && above > below ? head - h - topClearance : foot + 12;
  panel.style.left = Math.max(8, Math.min(mid - w / 2, viewport.clientWidth - w - 8)) + "px";
  panel.style.top = Math.max(viewportTop, Math.min(y, viewport.clientHeight - h - viewportBottom)) + "px";
}

export function mountCanvasNavigation({root,view,viewport,entries,focusNode,useAsset,moveTo,setScale,zoom,fit,help,escape:e}) {
  const find = s => root.querySelector(s);
  const list = find(".sc-library"), items = find(".sc-library-items"), map = find(".sc-minimap");
  const scaleMenu = find(".sc-scale-menu"), percent = scaleMenu.querySelector("input");
  const search = list.querySelector("input"), filter = list.querySelector("select");
  let hand = false, drawFrame = 0, currentItems = [], libraryMode = "nodes";
  function listItems() {
    if (list.hidden) return;
    const term = search.value.trim().toLocaleLowerCase();
    const assets=libraryMode==="assets", seen=new Set();
    currentItems = entries().filter(n => (assets ? n.image || n.videoUrl || n.audioUrl : !filter.value || n.kind === filter.value) &&
      (n.home+" "+n.kind+" "+n.name).toLocaleLowerCase().includes(term)).filter(n=>{
        if(!assets)return true;
        const key = n.assetKey || n.videoUrl || n.audioUrl || n.image;
        if(seen.has(key))return false;
        seen.add(key);return true;
      });
    if(assets){
      items.innerHTML=currentItems.map((n,i)=>{
        const title = n.kind === "视频" ? `▶ ${n.home} · ${n.name}` : n.kind === "音频" ? `♪ ${n.home} · ${n.name}` : n.name;
        const preview = n.image || n.videoPoster;
        return `<div class="sc-library-asset"><button type="button" data-nav-index="${i}" title="${e(title)}">${preview ? `<img src="${e(preview)}" alt="">` : ""}<span>${e(title)}</span></button><button type="button" data-nav-use="${i}" aria-label="引用${e(title)}到${e(view.shotId)}">引用</button></div>`;
      }).join("") || "<p>没有匹配的图片、视频或音频</p>";
      return;
    }
    items.innerHTML = currentItems.map((n,i) => `<button type="button" data-nav-index="${i}" aria-current="${n.selected}"><small>${e(n.home)} · ${n.kind}</small><span>${e(n.name)}</span></button>`).join("") || "<p>没有匹配的节点</p>";
  }
  function drawMap() {
    if (map.hasAttribute("hidden")) return;
    const rows = entries();
    const camera = {x:-view.x/view.scale,y:-view.y/view.scale,width:viewport.clientWidth/view.scale,height:viewport.clientHeight/view.scale};
    const boxes = [...rows.map(n=>n.box),camera];
    const x = Math.min(...boxes.map(b=>b.x))-40, y = Math.min(...boxes.map(b=>b.y))-40;
    const width = Math.max(...boxes.map(b=>b.x+b.width))-x+40, height = Math.max(...boxes.map(b=>b.y+b.height))-y+40;
    map.setAttribute("viewBox",[x,y,width,height].join(" "));
    const rect=(b,role)=>`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" class="${role}" />`;
    map.innerHTML = rows.map(n=>rect(n.box,n.selected?"chosen":"node")).join("")+rect(camera,"camera");
  }
  function update() {
    if (drawFrame || map.hasAttribute("hidden")) return;
    drawFrame=requestAnimationFrame(()=>{drawFrame=0;drawMap();});
  }
  function setMenu(open) {
    scaleMenu.hidden = !open;
    find("[data-nav-zoom]").setAttribute("aria-expanded",String(open));
    if (open) percent.value=Math.round(view.scale*100);
  }
  function setList(open,mode=libraryMode) {
    const switched=libraryMode!==mode;
    libraryMode=mode;
    list.hidden=!open;
    const assets=mode==="assets", title=assets?"资产库":"节点列表";
    list.setAttribute("aria-label",title);
    list.querySelector("header strong").textContent=title;
    filter.hidden=assets;
    search.placeholder=assets?"搜索资产":"搜索节点";search.setAttribute("aria-label",search.placeholder);
    if(switched)search.value="";
    find(".sc-rail [data-nav-list]").setAttribute("aria-expanded",String(open && !assets));
    root.querySelectorAll("[data-nav-assets]").forEach(b => b.setAttribute("aria-expanded",String(open && assets)));
    if(open){listItems();search.focus({preventScroll:true});}
  }
  root.addEventListener("click",ev=>{
    const b=ev.target.closest("button");
    if (!b?.hasAttribute("data-nav-zoom") && !ev.target.closest(".sc-scale-menu")) setMenu(false);
    if(!b)return;
    const d=b.dataset;
    if("navList" in d) setList(list.contains(b) ? false : list.hidden || libraryMode!=="nodes","nodes");
    if("navAssets" in d) setList(list.hidden || libraryMode!=="assets","assets");
    if("navUse" in d){const entry=currentItems[Number(d.navUse)];if(entry){setList(false);useAsset(entry);}}
    if("navIndex" in d) { const entry=currentItems[Number(d.navIndex)]; if(entry){setList(false);focusNode(entry);} }
    if("navZoom" in d) setMenu(scaleMenu.hidden);
    if("navScale" in d){setScale(Number(d.navScale)/100);setMenu(false);}
    if(b.closest(".sc-scale-menu") && !("navZoom" in d)) setMenu(false);
    if("navHand" in d){hand=!hand;viewport.classList.toggle("sc-hand",hand);b.innerHTML=symbol(hand?"hand":"pointer");b.setAttribute("aria-pressed",String(hand));}
    if("navWires" in d){const off=viewport.classList.toggle("sc-hide-wires");b.setAttribute("aria-pressed",String(!off));b.title=off?"显示节点连线":"隐藏节点连线";b.setAttribute("aria-label",b.title);}
    if("navMap" in d){const hidden=map.toggleAttribute("hidden");b.setAttribute("aria-pressed",String(!hidden));drawMap();}
    if("navHelp" in d) help();
  });
  search.addEventListener("input",listItems);
  filter.addEventListener("change",listItems);
  percent.addEventListener("change",()=>{if(percent.value&&percent.validity.valid)setScale(Number(percent.value)/100);percent.value=Math.round(view.scale*100);});
  map.addEventListener("pointerdown", ev=>{
    const matrix=map.getScreenCTM();
    if(!matrix)return;
    const point=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(matrix.inverse());
    moveTo(point.x,point.y);
  });
  root.addEventListener("keydown",ev=>{
    if(root.querySelector("dialog[open]") || root.querySelector(".te-workspace:not([hidden])"))return;
    if(ev.key==="Escape" && (!scaleMenu.hidden || !list.hidden)){ev.stopImmediatePropagation();setMenu(false);setList(false);viewport.focus();return;}
    if(ev.target.closest("input,textarea,select,[contenteditable=true]"))return;
    if(!(ev.metaKey||ev.ctrlKey)||ev.altKey)return;
    if(ev.key.toLowerCase()==="f"){ev.preventDefault();setList(true,"nodes");return;}
    if(!["=","+","-","0"].includes(ev.key))return;
    ev.preventDefault();
    if(ev.key==="0")fit();else zoom(ev.key==="-"?1/1.2:1.2);
  },true);
  return {update,listItems,hand:()=>hand,dispose:()=>cancelAnimationFrame(drawFrame)};
}
