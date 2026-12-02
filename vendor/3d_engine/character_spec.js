// Character specs without three.js: defaults, clamping, diffs, morph weights, bone shapes and the randomiser. A
// designer UI, a server or a 2D game can use these alone; characters.js re-exports them with the three.js parts.
import { CHARACTER, CHARACTER_CONTROLS } from './character_controls.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** The defaults: { values: {id: n}, colors: {id: '#hex'}, choices: {id: 'preset'} }. */
export function characterDefaults(controls = CHARACTER_CONTROLS) {
  const out = { values: {}, colors: {}, choices: {} };
  for (const c of controls) {
    if (c.kind === 'color') out.colors[c.id] = c.default;
    else if (c.kind === 'choice') out.choices[c.id] = c.default;
    else out.values[c.id] = c.default;
  }
  return out;
}

/** A control's value in a spec (the default when missing or wrong). */
export function controlValue(spec, c) {
  if (c.kind === 'color') { const v = spec?.colors?.[c.id]; return isHex(v) ? v.toLowerCase() : c.default; }
  if (c.kind === 'choice') { const v = spec?.choices?.[c.id]; return typeof v === 'string' && v && (!c.options || c.options.includes(v)) ? v : c.default; }
  const v = spec?.values?.[c.id]; return isNum(v) ? Math.min(c.max, Math.max(c.min, v)) : c.default;
}

/** A copy of spec with every control in range (numbers clamped, bad colours and choices back to the default) and
 * unknown control ids dropped. Other keys (kind, id, name, base, extra...) are kept as they are. */
export function clampCharacter(spec = {}, controls = CHARACTER_CONTROLS) {
  const out = { ...spec, values: {}, colors: {}, choices: {} };
  for (const c of controls) {
    const v = controlValue(spec, c), bag = c.kind === 'color' ? 'colors' : c.kind === 'choice' ? 'choices' : 'values';
    const given = spec?.[bag]?.[c.id];
    if (given !== undefined || v !== c.default) out[bag][c.id] = v;
  }
  return out;
}

/** Only the values that differ from the defaults (what a save needs to keep). */
export function characterDiff(spec, controls = CHARACTER_CONTROLS) {
  const out = { values: {}, colors: {}, choices: {} };
  for (const c of controls) {
    const v = controlValue(spec, c); if (v === c.default) continue;
    out[c.kind === 'color' ? 'colors' : c.kind === 'choice' ? 'choices' : 'values'][c.id] = v;
  }
  return out;
}

/** Every value, flat: { id: number | '#hex' | 'preset' }. */
export function characterValues(spec, controls = CHARACTER_CONTROLS) {
  return Object.fromEntries(controls.map((c) => [c.id, controlValue(spec, c)]));
}

/** Morph target weights from the morph controls: Map(target -> weight). Targets two controls share add up. */
export function morphWeights(spec, controls = CHARACTER_CONTROLS) {
  const w = new Map();
  for (const c of controls) {
    if (c.kind !== 'morph') continue;
    const v = controlValue(spec, c); if (!v) continue;
    for (const t of v > 0 ? c.pos : c.neg) w.set(t, (w.get(t) || 0) + Math.abs(v));
  }
  return w;
}

/** Bone shapes from the bone controls: Map(bone -> { length, girth, size }), factors multiplied where controls share a bone. */
export function boneShapes(spec, controls = CHARACTER_CONTROLS) {
  const out = new Map();
  for (const c of controls) {
    if (c.kind !== 'bone') continue;
    const v = controlValue(spec, c); if (v === 1) continue;
    for (const b of c.bones) { const s = out.get(b) || { length: 1, girth: 1, size: 1 }; s[c.mode] *= v; out.set(b, s); }
  }
  return out;
}

/** Hex colour <-> HSL (0..1), for the randomiser (no three.js here). */
export function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
  if (mx !== mn) { const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; }
  return { h, s, l };
}
export function hslToHex(h, s, l) {
  const f = (n) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return `#${[f(0), f(8), f(4)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

// ---- randomise ----------------------------------------------------------------------------------------------------
/**
 * A random spec from rand() (a seeded 0..1 source; never Math.random in a game that replays). o: { wildness 0..1,
 * groups (only these tabs; the rest stay as in o.from), from (the spec to start from), keepChoices (true: leave
 * presets alone) }. At wildness 0 a value stays within CHARACTER.random.tame of the human range round its default; at
 * 1 it can reach the slider's ends.
 */
export function randomCharacter(rand, o = {}, controls = CHARACTER_CONTROLS) {
  const wild = Math.min(1, Math.max(0, o.wildness ?? 0.3)), from = o.from || {}, out = clampCharacter(from, controls), R = CHARACTER.random;
  const only = o.groups ? new Set(o.groups) : null;
  for (const c of controls) {
    if (only && !only.has(c.group)) continue;
    if (c.kind === 'choice') { if (o.keepChoices || !o.options?.[c.slot]?.length) continue; const opts = o.options[c.slot]; out.choices[c.id] = opts[Math.floor(rand() * opts.length)]; continue; }
    if (c.kind === 'color') {
      const hsl = hexToHsl(c.default);
      const h = (hsl.h + (rand() - 0.5) * (R.hueTame + wild) + 1) % 1, s = Math.min(1, Math.max(0, hsl.s + (rand() - 0.5) * (0.2 + wild))), l = Math.min(0.95, Math.max(0.05, hsl.l + (rand() - 0.5) * (0.2 + 0.5 * wild)));
      out.colors[c.id] = hslToHex(h, s, l); continue;
    }
    // numbers: a human span round the default (±1 for shapes, a fraction of the range otherwise) widening to the ends
    const human = c.kind === 'morph' ? 1 : (c.max - c.min) / 4, lo = Math.max(c.min, c.default - human), hi = Math.min(c.max, c.default + human);
    const tLo = c.default - (c.default - lo) * R.tame, tHi = c.default + (hi - c.default) * R.tame;
    const a = tLo + (c.min - tLo) * wild, b = tHi + (c.max - tHi) * wild;
    let v = a + (b - a) * rand();
    if (c.kind === 'morph' && c.min >= 0) v = rand() < 0.15 + 0.5 * wild ? v : 0; // one-sided extras (cat ears) only now and then
    const st = c.step || CHARACTER.step; out.values[c.id] = Math.round(v / st) * st;
  }
  return clampCharacter(out, controls);
}
