// @ts-check

import { attempt } from "../../lib/attempt.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { appendOutcome, outcomesPath } from "./outcome-record.ts";
import type { OutcomeRecord } from "./index.types.ts";

/**
 * Append `record` to the outcome log in `stateDirectory`, or say on the board's log why it could not be written.
 * A record that cannot be written does not change the run's end or review, which the queue already holds.
 *
 * @param stateDirectory the pool's state directory, which holds the outcome log
 * @param record the outcome record to append
 */
export function appendOutcomeSaying(stateDirectory: string, record: OutcomeRecord): void {
  const path = outcomesPath(stateDirectory);
  const appended = attempt(() => appendOutcome(path, record));
  if (!appended.ok) log(`${record.ticket}: its outcome record could not be written to ${path} (${messageOf(appended.error)})`);
}
