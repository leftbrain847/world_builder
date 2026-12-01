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

