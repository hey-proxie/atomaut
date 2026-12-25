import { unsettledVerdict } from "../settle-closed-status.ts";
import type { Refusal } from "../settle-closed-status.types.ts";

/**
 * Exit 1 names the rows it could not close, and exit 2 means a lookup failed: that is inconclusive, never fine.
 */
export const EXIT = { DONE: 0, COULD_NOT_CLOSE: 1, CANNOT_ASK: 2, STATUS_NOT_MOVED: 3 };

/**
 * THE EXIT BOTH CLOSE-ROWS PATHS TAKE, PURE (#1299). A row that could not be closed outranks a closed row whose
 * Status did not move, and BOTH are named, never counted. `STATUS_NOT_MOVED` is its own code because "closed,
 * but the board still shows it live" is a different fact from "not closed", with a different repair.
 *
 * ONE DECISION FOR BOTH PATHS, and the dispatch path's `main()` calls it: `worker-capture`'s review of #1357
 * showed the dispatch path's exit 3 lived only in `main()`, where reverting it to `DONE` left the suite green.
 *
 * A BRIDGE UNTIL THE PROJECT IS READABLE (#546): CI's token cannot read the user-owned Project, so every move
 * in CI is refused with the same `NOT_FOUND`, and trunk.yml read FAILURE on every merge while the code was
 * green (run 34769927592, `02ae7420`). When EVERY refusal is `project-unreadable`, the run exits `DONE` with a
 * DEGRADED line naming the rows; ANY other refusal still exits `STATUS_NOT_MOVED`. The cause is classified
 * where the refusal is made (`refusalCause`), never matched in log text here.
 *
 * @param given the rows that could not be closed, and the refusals of the Statuses that did not move
 * @param given.failed the rows that could not be closed
 * @param given.unsettled the refusals of the Statuses that did not move
 * @param prefix the log prefix -- `CLOSE-ROWS` for the immediate path, `SWEEP` for the backstop
 * @returns the exit code and the lines to print
 */
export function closeRowsExit({ failed, unsettled }: { failed: number[]; unsettled: Refusal[]; }, prefix: string): { code: number; lines: string[]; } {
  const verdict = unsettledVerdict(unsettled);
  const lines = [...failedLines(failed, prefix), ...unsettledLines({ unsettled, verdict, prefix })];
  if (failed.length > 0) return { code: EXIT.COULD_NOT_CLOSE, lines };
  if (verdict.other.length > 0) return { code: EXIT.STATUS_NOT_MOVED, lines };
  return { code: EXIT.DONE, lines };
}

function failedLines(failed: number[], prefix: string): string[] {
  return failed.length > 0 ? [`${prefix}: could not close ${failed.length}: ${failed.join(" ")}`] : [];
}

function unsettledLines({ unsettled, verdict, prefix }: { unsettled: Refusal[]; verdict: ReturnType<typeof unsettledVerdict>; prefix: string; }): string[] {
  if (verdict.degraded) {
    return [`${prefix}: DEGRADED -- closed, but Status NOT moved for ${unsettled.length}: ${namedRows(unsettled)} `
      + "-- every refusal was project-unreadable (the token cannot read the Project, #546)"];
  }
  if (unsettled.length > 0) {
    return [`${prefix}: closed, but Status NOT moved for ${unsettled.length}: ${namedRows(unsettled)} `
      + `-- the board still shows them at a live Status (not project-unreadable: ${namedRows(verdict.other)})`];
  }
  return [];
}

function namedRows(refusals: { row: number; }[]): string {
  return refusals.map((r) => `#${r.row}`).join(" ");
}
