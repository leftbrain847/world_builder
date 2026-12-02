// A bounded pool of rigged townsfolk (least recently used goes first). Pure: no three.js, no DOM; it runs in node tests.
// A rig is costly (a skinned clone, its bone textures, a mixer, cloned clothing materials), so only as many live as are
// drawn near at once plus a few spare. Someone who comes near again keeps their rig while it's still pooled; a rig of the
// same model is handed over to someone new before a fresh one is built; anything else is dropped (and freed) to make room.

/**
 * o: { make(key) -> rig (a new rig for model key), assign(rig, owner) (hand it to owner: dress, reset), drop(rig)
 * (free it) }. Rigs carry their own bookkeeping: rig.key, rig.owner, rig.seen.
 */
export function createRigPool(o) {
  const rigs = new Map(); // rig -> key, oldest use first
  const of = new Map(); // owner -> rig
  let frame = 0, made = 0, dropped = 0, reused = 0;
  const idle = (r) => r.seen !== frame;
  function drop(r) { rigs.delete(r); if (r.owner != null && of.get(r.owner) === r) of.delete(r.owner); r.owner = null; dropped++; o.drop(r); }
  const api = {
    /** Start a frame: rigs not taken after this are idle (can be handed over or dropped). */
    begin() { frame++; },
    /** The rig owner has now, if any (pooled, maybe not drawn this frame). */
    of: (owner) => of.get(owner) ?? null,
    /** Every pooled rig (oldest use first). */
    all: () => rigs.keys(),
    /** A rig of model key for owner this frame, the pool held to limit (it only goes over when more than limit are taken at once). */
    take(owner, key, limit) {
      let r = of.get(owner);
      if (!r || r.key !== key) {
        if (r) drop(r);
        r = null;
        if (rigs.size >= limit) {
          let any = null;
          for (const x of rigs.keys()) { if (!idle(x)) continue; if (x.key === key) { r = x; break; } any ??= x; }
          if (r) { if (r.owner != null) of.delete(r.owner); reused++; } else if (any) drop(any);
        }
        if (!r) { r = o.make(key); r.key = key; made++; }
        r.owner = owner; of.set(owner, r); o.assign(r, owner);
      }
      r.seen = frame; rigs.delete(r); rigs.set(r, key);
      return r;
    },
    /** Drop idle rigs, oldest first, until at most limit are pooled. */
    trim(limit) { for (const r of [...rigs.keys()]) { if (rigs.size <= limit) break; if (idle(r)) drop(r); } },
    /** Drop every rig (the view is going). */
    clear() { for (const r of [...rigs.keys()]) drop(r); },
    /** { live, made, dropped, reused } */
    stats: () => ({ live: rigs.size, made, dropped, reused }),
  };
  return api;
}
