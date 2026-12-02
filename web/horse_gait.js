// The cart horse's gait from the cart's speed: idle when stopped, a walk when slow, a trot when faster. Pure (no
// three.js, no DOM), so it runs in node tests. web/street_horse.js plays the clips; their rates follow the ground speed
// so the hooves don't slide. Hysteresis keeps a horse at the edge of two gaits from flickering between them.

export const GAIT = {
  stop: 0.12, // m/s: below this the horse stands (idle)
  trot: 1.9, // m/s: at or above this it trots...
  back: 0.3, // ...and only drops back to a walk below trot - back (and starts walking above stop + back / 2)
  // each gait's clip, the ground speed it covers at rate 1 (m/s at HORSE.height; measured from the planted hooves, a
  // little over, as the model's legs swing short) and how far the rate may go either way
  clips: {
    idle: { clip: 'idle', speed: 0, min: 1, max: 1 },
    walk: { clip: 'walk', speed: 1.0, min: 0.6, max: 1.8 }, // four-beat: hind, fore, hind, fore on one side then the other
    trot: { clip: 'trot', speed: 1.45, min: 1.2, max: 2.1 }, // two-beat: diagonal pairs together (made from the walk below)
  },
  // the pack has no trot; one is made from its walk by moving the front legs' timing on so each lifts with the hind
  // leg diagonal to it (the walk lifts LF 0.25, RH 0.46, RF 0.79, LH 0.92 of its cycle): bones matching legs, shifted
  // by shift of a cycle, resampled at samples keys; the head's nod comes with the walk
  trotFrom: { clip: 'walk', legs: '^(Front|FF)', shift: 0.19, samples: 48 },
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
