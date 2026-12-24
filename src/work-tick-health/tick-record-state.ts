/**
 * The record's state file as the readers see it: the standing comment's id, the row the tick created, and whether the last write was refused. A file that cannot
 * be read is a state, not an absence.
 */
import { readFileSync } from "node:fs";
import { MS_PER_SECOND, clock } from "./tick-reading.ts";

/**
 * `commentId` is the standing comment once known; `unwritten` is set from the first refused write until one lands, with the reason; `row` is the standing row THE TICK
 * CREATED (done-when 2: created once and recorded, never found by title), kept here because the project declaration is another repository's file that no tick writes.
 */
export type TickRecordState = { commentId: number | null; row: number | null; unwritten: { since: number; why: string } | null };

/**
 * THE ONE LINE `org-health` carries while the record is unwritten, or `null` when it is written (or has never been due). `since` is the first refused write.
 * @param state the record's state
 * @param now the current time, in epoch milliseconds
 * @returns the text, or null
 */
export function tickRecordUnwrittenLine(state: TickRecordState, now: number): string | null {
  if (state.unwritten === null) return null;
  const minutes = Math.max(0, Math.round((now - state.unwritten.since) / (60 * MS_PER_SECOND)));
  return `the tick record is unwritten since ${clock(state.unwritten.since)} (${minutes} min): ${state.unwritten.why}. Slow ticks are not being recorded and wake nobody.`;
}

/**
 * The state, or the empty one when there is no file. A file that is there and cannot be read is `unwritten` with that as the reason: absence of a reading is not a
 * written record, and the next tick rewrites the file whole.
 * @param path the state file
 * @param now the current time, in epoch milliseconds
 * @returns the state
 */
export function readTickRecordState(path: string, now: number = Date.now()): TickRecordState {
  const read = recordStateTextOf(path);
  if ("missing" in read) return { commentId: null, row: null, unwritten: null };
  if ("unreadable" in read) return { commentId: null, row: null, unwritten: { since: now, why: `the record state at ${path} could not be read (${read.unreadable})` } };
  return parsedRecordState({ text: read.text, path, now });
}

function recordStateTextOf(path: string): { text: string } | { missing: true } | { unreadable: string } {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { missing: true };
    return { unreadable: String((error as Error).message).split("\n")[0] };
  }
}

function parsedRecordState({ text, path, now }: { text: string; path: string; now: number }): TickRecordState {
  try {
    const { commentId, row, unwritten } = JSON.parse(text);
    return {
      commentId: Number.isInteger(commentId) ? commentId : null,
      row: Number.isInteger(row) && row > 0 ? row : null,
      unwritten: unwritten && Number.isFinite(unwritten.since) && typeof unwritten.why === "string" ? { since: unwritten.since, why: unwritten.why } : null,
    };
  } catch {
    return { commentId: null, row: null, unwritten: { since: now, why: `the record state at ${path} is not valid JSON` } };
  }
}
