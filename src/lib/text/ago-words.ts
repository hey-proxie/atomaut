/** module: how long ago something was, in the words the board says a duration in */

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

/**
 * How long ago `at` was from `now`, as the board says a duration: `5 min`, `3 h 10 min`, `2 d 4 h`. PURE.
 * @param at the moment it was (ms)
 * @param now the moment it is said (ms)
 */
export function agoWords(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / MS_PER_MINUTE));
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return `${hours} h ${minutes % MINUTES_PER_HOUR} min`;
  return `${Math.floor(hours / HOURS_PER_DAY)} d ${hours % HOURS_PER_DAY} h`;
}
