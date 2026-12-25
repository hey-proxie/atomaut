/** Sums of turns' tokens and dollars, the week's bounds, and the nearest-rank spread of a list of figures. */
import type { Tokens, TraceEvent } from "../store.ts";
import { DAYS_PER_WEEK, FIRST_RANK_PERCENT, LAST_RANK_PERCENT, MS_PER_DAY, PERCENT, THURSDAY, WEEK_MS } from "./constants.ts";
import type { Tally } from "./index.types.ts";

export const spread = (values: number[]) => ({ n: values.length, p50: nearestRank(values, FIRST_RANK_PERCENT), p90: nearestRank(values, LAST_RANK_PERCENT) });
export function nearestRank(values: number[], percent: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].toSorted((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((percent / PERCENT) * sorted.length) - 1)];
}

export const allTokens = (tokens: Tokens) => tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;
export const inputSide = (tokens: Tokens) => tokens.input + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;

export const emptyTally = (): Tally => ({ dollars: 0, priced: 0, unpriced: 0, turns: 0, tokens: 0 });
export const isInWeek = (event: TraceEvent, at: number) => event.at >= at && event.at < at + WEEK_MS;

export const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

/**
 * `tally` with `turn` counted in: one more turn, its tokens, and its dollars when it is priced. The caller's tally is not changed. PURE.
 * @param tally the running figures to add to
 * @param turn the turn to count in
 */
export function withTurn<T extends Tally>(tally: T, turn: TraceEvent): T {
  const counted = { ...tally, turns: tally.turns + 1, tokens: tally.tokens + (turn.tokens ? allTokens(turn.tokens) : 0) };
  if (typeof turn.costUsd === "number") return { ...counted, dollars: tally.dollars + turn.costUsd, priced: tally.priced + 1 };
  return { ...counted, unpriced: tally.unpriced + 1 };
}

/**
 * The Monday 00:00 UTC of the week holding `ms`.
 * @param ms a time in milliseconds since the epoch
 */
export function weekStart(ms: number) {
  const day = Math.floor(ms / MS_PER_DAY);
  return (day - ((day + THURSDAY) % DAYS_PER_WEEK)) * MS_PER_DAY;
}
