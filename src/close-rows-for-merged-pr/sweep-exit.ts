/**
 * The exit of a close run, after its rate-limit reading.
 * Imports are relative: the close job runs with no install or build.
 */

import { logRateLimit } from "./rate-limit-reading.ts";

/**
 * Every exit after the "before sweep" reading pairs it with an "after sweep" reading, so the job log always carries a before and after pair.
 * @param code the exit code the run takes
 * @returns never, because the process exits
 */
export function exitAfterSweep(code: number): never {
  logRateLimit("after sweep (dispatch)");
  process.exit(code);
}
