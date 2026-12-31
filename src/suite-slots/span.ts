/** A length of time in the words of the suite slots. PURE. */

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/** `ms` as `4m12s`. */
export function span(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / MS_PER_SECOND));
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}m${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}s`;
}
