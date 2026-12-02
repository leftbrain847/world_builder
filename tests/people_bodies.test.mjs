// Townsperson bodies: every packed person (full and phone .s set) keeps the whole body under its clothes (no void
// behind a loose collar, cuff or hem), no covered skin stands out of its garment in any sampled walk, run or idle frame
// (not one vertex past `tol`), and where one garment is worn over another at the waist (a sweater over trousers) the
// inner one never comes out through the outer. Reads the glTF files directly (tools/street/people_gltf.mjs: quantized
// accessors, node animation sampled and skinned on the CPU; no Blender, no three).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load, claims, pokes, clothOf, layerPairs } from '../tools/street/people_gltf.mjs';

const DIR = new URL('../public/street/people/', import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(new URL('../public/street/manifest.json', import.meta.url), 'utf8'));
const CHECK = {
  minBodyVerts: 6500,           // the MakeHuman body is 13380 vertices; skin deep under clothing is decimated, never removed
  bands: 24,                    // split the standing body into this many height bands; every one must hold skin
  minPerBand: 5,
  minPartVerts: 20,             // body vertices that must follow each of these bones
  parts: { head: ['Head'], neck: ['Neck', 'Neck1'], lhand: ['LeftHand', 'LeftFingerBase', 'LeftHandFinger1', 'LThumb'], rhand: ['RightHand', 'RightFingerBase', 'RightHandFinger1', 'RThumb'],
    lfoot: ['LeftFoot', 'LeftToeBase'], rfoot: ['RightFoot', 'RightToeBase'], chest: ['Spine1'], hips: ['Hips', 'LHipJoint', 'RHipJoint'] },
  tol: 0.002,                   // m: no covered skin vertex (and no inner-garment vertex at the waist) may stand out further than this
  maxPokes: 0,                  // per sampled frame
  clips: { walk: 8, run: 8, idle: 4 }, // frames sampled per clip
  waistEdge: 0.01,              // m: at the waist, inner-garment points this close to the outer garment's hem are not checked
};

const seen = new Map(); // a phone .s set shares its full set's geometry; check that, then reuse the full set's result
function checkPerson(c) {
  const m = load(join(DIR, c, `${c}.gltf`)), body = m.meshes.body, issues = [];
  if (!body) return ['no body mesh'];
  if (clothOf(m).length && !body.fitted) issues.push('no outfit shrink mask (_SHRINK) for the worn garments');
  if (body.count < CHECK.minBodyVerts) issues.push(`body has ${body.count} vertices`);
  // closed footwear is the one place skin may be cut away (nothing inside a shoe is seen): feet then count as present
  // when shoes cover them, and the height bands below the shoes' top are filled by the shoes
  const rest = m.pose(null, 0), bp = rest.body, shoes = rest.shoes;
  for (const [part, bones] of Object.entries(CHECK.parts)) {
    if (/foot/.test(part) && shoes) continue;
    const n = body.bone.filter((b) => bones.includes(b)).length; if (n < CHECK.minPartVerts) issues.push(`${part}: ${n} vertices`);
  }
  let lo = Infinity, hi = -Infinity, shoeTop = -Infinity;
  for (let v = 0; v < body.count; v++) { hi = Math.max(hi, bp[v * 3 + 1]); lo = Math.min(lo, bp[v * 3 + 1]); }
  if (shoes) for (let v = 0; v < shoes.length / 3; v++) { lo = Math.min(lo, shoes[v * 3 + 1]); shoeTop = Math.max(shoeTop, shoes[v * 3 + 1]); }
  const bands = new Array(CHECK.bands).fill(0); for (let v = 0; v < body.count; v++) bands[Math.min(CHECK.bands - 1, Math.floor((bp[v * 3 + 1] - lo) / (hi - lo) * CHECK.bands))]++;
  bands.forEach((n, b) => { if (n < CHECK.minPerBand && lo + (b + 1) / CHECK.bands * (hi - lo) > shoeTop) issues.push(`height band ${b + 1}/${CHECK.bands} has ${n} body vertices`); });
  // covered skin: what each worn garment covers at rest (a ray along the skin's normal meets it), checked frame by frame
  const cloth = clothOf(m), cl = claims(m, 'body', cloth), pairs = layerPairs(m);
  if (cloth.includes('suit') && cloth.includes('shirt') && !pairs.length) issues.push('two-piece outfit without a waist layer order (glTF extras `layer`)');
  const waist = pairs.map(([inner, outer]) => [inner, outer, claims(m, inner, [outer], { edge: CHECK.waistEdge })]);
  if (cl.list.length < 300 && cloth.length) issues.push(`only ${cl.list.length} skin vertices under the clothes`);
  for (const [clip, n] of Object.entries(CHECK.clips)) {
    if (!m.clips.includes(clip)) { issues.push(`no ${clip} clip`); continue; }
    for (let f = 0; f < n; f++) {
      const pos = m.pose(clip, f / n), out = pokes(m, 'body', cloth, cl, pos).filter((p) => p.depth > CHECK.tol);
      if (out.length > CHECK.maxPokes) { const w = out.reduce((a, b) => (b.depth > a.depth ? b : a)); issues.push(`${clip} ${f}/${n}: ${out.length} covered skin vertices stand out of the cloth (worst ${(w.depth * 1000).toFixed(1)} mm, vertex ${w.v} under ${w.g}, ${body.bone[w.v]})`); }
      for (const [inner, outer, wc] of waist) {
        const wo = pokes(m, inner, [outer], wc, pos).filter((p) => p.depth > CHECK.tol);
        if (wo.length) issues.push(`${clip} ${f}/${n}: ${wo.length} ${inner} vertices come out through the ${outer} at the waist (worst ${(Math.max(...wo.map((p) => p.depth)) * 1000).toFixed(1)} mm)`);
      }
    }
  }
  return issues;
}

for (const c of manifest.people) {
  for (const set of ['', '.s']) {
    test(`${c}${set}: whole body under the clothes, and no skin poking through in walk, run or idle`, () => {
      if (set) { // the phone file must point at the same geometry as the full one (only its textures are smaller)
        const a = JSON.parse(readFileSync(join(DIR, c, `${c}.gltf`), 'utf8')), b = JSON.parse(readFileSync(join(DIR, c, `${c}.s.gltf`), 'utf8'));
        assert.deepEqual([b.buffers, b.accessors, b.meshes, b.nodes, b.skins], [a.buffers, a.accessors, a.meshes, a.nodes, a.skins], `${c}.s.gltf geometry differs from ${c}.gltf`);
      }
      if (!seen.has(c)) seen.set(c, checkPerson(c));
      const issues = seen.get(c);
      assert.equal(issues.length, 0, `${c}${set}: ${issues.length} problems: ${issues.slice(0, 6).join('; ')}`);
    });
  }
}
