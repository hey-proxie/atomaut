/**
 * The fields of the text of a `/proc/<pid>/stat`.
 */
import type { LiveProcess } from "../suite-slot-record.types.ts";

/** `/proc/<pid>/stat` after the `(comm)` field: state, ppid, and nice as the 17th. */
const STAT_PPID = 1;
const STAT_NICE = 16;
const STAT_START = 19;

/** The parent's pid in `stat`, or 0 for no text. PURE. */
export function parentIn(stat: string): number {
  return stat === "" ? 0 : Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ", STAT_PPID + 1)[STAT_PPID]);
}

/** The parent's pid and the niceness in `stat`. PURE. */
export function parentAndNiceIn(stat: string): Pick<LiveProcess, "ppid" | "nice"> {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return { ppid: Number(fields[STAT_PPID]), nice: Number(fields[STAT_NICE]) };
}

/** The start time in `stat`, the text of a `/proc/<pid>/stat`; null for no text. PURE. */
export function startTimeIn(stat: string): string | null {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return stat === "" ? null : (fields[STAT_START] ?? null);
}
