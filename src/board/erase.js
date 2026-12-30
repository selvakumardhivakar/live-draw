/* Geometric eraser: removes what the eraser passes over, instead of painting on top of it. */
const STROKES = ['pen', 'marker', 'redlaser'];
const round = (v) => Math.round(v * 10) / 10;

function distance(x, y, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
  return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
}

// Follows the same smoothed curve that drawItem paints.
function flatten(p) {
  const path = [[p[0], p[1]]];
  let from = path[0];
  for (let k = 2; k < p.length - 2; k += 2) {
    const to = [(p[k] + p[k + 2]) / 2, (p[k + 1] + p[k + 3]) / 2];
    const n = Math.max(1, Math.ceil((Math.hypot(p[k] - from[0], p[k + 1] - from[1]) + Math.hypot(to[0] - p[k], to[1] - p[k + 1])) / 4));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      path.push([u * u * from[0] + 2 * u * t * p[k] + t * t * to[0], u * u * from[1] + 2 * u * t * p[k + 1] + t * t * to[1]]);
    }
    from = to;
  }
  path.push([p[p.length - 2], p[p.length - 1]]);
  return path;
}

/* Returns null when the path is untouched, otherwise the pieces that survive. */
function clip(path, a, b, r) {
  const step = Math.max(0.5, Math.min(4, r / 4));
  const runs = [];
  let run = [];
  let touched = false;
  const visit = (x, y, last) => {
    if (distance(x, y, a, b) <= r) {
      touched = true;
      if (run.length > 1) runs.push(run);
      run = [];
      return;
    }
    run.push([x, y, last]);
  };
  visit(path[0][0], path[0][1], false);
  for (let k = 1; k < path.length; k++) {
    const [x0, y0] = path[k - 1];
    const [x1, y1] = path[k];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
    for (let i = 1; i <= n; i++) visit(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, k === path.length - 1 && i === n);
  }
  if (run.length > 1) runs.push(run);
  return touched ? runs : null;
}

/* Cheap rejection so a long board is not flattened on every pointer move. */
function near(xs, ys, a, b, r) {
  return (
    Math.min(...xs) <= Math.max(a.x, b.x) + r &&
    Math.max(...xs) >= Math.min(a.x, b.x) - r &&
    Math.min(...ys) <= Math.max(a.y, b.y) + r &&
    Math.max(...ys) >= Math.min(a.y, b.y) - r
  );
}

function strokeNear(p, a, b, r) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let k = 0; k < p.length; k += 2) {
    minX = Math.min(minX, p[k]);
    maxX = Math.max(maxX, p[k]);
    minY = Math.min(minY, p[k + 1]);
    maxY = Math.max(maxY, p[k + 1]);
  }
  return near([minX, maxX], [minY, maxY], a, b, r);
}

function outline(it) {
  const x1 = Math.min(it.x1, it.x2);
  const x2 = Math.max(it.x1, it.x2);
  const y1 = Math.min(it.y1, it.y2);
  const y2 = Math.max(it.y1, it.y2);
  if (it.type === 'rect') return [[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]];
  const out = [];
  for (let i = 0; i <= 96; i++) {
    const t = (i / 96) * Math.PI * 2;
    out.push([(x1 + x2) / 2 + ((x2 - x1) / 2) * Math.cos(t), (y1 + y2) / 2 + ((y2 - y1) / 2) * Math.sin(t)]);
  }
  return out;
}

const flat = (run) => run.flatMap(([x, y]) => [round(x), round(y)]);

/* Returns the replacement pieces for one item, or null when it is left alone. */
function eraseItem(it, a, b, radius, { superErase, makeId, textBox }) {
  const r = radius + (Number(it.width) || 1) / 2;
  if (STROKES.includes(it.type) && Array.isArray(it.pts) && it.pts.length >= 2) {
    if (it.pts.length === 2) return distance(it.pts[0], it.pts[1], a, b) <= r ? [] : null;
    if (!strokeNear(it.pts, a, b, r)) return null;
    const runs = clip(flatten(it.pts), a, b, r);
    return runs && runs.map((run) => ({ ...it, id: makeId(), pts: flat(run) }));
  }
  if (it.type === 'image') {
    return superErase && distance(it.x + it.w / 2, it.y + it.h / 2, a, b) <= radius ? [] : null;
  }
  if (it.type === 'text') {
    const box = textBox(it);
    return distance(box.x + box.w / 2, box.y + box.h / 2, a, b) <= radius ? [] : null;
  }
  if (![it.x1, it.y1, it.x2, it.y2].every(Number.isFinite)) return null;
  if (it.type === 'line' || it.type === 'arrow') {
    const runs = clip([[it.x1, it.y1], [it.x2, it.y2]], a, b, r);
    return runs && runs.map((run) => {
      const end = run[run.length - 1];
      return {
        ...it,
        id: makeId(),
        type: it.type === 'arrow' && end[2] ? 'arrow' : 'line',
        x1: round(run[0][0]),
        y1: round(run[0][1]),
        x2: round(end[0]),
        y2: round(end[1]),
      };
    });
  }
  if (it.fill) return distance((it.x1 + it.x2) / 2, (it.y1 + it.y2) / 2, a, b) <= radius ? [] : null;
  const runs = clip(outline(it), a, b, r);
  if (!runs) return null;
  const { x1, y1, x2, y2, radius: corner, fill, ...style } = it;
  return runs.map((run) => ({ ...style, id: makeId(), type: 'pen', pts: flat(run) }));
}

/* Erases along the segment a-b. Returns the new item list, or null if nothing was hit. */
export function eraseAlong(items, a, b, radius, options) {
  let changed = false;
  const next = [];
  for (const it of items) {
    const pieces = it ? eraseItem(it, a, b, radius, options) : null;
    if (pieces) {
      changed = true;
      next.push(...pieces);
    } else next.push(it);
  }
  return changed ? next : null;
}
