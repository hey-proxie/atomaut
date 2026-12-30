/**
 * Reads one number a pull request body names: a row, or a pull request.
 * Imports are relative: the close job runs with no install or build.
 */

import { rows } from "../plugins/rows.ts";
import { gh } from "./code-host-call.ts";
import type { DeclaredRowReading } from "./declared-row-lookups.types.ts";

/**
 * #2822: READS ONE DECLARED ROW THE WAY THE MAIN LOOKUP READS A RESOLVED ONE -- state, labels and the last
 * `ReopenedEvent` -- so a row reopened after the merge is still `skip`, whatever produced the plan. `null` for
 * a number that is no issue here (a PR number, a typo) or a read that failed: "could not read" is never "closed".
 * @param rowNumber the declared row's number
 * @param repository the repository the row is in
 * @returns the row's number, state, labels and last reopen, or `null`
 */
export function liveLookupDeclaredRow(rowNumber: number, repository: string): DeclaredRowReading | null {
  try {
    return rows().declaredRowOf({ repo: repository, number: rowNumber, run: gh });
  } catch (error) {
    console.log(`CLOSE-ROWS: could not read declared #${rowNumber} -- ${Error.isError(error) ? error.message : error}`);
    return null;
  }
}

/** A11-539: whether `number` of `repository` is a pull request. A refused read, and a number that is neither an issue nor a pull request, are both "not known to be one": the caller then reads it as unreadable, as before. */
export function isLivePullRequest(number: number, repository: string): boolean {
  try {
    return rows().isPullRequestNumber({ repo: repository, number, run: gh });
  } catch {
    return false;
  }
}

/** A11-539: the line both close paths print for a `Closes: none` reason whose `number` is a pull request, under their own `prefix`. */
export function pullRequestNotRowLine(prefix: "CLOSE-ROWS" | "SWEEP", number: number): string {
  return `${prefix}: #${number} is a pull request, not a row -- skipped`;
}
