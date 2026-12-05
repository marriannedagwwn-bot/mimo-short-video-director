// IDs stay stable between the contact sheets and the adopted full-size view.
// Sphere angles refer to the longer side of the frame in every output format.
const bands = [[-24,56,.42], [0,82,.96], [24,68,.72], [-74,78,.57], [74,78,.84]];
export const cameraSheets = bands.map(([pitch,fov,coverage],row) =>
  Array.from({length:12},(_,col) => ({
    id:row*12+col+1, yaw:col*30, pitch, fov, coverage,
    x:(col%4)/3, y:Math.floor(col/4)/2
  })));

export function beatForCamera(shot, binding) {
  return Boolean(shot?.shotId && binding?.shotId === shot.shotId && shot.beats?.some(beat =>
    beat.startSeconds === binding.startSeconds && beat.endSeconds === binding.endSeconds));
}

export function rangeLabel(binding) {
  return `${binding.startSeconds}–${binding.endSeconds} 秒`;
}

export function connectedPanoramas(nodes, shotId) {
  return [...nodes.values()].filter(node => !node.removed && node.type === "image" &&
    node.asset?.projection === "equirectangular" && node.asset.dataUrl && node.targets.has(shotId));
}

export function cameraSourceUrl(node) {
  if (node?.asset?.projection === "equirectangular") return node.asset.dataUrl;
  if (node?.asset?.projection || node?.slot?.type === "角色") return "";
  return node?.asset?.dataUrl || (node?.slot?.type === "场景" ? node.slotImage : "");
}

export function connectedCameraSources(nodes, shotId) {
  return [...nodes.values()].filter(node => node.type === "image" && !node.removed && node.targets.has(shotId) && cameraSourceUrl(node));
}

export function cameraSheetsForModel(render, ratio) {
  const [rw,rh] = ratio.split(":").map(Number);
  const aspect = rw/rh;
  const thumb = document.createElement("canvas");
  thumb.width = Math.round(320*Math.min(1,aspect));
  thumb.height = Math.round(320*Math.min(1,1/aspect));
  return cameraSheets.map(views => {
    const sheet = document.createElement("canvas");
    sheet.width = 4*thumb.width;
    sheet.height = 3*(thumb.height+26);
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#171717";
    ctx.fillRect(0,0,sheet.width,sheet.height);
    ctx.font = "bold 20px sans-serif";
    ctx.fillStyle = "#ffffff";
    views.forEach((view,i) => {
      render(thumb,view);
      const x=(i%4)*thumb.width, y=Math.floor(i/4)*(thumb.height+26);
      ctx.fillText(String(view.id),x+6,y+20);
      ctx.drawImage(thumb,x,y+26);
    });
    return sheet.toDataURL("image/jpeg",.87);
  });
}
