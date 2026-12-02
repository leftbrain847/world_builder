// Covered skin stays under the cloth when the designer reshapes a body (web/character/build.js feeds this to
// web/street3d.js fitBody; the poke-through test runs the same function through tools/street/people_gltf.mjs).
//
// A morph moves the skin through its own base vertex and a garment through three reference vertices, so at the
// extremes the skin can bulge past the cloth (up to 15 mm at weight 2.5, a handful of vertices per person). After a
// shape is applied, every body vertex near a garment's surface, facing the same way and in front of it, sinks to sit
// `margin` m behind it (at most `cap`). Cloth near a garment's openings (collars, cuffs, hems: `edgeRings` vertex
// rings from a boundary) is left alone, so what shows there keeps its shape. Skin under cloth is never seen.
// Pure: no three.js, model-space arrays in, metres per body vertex out.
export const TUCK = { reach: 0.05, margin: 0.008, cap: 0.05, cos: 0.2, cell: 0.05, edgeRings: 1 };

function edgeVerts(index, count, rings) {
  const cnt = new Map(), adj = Array.from({ length: count }, () => []);
  for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = index[t + e], b = index[t + (e + 1) % 3], k = a < b ? a * 4194304 + b : b * 4194304 + a;
    cnt.set(k, (cnt.get(k) || 0) + 1); adj[a].push(b);
  }
  const near = new Uint8Array(count); let ring = [];
  for (const [k, n] of cnt) if (n === 1) { const a = Math.floor(k / 4194304), b = k % 4194304; for (const x of [a, b]) if (!near[x]) { near[x] = 1; ring.push(x); } }
  for (let r = 0; r < rings; r++) { const nx = []; for (const x of ring) for (const y of adj[x]) if (!near[y]) { near[y] = 1; nx.push(y); } ring = nx; }
  return near;
}

/**
 * body: { P, N } model-space positions and unit normals (Float32/64 arrays). garments: [{ P, N, index }] the worn
 * garments at rest after the shape. Returns a Float32Array of extra sink (m) per body vertex.
 */
export function tuckSkin(body, garments, C = TUCK) {
  const n = body.P.length / 3, out = new Float32Array(n), grid = new Map(), key = (x, y, z) => `${Math.floor(x / C.cell)},${Math.floor(y / C.cell)},${Math.floor(z / C.cell)}`;
  garments.forEach((g, gi) => {
    const m = g.P.length / 3, edge = edgeVerts(g.index, m, C.edgeRings);
    for (let v = 0; v < m; v++) { if (edge[v]) continue; const k = key(g.P[v * 3], g.P[v * 3 + 1], g.P[v * 3 + 2]); let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(gi, v); }
  });
  for (let i = 0; i < n; i++) {
    const x = body.P[i * 3], y = body.P[i * 3 + 1], z = body.P[i * 3 + 2], cx = Math.floor(x / C.cell), cy = Math.floor(y / C.cell), cz = Math.floor(z / C.cell);
    let best = C.reach * C.reach, bg = -1, bv = -1;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const L = grid.get(`${cx + a},${cy + b},${cz + c}`); if (!L) continue;
      for (let k = 0; k < L.length; k += 2) { const P = garments[L[k]].P, v = L[k + 1], d = (P[v * 3] - x) ** 2 + (P[v * 3 + 1] - y) ** 2 + (P[v * 3 + 2] - z) ** 2; if (d < best) { best = d; bg = L[k]; bv = L[k + 1]; } }
    }
    if (bg < 0) continue;
    const g = garments[bg], gx = g.N[bv * 3], gy = g.N[bv * 3 + 1], gz = g.N[bv * 3 + 2];
    if (gx * body.N[i * 3] + gy * body.N[i * 3 + 1] + gz * body.N[i * 3 + 2] < C.cos) continue; // not the same side of the body
    const s = (x - g.P[bv * 3]) * gx + (y - g.P[bv * 3 + 1]) * gy + (z - g.P[bv * 3 + 2]) * gz; // > 0: in front of the cloth
    if (s > -C.margin) out[i] = Math.min(C.cap, s + C.margin);
  }
  return out;
}
