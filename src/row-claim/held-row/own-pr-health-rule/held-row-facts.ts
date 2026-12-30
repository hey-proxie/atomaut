/**
 * The other rows a session holds, and the facts the rule judges each of them by.
 * Nothing here spawns `git`: every lookup goes through `gh`.
 */

import { isUnreadable } from "../../../lib/unreadable.ts";
import { gh, lookup } from "../../../merge-guard/lookups.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import { SESSION_PREFIX } from "../../../project/project-vocabulary.ts";
import { regionCovers } from "../../../region-paths/region-entries.ts";
import { declaredRegionFiles } from "../../../specs/region-paths.ts";
import { readClaimedRows } from "../../../ticket-port/rows-by-label.ts";
import type { DeliveryLookup, LookupSeams, PullRequestRef, RowShape } from "./held-row-facts.types.ts";
import { isInBuild } from "./in-build.ts";
import type { RowFacts } from "./in-build.types.ts";
import { withReviewHealth } from "./review-health.ts";
import { lookupClosingPrHealth, lookupDeliveringPr } from "./row-pulls.ts";
import type { RowsLookupSeams } from "./row-pulls.types.ts";

/**
 * Every other row `mySession` holds, with the facts `isInBuild` needs: `null` on any failed sub-lookup, because an inconclusive answer must never read as "nothing in build", which would silently defeat the rule this file exists to enforce.
 *
 * @param mySession the session whose held rows are looked up
 * @param excludeIssueNumber the row being claimed right now, never checked against itself
 * @param dependencies the seams the lookups run through: the runner, the log and the tracker
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.log the log a failed lookup is reported to
 * @param dependencies.repo the tracker the rows are in
 */
export function lookupHeldRows(mySession: string, excludeIssueNumber: number, dependencies: LookupSeams = {}): RowFacts[] | null {
  const otherHeld = lookupOtherHeldIssues(mySession, excludeIssueNumber, dependencies);
  if (otherHeld === null) return null;
  const rows: RowFacts[] = [];
  const complete = otherHeld.every((issueNumber) => {
    const facts = rowFactsFor(issueNumber, dependencies);
    if (facts !== null) rows.push(facts);
    return facts !== null;
  });
  return complete ? withReviewHealth(rows, dependencies) : null;
}

/**
 * Every other issue `mySession` currently holds (`in-progress` + `session:<name>`), excluding the row being claimed right now: `null` on a failed lookup, never `[]`, because a network failure must never read as "holds nothing".
 * The claimed rows are the one list the claim already reads, so no search is needed, and the session's own are told apart by their `session:` label.
 *
 * @param mySession the session whose held rows are looked up
 * @param excludeIssueNumber the row being claimed right now, never checked against itself
 * @param dependencies the lookup's seams: the runner and the tracker
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.repo the tracker whose rows are read
 */
export function lookupOtherHeldIssues(mySession: string, excludeIssueNumber: number, { run = gh, repo: repository = REPO }: RowsLookupSeams = {}): number[] | null {
  return lookup(() => {
    const mine = `${SESSION_PREFIX}${mySession}`;
    return readClaimedRows({ run, repo: repository })
      .filter((row) => row.labels.some((label) => label.name === mine))
      .map((row) => row.number).filter((n) => n !== excludeIssueNumber);
  });
}

/**
 * One held row's facts: `null` on any failed sub-lookup, for the reason `lookupHeldRows` gives.
 * The delivery lookup is made only for a row that would otherwise be in build, because a row already cleared cannot be cleared harder, so asking would spend a call on a question whose answer changes nothing.
 * A failed delivery lookup leaves the row in build rather than failing the read, because that clause can only clear a row, so `null` would turn every refusal into silence the moment GraphQL failed.
 * An absent `labels` or `blockedBy` reads as no wait, so a lookup that did not carry them leaves the row in build. The open pull request's number stays at row level rather than inside `closingPr`, because a test compares the two shapes whole and their keys must not move.
 *
 * @param issueNumber the held row's issue number
 * @param dependencies the seams the lookups run through
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.repo the tracker the row is in
 */
function rowFactsFor(issueNumber: number, dependencies: RowsLookupSeams = {}): RowFacts | null {
  const closing = lookupClosingPrHealth(issueNumber, dependencies);
  if (isUnreadable(closing)) return null;
  const shape = lookupRowShape(issueNumber, dependencies);
  if (shape === null) return null;
  const facts: RowFacts = { number: issueNumber, declaresPaths: shape.declaresPaths, subIssues: shape.subIssues,
    body: shape.body, labels: shape.labels, blockedBy: shape.blockedBy,
    closingPr: closing === undefined ? undefined : { state: closing.state },
    openPrNumber: openPrNumberOf(closing, undefined) };
  if (!isInBuild(facts)) return facts;
  return withDeclaredDelivery({ issueNumber, facts, closing, declaredPaths: shape.declaredPaths, dependencies });
}

function withDeclaredDelivery({ issueNumber, facts, closing, declaredPaths, dependencies }: DeliveryLookup): RowFacts {
  const delivering = lookupDeliveringPr(issueNumber, dependencies);
  if (delivering === undefined || isUnreadable(delivering)) return facts;
  return { ...facts, openPrNumber: openPrNumberOf(closing, delivering),
    deliveringPr: { state: delivering.state,
      proposesRegionPath: delivering.changedPaths.some(
        (path) => declaredPaths.some((entry) => regionCovers(entry, path))) } };
}

/**
 * What a row declares, and whether anyone owes a commit for it, each read from the tracker rather than a label. `null` on a failed lookup, never a guess.
 * The declared paths themselves are returned, not only whether there are any, because re-parsing the body a second time is how two readings of one Region drift apart.
 * `labels` and `blockedBy` ride the same call, because `waitingOn` reads all three of the row's waiting conditions off one object, and a second read would be a second round trip per held row. `declaredRegionFiles` is the tree's own parser, so a row whose Region it reads as empty names no file.
 * The sub-issue link cannot be self-applied the way a label can, because filing the sub-row is what creates it.
 *
 * @param issueNumber the row's issue number
 * @param dependencies the lookup's seams: the runner and the tracker
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.repo the tracker the row lives in
 */
export function lookupRowShape(issueNumber: number, { run = gh, repo: repository = REPO }: RowsLookupSeams = {}): RowShape | null {
  return lookup(() => {
    const view = rows().rowShapeFactsOf({ repo: repository, number: issueNumber, run });
    const declared = declaredRegionFiles(view.body ?? "") ?? [];
    return { declaresPaths: declared.length > 0, declaredPaths: declared,
      subIssues: view.subIssues,
      body: view.body ?? "", labels: view.labels, blockedBy: view.blockedBy };
  });
}

/**
 * Which of the row's pull requests is still open, since only an open one is outstanding work: a merged one is delivered and a closed one is abandoned.
 * The closing pull request wins over a declared delivery when both are open, because `Closes:` is GitHub's own resolution and `Delivers:` is a body field this repository parses, so the stronger fact comes first. In practice a row has at most one, since `Delivers:` exists for rows whose pull request must say `Closes: none`.
 *
 * @param closing the pull request that closes the row, if any
 * @param delivering the pull request that declares a delivery, if any
 */
function openPrNumberOf(closing: PullRequestRef | undefined, delivering: PullRequestRef | undefined): number | undefined {
  if (closing && closing.state === "OPEN") return closing.number;
  if (delivering && delivering.state === "OPEN") return delivering.number;
  return undefined;
}
