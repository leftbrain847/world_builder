// Skills 0..10 stored as a float level (3.4 = level 3, 40% to level 4). XP cost grows with the level.
import { skillText } from './text.js';
import '../mold.js'; // the engine's entry: load it before skills.js (they import each other)
import { xpForLevel } from '../skills.js';
import { SIM } from './config.js';
import { SKILLS } from './game.js';
import { traitsOf, emit, fullName } from './world.js';
import { REWARDS } from './game.js';
import { addMoodlet } from './mood.js';
import { noteDeed } from './wants.js';

export { SKILLS };
export const skillLabel = (s) => skillText(s);
export const skillLevel = (nb, s) => Math.floor(nb.skills[s] || 0);
// the cost curve is the mold's: our level L is its level L + 1 (the mold counts from 1)
const curve = () => ({ tuning: { skills: { base: SIM.skills.minutesBase, growth: SIM.skills.growth } } });
export const minutesForLevel = (L) => xpForLevel(curve(), L + 2) - xpForLevel(curve(), L + 1);

export function skillMul(nb, skill) {
  let m = 1;
  for (const t of traitsOf(nb)) m *= t.skillMul?.[skill] ?? 1;
  for (const p of nb.perks || []) m *= REWARDS[p]?.perk?.skillMul ?? 1;
  const byAge = SIM.skills.ageMul[nb.age];
  if (byAge) m *= byAge[skill] ?? byAge.all ?? 1; // e.g. children learn some skills faster (game tuning)
  return m;
}

// practice: minutes of practice at rate (1 = normal). Returns levels gained (integer crossings).
export function practice(world, nb, skill, minutes, rate = 1) {
  if (!SKILLS.includes(skill) || nb.age === 'baby') return 0;
  let v = nb.skills[skill] || 0;
  if (v >= SIM.skills.max) return 0;
  let budget = minutes * rate * skillMul(nb, skill);
  const before = Math.floor(v);
  while (budget > 0 && v < SIM.skills.max) {
    const L = Math.floor(v);
    const need = (L + 1 - v) * minutesForLevel(L);
    if (budget >= need) { v = L + 1; budget -= need; } else { v += budget / minutesForLevel(L); budget = 0; }
  }
  nb.skills[skill] = Math.min(SIM.skills.max, v);
  const after = Math.floor(nb.skills[skill]);
  for (let L = before + 1; L <= after; L++) {
    emit(world, 'skill', nb.id, { skill, skillLabel: skillLabel(skill), level: L });
    addMoodlet(world, nb, 'skill_up');
    noteDeed(world, nb, { type: 'skill_up', skill, level: L });
  }
  return after - before;
}
