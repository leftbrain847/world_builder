export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const relKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
export const round = (v, p = 100) => Math.round(v * p) / p;
export const sum = (arr) => arr.reduce((s, v) => s + v, 0);
