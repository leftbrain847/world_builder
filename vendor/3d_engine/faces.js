// Faces: a deterministic, plausible, unique face per seed, as a character spec (character_controls.js), so the same
// sliders a designer uses can tweak it. Pure: no three.js, no DOM, no clock, no Math.random; only + - * / and
// comparisons in the draws (no Math.sin/log/pow), so a seed gives the same face in every JavaScript engine.
//
//   const face = faceSpec(seed, { age: 27, build: 'lineman' });   // { kind: 'character', id, version, seed, values, colors, choices }
//   faceKey(face)                 // a short stable hash: cache key for portraits (with FACES.version)
//   faceDistance(a, b)            // how different two faces look (0 = same), for the uniqueness test
//
// How a face is drawn (FACES holds every number):
//   1. an ancestry profile from the league's mix (sometimes a blend of two): the head's blend of MakeHuman's three
//      ethnic face targets, a melanin and undertone range, hair texture, hair and eye colour odds, freckle odds;
//   2. skin from melanin and undertone on a measured-looking ramp (very fair to very deep, cool pink to warm olive);
//   3. shape: a few shared factors (robust, long, full, delicate) drive groups of sliders together, then every face
//      slider gets its own noise; build (a lineman's fuller face) and age (deeper lines, bags) move them too;
//   4. hair and facial hair styles from odds that follow hair texture and age (a receding hairline at 30+ means a
//      short cut or a shaved head more often), brows from hair colour, eyes from the profile's odds;
//   5. marks: freckles (fair skin, red hair), blemishes, moles, now and then a scar; the shader places them from the seed.
import { CHARACTER_CONTROLS } from './character_controls.js';

export const FACES = {
  /** Bump when a draw changes: every cached portrait keys on it. */
  version: 2,
  /** Ages a face spans when none is given (a pro roster): 21 + a skewed draw. */
  age: { min: 21, max: 38 },
  /**
   * Broad ancestry profiles. face: weights on the face blends (macro/face-*); melanin/undertone: [mean, spread] (0..1
   * and -1 cool .. 1 warm); hair: texture odds; hairColor / eyes: odds by name (FACES.hairColors, FACES.irises);
   * freckles: the odds of any; beard: how full facial hair grows (0..1).
   */
  profiles: {
    west_african: { face: { african: 0.85 }, melanin: [0.76, 0.12], undertone: [0.15, 0.35], hair: { coily: 0.96, curly: 0.04 }, hairColor: { black: 0.82, dark_brown: 0.18 }, eyes: { dark_brown: 0.86, brown: 0.14 }, freckles: 0.02, beard: 0.75 },
    east_african: { face: { african: 0.55, european: 0.15 }, melanin: [0.72, 0.1], undertone: [0.25, 0.3], hair: { coily: 0.8, curly: 0.2 }, hairColor: { black: 0.85, dark_brown: 0.15 }, eyes: { dark_brown: 0.85, brown: 0.15 }, freckles: 0.01, beard: 0.6 },
    european: { face: { european: 0.8 }, melanin: [0.16, 0.1], undertone: [0.0, 0.45], hair: { straight: 0.45, wavy: 0.4, curly: 0.15 }, hairColor: { black: 0.06, dark_brown: 0.36, brown: 0.27, light_brown: 0.13, blond: 0.12, red: 0.06 }, eyes: { brown: 0.28, hazel: 0.18, green: 0.1, blue: 0.34, grey: 0.1 }, freckles: 0.3, beard: 0.95 },
    mediterranean: { face: { european: 0.65, african: 0.05 }, melanin: [0.33, 0.1], undertone: [0.45, 0.3], hair: { straight: 0.3, wavy: 0.5, curly: 0.2 }, hairColor: { black: 0.4, dark_brown: 0.5, brown: 0.1 }, eyes: { dark_brown: 0.35, brown: 0.35, hazel: 0.2, green: 0.07, blue: 0.03 }, freckles: 0.08, beard: 1 },
    latino: { face: { european: 0.4, asian: 0.2, african: 0.1 }, melanin: [0.42, 0.13], undertone: [0.4, 0.3], hair: { straight: 0.45, wavy: 0.4, curly: 0.15 }, hairColor: { black: 0.55, dark_brown: 0.42, brown: 0.03 }, eyes: { dark_brown: 0.6, brown: 0.3, hazel: 0.1 }, freckles: 0.05, beard: 0.7 },
    pacific: { face: { asian: 0.35, african: 0.25, european: 0.05 }, melanin: [0.55, 0.1], undertone: [0.45, 0.25], hair: { wavy: 0.35, curly: 0.55, straight: 0.1 }, hairColor: { black: 0.8, dark_brown: 0.2 }, eyes: { dark_brown: 0.85, brown: 0.15 }, freckles: 0.02, beard: 0.6 },
    east_asian: { face: { asian: 0.85 }, melanin: [0.28, 0.08], undertone: [0.35, 0.3], hair: { straight: 0.85, wavy: 0.15 }, hairColor: { black: 0.85, dark_brown: 0.15 }, eyes: { dark_brown: 0.9, brown: 0.1 }, freckles: 0.03, beard: 0.35 },
    south_asian: { face: { european: 0.45, asian: 0.1, african: 0.1 }, melanin: [0.55, 0.12], undertone: [0.45, 0.25], hair: { straight: 0.35, wavy: 0.5, curly: 0.15 }, hairColor: { black: 0.75, dark_brown: 0.25 }, eyes: { dark_brown: 0.75, brown: 0.2, hazel: 0.05 }, freckles: 0.02, beard: 0.95 },
  },
  /** A pro league's mix of profiles (weights), and how often a face blends two of them. */
  mix: { west_african: 0.5, east_african: 0.03, european: 0.26, mediterranean: 0.05, latino: 0.06, pacific: 0.05, east_asian: 0.02, south_asian: 0.03 },
  blendOdds: 0.16,
  /** Skin ramp: melanin 0..1 (sRGB anchors, evenly spaced), then the undertone moves it toward pink (cool) or olive gold (warm). */
  skin: {
    ramp: ['#ddaa8c', '#d6a080', '#d09875', '#cb926d', '#c0845d', '#a96d47', '#8f5836', '#73442a', '#5b3420', '#45271a', '#342017'],
    cool: [0.03, -0.01, 0.01], warm: [0.012, 0.008, -0.025],
    /** How much of a step either way the undertone makes at its ends, per melanin (less on deep skin). */
    undertone: 1.0,
  },
  hairColors: {
    black: '#1b1512', dark_brown: '#2b1e16', brown: '#4a3222', light_brown: '#76553a', blond: '#b08f5e', red: '#8a3e1f',
  },
  /** Grey: the share of grey hairs rises from `start` years by `perYear`, with a personal spread. */
  grey: { start: 30, perYear: 0.025, spread: 0.12, color: '#b9b4ad' },
  irises: {
    dark_brown: '#2c1a0e', brown: '#4d2f17', hazel: '#6b5a2c', green: '#4f6a3b', blue: '#4f6f8f', grey: '#6f7a80',
  },
  /** Hair styles by texture (odds), what each is: `len` top length (m), `side` (sides as a share of the top), `fade`,
   * `paint` (painted on the scalp, no shell), `locs`. faces' renderer (src/face_render.js) reads the same table. */
  hairStyles: {
    shaved: { paint: true, len: 0.0008 }, buzz: { paint: true, len: 0.003 }, waves: { paint: true, len: 0.005, waves: true },
    crew: { len: 0.012, side: 0.45, fade: 0.4 }, fade: { len: 0.014, side: 0.15, fade: 1 }, caesar: { len: 0.008, side: 0.6, fade: 0.5 },
    textured: { len: 0.03, side: 0.35, fade: 0.6, fringe: 0.5 }, side_part: { len: 0.035, side: 0.4, fade: 0.3, part: 1 },
    slick: { len: 0.025, side: 0.5, fade: 0.2, back: 1 }, curly_top: { len: 0.04, side: 0.25, fade: 0.8, curl: 1 },
    afro_short: { len: 0.03, side: 0.8, curl: 1 }, afro: { len: 0.06, side: 0.85, curl: 1 }, high_top: { len: 0.07, side: 0.1, fade: 1, flat: 1, curl: 1 },
    twists: { len: 0.045, side: 0.6, fade: 0.6, twists: 1 }, cornrows: { paint: true, len: 0.004, rows: true },
    locs: { len: 0.012, side: 0.9, locs: 1 }, long: { len: 0.03, side: 0.9, long: 1 }, bun: { len: 0.02, side: 0.9, bun: 1, back: 1 },
  },
  hairOdds: {
    coily: { shaved: 0.1, buzz: 0.12, waves: 0.12, fade: 0.14, caesar: 0.06, afro_short: 0.08, afro: 0.03, high_top: 0.03, twists: 0.1, cornrows: 0.05, locs: 0.17 },
    curly: { shaved: 0.06, buzz: 0.12, crew: 0.12, fade: 0.14, curly_top: 0.2, afro_short: 0.1, locs: 0.08, long: 0.08, bun: 0.1 },
    wavy: { shaved: 0.05, buzz: 0.12, crew: 0.2, fade: 0.12, textured: 0.17, side_part: 0.1, slick: 0.08, long: 0.1, bun: 0.06 },
    straight: { shaved: 0.05, buzz: 0.12, crew: 0.22, fade: 0.12, textured: 0.2, side_part: 0.14, slick: 0.08, long: 0.04, bun: 0.03 },
  },
  /** Facial hair styles, and how often each is worn (fuller styles need a fuller-growing profile: `beard`). */
  beardStyles: {
    clean: { area: 0 }, stubble: { area: 1, stubble: 1 }, mustache: { area: 0.2, lip: 1 }, goatee: { area: 0.35, chin: 1, lip: 1 },
    chin_strap: { area: 0.6, jaw: 1 }, circle: { area: 0.45, chin: 1, lip: 1, cheek: 0.3 }, short: { area: 1, len: 0.006 }, full: { area: 1, len: 0.016 },
  },
  beardOdds: { clean: 0.28, stubble: 0.26, mustache: 0.04, goatee: 0.1, chin_strap: 0.05, circle: 0.08, short: 0.12, full: 0.07 },
  /** Shape: shared factors (sd 1) and the sliders each moves (loading per unit), then each slider's own spread. */
  factors: {
    robust: { jaw_width: 0.35, chin_width: 0.3, brow_ridge: 0.35, cheekbones: 0.2, nose_width: 0.2, chin_prominence: 0.2, head_square: 0.25, neck_girth: 0.25, head_width: 0.15 },
    long: { head_height: 0.3, head_rect: 0.3, jaw_drop: 0.25, chin_length: 0.25, nose_length: 0.25, forehead_height: 0.2, head_width: -0.15 },
    full: { head_fat: 0.25, cheek_fullness: 0.25, double_chin: 0.12, cheek_hollow: 0.2, cheekbones: -0.15 },
    fine: { nose_width: -0.25, nose_bridge: -0.2, lower_lip: -0.15, upper_lip: -0.15, eye_size: 0.15, jaw_width: -0.2 },
  },
  /** Each slider's own spread (slider units, a soft normal) and a shift; sliders not listed stay at 0. */
  spread: {
    head_width: 0.35, head_height: 0.3, head_depth: 0.3, head_back: 0.35, head_fat: 0.3, head_round: [0.2, 0.15], head_square: [0.25, 0.25], head_oval: [0.2, 0.15],
    head_triangle: [0.12, 0.05], head_inv_triangle: [0.12, 0.05], head_diamond: [0.15, 0.08], head_rect: [0.2, 0.1],
    forehead_height: 0.35, forehead_slope: 0.35, forehead_bulge: 0.3, temples: 0.3,
    brow_ridge: [0.35, 0.25], brow_height: 0.3, brow_angle: 0.35, cheekbones: 0.4, cheek_fullness: 0.35, cheek_hollow: 0.3, cheek_height: 0.3,
    jaw_width: [0.4, 0.2], jaw_drop: 0.3, chin_width: 0.35, chin_length: 0.35, chin_prominence: [0.35, 0.15], underbite: 0.2, chin_cleft: [0.25, 0.1], chin_pointed: [0.12, 0.03],
    asym_jaw: 0.25, asym_cheek: 0.25,
    eye_size: 0.3, eye_spacing: 0.35, eye_height: 0.3, eye_tilt: 0.35, eye_depth: 0.3, eye_open: [0.25, -0.3], eye_open_lower: 0.25, eyelid_fold: 0.35, eyelid_curve: 0.3,
    eye_corner_out: 0.3, eye_corner_in: 0.25, epicanthus: 0.2, eye_bags: [0.2, 0.05], asym_eyes: 0.2,
    nose_length: 0.35, nose_width: 0.4, nose_depth: 0.35, nose_height: 0.25, nose_forward: 0.3, nose_bridge: 0.4, nose_mid: 0.3, nose_base: 0.35,
    nose_hump: [0.35, 0.05], nose_greek: 0.3, nose_curve: 0.3, nose_tip: 0.35, nose_tip_width: 0.35, nostrils: 0.35, nostril_angle: 0.3, nose_flare: 0.35,
    septum: 0.25, nose_volume: 0.35, nose_base_height: 0.25, asym_nose: 0.35,
    mouth_width: 0.35, mouth_height: 0.25, mouth_depth: 0.25, mouth_up: 0.25, mouth_forward: 0.25, upper_lip: 0.4, lower_lip: 0.4, upper_lip_height: 0.3, lower_lip_height: 0.3,
    upper_lip_width: 0.3, lower_lip_width: 0.3, mouth_corners: [0.3, -0.1], cupids_bow: 0.35, philtrum: 0.3, dimples: [0.2, 0.05], laugh_lines: [0.2, 0.05], lip_middle: 0.25, asym_mouth: 0.2,
    ear_size: 0.3, ear_height_scale: 0.25, ear_depth: 0.25, ear_out: [0.4, 0.1], ear_angle: 0.3, ear_lobe: 0.35, ear_wing: 0.3, ear_up: 0.2, ear_back: 0.2, asym_ears: 0.2,
    double_chin: [0.15, 0], neck_girth: 0,
  },
  /** How a profile's face blend pulls the sliders on top of the morph blend (what MakeHuman's targets leave out). */
  traits: {
    african: { nose_width: 0.35, nostrils: 0.3, nose_flare: 0.25, upper_lip: 0.4, lower_lip: 0.45, nose_bridge: -0.2, nose_depth: -0.15, eye_size: 0.05 },
    asian: { epicanthus: 0.4, eyelid_fold: -0.35, nose_bridge: -0.3, cheekbones: 0.25, head_width: 0.15, eye_open: -0.2 },
    european: { nose_bridge: 0.25, nose_depth: 0.2, upper_lip: -0.15, lower_lip: -0.1, brow_ridge: 0.15, eye_depth: 0.15 },
  },
  /** Build: how a body type fills the face out (full factor shift) and thickens the neck. */
  builds: { lineman: { full: 0.3, robust: 0.85 }, big: { full: 0.15, robust: 0.6 }, back: { full: 0.1, robust: 0.3 }, skill: { full: -0.45, robust: -0.1 }, qb: { full: -0.15, robust: 0.1 }, kicker: { full: -0.25, robust: -0.3 }, official: { full: 0.6, robust: 0 } },
  /** Ranges [min, max] (slider units) after build and noise: heavy players look strong, not swollen or boxy, no brow ridge forms a shelf, no cheek caves in. */
  shapeCap: { head_fat: [-0.5, 0.45], cheek_fullness: [-0.45, 0.5], double_chin: [-0.4, 0.22], brow_ridge: [-1, 0.55], head_square: [-1, 0.5], chin_length: [-0.4, 1], cheek_hollow: [-1, 0.5] },
  /** Age (per year past 25, then clamped): sliders it moves. */
  aging: { per: { head_age: 0.04, eye_bags: 0.035, laugh_lines: 0.03, cheek_hollow: 0.015, under_eye: 0.02 }, max: 13 },
  /** No shape slider goes past this (MakeHuman's human range is about ±1). */
  shapeLimit: 1.5,
  /** Marks: odds and sizes. */
  marks: { blemishOdds: 0.55, blemishMax: 0.45, scarOdds: 0.18, scarMax: 0.9, freckleMax: 0.8 },
  /** Uniqueness: faceDistance weights per part (each part is scaled to about 1 for a typical pair). */
  distance: { shape: 1, skin: 1.2, hair: 1, beard: 0.6, eyes: 0.3, marks: 0.2 },
};

// ---- seeded draws (FNV-1a + mulberry32; integer ops only) ----------------------------------------------------------
/** A 32-bit seed from a number or a string. */
export function faceSeed(x) {
  if (typeof x === 'number' && Number.isFinite(x)) return x >>> 0;
  let h = 0x811c9dc5; const s = String(x);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
export function faceRng(seed) {
  let a = faceSeed(seed) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A soft normal (sum of four uniforms, sd 1), clamped to ±3 by construction (about ±3.46). */
const normal = (r) => (r() + r() + r() + r() - 2) * 1.7320508;
const pick = (r, odds) => {
  const e = Object.entries(odds).filter(([, w]) => w > 0); let t = r() * e.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of e) { t -= w; if (t < 0) return k; }
  return e[e.length - 1][0];
};
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const round = (v, s = 0.01) => Math.round(v / s) * s;

// ---- colours --------------------------------------------------------------------------------------------------------
const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const rgbHex = (c) => `#${c.map((x) => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0')).join('')}`;
const mixRgb = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

/** Skin colour (#hex) for melanin 0..1 and undertone -1 (cool, pink) .. 1 (warm, olive gold). */
export function skinTone(melanin, undertone = 0, S = FACES.skin) {
  const m = clamp(melanin, 0, 1) * (S.ramp.length - 1), i = Math.min(S.ramp.length - 2, Math.floor(m));
  const c = mixRgb(hexRgb(S.ramp[i]), hexRgb(S.ramp[i + 1]), m - i);
  const u = clamp(undertone, -1, 1) * S.undertone * (1 - 0.6 * clamp(melanin, 0, 1)), d = u < 0 ? S.cool : S.warm, k = u < 0 ? -u : u;
  return rgbHex(c.map((x, j) => x + d[j] * k * (0.5 + x)));
}

function jitter(hex, r, amount) {
  const c = hexRgb(hex), l = (r() - 0.5) * amount, w = (r() - 0.5) * amount * 0.5;
  return rgbHex([c[0] * (1 + l + w), c[1] * (1 + l), c[2] * (1 + l - w)]);
}

// ---- the face -------------------------------------------------------------------------------------------------------
const CONTROL = new Map(CHARACTER_CONTROLS.map((c) => [c.id, c]));
const BLEND = { african: 'face_african', asian: 'face_asian', european: 'face_european' };

/** The profile mix a face is drawn from: one profile, or two blended. -> { weights: { profile: share } }. */
function drawAncestry(r, F) {
  const a = pick(r, F.mix);
  if (r() >= F.blendOdds) return { [a]: 1 };
  let b = pick(r, F.mix); if (b === a) b = pick(r, F.mix);
  if (b === a) return { [a]: 1 };
  const t = 0.3 + 0.4 * r(); return { [a]: 1 - t, [b]: t };
}
/** Weighted mean of a profile field over an ancestry ({ profile: share }). */
const mean = (anc, F, get) => Object.entries(anc).reduce((s, [p, w]) => s + w * get(F.profiles[p]), 0);
/** Odds merged over an ancestry. */
const odds = (anc, F, key) => {
  const o = {}; for (const [p, w] of Object.entries(anc)) for (const [k, v] of Object.entries(F.profiles[p][key] || {})) o[k] = (o[k] || 0) + w * v;
  return o;
};

/**
 * A face for a seed, as a character spec. o: { age (years; default drawn), build (a body type: lineman, big, back,
 * skill, qb, kicker, official), profile (force one ancestry profile), config (FACES by default) }.
 */
export function faceSpec(seed, o = {}) {
  const F = o.config || FACES, r = faceRng(seed), values = {}, colors = {}, choices = {};
  const set = (id, v) => { const c = CONTROL.get(id); values[id] = round(c ? clamp(v, c.min, c.max) : v, c?.step || 0.01); };
  // draw order is fixed: never insert a draw before an existing one without bumping FACES.version
  const anc = o.profile ? { [o.profile]: 1 } : drawAncestry(r, F);
  const ageDraw = F.age.min + (F.age.max - F.age.min) * r() * r(); // skewed young: mean about min + a quarter of the span
  const age = o.age ?? clamp(round(ageDraw, 1), F.age.min, F.age.max);
  // skin
  const melanin = clamp(mean(anc, F, (p) => p.melanin[0]) + normal(r) * mean(anc, F, (p) => p.melanin[1]) * 0.8, 0, 1);
  const undertone = clamp(mean(anc, F, (p) => p.undertone[0]) + normal(r) * mean(anc, F, (p) => p.undertone[1]) * 0.8, -1, 1);
  colors.skin = skinTone(melanin, undertone, F.skin);
  // shape: face blends, factors, own noise, traits
  const blend = { african: 0, asian: 0, european: 0 };
  for (const [p, w] of Object.entries(anc)) for (const [k, v] of Object.entries(F.profiles[p].face)) blend[k] += w * v;
  const fac = {}; for (const k of Object.keys(F.factors)) fac[k] = normal(r) * 0.8;
  const b = F.builds[o.build] || {}; for (const [k, v] of Object.entries(b)) fac[k] = (fac[k] || 0) + v;
  const shape = {};
  for (const [id, sp] of Object.entries(F.spread)) {
    const [sd, shift] = Array.isArray(sp) ? sp : [sp, 0], c = CONTROL.get(id);
    let v = shift + normal(r) * sd;
    if (c && c.min >= 0) v = Math.abs(v); // one-sided shapes: a little or none
    shape[id] = v;
  }
  for (const [f, load] of Object.entries(F.factors)) for (const [id, k] of Object.entries(load)) shape[id] = (shape[id] || 0) + fac[f] * k;
  for (const [k, w] of Object.entries(blend)) for (const [id, t] of Object.entries(F.traits[k] || {})) shape[id] = (shape[id] || 0) + w * t;
  for (const [k, w] of Object.entries(blend)) shape[BLEND[k]] = (shape[BLEND[k]] || 0) + w * (0.85 + 0.3 * r());
  const yrs = clamp(age - 25, 0, F.aging.max);
  for (const [id, k] of Object.entries(F.aging.per)) shape[id] = (shape[id] || 0) + yrs * k;
  for (const [id, [lo, hi]] of Object.entries(F.shapeCap || {})) if (shape[id] != null) shape[id] = clamp(shape[id], lo, hi);
  for (const [id, v] of Object.entries(shape)) if (CONTROL.get(id)?.kind === 'morph') set(id, clamp(v, -F.shapeLimit, F.shapeLimit));
  // hair: texture, colour, grey, style, hairline
  const texture = pick(r, odds(anc, F, 'hair'));
  const hairName = pick(r, odds(anc, F, 'hairColor'));
  const hair = jitter(F.hairColors[hairName], r, 0.18);
  const grey = clamp((age - F.grey.start) * F.grey.perYear + (r() - 0.5) * F.grey.spread, 0, 1);
  const recede = clamp((age - 24) * 0.03 * r() + (r() < 0.12 ? 0.25 * r() : 0), 0, 0.8);
  const hodds = { ...F.hairOdds[texture] };
  if (recede > 0.3) { hodds.shaved = (hodds.shaved || 0) + recede; hodds.buzz = (hodds.buzz || 0) + recede * 0.5; }
  const style = pick(r, hodds);
  choices.hair = style;
  colors.hair_color = hair;
  set('hair_grey', grey);
  set('hairline', recede);
  set('hair_curl', { straight: 0, wavy: 0.35, curly: 0.7, coily: 1 }[texture]);
  set('hair_wave', { straight: 0.1, wavy: 0.7, curly: 0.4, coily: 0 }[texture] * (0.6 + 0.4 * r()));
  set('hair_length', 0.75 + 0.5 * r());
  set('hair_volume', 0.02 * normal(r) * 0.5);
  set('hair_part', (r() < 0.5 ? -1 : 1) * (0.4 + 0.5 * r()));
  set('hair_fade', clamp((F.hairStyles[style]?.fade ?? 0) * (0.6 + 0.5 * r()), 0, 1));
  // brows follow the hair (a touch darker; fair hair gives lighter brows), shape from the seed
  colors.brow_color = jitter(hairName === 'blond' ? F.hairColors.light_brown : hair, r, 0.12);
  choices.brows = 'natural';
  set('brow_thick', 0.6 + 0.45 * r() + blend.african * 0.08 + blend.european * 0.02 - blend.asian * 0.1);
  set('brow_arch', normal(r) * 0.4 + 0.15);
  set('brow_length', 0.9 + 0.25 * r());
  // facial hair
  const grow = mean(anc, F, (p) => p.beard) * (0.7 + 0.3 * r()) * (age < 23 ? 0.8 : 1);
  const bodds = { ...F.beardOdds }; for (const k of ['short', 'full', 'circle', 'chin_strap']) bodds[k] *= grow;
  choices.beard = pick(r, bodds);
  set('beard_density', clamp(grow * (0.75 + 0.35 * r()), 0.15, 1));
  set('beard_length', 0.2 + 0.8 * r());
  set('stubble', clamp(choices.beard === 'clean' ? r() * 0.25 : 0.25 + 0.5 * r(), 0, 1) * clamp(grow + 0.2, 0, 1));
  // eyes and lips
  colors.iris = jitter(F.irises[pick(r, odds(anc, F, 'eyes'))], r, 0.2);
  set('iris_size', 1 + normal(r) * 0.04);
  set('lips_mix', 0.35 + 0.3 * r());
  colors.lips = skinTone(clamp(melanin + 0.12, 0, 1), -0.6, F.skin);
  // marks
  const fr = mean(anc, F, (p) => p.freckles) * (hairName === 'red' ? 2.5 : 1) * (melanin < 0.3 ? 1 : 0.3);
  set('freckles', r() < fr ? F.marks.freckleMax * (0.2 + 0.8 * r()) : 0);
  set('blemishes', r() < F.marks.blemishOdds ? F.marks.blemishMax * r() : 0);
  set('scars', r() < F.marks.scarOdds ? F.marks.scarMax * (0.3 + 0.7 * r()) : 0);
  set('under_eye', clamp(0.15 + 0.25 * r() + yrs * F.aging.per.under_eye + melanin * 0.15, 0, 1));
  set('age_spots', clamp((age - 30) * 0.03 * r(), 0, 0.4));
  set('skin_shine', 0.35 + 0.35 * r());
  const id = `face-${faceSeed(seed).toString(36)}`;
  return { kind: 'character', id, version: F.version, seed: faceSeed(seed), age, ancestry: anc, values, colors, choices };
}

/** A short stable hash of a face (its values, colours and choices) for cache keys. */
export function faceKey(spec) {
  const parts = [];
  for (const bag of ['values', 'colors', 'choices']) for (const k of Object.keys(spec?.[bag] || {}).sort()) parts.push(`${k}=${spec[bag][k]}`);
  return `v${spec?.version ?? FACES.version}-${faceSeed(`${spec?.seed ?? ''}|${parts.join(';')}`).toString(36)}`;
}

// ---- difference between faces ---------------------------------------------------------------------------------------
const lin = (hex) => hexRgb(hex);
/** A face's features for comparison: { shape: number[], skin: [r,g,b], hair: [...], beard: [...], eyes, marks }. */
export function faceFeatures(spec, F = FACES) {
  const v = spec.values || {}, shape = Object.keys(F.spread).concat(['face_african', 'face_asian', 'face_european']).map((id) => {
    const sp = F.spread[id], sd = Array.isArray(sp) ? sp[0] : sp ?? 0.4; return (v[id] || 0) / Math.max(0.15, sd);
  });
  const styles = Object.keys(F.hairStyles), beards = Object.keys(F.beardStyles);
  const hair = [...lin(spec.colors?.hair_color || '#000000').map((x) => x * 4), ...styles.map((s) => (spec.choices?.hair === s ? 1.2 : 0)), (v.hairline || 0) * 2, (v.hair_grey || 0) * 2];
  const beard = [...beards.map((s) => (spec.choices?.beard === s ? 1 : 0)), (v.stubble || 0), (v.beard_density || 0)];
  return { shape, skin: lin(spec.colors?.skin || '#000000').map((x) => x * 8), hair, beard, eyes: lin(spec.colors?.iris || '#000000').map((x) => x * 3), marks: [v.freckles || 0, v.scars || 0, v.blemishes || 0] };
}
/** How different two faces look: a weighted distance over their features (0 = identical). */
export function faceDistance(a, b, F = FACES) {
  const fa = a.shape ? a : faceFeatures(a, F), fb = b.shape ? b : faceFeatures(b, F);
  let t = 0;
  for (const [k, w] of Object.entries(F.distance)) {
    let s = 0; const x = fa[k], y = fb[k];
    for (let i = 0; i < x.length; i++) { const d = x[i] - y[i]; s += d * d; }
    t += w * s / (k === 'shape' ? x.length / 4 : 1);
  }
  return Math.sqrt(t);
}
