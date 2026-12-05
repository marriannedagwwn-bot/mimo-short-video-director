// World dimensions at 100% canvas zoom. Media metadata takes precedence over the requested ratio.
export function mediaNodeSize(width, height) {
  const ratio = width > 0 && height > 0 ? width / height : 1;
  return {
    width: Math.round(350 * Math.min(16, Math.max(1, ratio))),
    height: Math.round(350 * Math.min(16, Math.max(1, 1 / ratio)))
  };
}

// Pack each shot's inputs in stacks of up to three, with space for their titles and ports.
export function packInputs(nodes, sizeOf) {
  const boxes = new Map();
  let right = -120;
  const columns = Math.max(1, Math.ceil(nodes.length / 3));
  const rows = Math.ceil(nodes.length / columns);
  for (let i = 0; i < nodes.length; i += rows) {
    const stack = nodes.slice(i, i + rows);
    const sizes = stack.map(sizeOf);
    const width = Math.max(...sizes.map(s => s.width));
    const height = sizes.reduce((sum, s) => sum + s.height, 0) + 80 * (stack.length - 1);
    let y = -height / 2;
    stack.forEach((n, j) => {
      const size = sizes[j];
      boxes.set(n.id, {x:right - (width + size.width) / 2, y, ...size});
      y += size.height + 80;
    });
    right -= width + 100;
  }
  return {boxes, laneWidth:-right};
}

// Keep each shot's panoramas and camera views in their own rows above its ordinary inputs.
export function packPanoramaShelf(inputs, panoramas, sizeOf, shot) {
  const layout = packInputs(inputs, sizeOf);
  if (!panoramas.length) return layout;
  const tiles = panoramas.map(node => ({id:node.id, ...sizeOf(node)}));
  const laneWidth = Math.max(layout.laneWidth, ...tiles.map(b => b.width - shot.width + 100));
  const left = 100 - laneWidth;
  const bottom = Math.min(-shot.height / 2, ...Array.from(layout.boxes.values(), b => b.y)) - 180;
  let x = left, y = 0, rowHeight = 0;
  for (const tile of tiles) {
    if (x !== left && x + tile.width > shot.width) {
      x = left;
      y += rowHeight + 80;
      rowHeight = 0;
    }
    layout.boxes.set(tile.id, {x, y, width:tile.width, height:tile.height});
    x += tile.width + 80;
    rowHeight = Math.max(rowHeight, tile.height);
  }
  const top = bottom - y - rowHeight;
  for (const tile of tiles) layout.boxes.get(tile.id).y += top;
  return {boxes:layout.boxes, laneWidth};
}

// Old drafts stored offsets from a 226px shot and three compact input rows.
// Recover their centers before applying the new card sizes.
export function compactCanvasCenters(shots, nodes, offsets) {
  const centers = new Map(), stacks = new Map();
  for (const n of nodes.values()) {
    if (n.removed) continue;
    if (!stacks.has(n.home)) stacks.set(n.home, []);
    stacks.get(n.home).push(n);
  }
  let x = 0;
  for (const {shotId} of shots) {
    const peers = stacks.get(shotId) || [];
    const cols = Math.max(1, Math.ceil(peers.length / 3)), rows = Math.ceil(peers.length / cols);
    x += 280 + (cols - 1) * 200;
    const offset = offsets.get(shotId);
    centers.set(shotId, {x:x + 113 + (offset?.x || 0), y:64 + (offset?.y || 0)});
    peers.forEach((node, i) => {
      const col = Math.floor(i / rows), count = Math.min(rows, peers.length - col * rows);
      centers.set(node.id, {x:x - 175 - col * 200 + (node.dx || 0),
        y:64 + ((i % rows) - (count - 1) / 2) * 142 + (node.dy || 0)});
    });
    x += 226 + 70;
  }
  return centers;
}
