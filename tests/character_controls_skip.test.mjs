// The designer offers the engine's controls minus the ones this game can't draw yet (WB_SKIP in web/character/controls.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WB_CONTROLS, WB_SKIP, WB_EXTRA } from '../web/character/controls.js';
import { CHARACTER_CONTROLS } from '../vendor/3d_engine/character_controls.js';

test('skipped engine controls are left out of the designer, and every skipped id is still an engine control', () => {
  const engine = CHARACTER_CONTROLS.map((c) => c.id), ours = WB_CONTROLS.map((c) => c.id);
  assert.deepEqual(WB_SKIP.filter((id) => !engine.includes(id)), [], 'a skipped id the engine no longer has: drop it from WB_SKIP');
  assert.deepEqual(ours.filter((id) => WB_SKIP.includes(id)), []);
  assert.equal(ours.length, engine.length - WB_SKIP.length + WB_EXTRA.length, 'everything else stays');
});
