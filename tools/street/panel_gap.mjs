// How far a garment's front panel stands off the skin over the belly: for every garment vertex in a height band (of
// standing height) on the front half of the body, the distance to the nearest skin vertex (posed, without the shrink
// mask); reports the median and the 90th percentile, at rest and through clips. The amos jacket fix (cast.py `SNUG`)
// is checked with it: node tools/street/panel_gap.mjs <person.gltf> [garment=suit]
import { load } from './people_gltf.mjs';

export const PANEL = { band: [0.5, 0.7], frames: 12 };
/** The garment's front-panel vertices over the belly, chosen at rest (so every pose measures the same cloth). */
export function panelVerts(m, garment, C = PANEL) {
  const P = m.pose(null, 0, true), b = P.body, g = P[garment];
  let lo = Infinity, hi = -Infinity, cz = 0;
  for (let i = 0; i < b.length; i += 3) { lo = Math.min(lo, b[i + 1]); hi = Math.max(hi, b[i + 1]); cz += b[i + 2]; }
  cz /= b.length / 3; const out = [];
  for (let i = 0; i < g.length; i += 3) { const y = (g[i + 1] - lo) / (hi - lo); if (y >= C.band[0] && y <= C.band[1] && g[i + 2] >= cz) out.push(i / 3); }
  return out;
}
export function panelGap(m, garment, clip, frac, C = PANEL, verts = panelVerts(m, garment, C)) {
  const P = m.pose(clip, frac, true), b = P.body, g = P[garment], ds = [];
  for (const v of verts) { const i = v * 3;
    let best = Infinity; for (let j = 0; j < b.length; j += 3) { const d = (g[i] - b[j]) ** 2 + (g[i + 1] - b[j + 1]) ** 2 + (g[i + 2] - b[j + 2]) ** 2; if (d < best) best = d; }
    ds.push(Math.sqrt(best));
  }
  ds.sort((a, b2) => a - b2);
  return { median: ds[Math.floor(ds.length / 2)] || 0, p90: ds[Math.floor(ds.length * 0.9)] || 0, n: ds.length };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, garment = 'suit'] = process.argv.slice(2), m = load(file);
  for (const [c, n] of [[null, 1], ['idle', 6], ['walk', PANEL.frames]]) {
    const vs = panelVerts(m, garment), r = Array.from({ length: n }, (_, k) => panelGap(m, garment, c, k / n, PANEL, vs));
    const mx = (k) => (Math.max(...r.map((x) => x[k])) * 100).toFixed(1);
    console.log(c || 'rest', 'median', mx('median'), 'cm', 'p90', mx('p90'), 'cm', 'verts', r[0].n);
  }
}
