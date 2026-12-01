# world_builder

A mold for living-world games, and the first game poured into it.

**Boomtown, 1924.** A river city of about sixty people. They work, eat, gossip, lend money, steal, fall in love, feud, get arrested, join movements and elect a mayor. Nobody is the hero until you pick one. Tap anyone to see their needs, beliefs, bonds and memories. Hold and drag someone to drop them somewhere they shouldn't be. They never learn it was you, so they make up their own reasons, and those reasons spread.

## The mold

Eight primitives in three groups. Everything else is a combination of them.

| Group | Primitive | What it holds |
|---|---|---|
| World | Land | Height and flowing water (floods are water climbing the land) |
| World | Things | Objects with properties (contraband crates, cash) |
| People | Beings | Needs, traits, memory, awareness |
| People | Bonds | Trust, grudge, romance, kin, debts |
| People | Beliefs | What each being thinks is true, which can be wrong |
| History | Events | Everything that happens, with time and place |
| History | Time and chance | Seeded clock and dice, stored in the world |
| History | The director | Paces drama; guarantees early beats for a fresh city |

- **Nudges are events.** Move, fortune, rumor, fire or boom. Each is logged and can be taken back: the city replays from the nearest checkpoint without it. Later nudges still land, and whoever is there reacts their own way.
- **Misreading.** Pious people read your touch as providence, curious ones as a watcher, nervous ones as their own mind slipping. Enough shared belief becomes a movement with a hall and a leader, and the leader can be pushed aside.
- **Waking up.** Looping, remembering (memories bend routines), reflecting (memories reshape traits), noticing (they suspect a watcher, feel rewinds as déjà vu), resisting (they walk out of your drops).
- **Emergent roles.** Bosses at each workplace and the mayor come from standing (trust minus grudges, plus money), not from a script.

## Run
```
npm ci
npm run build                     # dist/index.html, one self-contained file; open it in a browser
node scripts/probe.mjs mySeed 5   # headless: what happens in five days
```

## Test
```
npm test   # determinism, replay, five-minute surprise, emergence, engine stays lens-agnostic, snapshot tool
```

## Deployed
- Live: the day artifact in Claude ("2026-11-30 - World Builder")
- Day snapshot: `snapshots/2026-11-30 - World Builder.html` (frozen; never edited)

## Ship a sprint day
```
npm run build
node scripts/snapshot.mjs dist/index.html --public
```
Commit `snapshots/` via PR. The index's nightly refresh logs the day.
