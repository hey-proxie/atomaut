/** The stderr lines that say which checks did not answer or were not run, so a partial audit is not read as a clean one. */
import type { CheckGaps, PartialAudit } from "../queue/ready-label-audit.types.ts";

/**
 * The stderr line that says how many checks did not answer, and why, when any did not.
 * @param given the outcome of the run
 * @param given.refused the checks that refused for an unexplained reason
 * @param given.notRun the checks that could not run for the named credential gap
 * @param given.total how many checks were asked
 */
export function reportPartialAudit({ refused, notRun, total }: PartialAudit): void {
  const partial = refused.length + notRun.length;
  if (partial > 0) {
    process.stderr.write(`\n${partial} of ${total} check(s) did not answer -- ${partialClauses({ refused, notRun }).join("; ")}. `
      + `The count above is a PARTIAL audit and must not be read as a clean one -- an unasked question `
      + "and a question answered `none` are different states.\n");
  }
}

/**
 * The clauses that name the checks which did not answer, one per kind of gap.
 * @param given the checks that did not answer
 * @param given.refused the checks that refused for an unexplained reason
 * @param given.notRun the checks that could not run for the named credential gap
 */
function partialClauses({ refused, notRun }: CheckGaps): string[] {
  const clauses: string[] = [];
  if (notRun.length > 0) {
    clauses.push(`${notRun.length} could not run for #546's one named, ungrantable credential gap: `
      + `${notRun.join(", ")}`);
  }
  if (refused.length > 0) {
    clauses.push(`${refused.length} refused for an unexplained reason: ${refused.join(", ")}`);
  }
  return clauses;
}

/**
 * The stderr line that names the checks skipped for a keyed tracker, when there are any.
 * @param skipped the checks that were not run
 */
export function reportSkippedChecks(skipped: string[]): void {
  if (skipped.length > 0) {
    process.stderr.write(`\n${skipped.length} check(s) were NOT RUN for a keyed tracker, because the reader each one uses is aimed at the primary project: ${skipped.join(", ")}. `
      + "They are not counted as clean for it.\n");
  }
}
