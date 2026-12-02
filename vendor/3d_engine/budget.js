/**
 * Device memory budget. Phones (iOS WebKit above all) kill a page that holds too much memory, and iOS caps 2D canvas
 * memory on its own, so phones get smaller textures and shadows, load pre-scaled art, and drop decoded pictures once
 * they're on the GPU. Measured in world_builder: the street went from 1066 MB of GPU memory and ~200 MB of canvases
 * to ~300 MB and ~9 MB, and stopped crashing iPhones.
 */
const MAPS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'specularMap'];

/** Is this a phone-class device? query: the width below which a screen counts as a phone. */
export function isPhone(query = '(max-width: 820px)') {
  try { return matchMedia(query).matches || (navigator.deviceMemory ?? 8) <= 4 || /iPhone|iPad|iPod|Android/.test(navigator.userAgent); } catch { return false; }
}

/** Texture sizes (long side, px; 0 = as authored) and shadow settings for each device class. */
export const BUDGETS = {
  phone: { pbr: 512, props: 256, people: 256, cascades: 2, csmSize: 1024, shadow: 1024, dpr: 1.25, crowd: 24, ao: false },
  desktop: { pbr: 0, props: 0, people: 0, cascades: 3, csmSize: 2048, shadow: 4096, dpr: 1.5, crowd: 52, ao: true },
};
export const PHONE = isPhone();
export const BUDGET = PHONE ? BUDGETS.phone : BUDGETS.desktop;

/** Shrink one texture's image to at most max px on its long side (0 = leave it). Before its first upload only. */
export function capTexture(t, max) {
  const im = t?.image; if (!max || !im || !im.width || Math.max(im.width, im.height) <= max) return;
  const k = max / Math.max(im.width, im.height), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
  const x = c.getContext('2d'); if (!x) return; // out of canvas memory: keep the full-size picture rather than fail
  x.drawImage(im, 0, 0, c.width, c.height);
  im.close?.(); t.image = c; t.needsUpdate = true;
}
/** capTexture for every texture under a loaded model (each texture once). Prefer pre-scaled files on phones. */
export function capTextures(root, max) {
  if (!max) return; const seen = new Set();
  root.traverse((o) => { for (const m of [].concat(o.material || [])) for (const k of MAPS) { const t = m[k]; if (t && !seen.has(t)) { seen.add(t); capTexture(t, max); } } });
}

/**
 * Once textures are on the GPU, drop the decoded pictures behind them (phones only unless force). Uploads every image
 * texture under root first (clones share one image), then frees. userData.keep marks textures that get redrawn.
 * Safe to call repeatedly: freed textures are skipped. Returns how many were freed.
 */
export function uploadAndFree(renderer, root, force = false) {
  if (!PHONE && !force) return 0;
  const seen = new Set();
  const look = (t) => { if (t?.isTexture && !t.isRenderTargetTexture && !t.isDataTexture && !t.userData.keep) seen.add(t); };
  root.traverse((o) => { for (const m of [].concat(o.material || [])) { for (const k of MAPS) look(m[k]); for (const u of Object.values(m.uniforms || {})) look(u?.value); } });
  const real = (im) => im && im.width > 0 && ((typeof HTMLImageElement !== 'undefined' && im instanceof HTMLImageElement) || (typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement) || (typeof ImageBitmap !== 'undefined' && im instanceof ImageBitmap));
  const todo = [...seen].filter((t) => real(t.image));
  for (const t of todo) renderer.initTexture(t);
  let n = 0;
  for (const t of todo) { const im = t.image; if (!real(im)) continue; const w = im.width, h = im.height;
    if (typeof HTMLCanvasElement !== 'undefined' && im instanceof HTMLCanvasElement) { im.width = 0; im.height = 0; } else im.close?.();
    t.image = { width: w, height: h }; n++; }
  return n;
}

/**
 * Free a view's GPU objects before its renderer goes. Shared textures and materials hold a 'dispose' listener from
 * every renderer that drew them; disposing them releases those listeners (the objects stay reusable). extra: more
 * textures to dispose (a game's own caches).
 */
export function releaseScene(scene, extra = []) {
  const seen = new Set(); const drop = (x) => { if (x && !seen.has(x)) { seen.add(x); x.dispose?.(); } };
  scene?.traverse((o) => {
    drop(o.geometry); if (o.isSkinnedMesh) drop(o.skeleton?.boneTexture); if (o.isInstancedMesh) drop(o); // its instance buffers
    for (const m of [].concat(o.material || [])) { drop(m); for (const k of MAPS) drop(m[k]); drop(m.envMap); for (const u of Object.values(m.uniforms || {})) if (u?.value?.isTexture) drop(u.value); }
  });
  drop(scene?.environment); drop(scene?.background?.isTexture ? scene.background : null);
  for (const t of extra) drop(t);
}

/** Load-path helper for a phone set made by tools/phone_assets.py: suffix '.s' / folder 's/' on phones. */
export function phonePath(path, kind = 'file') {
  if (!PHONE) return path;
  if (kind === 'dir') return path.replace(/\/?$/, '/s/');
  return path.replace(/\.gltf$/, '.s.gltf');
}
