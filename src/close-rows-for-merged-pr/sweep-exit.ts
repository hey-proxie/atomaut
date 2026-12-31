/**
 * The exit code of a close run, after its rate-limit reading.
 * Imports are relative: the close job runs with no install or build.
 */

import { logRateLimit } from "./rate-limit-reading.ts";

/**
 * Every exit after the "before sweep" reading pairs it with an "after sweep" reading, so the job log always carries a before and after pair.
 * @param code the exit code the run takes
 * @returns the same code, for the run to answer
 */
export function codeAfterSweep(code: number): number {
  logRateLimit("after sweep (dispatch)");
  return code;
}
