/**
 * The time units a trace is counted in, and how a moment is written for a reader.
 */

export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const WEEK_DAYS = 7;
export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * 60 * MS_PER_SECOND;
const SECONDS_PER_MINUTE = 60;

export const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM:SS".length).replace("T", " ");

export function clock(ms: number) {
  const seconds = Math.round(ms / MS_PER_SECOND);
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}s`;
}

/**
 * The minute of an instant, as `YYYY-MM-DDTHH:MM` in UTC.
 * @param ms the instant, in milliseconds
 */
export const isoMinute = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM".length);
