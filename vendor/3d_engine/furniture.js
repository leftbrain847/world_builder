/**
 * Furniture: procedural, good-looking pieces from the recipes a kit registers (registerFurnitureRecipes in content.js;
 * the modern kit has a hundred: seating, tables, beds, kitchen, bathroom, electronics, lamps, decor, hobbies, doors,
 * windows and stairs). Game-agnostic: a recipe is a shape (footprint, height, swatches, how it mounts) and a build
 * function; names, prices and what people do with a piece stay in the game.
 *
 *   buildFurniture(id, { color, device, shape, ceilingHeight, animate }) -> THREE.Group
 *       origin at the footprint's north-west corner on the floor, front facing +z at rotation 0. color: a swatch
 *       index or '#rrggbb'; device 'phone' | 'desktop' (segments, textures, triangle budget); shape: fields that
 *       override the registered shape (a game's own footprint or mountHeight). Prototypes are cached per
 *       (id, colour, device, shape); each call returns a clone sharing geometry and materials.
 *   furnitureTransform(footprint, x, z, rot) -> { px, pz, ry }   where to put it so it covers tiles
 *       [x, x + w) x [z, z + d) of its rotated footprint (rot quarter turns: front faces +z, +x, -z, -x)
 *   furnitureState(obj, { on, dirty, broken, fire, water, unmade, cooking }), animateFurniture(t, camera)
 *       visible states and their animation (furniture_state.js)
 *   ghostOf(obj, ok)   a translucent placement preview; furnitureRecipe(id), furnitureIds(), triangleCount(obj),
 *   clearFurnitureCache()
 *
 * Mounts: 'floor', 'surface' (stands on a table; the game adds the table's height), 'wall' (hangs on the north edge of
 * its tile at mountHeight), 'ceiling' (built hanging from ceilingHeight; place it at floor level), 'cover' (rugs),
 * 'opening' (a door or window: origin at the opening's centre on the wall's centre line, the wall along x).
 */
import * as THREE from 'three';
import { CONTENT } from './content.js';
import { FurnitureToolkit, FURNITURE } from './furniture_parts.js';
import { registerAmbient } from './furniture_state.js';

export { FURNITURE, FURNITURE_THREE, FurnitureToolkit, furnitureQuality } from './furniture_parts.js';
export { FURNITURE_MATERIALS, furnitureMaterial, proceduralTexture, furnitureTextures, clearFurnitureMaterials, grimeOf } from './furniture_materials.js';
export { furnitureState, animateFurniture, setLightBudget, forgetFurniture, registerAmbient } from './furniture_state.js';

const protos = new Map();

/** The registered recipe for an id (shape fields plus build), or null. */
export const furnitureRecipe = (id) => CONTENT.furniture[id] || null;
/** Every registered recipe id, in registration order. */
export const furnitureIds = () => Object.keys(CONTENT.furniture);

/** The swatch as '#rrggbb': color may be an index into colors, a hex string, or undefined (the first swatch). */
export function furnitureColor(colors = [], color) {
  if (typeof color === 'number' && colors.length) return colors[((color % colors.length) + colors.length) % colors.length];
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  return colors[0] || '#cccccc';
}

/** Build (or clone from cache) a piece of furniture by recipe id. Throws on an unknown id. */
export function buildFurniture(id, opts = {}) {
  const recipe = furnitureRecipe(id);
  if (!recipe) throw new Error(`unknown furniture ${id}: register it with registerFurnitureRecipes or useKit`);
  const shape = opts.shape ? { ...recipe, ...opts.shape } : recipe;
  const device = opts.device === 'phone' ? 'phone' : 'desktop';
  const color = furnitureColor(shape.colors, opts.color);
  const cfg = opts.ceilingHeight != null ? { ceilingHeight: opts.ceilingHeight } : {};
  const key = `${id}|${color}|${device}|${opts.shape ? JSON.stringify(opts.shape) : ''}|${cfg.ceilingHeight ?? ''}`;
  let proto = protos.get(key);
  if (!proto) { proto = makeProto(id, recipe, shape, color, device, cfg); protos.set(key, proto); }
  const obj = proto.clone(true);
  obj.userData = { ...proto.userData, state: {}, parts: {} };
  obj.traverse((o) => { if (o.isMesh && o.name) (obj.userData.parts[o.name] ||= []).push(o); });
  if (opts.animate !== false) registerAmbient(obj);
  return obj;
}

function makeProto(id, recipe, shape, color, device, cfg) {
  const k = new FurnitureToolkit(shape, { device, color, cfg });
  recipe.build(k, shape, color);
  const g = k.build();
  delete g.userData.parts; // rebuilt per clone (clone() JSON-copies userData)
  g.name = `furniture:${id}`;
  Object.assign(g.userData, { furniture: id, kind: shape.kind || null, mount: shape.mount || 'floor', color, device });
  if (shape.light) g.userData.lamp = { ...shape.light };
  return g;
}

/** Where to put a piece so its rotated footprint covers tiles [x, x + w) x [z, z + d): position and rotation.y. */
export function furnitureTransform(footprint, x, z, rot = 0) {
  const r = ((rot % 4) + 4) % 4, [w, d] = footprint;
  const off = [[0, 0], [0, w], [w, d], [d, 0]][r];
  return { px: x + off[0], pz: z + off[1], ry: r * Math.PI / 2 };
}

/** Triangles in a built object (visible meshes only). */
export function triangleCount(obj) {
  let n = 0;
  obj.traverse((o) => { if (o.isMesh && o.visible) { const g = o.geometry; n += g.index ? g.index.count / 3 : g.attributes.position.count / 3; } });
  return n;
}

/** Drop cached prototypes and their geometry. Live clones share it, so call this only between scenes. */
export function clearFurnitureCache() {
  for (const p of protos.values()) p.traverse((o) => o.geometry && o.geometry.dispose());
  protos.clear();
}

/** Turn a built piece into a translucent placement preview (green when ok, red when not). Shares geometry. */
const ghostMats = {};
export function ghostOf(obj, ok = true) {
  const key = ok ? 'ok' : 'bad', c = ok ? FURNITURE.ghost.ok : FURNITURE.ghost.bad;
  const m = ghostMats[key] ||= new THREE.MeshStandardMaterial({ color: c, transparent: true, opacity: FURNITURE.ghost.opacity, depthWrite: false, side: THREE.DoubleSide, roughness: 0.6, emissive: c, emissiveIntensity: 0.25 });
  obj.traverse((o) => { if (o.isMesh) { o.userData.realMat ??= o.material; o.material = m; o.castShadow = false; o.renderOrder = 2; } });
  return obj;
}
