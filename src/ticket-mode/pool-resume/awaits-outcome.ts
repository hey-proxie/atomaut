/**
 * Whether a run's outcome is still to come: what its outcome file says.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isOutcomeWritten, parseOutcome } from "../pool-settle/pool-outcome.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";

/**
 * Whether a run has written no outcome but a `working` note: no outcome file since it was last marked stale, or one that says `working`.
 * @param entry The run's queue entry.
 * @param directory The run's folder.
 */
export function isAwaitingOutcome(entry: Entry, directory: string): boolean {
  if (!isOutcomeWritten(directory)) return true;
  return doesOutcomeSayWorking(entry, directory);
}

function doesOutcomeSayWorking(entry: Entry, directory: string): boolean {
  try {
    return parseOutcome(readFileSync(join(directory, OUTCOME_FILE), "utf8"), { talk: entry.talk === true }).kind === "working";
  } catch {
    return false;
  }
}
