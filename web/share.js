// Share a city: a link carries the seed and every touch, and the deterministic mold rebuilds the same history.
// Links are untrusted input: decodeCity accepts only small, plain JSON and drops anything else.

export const SHARE = {
  version: 1,
  prefix: 'city=',
  maxChars: 40000, // longest link we'll read (compressed)
  maxJson: 300000, // most we'll ever inflate a link to (no zip bombs)
  maxWork: 12000, // touches plus every step and person inside them, across the whole link
  maxPeople: 70, // people one touch can move at once
  numeric: ['id', 't', 'amount', 'being', 'place', 'target', 'level'], // must be finite numbers when present
  maxNudges: 4000,
  maxDays: 365, // a game year: about 15 hours of play at 1x, and well under a minute to rebuild
  maxString: 160,
  maxDepth: 4,
  seedPattern: /^[A-Za-z0-9_-]{1,32}$/,
};

const toB64url = (bytes) => { let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pipe(bytes, stream, cap = Infinity) {
  const out = [];
  let n = 0;
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > cap) { await reader.cancel(); throw new Error('too big'); }
    out.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const c of out) { all.set(c, o); o += c.length; }
  return all;
}

// the city as a link: JSON, deflated (touches repeat the same few words, so it shrinks ~10x), then base64url
export async function encodeCity({ seed, tick, nudges, hv = 0 }) {
  const ns = nudges.filter((n) => !n.removed).map(({ removed, ...n }) => n);
  const json = new TextEncoder().encode(JSON.stringify({ v: SHARE.version, hv, seed, tick, n: ns }));
  return SHARE.prefix + toB64url(await pipe(json, new CompressionStream('deflate-raw')));
}

// plain data only: finite numbers, short strings, booleans, null, and small arrays/objects of the same
function clean(x, depth, S) {
  if (x === null || typeof x === 'boolean') return x;
  if (typeof x === 'number') return Number.isFinite(x) ? x : undefined;
  if (typeof x === 'string') return x.slice(0, S.maxString);
  if (depth >= S.maxDepth) return undefined;
  if (Array.isArray(x)) return x.length > 64 ? undefined : x.map((v) => clean(v, depth + 1, S)).filter((v) => v !== undefined);
  if (typeof x === 'object') {
    const out = {};
    for (const k of Object.keys(x)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype' || k.length > 24) continue;
      const v = clean(x[k], depth + 1, S);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  return undefined;
}

export async function decodeCity(text, S = SHARE) {
  const bad = (why) => ({ ok: false, why });
  if (typeof text !== 'string') return bad('No city in this link.');
  const i = text.indexOf(S.prefix);
  if (i < 0) return bad('No city in this link.');
  const code = text.slice(i + S.prefix.length);
  if (!code || code.length > S.maxChars || !/^[A-Za-z0-9_-]+$/.test(code)) return bad("This link doesn't hold a city.");
  let raw;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await pipe(fromB64url(code), new DecompressionStream('deflate-raw'), S.maxJson))); } catch { return bad("This link doesn't hold a city."); }
  if (!raw || typeof raw !== 'object' || raw.v !== S.version) return bad('This city was shared from a different version.');
  if (typeof raw.seed !== 'string' || !S.seedPattern.test(raw.seed)) return bad("This link doesn't hold a city.");
  if (!Number.isInteger(raw.tick) || raw.tick < 0 || raw.tick > S.maxDays * 144) return bad('This city is too old to open here.');
  if (!Array.isArray(raw.n) || raw.n.length > S.maxNudges) return bad('This city has too much history to open here.');
  const nudges = [];
  const numbersOk = (o) => S.numeric.every((k) => !(k in o) || Number.isFinite(o[k]));
  let work = 0;
  for (const n of raw.n) {
    const c = clean(n, 0, S);
    if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
    if (!Number.isInteger(c.id) || !Number.isInteger(c.t) || c.t < 0 || c.t > raw.tick || typeof c.type !== 'string' || !numbersOk(c)) continue;
    if (Array.isArray(c.beings)) c.beings = c.beings.filter(Number.isFinite).slice(0, S.maxPeople);
    if (Array.isArray(c.steps)) c.steps = c.steps.filter((x) => x && typeof x === 'object' && !Array.isArray(x) && typeof x.type === 'string' && numbersOk(x)).map((x) => (Array.isArray(x.beings) ? { ...x, beings: x.beings.filter(Number.isFinite).slice(0, S.maxPeople) } : x));
    work += 1 + (Array.isArray(c.beings) ? c.beings.length : 0) + (Array.isArray(c.steps) ? c.steps : []).reduce((w, x) => w + 1 + (Array.isArray(x.beings) ? x.beings.length : 0), 0);
    if (work > S.maxWork) return bad('This city has too much history to open here.');
    nudges.push(c);
  }
  return { ok: true, seed: raw.seed, tick: raw.tick, nudges, hv: Number.isInteger(raw.hv) ? raw.hv : 0 };
}
