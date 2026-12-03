// The action runner: orders in a queue become actions made of stages; each stage walks to a spot, then does.
// nb.action = { uid, id, base, arg, target, by, label, stages, stage, phase: 'walk'|'do', anim, elapsed, data, ... }
// nb.queue  = pending orders [{ uid, id, base, arg, target, by, label }]
import { moodText, status, reasonText } from './text.js';
import { SIM } from './config.js';
import { dist, clamp } from './util.js';
import { itemOf, emit, fullName, traitsOf, presentOn } from './world.js';
import { INTERACTIONS, labelOf } from './interactions.js';
import { spotPoint, spotFacing, centerOf, angleTo, pathBetween, nearestOpen, gridFor, spotIsOn } from './grid.js';
import { freeSpots, reserve, release, closestSpot } from './objects.js';
import { addNeed } from './needs.js';
import { addMoodlet } from './mood.js';
import { practice } from './skills.js';
import { noteDeed } from './wants.js';
import { moodLabel } from './mood.js';

const QUEUE_MAX = 8;

export function splitId(id) {
  const i = id.indexOf(':');
  return i < 0 ? { base: id, arg: null } : { base: id.slice(0, i), arg: id.slice(i + 1) };
}

export function makeCtx(world, nb, order) {
  const { base, arg } = order.base ? order : splitId(order.id);
  const target = order.target || { kind: 'self' };
  const ctx = { world, nb, order: order.order || order, base, arg: order.arg ?? arg, target, obj: null, item: null, other: null };
  if (target.kind === 'object') {
    ctx.obj = world.objects[target.id] || null;
    ctx.item = ctx.obj ? itemOf(world, ctx.obj) : null;
  } else if (target.kind === 'neighbor') {
    ctx.other = world.neighbors[target.id] || null;
  }
  return ctx;
}

// why nb can not do this (null = can)
export function availability(def, ctx) {
  const { nb } = ctx;
  if (!def) return 'unknown_action';
  if (def.ages && !def.ages.includes(nb.age)) return nb.age === 'child' || nb.age === 'baby' ? 'too_young' : 'wrong_age';
  if (ctx.target.kind === 'object') {
    if (!ctx.obj || !ctx.item) return 'gone';
    if (ctx.obj.lot !== nb.at) return 'not_here';
    const listed = (ctx.item.interactions || []).includes(def.id);
    if (!listed && !(def.implicit && def.applies?.(ctx.obj, ctx.world))) return 'not_available';
  }
  if (ctx.target.kind === 'neighbor') {
    if (!ctx.other || ctx.other.deceased) return 'gone';
    if (ctx.other.at !== nb.at || ctx.other.away) return 'not_here';
    if (def.applies && !def.applies(ctx.other)) return 'not_available';
  }
  return def.check ? def.check(ctx) : null;
}

export function makeOrder(world, nb, id, target, by = 'player', extra = {}) {
  const { base, arg } = splitId(id);
  const order = { uid: world.nextId++, id, base, arg, target: target || { kind: 'self' }, by, ...extra };
  const def = INTERACTIONS[base];
  try { order.label = def ? labelOf(def, makeCtx(world, nb, order)) : id; } catch { order.label = id; }
  return order;
}

// put an order at the front of the queue (a game chains steps this way, e.g. make something, then use it)
export function chainOrder(world, nb, id, target, by = 'auto') {
  nb.queue.unshift(makeOrder(world, nb, id, target, by));
}

// player order. Returns { ok, reason }
export function enqueue(world, nid, id, target, { front = false, by = 'player' } = {}) {
  const nb = world.neighbors[nid];
  if (!nb || nb.deceased) return { ok: false, reason: 'unknown_neighbor' };
  if (nb.age === 'baby') return { ok: false, reason: 'baby' };
  if (nb.queue.length >= QUEUE_MAX) return { ok: false, reason: 'queue_full' };
  const order = makeOrder(world, nb, id, target, by);
  const def = INTERACTIONS[order.base];
  if (!def || def.hidden) return { ok: false, reason: 'unknown_action' };
  const reason = availability(def, makeCtx(world, nb, order));
  if (reason) return { ok: false, reason };
  if (front) nb.queue.unshift(order); else nb.queue.push(order);
  // a player order takes over from free will
  if (by === 'player' && SIM.autonomy.playerOverridesAuto && nb.action && nb.action.by === 'auto' && !INTERACTIONS[nb.action.base]?.uninterruptible) {
    endAction(world, nb, 'cancelled');
  }
  return { ok: true, uid: order.uid };
}

// index 0 = the current action when there is one, then the queue
export function cancel(world, nid, index) {
  const nb = world.neighbors[nid];
  if (!nb) return false;
  let i = index;
  if (nb.action) {
    if (i === 0) {
      if (INTERACTIONS[nb.action.base]?.uninterruptible) return false;
      endAction(world, nb, 'cancelled');
      return true;
    }
    i -= 1;
  }
  if (i < 0 || i >= nb.queue.length) return false;
  nb.queue.splice(i, 1);
  return true;
}

export function queueOf(world, nid) {
  const nb = world.neighbors[nid];
  if (!nb) return [];
  const out = [];
  if (nb.action) {
    const def = INTERACTIONS[nb.action.base];
    out.push({
      uid: nb.action.uid, id: nb.action.id, label: nb.action.label, current: true, by: nb.action.by,
      progress: actionProgress(nb.action), anim: nb.action.anim, cancellable: !def?.uninterruptible && !def?.hidden,
    });
  }
  for (const q of nb.queue) out.push({ uid: q.uid, id: q.id, label: q.label, current: false, by: q.by, progress: 0, cancellable: true });
  return out;
}

function actionProgress(act) {
  const n = act.stages.length;
  const st = act.stages[act.stage];
  if (!st) return 0;
  const within = act.phase === 'do' && st.dur ? clamp(act.elapsed / st.dur, 0, 1) : 0;
  return clamp((act.stage + within) / n, 0, 1);
}

// a short description of what a neighbor is doing, for the UI
export function describe(world, nid) {
  const nb = world.neighbors[nid];
  if (!nb) return '';
  if (nb.deceased) return status('deceased');
  if (nb.away) return status(nb.away.kind === 'work' || nb.away.kind === 'school' ? nb.away.kind : 'away');
  if (!nb.action) return moodText(moodLabel(nb.mood).id);
  return nb.action.label || nb.action.id;
}

// ---------------------------------------------------------------- running

export function beginOrder(world, nb, order) {
  const def = INTERACTIONS[order.base];
  const ctx = makeCtx(world, nb, order);
  if (def?.resolveArg && !ctx.arg) { ctx.arg = def.resolveArg(ctx); order.arg = ctx.arg; }
  let reason = availability(def, ctx);
  if (!reason && order.by === 'player' && !def.noRefuse && !def.urgent && (def.category === 'chore' || def.category === 'skill') && nb.mood < SIM.mood.refuseBelow) {
    reason = 'too_unhappy';
  }
  if (reason) return fail(world, nb, order, reason);
  let stages = def.plan ? def.plan(ctx) : [{ obj: ctx.obj?.id, dur: 10, anim: def.anim }];
  if (typeof stages === 'string') return fail(world, nb, order, stages);
  if (!stages || !stages.length) return fail(world, nb, order, 'cannot_now');
  stages = stages.map((s) => ({ ...s }));
  const mainIdx = stages.findIndex((s) => s.main);
  const act = {
    uid: order.uid, id: order.id, base: order.base, arg: ctx.arg, target: order.target, by: order.by, label: order.label,
    stages, stage: -1, main: mainIdx >= 0 ? mainIdx : stages.length - 1, phase: 'walk', anim: 'idle', elapsed: 0,
    data: {}, order, started: world.t, doSince: null, partner: order.partner || null, sleeping: false, decayMul: null, repaths: 0,
  };
  nb.action = act;
  if (def.start) {
    const r = def.start(ctx, act);
    if (r) { nb.action = null; return fail(world, nb, order, r); }
  }
  return nextStage(world, nb);
}

function fail(world, nb, order, reason) {
  if (order.by === 'player') emit(world, 'cant', nb.id, { action: order.label || order.id, reason: reasonText(reason), code: reason });
  nb.thinkAt = world.t + 1;
  return false;
}

function nextStage(world, nb) {
  const act = nb.action;
  release(world, nb.id);
  act.stage++;
  if (act.stage >= act.stages.length) { finishAction(world, nb); return true; }
  const st = act.stages[act.stage];
  act.elapsed = 0;
  act.sleeping = false;
  act.decayMul = null;
  act.repaths = 0;
  const dest = resolveStage(world, nb, st);
  if (!dest) {
    const order = { by: act.by, label: act.label, id: act.id };
    nb.action = null;
    fail(world, nb, order, 'no_route');
    return false;
  }
  st.goal = dest.goal;
  st.faceAngle = dest.face;
  st.spotId = dest.spotId || null;
  if (st.obj && dest.spotId) reserve(world.objects[st.obj], dest.spotId, nb.id);
  const path = pathBetween(world, nb.at, nb.pos.level || 0, nb.pos, dest.goal);
  nb.climb = null;
  if (!path) {
    release(world, nb.id);
    const order = { by: act.by, label: act.label, id: act.id };
    nb.action = null;
    fail(world, nb, order, 'no_route');
    return false;
  }
  nb.path = path;
  if ((dist(nb.pos, dest.goal) < SIM.move.arriveEps && sameLevel(nb.pos, dest.goal)) || !path.length) arrive(world, nb);
  else { act.phase = 'walk'; act.anim = st.run ? 'run' : 'walk'; }
  return true;
}

const levelOf = (p, dflt = 0) => p?.level ?? dflt;
const sameLevel = (a, b) => levelOf(a) === levelOf(b, levelOf(a));

// where a stage happens: { goal: {x, z, level}, face, spotId }
function resolveStage(world, nb, st) {
  const here = nb.pos.level || 0;
  if (st.here) return { goal: { x: nb.pos.x, z: nb.pos.z, level: here }, face: nb.facing };
  if (st.pt) {
    const level = levelOf(st.pt, here);
    const p = nearestOpen(world, nb.at, level, st.pt);
    return { goal: { x: st.pt.x, z: st.pt.z, ...(gridOpen(world, nb, { ...st.pt, level }) ? {} : p), level }, face: nb.facing };
  }
  if (st.neighbor) {
    const other = world.neighbors[st.neighbor];
    if (!other || other.at !== nb.at) return null;
    return { goal: besideNeighbor(world, nb, other), face: null };
  }
  if (st.obj) {
    const obj = world.objects[st.obj];
    if (!obj) return null;
    const item = itemOf(world, obj);
    let spot = null;
    if (st.spot) spot = freeSpots(world, obj, nb.id).find((s) => s.id === st.spot) || null;
    if (!spot) spot = closestSpot(world, obj, nb.id, nb.pos, st.spots);
    // no spot of the wanted kind (cleaning a toilet you would normally sit on): stand in front of it
    if (!spot && st.spots) {
      const [w, d] = item?.footprint || [1, 1];
      const u = obj.state?.users?._front;
      if (!u || u === nb.id || !world.neighbors[u]?.action) spot = { id: '_front', x: w / 2, z: d + 0.45 };
    }
    if (!spot) return null;
    const level = obj.level || 0;
    let goal = { ...spotPoint(obj, item, spot), level };
    if (st.standOff) {
      const c = centerOf(obj, item);
      const dx = goal.x - c.x, dz = goal.z - c.z;
      const len = Math.hypot(dx, dz) || 1;
      goal = { x: c.x + (dx / len) * (len + st.standOff - 0.45), z: c.z + (dz / len) * (len + st.standOff - 0.45), level };
      if (!gridOpen(world, nb, goal)) goal = { ...spotPoint(obj, item, spot), level };
    }
    const face = st.face ? angleTo(goal, st.face) : st.standOff ? angleTo(goal, centerOf(obj, item)) : spotFacing(obj, item, spot);
    return { goal, face, spotId: spot.id };
  }
  return { goal: { x: nb.pos.x, z: nb.pos.z, level: here }, face: nb.facing };
}

function gridOpen(world, nb, p) {
  const g = gridFor(world, nb.at, levelOf(p, nb.pos.level || 0));
  return g.passable(Math.floor(p.x), Math.floor(p.z));
}

function besideNeighbor(world, nb, other) {
  const level = other.pos.level || 0;
  const g = gridFor(world, nb.at, level);
  const ox = Math.floor(other.pos.x), oz = Math.floor(other.pos.z);
  let best = null;
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    if (!dx && !dz) continue;
    const x = ox + dx, z = oz + dz;
    if (!g.passable(x, z) || !g.canStep(ox, oz, x, oz) && dx && !dz) continue;
    if (presentOn(world, nb.at).some((n) => n.id !== nb.id && n.id !== other.id && Math.floor(n.pos.x) === x && Math.floor(n.pos.z) === z && !n.path.length)) continue;
    const p = { x: x + 0.5, z: z + 0.5, level };
    const d = dist(p, nb.pos) + (dx && dz ? 0.6 : 0);
    if (!best || d < best.d) best = { p, d };
  }
  return best ? best.p : { ...nearestOpen(world, nb.at, level, other.pos), level };
}

function arrive(world, nb) {
  const act = nb.action;
  const st = act.stages[act.stage];
  nb.pos.x = st.goal.x; nb.pos.z = st.goal.z;
  if (st.goal.level != null) nb.pos.level = st.goal.level;
  delete nb.pos.rise; nb.climb = null;
  nb.path = [];
  if (st.neighbor) {
    const other = world.neighbors[st.neighbor];
    if (other) nb.facing = angleTo(nb.pos, other.pos);
  } else if (st.faceAngle != null) nb.facing = st.faceAngle;
  act.phase = 'do';
  act.anim = st.anim || INTERACTIONS[act.base]?.anim || 'idle';
  act.elapsed = 0;
  act.doSince = world.t;
  act.sleeping = !!st.sleeping;
  if (st.seat || st.sleeping) act.decayMul = { comfort: 0 };
  const def = INTERACTIONS[act.base];
  if (def.arrive) {
    const r = def.arrive(makeCtx(world, nb, act), act);
    if (r) endAction(world, nb, r);
  }
}

// one tick for a neighbor's action
export function tickAction(world, nb, dt) {
  const act = nb.action;
  if (!act) return;
  if (act.abort) { endAction(world, nb, act.abort); return; }
  const st = act.stages[act.stage];
  if (!st) { endAction(world, nb, 'bad stage'); return; }
  if (act.phase === 'walk') return walkTick(world, nb, dt);
  doTick(world, nb, dt);
}

function walkTick(world, nb, dt) {
  const act = nb.action;
  const st = act.stages[act.stage];
  // a moving social target: re-aim when they have wandered off
  if (st.neighbor) {
    const other = world.neighbors[st.neighbor];
    if (!other || other.at !== nb.at || other.away) { endAction(world, nb, 'gone'); return; }
    if (dist(other.pos, st.goal) > 1.8 || !sameLevel(other.pos, st.goal)) {
      if (++act.repaths > 12) { endAction(world, nb, 'lost'); return; }
      st.goal = besideNeighbor(world, nb, other);
      nb.path = pathBetween(world, nb.at, nb.pos.level || 0, nb.pos, st.goal) || [];
      nb.climb = null; delete nb.pos.rise;
      if (!nb.path.length) { arrive(world, nb); return; }
    }
    if (dist(nb.pos, other.pos) <= SIM.move.socialRange && sameLevel(nb.pos, other.pos) && nb.path.length <= 1) {
      st.goal = { x: nb.pos.x, z: nb.pos.z, level: nb.pos.level || 0 }; arrive(world, nb); return;
    }
  }
  const speed = st.run ? SIM.move.runTilesPerMinute : SIM.move.walkTilesPerMinute;
  let budget = speed * dt * (nb.age === 'elder' ? 0.85 : nb.age === 'child' ? 0.9 : 1);
  while (budget > 0 && nb.path.length) {
    const p = nb.path[0];
    const dx = p.x - nb.pos.x, dz = p.z - nb.pos.z;
    const d = Math.hypot(dx, dz);
    const up = p.level != null && p.level !== (nb.pos.level || 0);
    // a flight of stairs: the level changes at its end; pos.rise (fraction of a level) says how far up they are
    if (up && !nb.climb) nb.climb = { len: Math.max(d, 1e-6), to: p.level };
    if (d > 1e-6) nb.facing = Math.atan2(dx, dz);
    if (d <= budget) {
      nb.pos.x = p.x; nb.pos.z = p.z; budget -= d; nb.path.shift();
      if (up) { nb.pos.level = p.level; delete nb.pos.rise; nb.climb = null; }
    } else {
      nb.pos.x += (dx / d) * budget; nb.pos.z += (dz / d) * budget; budget = 0;
      if (up) nb.pos.rise = (1 - Math.hypot(p.x - nb.pos.x, p.z - nb.pos.z) / nb.climb.len) * (p.level - (nb.pos.level || 0));
    }
  }
  if (!nb.path.length) arrive(world, nb);
}

function doTick(world, nb, dt) {
  const act = nb.action;
  const st = act.stages[act.stage];
  const def = INTERACTIONS[act.base];
  const ctx = makeCtx(world, nb, act);
  // the object broke or caught fire under us
  if (ctx.obj && !INTERACTIONS[act.base]?.fixes && (ctx.obj.state.broken || ctx.obj.state.fire)) {
    endAction(world, nb, 'broken'); return;
  }
  if (st.neighbor) {
    const other = world.neighbors[st.neighbor];
    if (!other || other.at !== nb.at || other.away) { endAction(world, nb, 'gone'); return; }
    nb.facing = angleTo(nb.pos, other.pos);
  }
  act.elapsed += dt;
  const isMain = act.stage === act.main;
  if (isMain && !def.hidden) { nb.recent = nb.recent || {}; nb.recent[act.base] = (nb.recent[act.base] || 0) + dt; }
  if (isMain) {
    for (const [need, v] of Object.entries(def.fx || {})) {
      let gain = v * dt;
      if (gain > 0) gain *= funMul(nb, act.base, need);
      addNeed(nb, need, gain);
    }
    if (def.skill) practice(world, nb, def.skill.name, dt, def.skill.rate);
  }
  if ((st.seat || st.sleeping) && st.obj) {
    const seatItem = itemOf(world, world.objects[st.obj]);
    const c = seatItem?.comfort ?? 0;
    if (c > 0 && spotIsOnSafe(seatItem, world.objects[st.obj], st.spotId)) addNeed(nb, 'comfort', c * SIM.needs.seatedComfortPerMinute * dt);
  }
  if (def.tick) def.tick(ctx, act, dt);
  if (!nb.action || nb.action !== act) return; // tick ended or replaced it
  if (act.abort) { endAction(world, nb, act.abort); return; }
  let done = st.dur != null && act.elapsed >= st.dur;
  if (!done && st.fill && nb.needs[st.fill] >= SIM.needs.fullAt) done = true;
  if (!done && isMain && def.until && def.until(ctx, act)) done = true;
  // free will lets go of fun once it is full, and of anything when another need gets urgent
  if (!done && act.by === 'auto' && isMain && !def.uninterruptible) {
    if (def.category === 'fun' && nb.needs.fun >= SIM.autonomy.stopFunAt && act.elapsed > 10) done = true;
    if (!done && Math.floor((act.elapsed - dt) / SIM.autonomy.checkUrgentEvery) !== Math.floor(act.elapsed / SIM.autonomy.checkUrgentEvery)) {
      const urgent = urgentNeed(nb);
      if (urgent && !servesNeed(def, ctx, urgent)) { endAction(world, nb, 'urgent'); return; }
    }
  }
  if (done) nextStage(world, nb);
}

function spotIsOnSafe(item, obj, spotId) {
  if (!item || !obj) return false;
  const s = (item.spots || []).find((x) => x.id === spotId);
  return s ? spotIsOn(item, s) : true;
}

function funMul(nb, base, need) {
  if (need !== 'fun') return 1;
  let m = 1;
  for (const t of traitsOf(nb)) m *= t.likes?.[base] ? Math.sqrt(t.likes[base]) : 1;
  return m;
}

export function urgentNeed(nb) {
  let worst = null;
  for (const n of ['bladder', 'hunger', 'energy', 'hygiene']) {
    if (nb.needs[n] < SIM.needs.urgentBelow && (!worst || nb.needs[n] < nb.needs[worst])) worst = n;
  }
  return worst;
}

function servesNeed(def, ctx, need) {
  if (def.fx?.[need] > 0) return true;
  try { const a = def.ads?.(ctx); return (a?.[need] || 0) > 0; } catch { return false; }
}

function finishAction(world, nb) {
  const act = nb.action;
  const def = INTERACTIONS[act.base];
  act.stage = act.stages.length - 1;
  const ctx = makeCtx(world, nb, act);
  release(world, nb.id);
  nb.action = null;
  nb.path = [];
  if (def.done) def.done(ctx, act);
  if (!def.hidden && def.category !== 'social') noteDeed(world, nb, { type: 'do', id: act.base });
  for (const t of traitsOf(nb)) if (t.moodlets?.[act.base]) addMoodlet(world, nb, t.moodlets[act.base]);
  nb.thinkAt = world.t;
}

// stop the current action (cancelled, interrupted, aborted)
export function endAction(world, nb, reason = 'cancelled') {
  const act = nb.action;
  if (!act) return;
  const def = INTERACTIONS[act.base];
  release(world, nb.id);
  nb.action = null;
  nb.path = [];
  if (def?.cancel) def.cancel(makeCtx(world, nb, act), act, reason);
  // a cancelled plate stays in hand; anything else simply stops
  if (act.partner) releasePartner(world, nb, act.partner);
  nb.thinkAt = world.t;
}

function releasePartner(world, nb, pid) {
  const p = world.neighbors[pid];
  if (p?.action?.base === 'respond' && p.action.partner === nb.id) {
    p.action = null;
    p.thinkAt = world.t;
  }
}
