// The designer's 2D stage, for builds without 3D or the street's assets (the offline Play build): a drawn front view
// that follows the proportions, the head, eyes and ears, and every colour. No three.js and no file loading, so the
// Play bundle stays free of network code.
import { controlValue, hexToHsl, hslToHex } from '../../vendor/3d_engine/character_spec.js';
import { WB_CONTROLS } from './controls.js';

export const STAGE2D = { bg: '#1d2026', floor: '#2a2e35', baseSkin: '#c68e65', baseHair: '#4a3324', baseSuit: '#4a4f5a', baseShoes: '#1b1a19', pad: 0.08 };

export function createStage(host, o = {}) {
  const C = STAGE2D, cv = document.createElement('canvas'); cv.className = 'dz-canvas'; host.prepend(cv);
  const cx = cv.getContext('2d');
  let spec = null, tab = 'body', face = false, alive = true, raf = 0, sway = 0, dragX = null, turn = 0;
  const V = (id) => controlValue(spec, WB_CONTROLS.find((c) => c.id === id));
  const shift = (hex, h, s, l) => { const x = hexToHsl(hex); return hslToHex((x.h + h + 1) % 1, Math.min(1, x.s * s), Math.min(0.97, x.l * l)); };
  const mix = (a, b, t) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); const A = p(a), B = p(b); return `#${A.map((x, i) => Math.round(x + (B[i] - x) * t).toString(16).padStart(2, '0')).join('')}`; };
  const keep = (hex, base) => (/^#f{6}$/i.test(hex) ? base : hex);
  cv.addEventListener('pointerdown', (e) => { dragX = e.clientX; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', (e) => { if (dragX == null) return; turn = Math.max(-1, Math.min(1, turn + (e.clientX - dragX) / 200)); dragX = e.clientX; });
  cv.addEventListener('pointerup', () => { dragX = null; });
  function draw() {
    if (!alive) return; raf = requestAnimationFrame(draw); sway += 0.02;
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = host.clientWidth || 1, h = host.clientHeight || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.fillStyle = C.bg; cx.fillRect(0, 0, w, h);
    if (!spec) return;
    const faceTab = face || ['head', 'face', 'eyes', 'nose', 'mouth', 'ears'].includes(tab), H = h * (1 - 2 * C.pad), s = (faceTab ? 3.2 : 1) * H / 2.1;
    const tall = 1 + 0.12 * V('height'), wide = 1 + 0.16 * V('weight') + 0.07 * V('muscle'), sq = Math.cos(turn * 0.9);
    const head = 0.11 * V('b_head') * (1 + 0.08 * V('head_width')), headH = head * (1 + 0.08 * V('head_height')), neck = 0.08 * V('b_neck') * (1 + 0.1 * V('neck_length'));
    const torso = 0.52 * V('b_torso') * tall, shoulders = 0.2 * (1 + 0.1 * V('shoulders')) * wide * V('b_clavicle'), hips = 0.16 * (1 + 0.1 * V('hips')) * wide;
    const arm = 0.3 * V('b_upperarm') * tall, fore = 0.27 * V('b_forearm') * tall, thigh = 0.44 * V('b_thigh') * tall, shin = 0.42 * V('b_shin') * tall;
    const limbW = 0.05 * wide * V('b_arm_girth'), legW = 0.07 * wide * V('b_leg_girth'), hand = 0.05 * V('b_hand'), foot = 0.09 * V('b_foot');
    const legs = thigh + shin, total = legs + torso + neck + 2 * headH;
    const ox = w / 2, floorY = faceTab ? h * 0.5 + s * (total - headH) : h * (1 - C.pad), X = (x) => ox + x * s * sq, Y = (y) => floorY - y * s;
    const skin = shift(mix(C.baseSkin, V('skin'), V('skin_mix')), V('skin_hue'), V('skin_sat'), V('skin_light'));
    const suit = keep(V('suit_color'), C.baseSuit), shoes = keep(V('shoes_color'), C.baseShoes), hair = keep(V('hair_color'), C.baseHair);
    cx.fillStyle = C.floor; cx.beginPath(); cx.ellipse(ox, floorY + 4, 0.5 * s, 0.06 * s, 0, 0, Math.PI * 2); cx.fill();
    const limb = (x0, y0, x1, y1, r, col) => { cx.strokeStyle = col; cx.lineWidth = Math.max(2, 2 * r * s); cx.lineCap = 'round'; cx.beginPath(); cx.moveTo(X(x0), Y(y0)); cx.lineTo(X(x1), Y(y1)); cx.stroke(); };
    const hipY = legs, shY = legs + torso, a = Math.sin(sway) * 0.02;
    for (const sd of [-1, 1]) { limb(sd * hips * 0.5, hipY, sd * hips * 0.55, shin, legW, suit); limb(sd * hips * 0.55, shin, sd * hips * 0.55, 0.04, legW * 0.85, suit); limb(sd * hips * 0.55, 0.03, sd * (hips * 0.55 + foot * 0.4), 0.02, 0.04 * V('b_foot'), shoes); }
    cx.fillStyle = suit; cx.beginPath(); cx.moveTo(X(-shoulders), Y(shY)); cx.lineTo(X(shoulders), Y(shY)); cx.lineTo(X(hips), Y(hipY)); cx.lineTo(X(-hips), Y(hipY)); cx.closePath(); cx.fill();
    for (const sd of [-1, 1]) { const ex = sd * (shoulders + 0.03), ey = shY - arm; limb(sd * shoulders, shY - 0.02, ex + sd * a, ey, limbW, suit); limb(ex + sd * a, ey, ex + sd * 0.02, ey - fore, limbW * 0.85, suit); cx.fillStyle = skin; cx.beginPath(); cx.arc(X(ex + sd * 0.02), Y(ey - fore - hand * 0.6), hand * s, 0, Math.PI * 2); cx.fill(); }
    limb(0, shY, 0, shY + neck, 0.045 * (1 + 0.1 * V('neck_girth')), skin);
    const hy = shY + neck + headH, ear = 0.035 * (1 + 0.25 * V('ear_size')), point = Math.max(0, V('ear_elf') * 0.6 + V('ear_pointed') * 0.3 + V('cat_ears') * 0.8);
    for (const sd of [-1, 1]) { cx.fillStyle = skin; cx.beginPath(); cx.moveTo(X(sd * head * 0.9), Y(hy + ear)); cx.lineTo(X(sd * (head + ear * (1 + 0.3 * V('ear_out')))), Y(hy + ear * (1 + point))); cx.lineTo(X(sd * head * 0.9), Y(hy - ear)); cx.closePath(); cx.fill(); }
    cx.fillStyle = skin; cx.beginPath(); cx.ellipse(ox, Y(hy), head * s * sq, headH * s, 0, 0, Math.PI * 2); cx.fill();
    cx.fillStyle = hair; cx.beginPath(); cx.ellipse(ox, Y(hy + headH * 0.35), head * 1.05 * s * sq, headH * 0.75 * s, 0, Math.PI, 0); cx.fill();
    if (V('hair_length') > 1.2) { cx.fillRect(X(-head * 1.05), Y(hy + headH * 0.35), head * 2.1 * s * sq, (V('hair_length') - 1) * 0.15 * s); }
    const eye = 0.018 * (1 + 0.35 * V('eye_size')), sp = 0.045 * (1 + 0.25 * V('eye_spacing')), ey2 = hy + 0.01 * (1 + V('eye_height'));
    for (const sd of [-1, 1]) { cx.fillStyle = keep(V('sclera'), '#f2efe9'); cx.beginPath(); cx.ellipse(X(sd * sp), Y(ey2), eye * s * sq, eye * 0.75 * s, sd * 0.15 * V('eye_tilt'), 0, Math.PI * 2); cx.fill(); cx.fillStyle = keep(V('iris'), '#4a3a2a'); cx.beginPath(); cx.arc(X(sd * sp), Y(ey2), eye * 0.5 * V('iris_size') * s, 0, Math.PI * 2); cx.fill(); }
    cx.strokeStyle = V('lips_mix') > 0.2 ? V('lips') : shift(skin, 0, 1, 0.75); cx.lineWidth = Math.max(1.5, 0.006 * s * (1 + 0.3 * V('lower_lip'))); cx.beginPath(); cx.moveTo(X(-0.03 * (1 + 0.3 * V('mouth_width'))), Y(hy - headH * 0.5)); cx.quadraticCurveTo(ox, Y(hy - headH * 0.5 - 0.01 * V('mouth_corners')), X(0.03 * (1 + 0.3 * V('mouth_width'))), Y(hy - headH * 0.5)); cx.stroke();
    if (V('tail') > 0) limb(0, hipY - 0.05, 0.12 + V('tail') * 0.3, hipY - 0.2 - V('tail') * 0.25, 0.025, keep(V('tail_color'), '#5a3d2b'));
  }
  raf = requestAnimationFrame(draw);
  return {
    kind: '2d', loaded: true,
    async load(s) { spec = s; },
    apply(s) { spec = s; },
    set(x) { if ('tab' in x) tab = x.tab; if ('face' in x) face = x.face; },
    note: () => 'A drawn stand-in: shapes, faces and clothes show on the 3D street (web build)',
    dispose() { alive = false; cancelAnimationFrame(raf); cv.remove(); },
  };
}
