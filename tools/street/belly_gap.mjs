// How far a garment stands off the belly: on the body's front midline, between the navel and the lower chest, the gap
// from the skin's front to the garment's front (m), at rest and through a clip. The amos jacket stood 3.8 cm off at
// idle (5 cm walking) before its fit was fixed in build_human.py (`snug` in cast.py).
// node tools/street/belly_gap.mjs <person> [garment=suit] [clip...]
import { load } from './people_gltf.mjs';
import { join } from 'node:path';

export const GAP = {
  band: [0.56, 0.68], // of standing height: the belly, navel to lower ribs
  halfWidth: 0.04,    // m either side of the midline
  slices: 6,
  frames: 12,
};

/** The front-most crossing (signed by s) of the line x, y (along z) with a mesh's triangles. */
function frontHit(p, idx, x, y, s) {
  let best = -Infinity;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const x0 = p[a] - x, y0 = p[a + 1] - y, x1 = p[b] - x, y1 = p[b + 1] - y, x2 = p[c] - x, y2 = p[c + 1] - y;
    const d = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(d) < 1e-12) continue;
    const u = (-x0 * (y2 - y0) + y0 * (x2 - x0)) / d, v = ((x1 - x0) * -y0 + (y1 - y0) * x0) / d;
    if (u < 0 || v < 0 || u + v > 1) continue;
    best = Math.max(best, s * (p[a + 2] + u * (p[b + 2] - p[a + 2]) + v * (p[c + 2] - p[a + 2])));
  }
  return best;
}

/** The largest belly gap (m) for each sampled frame of a clip (null = rest), from posed mesh positions. */
export function bellyGaps(m, garment, clip, C = GAP) {
  const out = [];
  const n = clip ? C.frames : 1;
  for (let f = 0; f < n; f++) {
    const P = m.pose(clip, f / n), b = P.body, g = P[garment];
    let lo = Infinity, hi = -Infinity, cx = 0;
    for (let i = 1; i < b.length; i += 3) { lo = Math.min(lo, b[i]); hi = Math.max(hi, b[i]); }
    for (let i = 0; i < b.length; i += 3) cx += b[i]; cx /= b.length / 3;
    // forward: the toes stand ahead of the heels; the hips are near the middle, so the sign of the mean z of low points
    let fz = 0, cz = 0, nl = 0; for (let i = 0; i < b.length; i += 3) { cz += b[i + 2]; if (b[i + 1] < lo + 0.04) { fz += b[i + 2]; nl++; } } cz /= b.length / 3; fz = fz / nl - cz;
    const s = fz >= 0 ? 1 : -1, H = hi - lo;
    let worst = 0;
    for (let k = 0; k < C.slices; k++) {
      const y = lo + H * (C.band[0] + (C.band[1] - C.band[0]) * (k + 0.5) / C.slices);
      for (const dx of [-C.halfWidth, 0, C.halfWidth]) {
        const zb = frontHit(b, m.meshes.body.idx, cx + dx, y, s), zg = frontHit(g, m.meshes[garment].idx, cx + dx, y, s);
        if (Number.isFinite(zb) && Number.isFinite(zg)) worst = Math.max(worst, zg - zb);
      }
    }
    out.push(worst);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [name, garment = 'suit', ...clips] = process.argv.slice(2);
  const m = load(join(new URL('../../public/street/people/', import.meta.url).pathname, name, `${name}.gltf`));
  for (const c of [null, ...(clips.length ? clips : ['idle', 'walk'])]) {
    const g = bellyGaps(m, garment, c);
    console.log(c || 'rest', 'max', (Math.max(...g) * 100).toFixed(1), 'cm', 'min', (Math.min(...g) * 100).toFixed(1), 'cm');
  }
}
