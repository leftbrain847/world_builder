// vendor/3d_engine is a generated copy of the shared engine: a hand edit there fails here. Change the engine and re-vendor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkVendor } from '../vendor/3d_engine/check_vendor.mjs';

test('vendor/3d_engine matches its VERSION.json manifest', () => {
  const r = checkVendor(new URL('../vendor/3d_engine/', import.meta.url));
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
});
