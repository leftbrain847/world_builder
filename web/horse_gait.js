// The cart horse's gait from the cart's speed: idle when stopped, a walk when slow, a trot when faster. Pure (no
// three.js, no DOM), so it runs in node tests. web/street_horse.js plays the clips; their rates follow the ground speed
// so the hooves don't slide. Hysteresis keeps a horse at the edge of two gaits from flickering between them.

export const GAIT = {
  stop: 0.12, // m/s: below this the horse stands (idle)
  trot: 2.4, // m/s: at or above this it trots...
  back: 0.3, // ...and only drops back to a walk below trot - back (and starts walking above stop + back / 2)
  // each gait's clip in the model, the ground speed it was made for (m/s, at HORSE.height) and the rate limits
  clips: {
    idle: { clip: 'idle', speed: 0, min: 1, max: 1 },
    walk: { clip: 'walk', speed: 1.55, min: 0.55, max: 1.6 },
    trot: { clip: 'gallop', speed: 5.2, min: 0.5, max: 1.1 }, // the pack has no trot: its gallop, slowed, is the faster gait
  },
  fade: 0.35, // s: one gait's clip cross-fades into the next over this long
};

/** The gait for speed (m/s, either direction), given the gait now (null at first). */
export function gaitFor(speed, prev = null, G = GAIT) {
  const s = Math.abs(speed);
  if (prev === 'trot') return s >= G.trot - G.back ? 'trot' : s < G.stop ? 'idle' : 'walk';
  if (prev === 'walk') return s >= G.trot ? 'trot' : s < G.stop ? 'idle' : 'walk';
  if (prev === 'idle') return s >= G.trot ? 'trot' : s >= G.stop + G.back / 2 ? 'walk' : 'idle';
  return s >= G.trot ? 'trot' : s >= G.stop ? 'walk' : 'idle';
}

/** How fast a gait's clip plays at speed (1 = as made), held within its limits. */
export function gaitRate(gait, speed, G = GAIT) {
  const c = G.clips[gait]; if (!c || !c.speed) return 1;
  return Math.max(c.min, Math.min(c.max, Math.abs(speed) / c.speed));
}
