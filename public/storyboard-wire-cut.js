// Sample in screen pixels so fast swipes, zoom and curved wires use the same hit area.
// The SVG hit paths sit under the cards, so a covered wire cannot be cut through a node.
export function mountWireCut(viewport, { canCut, disconnect }) {
  const svg = viewport.querySelector(".sc-cut-trail");
  const trail = svg.firstElementChild;
  let stroke, suppressMenu = false;
  const overlay = ".sc-material-editor,.sc-inspector,.sc-media-tools,.sc-add-menu,.sc-group-actions,.sc-player";

  function trace(x, y) {
    const point = svg.createSVGPoint();
    const bounds = svg.getBoundingClientRect();
    point.x = x - bounds.left;
    point.y = y - bounds.top;
    trail.points.appendItem(point);
  }
  function move(event) {
    if (stroke?.id !== event.pointerId) return;
    const x = event.clientX, y = event.clientY;
    const dx = x - stroke.x, dy = y - stroke.y;
    const distance = Math.hypot(dx, dy);
    if (!distance || (!stroke.dragged && distance < 4)) return;
    stroke.dragged = true;
    const steps = Math.ceil(distance / 3);
    for (let i = 0; i <= steps; i++) {
      const elements = document.elementsFromPoint(stroke.x + dx * i / steps, stroke.y + dy * i / steps);
      for (const el of elements) {
        if (!el.classList.contains("sc-wire-hit") || !viewport.contains(el)) break;
        if (stroke.hits.has(el)) continue;
        const [node, shot, kind] = JSON.parse(el.dataset.link);
        if (!canCut(node, shot, kind)) continue;
        stroke.hits.set(el, [node, shot, kind]);
        el.classList.add("sc-cut-hit");
      }
    }
    trace(x, y);
    stroke.x = x; stroke.y = y;
  }
  function finish(commit = false) {
    if (!stroke) return;
    const { id, hits } = stroke;
    stroke = null;
    window.removeEventListener("blur", cancel);
    for (const el of hits.keys()) el.classList.remove("sc-cut-hit");
    viewport.classList.remove("sc-cutting");
    trail.points.clear();
    if (viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id);
    if (commit && hits.size) disconnect(hits.values());
  }
  viewport.addEventListener("pointerdown", event => {
    suppressMenu = false;
    if (!event.altKey || event.button !== 2 || !event.isPrimary || stroke || event.target.closest(overlay)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressMenu = true;
    if (viewport.classList.contains("sc-hide-wires")) return;
    viewport.focus({ preventScroll:true });
    viewport.setPointerCapture(event.pointerId);
    stroke = { id:event.pointerId, x:event.clientX, y:event.clientY, hits:new Map(), dragged:false };
    window.addEventListener("blur", cancel);
    viewport.classList.add("sc-cutting");
    trace(stroke.x, stroke.y);
  }, true);
  viewport.addEventListener("pointermove", event => {
    if (stroke?.id !== event.pointerId) return;
    for (const sample of event.getCoalescedEvents?.() || []) move(sample);
    move(event);
  });
  viewport.addEventListener("pointerup", event => {
    if (stroke?.id !== event.pointerId) return;
    move(event);
    finish(true);
  });
  for (const type of ["pointercancel", "lostpointercapture"]) {
    viewport.addEventListener(type, event => { if (stroke?.id === event.pointerId) finish(); });
  }
  viewport.addEventListener("contextmenu", event => {
    if (!suppressMenu) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressMenu = false;
  }, true);
  viewport.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !stroke) return;
    event.preventDefault(); event.stopPropagation(); finish();
  });
  const cancel = () => finish();
  return cancel;
}
