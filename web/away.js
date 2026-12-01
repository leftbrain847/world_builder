// How much city time passes while you're away: slower than live play, never more than a cap, nothing for short breaks.
export function awayTicks(secs, A, ticksPerDay) {
  if (!(secs >= A.minSeconds)) return 0;
  const n = Math.min(Math.floor(secs * A.ticksPerSecond), A.maxDays * ticksPerDay);
  return n < 6 ? 0 : n;
}
