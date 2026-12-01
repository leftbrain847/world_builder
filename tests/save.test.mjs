import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shapeSignature } from '../scripts/save_shape.mjs';

// Old saved worlds are loaded as-is only when the save version matches. If the world's shape changes
// (new fields on beings, tuning or state), bump it: `node scripts/save_shape.mjs --write`.
test('the saved-world version matches the world shape', () => {
  const rec = JSON.parse(readFileSync(new URL('../web/save_shape.json', import.meta.url), 'utf8'));
  assert.equal(shapeSignature(), rec.signature, 'world shape changed: run node scripts/save_shape.mjs --write');
});
