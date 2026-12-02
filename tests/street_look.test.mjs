// Phones draw the street without bloom and with the grade folded into the tone output (web/street3d.js foldGrade):
// the folded shader grades after tone mapping and the sRGB transfer, as the engine's separate grade pass did.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LOOK } from '../vendor/3d_engine/index.js';
const { foldGrade, PHONE_LOOK } = await import('../web/street3d.js');

test('the grade folds into the output pass: its uniforms, after the sRGB transfer', () => {
  const p = foldGrade(new OutputPass(), LOOK.grade), f = p.material.fragmentShader;
  for (const k of Object.keys(LOOK.grade)) { assert.equal(p.uniforms[k].value, LOOK.grade[k]); assert.equal(p.material.uniforms[k], p.uniforms[k], `${k} reaches the shader`); }
  assert.match(f, /uniform float sat, contrast, warm, vig;/);
  assert.ok(f.indexOf('smoothstep(0.35, 0.85, d)') > f.indexOf('sRGBTransferOETF'), 'graded after the sRGB transfer');
  assert.equal(f.trim().at(-1), '}');
  assert.equal((f.match(/void main\(\)/g) ?? []).length, 1);
});

test('phones skip bloom', () => { assert.equal(PHONE_LOOK.bloom, false); assert.equal(PHONE_LOOK.foldGrade, true); });

test('phone shadows: PCF, redrawn every few frames, at once when the box moves far, the sun turns or the scene changes', async () => {
  const THREE = await import('three');
  const { shadowClock, PHONE_SHADOWS: C } = await import('../web/street3d.js');
  const r = { shadowMap: { type: null, autoUpdate: true, needsUpdate: false } };
  const s = shadowClock(r, C, true), sun = new THREE.Vector3(0.3, 0.8, 0.2).normalize(), scene = {};
  assert.equal(r.shadowMap.type, THREE.PCFShadowMap); assert.equal(r.shadowMap.autoUpdate, false);
  const frames = (k, at = { x: 0, z: 0 }, dir = sun, sc = scene) => { let n = 0; for (let i = 0; i < k; i++) { r.shadowMap.needsUpdate = false; s.frame(at, dir, sc); if (r.shadowMap.needsUpdate) n++; } return n; };
  frames(1);
  assert.equal(frames(C.every * 10), 10, 'once every C.every frames');
  r.shadowMap.needsUpdate = false; s.frame({ x: C.move + 0.5, z: 0 }, sun, scene); assert.ok(r.shadowMap.needsUpdate, 'the box moved');
  r.shadowMap.needsUpdate = false; s.frame({ x: C.move + 0.5, z: 0 }, new THREE.Vector3(0.5, 0.6, 0.2).normalize(), scene); assert.ok(r.shadowMap.needsUpdate, 'the sun turned');
  r.shadowMap.needsUpdate = false; s.frame({ x: C.move + 0.5, z: 0 }, new THREE.Vector3(0.5, 0.6, 0.2).normalize(), {}); assert.ok(r.shadowMap.needsUpdate, 'another scene');
  const d = { shadowMap: { type: null, autoUpdate: true } }; shadowClock(d, C, false);
  assert.equal(d.shadowMap.type, THREE.PCFSoftShadowMap); assert.equal(d.shadowMap.autoUpdate, true, 'desktop: every frame, soft');
});
