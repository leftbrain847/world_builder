// Who plays whom in the drop-in street: a stable pick of townsperson model from a being's first name, age and id.
// Pure, no DOM, no three.js, so it can be tested in node.

export const FEMALE = new Set(['Agnes', 'Alma', 'Anna', 'Bea', 'Bessie', 'Carmela', 'Clara', 'Cora', 'Dolores', 'Edna', 'Esther', 'Fannie', 'Frances', 'Hattie', 'Hazel', 'Ida', 'Irene', 'Josephine',
  'Lillian', 'Mabel', 'Mae', 'Maude', 'Minnie', 'Myrtle', 'Nell', 'Nora', 'Opal', 'Pearl', 'Rosa', 'Ruby', 'Sadie', 'Stella', 'Thelma', 'Vera', 'Viola', 'Willa', 'Zelda']);
export const LOOKS = {
  f: { young: ['daisy', 'hattie', 'lin', 'clara'], mid: ['mae', 'edith', 'ruth'], old: ['ruth', 'edith'] },
  m: { young: ['jake', 'clerk', 'dandy', 'walter', 'amos'], mid: ['banker', 'broker', 'henry', 'otis'], old: ['gus', 'silas'] },
};

/** Which townsperson model plays this being: a stable pick from their first name, age and id. */
export function lookFor(being, available) {
  const sex = FEMALE.has(String(being.name || '').split(' ')[0]) ? 'f' : 'm';
  const age = being.age < 32 ? 'young' : being.age < 55 ? 'mid' : 'old';
  const pool = LOOKS[sex][age].filter((m) => available.includes(m));
  return pool.length ? pool[(being.id ?? 0) % pool.length] : available[0];
}


// Hired hands: traffic's drivers are nobody in the sim, so each vehicle gets a stable stand-in from the cast, drawn as a
// real rigged townsperson (town.js createCrowd, through its rig pool). Ids sit far above any being's, so they never clash.
export const HIRED = {
  idBase: 1_000_000, // a driver's crowd id = idBase + a number from the vehicle's id (a number, as the crowd's outfits and rhythms want)
  looks: ['jake', 'clerk', 'walter', 'amos', 'henry', 'otis', 'gus'], // working men of every age; a model not shipped is skipped
  ages: [28, 30, 26, 34, 44, 50, 62], // with looks: the age each is drawn at (it only picks the height scale and nothing else)
};

/** A stable number from a vehicle's id (town_traffic ids are strings like 'v3'): FNV-1a over its text, 0..2^20. */
export function vehicleNumber(vid) {
  let h = 0x811c9dc5; for (const ch of String(vid)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 1048576;
}

/** The hired driver of vehicle vid: { id (a number), name, age, look (a shipped model) }. Same vid, same driver. */
export function driverFor(vid, available, H = HIRED) {
  const pool = H.looks.map((m, i) => [m, H.ages[i]]).filter(([m]) => available.includes(m)), n = vehicleNumber(vid);
  const [look, age] = pool.length ? pool[(Math.imul(n + 1, 2654435761) >>> 0) % pool.length] : [available[0], 40];
  return { id: H.idBase + n, name: 'Hired driver', age, look, hired: true };
}
