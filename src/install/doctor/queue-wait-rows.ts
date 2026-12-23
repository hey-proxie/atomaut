// @ts-check
/**
 * REPORT THE RUNS THAT WAIT.
 */

import type { DoctorDeps } from "./doctor-deps.ts";
import { type Check, warned } from "./check-row.ts";
import { waitDayRows } from "../doctor-wait-days.ts";
import { spanRows } from "../doctor-spans.ts";
import { longWaitSentence, type LongWait } from "../../ticket-mode/board-view/long-waits.ts";

/** The rows for the wait days `deps` configures, dated by `deps`'s `now`: none when it configures none. */
export function waitDayRowsOf(deps: DoctorDeps): Check[] {
  return deps.waitDays === undefined ? [] : waitDayRows(deps.waitDays(), deps.now());
}

/** The rows for the spans `deps` configures, dated by `deps`'s `now`: none when it configures none. */
export function spanRowsOf(deps: DoctorDeps): Check[] {
  return deps.spans === undefined ? [] : spanRows(deps.spans(), deps.now());
}

/**
 * A queued run that has waited more than two hours on the same ticket (A11-298): one warning row each, saying what it waits on and whether that ticket can move by itself. A wait is not a failure, so the row is `ok`, and
 * the fix is what ends the wait. Nothing when no run has waited that long, or the queue cannot be read.
 */
export function longWaitChecks(deps: DoctorDeps): Check[] {
  const now = deps.now();
  return (deps.longWaits() ?? []).map((wait) => warned(`long wait ${wait.key}`, longWaitSentence(wait, now), longWaitFix(wait)));
}

/** What ends a long wait: the ticket it waits on moving, or, when that ticket cannot move by itself, a person finishing or removing it, or the relation or run that holds the wait. */
function longWaitFix({ kind, on, holder }: LongWait): string {
  const ends = kind === "files" ? `remove the run holding the files` : `remove the blocker relation in the tracker`;
  if (!holder.moves) return `${on} cannot move by itself: finish it, or ${ends}`;
  return kind === "files" ? `it ends when ${on} lets go of the files; press Start anyway on the run's card to run it beside ${on}` : `it ends when ${on} is done; if it should not block, ${ends}`;
}
