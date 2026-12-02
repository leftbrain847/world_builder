// Clothes follow the character designer's shapes: sampled morph extremes from the real morph library
// (public/street/people/morphs.gltf) applied through each person's map (<name>.map.bin: the body's base vertices and
// MakeHuman's fit of everything else), exactly as web/character/build.js does on the CPU, and the poke-through check from tests/people_bodies.test.mjs run on the
// result: covered skin may not stand out of its garment in sampled walk and idle frames. Also checks the designer
// data is complete for every person, and that the map lines up with the packed meshes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { load, claims, pokes, clothOf } from '../tools/street/people_gltf.mjs';
import { WB_CONTROLS } from '../web/character/controls.js';
import { library, maps, fits, deltas } from '../tools/street/morph_cpu.mjs';

const DIR = new URL('../public/street/people/', import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(new URL('../public/street/manifest.json', import.meta.url), 'utf8'));
export const MORPH_CHECK = {
  people: ['amos', 'daisy', 'gus', 'lin'],   // a jacket, a dress, a sweater over trousers, a tiered skirt
  // the human range (±1, MakeHuman's own extremes)
  human: {
    heavy: { weight: 1, belly: 1 }, thin: { weight: -1, muscle: -1 }, strong: { muscle: 1, shoulders: 1, chest: 1, upperarm_girth: 1 },
    curvy: { hips: 1, buttocks: 1, bust: 1, thighs: 1 }, tall: { height: 1, proportions: 1 }, old: { age: 1, weight: 0.6 },
  },
  // past human on purpose (the sliders go to 3): a few vertices may come through; this guards against it getting worse
  beyond: {
    heavy: { weight: 2.5, belly: 2.5 }, thin: { weight: -2.5, muscle: -1.5 },
    strong: { muscle: 2.5, shoulders: 2, chest: 2, upperarm_girth: 2 }, curvy: { hips: 2.5, buttocks: 2.5, bust: 2, thighs: 2 },
  },
  clips: { walk: 4, idle: 2 },
  tol: 0.002,      // m, as people_bodies
  // Known limit (Dec 2026): a few covered skin vertices still come through in some poses even in the human range,
  // where a shape changes which garment surface lies over them (web/character/follow.js tucks the rest at rest).
  // These bound it so it can only get better.
  maxPokes: { human: 3, beyond: 8 },   // per sampled frame
  maxDepth: { human: 0.013, beyond: 0.016 }, // m (worst measured: 12.7 mm, daisy, old, one vertex mid-walk)
};

const lib = existsSync(join(DIR, 'morphs.gltf')) ? library(DIR) : null;

test('the designer data is there for every person: the body map, mesh names and the morph library', () => {
  assert.ok(lib, 'morphs.gltf is packed');
  const need = new Set(WB_CONTROLS.flatMap((c) => (c.kind === 'morph' ? [...c.pos, ...c.neg] : [])));
  assert.deepEqual([...need].filter((t) => !lib.names.includes(t)), [], 'every target a control names is in the library');
  for (const c of manifest.people) {
    const { meta, out } = maps(DIR, c), g = JSON.parse(readFileSync(join(DIR, c, `${c}.gltf`), 'utf8'));
    const body = g.meshes.find((m) => m.name === 'body');
    assert.ok(out.body, `${c}: the body has a map`);
    assert.equal(out.body.idx.length, g.accessors[body.primitives[0].attributes.POSITION].count, `${c}: the map covers every body vertex`);
    assert.ok(out.body.idx.every((i) => i < lib.count), `${c}: base indices in range`);
    for (const m of g.meshes) if (/^(suit|shirt)$/.test(m.name)) assert.equal(out[m.name]?.refs.length / 3, g.accessors[m.primitives[0].attributes.POSITION].count, `${c}: ${m.name} has MakeHuman's fit for every vertex (shoes, hats, hair, brows, lashes and eyes are fitted at load)`);
    assert.deepEqual(meta.meshes, g.meshes.map((m) => m.name), `${c}: <name>.json lists its meshes (the wardrobe reads them)`);
  }
});

for (const c of MORPH_CHECK.people) for (const tier of ['human', 'beyond']) {
  test(`${c}: clothes follow ${tier === 'human' ? 'the human range of shapes (at most 3 skin vertices through per frame)' : 'shapes past human (at most 8 skin vertices through per frame)'}`, { timeout: 600000 }, () => {
    const issues = [];
    for (const [name, values] of Object.entries(MORPH_CHECK[tier])) {
      const m = load(join(DIR, c, `${c}.gltf`)), { out } = maps(DIR, c);
      const cloth = clothOf(m), cl = claims(m, 'body', cloth); // what the clothes cover as built: it must stay covered after the shape
      m.morph(deltas(lib, fits(lib, m, out.body, out), values));
      for (const [clip, n] of Object.entries(MORPH_CHECK.clips)) for (let f = 0; f < n; f++) {
        const bad = pokes(m, 'body', cloth, cl, m.pose(clip, f / n)).filter((p) => p.depth > MORPH_CHECK.tol), worst = Math.max(0, ...bad.map((p) => p.depth));
        if (bad.length > MORPH_CHECK.maxPokes[tier] || worst > MORPH_CHECK.maxDepth[tier]) issues.push(`${name} ${clip} ${f}/${n}: ${bad.length} (worst ${(worst * 1000).toFixed(1)} mm)`);
      }
    }
    assert.equal(issues.length, 0, `${c} ${tier}: ${issues.join('; ')}`);
  });
}
