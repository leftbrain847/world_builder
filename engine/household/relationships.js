// Relationships: friendship -100..100, romance 0..100, flags (met, partner, engaged, married, family, ex, grudge).
import { SIM } from './config.js';
import { clamp, relKey } from './util.js';
import { emit, fullName } from './world.js';
import { addMoodlet } from './mood.js';
import { noteDeed } from './wants.js';

export function getRel(world, a, b, create = true) {
  const k = relKey(a, b);
  let r = world.rels[k];
  if (!r && create) r = world.rels[k] = { a: a < b ? a : b, b: a < b ? b : a, friendship: 0, romance: 0, flags: [], last: world.t };
  return r || null;
}

export const hasFlag = (r, f) => !!r && r.flags.includes(f);
export function setFlag(r, f, on = true) {
  if (on && !r.flags.includes(f)) r.flags.push(f);
  if (!on) r.flags = r.flags.filter((x) => x !== f);
}

export function isFamily(world, a, b) {
  const r = getRel(world, a, b, false);
  if (hasFlag(r, 'family')) return true;
  const A = world.neighbors[a], B = world.neighbors[b];
  if (!A || !B) return false;
  if (A.parents.includes(b) || B.parents.includes(a)) return true;
  return A.parents.some((p) => B.parents.includes(p));
}

const STAGE_ROMANCE = { teen: 'teen', adult: 'grown', elder: 'grown' };
export function romanceEligible(world, A, B) {
  const sa = STAGE_ROMANCE[A.age], sb = STAGE_ROMANCE[B.age];
  return !!sa && sa === sb && !isFamily(world, A.id, B.id);
}

// the neighbor's committed partner (partner / engaged / married flag), if any
export function partnerOf(world, nid) {
  for (const r of Object.values(world.rels)) {
    if ((r.a === nid || r.b === nid) && hasFlag(r, 'partner')) {
      const other = r.a === nid ? r.b : r.a;
      if (!world.neighbors[other]?.deceased) return other;
    }
  }
  return null;
}

export function labelsOf(world, r) {
  const L = SIM.social.labels;
  if (!r) return ['stranger'];
  const out = [];
  if (hasFlag(r, 'married')) out.push('married');
  else if (hasFlag(r, 'engaged')) out.push('engaged');
  else if (hasFlag(r, 'partner')) out.push('partner');
  else if (r.romance >= L.romanticInterest) out.push('romantic interest');
  if (hasFlag(r, 'family') || isFamily(world, r.a, r.b)) out.push('family');
  const f = r.friendship;
  if (f <= L.enemy) out.push('enemy');
  else if (f <= L.disliked) out.push('disliked');
  else if (f >= L.bestFriend) out.push('best friend');
  else if (f >= L.goodFriend) out.push('good friend');
  else if (f >= L.friend) out.push('friend');
  else if (f >= L.acquaintance || hasFlag(r, 'met')) out.push('acquaintance');
  else out.push('stranger');
  return out;
}

export function relationshipOf(world, a, b) {
  const r = getRel(world, a, b, false);
  const labels = labelsOf(world, r);
  return {
    a, b, friendship: Math.round(r?.friendship || 0), romance: Math.round(r?.romance || 0),
    flags: r ? [...r.flags] : [], labels, label: labels[0],
  };
}

// every relationship of a neighbor, strongest first: [{ other, friendship, romance, label, labels }]
export function relationshipsOf(world, nid) {
  const out = [];
  for (const r of Object.values(world.rels)) {
    if (r.a !== nid && r.b !== nid) continue;
    const other = r.a === nid ? r.b : r.a;
    if (!world.neighbors[other]) continue;
    const labels = labelsOf(world, r);
    out.push({ other, friendship: Math.round(r.friendship), romance: Math.round(r.romance), label: labels[0], labels, flags: [...r.flags] });
  }
  return out.sort((x, y) => (y.friendship + y.romance) - (x.friendship + x.romance));
}

export function friendCount(world, nid) {
  const nb = world.neighbors[nid];
  let n = 0;
  for (const r of Object.values(world.rels)) {
    if (r.a !== nid && r.b !== nid) continue;
    const other = world.neighbors[r.a === nid ? r.b : r.a];
    if (!other || other.household === nb.household || other.deceased) continue;
    if (r.friendship >= SIM.social.labels.friend) n++;
  }
  return n;
}

const FRIEND_TIERS = [['best friend', 'bestFriend'], ['good friend', 'goodFriend'], ['friend', 'friend']];

// change a relationship and announce label changes
export function adjustRel(world, a, b, { friendship = 0, romance = 0 } = {}) {
  const r = getRel(world, a, b);
  const before = labelsOf(world, r);
  setFlag(r, 'met');
  r.friendship = clamp(r.friendship + friendship, -100, 100);
  r.romance = clamp(r.romance + romance, 0, 100);
  r.last = world.t;
  const after = labelsOf(world, r);
  const A = world.neighbors[a], B = world.neighbors[b];
  if (!A || !B) return r;
  for (const [label] of FRIEND_TIERS) {
    if (after.includes(label) && !before.includes(label) && !before.some((l) => tierRank(l) > tierRank(label))) {
      const sameHome = A.household === B.household;
      if (!sameHome) {
        emit(world, 'friend', a, { with: b, label });
      }
      if (label === 'friend' && !sameHome) {
        for (const x of [A, B]) { addMoodlet(world, x, 'new_friend'); x.stats.friendsMade++; noteDeed(world, x, { type: 'new_friend' }); }
      }
      for (const x of [A, B]) noteDeed(world, x, { type: 'rel', label });
    }
  }
  if (after.includes('enemy') && !before.includes('enemy')) {
    emit(world, 'enemy', a, { with: b });
  }
  if (after.includes('romantic interest') && !before.includes('romantic interest')) {
    emit(world, 'romance', a, { with: b });
  }
  return r;
}

function tierRank(l) { return l === 'best friend' ? 3 : l === 'good friend' ? 2 : l === 'friend' ? 1 : 0; }

// daily drift toward neutral for pairs who did not interact
export function decayRelationships(world) {
  const S = SIM.social;
  for (const r of Object.values(world.rels)) {
    if (world.t - (r.last || 0) < 1440) continue;
    const bond = hasFlag(r, 'married') || hasFlag(r, 'family') ? 0.35 : hasFlag(r, 'partner') ? 0.6 : 1;
    if (r.friendship > 0) r.friendship = Math.max(0, r.friendship - S.friendshipDecayPerDay * bond);
    else if (r.friendship < 0) r.friendship = Math.min(0, r.friendship + S.friendshipDecayPerDay);
    if (r.romance > 0) r.romance = Math.max(0, r.romance - S.romanceDecayPerDay * bond);
  }
}
