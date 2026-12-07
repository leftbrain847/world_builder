/**
 * Fields: a sports field from a spec (specs.js, kind 'field'). The game and the studio call the same function.
 *
 *   const field = buildField(spec, { device: 'phone', renderer, logo: canvasOrTexture });
 *   scene.add(field.group);
 *   field.plan;             // planField(spec): goal lines, the field of play, marks, numbers (pure data, metres)
 *   field.setLogo(picture); // the midfield logo: a canvas, an image or a texture (null hides it)
 *   field.stats;            // { tris, draws, texture_bytes, budget, device, over }
 *   field.dispose();        // frees its geometries and the textures it made (never the game's logo)
 *
 * Frame: field_plan.js's (metres, origin at the centre, the long axis on z, ground at y = 0).
 *
 * How it looks real on a phone and stays crisp from a broadcast camera:
 *  - The turf is one quad. Its shader paints every line, tick, ring and end-zone fill analytically from the plan
 *    (a small float data texture of shapes), filtered over each pixel's footprint: a line thinner than a pixel fades
 *    to its true share of the pixel instead of shimmering, and up close the edges stay sharp at any distance. No
 *    marking texture to run out of resolution, and nothing to download.
 *  - The grass is drawn at load on a canvas (blades, clumps; or artificial fibre rows and rubber infill), tiled
 *    every FIELD.tile m with mipmaps and anisotropic filtering, broken up by two scales of noise so the tiling never
 *    shows, with mowing stripes or a checker that lighten and darken with the view (natural grass: blades lean away
 *    from or toward the camera) and worn patches between the hashes. Paint lets the grass grain through.
 *  - Numbers and arrows come from one glyph atlas (one draw); end-zone words and the logo are their own quads.
 *  - Texture sizes follow budget.js (BUDGETS[device].pbr); phones get 512 px grass and a 1024 px atlas.
 * No canvas (a server, a test): the turf is a plain colour with the same painted shapes.
 */
import * as THREE from 'three';
import { BUDGETS, PHONE } from './budget.js';
import { seededRng } from './interiors.js';
import { planField, FIELD_PLAN } from './field_plan.js';

export { planField, fieldPoint, fieldUnits, checkFieldSpec, fieldStyles, FIELD_PLAN, PLAIN_STYLE } from './field_plan.js';

export const FIELD = {
  tile: 1.6, // m of turf one grass texture tile covers
  grass_px: { phone: 512, desktop: 1024 }, // grass texture size (capped by BUDGETS[device].pbr when that is set)
  atlas_px: { phone: 1024, desktop: 2048 }, // glyph atlas width (height a quarter of it)
  text_px: { phone: 1024, desktop: 2048 }, // end-zone word canvas width
  noise_px: 128, // tileable noise for the large-scale variation and the wear
  anisotropy: 8,
  bump: 0, // > 0: the grass tile doubles as a bump map (light catches the blades up close; can show the tile far off)
  macro: { scale: 41, scale2: 11.3, amount: 0.1 }, // m per noise tile (two scales) and the brightness swing
  stripes: { amount: 0.085, view_base: 0.35 }, // stripe brightness swing; the share that doesn't depend on the view
  paint: { opacity: 0.94, grain: 0.25 }, // how much paint covers, and how much grass grain shows through it
  wear: { color: 0x6b5f45, width: 1.4, amount: 0.6 }, // worn turf colour; the band's width over the hash width
  roughness: { grass: 0.95, artificial: 0.82, paint: 0.88 },
  grass: { blades: 11, clumps: 0, blade_px: [3, 10], hue: 8, light: 22, sat: 12, gaps: 0.7 }, // blades per 100 px²; spread; shade between blades
  artificial: { row_px: 5, specks: 2.2, hue: 3, light: 6 },
  fonts: {
    block: '900 {px}px "Arial Black", "Helvetica Neue", Arial, "Liberation Sans", "DejaVu Sans", sans-serif',
    serif: '700 {px}px Rockwell, "Roboto Slab", "Clarendon", Georgia, "DejaVu Serif", "Times New Roman", serif',
    sans: '700 {px}px "Helvetica Neue", Arial, "Liberation Sans", "DejaVu Sans", sans-serif',
  },
  digit_width: 0.8, // every digit fills this share of its cell's width (field numbers share one width), '1' excepted
  glyph_bold: { block: 0, serif: 0.05, sans: 0.04 }, // extra stroke (share of the font size) to thicken lighter fallbacks
  lift: 0.003, // m the decals sit above the turf (plus polygon offset)
  budget: { phone: { tris: 2000, texture_mb: 8 }, desktop: { tris: 8000, texture_mb: 40 } },
};

const MARK_ROWS = FIELD_PLAN.max_marks, MARK_COLS = 4; // per shape: bbox, A, B, colour
const hasCanvas = () => typeof document !== 'undefined' && typeof document.createElement === 'function';
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const lin = (hex) => new THREE.Color(hex); // THREE.Color from a hex number is converted to linear working space

// --- textures ------------------------------------------------------------------------------------------------------

/** Tileable value noise (single channel, 0..255) as a DataTexture: no canvas needed. */
function noiseTexture(size, seed) {
  const rng = seededRng(seed), data = new Uint8Array(size * size), acc = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let cells = 4; cells <= size / 4; cells *= 2, amp *= 0.55) {
    const g = Array.from({ length: cells * cells }, () => rng()), at = (i, j) => g[((j + cells) % cells) * cells + ((i + cells) % cells)];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells, fy = (y / size) * cells, i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const v = (at(i, j) * (1 - sx) + at(i + 1, j) * sx) * (1 - sy) + (at(i, j + 1) * (1 - sx) + at(i + 1, j + 1) * sx) * sy;
      acc[y * size + x] += v * amp;
    }
    total += amp;
  }
  for (let i = 0; i < data.length; i++) data[i] = Math.round((acc[i] / total) * 255);
  // stretch to the full range so the shader's thresholds mean the same at any size
  let lo = 255, hi = 0; for (const v of data) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i < data.length; i++) data[i] = Math.round(((data[i] - lo) / Math.max(1, hi - lo)) * 255);
  const t = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true; t.name = 'field_noise';
  return t;
}

const hsl = (hex) => { const c = new THREE.Color(hex), o = {}; c.getHSL(o, THREE.SRGBColorSpace); return o; };
const hslCss = (h, s, l, a = 1) => `hsla(${(h * 360).toFixed(1)},${(Math.max(0, Math.min(1, s)) * 100).toFixed(1)}%,${(Math.max(0, Math.min(1, l)) * 100).toFixed(1)}%,${a})`;

/** The grass (or artificial turf) tile, drawn on a canvas around the spec's colour. Tileable. */
export function grassCanvas(size, hex, kind = 'grass', seed = 1, cfg = FIELD) {
  const c = canvasOf(size, size), x = c.getContext('2d'), rng = seededRng(seed), base = hsl(hex), k = size / 512;
  x.fillStyle = hslCss(base.h, base.s, kind === 'artificial' ? base.l : base.l * cfg.grass.gaps); x.fillRect(0, 0, size, size);
  const wrap = (fn, px, py, r) => { for (const ox of [0, -size, size]) for (const oy of [0, -size, size]) { if ((ox && Math.abs(px + ox - size / 2) > size / 2 + r) || (oy && Math.abs(py + oy - size / 2) > size / 2 + r)) continue; fn(px + ox, py + oy); } };
  if (kind === 'artificial') {
    const A = cfg.artificial, row = Math.max(2, A.row_px * k);
    // tufted rows of fibre, slightly uneven
    for (let y = 0; y < size; y += row) {
      x.fillStyle = hslCss(base.h + (rng() - 0.5) * 0.01, base.s * 1.05, base.l * (0.82 + rng() * 0.08), 0.55); x.fillRect(0, y, size, Math.max(1, row * 0.35));
    }
    const n = Math.round((size * size) / 100 * 6);
    for (let i = 0; i < n; i++) { // fibre tips
      const px = rng() * size, py = rng() * size, l = base.l + (rng() - 0.45) * (A.light / 100) * 2;
      x.fillStyle = hslCss(base.h + (rng() - 0.5) * (A.hue / 360), base.s * (1.05 + rng() * 0.1), l, 0.8);
      wrap((a, b) => x.fillRect(a, b, Math.max(1, k), Math.max(1, 2 * k)), px, py, 3 * k);
    }
    const specks = Math.round((size * size) / 100 * A.specks); x.fillStyle = 'rgba(20,20,18,0.85)';
    for (let i = 0; i < specks; i++) { const px = rng() * size, py = rng() * size; wrap((a, b) => x.fillRect(a, b, Math.max(1, k), Math.max(1, k)), px, py, 2); }
  } else {
    const G = cfg.grass;
    // soft clumps, lighter and darker
    for (let i = 0; i < G.clumps; i++) {
      const px = rng() * size, py = rng() * size, r = (20 + rng() * 60) * k, dl = (rng() - 0.5) * 0.06;
      wrap((a, b) => { const g = x.createRadialGradient(a, b, 0, a, b, r); g.addColorStop(0, hslCss(base.h + (rng() - 0.5) * 0.02, base.s, base.l + dl, 0.5)); g.addColorStop(1, hslCss(base.h, base.s, base.l + dl, 0)); x.fillStyle = g; x.fillRect(a - r, b - r, 2 * r, 2 * r); }, px, py, r);
    }
    // blades: short strokes in a few colours (batched per colour)
    const tones = 14, paths = Array.from({ length: tones }, () => new Path2D()), n = Math.round((size * size) / 100 * G.blades);
    for (let i = 0; i < n; i++) {
      const p = paths[Math.floor(rng() * tones)], px = rng() * size, py = rng() * size, len = (G.blade_px[0] + rng() * (G.blade_px[1] - G.blade_px[0])) * k, a = rng() * Math.PI * 2;
      const dx = Math.cos(a) * len, dy = Math.sin(a) * len;
      wrap((u, v) => { p.moveTo(u, v); p.lineTo(u + dx, v + dy); }, px, py, len);
    }
    x.lineCap = 'round';
    paths.forEach((p, i) => {
      const t = i / (tones - 1), light = base.l * 1.08 + (t - 0.5) * 2 * (G.light / 100), hue = base.h + (((i * 7) % tones) / tones - 0.5) * (G.hue / 360) * 2;
      x.strokeStyle = hslCss(hue - (t - 0.5) * 0.01, base.s + (0.5 - t) * (G.sat / 100), light, 0.55); x.lineWidth = Math.max(1, (1 + (i % 3) * 0.4) * k); x.stroke(p);
    });
  }
  return c;
}
function canvasTexture(c, name, aniso, { repeat = false, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c); t.name = name; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  return t;
}

const GLYPHS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '<', '>'];
/** One atlas of white glyphs on clear (the shader uses only alpha): 12 cells in a row, aspect 2:3 each. */
function glyphAtlas(width, font, cfg = FIELD) {
  const cw = Math.floor(width / GLYPHS.length), ch = Math.round(cw * 1.5), c = canvasOf(cw * GLYPHS.length, ch), x = c.getContext('2d');
  const pad = Math.round(cw * 0.04);
  x.fillStyle = '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  let px = Math.round(ch * 1.1); x.font = cfg.fonts[font].replace('{px}', px);
  // fit the font: digits fill the cell's height (cap height) and stay inside its width
  const m = x.measureText('0'), capH = (m.actualBoundingBoxAscent || px * 0.72) + (m.actualBoundingBoxDescent || 0);
  px = Math.round(px * ((ch - 2 * pad) / capH)); x.font = cfg.fonts[font].replace('{px}', px);
  GLYPHS.forEach((g, i) => {
    const cx = i * cw + cw / 2;
    if (g === '<' || g === '>') { // a flat triangle, pointing along the glyph's right (>) or left (<)
      const s = g === '>' ? 1 : -1; x.beginPath(); x.moveTo(cx + s * (cw / 2 - pad), ch / 2); x.lineTo(cx - s * (cw / 2 - pad), pad); x.lineTo(cx - s * (cw / 2 - pad), ch - pad); x.closePath(); x.fill(); return;
    }
    const mm = x.measureText(g), w = mm.width, asc = mm.actualBoundingBoxAscent || px * 0.72, desc = mm.actualBoundingBoxDescent || 0;
    const target = (cw * cfg.digit_width) / Math.max(1, w), sx = g === '1' ? Math.min(1, target) : target, bold = (cfg.glyph_bold[font] || 0) * px;
    x.save(); x.translate(cx, 0); x.scale(sx, 1); x.fillText(g, 0, ch / 2 + (asc - desc) / 2);
    if (bold > 0) { x.strokeStyle = '#ffffff'; x.lineWidth = bold; x.lineJoin = 'round'; x.strokeText(g, 0, ch / 2 + (asc - desc) / 2); }
    x.restore();
  });
  return { canvas: c, cells: GLYPHS.length };
}

/** A word painted on the turf: white letters on clear, cropped to the word; maxPx is the canvas's widest side. */
function wordCanvas(text, maxPx, font, cfg = FIELD) {
  const probe = canvasOf(8, 8).getContext('2d'), f = (px) => cfg.fonts[font].replace('{px}', px);
  probe.font = f(200); const w0 = Math.max(1, probe.measureText(text).width);
  const px = Math.max(8, Math.min(Math.round((200 * maxPx * 0.96) / w0), Math.round(maxPx / 3)));
  probe.font = f(px);
  const m = probe.measureText(text), asc = m.actualBoundingBoxAscent || px * 0.72, desc = m.actualBoundingBoxDescent || 0, pad = Math.ceil(px * 0.04);
  const c = canvasOf(Math.ceil(m.width) + 2 * pad, Math.ceil(asc + desc) + 2 * pad), x = c.getContext('2d');
  x.font = f(px); x.fillStyle = '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  x.fillText(text, c.width / 2, pad + asc);
  return { canvas: c, aspect: c.width / c.height };
}

// --- shaders -------------------------------------------------------------------------------------------------------

const SHADER_COMMON = /* glsl */`
varying vec2 vField;
varying vec2 vViewXZ;
uniform sampler2D uNoise;
uniform sampler2D uGrain;
uniform float uTile, uLumMean, uPaintOpacity, uPaintGrain;
float fieldCov(float p, float lo, float hi, float fw) { fw = max(fw, 1e-5); return clamp((min(p + 0.5 * fw, hi) - max(p - 0.5 * fw, lo)) / fw, 0.0, 1.0); }
float grassGrain() {
  vec3 g = texture2D(uGrain, vField / uTile).rgb;
  return clamp(dot(g, vec3(0.2126, 0.7152, 0.0722)) / max(uLumMean, 1e-4), 0.5, 1.6);
}
`;
const VERT_DECL = /* glsl */`
varying vec2 vField;
varying vec2 vViewXZ;
`;
const VERT_BODY = /* glsl */`
vField = position.xz;
{
  vec4 fw = modelMatrix * vec4(position, 1.0);
  vec3 ax = normalize((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz), az = normalize((modelMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
  vec3 v = fw.xyz - cameraPosition;
  vViewXZ = vec2(dot(v, ax), dot(v, az));
}
`;
const TURF_FRAG = /* glsl */`
uniform highp sampler2D uMarks;
uniform int uMarkCount;
uniform float uPattern, uStripe, uStripeOrigin, uStripeAmt, uViewBase, uNatural;
uniform float uMacroScale, uMacroScale2, uMacroAmt;
uniform float uWear, uWearHalfW, uHalfL;
uniform vec3 uWearColor;
`;
// the grass tile sampled twice (the second turned and scaled) and blended by noise, so no repeat shows
const TURF_MAP = /* glsl */`
#ifdef USE_MAP
{
  vec2 uvA = vMapUv;
  vec2 uvB = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.71 + vec2(0.31, 0.67);
  float m = smoothstep(0.3, 0.7, texture2D(uNoise, vField / 13.7).r);
  diffuseColor *= mix(texture2D(map, uvA), texture2D(map, uvB), m);
}
#endif
`;
const TURF_BODY = /* glsl */`
{
  vec2 p = vField;
  vec2 fw = max(fwidth(p), vec2(1e-5));
  // large-scale variation so the tile never shows
  float n1 = texture2D(uNoise, p / uMacroScale).r * 2.0 - 1.0;
  float n2 = texture2D(uNoise, p / uMacroScale2 + 0.37).r * 2.0 - 1.0;
  diffuseColor.rgb *= 1.0 + uMacroAmt * (0.65 * n1 + 0.35 * n2);
  // mowing pattern: bands across the field (or a checker); natural grass changes with the view
  if (uPattern > 0.5) {
    float k = floor((p.y - uStripeOrigin) / uStripe);
    float par = mod(k, 2.0);
    if (uPattern > 1.5) par = mod(k + floor(p.x / uStripe + 0.5), 2.0);
    float s = par * 2.0 - 1.0;
    float tone = s;
    if (uNatural > 0.5) {
      float hv = length(vViewXZ);
      float lean = hv > 1e-3 ? vViewXZ.x / hv : 0.0;
      tone = s * (uViewBase + (1.0 - uViewBase) * lean);
    }
    // fade the bands where a pixel covers several of them (no moire far away)
    float blur = clamp(1.5 - fw.y / uStripe * 2.0, 0.0, 1.0);
    diffuseColor.rgb *= 1.0 + uStripeAmt * tone * blur;
  }
  // wear: patches between the hashes, mostly toward midfield
  if (uWear > 0.0) {
    float band = 1.0 - smoothstep(uWearHalfW, uWearHalfW + 5.0, abs(p.x));
    float along = 1.0 - smoothstep(uHalfL * 0.45, uHalfL * 1.05, abs(p.y));
    float n3 = texture2D(uNoise, p / 7.3 + 0.61).r;
    float w = uWear * band * along * smoothstep(0.42, 0.8, n3 + 0.25 * n1);
    diffuseColor.rgb = mix(diffuseColor.rgb, uWearColor * (0.8 + 0.4 * n3), clamp(w, 0.0, 0.9));
  }
  // painted shapes, filtered over the pixel's footprint
  vec3 paint = vec3(0.0); float pa = 0.0;
  for (int i = 0; i < FIELD_MARKS; i++) {
    if (i >= uMarkCount) break;
    vec4 bb = texelFetch(uMarks, ivec2(0, i), 0);
    if (p.x < bb.x - fw.x || p.y < bb.y - fw.y || p.x > bb.z + fw.x || p.y > bb.w + fw.y) continue;
    vec4 A = texelFetch(uMarks, ivec2(1, i), 0);
    vec4 B = texelFetch(uMarks, ivec2(2, i), 0);
    vec4 C = texelFetch(uMarks, ivec2(3, i), 0);
    float cov = 0.0;
    if (B.w < 0.5) {
      vec2 q = p;
      if (B.z > 1.5) { vec2 st = B.xy; vec2 c0 = 0.5 * (A.xy + A.zw); float t = dot(q - c0, st) / max(dot(st, st), 1e-6); q -= clamp(floor(t + 0.5), 0.0, B.z - 1.0) * st; }
      cov = fieldCov(q.x, A.x, A.z, fw.x) * fieldCov(q.y, A.y, A.w, fw.y);
    } else {
      vec2 d = p - A.xy; float r = length(d);
      cov = fieldCov(r, A.z - 0.5 * A.w, A.z + 0.5 * A.w, length(fw) * 0.7071);
      if (B.y - B.x < 6.2831) { float rel = mod(atan(d.y, d.x) - B.x, 6.2831853); if (rel > B.y - B.x) cov = 0.0; }
    }
    paint = paint * (1.0 - cov) + C.rgb * cov; pa = pa * (1.0 - cov) + cov;
  }
  if (pa > 0.0) {
    float g = mix(1.0, grassGrain(), uPaintGrain);
    vec3 pc = (paint / pa) * g;
    diffuseColor.rgb = mix(diffuseColor.rgb, pc, pa * uPaintOpacity);
  }
}
`;
const DECAL_BODY = /* glsl */`
{
  vec4 t = texture2D(map, vMapUv);
  #ifdef DECAL_RGB
    diffuseColor *= vec4(t.rgb, t.a);
  #else
    diffuseColor.a *= t.a;
  #endif
  diffuseColor.rgb *= mix(1.0, grassGrain(), uPaintGrain);
  diffuseColor.a *= uPaintOpacity;
}
`;

/** Add the field varyings and our code to a MeshStandardMaterial's shaders. */
function inject(mat, uniforms, defines, fragDecl, fragBody, key) {
  mat.defines = { ...(mat.defines || {}), ...defines };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${VERT_DECL}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${SHADER_COMMON}\n${fragDecl}`).replace('#include <map_fragment>', fragBody);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** The plan's marks as a float data texture: per shape a row of 4 texels (bbox, A, B, colour). */
function marksTexture(plan) {
  const data = new Float32Array(MARK_COLS * MARK_ROWS * 4), c = new THREE.Color();
  plan.marks.forEach((mk, i) => {
    const o = i * MARK_COLS * 4; let bb, A, B;
    if (mk.t === 'ring') {
      const R = mk.r + mk.w; bb = [mk.x - R, mk.z - R, mk.x + R, mk.z + R]; A = [mk.x, mk.z, mk.r, mk.w]; B = [mk.a0, mk.a1, 0, 1];
    } else {
      const ex = (mk.count - 1) * mk.step[0], ez = (mk.count - 1) * mk.step[1];
      bb = [mk.x0 + Math.min(0, ex), mk.z0 + Math.min(0, ez), mk.x1 + Math.max(0, ex), mk.z1 + Math.max(0, ez)];
      A = [mk.x0, mk.z0, mk.x1, mk.z1]; B = [mk.step[0], mk.step[1], mk.count, 0];
    }
    c.setHex(mk.color); // to linear, as the shader works
    data.set([...bb, ...A, ...B, c.r, c.g, c.b, 1], o);
  });
  const t = new THREE.DataTexture(data, MARK_COLS, MARK_ROWS, THREE.RGBAFormat, THREE.FloatType);
  t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true; t.name = 'field_marks';
  return t;
}

// --- geometry ------------------------------------------------------------------------------------------------------

/** Quads lying on the ground: [{ x, z, w, h, up, u0, u1, color }] -> one geometry (positions, uvs, colours). */
function groundQuads(items, y) {
  const pos = [], uv = [], colr = [], idx = [], c = new THREE.Color();
  items.forEach((q, i) => {
    const [ux, uz] = q.up, rx = -uz, rz = ux, hw = q.w / 2, hh = q.h / 2;
    const corners = [[-hw, -hh, q.u0, 0], [hw, -hh, q.u1, 0], [hw, hh, q.u1, 1], [-hw, hh, q.u0, 1]];
    for (const [a, b, s, t] of corners) { pos.push(q.x + rx * a + ux * b, y, q.z + rz * a + uz * b); uv.push(s, t); }
    c.setHex(q.color ?? 0xffffff); for (let k = 0; k < 4; k++) colr.push(c.r, c.g, c.b);
    // wind so the face points up (+y): (b - a) x (c - a) has y = dz1*dx2 - dx1*dz2
    const ax = -hw * rx - hh * ux, az = -hw * rz - hh * uz, bx = hw * rx - hh * ux, bz = hw * rz - hh * uz, cx = hw * rx + hh * ux, cz = hw * rz + hh * uz;
    const up = (bz - az) * (cx - ax) - (bx - ax) * (cz - az) > 0, o = i * 4;
    idx.push(...(up ? [o, o + 1, o + 2, o, o + 2, o + 3] : [o, o + 2, o + 1, o, o + 3, o + 2]));
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill([0, 1, 0]).flat(), 3));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}

// --- the builder ---------------------------------------------------------------------------------------------------

/**
 * Build a field. opts: { device: 'phone' | 'desktop' (default: this device), renderer (for its anisotropy),
 * logo (canvas / image / texture), textures: false (plain colours, as without a DOM), seed }.
 */
export function buildField(spec, opts = {}) {
  const plan = planField(spec), device = opts.device || (PHONE ? 'phone' : 'desktop'), B = BUDGETS[device] || BUDGETS.desktop;
  const look = plan.turf_look, canDraw = opts.textures !== false && hasCanvas(), seed = opts.seed ?? spec?.seed ?? 1;
  const aniso = opts.renderer?.capabilities?.getMaxAnisotropy?.() ?? FIELD.anisotropy;
  const group = new THREE.Group(); group.name = `field_${spec?.id || 'field'}`;
  const own = []; let texBytes = 0, tris = 0, draws = 0;
  const keep = (t, bytes) => { own.push(t); texBytes += bytes; return t; };

  // grass texture, sized by the device budget
  const gpx = Math.min(FIELD.grass_px[device] || FIELD.grass_px.desktop, B.pbr || Infinity);
  const grassTex = canDraw ? keep(canvasTexture(grassCanvas(gpx, look.color, look.kind, seed), 'field_grass', aniso, { repeat: true }), gpx * gpx * 4 * 4 / 3) : null;
  const noise = keep(noiseTexture(FIELD.noise_px, seed + 17), FIELD.noise_px * FIELD.noise_px * 4 / 3);
  const marks = keep(marksTexture(plan), MARK_COLS * MARK_ROWS * 16);
  const base = new THREE.Color(look.color), lumMean = grassTex ? 0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b : 1;
  const shared = {
    uNoise: { value: noise }, uGrain: { value: grassTex || noise }, uTile: { value: FIELD.tile }, uLumMean: { value: lumMean },
    uPaintOpacity: { value: FIELD.paint.opacity }, uPaintGrain: { value: grassTex ? FIELD.paint.grain : 0 },
  };

  // the turf: one quad, everything painted in its shader
  const T = plan.turf, w = T.maxX - T.minX, d = T.maxZ - T.minZ;
  const turfGeo = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate((T.minX + T.maxX) / 2, 0, (T.minZ + T.maxZ) / 2);
  const uvA = turfGeo.attributes.uv, posA = turfGeo.attributes.position;
  for (let i = 0; i < uvA.count; i++) uvA.setXY(i, posA.getX(i) / FIELD.tile, posA.getZ(i) / FIELD.tile);
  const turfMat = new THREE.MeshStandardMaterial({ color: grassTex ? 0xffffff : look.color, map: grassTex, bumpMap: FIELD.bump > 0 ? grassTex : null, bumpScale: FIELD.bump, roughness: FIELD.roughness[look.kind === 'artificial' ? 'artificial' : 'grass'], metalness: 0 });
  turfMat.name = 'field_turf';
  const turfU = {
    ...shared, uMarks: { value: marks }, uMarkCount: { value: plan.marks.length },
    uPattern: { value: { none: 0, stripes: 1, checker: 2 }[look.pattern] }, uStripe: { value: look.stripe }, uStripeOrigin: { value: look.origin },
    uStripeAmt: { value: FIELD.stripes.amount * look.strength * 2 }, uViewBase: { value: FIELD.stripes.view_base }, uNatural: { value: look.kind === 'grass' ? 1 : 0 },
    uMacroScale: { value: FIELD.macro.scale }, uMacroScale2: { value: FIELD.macro.scale2 }, uMacroAmt: { value: FIELD.macro.amount },
    uWear: { value: look.kind === 'grass' ? look.wear * FIELD.wear.amount : 0 }, uWearHalfW: { value: Math.max(3, (plan.hash_width / 2 || plan.size.width * 0.12) * FIELD.wear.width) },
    uHalfL: { value: plan.size.length / 2 }, uWearColor: { value: lin(FIELD.wear.color) },
  };
  // without a grass map, map_fragment is absent: the turf body still runs (it replaces the include)
  inject(turfMat, turfU, { FIELD_MARKS: MARK_ROWS }, TURF_FRAG, `${TURF_MAP}\n${TURF_BODY}`, 'field_turf');
  const turf = new THREE.Mesh(turfGeo, turfMat); turf.name = 'field_turf'; turf.receiveShadow = true; group.add(turf); tris += 2; draws++;

  const decalMat = (map, rgb, name) => {
    const m = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, vertexColors: !rgb, roughness: FIELD.roughness.paint, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    m.name = name; return inject(m, shared, rgb ? { DECAL_RGB: 1 } : {}, '', DECAL_BODY, `field_decal_${rgb ? 'rgb' : 'a'}`);
  };
  const decal = (geo, mat, name) => { const m = new THREE.Mesh(geo, mat); m.name = name; m.receiveShadow = true; m.renderOrder = 1; group.add(m); tris += geo.index.count / 3; draws++; return m; };

  // numbers and arrows: one atlas, one draw
  if (plan.glyphs.length && canDraw) {
    const font = spec?.numbers?.font in FIELD.fonts ? spec.numbers.font : 'block';
    const apx = FIELD.atlas_px[device] || FIELD.atlas_px.desktop, { canvas } = glyphAtlas(apx, font);
    const atlas = keep(canvasTexture(canvas, 'field_glyphs', aniso), canvas.width * canvas.height * 4 * 4 / 3);
    const cell = 1 / GLYPHS.length;
    const items = plan.glyphs.map((g) => { const i = Math.max(0, GLYPHS.indexOf(g.ch)); return { ...g, u0: i * cell, u1: (i + 1) * cell }; });
    decal(groundQuads(items, FIELD.lift), decalMat(atlas, false, 'field_numbers'), 'field_numbers');
  }
  // words in the end zones
  if (canDraw) for (const t of plan.texts) {
    const font = t.font in FIELD.fonts ? t.font : 'block', W = FIELD.text_px[device] || FIELD.text_px.desktop, wc = wordCanvas(t.text, W, font);
    const tex = keep(canvasTexture(wc.canvas, `field_${t.id}`, aniso), wc.canvas.width * wc.canvas.height * 4 * 4 / 3);
    const fullW = Math.min(t.max_w, t.h * wc.aspect); // too long: the letters squeeze, as painters do
    decal(groundQuads([{ x: t.x, z: t.z, w: fullW, h: t.h, up: t.up, u0: 0, u1: 1, color: t.color }], FIELD.lift), decalMat(tex, false, `field_${t.id}`), `field_${t.id}`);
  }
  // the logo slot
  let logoMesh = null, logoTex = null;
  const setLogo = (pic) => {
    if (logoMesh) { group.remove(logoMesh); logoMesh.geometry.dispose(); logoMesh.material.dispose(); if (logoTex?.userData.fieldOwned) logoTex.dispose(); logoMesh = null; logoTex = null; tris -= 2; draws--; }
    if (!pic || !plan.logo) return null;
    logoTex = pic.isTexture ? pic : Object.assign(new THREE.Texture(pic), { needsUpdate: true, colorSpace: THREE.SRGBColorSpace, anisotropy: aniso });
    if (!pic.isTexture) logoTex.userData.fieldOwned = true;
    const L = plan.logo, im = logoTex.image, aspect = im?.width && im?.height ? im.width / im.height : 1;
    const wq = aspect >= 1 ? L.size : L.size * aspect, hq = aspect >= 1 ? L.size / aspect : L.size;
    logoMesh = decal(groundQuads([{ x: L.x, z: L.z, w: wq, h: hq, up: L.up, u0: 0, u1: 1 }], FIELD.lift * 0.5), decalMat(logoTex, true, 'field_logo'), 'field_logo');
    return logoMesh;
  };
  if (opts.logo) setLogo(opts.logo);

  const budget = FIELD.budget[device] || FIELD.budget.desktop;
  const stats = { get tris() { return tris; }, get draws() { return draws; }, texture_bytes: Math.round(texBytes), budget, device,
    get over() { return tris > budget.tris || texBytes > budget.texture_mb * 1048576; } };
  return {
    group, plan, turf, stats, setLogo,
    /** Turf shader uniforms, for a game that tunes the look live (stripe strength, wear, paint). */
    uniforms: turfU,
    dispose() {
      setLogo(null);
      group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); for (const m of [].concat(o.material)) m.dispose(); } });
      for (const t of own) t.dispose();
      group.clear();
    },
  };
}
