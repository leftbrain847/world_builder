// Grid A*. Works on any grid given passable(x, z) and an optional canStep(x0, z0, x1, z1) for walls between tiles.
// Tiles are integer cells; the path returned is the list of cells after `from`, ending at `to`.
// 8-way movement; a diagonal step needs both side cells open (no corner cutting).

const SQRT2 = Math.SQRT2;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export function findPathGrid({ w, d, passable, canStep = () => true }, from, to, { allowGoal = true, allowStart = true, maxNodes = 20000 } = {}) {
  const fx = from.x | 0, fz = from.z | 0, tx = to.x | 0, tz = to.z | 0;
  if (fx === tx && fz === tz) return [];
  const inb = (x, z) => x >= 0 && z >= 0 && x < w && z < d;
  if (!inb(tx, tz) || !inb(fx, fz)) return null;
  const open = (x, z) => inb(x, z) && (passable(x, z) || (allowGoal && x === tx && z === tz) || (allowStart && x === fx && z === fz));
  const n = w * d;
  const g = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heap = []; // [f, idx]
  const push = (f, i) => {
    heap.push([f, i]);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heap[p][0] <= heap[k][0]) break;
      [heap[p], heap[k]] = [heap[k], heap[p]];
      k = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  const h = (x, z) => {
    const dx = Math.abs(x - tx), dz = Math.abs(z - tz);
    return Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz);
  };
  const s = fz * w + fx, goal = tz * w + tx;
  g[s] = 0;
  push(h(fx, fz), s);
  let expanded = 0;
  while (heap.length) {
    const [, cur] = pop();
    if (closed[cur]) continue;
    if (cur === goal) break;
    closed[cur] = 1;
    if (++expanded > maxNodes) return null;
    const cx = cur % w, cz = (cur / w) | 0;
    for (const [dx, dz] of DIRS) {
      const nx = cx + dx, nz = cz + dz;
      if (!open(nx, nz)) continue;
      if (dx && dz) {
        if (!open(cx + dx, cz) || !open(cx, cz + dz)) continue;
        if (!canStep(cx, cz, cx + dx, cz) || !canStep(cx + dx, cz, nx, nz) || !canStep(cx, cz, cx, cz + dz) || !canStep(cx, cz + dz, nx, nz)) continue;
      } else if (!canStep(cx, cz, nx, nz)) continue;
      const ni = nz * w + nx;
      if (closed[ni]) continue;
      const ng = g[cur] + (dx && dz ? SQRT2 : 1);
      if (ng < g[ni]) {
        g[ni] = ng;
        came[ni] = cur;
        push(ng + h(nx, nz), ni);
      }
    }
  }
  if (came[goal] < 0) return null;
  const out = [];
  for (let c = goal; c !== s; c = came[c]) out.push({ x: c % w, z: (c / w) | 0 });
  return out.reverse();
}

// Drop intermediate cells that lie on a straight line (keeps the walk smooth and the path short to store).
export function simplifyPath(cells) {
  if (cells.length < 3) return cells.slice();
  const out = [cells[0]];
  for (let i = 1; i < cells.length - 1; i++) {
    const a = out[out.length - 1], b = cells[i], c = cells[i + 1];
    const d1x = Math.sign(b.x - a.x), d1z = Math.sign(b.z - a.z), d2x = Math.sign(c.x - b.x), d2z = Math.sign(c.z - b.z);
    if (d1x !== d2x || d1z !== d2z) out.push(b);
  }
  out.push(cells[cells.length - 1]);
  return out;
}
