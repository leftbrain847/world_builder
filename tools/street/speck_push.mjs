// node tools/street/speck_push.mjs [names...]   (after pack.py, before phone_assets.py)
// The last step of a person's skin fit: play every clip frame by frame, find covered skin that still stands out of
// its garment (people_gltf.mjs, `pokes`), and sink those vertices further in that garment's 8-bit shrink channel, by
// how far they came out plus `margin`, with `spread` of that on their neighbours so no pit forms. Repeats until a pass
// finds nothing. At the waist it does the same for an inner garment coming out through the outer one (layerPairs),
// moving those garment vertices inward in the packed positions. Writes the people/<name>/<name>.bin in place; the
// phone .s set shares it.
import { readFileSync } from 'node:fs';
import { load, claims, pokes, clothOf, layerPairs } from './people_gltf.mjs';

const CFG = { margin: 0.003, spread: 0.5, passes: 6, waistEdge: 0.01, step: { walk: 1, walk2: 1, run: 1, idle: 2, talk: 2 } };
const ROOT = new URL('../../public/street/', import.meta.url).pathname;
const names = process.argv.slice(2).length ? process.argv.slice(2) : JSON.parse(readFileSync(ROOT + 'manifest.json', 'utf8')).people;

for (const name of names) {
  const m = load(`${ROOT}people/${name}/${name}.gltf`), body = m.meshes.body, cloth = clothOf(m);
  if (!body?.shrink || !cloth.length) { console.log(name, 'no mask or no cloth'); continue; }
  let total = 0;
  const cl = claims(m, 'body', cloth), chan = Object.fromEntries(body.shrink.chans.map((c, i) => [c, i]));
  const adj = new Map(); for (let t = 0; t < body.idx.length; t += 3) for (let e = 0; e < 3; e++) { const a = body.idx[t + e]; if (!adj.has(a)) adj.set(a, new Set()); for (let f = 0; f < 3; f++) if (f !== e) adj.get(a).add(body.idx[t + f]); }
  for (let pass = 0; pass < CFG.passes; pass++) {
    const worst = new Map();
    for (const clip of m.clips) {
      const fps = 30, n = Math.max(1, Math.round(m.duration[clip] * fps / (CFG.step[clip] || 2)));
      for (let f = 0; f < n; f++) for (const p of pokes(m, 'body', cloth, cl, m.pose(clip, f / n))) if (!(worst.get(p.v)?.depth >= p.depth)) worst.set(p.v, p);
    }
    if (!worst.size) break;
    for (const { v, g, depth } of worst.values()) {
      const c = chan[g] ?? body.on[0]; if (c == null) continue;
      const add = depth + CFG.margin, to = m.mask.get(v, c) + add; m.mask.set(v, c, Math.max(m.mask.get(v, c), to));
      for (const u of adj.get(v) || []) m.mask.set(u, c, Math.max(m.mask.get(u, c), m.mask.get(u, c) + add * CFG.spread));
    }
    total += worst.size; m.mask.refit();
    console.log(name, 'pass', pass + 1, 'pushed', worst.size, 'worst mm', (Math.max(...[...worst.values()].map((p) => p.depth)) * 1000).toFixed(1));
  }
  for (const [inner, outer] of layerPairs(m)) {
    const wc = claims(m, inner, [outer], { edge: CFG.waistEdge }), ia = new Map(), idx = m.meshes[inner].idx;
    for (let t = 0; t < idx.length; t += 3) for (let e = 0; e < 3; e++) { const a = idx[t + e]; if (!ia.has(a)) ia.set(a, new Set()); for (let f = 0; f < 3; f++) if (f !== e) ia.get(a).add(idx[t + f]); }
    for (let pass = 0; pass < CFG.passes; pass++) {
      const worst = new Map();
      for (const clip of m.clips) {
        const n = Math.max(1, Math.round(m.duration[clip] * 30 / (CFG.step[clip] || 2)));
        for (let f = 0; f < n; f++) for (const p of pokes(m, inner, [outer], wc, m.pose(clip, f / n))) if (!(worst.get(p.v)?.depth >= p.depth)) worst.set(p.v, p);
      }
      if (!worst.size) break;
      for (const { v, depth } of worst.values()) { const add = depth + CFG.margin; m.mask.nudge(inner, v, add); for (const u of ia.get(v) || []) m.mask.nudge(inner, u, add * CFG.spread); }
      total += worst.size; console.log(name, inner, 'under', outer, 'pass', pass + 1, 'pushed', worst.size);
    }
  }
  m.mask.save(); console.log(name, 'done; vertices pushed', total);
}
