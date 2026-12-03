// Seeded randomness, reused from world_builder's mold (vendor/world_builder/engine/mold.js): mulberry32 whose whole
// state is world.rng = { s }, so save/load and replay are exact. The helpers below only add conveniences on top.
import { makeRng as moldRng, rand as moldRand, pickWeighted as moldPickWeighted } from '../mold.js';

export const seedState = (seed) => moldRng(seed); // { s: uint32 }
export const rand = (world) => moldRand(world);
export const chance = (world, p) => rand(world) < p;
export const randInt = (world, lo, hi) => lo + Math.floor(rand(world) * (hi - lo + 1));
export const randRange = (world, lo, hi) => lo + rand(world) * (hi - lo);
export const pick = (world, arr) => arr[Math.floor(rand(world) * arr.length)];
// like the mold's, but never null: an all-zero list still yields its first item
export const pickWeighted = (world, items, weightOf) => moldPickWeighted(world, items, weightOf) ?? items[0];

// a standalone rng for content helpers that take "a passed rng"
export function makeRng(seed) {
  const box = { rng: seedState(seed) };
  return () => rand(box);
}
