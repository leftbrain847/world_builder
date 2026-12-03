// Work and school: schedules, the warning before a shift, pay, performance, promotions, retirement; household bills.
import { SIM } from './config.js';
import { CAREERS } from './game.js';
import { DAY, dayOf } from './clock.js';
import { clamp } from './util.js';
import { emit, fullName, earn, lotEntry, itemOf, objectsOn, traitFlag, removeObject } from './world.js';
import { addMoodlet, hasMoodlet, removeMoodlet } from './mood.js';
import { friendCount } from './relationships.js';
import { noteDeed } from './wants.js';
import { makeOrder, endAction } from './actions.js';
import { skillLabel } from './skills.js';

export function careerOf(world, nid) {
  const nb = world.neighbors[nid];
  if (!nb?.career) return null;
  const c = CAREERS[nb.career.id];
  const lvl = c.levels[nb.career.level - 1];
  const next = c.levels[nb.career.level] || null;
  return {
    id: c.id, track: c.label, level: nb.career.level, title: lvl.title, pay: lvl.pay, hours: lvl.hours, start: lvl.start,
    days: lvl.days, performance: Math.round(nb.career.performance), dailyPay: lvl.pay * lvl.hours,
    next: next ? { title: next.title, pay: next.pay, needs: requirementsText(world, nb, next), ready: meetsNeeds(world, nb, next) } : null,
  };
}

function requirementsText(world, nb, lvl) {
  const out = [];
  for (const [s, v] of Object.entries(lvl.needs.skills)) if (v) out.push({ text: `${skillLabel(s)} ${v}`, done: (nb.skills[s] || 0) >= v });
  if (lvl.needs.friends) out.push({ text: `${lvl.needs.friends} friend${lvl.needs.friends > 1 ? 's' : ''}`, done: friendCount(world, nb.id) >= lvl.needs.friends });
  return out;
}

function meetsNeeds(world, nb, lvl) {
  for (const [s, v] of Object.entries(lvl.needs.skills)) if ((nb.skills[s] || 0) < v) return false;
  return friendCount(world, nb.id) >= (lvl.needs.friends || 0);
}

export function joinCareer(world, nid, careerId) {
  const nb = world.neighbors[nid];
  if (!nb || !CAREERS[careerId] || !(nb.age === 'adult' || nb.age === 'elder')) return false;
  nb.career = { id: careerId, level: 1, performance: 0, daysWorked: 0, lastPay: 0 };
  nb.retired = null;
  const l = CAREERS[careerId].levels[0];
  addMoodlet(world, nb, 'hired');
  emit(world, 'job', nid, { title: l.title, track: CAREERS[careerId].label, career: careerId, pay: l.pay, days: l.days, start: l.start, hours: l.hours });
  return true;
}

export function quitCareer(world, nid) {
  const nb = world.neighbors[nid];
  if (!nb?.career) return false;
  emit(world, 'job', nid, { title: CAREERS[nb.career.id].levels[nb.career.level - 1].title, quit: true }, 'quit_job');
  nb.career = null;
  return true;
}


// today's or the next shift for work or school: { kind, start, end }
export function scheduleOf(nb) {
  if (nb.career) {
    const l = CAREERS[nb.career.id].levels[nb.career.level - 1];
    return { kind: 'work', days: l.days, start: l.start, hours: l.hours };
  }
  if (nb.school && SIM.school[nb.age]) {
    const s = SIM.school[nb.age];
    return { kind: 'school', days: s.days, start: s.start, hours: s.hours };
  }
  return null;
}

export function nextShift(world, nb) {
  const s = scheduleOf(nb);
  if (!s) return null;
  const today = Math.floor(world.t / DAY);
  for (let d = 0; d < 8; d++) {
    const day = today + d;
    if (!s.days.includes(day % 7)) continue;
    const start = day * DAY + s.start * 60;
    const end = start + s.hours * 60;
    if (end > world.t) return { kind: s.kind, start, end };
  }
  return null;
}

// once per tick for each simulated neighbor of the active household
export function workTick(world, nb, prevT) {
  if (nb.away) {
    if (world.t >= nb.away.until) comeHome(world, nb);
    return;
  }
  const s = scheduleOf(nb);
  if (!s) return;
  const dayStart = Math.floor(world.t / DAY) * DAY;
  const wd = Math.floor(world.t / DAY) % 7;
  if (!s.days.includes(wd)) return;
  const start = dayStart + s.start * 60;
  const leaveAt = start - 10;
  if (prevT < start - SIM.careers.carpoolWarnMinutes && world.t >= start - SIM.careers.carpoolWarnMinutes && nb.at === nb.lot) {
    emit(world, 'carpool', nb.id, { kind: s.kind, start: s.start });
  }
  if (prevT < leaveAt && world.t >= leaveAt) {
    if (nb.at !== nb.lot || nb.action?.base === 'pass_out') return missShift(world, nb, s.kind);
    // drop what they are doing and head to the curb
    if (nb.action) endAction(world, nb, 'work');
    nb.queue = nb.queue.filter((q) => q.by === 'player');
    if (nb.holding) nb.holding = null;
    nb.queue.unshift(makeOrder(world, nb, 'leave_lot', { kind: 'self' }, 'auto', { pt: lotEntry(world, nb.lot), then: s.kind, }));
    nb.thinkAt = world.t;
  }
  // still on the lot at the start hour (stuck): go anyway
  if (prevT < start && world.t >= start && !nb.away && nb.at === nb.lot && nb.action?.base !== 'pass_out') goAway(world, nb, s.kind);
}

export function goAway(world, nb, kind) {
  const s = scheduleOf(nb);
  if (!s || nb.away) return;
  if (nb.action) endAction(world, nb, 'work');
  const start = Math.floor(world.t / DAY) * DAY + s.start * 60;
  nb.away = { kind, since: world.t, until: start + s.hours * 60, hours: s.hours, mood: nb.mood, energy: nb.needs.energy, hygiene: nb.needs.hygiene };
  nb.at = null;
  nb.path = [];
  nb.holding = null;
}

function missShift(world, nb, kind) {
  if (kind === 'work') {
    nb.career.performance += SIM.careers.perfMissed;
    emit(world, 'missed', nb.id, { kind: 'work' });
    checkCareer(world, nb);
  } else {
    nb.school.perf = clamp(nb.school.perf + SIM.careers.perfMissed, -100, 100);
    emit(world, 'missed', nb.id, { kind: 'school' });
  }
}

function comeHome(world, nb) {
  const away = nb.away;
  const hours = (away.until - away.since) / 60;
  nb.away = null;
  nb.at = nb.lot;
  const entry = lotEntry(world, nb.lot);
  nb.pos = { x: entry.x, z: entry.z, level: 0 };
  nb.prev = { x: entry.x, z: entry.z };
  nb.path = [];
  nb.action = null;
  // the day took its toll
  const W = SIM.careers;
  const extra = away.kind === 'work' ? CAREERS[nb.career?.id]?.workNeeds || {} : {};
  const profile = away.kind === 'work' ? W.workNeedsPerHour : W.schoolNeedsPerHour;
  for (const [need, perHour] of Object.entries(profile)) {
    const v = (perHour + (extra[need] || 0)) * hours;
    nb.needs[need] = clamp(nb.needs[need] + v, Math.min(nb.needs[need], W.workNeedFloor), 100);
  }
  if (away.kind === 'work' && nb.career) finishWorkday(world, nb, away, away.hours ?? hours);
  if (away.kind === 'school' && nb.school) finishSchoolday(world, nb, away);
  nb.thinkAt = world.t;
}

function finishWorkday(world, nb, away, hours) {
  const W = SIM.careers;
  const c = nb.career;
  const track = CAREERS[c.id];
  const lvl = track.levels[c.level - 1];
  const pay = Math.round(lvl.pay * hours);
  earn(world, nb.household, pay, nb.id);
  c.lastPay = pay;
  c.daysWorked++;
  noteDeed(world, nb, { type: 'earn', amount: pay });
  let perf = away.mood * W.perfPerDayMood + traitFlag(nb, 'perfBonus', 0);
  const next = track.levels[c.level];
  if (next) {
    let ready = true;
    for (const [s, v] of Object.entries(next.needs.skills)) if ((nb.skills[s] || 0) < v) ready = false;
    if (ready) perf += W.perfSkillReady;
    if (friendCount(world, nb.id) >= (next.needs.friends || 0)) perf += W.perfFriendsReady;
  } else perf += W.perfSkillReady;
  if (away.energy < 35) perf += W.perfTired;
  if (away.hygiene < 25) perf += W.perfSmelly;
  c.performance = clamp(c.performance + perf, -100, 100 + 20);
  emit(world, 'pay', nb.id, { amount: pay });
  checkCareer(world, nb);
}

export function checkCareer(world, nb) {
  const W = SIM.careers;
  const c = nb.career;
  if (!c) return;
  const track = CAREERS[c.id];
  if (c.performance >= W.promoteAt && c.level < 10) {
    const next = track.levels[c.level];
    if (meetsNeeds(world, nb, next)) {
      c.level++;
      c.performance = W.perfAfterPromotion;
      const bonus = next.pay * W.promotionBonusHours;
      earn(world, nb.household, bonus, nb.id);
      nb.stats.promotions++;
      addMoodlet(world, nb, 'promoted');
      noteDeed(world, nb, { type: 'promotion', level: c.level });
      emit(world, 'promotion', nb.id, { level: c.level, title: next.title, pay: next.pay, bonus });
    } else if (!c.toldNeeds || world.t - c.toldNeeds > DAY * 2) {
      c.toldNeeds = world.t;
      c.performance = Math.min(c.performance, W.promoteAt);
      const missing = requirementsText(world, nb, next).filter((r) => !r.done).map((r) => r.text);
      emit(world, 'career_needs', nb.id, { missing });
    } else c.performance = Math.min(c.performance, W.promoteAt);
  } else if (c.performance <= W.demoteAt) {
    if (c.level > 1) {
      c.level--;
      c.performance = 0;
      addMoodlet(world, nb, 'demoted');
      emit(world, 'demotion', nb.id, { title: track.levels[c.level - 1].title, level: c.level });
    } else {
      emit(world, 'fired', nb.id);
      addMoodlet(world, nb, 'demoted');
      nb.career = null;
    }
  }
}

function finishSchoolday(world, nb, away) {
  const S = SIM.school;
  const sc = nb.school;
  let perf = away.mood * S.perfPerDayMood;
  if (sc.homework) perf += sc.homeworkDone ? S.homeworkBonus : S.homeworkMissed;
  if (away.energy < 30) perf -= 6;
  sc.perf = clamp(sc.perf + perf, -100, 100);
  sc.grade = gradeOf(sc.perf);
  sc.homework = true;
  sc.homeworkDone = false;
  const wd = (dayOf(world.t) - 1) % 7;
  if (wd === S.reportDay) {
    emit(world, 'grades', nb.id, { grade: sc.grade });
    if (sc.grade === 'A') addMoodlet(world, nb, 'proud_grades');
    if (sc.grade === 'D' || sc.grade === 'F') addMoodlet(world, nb, 'bad_grades');
  }
}

export function gradeOf(perf) {
  for (const g of SIM.school.grades) if (perf >= g.min) return g.g;
  return 'F';
}

// elders retire with a pension
export function retire(world, nb) {
  if (!nb.career) return;
  const lvl = CAREERS[nb.career.id].levels[nb.career.level - 1];
  nb.retired = { pension: Math.round(lvl.pay * lvl.hours * SIM.life.pensionShare) };
  emit(world, 'retired', nb.id, { track: CAREERS[nb.career.id].label, pension: nb.retired.pension });
  addMoodlet(world, nb, 'retired');
  nb.career = null;
}

// ---------------------------------------------------------------- bills

export function lotValue(world, lotId) {
  const lot = world.lots[lotId];
  if (!lot) return 0;
  if (lot.value > 0) return lot.value;
  let v = lot.price || 0;
  for (const o of objectsOn(world, lotId)) v += itemOf(world, o)?.price || 0;
  return v;
}

export function billsAmount(world, hid) {
  const hh = world.households[hid];
  return Math.round(SIM.money.billBase + lotValue(world, hh.lot) * SIM.money.billRate);
}

// hourly
export function billsTick(world, hh) {
  const M = SIM.money;
  const day = dayOf(world.t);
  const hour = Math.floor((world.t % DAY) / 60);
  if (hour === M.billHour && day > 1 && (day - 1) % M.billEveryDays === 0) {
    const amount = billsAmount(world, hh.id);
    hh.bills += amount;
    if (hh.billsDue == null) hh.billsDue = world.t + M.overdueDays * DAY;
    emit(world, 'bills', null, { amount, owed: hh.bills, household: hh.name, hid: hh.id });
  }
  for (const id of hh.members) {
    const nb = world.neighbors[id];
    if (!nb) continue;
    if (hh.bills > 0 && hh.billsDue != null && world.t > hh.billsDue - DAY) addMoodlet(world, nb, 'bills_overdue', { minutes: 120 });
    else if (hasMoodlet(nb, 'bills_overdue')) removeMoodlet(nb, 'bills_overdue');
  }
  if (hh.bills > 0 && hh.billsDue != null && world.t >= hh.billsDue) repossess(world, hh);
}

function repossess(world, hh) {
  const objs = objectsOn(world, hh.lot).map((o) => ({ o, item: itemOf(world, o) })).filter((x) => x.item && !x.item.virtual && x.item.price > 0 && x.item.category !== 'build');
  objs.sort((a, b) => a.item.price - b.item.price);
  const pick = objs.find((x) => x.item.price >= hh.bills) || objs[objs.length - 1];
  if (pick) {
    removeObject(world, pick.o.id);
    emit(world, 'repo', null, { item: pick.item.name || pick.item.id, amount: hh.bills, hid: hh.id });
  }
  hh.bills = 0; hh.billsDue = null;
}

// pay the household's open bills now (the game's "pay bills" interaction calls this)
export function payBillsNow(world, nb) {
  const hh = world.households[nb.household];
  if (!hh?.bills || hh.funds < hh.bills) return false;
  hh.funds -= hh.bills;
  emit(world, 'bills_paid', nb.id, { amount: hh.bills });
  hh.bills = 0; hh.billsDue = null; hh.billsSince = null;
  return true;
}
