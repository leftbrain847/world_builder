import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coachState, COACH_STEPS } from '../web/coach.js';

const world = (m = {}) => ({ meta: { ...m } });
test('the coach walks the verbs in order and finishes', () => {
  let c = { looked: false, nudges: [], world: world() };
  assert.equal(coachState(c).next.id, 'look');
  c.looked = true;
  assert.equal(coachState(c).next.id, 'take');
  c.nudges.push({ type: 'possess' }, { type: 'walk' });
  assert.equal(coachState(c).next.id, 'act');
  c.nudges.push({ type: 'act' });
  c.world.meta.momentsDone = 1;
  assert.equal(coachState(c).next.id, 'road');
  c.nudges.push({ type: 'ambition', arc: null });
  assert.equal(coachState(c).next.id, 'road', 'clearing a road is not choosing one');
  c.nudges.push({ type: 'ambition', arc: 'saint' });
  const s = coachState(c);
  assert.ok(s.finished);
  assert.equal(s.done, COACH_STEPS.length);
});
test('steps done out of order still count', () => {
  const s = coachState({ looked: false, nudges: [{ type: 'act' }, { type: 'walk' }], world: world() });
  assert.equal(s.done, 2);
  assert.equal(s.next.id, 'look');
});
