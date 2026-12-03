// The interaction registry: the engine's few built-in actions, the game's table (game.interactions) and one
// entry per social (socials.js), rebuilt whenever a game is set. The engine never lists game activities itself.
//
// A definition (the game writes these):
//   anim, ages, category, on: 'object'|'self'|'neighbor'|'ground'|'any' (several with '|')
//   hidden: not offered in menus · autonomous: free will may choose it · player: player-only
//   implicit + applies(obj, world): offered on any object it applies to (cleaning, repair ...)
//   takeover(obj, world): when true, the only thing offered on that object (an emergency)
//   offer(obj, item, world): also offered on objects that do not list it
//   offerSelf(nb): for on 'any' / 'self' defs, whether the self menu shows it right now
//   private: the actor can not be pulled into a social while doing it
//   check(ctx) -> null | reason · ads(ctx) -> { need: gain } · bonus(ctx) -> extra score
//   plan(ctx) -> [stage] | reason.  A stage: { obj, spot?, spots?(filter), pt?, neighbor?, here?, anim, dur, fill?,
//                main?, run?, seat?, face?, sleeping? }.  The last stage is the main one unless one says main: true.
//   fx: { need: per-minute change } during the main stage · skill: { name, rate }
//   start(ctx, act) -> null | reason · tick(ctx, act, minutes) · until(ctx, act) · done(ctx, act) · cancel(ctx, act)
//   variants(ctx) -> [arg] (one menu entry per arg, id 'base:arg') · cost(ctx) -> money shown in menus
//   est: minutes it usually takes · urgent · uninterruptible · noRefuse
//   label: optional; otherwise the game's texts.ACTION_LABELS[id](labelParams) · labelParams(ctx) -> extra params
// ctx = { world, nb, order, base, arg, target, obj, item, other }
import { SIM } from './config.js';
import { fullName } from './world.js';
import { GAME, onGame } from './game.js';
import { socialDefs } from './socials.js';
import { leftLot } from './visitors.js';
import { actionLabel } from './text.js';

const ALL = ['child', 'teen', 'adult', 'elder'];

// what the engine itself needs: moving, idling, the failure states, being talked to, leaving, babies
const BUILTINS = {
  go_here: {
    anim: 'walk', ages: ALL, category: 'move', on: 'ground', player: true,
    plan: (ctx) => [{ pt: { x: ctx.target.x, z: ctx.target.z, level: ctx.target.level ?? ctx.nb.pos.level ?? 0 }, dur: 0, anim: 'idle' }],
  },
  idle: { hidden: true, anim: 'idle', plan: (ctx) => [{ here: true, dur: ctx.order.dur || 5, anim: ctx.order.anim || 'idle' }] },
  wander: {
    hidden: true, anim: 'walk',
    plan: (ctx) => [{ pt: ctx.order.pt, dur: ctx.order.dur || 4, anim: ctx.order.anim || 'idle' }],
  },
  panic: { hidden: true, anim: 'cry', plan: (ctx) => [{ pt: ctx.order.pt || ctx.nb.pos, dur: 6, anim: 'cry', run: true }] },
  pass_out: {
    hidden: true, anim: 'sleep', uninterruptible: true,
    plan: () => [{ here: true, dur: SIM.failure.passOutMinutes, anim: 'sleep', sleeping: true }],
    get fx() { return { energy: SIM.failure.passOutEnergyPerMinute }; },
  },
  respond: { hidden: true, anim: 'talk', plan: (ctx) => [{ here: true, dur: ctx.order.dur || 5, anim: ctx.order.anim || 'talk' }] },
  leave_lot: {
    hidden: true, anim: 'walk', uninterruptible: true,
    plan: (ctx) => [{ pt: ctx.order.pt, dur: 0, anim: 'walk', run: !!ctx.order.run }],
    done: (ctx) => leftLot(ctx.world, ctx.nb, ctx.order.then),
  },
  baby_sleep: {
    hidden: true, anim: 'sleep', plan: () => [{ here: true, dur: 10 * 60, anim: 'sleep', sleeping: true }],
    fx: { energy: 0.3 }, until: (ctx) => ctx.nb.needs.energy >= 98,
  },
  baby_cry: { hidden: true, anim: 'cry', plan: () => [{ here: true, dur: 20, anim: 'cry' }] },
};
export const BUILTIN_IDS = Object.keys(BUILTINS);

export const INTERACTIONS = {};

export function rebuildInteractions() {
  for (const k of Object.keys(INTERACTIONS)) delete INTERACTIONS[k];
  Object.assign(INTERACTIONS, BUILTINS, GAME.interactions, socialDefs());
  for (const [id, def] of Object.entries(INTERACTIONS)) def.id = id;
}
onGame(rebuildInteractions);

export function babySleep(world, baby) {
  baby.action = null;
  baby.queue = [{ uid: world.nextId++, id: 'baby_sleep', base: 'baby_sleep', target: { kind: 'self' }, by: 'auto' }];
}

// someone from another household who can come over right now
export function canVisit(world, nid) {
  const o = world.neighbors[nid];
  if (!o || o.deceased || o.away || o.visit || o.age === 'baby') return false;
  const hh = world.households[o.household];
  return !(world.active && hh?.id === world.active);
}

export function defOf(id) { return INTERACTIONS[id] || null; }

// the menu label: the def's own, else the game's text table with generic params plus the def's labelParams
export function labelOf(def, ctx) {
  if (def.label != null) return typeof def.label === 'function' ? def.label(ctx) : def.label;
  const n = ctx.arg != null ? ctx.world.neighbors[ctx.arg] : null;
  const params = { arg: ctx.arg, first: ctx.other?.first, name: n ? fullName(n) : null, then: ctx.order?.then, item: ctx.item?.id };
  return actionLabel(def.id, def.labelParams ? { ...params, ...def.labelParams(ctx) } : params);
}
