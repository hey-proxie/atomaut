/**
 * Whether somebody still owes a commit for one row.
 */

import type { DeliveringPr, RowFacts } from "./in-build.types.ts";

/**
 * Whether somebody still owes a commit for this row: it is in build when no pull request that is open or merged closes it, no declared delivery proposes its commits, it declares a path, and it has no sub-issues.
 * A closed pull request that never merged proposes nothing, so an abandoned one leaves the row in build. The closed check never fires under today's query, which hides closed pull requests, and it stays as a guard against a future query that shows them.
 * `declaresPaths` is false both for a row naming no path and for one whose paths the parser cannot read, so the second kind reads as not owing a commit; the fix belongs in the parser.
 *
 * @param row the row's facts, as `rowFactsFor` builds them
 */
export function isInBuild(row: RowFacts): boolean {
  if (row.closingPr && row.closingPr.state !== "CLOSED") return false;
  if (isProposedByDeclaredDelivery(row.deliveringPr) || !row.declaresPaths) return false;
  return !(row.subIssues > 0);
}

/**
 * A closed pull request proposes nothing, and a declaration that changes no path the Region declares is an author's claim rather than a proposal. A remedy must not let a row be cleared by a pull request that never proposed its commits.
 *
 * @param delivering the declared delivery, if there is one
 */
function isProposedByDeclaredDelivery(delivering: DeliveringPr | undefined): boolean {
  if (delivering === undefined) return false;
  return delivering.state !== "CLOSED" && delivering.proposesRegionPath;
}
