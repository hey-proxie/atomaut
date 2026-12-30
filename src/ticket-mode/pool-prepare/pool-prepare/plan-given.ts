// @ts-check
/** What a planning brief was given, written beside the run's outcome file for the stop hook to check the plan against. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { FindingsGiven } from "../../plan-claims/blocker-findings-check.types.ts";
import { CLAIMS_GIVEN_FILE } from "../../plan-claims/path-claims.ts";
import type { HeldClaim } from "../../plan-claims/path-claims.types.ts";
import { FINDINGS_GIVEN_FILE } from "../../worker-files/worker-files.ts";

/**
 * The pull requests each ticket of a planning run was told need a line in its plan, written beside the run's outcome file for the stop hook to check the plan against (A11-207).
 * @param directory The run's folder.
 * @param given What was given.
 */
export function writeFindingsGiven(directory: string, given: FindingsGiven): void {
  writeFileSync(join(directory, FINDINGS_GIVEN_FILE), `${JSON.stringify(given)}\n`);
}

/**
 * The paths other tickets held when a planning brief was written, beside the run's outcome file for the stop hook and the settle step to check the plan's folder claims against (A11-212).
 * @param directory The run's folder.
 * @param claims The paths other tickets held, as the claims list them.
 */
export function writeClaimsGiven(directory: string, claims: readonly HeldClaim[]): void {
  writeFileSync(join(directory, CLAIMS_GIVEN_FILE), `${JSON.stringify(claims)}\n`);
}
