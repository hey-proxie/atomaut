/**
 * The gaps between recorded ticks: how many ticks the record never saw, and the gap row that says what the runner can tell about them.
 */
import { TICK_INTERVAL_MS } from "./window-end.ts";
import type { GapReading } from "./gap-reading.types.ts";

/**
 * A GAP ROW: ticks the record never saw, with the time and the CAUSES THE RUNNER CAN KNOW. `runner-refused` is a `refused` row after the last
 * tick; `host-restarted` is a boot id that differs from the last tick's; otherwise `no-tap-file`, which is the honest remainder -- the live tick
 * left no reads for those ticks (it did not run, or its tap failed), or this runner was away so long the tap's hour of files was pruned. Not told
 * apart, and not guessed at.
 * @param given the parts of the gap
 * @param given.gap the missing ticks, from gapBetween
 * @param given.tickMs the tick after the gap, in UTC milliseconds
 * @param given.last the last recorded tick
 * @param given.last.tickMs the tick's UTC milliseconds
 * @param given.last.bootId the host's boot id at that tick, or null
 * @param given.rows the diff record's rows
 * @param given.now the time the row is stamped with
 * @param given.bootId the host's boot id, or null
 */
export function gapRow({ gap, tickMs, last, rows, now, bootId }: {
        gap: NonNullable<ReturnType<typeof gapBetween>>; tickMs: number; last: { tickMs: number; bootId: string | null; };
        rows: any[]; now: Date; bootId: string | null;
    }) {
  const causes = [];
  if (rows.some((row) => row.kind === "refused" && Date.parse(row.at) > last.tickMs)) causes.push("runner-refused");
  if (bootId !== null && last.bootId !== null && bootId !== last.bootId) causes.push("host-restarted");
  if (causes.length === 0) causes.push("no-tap-file");
  return { kind: "gap", at: now.toISOString(), missing: gap.missing, firstMissingUtc: gap.firstMissingUtc,
    lastMissingUtc: new Date(tickMs - TICK_INTERVAL_MS).toISOString(), causes };
}

/**
 * Ticks that never reached a file between the last recorded one and this one, so "1,440 consecutive ticks" is
 * computable from the record. #2849 names a tick by its UTC milliseconds, not by a counter, so a miss is read off the
 * elapsed time: rounded to whole intervals, which absorbs a timer's seconds of jitter. `null` when nothing is missing.
 * @param previousMs the last recorded tick's UTC milliseconds, or null for none
 * @param tickMs the tick about to be recorded, in UTC milliseconds
 */
export function gapBetween(previousMs: number | null, tickMs: number): GapReading | null {
  if (previousMs === null) return null;
  const missing = Math.round((tickMs - previousMs) / TICK_INTERVAL_MS) - 1;
  return missing < 1 ? null : { missing, firstMissingUtc: new Date(previousMs + TICK_INTERVAL_MS).toISOString() };
}
