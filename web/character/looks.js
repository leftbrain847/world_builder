// Who wears a designed look: the world's designs (st.designs, set by 'design' nudges) as model keys the crowd can load.
// Small on purpose: it ships in the main bundle; the builder (build.js) and the designer load only when needed.
//
// A key is 'c:' + a hash of the design, so two people with the same design share one built model, and a changed design
// is a new key (the rig pool swaps the rig like any other model change).
let source = () => null;
const keys = new WeakMap(); // design object -> key

/** Where designs come from: fn() -> { [beingId]: spec } (the live world's st.designs). */
export function setDesignSource(fn) { source = fn || (() => null); }

/** A stable short hash of any JSON value (key order sorted), as base 36. */
export function designHash(v) {
  const s = stable(v); let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822519) ^ (h2 >>> 13); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
function stable(v) {
  if (v == null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
}

/** The design a being wears, or null. */
export function designOf(id) { return source()?.[id] ?? null; }
/** The model key for a being's design ('c:<hash>'), or null for their own look. */
export function lookKey(id) {
  const d = designOf(id); if (!d) return null;
  let k = keys.get(d); if (!k) { k = `c:${designHash(d)}`; keys.set(d, k); }
  return k;
}
/** The design behind a key, from whoever wears it now (null if nobody does). */
export function designForKey(key) {
  const all = source(); if (!all) return null;
  for (const d of Object.values(all)) { let k = keys.get(d); if (!k) { k = `c:${designHash(d)}`; keys.set(d, k); } if (k === key) return d; }
  return null;
}
export const isLookKey = (k) => typeof k === 'string' && k.startsWith('c:');
