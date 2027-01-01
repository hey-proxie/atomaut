// @ts-check
/** The last hour's holds of the board thread. The watcher adds to it; `/api/health` and the metrics sender read it. */
import type { Clock, HeldByCall, HoldRecord, KeptHold, LoopHoldFigures } from "./loop-holds.types.ts";

/** How far back the figures look, in ms. */
const HOUR_MS = 3_600_000;
/** A hold longer than this, in ms, is kept by what held the thread (HEY-660). */
const NAMED_OVER_MS = 2000;
/** The most calls that are named, the longest first: each is a series of its own. */
const NAMED_MOST = 10;

/**
 * A record of the last hour's holds.
 * @param now the clock, in ms since the epoch
 */
export function createHoldRecord(now: Clock = Date.now): HoldRecord {
  let kept: KeptHold[] = [];
  let isWatched = false;
  const lastHour = (): KeptHold[] => (kept = kept.filter(({ at }) => at > now() - HOUR_MS));
  return {
    watch: () => { isWatched = true; },
    add: (hold) => { lastHour().push({ ...hold, at: now() }); },
    figures: () => (isWatched ? figuresOf(lastHour()) : undefined),
    heldByCall: () => heldByCallOf(lastHour()),
  };
}

function figuresOf(holds: readonly KeptHold[]): LoopHoldFigures {
  const longest = holds.toSorted((a, b) => b.ms - a.ms)[0];
  return { lastHour: holds.length, longestMs: longest?.ms ?? 0, longestIn: longest?.running ?? null };
}

/** The longest hold in `holds` of each call that held the thread over {@link NAMED_OVER_MS}, a call being its function and the nearest frame of ours. PURE. */
function heldByCallOf(holds: readonly KeptHold[]): HeldByCall[] {
  const longestLast = holds.filter(({ ms }) => ms > NAMED_OVER_MS).toSorted((a, b) => a.ms - b.ms);
  const byCall = new Map(longestLast.map(({ running, ms }) => [running.split(" < ", 1)[0], ms]));
  return [...byCall].map(([heldBy, ms]) => ({ heldBy, ms })).toSorted((a, b) => b.ms - a.ms).slice(0, NAMED_MOST);
}

/** The board thread's own record: one for the process, as its calls' record is. */
export const loopHoldRecord: HoldRecord = createHoldRecord();
