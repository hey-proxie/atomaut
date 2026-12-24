/**
 * The state directory, and the canary state read from it.
 *
 * @module
 */

import { existsSync, readFileSync } from "node:fs";
import { stateEntryPath } from "../../host/host-config.ts";
import { CANARY_STATE_FILE, type CanaryState, emptyCanaryState, parseCanaryState } from "./canary-state.ts";

/**
 * Where the org's runtime state lives -- beside `wake.ts`'s ledger, which defaults to the same directory.
 * It is read when this module is imported, and `work-gate/vocabulary.ts` re-exports it, so only what loaded `vocabulary.ts` before loads this.
 */
export const REVIEWER_STATE_DIR = stateEntryPath("");

/**
 * The flag's state, read from the state directory; absent, unreadable or malformed is OFF, and a malformed file is said so it is not a silent default.
 *
 * @param dir the state directory the canary state file is in
 * @param log writes the line that says a file is unreadable, to stderr by default
 */
export function readReenqueueState(dir: string = REVIEWER_STATE_DIR, log: (line: string) => void = (line) => process.stderr.write(line)): CanaryState {
  const path = `${dir}/${CANARY_STATE_FILE}`;
  if (!existsSync(path)) return emptyCanaryState();
  return parseStateFile(path, log);
}

function parseStateFile(path: string, log: (line: string) => void): CanaryState {
  try {
    return parseCanaryState(readFileSync(path, "utf8"));
  } catch (error) {
    log(`queue.reenqueueEjected: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n")[0]}); the flag reads OFF.\n`);
    return emptyCanaryState();
  }
}
