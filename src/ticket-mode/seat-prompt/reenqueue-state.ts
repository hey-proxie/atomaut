/**
 * The state directory, and the canary state read from it (HEY-91).
 *
 * `REVIEWER_STATE_DIR` is read when this module is imported, as it was in `work-gate/vocabulary.ts`, which re-exports it: only what loaded `vocabulary.ts` before loads this.
 * Moved, unchanged, from `work-gate/vocabulary.ts` and `work-gate/causes/pr-ejected.ts`.
 *
 * @module
 */

import { existsSync, readFileSync } from "node:fs";
import { stateEntryPath } from "../../host-config.ts";
import { CANARY_STATE_FILE, type CanaryState, emptyCanaryState, parseCanaryState } from "./canary-state.ts";

/** Where the org's runtime state lives -- beside `wake.ts`'s ledger, which defaults to the same directory. */
export const REVIEWER_STATE_DIR = stateEntryPath("");

/** The flag's state, read from the state directory; absent, unreadable or malformed is OFF, and a malformed file is said so it is not a silent default. */
export function readReenqueueState(dir: string = REVIEWER_STATE_DIR, log: (line: string) => void = (line) => process.stderr.write(line)): CanaryState {
  const path = `${dir}/${CANARY_STATE_FILE}`;
  if (!existsSync(path)) return emptyCanaryState();
  try {
    return parseCanaryState(readFileSync(path, "utf8"));
  } catch (error) {
    log(`queue.reenqueueEjected: ${CANARY_STATE_FILE} is unreadable (${String((error as Error).message).split("\n")[0]}); the flag reads OFF.\n`);
    return emptyCanaryState();
  }
}
