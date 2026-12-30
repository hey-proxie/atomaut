/** The span a reading is taken over, and how `--since` spells it. PURE. */

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
/** The widest window a `Date` can start: 100,000,000 days, the range of JavaScript's time value. A wider one has no start to print, so it is refused and not turned into a `RangeError` at the end of the CLI. */
export const MAX_WINDOW_MS = 8.64e15;
/** The reading is DAILY, so a bare `node src/decisions/provider-confidence.ts` asks for the last day. */
export const DEFAULT_WINDOW_MS = MS_PER_DAY;

const WINDOW_UNITS: Readonly<Record<string, number>> = { m: MS_PER_MINUTE, h: MS_PER_HOUR, d: MS_PER_DAY };

/**
 * `30m`, `24h` or `7d` as milliseconds; anything else, or a span past {@link MAX_WINDOW_MS}, is `undefined`, because a window guessed at would be a reading of some other span.
 * @param text the window as written, such as `24h`
 */
export function parseWindow(text: string): number | undefined {
  const match = /^(\d+)([mhd])$/.exec(text);
  const unit = match?.[2] === undefined ? undefined : WINDOW_UNITS[match[2]];
  const count = match?.[1] === undefined ? 0 : Number(match[1]);
  const span = unit === undefined ? 0 : count * unit;
  return span > 0 && span <= MAX_WINDOW_MS ? span : undefined;
}
