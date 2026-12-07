/**
 * The pure side of a sports field (no three.js, no DOM): planField(spec) turns a field spec (specs.js, kind 'field')
 * into plain data in metres that fields.js draws and a game reads (where the goal lines are, a point on the field).
 *
 *   const plan = planField(spec);
 *   plan.play;          // { minX, maxX, minZ, maxZ }: the field of play, end zones included, inside the boundary lines
 *   plan.turf;          // the whole turf rect (the surround included)
 *   plan.goals;         // [zA, zB]: the goal lines (m)
 *   plan.hash_width;    // m between the hash rows (0 = none)
 *   plan.marks;         // painted shapes the turf shader draws, in paint order (fills first): see MARK below
 *   plan.glyphs;        // [{ ch, x, z, w, h, up: [ux, uz], color }]: numbers and arrows (a glyph atlas)
 *   plan.texts;         // [{ id, text, x, z, h, max_w, up, color, font }]: words painted on the turf (end zones)
 *   plan.logo;          // { x, z, size, up } or null: where the game's logo goes
 *   plan.turf_look;     // the turf settings in metres (kind, pattern, stripe, strength, color, wear)
 *   plan.issues;        // what validate() reports for the field
 *   fieldPoint(plan, along, across)   // a point in metres from field units: along from goal line A, across from the middle
 *
 * Frame: metres, origin at the centre of the field, the long axis on z (goal line A at -z, B at +z), x across (+x is
 * side B), ground at y = 0. Spec lengths are in field units (spec.size.unit: yd or m).
 *
 * The markings come from a style (CONTENT.fieldStyles, filled by kits): a layout(spec, P, G) that draws with the
 * toolkit P in field units, origin at the centre, z along, x across:
 *   P.rect(x0, z0, x1, z1, color?)                      a painted rectangle (a line, a tick, a box edge)
 *   P.repeat(x0, z0, x1, z1, dx, dz, count, color?)      that rectangle count times, stepped by (dx, dz)
 *   P.frame(x0, z0, x1, z1, w, color?)                   a rectangle outline w wide, inside the rect
 *   P.ring(cx, cz, r, w, a0?, a1?, color?)              a circle line (or an arc from a0 to a1, radians from +x toward +z);
 *                                                        r = 0 is a dot w across
 *   P.fill(x0, z0, x1, z1, color)                        a painted area under the lines (an end zone)
 *   P.glyph(ch, x, z, w, h, up, color?)                  one glyph from the atlas ('0'-'9', '<', '>'); up = [ux, uz]
 *   P.text(id, text, x, z, h, maxW, up, color?, font?)   a word painted on the turf
 *   P.logo(x, z, size, up)                               the logo slot
 *   P.issue(path, message)                               a problem with the spec, in plain words
 * and G = { L, W, E, half: { L, W }, unit, line, color } (lengths in field units, color the line colour as a number).
 * 'up' is the way a glyph's top points on the ground.
 *
 * MARK: { t: 'rect', x0, z0, x1, z1, step: [dx, dz], count, color, layer: 'fill' | 'line' }
 *       { t: 'ring', x, z, r, w, a0, a1, color, layer: 'line' }   (metres; color a number)
 */
import { CONTENT } from './content.js';
import { resolveColor, clampToSchema } from './specs.js';

export const FIELD_PLAN = {
  units: { yd: 0.9144, m: 1 },
  max_marks: 64, // shapes the turf shader draws (fields.js sizes its data texture from this)
  max_glyphs: 400,
  max_texts: 8,
  glyph_aspect: 2 / 3, // a number's width over its height (4 ft by 6 ft)
};

const clampN = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const col = (v, d) => resolveColor(v) ?? d;
const r6 = (n) => Math.round(n * 1e6) / 1e6 || 0;

/** The plain style every core has: the boundary, the goal lines and a line every lines.every across the field. */
export const PLAIN_STYLE = {
  label: 'Plain lines',
  layout(spec, P, G) {
    const { L, W, E, line } = G, hl = L / 2, hw = W / 2, b = Math.max(line, spec.lines?.boundary ?? line);
    P.rect(-hw - b, -hl - E - b, -hw, hl + E + b); P.rect(hw, -hl - E - b, hw + b, hl + E + b); // sidelines (outside the field)
    P.rect(-hw, -hl - E - b, hw, -hl - E); P.rect(-hw, hl + E, hw, hl + E + b); // end lines
    if (E > 0) P.repeat(-hw, -hl - line / 2, hw, -hl + line / 2, 0, L, 2);
    const every = spec.lines?.every || 0;
    if (every > 0) { const n = Math.floor(L / every - 1e-9); if (n >= 1) P.repeat(-hw, -hl + every - line / 2, hw, -hl + every + line / 2, 0, every, n); }
    if (spec.logo?.on) P.logo(0, 0, spec.logo.size, [1, 0]);
  },
};
export const fieldStyles = () => ({ plain: PLAIN_STYLE, ...CONTENT.fieldStyles });

/** The field's numbers in field units, defaults filled, ranges clamped (never throws). */
function dims(spec) {
  const s = spec || {}, size = s.size || {};
  const unit = s.size?.unit === 'm' ? 'm' : 'yd';
  const L = clampN(size.length, 10, 200, 100), W = clampN(size.width, 10, 120, 160 / 3), E = clampN(size.end_zone, 0, 30, 10);
  const line = clampN(s.lines?.width, 0.02, 1, 1 / 9);
  return { unit, L, W, E, line, half: { L: L / 2, W: W / 2 }, sur: clampN(size.surround, 0, 40, 12), surEnds: clampN(size.surround_ends, 0, 40, 8) };
}

/**
 * The plan: plain JSON (no functions, no three.js). Deterministic: the same spec gives the same plan.
 * Bad input is clamped so a preview keeps working; validate() reports it.
 */
export function planField(input = {}) {
  const spec = clampToSchema({ ...(input && typeof input === 'object' ? input : {}), kind: 'field' });
  const D = dims(spec), u = FIELD_PLAN.units[D.unit], m = (v) => r6(v * u);
  const white = col(spec.lines?.color, 0xf4f4ef);
  const issues = [], marks = [], glyphs = [], texts = []; let logo = null;
  const P = {
    rect(x0, z0, x1, z1, color = white) { P.repeat(x0, z0, x1, z1, 0, 0, 1, color); },
    repeat(x0, z0, x1, z1, dx, dz, count, color = white) {
      if (!(count >= 1)) return;
      marks.push({ t: 'rect', x0: m(Math.min(x0, x1)), z0: m(Math.min(z0, z1)), x1: m(Math.max(x0, x1)), z1: m(Math.max(z0, z1)), step: [m(dx), m(dz)], count: Math.floor(count), color: col(color, white), layer: 'line' });
    },
    frame(x0, z0, x1, z1, w, color = white) {
      const a = Math.min(x0, x1), b = Math.max(x0, x1), c = Math.min(z0, z1), d = Math.max(z0, z1);
      P.rect(a, c, b, c + w, color); P.rect(a, d - w, b, d, color); P.rect(a, c + w, a + w, d - w, color); P.rect(b - w, c + w, b, d - w, color);
    },
    ring(cx, cz, r, w, a0 = 0, a1 = Math.PI * 2, color = white) { marks.push({ t: 'ring', x: m(cx), z: m(cz), r: m(r), w: m(w), a0: r6(a0), a1: r6(a1), color: col(color, white), layer: 'line' }); },
    fill(x0, z0, x1, z1, color) { marks.push({ t: 'rect', x0: m(Math.min(x0, x1)), z0: m(Math.min(z0, z1)), x1: m(Math.max(x0, x1)), z1: m(Math.max(z0, z1)), step: [0, 0], count: 1, color: col(color, white), layer: 'fill' }); },
    glyph(ch, x, z, w, h, up, color = white) { glyphs.push({ ch: String(ch), x: m(x), z: m(z), w: m(w), h: m(h), up: [r6(up[0]), r6(up[1])], color: col(color, white) }); },
    text(id, text, x, z, h, maxW, up, color = white, font = 'block') { if (text) texts.push({ id, text: String(text), x: m(x), z: m(z), h: m(h), max_w: m(maxW), up: [r6(up[0]), r6(up[1])], color: col(color, white), font }); },
    logo(x, z, size, up) { logo = { x: m(x), z: m(z), size: m(size), up: [r6(up[0]), r6(up[1])] }; },
    issue(path, message) { issues.push({ path, message }); },
  };
  const G = { L: D.L, W: D.W, E: D.E, half: D.half, unit: D.unit, line: D.line, color: white };
  const styles = fieldStyles(), name = spec.markings?.style, style = styles[name] || PLAIN_STYLE;
  if (name && !styles[name]) issues.push({ path: 'markings.style', message: `There's no marking style called "${name}" (registered: ${Object.keys(styles).join(', ')}).` });
  style.layout(spec, P, G);
  // fills paint first, lines on top (the order within each layer is kept)
  marks.sort((a, b) => (a.layer === b.layer ? 0 : a.layer === 'fill' ? -1 : 1));
  if (marks.length > FIELD_PLAN.max_marks) issues.push({ path: 'markings.style', message: `The markings need ${marks.length} painted shapes; the turf draws at most ${FIELD_PLAN.max_marks}. Turn some off (team areas, ticks).` });
  if (glyphs.length > FIELD_PLAN.max_glyphs) issues.push({ path: 'numbers.every', message: `${glyphs.length} numbers and arrows is more than the ${FIELD_PLAN.max_glyphs} the field draws; space the numbers further apart.` });
  const hl = D.half.L, hw = D.half.W, b = Math.max(D.line, spec.lines?.boundary ?? D.line), t = spec.turf || {};
  const turf = { minX: m(-hw - b - D.sur), maxX: m(hw + b + D.sur), minZ: m(-hl - D.E - b - D.surEnds), maxZ: m(hl + D.E + b + D.surEnds) };
  return {
    kind: 'field', unit: D.unit, unit_m: u, style: styles[name] ? name : 'plain',
    size: { length: m(D.L), width: m(D.W), end_zone: m(D.E), boundary: m(b), surround: m(D.sur), surround_ends: m(D.surEnds) },
    play: { minX: m(-hw), maxX: m(hw), minZ: m(-hl - D.E), maxZ: m(hl + D.E) },
    turf, goals: [m(-hl), m(hl)], hash_width: m(spec.hashes?.width || 0),
    marks: marks.slice(0, FIELD_PLAN.max_marks), glyphs: glyphs.slice(0, FIELD_PLAN.max_glyphs), texts: texts.slice(0, FIELD_PLAN.max_texts), logo,
    turf_look: {
      kind: t.kind === 'artificial' ? 'artificial' : 'grass',
      pattern: ['stripes', 'checker', 'none'].includes(t.pattern) ? t.pattern : 'stripes',
      stripe: m(clampN(t.stripe_every, 0.5, 50, 5)), strength: clampN(t.strength, 0, 1, 0.5), wear: clampN(t.wear, 0, 1, 0.15),
      color: col(t.color, 0x3c6b2b), origin: m(-hl),
    },
    issues,
  };
}

/** A point on the field in metres: along from goal line A (field units, 0 to length), across from the middle (+ is side B). */
export function fieldPoint(plan, along, across = 0) {
  return { x: across * plan.unit_m, y: 0, z: plan.goals[0] + along * plan.unit_m };
}
/** The other way round: field units along from goal line A, and across from the middle, of a point in metres. */
export function fieldUnits(plan, x, z) { return { along: (z - plan.goals[0]) / plan.unit_m, across: x / plan.unit_m }; }

/** The spec's own checks (specs.js CHECKS.field calls this): combinations that can't be painted. Fields are in range. */
export function checkFieldSpec(s) {
  const out = [], D = dims(s), f = (n) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(2))), U = D.unit;
  const hashes = s.hashes || {}, num = s.numbers || {}, ez = s.end_zone || {}, ta = s.team_area || {}, lg = s.logo || {}, ln = s.lines || {};
  if (hashes.width > 0 && hashes.width >= D.W) out.push({ path: 'hashes.width', message: `The hash rows are ${f(hashes.width)} ${U} apart, but the field is only ${f(D.W)} ${U} wide. Bring them in, or set 0 for none.` });
  if (num.on) {
    if (num.inset - num.height / 2 < 0) out.push({ path: 'numbers.inset', message: `Numbers ${f(num.height)} ${U} tall centred ${f(num.inset)} ${U} in from the sideline would cross it. Move them in to at least ${f(num.height / 2)} ${U}.` });
    const hashFrom = hashes.width > 0 ? (D.W - hashes.width) / 2 - (hashes.length || 0) : D.half.W;
    if (num.inset + num.height / 2 > hashFrom) out.push({ path: 'numbers.inset', message: `The numbers reach ${f(num.inset + num.height / 2)} ${U} in from the sideline, past the hash marks (${f(hashFrom)} ${U} in). Move them out or make them smaller.` });
    if (num.every > D.L / 2) out.push({ path: 'numbers.every', message: `Numbers every ${f(num.every)} ${U} on a ${f(D.L)} ${U} field would only show one; use at most ${f(D.L / 2)}.` });
  }
  for (const k of ['a', 'b']) {
    const t = ez[`text_${k}`];
    if (t && D.E <= 0) out.push({ path: `end_zone.text_${k}`, message: `End zone ${k.toUpperCase()} has text but the field has no end zones (depth 0).` });
    else if (t && ez.text_height > D.E) out.push({ path: 'end_zone.text_height', message: `End zone letters ${f(ez.text_height)} ${U} tall don't fit in a ${f(D.E)} ${U} deep end zone.` });
  }
  if (lg.on && lg.size > Math.min(D.W, D.L)) out.push({ path: 'logo.size', message: `A ${f(lg.size)} ${U} logo is bigger than the field (${f(D.W)} ${U} wide).` });
  if (ta.on) {
    if (ta.from >= D.half.L) out.push({ path: 'team_area.from', message: `The team areas start at the ${f(ta.from)} line, past midfield (${f(D.half.L)}). Use a smaller number.` });
    if ((ta.gap || 0) + ta.depth > D.sur) out.push({ path: 'team_area.depth', message: `The team areas reach ${f((ta.gap || 0) + ta.depth)} ${U} beyond the sideline, but the turf only runs ${f(D.sur)} ${U} beyond it. Make them shallower or widen the surround.` });
  }
  if (ln.conversion > 0 && ln.conversion >= D.half.L) out.push({ path: 'lines.conversion', message: `The try line ${f(ln.conversion)} ${U} out is past midfield.` });
  if (ln.every > D.L) out.push({ path: 'lines.every', message: `Lines every ${f(ln.every)} ${U} on a ${f(D.L)} ${U} field draw none; use at most ${f(D.L)}, or 0 for none.` });
  const plan = planField(s);
  for (const i of plan.issues) if (!out.some((o) => o.path === i.path && o.message === i.message)) out.push(i);
  return out;
}
