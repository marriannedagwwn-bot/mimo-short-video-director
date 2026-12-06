let nextPathId = 0;

const CORNER_K = 0.60;

function roundNum(v) {
  return Math.round(v * 10) / 10;
}

/**
 * Smooth rounded cubic corner helper (from point before corner -> corner -> point after corner).
 * p0 = corner - dirIn * r, p3 = corner + dirOut * r
 */
function cubicCorner(cx, cy, x0, y0, x3, y3) {
  const c1x = roundNum(x0 + (cx - x0) * CORNER_K);
  const c1y = roundNum(y0 + (cy - y0) * CORNER_K);
  const c2x = roundNum(x3 + (cx - x3) * CORNER_K);
  const c2y = roundNum(y3 + (cy - y3) * CORNER_K);
  return `C ${c1x} ${c1y} ${c2x} ${c2y} ${roundNum(x3)} ${roundNum(y3)}`;
}

/**
 * Compute an architectural rounded-bus wire from a material node right edge (x1, y1)
 * to a target shot left edge (x2, y2), converging horizontally through the '+' hub.
 */
export function materialWirePath(x1, y1, x2, y2, { hubOffset = 20, busOffset = 48 } = {}) {
  const sx = roundNum(x1);
  const sy = roundNum(y1);
  const ex = roundNum(x2);
  const ey = roundNum(y2);
  const dy = ey - sy;
  const absDy = Math.abs(dy);
  const dx = ex - sx;

  // Nearly straight horizontal forward wire
  if (dx >= 12 && absDy < 3) {
    return `M ${sx} ${sy} L ${ex} ${ey}`;
  }

  const hx = roundNum(ex - hubOffset);
  const span = hx - sx;

  // Normal forward connection: shared vertical convergence spine right before the '+' hub.
  // Column-2 nodes glide straight through the open alleys between Column-1 cards before joining the spine.
  if (span >= 28) {
    const idealBusX = hx - busOffset;
    const busX = roundNum(sx <= idealBusX - 20 ? idealBusX : sx + span * 0.5);
    const sign = dy >= 0 ? 1 : -1;
    const r1 = roundNum(Math.min(48, Math.max(0, busX - sx) * 0.9, absDy * 0.48));
    const r2 = roundNum(Math.min(48, Math.max(0, hx - busX) * 0.95, absDy * 0.48));
    const segs = [`M ${sx} ${sy}`];
    if (busX - r1 > sx + 0.5) segs.push(`L ${roundNum(busX - r1)} ${sy}`);
    segs.push(cubicCorner(busX, sy, busX - r1, sy, busX, sy + sign * r1));
    if (absDy > r1 + r2 + 0.5) segs.push(`L ${busX} ${roundNum(ey - sign * r2)}`);
    segs.push(cubicCorner(busX, ey, busX, ey - sign * r2, busX + r2, ey));
    if (ex > busX + r2 + 0.5) segs.push(`L ${ex} ${ey}`);
    return segs.join(" ");
  }

  // Close-overlap or backward-dragged wire: graceful rounded S-detour around the cards
  const pad = 44;
  const outX = roundNum(sx + pad);
  const inX = roundNum(Math.min(hx, ex - hubOffset) - pad);
  const midY = roundNum(
    absDy >= 120
      ? (sy + ey) / 2
      : (sy <= ey ? Math.min(sy, ey) - 120 : Math.max(sy, ey) + 120)
  );
  const s1 = midY >= sy ? 1 : -1;
  const s2 = ey >= midY ? 1 : -1;
  const backSpan = Math.max(24, outX - inX);
  const rOut = roundNum(Math.min(34, pad * 0.85, Math.abs(midY - sy) * 0.48));
  const rMid1 = roundNum(Math.min(34, backSpan * 0.45, Math.abs(midY - sy) * 0.48));
  const rMid2 = roundNum(Math.min(34, backSpan * 0.45, Math.abs(ey - midY) * 0.48));
  const rIn = roundNum(Math.min(34, pad * 0.85, Math.abs(ey - midY) * 0.48));

  return [
    `M ${sx} ${sy}`,
    `L ${roundNum(outX - rOut)} ${sy}`,
    cubicCorner(outX, sy, outX - rOut, sy, outX, sy + s1 * rOut),
    `L ${outX} ${roundNum(midY - s1 * rMid1)}`,
    cubicCorner(outX, midY, outX, midY - s1 * rMid1, outX - rMid1, midY),
    `L ${roundNum(inX + rMid2)} ${midY}`,
    cubicCorner(inX, midY, inX + rMid2, midY, inX, midY + s2 * rMid2),
    `L ${inX} ${roundNum(ey - s2 * rIn)}`,
    cubicCorner(inX, ey, inX, ey - s2 * rIn, inX + rIn, ey),
    `L ${ex} ${ey}`
  ].join(" ");
}

/**
 * Compute a clean sequence wire between shot A and shot B.
 * When `underpass` is provided ({ from, to, lane }), routes cleanly underneath with smooth cubic elbows.
 */
export function sequenceWirePath(a, b, underpass = null) {
  if (underpass) {
    const from = roundNum(underpass.from);
    const to = roundNum(underpass.to);
    const yA = roundNum(a.y + a.height);
    const yB = roundNum(b.y + b.height);
    const lane = roundNum(underpass.lane);
    const span = Math.abs(to - from);
    const dir = to >= from ? 1 : -1;
    const rA = roundNum(Math.min(54, Math.max(12, (lane - yA) * 0.72), span * 0.32));
    const rB = roundNum(Math.min(54, Math.max(12, (lane - yB) * 0.72), span * 0.32));
    return [
      `M ${from} ${yA}`,
      `L ${from} ${roundNum(lane - rA)}`,
      cubicCorner(from, lane, from, lane - rA, from + dir * rA, lane),
      `L ${roundNum(to - dir * rB)} ${lane}`,
      cubicCorner(to, lane, to - dir * rB, lane, to, lane - rB),
      `L ${to} ${yB}`
    ].join(" ");
  }
  const x1 = roundNum(a.x + a.width);
  const y1 = roundNum(a.y + a.height / 2);
  const x2 = roundNum(b.x);
  const y2 = roundNum(b.y + b.height / 2);
  if (Math.abs(y2 - y1) < 2) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const bend = roundNum(Math.max(36, Math.min(260, Math.abs(x2 - x1) * 0.48)));
  return `M ${x1} ${y1} C ${roundNum(x1 + bend)} ${y1} ${roundNum(x2 - bend)} ${y2} ${x2} ${y2}`;
}

function estimatePathLength(d) {
  const nums = String(d || "").match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 4) return 240;
  let total = 0;
  let px = Number(nums[0]);
  let py = Number(nums[1]);
  for (let i = 2; i + 1 < nums.length; i += 2) {
    const nx = Number(nums[i]);
    const ny = Number(nums[i + 1]);
    total += Math.hypot(nx - px, ny - py);
    px = nx;
    py = ny;
  }
  return Math.max(80, total);
}

const FLOW_LAYERS = [
  { name: "glow", factor: 1.0 },
  { name: "tail", factor: 0.92 },
  { name: "mid", factor: 0.62 },
  { name: "core", factor: 0.34 },
  { name: "tip", factor: 0.13 }
];

// Keep each SVG path and its optical light animation alive while a node is being dragged.
export function createWireRenderer(svg) {
  const wires = new Map();
  const element = name => document.createElementNS(svg.namespaceURI, name);

  function syncFlowMetrics(wire, d, order) {
    let total = 0;
    try {
      if (typeof wire.path.getTotalLength === "function") total = wire.path.getTotalLength();
    } catch { /* ignore detached SVG */ }
    if (!Number.isFinite(total) || total < 10) total = estimatePathLength(d);
    const len = roundNum(total);
    // Consistent visual comet length (~48..145px) regardless of wire length, strictly ONE comet per wire
    const tailLen = roundNum(Math.max(48, Math.min(145, len * 0.34)));
    const period = roundNum(len + tailLen + 44);
    const duration = roundNum(Math.max(2.3, Math.min(3.4, 1.85 + Math.sqrt(len) * 0.05)));
    const delay = roundNum(-(order % 6) * 0.08);
    wire.group.style.setProperty("--sc-wire-len", `${len}px`);
    wire.group.style.setProperty("--sc-wire-period", `${period}px`);
    wire.group.style.setProperty("--sc-flow-dur", `${duration}s`);
    wire.group.style.setProperty("--sc-flow-delay", `${delay}s`);
    wire.group.style.setProperty("--sc-comet-len", `${tailLen}px`);
  }

  return function draw(segments) {
    const remaining = new Set(wires.keys());
    let flowOrder = 0;
    for (const {key, d, className = "", flowing = false, cuttable = false, order} of segments) {
      remaining.delete(key);
      let wire = wires.get(key);
      if (!wire) {
        const group = element("g");
        const path = element("path");
        path.id = "sc-wire-path-" + (++nextPathId);
        group.append(path);
        svg.append(group);
        let hit;
        if (cuttable) {
          hit = element("path");
          hit.classList.add("sc-wire-hit");
          hit.dataset.link = key;
          group.append(hit);
        }
        wire = {group, path, hit, light: null, lastD: ""};
        wires.set(key, wire);
      }
      const {group, path} = wire;
      const dChanged = wire.lastD !== d;
      if (dChanged) {
        wire.lastD = d;
        path.setAttribute("d", d);
        wire.hit?.setAttribute("d", d);
      }
      if (group.getAttribute("class") !== className) group.setAttribute("class", className);
      if (flowing) {
        const idx = Number.isFinite(order) ? order : flowOrder++;
        if (!wire.light) {
          wire.light = element("g");
          wire.light.classList.add("sc-wire-flow");
          for (const layer of FLOW_LAYERS) {
            const stroke = element("use");
            stroke.setAttribute("href", "#" + path.id);
            stroke.classList.add("sc-flow-" + layer.name);
            wire.light.append(stroke);
          }
          group.append(wire.light);
          syncFlowMetrics(wire, d, idx);
        } else if (dChanged) {
          syncFlowMetrics(wire, d, idx);
        }
      } else if (wire.light) {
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
