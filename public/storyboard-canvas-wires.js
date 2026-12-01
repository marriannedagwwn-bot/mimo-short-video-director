let nextPathId = 0;

// Keep each SVG path and its animation alive while a node is being dragged.
export function createWireRenderer(svg) {
  const wires = new Map();
  const element = name => document.createElementNS(svg.namespaceURI, name);

  return function draw(segments) {
    const remaining = new Set(wires.keys());
    for (const {key, d, className = "", flowing = false, cuttable = false} of segments) {
      remaining.delete(key);
      let wire = wires.get(key);
      if (!wire) {
        const group = element("g");
        const path = element("path");
        path.id = "sc-wire-path-" + (++nextPathId);
        group.style.setProperty("--sc-flow-delay", -(nextPathId % 7) * .23 + "s");
        group.append(path);
        svg.append(group);
        let hit;
        if (cuttable) {
          hit = element("path");
          hit.classList.add("sc-wire-hit");
          hit.dataset.link = key;
          group.append(hit);
        }
        wire = {group, path, hit, light:null};
        wires.set(key, wire);
      }
      const {group, path} = wire;
      if (path.getAttribute("d") !== d) {
        path.setAttribute("d", d);
        wire.hit?.setAttribute("d", d);
      }
      if (group.getAttribute("class") !== className) group.setAttribute("class", className);
      if (flowing && !wire.light) {
        wire.light = element("g");
        wire.light.classList.add("sc-wire-flow");
        for (const layer of ["halo", "tail", "tip"]) {
          const stroke = element("use");
          stroke.setAttribute("href", "#" + path.id);
          stroke.classList.add("sc-flow-" + layer);
          wire.light.append(stroke);
        }
        group.append(wire.light);
      } else if (!flowing && wire.light) {
        wire.light.remove();
        wire.light = null;
      }
    }
    for (const key of remaining) {
      wires.get(key).group.remove();
      wires.delete(key);
    }
  };
}
