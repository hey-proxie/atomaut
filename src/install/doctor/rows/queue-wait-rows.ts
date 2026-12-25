// @ts-check
/**
 * REPORT THE RUNS THAT WAIT.
 */

import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { warned } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { waitDayRows } from "../doctor-wait-days.ts";
import { spanRows } from "../doctor-spans.ts";
import { longWaitSentence } from "../../../ticket-mode/board-view/long-waits.ts";
import type { LongWait } from "../../../ticket-mode/board-view/long-waits.types.ts";

/**
 * The rows for the wait days `dependencies` configures, dated by its `now`: none when it configures none.
 * @param dependencies what the doctor reads from the machine, including the wait days and the clock
 */
export function waitDayRowsOf(dependencies: DoctorDependencies): Check[] {
  return dependencies.waitDays === undefined ? [] : waitDayRows(dependencies.waitDays(), dependencies.now());
}

/**
 * The rows for the spans `dependencies` configures, dated by its `now`: none when it configures none.
 * @param dependencies what the doctor reads from the machine, including the spans and the clock
 */
export function spanRowsOf(dependencies: DoctorDependencies): Check[] {
  return dependencies.spans === undefined ? [] : spanRows(dependencies.spans(), dependencies.now());
}

/**
 * A queued run that has waited more than two hours on the same ticket: one warning row each, saying what it waits on and whether that ticket can move by itself. A wait is not a failure, so the row is `ok`, and
 * the fix is what ends the wait. Nothing when no run has waited that long, or the queue cannot be read.
 * @param dependencies what the doctor reads from the machine, including the long waits and the clock
 */
export function longWaitChecks(dependencies: DoctorDependencies): Check[] {
  const now = dependencies.now();
  return (dependencies.longWaits() ?? []).map((wait) => warned(`long wait ${wait.key}`, longWaitSentence(wait, now), longWaitFix(wait)));
}

/**
 * What ends a long wait: the ticket it waits on moving, or, when that ticket cannot move by itself, a person finishing or removing it, or the relation or run that holds the wait.
 * @param wait the long wait the fix is for
 * @param wait.kind whether the wait is on the files a run holds, or on a blocker relation in the tracker
 * @param wait.on the key of the ticket the run waits on
 * @param wait.holder the run or relation holding the wait; its `moves` says whether that ticket can move by itself
 */
function longWaitFix({ kind, on, holder }: LongWait): string {
  const ends = kind === "files" ? `remove the run holding the files` : `remove the blocker relation in the tracker`;
  if (!holder.moves) return `${on} cannot move by itself: finish it, or ${ends}`;
  return kind === "files" ? `it ends when ${on} lets go of the files; press Start anyway on the run's card to run it beside ${on}` : `it ends when ${on} is done; if it should not block, ${ends}`;
}
