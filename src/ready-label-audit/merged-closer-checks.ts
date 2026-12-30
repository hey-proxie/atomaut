/**
 * The check for open rows that a merged pull request already closes.
 * The check for closed rows that rest only on a pull request that never merged, and the read both ask, are in `merged-closer-checks/`.
 */
import { CLAIM_LABEL, READY_LABEL } from "../claims/claim-labels.ts";
import { rows as hostRows } from "../plugins/rows.ts";
import type { LabelledIssue } from "./index.types.ts";
import type { AlreadyMergedRow, ClosingPrRef, ReopenedRow } from "./merged-closer-checks.types.ts";
import { fetchClosingPrRefs } from "./merged-closer-checks/closing-pr-refs.ts";
import { fetchOpenIssuesChecked } from "./tracker-walk.ts";
import { rowName, trackerRepository } from "./tracker-walk/audit-scope.ts";
import { ghRun, readRefusing } from "./tracker-walk/page-walk.ts";

/**
 * Reports open rows that a merged pull request already declares closed. Every row advertising a live state is checked, ready or claimed, since a check filtered to one label would miss the other.
 * A reopened row is printed on every run but not counted: it is a fix someone put back on purpose, not debris to close.
 */
export function reportAlreadyMerged() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const flagged = flaggedLiveRowsOf(issues.filter((i) => hasLiveStateLabel(i.labels)));
  if (flagged.length === 0) return reportNoneAlreadyMerged(issues.length, reportedCount);
  return reportFlaggedRows(flagged);
}

/**
 * The rows among `liveRows` that a merged pull request already closes or that were reopened after such a merge.
 * @param liveRows the open rows that advertise a live state
 */
function flaggedLiveRowsOf(liveRows: LabelledIssue[]): AlreadyMergedRow[] {
  const numbers = liveRows.map((i) => i.number);
  const refsByIssue = fetchClosingPrRefs(numbers);
  const reopenByIssue = fetchLatestReopenedAt(numbers);
  return readyRowsAlreadyMerged(liveRows, refsByIssue, reopenByIssue);
}

/**
 * The `OK` line for a read in which no live row is already closed by a merged pull request.
 * @param checked the open issues examined
 * @param reportedCount the open issues GitHub's search index reports
 */
function reportNoneAlreadyMerged(checked: number, reportedCount: number): 0 {
  process.stdout.write(`OK  ${checked} of ${reportedCount} open issue(s) checked, no \`ready\` `
    + `or \`in-progress\` issue is already closed by a merged PR\n`);
  return 0;
}

/**
 * Prints the flagged rows, and returns how many of them are counted: the ones already merged, not the reopened ones.
 * @param flagged the rows a merged pull request declares closed
 * @returns the number of rows counted as findings
 */
function reportFlaggedRows(flagged: AlreadyMergedRow[]): number {
  const alreadyMerged = flagged.filter((row) => row.state === "ALREADY-MERGED");
  const reopenedAfterMerge = flagged.filter((row) => row.state === "REOPENED-AFTER-MERGE");
  reportAlreadyMergedRows(alreadyMerged);
  reportReopenedRows(reopenedAfterMerge);
  if (alreadyMerged.length > 0) reportShippedOnMain(alreadyMerged.length);
  return alreadyMerged.length;
}

/**
 * One `ALREADY-MERGED` line per open row that a merged pull request closes.
 * @param rows the rows already merged
 */
function reportAlreadyMergedRows(rows: AlreadyMergedRow[]): void {
  for (const row of rows) {
    process.stdout.write(`ALREADY-MERGED  ${rowName(row.number)} "${row.title}" -- PR #${row.closedBy} merged and `
      + `declares \`Closes #${row.number}\`, but the row is still open and claims a live state\n`);
  }
}

/**
 * One `REOPENED-AFTER-MERGE` line per row reopened after the merge that declared it closed.
 * @param rows the reopened rows
 */
function reportReopenedRows(rows: ReopenedRow[]): void {
  for (const row of rows) {
    process.stdout.write(`REOPENED-AFTER-MERGE  ${rowName(row.number)} "${row.title}" -- PR #${row.closedBy} `
      + `merged ${row.mergedAt} and declared \`Closes #${row.number}\`, but the row was reopened `
      + `${row.reopenedAt}, AFTER that merge -- a refuted fix, not debris\n`);
  }
}

/**
 * The stderr paragraph that counts the open rows already shipped on main.
 * @param count how many open rows are already merged
 */
function reportShippedOnMain(count: number): void {
  process.stderr.write(`\n${count} open row(s) already shipped on main via a merged PR -- `
    + `picking one would mean discovering the fix already exists, and a claimed one is a session `
    + `credited with work that is done.\n`);
}

/**
 * The latest reopen of each issue, read from its own timeline, since a label records what somebody set and not when the row came back.
 * It asks for the newest event, because timeline items come back oldest first. It throws on any failure, since an empty map would read every issue as never reopened.
 * @param issueNumbers the issues to ask about
 * @returns issue number -> its latest reopen's ISO timestamp, or null if
 *   the issue has never been reopened
 */
function fetchLatestReopenedAt(issueNumbers: number[]): Map<number, string | null> {
  return readRefusing(() => hostRows().latestReopenedAtOf({ repo: trackerRepository(), numbers: issueNumbers, run: ghRun() }),
    "could not resolve reopen history -- refusing to guess.").reopenedAt;
}

/**
 * A row that advertises a live state, pickable or claimed. Both are claims about the present, and both are falsified the same way: by the work already being on main.
 * @param labels the row's label names
 */
function hasLiveStateLabel(labels: string[]) {
  return labels.includes(READY_LABEL) || labels.includes(CLAIM_LABEL);
}

/**
 * Pure: which open `ready` or claimed issues does a merged pull request already claim to close?
 * It is keyed on a closing reference, never a bare mention, and only a merged pull request counts: an open pull request that declares a close is something a worker would want to know, not a reason to hide the row.
 * The latest reopen is compared with the most recent merge, because a row can cycle through more than once, and only the latest event on each side is in a race. A row reopened after the merge that referenced it is a refuted fix, not a forgotten one.
 * @param readyIssues open issues already filtered to a live-state label
 * @param closingRefsByIssue issue number -> the PRs that would close it
 * @param latestReopenByIssue issue number -> its latest `reopened` timestamp, read from the issue's own timeline, never from a label; absent or null means never reopened
 */
function readyRowsAlreadyMerged(readyIssues: LabelledIssue[], closingRefsByIssue: Map<number, ClosingPrRef[]>, latestReopenByIssue: Map<number, string | null> = new Map()): AlreadyMergedRow[] {
  const flagged: AlreadyMergedRow[] = [];
  for (const issue of readyIssues) {
    const row = alreadyMergedRowOf(issue, closingRefsByIssue, latestReopenByIssue);
    if (row !== null) flagged.push(row);
  }
  return flagged;
}

/**
 * The flagged row of one issue, or null when no merged pull request declares it closed.
 * @param issue the open issue
 * @param closingRefsByIssue issue number -> the PRs that would close it
 * @param latestReopenByIssue issue number -> its latest reopen, or null when never reopened
 */
function alreadyMergedRowOf(issue: LabelledIssue, closingRefsByIssue: Map<number, ClosingPrRef[]>, latestReopenByIssue: Map<number, string | null>): AlreadyMergedRow | null {
  const mostRecentMerge = mostRecentMergeOf(closingRefsByIssue.get(issue.number) ?? []);
  if (mostRecentMerge === null) return null;
  const mergedAt = (mostRecentMerge.mergedAt as string);
  const reopenedAt = latestReopenByIssue.get(issue.number);
  if (reopenedAt && reopenedAt > mergedAt) {
    return { number: issue.number, title: issue.title, state: "REOPENED-AFTER-MERGE",
      closedBy: mostRecentMerge.number, mergedAt, reopenedAt };
  }
  return { number: issue.number, title: issue.title, state: "ALREADY-MERGED",
    closedBy: mostRecentMerge.number, mergedAt };
}

/**
 * The merged pull request among `refs` with the latest merge time, or null when none merged.
 * @param refs the pull requests that would close an issue
 */
function mostRecentMergeOf(refs: ClosingPrRef[]): ClosingPrRef | null {
  const merged = refs.filter((ref) => ref.state === "MERGED" && ref.mergedAt);
  if (merged.length === 0) return null;
  let latest = merged[0];
  for (const ref of merged.slice(1)) latest = (latest.mergedAt as string) > (ref.mergedAt as string) ? latest : ref;
  return latest;
}
