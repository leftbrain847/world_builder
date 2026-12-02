// How a model's meshes sit on MakeHuman's base mesh, derived at load from what is already packed (the asset budget:
// tests/street_assets.test.mjs). Only the body's map ships (<name>.map.bin: each body vertex's base vertex); garments,
// hair, brows and eyes are fitted to the body here, as MakeHuman fits a proxy to its reference vertices. Used by
// web/character/build.js and the poke-through test (tests/people_morphs.test.mjs). Pure: no three.js.
export const FIT = { k: 8, cell: 0.04, power: 1, minDist: 0.01 };

/** A uniform grid over points P (xyz), for nearest-neighbour queries. */
export function makeGrid(P, cell = FIT.cell) {
  const g = new Map();
  for (let i = 0; i < P.length / 3; i++) { const k = `${Math.floor(P[i * 3] / cell)},${Math.floor(P[i * 3 + 1] / cell)},${Math.floor(P[i * 3 + 2] / cell)}`; let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(i); }
  return { g, cell, P };
}
/** The k nearest grid points to (x, y, z): [[index, distance]...], searched ring by ring. */
export function nearest(G, x, y, z, k) {
  const P = G.P, cx = Math.floor(x / G.cell), cy = Math.floor(y / G.cell), cz = Math.floor(z / G.cell), out = [];
  for (let r = 0; r < 8 && out.length < k; r++) {
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (let c = -r; c <= r; c++) {
      if (Math.max(Math.abs(a), Math.abs(b), Math.abs(c)) !== r) continue;
      for (const i of G.g.get(`${cx + a},${cy + b},${cz + c}`) || []) out.push([i, Math.hypot(P[i * 3] - x, P[i * 3 + 1] - y, P[i * 3 + 2] - z)]);
    }
  }
  return out.sort((p, q) => p[1] - q[1]).slice(0, k);
}
/**
 * The body on the base mesh. P: body rest positions (model space), idx: each body vertex's base index, canon: the
 * library's canonical base positions (morphs.gltf POSITION), count: base vertices. Returns { P, idx, B, grid }: B is
 * every base vertex's rest position on this body (its own where it has the vertex; elsewhere the canonical one moved
 * as the nearest vertex it has is moved).
 */
export function bodyFit(P, idx, canon, count, C = FIT) {
  const N = count, B = new Float32Array(N * 3), cnt = new Uint16Array(N), n = P.length / 3;
  for (let i = 0; i < n; i++) { const o = idx[i] * 3; B[o] += P[i * 3]; B[o + 1] += P[i * 3 + 1]; B[o + 2] += P[i * 3 + 2]; cnt[idx[i]]++; }
  const have = []; for (let j = 0; j < N; j++) if (cnt[j]) { for (let r = 0; r < 3; r++) B[j * 3 + r] /= cnt[j]; have.push(j); }
  const HP = new Float32Array(have.length * 3); have.forEach((j, k) => { for (let r = 0; r < 3; r++) HP[k * 3 + r] = canon[j * 3 + r]; });
  const HG = makeGrid(HP, C.cell);
  for (let j = 0; j < N; j++) if (!cnt[j] && have.length) { const nn = nearest(HG, canon[j * 3], canon[j * 3 + 1], canon[j * 3 + 2], 1); const h = have[nn[0]?.[0] ?? 0]; for (let r = 0; r < 3; r++) B[j * 3 + r] = canon[j * 3 + r] + (B[h * 3 + r] - canon[h * 3 + r]); }
  return { P, idx, B, grid: makeGrid(P, C.cell) };
}
/** A mesh's fit, derived: for each vertex (model space G) the k nearest body vertices' base indices and
 * inverse-distance weights. Morphs reach it through them. Returns { kind: 3, k, refs, w } (k per vertex). */
export function deriveRefs(G, fit, C = FIT) {
  const n = G.length / 3, K = C.k, refs = new Uint16Array(n * K), w = new Float32Array(n * K);
  for (let i = 0; i < n; i++) {
    const nn = nearest(fit.grid, G[i * 3], G[i * 3 + 1], G[i * 3 + 2], K); let sum = 0;
    nn.forEach(([b, d], j) => { const x = 1 / Math.max(d, C.minDist) ** C.power; refs[i * K + j] = fit.idx[b]; w[i * K + j] = x; sum += x; });
    for (let j = 0; j < K; j++) w[i * K + j] /= sum || 1;
  }
  return { kind: 3, k: K, refs, w };
}
