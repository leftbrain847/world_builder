// Headless run: what happens in the first few days of a fresh world?
import { createWorld, step, TICKS_PER_DAY } from '../engine/mold.js';
import { boomtown } from '../lens/boomtown.js';

const seed = process.argv[2] ?? 'probe';
const days = Number(process.argv[3] ?? 3);
const st = createWorld(boomtown, seed);
const t0 = Date.now();
for (let i = 0; i < days * TICKS_PER_DAY; i++) step(st, boomtown);
const ms = Date.now() - t0;
const big = st.events.filter((e) => e.weight >= 2);
const counts = {};
for (const e of st.events) counts[e.type] = (counts[e.type] ?? 0) + 1;
console.log(`seed=${seed} days=${days} beings=${st.beings.length} events=${st.events.length} ms=${ms}`);
console.log(counts);
for (const e of big.slice(0, 40)) console.log(`d${Math.floor(e.t / TICKS_PER_DAY)} ${String(Math.floor((e.t % TICKS_PER_DAY) / 6)).padStart(2, '0')}h w${e.weight}  ${e.text}`);
console.log('awareness', st.beings.reduce((m, b) => ((m[b.awareness] = (m[b.awareness] ?? 0) + 1), m), {}));
console.log('forks', st.beings.reduce((m, b) => (b.fork ? ((m[b.fork] = (m[b.fork] ?? 0) + 1), m) : m), {}), '(no hand here: for partners and wary townsfolk, run tools/arc_probe.mjs)');
console.log('movements', st.movements.map((m) => `${m.name} (${m.members.length})`));
console.log('mayor', st.beings.find((b) => b.id === st.roles.mayor)?.name);
