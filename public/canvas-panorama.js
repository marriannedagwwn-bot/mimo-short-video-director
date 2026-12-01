// Equirectangular textures wrap in longitude. Latitude runs from the zenith to the nadir.
export async function loadCanvasImage(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

export function canvasImageAsset(canvas, name, type = "image/png") {
  const dataUrl = canvas.toDataURL(type, .96);
  if (dataUrl === "data:,") throw Error("图片尺寸超出了浏览器可导出的范围。");
  const base64Length = dataUrl.length - dataUrl.indexOf(",") - 1;
  const padding = dataUrl.endsWith("==") ? 2 : dataUrl.endsWith("=") ? 1 : 0;
  return {mediaType:"image",source:"upload",name,dataUrl,width:canvas.width,height:canvas.height,sizeBytes:base64Length * .75 - padding};
}

export async function panoramaAsset(asset) {
  const image = await loadCanvasImage(asset.dataUrl);
  if (image.width < image.height) throw Error("图片模型返回了竖图，无法用作全景纹理。");
  return normalizedPanorama(image);
}

function normalizedPanorama(image) {
  const canvas = document.createElement("canvas");
  canvas.width = 2 * Math.floor(image.width / 2);
  canvas.height = canvas.width / 2;
  canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
  return {...canvasImageAsset(canvas,"720° 全景图.jpg","image/jpeg"), projection:"equirectangular", nativeAspect:image.width/image.height};
}

// Saved panoramas from older canvases contain only the normalized JPEG. Recover the
// original only when the immutable provider output reproduces that exact node.
export async function cameraSource(url, asset, originalUrl) {
  const image = await loadCanvasImage(url);
  if (asset?.nativeAspect > 0 && Number.isFinite(asset.nativeAspect)) return {image, aspect:asset.nativeAspect};
  if (originalUrl && asset?.projection === "equirectangular") {
    let original;
    try { original = await loadCanvasImage(originalUrl); } catch { /* The saved image is still available. */ }
    if (original && normalizedPanorama(original).dataUrl === url) {
      return {image:original, aspect:original.width/original.height};
    }
  }
  return {image, aspect:image.width/image.height};
}

export const cameraModeOptions = '<option value="flat">原图等比取景</option><option value="sphere">球形全景取景</option>';
export function defaultCameraMode(aspect) {
  // Aspect is a starting suggestion; wide illustrations can also be 2:1.
  return Math.abs(aspect/2 - 1) <= 0.025 ? "sphere" : "flat";
}

function flatCrop(image, aspect, outputAspect, x, y, coverage) {
  // Coordinates are computed in native proportions, then mapped to stored pixels.
  const width = image.width * Math.min(1,outputAspect/aspect) * coverage;
  const height = image.height * Math.min(1,aspect/outputAspect) * coverage;
  return [(image.width-width)*x, (image.height-height)*y, width, height];
}

export function cameraRenderer(source, mode) {
  if (mode === "flat") return (canvas, view) => {
    const region = flatCrop(source.image, source.aspect, canvas.width/canvas.height, view.x, view.y, view.coverage);
    canvas.getContext("2d").drawImage(source.image,...region,0,0,canvas.width,canvas.height);
  };
  return sphereRenderer(source.image);
}

export function focalPixels(width, height, degrees) {
  return Math.max(width,height) / (2*Math.tan(degrees*Math.PI/360));
}

function sphereRenderer(image) {
  const texture = document.createElement("canvas");
  texture.width = Math.min(image.width,4096);
  texture.height = texture.width / 2;
  const ctx = texture.getContext("2d",{willReadFrequently:true});
  ctx.drawImage(image,0,0,texture.width,texture.height);
  const w = texture.width, h = texture.height;
  const pixels = new Uint32Array(ctx.getImageData(0,0,w,h).data.buffer);
  return function render(canvas, view) {
    const yaw = view.yaw*Math.PI/180, pitch = view.pitch*Math.PI/180;
    const out = canvas.getContext("2d");
    const frame = out.createImageData(canvas.width,canvas.height);
    const target = new Uint32Array(frame.data.buffer);
    const focal = focalPixels(frame.width,frame.height,view.fov);
    const cos = Math.cos(pitch), sin = Math.sin(pitch);
    for (let y = 0; y < frame.height; y++) {
      const dy = (frame.height / 2 - y - .5) / focal;
      const up = dy * cos + sin, front = cos - dy * sin;
      for (let x = 0; x < frame.width; x++) {
        const dx = (x + .5 - frame.width / 2) / focal;
        const lon = yaw + Math.atan2(dx,front);
        const lat = Math.atan2(up, Math.sqrt(dx*dx + front*front));
        const u = Math.floor((.5 + lon / (2 * Math.PI)) * w);
        const v = Math.min(h-1, Math.max(0, Math.floor((.5 - lat / Math.PI) * h)));
        target[y*frame.width+x] = pixels[v*w+((u%w)+w)%w];
      }
    }
    out.putImageData(frame,0,0);
  }
}

export function mountPanoramaViewer(canvas, source, modeSelect) {
  const clamp = (n, min, max) => Math.max(min,Math.min(max,n));
  const view = {yaw:0,pitch:0,fov:68,x:.5,y:.5,coverage:.85};
  let render, drag, pending = 0;
  function draw() {
    pending = 0;
    render(canvas,view);
  }
  function switchMode() {
    render = cameraRenderer(source,modeSelect.value);
    draw();
  }
  modeSelect.value = defaultCameraMode(source.aspect);
  modeSelect.onchange = switchMode;
  function move(horizontal, vertical, zoom = 0) {
    if (modeSelect.value === "flat") {
      view.x = clamp(view.x + horizontal,0,1);
      view.y = clamp(view.y - vertical,0,1);
      view.coverage = clamp(view.coverage + zoom*.012,.2,1);
    } else {
      view.yaw = (view.yaw + horizontal*view.fov) % 360;
      view.pitch = clamp(view.pitch + vertical*view.fov,-90,90);
      view.fov = clamp(view.fov+zoom,30,82);
    }
    if (!pending) pending = requestAnimationFrame(draw);
  }
  canvas.onpointerdown = ev => {
    if (ev.button !== 0) return;
    canvas.setPointerCapture(ev.pointerId);
    drag = {id:ev.pointerId,x:ev.clientX,y:ev.clientY};
  };
  canvas.onpointermove = ev => {
    if (drag?.id !== ev.pointerId) return;
    const size = Math.max(canvas.clientWidth,canvas.clientHeight);
    move((drag.x-ev.clientX)/size,(ev.clientY-drag.y)/size);
    drag.x = ev.clientX; drag.y = ev.clientY;
  };
  canvas.onlostpointercapture = () => {drag=null;};
  canvas.addEventListener("wheel",ev=>{ev.preventDefault();move(0,0,Math.sign(ev.deltaY)*4);},{passive:false});
  canvas.onkeydown = ev => {
    const delta = {ArrowRight:[.12,0],ArrowLeft:[-.12,0],ArrowUp:[0,.12],ArrowDown:[0,-.12],"+":[0,0,-5],"-":[0,0,5]}[ev.key];
    if (delta) { ev.preventDefault(); move(...delta); }
  };
  switchMode();
  return () => { if (pending) { cancelAnimationFrame(pending); draw(); } };
}
