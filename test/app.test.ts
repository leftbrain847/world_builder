import { describe, expect, it } from 'vitest';
import { app } from '../src/app';
import config from '../app.config.json';

describe('platform contract', () => {
  it('registers under the app id and has no server-side game', () => {
    expect(app.id).toBe(config.id);
    expect(app.solo).toBeUndefined();
    expect(app.parseInput('anything')).toBeNull();
  });
});

describe('the simulation still runs where the client will run it', () => {
  it('a fresh Boomtown has 50+ people and advances a day without throwing', async () => {
    const { createWorld, step, TICKS_PER_DAY } = await import('../engine/mold.js');
    const { boomtown } = await import('../lens/boomtown.js');
    const st = createWorld(boomtown, 'vitest');
    expect(st.beings.length).toBeGreaterThanOrEqual(50);
    for (let i = 0; i < TICKS_PER_DAY; i++) step(st, boomtown);
    expect(st.events.length).toBeGreaterThan(0);
  });
});
