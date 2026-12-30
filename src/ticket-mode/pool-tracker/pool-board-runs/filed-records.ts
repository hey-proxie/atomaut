// @ts-check
/**
 * What is written down about filed tickets: each one counted against the tracker's limit (HEY-293), and recorded on the After-merge checks that wait on the run (HEY-470).
 */

import { attempt } from "../../../lib/attempt.ts";
import { afterMergeChecksPath, changeChecks } from "../../after-merge/store.ts";
import { recordWorkTickets } from "../../after-merge/work.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import type { WriterRun, WriterTicket } from "../../queue/queue-entries-and-outcomes.ts";
import { noteFiled } from "../../tracker-upkeep/sweep.ts";

/**
 * Each ticket the board filed counts against the tracker's limit at once (HEY-293), not only at the next count. A record that cannot be written is said in the board's log.
 * @param stateDirectory the board's state directory
 * @param keys the tickets filed
 */
export function countFiled(stateDirectory: string, keys: readonly string[]): void {
  for (const key of keys) {
    const unrecorded = noteFiled(stateDirectory);
    if (unrecorded !== null) log(`board filing: ${key}: ${unrecorded}`);
  }
}

/**
 * Record the tickets of a run on the After-merge checks that wait on its request (HEY-470), as it ends: a finished run can be dismissed before the next sweep reads it. A checks file that cannot be written is logged, and the sweep copies them.
 * @param context the pool
 * @param run the run that ended
 * @param tickets the tickets it made
 */
export function noteWorkTickets(context: PoolContext, run: WriterRun, tickets: readonly WriterTicket[]): void {
  if (tickets.length === 0) return;
  const filed = new Map([[run.retryOf?.id ?? run.id, tickets.map(({ key }) => key)]]);
  const noted = attempt(() => changeChecks(afterMergeChecksPath(context.settings.stateDir), (file) => recordWorkTickets(file, filed)));
  if (!noted.ok) log(`the tickets of ${run.id} could not be recorded on the After-merge checks: ${messageOf(noted.error)}`);
}
