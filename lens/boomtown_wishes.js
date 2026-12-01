// Wishes: plain English in, ordinary touches out. This is the rules-based reader; the shape it returns
// (an intent list that becomes nudges) is the same schema a language model could fill in later.
// Deterministic: it reads only the words and the current names in the city.

const the = (p) => (/^st\.? /i.test(p.name) ? p.name : `the ${p.name}`);
const norm = (s) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

// place words people might use, mapped to place keys
const PLACE_WORDS = {
  docks: ['docks', 'pier', 'pier nine', 'waterfront'], warehouse: ['warehouse'], railyard: ['rail yard', 'railyard', 'train', 'station', 'trains'],
  ironworks: ['ironworks', 'factory', 'mill', 'foundry'], cityhall: ['city hall', 'town hall'], bank: ['bank'], clarion: ['clarion', 'newspaper', 'paper'],
  precinct: ['precinct', 'police', 'station house'], diner: ['diner', 'lucky star', 'cafe'], jazz: ['blue note', 'jazz club', 'jazz', 'club'],
  backroom: ['back room', 'speakeasy', 'barber'], church: ['church', "st brigid's", 'st brigids', 'chapel'], park: ['park', 'riverside park'],
  market: ['market', 'market hall'],
};

// intent table: first match wins; each turns words into touches the mold already knows
const INTENTS = [
  { id: 'rain', words: ['rain', 'storm', 'flood', 'downpour', 'river rise', 'high water'], readAs: () => 'Heavy rain upriver: the water rises', steps: () => [{ type: 'drama', drama: 'flood' }] },
  { id: 'stranger', words: ['stranger', 'newcomer', 'someone new', 'new arrival', 'visitor', 'arrives', 'comes to town'], readAs: () => 'A stranger steps off the train', steps: () => [{ type: 'drama', drama: 'stranger' }] },
  { id: 'jobs', words: ['jobs', 'hiring', 'work for', 'employment'], readAs: () => 'The rail yard starts hiring', steps: () => [{ type: 'drama', drama: 'hiring' }] },
  { id: 'party', words: ['party', 'festival', 'dance', 'celebration', 'fair', 'gathering', 'everyone together', 'bring everyone'], needs: 'place?', readAs: (a) => `A crowd gathers at ${the(a.place)}`, steps: (a, st) => [{ type: 'gather', place: a.place.id, beings: crowd(st, a.place, 14) }] },
  { id: 'fire', words: ['burn', 'fire', 'blaze', 'set alight'], needs: 'place', readAs: (a) => `Fire at ${the(a.place)}`, steps: (a) => [{ type: 'luck', place: a.place.id, kind: 'fire' }] },
  { id: 'boom', words: ['boom', 'prosper', 'business is good', 'orders', 'thrive', 'success to'], needs: 'place', readAs: (a) => `Orders pour into ${the(a.place)}`, steps: (a) => [{ type: 'luck', place: a.place.id, kind: 'boom' }] },
  { id: 'meet', words: ['meet', 'friends', 'introduce', 'get along', 'make up', 'reconcile', 'together', 'fall in love', 'in love', 'romance'], needs: 'two people', readAs: (a) => `${a.people[1].name} finds themselves wherever ${a.people[0].name} is`, steps: (a) => [{ type: 'move', being: a.people[1].id, place: a.people[0].at ?? a.people[0].home }] },
  { id: 'rich', words: ['rich', 'money', 'windfall', 'fortune', 'cash', 'lucky'], needs: 'person', readAs: (a) => `${a.people[0].name} finds money they can't explain`, steps: (a) => [{ type: 'fortune', being: a.people[0].id, amount: 40 }] },
  { id: 'poor', words: ['poor', 'broke', 'lose money', 'loses money', 'unlucky'], needs: 'person', readAs: (a) => `${a.people[0].name}'s money goes missing`, steps: (a) => [{ type: 'fortune', being: a.people[0].id, amount: -25 }] },
  { id: 'praise', words: ['respected', 'admired', 'trusted', 'liked', 'good name', 'popular', 'hero'], needs: 'person', readAs: (a) => `People start speaking well of ${a.people[0].name}`, steps: (a) => [{ type: 'rumor', being: a.people[0].id, claim: 'good' }] },
  { id: 'doubt', words: ['distrust', 'suspicious of', 'doubt', "can't be trusted", 'cant be trusted', 'bad name', 'unpopular'], needs: 'person', readAs: (a) => `Doubts start following ${a.people[0].name}`, steps: (a) => [{ type: 'rumor', being: a.people[0].id, claim: 'bad' }] },
  { id: 'wake', words: ['wake', 'notice', 'aware', 'see me', 'know i', 'realize', 'realise', 'look up'], needs: 'person', readAs: (a) => `Something in ${a.people[0].name} turns toward the sky`, steps: (a) => [{ type: 'stir', being: a.people[0].id, amount: 1.5 }] },
  { id: 'send', words: ['send', 'go to', 'take', 'move', 'put', 'drop'], needs: 'person+place', readAs: (a) => `${a.people[0].name} ends up at ${the(a.place)}`, steps: (a) => [{ type: 'move', being: a.people[0].id, place: a.place.id }] },
];

export const WISH_EXAMPLES = ['Make it rain', 'Throw a party at the park', 'A stranger comes to town', 'Jobs at the rail yard'];

// examples that use real people in this city, so tapping one always works
export function wishExamples(st) {
  const firsts = st.beings.filter((b) => !b.gone && b.age >= 16).map((b) => b.name.split(' ')[0]);
  const uniq = [...new Set(firsts)].filter((n) => firsts.filter((x) => x === n).length === 1).slice(0, 2);
  const people = uniq.length === 2 ? [`Make ${uniq[0]} and ${uniq[1]} meet`, `Make ${uniq[0]} notice me`] : [];
  return [WISH_EXAMPLES[0], WISH_EXAMPLES[1], ...people, WISH_EXAMPLES[2]];
}

// people the wish names: full name first, then a first or last name if it picks one living person
export function findPeople(st, text) {
  const t = ` ${norm(text)} `;
  const alive = st.beings.filter((b) => !b.gone);
  const hits = [];
  for (const b of alive) {
    const n = norm(b.name);
    const i = t.indexOf(` ${n} `);
    if (i >= 0) hits.push({ b, i, full: true });
  }
  for (const part of [0, 1]) {
    const byPart = new Map();
    for (const b of alive) { const w = norm(b.name).split(' ')[part]; if (w) byPart.set(w, [...(byPart.get(w) ?? []), b]); }
    for (const [w, list] of byPart) {
      if (list.length !== 1) continue;
      const i = t.indexOf(` ${w} `);
      if (i >= 0 && !hits.some((h) => h.b === list[0])) hits.push({ b: list[0], i, full: false });
    }
  }
  return hits.sort((x, y) => x.i - y.i).map((h) => h.b);
}

export function findPlace(st, text) {
  const t = ` ${norm(text)} `;
  let best = null;
  for (const [key, words] of Object.entries(PLACE_WORDS)) for (const w of words) {
    const i = t.indexOf(` ${w} `);
    if (i >= 0 && (!best || w.length > best.len)) best = { key, len: w.length };
  }
  return best ? st.places.find((p) => p.key === best.key) ?? null : null;
}

function crowd(st, place, n) {
  // the most sociable people not already there, by warmth, then by id: deterministic
  return st.beings.filter((b) => !b.gone && b.at !== place.id && b.jailedUntil <= st.tick && b.age >= 5)
    .sort((x, y) => y.traits.warmth - x.traits.warmth || x.id - y.id).slice(0, n).map((b) => b.id);
}

// The reader. Returns { ok: true, intent, readAs, steps } or { ok: false, why, suggestions }.
export function readWish(st, text) {
  const t = ` ${norm(text)} `;
  if (t.trim().length < 3) return { ok: false, why: 'Say a little more.', suggestions: wishExamples(st) };
  const people = findPeople(st, text);
  const place = findPlace(st, text);
  for (const it of INTENTS) {
    if (!it.words.some((w) => t.includes(` ${w} `) || t.includes(` ${w}`))) continue;
    const need = it.needs ?? '';
    if (need === 'place' && !place) return { ok: false, why: `Where? Name a place (the park, the docks, the diner...).`, suggestions: [] };
    if (need === 'person' && !people.length) return { ok: false, why: 'Who? Use a name from the People tab.', suggestions: [] };
    if (need === 'two people' && people.length < 2) return { ok: false, why: 'Name two people.', suggestions: [] };
    if (need === 'person+place' && (!people.length || !place)) return { ok: false, why: 'Name a person and a place.', suggestions: [] };
    const args = { people, place: place ?? (need === 'place?' ? st.places.find((p) => p.key === 'park') : null) };
    return { ok: true, intent: it.id, readAs: it.readAs(args), steps: it.steps(args, st) };
  }
  return { ok: false, why: "The city doesn't know how to make that happen yet.", suggestions: wishExamples(st) };
}
