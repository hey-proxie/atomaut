/**
 * How a time and a duration are written in a waterfall.
 */

export const MS_PER_SECOND = 1000;

const SECONDS_PER_MINUTE = 60;

const MINUTES_PER_HOUR = 60;

const SHORT_SHA = 7;

export function duration(ms: number) {
  const seconds = Math.round(ms / MS_PER_SECOND);
  if (seconds === 0 && ms > 0) return "<1s";
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (minutes === 0) return `${seconds}s`;
  if (minutes < MINUTES_PER_HOUR) return `${minutes}m${pad(seconds % SECONDS_PER_MINUTE)}s`;
  return `${Math.floor(minutes / MINUTES_PER_HOUR)}h${pad(minutes % MINUTES_PER_HOUR)}m${pad(seconds % SECONDS_PER_MINUTE)}s`;
}

export const stamp = (ms: number) => new Date(ms).toISOString().slice(0, "YYYY-MM-DDTHH:MM:SS".length).replace("T", " ");

export const short = (sha: string | undefined) => (sha ?? "?").slice(0, SHORT_SHA);
