/**
 * Content: what a game or an era supplies as data, kept apart from the engine's mechanisms. The modules read these
 * registries; a kit fills them. A kit is a plain object (every slice optional):
 *
 *   {
 *     name: 'space',
 *     vehicles: { rover: { maxSpeed, wheelbase, length, width, seatsAt, ... } },        // vehicles.js kind settings
 *     interiors: { kinds: { lab: { layout(kit, region, room, spec, T), tris?, windowSides?, window?, variants? } },
 *                  rules: [{ words: ['science'], kind: 'lab', variant? }], fallback: 'lab', verbs: ['work'] },
 *     furnitureVerbs: { console: [{ id: 'use', label: 'Use', range: 1.2 }] },             // verbs.js defaultVerbs()
 *     colors: { tokens: { hull: '#8a8f99' }, palettes: { goods: [0x8a8f99] } },           // specs.js COLOR_TOKENS
 *     schema: { building: { 'roof.color': { default: 'hull' } } },                         // field patches per spec kind
 *     presets: { url },   // a folder of spec JSON files with an index.json: { building: [names], town: [names] }
 *     fields: { styles: { lined: { label, layout(spec, P, G) } } },                         // field_plan.js marking styles
 *     furniture: { recipes: { sofa: { kind, mount, footprint, height, colors, build(k, shape, color) } },  // furniture.js
 *                  textures: { art: { paint(T, size, arg) } } },                           // furniture_materials.js pictures
 *   }
 *
 *   useKit(kit)        register a whole kit (later kits add to and override earlier ones, name by name)
 *   clearContent()     empty every registry: a clean core with no kinds, verbs, colours or presets
 *   registerVehicleKinds / registerInteriorKinds / defineFurnitureVerbs / registerColorTokens / registerPalettes /
 *   patchSchema / registerPresets / registerFieldStyles / registerFurnitureRecipes / registerFurnitureTextures
 *                      one slice at a time
 *
 * The engine starts empty: no kit is applied until the game calls useKit (the kits in kits/ are opt-in, like any other).
 * No three.js and no DOM here; this module imports nothing, so every module can read it.
 */

export const CONTENT = {
  vehicles: {}, // name -> kind settings; VEHICLES.kinds is this object
  interiors: {}, // name -> { layout, tris?, windowSides?, window?, variants? }
  interiorKinds: [], // names in registration order; INTERIOR.kinds is this array
  interiorTris: {}, // name -> phone triangle budget; INTERIOR.tris is this object
  spotVerbs: [], // what people do at an interior's spots; INTERIOR.verbs is this array
  interiorRules: [], // interiorFor(): [{ words, kind, variant? }], first match wins
  interiorFallback: { kind: null }, // interiorFor() when no rule matches (null: the first registered kind)
  furnitureVerbs: new Map(), // furniture kind -> [verbs], in registration order; defaultVerbs() adds them
  colors: {}, // token -> '#rrggbb'; COLOR_TOKENS is this object
  palettes: {}, // name -> [hex numbers]
  schema: {}, // spec kind -> { field path -> patch ({ default, options, label, help, ... }) }
  presets: [], // preset folder URLs (each has index.json listing <name>.json files per spec kind); the studio reads them
  fieldStyles: {}, // marking style name -> { label?, layout(spec, P, G) }; field_plan.js draws a field's lines with one
  furniture: {}, // recipe id -> { kind?, mount?, footprint: [w, d], height, colors?, ..., build(k, shape, color) }
  furnitureTextures: {}, // picture name -> { paint(T, size, arg) -> canvas, repeat? }; furniture_materials.js
  kits: [], // names of the kits applied, in order
};

const listeners = new Set();
/** Call fn() after every registry change (specs.js rebuilds its schema choices this way). Returns an unsubscribe. */
export function onContentChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => { for (const fn of listeners) fn(CONTENT); };

/** Add or replace vehicle kinds: { name: settings }. Settings are vehicles.js's (maxSpeed, wheelbase, seatsAt, ...). */
export function registerVehicleKinds(kinds = {}, target = CONTENT.vehicles) {
  for (const [name, k] of Object.entries(kinds)) {
    if (!k || typeof k !== 'object' || !Array.isArray(k.seatsAt) || !k.seatsAt.length) throw new Error(`vehicle kind ${name}: settings need a seatsAt list`);
    target[name] = k;
  }
  if (target === CONTENT.vehicles) changed();
  return target;
}

/**
 * Add or replace interior kinds: { name: { layout(kit, region, room, spec, T), tris?, windowSides?, window?, variants? } }.
 * layout places furniture with the toolkit T (interiors.js documents it); tris is the phone triangle budget;
 * windowSides the walls with windows (default ['front']); window overrides INTERIOR.window ({ w, sill, top });
 * variants the spec.variant values the kind understands. opts: { rules, fallback, verbs } as in a kit's interiors.
 */
export function registerInteriorKinds(kinds = {}, opts = {}) {
  for (const [name, def] of Object.entries(kinds)) {
    if (!def || typeof def.layout !== 'function') throw new Error(`interior kind ${name}: needs a layout(kit, region, room, spec, T) function`);
    if (!CONTENT.interiorKinds.includes(name)) CONTENT.interiorKinds.push(name);
    CONTENT.interiors[name] = def;
    if (def.tris != null) CONTENT.interiorTris[name] = def.tris; else delete CONTENT.interiorTris[name];
  }
  for (const v of opts.verbs || []) if (!CONTENT.spotVerbs.includes(v)) CONTENT.spotVerbs.push(v);
  if (opts.rules) CONTENT.interiorRules.push(...opts.rules.map((r) => ({ ...r, words: [...r.words] })));
  if (opts.fallback !== undefined) CONTENT.interiorFallback.kind = opts.fallback;
  changed();
}

/** Verbs for furniture kinds an interior makes: { chair: [verb, ...] }. Replaces that kind's list; order is kept. */
export function defineFurnitureVerbs(map = {}) {
  for (const [kind, list] of Object.entries(map)) CONTENT.furnitureVerbs.set(kind, [...list]);
  changed();
}

/** Named colours a spec can use instead of hex: { token: '#rrggbb' }. */
export function registerColorTokens(tokens = {}) {
  for (const [t, hex] of Object.entries(tokens)) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`colour token ${t}: ${hex} is not a #rrggbb hex code`);
    CONTENT.colors[t] = hex;
  }
  changed();
}

/** Named lists of colours (numbers), e.g. instance tints for goods: { goods: [0xc0392b, ...] }. */
export function registerPalettes(palettes = {}) { for (const [n, list] of Object.entries(palettes)) CONTENT.palettes[n] = [...list]; changed(); }
/** A registered palette, or fallback. */
export const paletteOf = (name, fallback = null) => CONTENT.palettes[name] || fallback;

/**
 * Change schema fields for a spec kind: { 'roof.color': { default: 'slate' }, 'hat.style': { options: [...] } }.
 * '*' as the kind patches every kind that has the field. Patches stack; specs.js applies them on top of its own fields.
 */
export function patchSchema(patches = {}) {
  for (const [kind, fields] of Object.entries(patches)) {
    const k = CONTENT.schema[kind] ||= {};
    for (const [path, p] of Object.entries(fields)) k[path] = { ...(k[path] || {}), ...p };
  }
  changed();
}

/** A folder of preset specs for the studio: { url } (ends in '/', holds index.json and <name>.json files). */
export function registerPresets(presets = {}) {
  const url = String(presets.url || '');
  if (!url) throw new Error('registerPresets needs { url } of a preset folder');
  const u = url.endsWith('/') ? url : `${url}/`;
  if (!CONTENT.presets.includes(u)) CONTENT.presets.push(u);
  changed();
}

/**
 * Marking styles for sports fields (field_plan.js): { name: { label?, layout(spec, P, G) } }. layout draws the lines,
 * numbers and text with the plan's toolkit P in field units (field_plan.js documents P and G). The core has only
 * 'plain' (boundary, goal lines, a line every lines.every); a sport's kit adds its own.
 */
export function registerFieldStyles(styles = {}) {
  for (const [name, st] of Object.entries(styles)) {
    if (!st || typeof st.layout !== 'function') throw new Error(`field style ${name}: needs a layout(spec, P, G) function`);
    CONTENT.fieldStyles[name] = st;
  }
  changed();
}

const MOUNTS = ['floor', 'surface', 'wall', 'ceiling', 'cover', 'opening'];
/**
 * Furniture recipes for furniture.js: { id: { footprint: [w, d], height, build(k, shape, color), kind?, mount?,
 * colors?, mountHeight?, surfaceHeight?, seatHeight?, opening?, light? } }. build models the piece with the toolkit k
 * (furniture_parts.js) in a centred frame; mount is one of floor, surface, wall, ceiling, cover, opening.
 */
export function registerFurnitureRecipes(recipes = {}) {
  for (const [id, r] of Object.entries(recipes)) {
    if (!r || typeof r.build !== 'function') throw new Error(`furniture ${id}: needs a build(k, shape, color) function`);
    if (!Array.isArray(r.footprint) || r.footprint.length !== 2 || !(r.footprint[0] > 0 && r.footprint[1] > 0)) throw new Error(`furniture ${id}: footprint must be [w, d] in metres`);
    if (!(r.height > 0)) throw new Error(`furniture ${id}: needs a height in metres`);
    if (r.mount && !MOUNTS.includes(r.mount)) throw new Error(`furniture ${id}: mount ${r.mount} is not one of ${MOUNTS.join(', ')}`);
    CONTENT.furniture[id] = r;
  }
  changed();
}

/** Picture textures for furniture materials: { name: { paint(T, size, arg) -> canvas, repeat? } }. */
export function registerFurnitureTextures(textures = {}) {
  for (const [name, t] of Object.entries(textures)) {
    if (!t || typeof t.paint !== 'function') throw new Error(`furniture texture ${name}: needs a paint(T, size, arg) function`);
    CONTENT.furnitureTextures[name] = t;
  }
  changed();
}

/** Register every slice a kit has. */
export function useKit(kit) {
  if (!kit || typeof kit !== 'object') throw new Error('useKit needs a kit object');
  if (kit.vehicles) registerVehicleKinds(kit.vehicles);
  if (kit.interiors) registerInteriorKinds(kit.interiors.kinds || {}, kit.interiors);
  if (kit.furnitureVerbs) defineFurnitureVerbs(kit.furnitureVerbs);
  if (kit.colors?.tokens) registerColorTokens(kit.colors.tokens);
  if (kit.colors?.palettes) registerPalettes(kit.colors.palettes);
  if (kit.schema) patchSchema(kit.schema);
  if (kit.presets) registerPresets(kit.presets);
  if (kit.fields?.styles) registerFieldStyles(kit.fields.styles);
  if (kit.furniture?.textures) registerFurnitureTextures(kit.furniture.textures);
  if (kit.furniture?.recipes) registerFurnitureRecipes(kit.furniture.recipes);
  CONTENT.kits.push(kit.name || 'unnamed');
  changed();
  return CONTENT;
}

/** Empty every registry. The objects stay the same, so VEHICLES.kinds etc. stay live. */
export function clearContent() {
  for (const o of [CONTENT.vehicles, CONTENT.interiors, CONTENT.interiorTris, CONTENT.colors, CONTENT.palettes, CONTENT.schema, CONTENT.fieldStyles, CONTENT.furniture, CONTENT.furnitureTextures]) for (const k of Object.keys(o)) delete o[k];
  for (const a of [CONTENT.interiorKinds, CONTENT.spotVerbs, CONTENT.interiorRules, CONTENT.presets, CONTENT.kits]) a.length = 0;
  CONTENT.furnitureVerbs.clear(); CONTENT.interiorFallback.kind = null;
  changed();
  return CONTENT;
}
