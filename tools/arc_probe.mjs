// Headless read of the waking-up fork: a scripted hand that is kind to some people and hard on others.
//   node tools/arc_probe.mjs [seed] [days] [per side]
// Kind: windfalls, good rumors, a move to food when they're hungry. Hard: losses, bad rumors, a move away from what they need.
// Everyone touched also gets the odd stir, so they wake up enough to reach the fork.
import { createWorld, step, applyNudge, beingById, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown } from '../lens/boomtown.js';

export const ARC_PROBE = { every: 36, stirEvery: 4, fortune: 40, misfortune: -25 }; // ticks between touches; every Nth round is a stir

const open = (b) => b.traits.warmth + b.traits.curiosity - b.traits.nerve;
export function arcProbe(seed = 'arc', days = 40, perSide = 4, C = ARC_PROBE) {
  const st = createWorld(boomtown, seed);
  const adults = st.beings.filter((b) => b.age >= 18).sort((x, y) => open(y) - open(x) || x.id - y.id);
  const kind = adults.slice(0, perSide).map((b) => b.id);
  const hard = adults.slice(-perSide).map((b) => b.id);
  const food = st.places.filter((p) => p.props.includes('food'));
  const work = st.places.filter((p) => p.props.includes('work') && !p.props.includes('food'));
  let id = 1, round = 0;
  const touch = (n) => applyNudge(st, boomtown, { id: id++, t: st.tick, ...n });
  for (let i = 0; i < days * TICKS_PER_DAY; i++) {
    if (st.tick % C.every === 0) {
      round++;
      for (const bid of [...kind, ...hard]) {
        const b = beingById(st, bid);
        if (!b || b.gone) continue;
        const good = kind.includes(bid);
        const r = round % C.stirEvery;
        if (r === 0) touch({ type: 'stir', being: bid, amount: 1.5 });
        else if (r === 1) touch({ type: 'fortune', being: bid, amount: good ? C.fortune : C.misfortune });
        else if (r === 2) touch({ type: 'rumor', being: bid, claim: good ? 'good' : 'bad' });
        else touch({ type: 'move', being: bid, place: (good ? food[bid % food.length] : work[bid % work.length]).id });
      }
    }
    step(st, boomtown);
  }
  const forks = (ids) => ids.map((x) => beingById(st, x)).map((b) => ({ name: b.name, awareness: b.awareness, fork: b.fork, rapport: Math.round(b.rapport * 100) / 100 }));
  const city = st.beings.filter((b) => !b.gone && b.fork).reduce((m, b) => ((m[b.fork] = (m[b.fork] ?? 0) + 1), m), {});
  return { st, kind: forks(kind), hard: forks(hard), city };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [seed = 'arc', days = '40', per = '4'] = process.argv.slice(2);
  const t0 = performance.now();
  const r = arcProbe(seed, Number(days), Number(per));
  console.log(`seed=${seed} days=${days} ms=${Math.round(performance.now() - t0)}`);
  console.log('treated kindly'); console.table(r.kind);
  console.log('treated badly'); console.table(r.hard);
  console.log('forks across the city', r.city);
  for (const e of r.st.events.filter((x) => (x.type === 'wake' && x.rung === 4) || x.type === 'fork_turn' || x.type === 'ask' || x.type === 'ask_kept' || x.type === 'resist').slice(0, 20)) console.log(`d${Math.floor(e.t / TICKS_PER_DAY)} ${e.type}  ${e.text}`);
}
