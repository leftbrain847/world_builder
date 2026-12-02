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
export const PACK = { textureSize: 512, shrinkBits: 8, weightQ: 16384 };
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
const args = process.argv.slice(2);
if (args[0] === '--trim') { for (const n of args.slice(1)) trimMap(n); }
else if (args[0] === '--lib') {
  for (const f of ['morphs.gltf', 'morphs.bin']) copyFileSync(join(BUILD, 'lib', f), join(OUT, f));
  console.log('morph library copied');
} else {
  const names = args.length ? args : readdirSync(BUILD).filter((f) => f.endsWith('.glb') && !f.startsWith('mannequin')).map((f) => f.slice(0, -4));
  for (const n of names) packPerson(n);
}
