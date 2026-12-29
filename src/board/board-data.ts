// @ts-check
/**
 * Every figure in the board report is read from GitHub or git, never copied from a message, because a report assembled from messages is a report of claims. REPO stays exported from this path because five other modules import it here. The gate predicates live in board-gates.ts, a module with no process in it, so a test of the selection runs without this file.
 */

import { issues } from "../board-data/issue-listing.ts";
import { mergeState, misAuthored } from "../board-data/main-history.ts";
import { listedMilestones, milestone } from "../board-data/milestones.ts";
import { reported } from "../board-data/recorded-entries.ts";
import { countable } from "../board-data/row-selection.ts";
import { foundByChairman } from "../decisions/found-by-chairman.ts";

export { gateVerdicts, isConformanceGate, latestVerdictGate, worstVerdict } from "../board-data/board-gates.ts";
export { realPageCaptureAge } from "../board-data/capture-age-reading.ts";
export { gh, git, ROOT } from "../board-data/checkout-commands.ts";
export { composeConflictMetrics, conflictMetrics, hotspotFiles, MEDIAN, mergeLifetimeMinutes, MINUTE_MS, P90 } from "../board-data/conflict-metrics/conflict-metrics.ts";
export { mergedPRNeededReconciliation } from "../board-data/conflict-metrics/merge-reconciliation.ts";
export { PR_WINDOW_LIMIT, prsClosedUnmerged, prsMerged, prsOpened } from "../board-data/conflict-metrics/pull-windows.ts";
export { issues } from "../board-data/issue-listing.ts";
export { mergeState, misAuthored } from "../board-data/main-history.ts";
export { daysUntil, MILESTONE, milestone } from "../board-data/milestones.ts";
export { READ_SET_PATHS, readSetIsNotMain } from "../board-data/read-set.ts";
export { achievementsWhoseWorldMoved, HOURS_MS, reported, REPORTED_KINDS } from "../board-data/recorded-entries.ts";
export { countable, META_LABEL, outOfRelease, readyRows, unclassified } from "../board-data/row-selection.ts";
export { REPO } from "../project/project-identity.ts";
export { OUT_OF_RELEASE_LABEL } from "../project/project-vocabulary.ts";

/** Everything both outputs need, read once. issues() throws rather than return a partial listing, so a refused read
 * aborts the document: none prints 0.
 *
 * @param since the window's start, as an ISO date/time
 */
export function collect(since: string) {
  const all = issues();
  return {
    since,
    all,
    open: countable(all.filter((i) => i.state === "OPEN")),
    closed: closedSince(all, since),
    ...trackerFacts(since),
    foundByChairman: foundByChairman(all, new Date()),
    ...reported(),
  };
}

function closedSince(all: ReturnType<typeof issues>, since: string) {
  return all.filter((i) => i.state === "CLOSED" && i.closedAt
    && Date.parse(i.closedAt) >= Date.parse(since));
}

function trackerFacts(since: string) {
  const milestones = listedMilestones();
  const release = milestone();
  return {
    milestones,
    release,
    ...mergeState(since),
    strays: misAuthored(since),
  };
}
