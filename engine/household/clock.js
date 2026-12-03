// Game time helpers. world.t is game minutes since day 1, 00:00. Day 1 is a Monday.
import { WEEKDAYS } from './config.js';

export const DAY = 1440;

export function clockOf(t) {
  const day = Math.floor(t / DAY) + 1;
  const inDay = t - (day - 1) * DAY;
  const hour = Math.floor(inDay / 60);
  const minute = Math.floor(inDay - hour * 60);
  const weekday = (day - 1) % 7;
  return {
    day, hour, minute, weekday, weekdayName: WEEKDAYS[weekday], weekend: weekday >= 5,
    hours: inDay / 60, // fractional hour of the day
    isNight: hour >= 21 || hour < 6,
    daylight: daylightOf(inDay / 60),
    text: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    text12: `${((hour + 11) % 12) + 1}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`,
  };
}

// 0 at night, 1 at midday, smooth dawn (5-8) and dusk (18-21): handy for the renderer's sun
export function daylightOf(h) {
  if (h < 5 || h >= 21) return 0;
  if (h < 8) return (h - 5) / 3;
  if (h < 18) return 1;
  return 1 - (h - 18) / 3;
}

export const hourOf = (t) => Math.floor((t % DAY) / 60);
export const dayOf = (t) => Math.floor(t / DAY) + 1;
// the next time (>= t) the clock reads hour:minute
export function nextAt(t, hour, minute = 0) {
  const base = Math.floor(t / DAY) * DAY + hour * 60 + minute;
  return base >= t ? base : base + DAY;
}
