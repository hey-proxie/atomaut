/**
 * Whether a run's outcome is still to come: what its outcome file says.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isOutcomeWritten, parseOutcome } from "../pool-settle/pool-outcome.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";

/**
 * Whether a run has written no outcome but a `working` note: no outcome file since it was last marked stale, or one that says `working`.
 * @param entry The run's queue entry.
 * @param dir The run's folder.
 */
export function awaitsOutcome(entry: Entry, dir: string): boolean {
  if (!isOutcomeWritten(dir)) return true;
  return outcomeSaysWorking(entry, dir);
}

function outcomeSaysWorking(entry: Entry, dir: string): boolean {
  try {
    return parseOutcome(readFileSync(join(dir, OUTCOME_FILE), "utf8"), { talk: entry.talk === true }).kind === "working";
  } catch {
    return false;
  }
}
