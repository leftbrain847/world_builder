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
- **Waking up.** Looping, remembering (memories bend routines), reflecting (memories reshape traits), noticing (they suspect a watcher, feel rewinds as déjà vu), then a fork decided by rapport with the hand: treat someone well and they become a partner (they ask you for favours, go along with your moves, and your checks on them land more often); treat them badly and they turn wary (they walk out of your drops).
- **Emergent roles.** Bosses at each workplace and the mayor come from standing (trust minus grudges, plus money), not from a script.

## Skills and taking over

- **Eight skills:** Charisma, Kindness, Curiosity, Grit, Cunning, Hustle, Faith, Craft. Everyone starts at 1 to 4 by temperament and gains XP from what they do: talking, lending, grifting, fighting, praying, working.
- **Perk trees:** at levels 3, 6 and 9 each skill branches into two perks. Perks are numeric modifiers on generic keys (trust gain, catch, fight, stoic, wage, campaign...) that the mold reads where outcomes are rolled. The city picks by temperament.
- **Take over:** possess anyone. They stop wandering; you walk them, pick acts (with odds and XP shown) and choose their perks. 1.5× XP under your hand, a streak multiplier for quick acts, goals generated from their situation, and trophies for you. Let go and they keep everything.
- **Pacing contract** (`tests/skills.test.mjs`, `tools/pacing.mjs`): a bot player at 1× must hit a first level-up within 60 s, about a reward a minute, no drought over 4 minutes, and no maxed skill in 10 minutes. The city on autopilot must produce standouts by day 20 without maxing anyone.

## Moments, roads and generations

- **Moments:** while you run someone, a situation lands every minute or so (18 kinds: crate jobs, card games, a rival's shove, the pulpit, a mentor, a secret you hold, your own hand moving by itself...). Options roll against a skill with the odds shown; the right perk adds a sure-thing option.
- **Roads:** five-step ambitions (Mayor, Kingpin, Saint, Prophet, Self-Made) with rewards at each step. About 45% of the city walks one on its own, so you can see who you're racing.
- **Generations:** a game week is a year of age. Couples have children who inherit temperament and a head start in their parents' best skills; people die past a span drawn at birth and leave estates. When the person you run dies, carry on as someone in their family.
- **Saves:** the whole world is saved next to the touch log for instant reloads; `web/save_shape.json` versions it and a test fails if the world's shape changes without a bump (`node tools/save_shape.mjs --write`).

## The household engine

`engine/household/` is a second, smaller-scale engine for dollhouse life sims: one home at a time, minute by minute. It is lens-agnostic like the mold, and uses the mold's seeded rng and its skill XP curve. Boomtown does not use it. It is there for games that vendor it, such as the life sim.

- **What it does:** eight needs with decay by age, trait and activity. Moods come from needs plus moodlets. Free will scores what objects advertise against an urgency curve, distance, traits, boredom and a body-first gate, then picks among the top few with the seeded rng. It also covers the action queue (player orders first), grid A* paths through doors, the failure states (passing out, an accident leaving a puddle, a starving warning), relationship labels and life steps (partner, engaged, married, moving in, a baby), careers and school, bills, life stages with gentle passing, wants and aspirations, and versioned save/load.
- **What the caller supplies (`createWorld({ game, catalog })`):** the interaction table, socials, traits, skills, moodlets, careers, goals, names, the words (`texts`), extra tuning and a few hooks. The full shape is in `engine/household/game.js`. Without a text table every event and label comes back as its key. Games write interactions against `engine/household/kit.js`.
- **Test:** `node --test tests/household.test.mjs` runs it with the toy game in `tests/household_game.mjs`.

## Run
```
npm ci
npm run dev                       # the client at localhost (UI only)
npm run build:demo                # dist/demo/page.html, the whole game in one page
node tools/probe.mjs mySeed 5     # headless: what happens in five days
node tools/pacing.mjs pace 20     # bot player: reward rhythm over 20 minutes
```

## Test
```
npm run typecheck && npm test     # vitest (platform contract) + node --test (the sim)
npm run depth                     # depth score against the app_builder rubric
```
Character inspector (diagnostic, the GitHub Pages testing build only; `npm run build:pages` sets `VITE_INSPECT=1`):
open it with **Inspect** in a person's menu or with `?inspect=1`. One townsperson on a plain stage or in place on the
street: garments on and off, x-ray, skeleton, clips, body poses and the crowd's blends frame by frame, leg readouts
(knee bend, foot yaw, centreline, shoe edges) with flagged frames, and shrink masks on, off or side by side.
`node tools/street/inspect_shots.cjs <out> amos` screenshots it on an iPhone 13.

## Deployed
- Live: the day artifact in Claude ("2026-11-30 - World Builder")
- Day snapshot: `snapshots/2026-11-30 - World Builder.html` (frozen; never edited)

## Ship
On the app_builder platform (`platform/SPEC.md`). Sprint day: `npm run snapshot`, commit `snapshots/` in a PR. Friends link: add the `CLOUDFLARE_API_TOKEN` (and `ALLOWED_EMAILS` if required) repo secrets; the next push to `main` deploys and smoke-tests. Play: tag `v0.1.0`.
