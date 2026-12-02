// Rapport: what the hand has been to each person in Boomtown.
// The mold keeps the number (b.rapport, bounds in tuning.rapport) and asks this lens what each touch was worth
// through onNudgeOutcome. Treat someone well and they come to work with you; treat them badly and they turn wary.
// Temperament decides how hard it lands: trusting, curious people warm faster; wary, proud ones remember hurt.
import { TICKS_PER_DAY } from '../engine/mold.js';

export const RAPPORT = {
  // a memory the hand caused, per point of its valence (hurt weighs more than help)
  felt: { good: 0.12, bad: 0.18 },
  // a memory made while you run them: how their life goes under your hand
  lived: { good: 0.05, bad: 0.07 },
  // memories that say nothing about how the hand treated them
  ignore: ['wake', 'resist', 'possessed', 'release', 'dejavu', 'fork_turn', 'oddity'], // oddity: how they read a touch, not what it did to them (that is scored directly)
  // touches that leave no memory of their own
  touch: {
    movedToNeed: 0.06, // set down where a pressing need gets met
    movedToLiked: 0.03, // somewhere they like
    yanked: -0.08, // pulled away while a need presses, or somewhere they avoid
    moved: -0.01, // being pushed around wears a little
    rumorGood: 0.08,
    rumorBad: -0.15,
    boom: 0.05,
    gathered: 0.03,
    askKept: 0.2, // you gave a partner what they asked for
  },
  needs: { hunger: 0.6, rest: 0.75, social: 0.6, avoid: 0.5, like: 0.3 }, // a need presses past these; a place is avoided/liked past these
  // temperament: multiplier = base + sum(weight x trait), never below floor
  temper: {
    good: { base: 0.4, warmth: 0.6, curiosity: 0.6, nerve: -0.3, ambition: -0.2 },
    bad: { base: 0.6, nerve: 0.5, ambition: 0.3, warmth: -0.4, curiosity: -0.2 },
    floor: 0.15,
  },
  // intuition: how keenly they sense the hand at all, so how hard any touch lands, both ways
  sense: { trait: 'intuition', base: 0.5, weight: 1 },
  ask: { hour: 19, chance: 0.35, days: 2, weight: 2.5 }, // partners ask a favour now and then, in the evening
};

export function temperOf(b, good, R = RAPPORT) {
  const T = R.temper[good ? 'good' : 'bad'];
  let m = T.base;
  for (const k in T) if (k !== 'base') m += T[k] * (b.traits[k] ?? 0.5);
  return Math.max(R.temper.floor, m);
}

export const senseOf = (b, R = RAPPORT) => R.sense.base + R.sense.weight * (b.traits[R.sense.trait] ?? 0.5);

function movedScore(st, api, b, p, R) {
  const N = R.needs, props = p.props ?? [];
  const pressing = [];
  if (b.needs.hunger > N.hunger) pressing.push(props.includes('food'));
  if (b.needs.rest > N.rest) pressing.push(p.id === b.home);
  if (b.needs.social > N.social) pressing.push(api.present(st, p.id).length > 1 || props.includes('leisure'));
  if (pressing.includes(true)) return R.touch.movedToNeed;
  if (pressing.length || (b.avoid[p.id] ?? 0) > N.avoid) return R.touch.yanked;
  if ((b.likes[p.id] ?? 0) > N.like) return R.touch.movedToLiked;
  return R.touch.moved;
}

// the mold's hook: how much this touch moves their rapport with the hand
export function onNudgeOutcome(st, api, b, signal, ctx, R = RAPPORT) {
  let raw = 0;
  if (signal === 'felt' || signal === 'lived') {
    if (R.ignore.includes(ctx.kind)) return 0;
    const v = ctx.valence ?? 0;
    raw = v * (v >= 0 ? R[signal].good : R[signal].bad);
  } else if (signal === 'moved') raw = movedScore(st, api, b, ctx.place, R);
  else if (signal === 'rumor') raw = ctx.claim === 'crook' ? R.touch.rumorBad : R.touch.rumorGood;
  else raw = R.touch[signal] ?? 0;
  raw += keepAsk(st, api, b, signal, ctx, R);
  return raw ? raw * temperOf(b, raw > 0, R) * senseOf(b, R) : 0;
}

// ---------------------------------------------------------------- asks: partners seek the hand out
export const ASKS = [
  { kind: 'company', when: (st, api, b) => b.needs.social > 0.5,
    text: (b) => `${b.name} leaves the window open and says to the empty room: "I could use some company, if you're listening."`,
    kept: (st, api, b, signal, ctx) => signal === 'gathered' || (signal === 'moved' && api.present(st, ctx.place.id).length > 1) },
  { kind: 'luck', when: (st, api, b) => b.cash < 10,
    text: (b) => `${b.name} turns out an empty pocket and glances up. "A little luck wouldn't go amiss."`,
    kept: (st, api, b, signal, ctx) => signal === 'fortune' && ctx.amount > 0 },
  { kind: 'word', when: () => true,
    text: (b) => `${b.name} says quietly, to nobody in particular: "Put in a good word for me, would you?"`,
    kept: (st, api, b, signal, ctx) => signal === 'rumor' && ctx.claim !== 'crook' },
  { kind: 'visit', when: () => true,
    text: (b) => `${b.name} sets out a second cup of coffee, just in case. "Come and sit a while."`,
    kept: (st, api, b, signal) => signal === 'possessed' },
];
export const ASK_TEXT = {
  kept: (b) => `${b.name} got just what they asked for. They tip their hat to the sky.`,
};

function keepAsk(st, api, b, signal, ctx, R) {
  const a = b.ask;
  if (!a || st.tick > a.until) return 0;
  const def = ASKS.find((x) => x.kind === a.kind);
  if (!def?.kept(st, api, b, signal, ctx)) return 0;
  b.ask = null;
  api.logEvent(st, { type: 'ask_kept', who: [b.id], where: b.at, weight: R.ask.weight, ask: a.kind, text: ASK_TEXT.kept(b) });
  return R.touch.askKept;
}

// once a day, in the evening, a partner may ask the hand for something
export function askTick(st, api, R = RAPPORT) {
  if (st.tick % TICKS_PER_DAY !== R.ask.hour * 6) return;
  for (const b of st.beings) {
    if (b.gone || b.fork !== 'partner' || b.id === st.possessed) continue;
    if (b.ask && st.tick <= b.ask.until) continue;
    b.ask = null;
    if (!api.chance(st, R.ask.chance)) continue;
    const open = ASKS.filter((x) => x.when(st, api, b));
    const def = open[Math.floor(api.rand(st) * open.length)];
    if (!def) continue;
    b.ask = { kind: def.kind, t: st.tick, until: st.tick + R.ask.days * TICKS_PER_DAY };
    api.logEvent(st, { type: 'ask', who: [b.id], where: b.at, weight: R.ask.weight, ask: def.kind, text: def.text(b) });
  }
}
