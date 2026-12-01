// The shape of a saved world: every key path in a fresh world, a mid-game being and the tuning.
// If this changes, old saved worlds must not be loaded as-is: bump web/save_shape.json's saveVersion.
//   node scripts/save_shape.mjs          prints the current signature
//   node scripts/save_shape.mjs --write  bumps saveVersion and records the new signature
import { readFileSync, writeFileSync } from 'node:fs';
import { createWorld, step, applyNudge, hashString } from '../engine/mold.js';
import { boomtown } from '../lens/boomtown.js';

export function shapeSignature() {
  const st = createWorld(boomtown, 'shape');
  applyNudge(st, boomtown, { id: 1, t: st.tick, type: 'possess', being: st.beings[0].id });
  for (let i = 0; i < 400; i++) step(st, boomtown);
  const paths = new Set();
  const walk = (v, p, depth) => {
    if (depth > 4 || v === null || typeof v !== 'object') return;
    const keys = Array.isArray(v) ? (v.length ? ['[]'] : []) : Object.keys(v).filter((k) => !/^\d+$/.test(k) && !k.includes('|') && !k.includes(':'));
    for (const k of keys) { const q = `${p}.${k}`; paths.add(q); walk(k === '[]' ? v[0] : v[k], q, depth + 1); }
  };
  walk({ tuning: st.tuning, being: st.beings[0], top: Object.fromEntries(Object.keys(st).map((k) => [k, k === 'beings' || k === 'events' ? null : st[k]])) }, '', 0);
  return hashString([...paths].sort().join('\n')).toString(16);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sig = shapeSignature();
  if (process.argv.includes('--write')) {
    const f = new URL('../web/save_shape.json', import.meta.url);
    const cur = JSON.parse(readFileSync(f, 'utf8'));
    if (cur.signature !== sig) writeFileSync(f, JSON.stringify({ saveVersion: cur.saveVersion + 1, signature: sig }, null, 2) + '\n');
    console.log(readFileSync(f, 'utf8'));
  } else console.log(sig);
}
