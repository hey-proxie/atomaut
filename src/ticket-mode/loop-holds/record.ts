// @ts-check
/** The last hour's holds of the board thread. The watcher adds to it; `/api/health` and the metrics sender read it. */
import type { EpochClock, HoldRecord, KeptHold, LoopHoldFigures } from "./loop-holds.types.ts";

/** How far back the figures look, in ms. */
const HOUR_MS = 3_600_000;

/**
 * A record of the last hour's holds.
 * @param now the clock, in ms since the epoch
 */
export function createHoldRecord(now: EpochClock = Date.now): HoldRecord {
  let kept: KeptHold[] = [];
  let isWatched = false;
  const lastHour = (): KeptHold[] => (kept = kept.filter(({ at }) => at > now() - HOUR_MS));
  return {
    watch: () => { isWatched = true; },
    add: (hold) => { lastHour().push({ ...hold, at: now() }); },
    figures: () => (isWatched ? figuresOf(lastHour()) : undefined),
  };
}

function figuresOf(holds: readonly KeptHold[]): LoopHoldFigures {
  const longest = holds.toSorted((a, b) => b.ms - a.ms)[0];
  return { lastHour: holds.length, longestMs: longest?.ms ?? 0, longestIn: longest?.running ?? null };
}

/** The board thread's own record: one for the process, as its calls' record is. */
export const loopHoldRecord: HoldRecord = createHoldRecord();
