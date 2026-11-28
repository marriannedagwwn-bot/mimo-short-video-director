// Groups are a canvas layout choice. Membership is independent of shot inputs and the signed Plan.
export function mountCanvasGroups({root,view,entries,clearSingle,editSingle,changed}) {
  const viewport = root.querySelector(".sc-viewport"), world = root.querySelector(".sc-world");
  const selected = new Set(), outlines = document.createElement("div");
  outlines.className = "sc-group-outlines"; world.prepend(outlines);
  const tools = document.createElement("div");
  tools.className = "sc-group-actions"; tools.hidden = true;
  tools.innerHTML = '<output aria-live="polite"></output><button type="button" data-group-create>成组</button><button type="button" data-group-release>解组</button>';
  viewport.append(tools);
  const marquee = document.createElement("div");
  marquee.className = "sc-marquee"; marquee.hidden = true; viewport.append(marquee);
  const groups = view.groups ||= [];
  const groupOf = id => groups.find(ids=>ids.includes(id));
  const idOf = entry => entry.id || entry.home;
  function bounds(boxes) {
    const x=Math.min(...boxes.map(b=>b.x)), y=Math.min(...boxes.map(b=>b.y));
    return {x,y,width:Math.max(...boxes.map(b=>b.x+b.width))-x,height:Math.max(...boxes.map(b=>b.y+b.height))-y};
  }
  function draw() {
    if(!selected.size && !groups.length && !outlines.childElementCount && tools.hidden)return;
    const rows=new Map(entries().map(entry=>[idOf(entry),entry.box]));
    for(const id of selected)if(!rows.has(id))selected.delete(id);
    for(let i=groups.length-1;i>=0;i--){
      groups[i]=groups[i].filter(id=>rows.has(id));
      if(groups[i].length<2)groups.splice(i,1);
    }
    const frames=groups.map(ids=>({ids,active:ids.every(id=>selected.has(id))}));
    if(selected.size && !frames.some(f=>f.active && f.ids.length===selected.size))frames.push({ids:[...selected],active:true});
    while(outlines.childElementCount>frames.length)outlines.lastElementChild.remove();
    frames.forEach(({ids,active},i)=>{
      let frame=outlines.children[i];
      if(!frame){frame=document.createElement("div");outlines.append(frame);}
      const box=bounds(ids.map(id=>rows.get(id)));
      Object.assign(frame.style,{left:(box.x-10)+"px",top:(box.y-25)+"px",width:(box.width+20)+"px",height:(box.height+35)+"px"});
      frame.classList.toggle("sc-set-active",active);
    });
    tools.hidden=!selected.size;
    if(!tools.hidden){
      tools.querySelector("output").textContent="已选 "+selected.size+" 个节点";
      tools.querySelector("[data-group-create]").hidden=selected.size<2 || groups.some(g=>g.length===selected.size && g.every(id=>selected.has(id)));
      tools.querySelector("[data-group-release]").hidden=![...selected].some(groupOf);
    }
  }
  function clear() { if(selected.size){selected.clear();draw();} }
  function choose(ids,extend=false) {
    if(!extend)selected.clear();
    else if(!selected.size){for(const entry of entries())if(entry.selected)selected.add(idOf(entry));}
    for(const id of ids)selected.add(id);
    clearSingle();draw();
  }
  function updateGroup(create) {
    if(!selected.size || (create && selected.size<2))return;
    for(let i=groups.length-1;i>=0;i--) {
      groups[i]=groups[i].filter(id=>!selected.has(id));
      if(groups[i].length<2)groups.splice(i,1);
    }
    if(create)groups.push([...selected]);
    draw();changed();
  }
  tools.addEventListener("click",ev=>{
    if(ev.target.closest("[data-group-create]"))updateGroup(true);
    if(ev.target.closest("[data-group-release]"))updateGroup(false);
  });
  const nodeId=el=>el?.closest("[data-material]")?.dataset.material || el?.closest("[data-sc-shot]")?.dataset.scShot;
  viewport.addEventListener("click",ev=>{
    const id=nodeId(ev.target);
    if(!id || viewport.classList.contains("sc-picking"))return;
    const group=groupOf(id);
    if(ev.shiftKey || group || selected.has(id)){
      ev.stopImmediatePropagation();
      if(ev.shiftKey && selected.has(id)){for(const member of group || [id])selected.delete(member);draw();}
      else if(ev.shiftKey || !selected.has(id))choose(group || [id],ev.shiftKey);
    } else clear();
  },true);
  viewport.addEventListener("dblclick",ev=>{
    const id=nodeId(ev.target);
    if(!id || !selected.has(id))return;
    ev.stopPropagation();clear();editSingle(id);
  });
  let start;
  const point=ev=>{const r=viewport.getBoundingClientRect();return {x:ev.clientX-r.left,y:ev.clientY-r.top};};
  viewport.addEventListener("pointerdown",ev=>{
    if(ev.button!==0 || !ev.shiftKey || !ev.isPrimary || viewport.matches(".sc-hand,.sc-space") || !ev.target.matches(".sc-viewport,.sc-world"))return;
    ev.stopImmediatePropagation();ev.preventDefault();
    start={...point(ev),pointer:ev.pointerId};viewport.setPointerCapture(ev.pointerId);
  },true);
  function rectangle(p) {
    return {x:Math.min(start.x,p.x),y:Math.min(start.y,p.y),width:Math.abs(p.x-start.x),height:Math.abs(p.y-start.y)};
  }
  viewport.addEventListener("pointermove",ev=>{
    if(start?.pointer!==ev.pointerId)return;
    const b=rectangle(point(ev));marquee.hidden=false;
    Object.assign(marquee.style,{left:b.x+"px",top:b.y+"px",width:b.width+"px",height:b.height+"px"});
  });
  viewport.addEventListener("pointerup",ev=>{
    if(start?.pointer!==ev.pointerId)return;
    const b=rectangle(point(ev));start=null;marquee.hidden=true;
    const x=(b.x-view.x)/view.scale, y=(b.y-view.y)/view.scale;
    const ids=entries().filter(({box})=>box.x+box.width>=x && box.x<=x+b.width/view.scale && box.y+box.height>=y && box.y<=y+b.height/view.scale).flatMap(entry=>groupOf(idOf(entry)) || [idOf(entry)]);
    choose(ids,true);
  });
  viewport.addEventListener("lostpointercapture",ev=>{if(start?.pointer===ev.pointerId){start=null;marquee.hidden=true;}});
  root.addEventListener("keydown",ev=>{
    if(root.querySelector("dialog[open]") || ev.target.closest("input,select,textarea,[contenteditable=true]"))return;
    if(ev.key==="Escape" && selected.size){ev.preventDefault();clear();}
    if((ev.metaKey||ev.ctrlKey) && ev.key.toLowerCase()==="g" && selected.size){ev.preventDefault();updateGroup(!ev.shiftKey);}
  });
  return {clear,draw,dragIds(id){return selected.has(id)?[...selected]:groupOf(id) || []; }};
}
