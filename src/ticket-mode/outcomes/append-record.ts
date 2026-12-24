// @ts-check

import { attempt } from "../../lib/attempt.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { appendOutcome, type OutcomeRecord, outcomesPath } from "./outcome-record.ts";

/**
 * Append `record` to the outcome log in `stateDir`, or say on the board's log why it could not be written.
 * A record that cannot be written does not change the run's end or review, which the queue already holds.
 *
 * @param stateDir the pool's state directory, which holds the outcome log
 * @param record the outcome record to append
 */
export function appendOutcomeSaying(stateDir: string, record: OutcomeRecord): void {
  const path = outcomesPath(stateDir);
  const appended = attempt(() => appendOutcome(path, record));
  if (!appended.ok) log(`${record.ticket}: its outcome record could not be written to ${path} (${messageOf(appended.error)})`);
}
