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
