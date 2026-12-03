// Tunables for the household engine: every number its logic uses, with documented defaults. A game deep-merges
// its own knobs over these (game.tuning), e.g. SIM.cooking for its kitchen interactions.
// Time is in game minutes; needs are 0..100 (100 = fully satisfied).

export const NEEDS = ['hunger', 'energy', 'bladder', 'hygiene', 'fun', 'social', 'comfort', 'room'];
export const AGES = ['baby', 'child', 'teen', 'adult', 'elder'];
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const SIM = {
  version: 2,
  // fixed simulation tick in game minutes; step(world, dt) runs as many ticks as dt holds
  tickMinutes: 0.25,
  startMinute: 6 * 60, // a new world starts on day 1 (Monday) at 6:00
  maxEvents: 300,

  needs: {
    start: { hunger: 80, energy: 85, bladder: 85, hygiene: 85, fun: 75, social: 70, comfort: 75, room: 60 },
    // base decay per game hour for an adult (room is not decayed: it drifts toward the room's score)
    decayPerHour: { hunger: 5.2, energy: 4.6, bladder: 7.5, hygiene: 3.4, fun: 4.6, social: 3.2, comfort: 5, room: 0 },
    // multipliers by life stage
    ageMul: {
      baby: { hunger: 1.5, energy: 1.4, bladder: 0, hygiene: 1.5, fun: 1.2, social: 1.4, comfort: 0.6, room: 1 },
      child: { hunger: 1.15, energy: 1.1, bladder: 1.1, hygiene: 1.2, fun: 1.35, social: 1.1, comfort: 0.8, room: 1 },
      teen: { hunger: 1.2, energy: 1.0, bladder: 1.0, hygiene: 1.1, fun: 1.2, social: 1.25, comfort: 0.9, room: 1 },
      adult: { hunger: 1, energy: 1, bladder: 1, hygiene: 1, fun: 1, social: 1, comfort: 1, room: 1 },
      elder: { hunger: 0.85, energy: 1.2, bladder: 1.25, hygiene: 1, fun: 0.9, social: 1.1, comfort: 1.25, room: 1 },
    },
    // while asleep most needs slow down
    sleepingMul: { hunger: 0.45, bladder: 0.45, hygiene: 0.5, fun: 0, social: 0, comfort: 0 },
    // while seated, comfort rises at the seat's comfort rating * this per minute
    seatedComfortPerMinute: 0.09,
    // room need drifts toward the room score at this many points per game hour
    roomDriftPerHour: 30,
    // urgency curve: discomfort(v) = weight * ((100 - v) / 100) ^ power * 100
    weight: { hunger: 1.15, energy: 1.1, bladder: 1.25, hygiene: 0.85, fun: 0.9, social: 0.85, comfort: 0.6, room: 0.55 },
    power: { hunger: 2.2, energy: 2.3, bladder: 2.6, hygiene: 2, fun: 1.8, social: 1.9, comfort: 1.8, room: 1.8 },
    // need value at which a need-filling interaction stops on its own
    fullAt: 97,
    // a need below this is "urgent": autonomy breaks off unrelated activities for it
    urgentBelow: 22,
  },

  failure: {
    passOutMinutes: 150, // energy 0: sleeps on the floor
    passOutEnergyPerMinute: 0.22,
    accidentHygieneLoss: 40, // bladder 0: puddle + embarrassed
    starvingBelow: 8, // warning event + starving moodlet
    starvationDamage: false, // gentle game: nobody dies of hunger
  },

  mood: {
    // mood from needs: each need contributes w * f(v) where f is -1..1, then scaled by needScale
    needScale: 52,
    moodletCap: 48, // soft cap on the summed moodlets
    lowNeedPenaltyBelow: 15, // each need under this adds an extra penalty
    lowNeedPenalty: 8,
    labels: [
      { min: 70, id: 'elated' },
      { min: 40, id: 'happy' },
      { min: 12, id: 'fine' },
      { min: -15, id: 'uneasy' },
      { min: -45, id: 'sad' },
      { min: -101, id: 'miserable' },
    ],
    refuseBelow: -55, // too unhappy for chores and skill practice ordered by the player
    needMoodletEvery: 10, // minutes between need-moodlet syncs
  },

  move: {
    walkTilesPerMinute: 2.6,
    runTilesPerMinute: 4.4,
    arriveEps: 0.05,
    socialRange: 1.6, // tiles between two neighbors for a social to start
    levelTiles: 6, // free will counts another floor as this many tiles further away (the stairs)
    maxRepaths: 3,
  },

  autonomy: {
    thinkEveryMinutes: 2, // an idle neighbor re-evaluates this often
    topK: 4, // pick among the top few
    keepWithin: 0.72, // candidates within this share of the best score
    minScore: 2.2, // below this a neighbor idles or wanders
    distanceHalf: 24, // score halves at this many tiles away
    defaultEstimate: 30, // minutes an interaction is assumed to take when it does not say (def.est)
    lookaheadWeight: 0.5,
    neglectWeight: 0.5, // penalty share for ignoring a body need below urgentBelow
    sleepNightBonus: 26, // extra pull toward bed at night, scaled by tiredness // how much free will minds needs falling during long activities
    maxLike: 2.2, // cap on trait preference multipliers
    bodyGateMin: 0.15, // hobbies/chores/chat at this share when a body need is near empty
    bodyGateRange: 30, // ... rising to full when the lowest body need is 8 + this
    socialBase: 1.0,
    checkUrgentEvery: 10, // minutes between "should I stop for an urgent need" checks
    idleMinutes: [6, 14], // idle/wander duration range
    nightStart: 22, // hours
    nightEnd: 6,
    sleepDayDamp: 0.35, // sleep ads are damped during the day unless energy is low
    sleepNightBoost: 1.6,
    inUsePenalty: 0, // objects with no free spot are skipped
    playerOverridesAuto: true,
    noise: 0.15, // +- random factor on each candidate score
    stopFunAt: 92,
    napBelow: 55,
    boredomMinutes: 60, // appeal divides by 1 + recent minutes / this
    boredomDecayPerHour: 0.8, // free will only naps when energy is under this // fun-only activities end once fun is this full (autonomous)
  },

  room: {
    indoorBase: 40, outdoorBase: 55, // score of an empty room / the yard
    perEnvironment: 3.6, // each environment point of the objects in a room
    sizeRef: 16, sizeMin: 0.45, sizeMax: 1.5, // bigger rooms need more decor: scaled by sizeRef / tiles
  },

  objects: {
    dirtyAt: 60, // state.dirt above this hurts the room
    puddleRoomPenalty: 12, // mess points per puddle
    messRoomPenalty: 8, // per dirty object
    brokenRoomPenalty: 4, // per broken object
    fireRoomPenalty: 40, // per burning object
  },


  social: {
    durationMinutes: [4, 8],
    socialPerMinute: 1.6,
    funPerMinuteFunny: 0.8,
    friendshipDecayPerDay: 1.2, // toward 0, for pairs with no contact that day
    romanceDecayPerDay: 0.8,
    acceptBase: 0.62,
    acceptPerFriendship: 0.0045,
    acceptPerRomance: 0.006,
    acceptPerMood: 0.0025,
    smellyPenalty: 0.18,
    labels: {
      enemy: -40, disliked: -10, acquaintance: 5, friend: 30, goodFriend: 60, bestFriend: 82,
      romanticInterest: 25,
    },
    partnerAt: { romance: 45, friendship: 35 },
    householdMax: 8,
    skill: null, // the skill socials practise (a game sets it, e.g. its charisma skill)
    skillRate: 0.12,
  },

  family: {
    pregnancyChance: 0.55,
    pregnancyDays: 3,
    babyDays: 2, // days as a baby before growing into a child
    babyCareLowBelow: 35,
  },

  life: {
    aging: true,
    // days spent in each life stage
    stageDays: { baby: 2, child: 8, teen: 8, adult: 28, elder: 14 },
    passingAway: true,
    // once an elder has lived stageDays.elder days, each midnight passes away with this chance
    passChancePerDay: 0.3,
    grievingDays: 3,
    pensionShare: 0.5, // retired elders get this share of their last daily pay
    // an elder made without a career starts retired (no job hunting) on this pension a day; a game says otherwise per
    // person with retired: false (looks for work) or retired: { pension }, or for everyone with eldersStartRetired: false
    eldersStartRetired: true,
    startPension: 60,
  },

  careers: {
    workNeedsPerHour: { hunger: -4.2, energy: -4.6, bladder: 0, hygiene: -2.6, fun: -2.6, social: 1.5, comfort: -1.5, room: 0 },
    schoolNeedsPerHour: { hunger: -3.8, energy: -3.4, bladder: 0, hygiene: -2, fun: -1.5, social: 3, comfort: -1, room: 0 },
    workNeedFloor: 12,
    perfPerDayMood: 0.28, // performance per workday per mood point
    perfSkillReady: 12,
    perfFriendsReady: 6,
    perfTired: -12, // left for work with energy < 35
    perfSmelly: -6,
    perfMissed: -30,
    promoteAt: 100,
    perfAfterPromotion: 20,
    demoteAt: -100,
    promotionBonusHours: 4,
    workFromHomeShare: 0.6,
    carpoolWarnMinutes: 60,
    wakeBeforeMinutes: 75,
  },

  school: {
    child: { days: [0, 1, 2, 3, 4], start: 8, hours: 6.5 },
    teen: { days: [0, 1, 2, 3, 4], start: 8, hours: 7 },
    perfPerDayMood: 0.25,
    homeworkBonus: 14,
    homeworkMissed: -10,
    homeworkMinutes: 45,
    grades: [{ min: 60, g: 'A' }, { min: 25, g: 'B' }, { min: -10, g: 'C' }, { min: -45, g: 'D' }, { min: -101, g: 'F' }],
    reportDay: 4, // Friday
  },

  money: {
    billEveryDays: 3,
    billHour: 9,
    billBase: 25,
    billRate: 0.012, // of lot value per bill
    overdueDays: 3, // then something gets repossessed
  },

  visitors: {
    walkbyChancePerHour: 0.22,
    walkbyHours: [9, 20],
    walkbyStay: [60, 150],
    inviteArrivesIn: 30,
    inviteStay: 240,
    townies: 8,
  },

  wants: {
    slots: 3,
    refillAfter: 180,
    rerollChanceMorning: 0.35,
    moodletAmount: 12,
  },

  skills: {
    // minutes of practice at gain 1 for level L -> L+1 follow the mold's XP curve (engine/skills.js xpForLevel):
    // base * growth^L, so level 1 takes ~2 hours and level 10 ~20 hours (about 82 hours from 0 to 10)
    minutesBase: 115,
    growth: 1.3,
    max: 10,
    // learning speed by life stage: { stage: { skill: mul, all: mul } }
    ageMul: { child: { all: 0.8 }, elder: { all: 0.9 } },
  },
};
