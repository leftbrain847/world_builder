// Pack built townsfolk (ps4/build/<name>.glb from cast.py) into public/street/people/<name>/, and the character
// designer's data beside them. Needs the glTF-Transform CLI (v4.5.1) outside the repo: GLTF_TRANSFORM=<path to the
// gltf-transform binary>. Then run speck_push.mjs and phone_assets.py as tools/street/README.md says.
//   node tools/street/pack_people.mjs [names...]      (default: every <name>.glb in ps4/build)
//   node tools/street/pack_people.mjs --lib           (the morph library: ps4/build/lib/morphs.* -> people/morphs.*)
//
// Per person:
//   1. optimize + quantize (README step 4), the shrink masks to 8 bits;
//   2. the MakeHuman fit attributes build_human.py writes on every mesh (_MHREF/_MHW) come out of the glTF; the body's
//      (each vertex's base-mesh vertex: uint16 per vertex) goes to <name>.map.bin, which only the designer and custom
//      looks load (table in <name>.json `map`, mesh names in `meshes`). Garments ship no map: web/character/build.js
//      derives their fit from the body at load (the asset budget, tests/street_assets.test.mjs). The street's first
//      load does not grow.
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname, BUILD = join(ROOT, 'ps4/build'), OUT = join(ROOT, 'public/street/people');
// mapMeshes: meshes whose MakeHuman fit ships in <name>.map.bin (the body, and the clothes that cover it, where the
// .mhclo fit matters); shoes, hats, hair, brows, lashes and eyes are fitted to the body at load (the asset budget)
export const PACK = { textureSize: 512, shrinkBits: 8, weightQ: 16384, mapMeshes: /^(body|suit|shirt)$/ };
const GT = process.env.GLTF_TRANSFORM || 'gltf-transform';
const gt = (...a) => execFileSync(GT, a, { stdio: ['ignore', 'pipe', 'inherit'] });

const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }, N = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function readAcc(g, bin, i) {
  const a = g.accessors[i], v = g.bufferViews[a.bufferView], n = N[a.type], cs = SIZE[a.componentType], stride = v.byteStride || n * cs;
  const dv = new DataView(bin.buffer, bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0)), out = new Float64Array(a.count * n);
  const get = { 5120: (o) => dv.getInt8(o), 5121: (o) => dv.getUint8(o), 5122: (o) => dv.getInt16(o, true), 5123: (o) => dv.getUint16(o, true), 5125: (o) => dv.getUint32(o, true), 5126: (o) => dv.getFloat32(o, true) }[a.componentType];
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) { let x = get(k * stride + c * cs); if (a.normalized) x = Math.max(-1, x / NORM[a.componentType]); out[k * n + c] = x; }
  return out;
}

/** Strip _MHREF/_MHW from a packed .gltf into a map file; returns the map's table for <name>.json. */
export function stripMap(gltfFile, mapFile) {
  const g = JSON.parse(readFileSync(gltfFile, 'utf8')), bin = readFileSync(join(dirname(gltfFile), g.buffers[0].uri));
  const parts = [], table = [];
  let off = 0;
  const push = (buf) => { const pad = (4 - (off % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; } const at = off; parts.push(buf); off += buf.length; return at; };
  for (const m of g.meshes) {
    const pr = m.primitives[0], A = pr.attributes;
    if (A._MHREF == null) continue;
    const R = readAcc(g, bin, A._MHREF), W = readAcc(g, bin, A._MHW), count = g.accessors[A._MHREF].count;
    let single = true; for (let v = 0; v < count && single; v++) single = R[v * 4] === R[v * 4 + 1] && R[v * 4] === R[v * 4 + 2] && Math.abs(W[v * 4] - 1) < 1e-4;
    if (single) {
      const b = Buffer.alloc(count * 2); for (let v = 0; v < count; v++) b.writeUInt16LE(Math.round(R[v * 4]), v * 2);
      table.push({ mesh: m.name, count, kind: 1, offset: push(b) });
    } else {
      const b = Buffer.alloc(count * 12);
      for (let v = 0; v < count; v++) for (let c = 0; c < 3; c++) {
        b.writeUInt16LE(Math.round(R[v * 4 + c]), (v * 3 + c) * 2);
        b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(W[v * 4 + c] * PACK.weightQ))), count * 6 + (v * 3 + c) * 2);
      }
      void b; // garments: derived at load (see above)
    }
    delete A._MHREF; delete A._MHW;
  }
  writeFileSync(gltfFile, JSON.stringify(g));
  writeFileSync(mapFile, Buffer.concat(parts));
  return table;
}

function packPerson(name) {
  const dir = join(OUT, name), f = join(dir, `${name}.gltf`); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); // no stale textures
  gt('optimize', join(BUILD, `${name}.glb`), f, '--compress', 'quantize', '--texture-compress', 'webp', '--texture-size', String(PACK.textureSize));
  gt('quantize', f, f, '--pattern', '_SHRINK*', '--quantize-generic', String(PACK.shrinkBits));
  const table = stripMap(f, join(dir, `${name}.map.bin`));
  gt('prune', f, f); // drops the stripped accessors and rewrites the buffer without them
  const meta = JSON.parse(readFileSync(join(BUILD, `${name}.json`), 'utf8'));
  meta.map = table; meta.meshes = JSON.parse(readFileSync(f, 'utf8')).meshes.map((m) => m.name);
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify(meta, null, 1));
  console.log('packed', name, table.map((t) => `${t.mesh}:${t.kind}`).join(' '));
}

/** Trim a packed person's map to the body only (garments are derived at load) and record its mesh names. */
function trimMap(name) {
  const dir = join(OUT, name), metaF = join(OUT, `${name}.json`), meta = JSON.parse(readFileSync(metaF, 'utf8')), mapF = join(dir, `${name}.map.bin`), b = readFileSync(mapF);
  const parts = []; let off = 0; const table = [];
  for (const t of meta.map) { if (t.kind !== 1) continue; const pad = (4 - (off % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; } const seg = b.subarray(t.offset, t.offset + t.count * 2); table.push({ ...t, offset: off }); parts.push(seg); off += seg.length; }
  meta.map = table; meta.meshes = JSON.parse(readFileSync(join(dir, `${name}.gltf`), 'utf8')).meshes.map((m) => m.name);
  writeFileSync(mapF, Buffer.concat(parts)); writeFileSync(metaF, JSON.stringify(meta, null, 1));
  rmSync(join(dir, `${name}.base.bin`), { force: true });
  console.log('trimmed', name, off, 'bytes');
}
/**
 * Write a person's map from MakeHuman's own fit: re-run the (deterministic) optimize on the built .glb into a temp
 * folder, read _MHREF/_MHW there and write <name>.map.bin beside the packed person, whose vertex order is the same
 * (checked by count). The packed glTF is not touched. Layout per mesh, offsets 4-aligned, table in <name>.json `map`:
 *   kind 1 (the body: each vertex is one base vertex): uint16 base index per vertex
 *   kind 3 (garments, hair, brows, eyes: the .mhclo fit): uint16 x3 base indices, then int8 x2 weights * 127 per
 *   vertex (the third weight is 1 minus the two: MakeHuman's are barycentric). A ref on a helper vertex is moved to
 *   the nearest body vertex (helperMap).
 */
let helperTo = null;
/** Helper vertices (MakeHuman's tights and skirt helpers, past the body's range) -> the nearest body vertex on the
 * canonical base (the morph library's POSITION): the library moves body vertices only, so a ref on a helper follows
 * the skin next to it. */
function helperMap() {
  if (helperTo) return helperTo;
  const g = JSON.parse(readFileSync(join(BUILD, 'lib', 'morphs.gltf'), 'utf8')), bin = readFileSync(join(BUILD, 'lib', g.buffers[0].uri));
  const a = g.accessors[g.meshes[0].primitives[0].attributes.POSITION], v = g.bufferViews[a.bufferView], q = new Int16Array(bin.buffer.slice(bin.byteOffset + (v.byteOffset || 0), bin.byteOffset + (v.byteOffset || 0) + a.count * 6));
  const [b0, b1] = g.meshes[0].extras.body, P = (i, r) => q[i * 3 + r], grid = new Map(), cell = 800; // int16 units (~5 cm)
  for (let i = b0; i <= b1; i++) { const k = `${Math.floor(P(i, 0) / cell)},${Math.floor(P(i, 1) / cell)},${Math.floor(P(i, 2) / cell)}`; (grid.get(k) || grid.set(k, []).get(k)).push(i); }
  helperTo = new Uint16Array(a.count).map((_, i) => i);
  for (let i = b1 + 1; i < a.count; i++) {
    let best = Infinity, bi = b0; const c = [0, 1, 2].map((r) => Math.floor(P(i, r) / cell));
    for (let r = 1; r < 6 && best === Infinity; r++) for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) for (const j of grid.get(`${c[0] + x},${c[1] + y},${c[2] + z}`) || []) { const d = (P(i, 0) - P(j, 0)) ** 2 + (P(i, 1) - P(j, 1)) ** 2 + (P(i, 2) - P(j, 2)) ** 2; if (d < best) { best = d; bi = j; } }
    helperTo[i] = bi;
  }
  return helperTo;
}
function mapFromBuild(name) {
  const tmp = join(ROOT, 'ps4', 'build', '_maps'); mkdirSync(tmp, { recursive: true });
  const f = join(tmp, `${name}.gltf`); gt('optimize', join(BUILD, `${name}.glb`), f, '--compress', 'quantize', '--texture-compress', 'false');
  const g = JSON.parse(readFileSync(f, 'utf8')), bin = readFileSync(join(tmp, g.buffers[0].uri)), packed = JSON.parse(readFileSync(join(OUT, name, `${name}.gltf`), 'utf8'));
  const parts = [], table = []; let off = 0;
  const push = (buf) => { const pad = (4 - (off % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); off += pad; } const at = off; parts.push(buf); off += buf.length; return at; };
  for (const m of g.meshes) {
    const A = m.primitives[0].attributes; if (A._MHREF == null) continue;
    const pm = packed.meshes.find((x) => x.name === m.name), count = g.accessors[A._MHREF].count;
    if (!pm || packed.accessors[pm.primitives[0].attributes.POSITION].count !== count) throw new Error(`${name}: ${m.name} vertex order differs from the packed one`);
    if (!PACK.mapMeshes.test(m.name)) continue; // fitted to the body at load instead (web/character/fit.js)
    const R = readAcc(g, bin, A._MHREF), W = readAcc(g, bin, A._MHW);
    if (m.name === 'body') { const b = Buffer.alloc(count * 2); for (let v = 0; v < count; v++) b.writeUInt16LE(Math.round(R[v * 4]), v * 2); table.push({ mesh: m.name, count, kind: 1, offset: push(b) }); continue; }
    const b = Buffer.alloc(count * 8);
    const H = helperMap();
    for (let v = 0; v < count; v++) { for (let c = 0; c < 3; c++) b.writeUInt16LE(H[Math.round(R[v * 4 + c])], (v * 3 + c) * 2); for (let c = 0; c < 2; c++) b.writeInt8(Math.max(-127, Math.min(127, Math.round(W[v * 4 + c] * 127))), count * 6 + v * 2 + c); }
    table.push({ mesh: m.name, count, kind: 3, offset: push(b), q: 127 });
  }
  writeFileSync(join(OUT, name, `${name}.map.bin`), Buffer.concat(parts));
  const metaF = join(OUT, `${name}.json`), meta = JSON.parse(readFileSync(metaF, 'utf8')); meta.map = table; meta.meshes = packed.meshes.map((x) => x.name);
  writeFileSync(metaF, JSON.stringify(meta, null, 1)); rmSync(tmp, { recursive: true, force: true });
  console.log('map', name, off, 'bytes');
}
const args = process.argv.slice(2);
if (args[0] === '--maps') { for (const n of args.slice(1)) mapFromBuild(n); }
else if (args[0] === '--trim') { for (const n of args.slice(1)) trimMap(n); }
else if (args[0] === '--lib') {
  for (const f of ['morphs.gltf', 'morphs.bin']) copyFileSync(join(BUILD, 'lib', f), join(OUT, f));
  console.log('morph library copied');
} else {
  const names = args.length ? args : readdirSync(BUILD).filter((f) => f.endsWith('.glb') && !f.startsWith('mannequin')).map((f) => f.slice(0, -4));
  for (const n of names) packPerson(n);
}
