// Guests: invited friends, neighbors walking by, and everyone leaving again.
import { SIM } from './config.js';
import { chance, randInt, pick } from './rng.js';
import { emit, fullName, lotEntry, presentOn } from './world.js';
import { nearestOpen } from './grid.js';
import { makeOrder, endAction } from './actions.js';
import { canVisit } from './interactions.js';
import { hourOf } from './clock.js';
import { goAway } from './careers.js';

export function scheduleVisit(world, nid, lotId, { inviter = null, stay = SIM.visitors.inviteStay } = {}) {
  if (!nid || !world.neighbors[nid]) return false;
  world.pending.push({ at: world.t + SIM.visitors.inviteArrivesIn, kind: 'visit', who: nid, lot: lotId, stay, inviter });
  const nb = world.neighbors[nid];
  if (inviter) emit(world, 'invite', inviter, { with: nid });
  return true;
}

export function arrive(world, nid, lotId, stay, inviter = null) {
  const nb = world.neighbors[nid];
  if (!nb || !canVisit(world, nid) || !world.lots[lotId]) return false;
  const entry = lotEntry(world, lotId);
  nb.at = lotId;
  nb.visit = { lot: lotId, until: world.t + stay, inviter };
  nb.pos = { x: entry.x, z: entry.z, level: 0 };
  nb.prev = { x: entry.x, z: entry.z };
  nb.path = []; nb.action = null; nb.queue = []; nb.holding = null;
  // visitors arrive reasonably fresh
  for (const n of ['hunger', 'energy', 'bladder', 'hygiene']) nb.needs[n] = Math.max(nb.needs[n], 55);
  const lot = world.lots[lotId];
  const inside = nearestOpen(world, lotId, 0, { x: lot.w / 2, z: lot.d / 2 + 1 });
  nb.queue.push(makeOrder(world, nb, 'wander', { kind: 'self' }, 'auto', { pt: inside, dur: 2, anim: 'wave' }));
  emit(world, 'visitor', nid, { lot: lotId, invited: !!inviter });
  return true;
}

export function sendHome(world, nb, run = false) {
  if (!nb.visit || nb.visit.leaving) return;
  nb.visit.leaving = true;
  if (nb.action) endAction(world, nb, 'leaving');
  nb.queue = [makeOrder(world, nb, 'leave_lot', { kind: 'self' }, 'auto', { pt: lotEntry(world, nb.at), then: 'home', run })];
}

// leave_lot finished: work/school -> away; guests -> gone home
export function leftLot(world, nb, then) {
  if (then === 'work' || then === 'school') {
    goAway(world, nb, then);
    return;
  }
  if (then === 'home') {
    nb.visit = null;
    nb.at = null;
    nb.path = [];
    nb.queue = [];
    nb.action = null;
  }
}

// every tick for guests on the active lot
export function visitorTick(world, nb) {
  if (!nb.visit) return;
  if (nb.visit.leaving) {
    // the walk out was interrupted (a fire, a panic): head out again
    if (nb.action?.base !== 'leave_lot' && !nb.queue.some((q) => q.base === 'leave_lot')) {
      nb.visit.leaving = false;
      sendHome(world, nb);
    }
    return;
  }
  const tired = nb.needs.energy < 15 || nb.needs.hunger < 12 || nb.needs.bladder < 8;
  if (world.t >= nb.visit.until || tired) {
    emit(world, 'visitor_leaves', nb.id);
    sendHome(world, nb);
  }
}

// hourly: sometimes someone walks by
export function maybeWalkby(world, lotId) {
  const V = SIM.visitors;
  const h = hourOf(world.t);
  if (h < V.walkbyHours[0] || h >= V.walkbyHours[1]) return;
  if (!chance(world, V.walkbyChancePerHour)) return;
  const guests = presentOn(world, lotId).filter((n) => n.visit);
  if (guests.length >= 2) return;
  const pool = Object.values(world.neighbors).filter((n) => canVisit(world, n.id) && n.at !== lotId && (n.age === 'adult' || n.age === 'elder' || n.age === 'teen'));
  if (!pool.length) return;
  const who = pick(world, pool);
  arrive(world, who.id, lotId, randInt(world, V.walkbyStay[0], V.walkbyStay[1]));
}
