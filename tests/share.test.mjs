import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, runTo, replayer, fingerprint, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown as lens } from '../lens/boomtown.js';
import { encodeCity, decodeCity, SHARE } from '../web/share.js';

const start = lens.startHour * 6;
const w0 = createWorld(lens, 'share1');
const park = w0.places.find((p) => p.key === 'park').id;
const touches = [
  { id: 1, t: start + 10, type: 'fortune', being: w0.beings[3].id, amount: 40 },
  { id: 2, t: start + 30, type: 'possess', being: w0.beings[7].id },
  { id: 3, t: start + 31, type: 'walk', place: park },
  { id: 4, t: start + 60, type: 'release' },
  { id: 5, t: start + 90, type: 'rumor', being: w0.beings[2].id, claim: 'good' },
  { id: 6, t: start + 95, type: 'wish', text: 'Make it rain — «ünïcode» ok', readAs: 'Heavy rain', intent: 'rain', steps: [{ type: 'drama', drama: 'flood' }] },
  { id: 7, t: start + 99, type: 'fortune', being: w0.beings[1].id, amount: -25, removed: true },
];
const end = start + 2 * TICKS_PER_DAY;

test('a shared link rebuilds exactly the same city', async () => {
  const link = 'https://example.test/app/#' + await encodeCity({ seed: 'share1', tick: end, nudges: touches });
  const d = await decodeCity(link);
  assert.ok(d.ok, d.why);
  assert.equal(d.nudges.length, 6, 'taken-back touches are not shared');
  assert.equal(d.nudges[5].text, touches[5].text);
  assert.equal(fingerprint(runTo(lens, d.seed, d.nudges, d.tick)), fingerprint(runTo(lens, 'share1', touches, end)));
});

test('the replay runs in slices and lands on the same city as one go', () => {
  const r = replayer(lens, 'share1', touches, end);
  let slices = 0;
  while (!r.run(37)) { slices++; assert.ok(r.progress > 0 && r.progress < 1); }
  assert.ok(slices > 5);
  assert.equal(r.progress, 1);
  assert.equal(fingerprint(r.st), fingerprint(runTo(lens, 'share1', touches, end)));
});

test('junk links are turned away politely', async () => {
  const good = await encodeCity({ seed: 'share1', tick: end, nudges: touches });
  const { deflateRawSync } = await import('node:zlib');
  const body = (o) => SHARE.prefix + deflateRawSync(Buffer.from(JSON.stringify(o))).toString('base64url');
  for (const [link, why] of [
    ['https://x.test/#nothing', /No city/],
    [SHARE.prefix + '%%%', /doesn't hold/],
    [SHARE.prefix + 'aGVsbG8', /doesn't hold/],
    [SHARE.prefix + 'A'.repeat(SHARE.maxChars + 1), /doesn't hold/],
    [body({ v: 99, seed: 'a', tick: 1, n: [] }), /different version/],
    [body({ v: 1, seed: '<img src=x>', tick: 1, n: [] }), /doesn't hold/],
    [body({ v: 1, seed: 'a', tick: -5, n: [] }), /too old/],
    [body({ v: 1, seed: 'a', tick: 1e9, n: [] }), /too old/],
    [body({ v: 1, seed: 'a', tick: 10, n: Array(SHARE.maxNudges + 1).fill({}) }), /too much/],
    [SHARE.prefix + deflateRawSync(Buffer.alloc(SHARE.maxJson + 10, 32)).toString('base64url'), /doesn't hold/], // a zip bomb
  ]) { const d = await decodeCity(link); assert.equal(d.ok, false, link.slice(0, 60)); assert.match(d.why, why); }
  assert.ok((await decodeCity(good)).ok);
});

test('decoded touches are plain data: no prototype tricks, no deep nesting, no huge strings', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const evil = JSON.parse('{"id":1,"t":0,"type":"wish","__proto__":{"polluted":1},"text":"' + 'x'.repeat(5000) + '","steps":[[[[[[1]]]]]],"n":1e999}');
  const link = SHARE.prefix + deflateRawSync(Buffer.from(JSON.stringify({ v: 1, seed: 'a', tick: 10, n: [evil, { id: 'x', t: 0, type: 'move' }, { id: 2, t: 99, type: 'move' }] }))).toString('base64url');
  const d = await decodeCity(link);
  assert.ok(d.ok);
  assert.equal(d.nudges.length, 1, 'bad ids and touches after the end are dropped');
  const n = d.nudges[0];
  assert.equal(Object.getPrototypeOf(n), Object.prototype);
  assert.equal(({}).polluted, undefined);
  assert.equal(n.text.length, SHARE.maxString);
  assert.equal(JSON.stringify(n.steps), '[]', 'nested arrays are not steps');
});

test('fuzz: a link full of nonsense touches never crashes the city', async () => {
  let s = 12345;
  const r = () => { s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return s / 4294967296; };
  const types = ['move', 'fortune', 'rumor', 'wish', 'gather', 'drama', 'stir', 'luck', 'possess', 'walk', 'act', 'solo', 'perk', 'release', 'choose', 'ambition', 'nonsense'];
  const vals = () => [null, true, -1, 0, 3, 9999, 1e12, 'park', 'flood', 'good', 'x', [], [1, 2], {}, { type: 'drama', drama: 'nope' }][Math.floor(r() * 15)];
  const ns = [];
  for (let i = 0; i < 300; i++) {
    const n = { id: i + 1, t: start + Math.floor(r() * TICKS_PER_DAY), type: types[Math.floor(r() * types.length)] };
    for (const k of ['being', 'place', 'amount', 'claim', 'drama', 'kind', 'target', 'act', 'skill', 'level', 'option', 'steps', 'beings', 'text']) if (r() < 0.4) n[k] = vals();
    ns.push(n);
  }
  const d = await decodeCity(await encodeCity({ seed: 'fuzz', tick: start + TICKS_PER_DAY, nudges: ns }));
  assert.ok(d.ok);
  assert.doesNotThrow(() => runTo(lens, d.seed, d.nudges, d.tick));
});

test('half an hour of play fits in a link you can paste', async () => {
  const { playSession } = await import('../tools/pacing.mjs');
  const r = playSession({ seed: 'link', minutes: 30 });
  const link = await encodeCity({ seed: 'link', tick: r.world.tick, nudges: r.nudges });
  assert.ok(link.length < 12000, `${link.length} chars for ${r.nudges.length} touches`);
  const d = await decodeCity(link);
  assert.ok(d.ok);
  assert.equal(fingerprint(runTo(lens, d.seed, d.nudges, d.tick)), fingerprint(r.world));
});

test('links carry the history version so a mismatch can be flagged', async () => {
  const d = await decodeCity(await encodeCity({ seed: 'share1', tick: end, nudges: touches, hv: 7 }));
  assert.equal(d.hv, 7);
  const old = await decodeCity(await encodeCity({ seed: 'share1', tick: end, nudges: touches }));
  assert.equal(old.hv, 0);
});

test('crafted links: amounts stay numbers, fires run out quietly, work is capped', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const link = (n, tick = 400) => SHARE.prefix + deflateRawSync(Buffer.from(JSON.stringify({ v: 1, seed: 'crafted', tick, n }))).toString('base64url');
  // a string amount is not a number: the touch is dropped
  let d = await decodeCity(link([{ id: 1, t: 40, type: 'fortune', being: 3, amount: '-x' }, { id: 2, t: 40, type: 'stir', being: 3, amount: 'zz' }]));
  assert.equal(d.nudges.length, 0);
  // a huge amount is clamped by the mold
  d = await decodeCity(link([{ id: 1, t: 40, type: 'fortune', being: 3, amount: 1e12 }]));
  const st = runTo(lens, d.seed, d.nudges, d.tick);
  for (const b of st.beings) assert.ok(Number.isFinite(b.cash) && b.cash <= 1e5, `${b.name} $${b.cash}`);
  // fire after fire after fire: once everything is burning, the next one does nothing (and the replay never throws)
  d = await decodeCity(link(Array.from({ length: 40 }, (_, i) => ({ id: i + 1, t: 40, type: 'drama', drama: 'fire' }))));
  const fires = runTo(lens, d.seed, d.nudges, d.tick);
  assert.equal(fires.meta.badNudges ?? 0, 0);
  // wishes stuffed with crowds: over the work budget, turned away
  const crowd = Array.from({ length: 10 }, (_, i) => i + 1);
  const heavy = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, t: 40, type: 'wish', steps: Array.from({ length: 64 }, () => ({ type: 'gather', place: 1, beings: crowd })) }));
  d = await decodeCity(link(heavy));
  assert.equal(d.ok, false);
  assert.match(d.why, /too much history/);
});
