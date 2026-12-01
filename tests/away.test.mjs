import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayTicks } from '../web/away.js';

const A = { minSeconds: 90, ticksPerSecond: 0.5, maxDays: 3 };
test('short breaks pass no time; longer ones pass time at half speed up to a cap', () => {
  assert.equal(awayTicks(30, A, 144), 0);
  assert.equal(awayTicks(600, A, 144), 300);
  assert.equal(awayTicks(10 * 3600, A, 144), 3 * 144);
  assert.equal(awayTicks(NaN, A, 144), 0);
});
