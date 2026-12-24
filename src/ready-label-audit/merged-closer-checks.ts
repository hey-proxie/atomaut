/**
 * The checks for rows that a merged pull request already closes, and for closed rows that rest only on a pull request that never merged.
 */
import { rows as hostRows } from "../plugins/rows.ts";
import { READY_LABEL, CLAIM_LABEL } from "../claims/claim-labels.ts";
import { codeRepo, fetchClosedCompletedIssues, fetchOpenIssuesChecked, ghRun, listUntilShort, pullPages, readRefusing, rowName, trackerRepo } from "./tracker-walk.ts";
import type { ClosedIssue, LabelledIssue } from "./tracker-walk.ts";

type ClosingPrRef = { number: number, state: string, mergedAt: string | null };

type ReopenedRow = Extract<AlreadyMergedRow, { state: "REOPENED-AFTER-MERGE" }>;

type AlreadyMergedRow = { number: number, title: string, state: "ALREADY-MERGED", closedBy: number, mergedAt: string } | { number: number, title: string, state: "REOPENED-AFTER-MERGE", closedBy: number, mergedAt: string, reopenedAt: string };

/**
 * Reports open rows that a merged pull request already declares closed. Every row advertising a live state is checked, ready or claimed, since a check filtered to one label would miss the other.
 * A reopened row is printed on every run but not counted: it is a fix someone put back on purpose, not debris to close.
 */
export function reportAlreadyMerged() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const flagged = flaggedLiveRowsOf(issues.filter((i) => livesStateLabels(i.labels)));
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
  return readRefusing(() => hostRows().latestReopenedAtOf({ repo: trackerRepo(), numbers: issueNumbers, run: ghRun() }),
    "could not resolve reopen history -- refusing to guess.").reopenedAt;
}

/**
 * The pull requests that would close each issue, read in one request. An empty list makes no call, since an empty alias list is not valid GraphQL.
 * It throws on any failure, since an empty map would read as no row being already merged.
 * @param issueNumbers the issues to ask about
 */
function fetchClosingPrRefs(issueNumbers: number[]): Map<number, ClosingPrRef[]> {
  return readRefusing(() => hostRows().closingReferencesOf({ repo: trackerRepo(), numbers: issueNumbers, run: ghRun() }),
    "could not resolve closing PR references -- refusing to guess.").references;
}

/**
 * A row that advertises a live state, pickable or claimed. Both are claims about the present, and both are falsified the same way: by the work already being on main.
 * @param labels the row's label names
 */
function livesStateLabels(labels: string[]) {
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
  return merged.reduce(
    (a, b) => ((a.mergedAt as string) > (b.mergedAt as string) ? a : b),
  );
}

type ClosedPr = { number: number, mergedAt: string | null };

type SoleUnmergedCloserRow = { number: number, title: string, closedAt: string, closedBy: number };

/**
 * Reports closed rows that rest on a pull request that never merged, with nothing else closing them.
 * It reads the closed-unmerged pull request's own closing references, because the issue's side silently drops a stale never-merged closer and would hide the row.
 * The report states the fact, never the conclusion, since the work may have shipped elsewhere; the reopen itself is a ruling for a person.
 */
export function reportSoleUnmergedCloser() {
  const { prCount, referencedIssues, flagged } = readSoleUnmergedClosers();
  if (referencedIssues.length === 0) return reportNoClosingReference(prCount);
  if (flagged.length === 0) return reportAllRecognisedAsMerged(referencedIssues.length);
  reportReopenCandidates(flagged);
  return flagged.length;
}

/**
 * Reads the closed, unmerged pull requests and the closed rows they name, and which of those rows no merged pull request closes.
 */
function readSoleUnmergedClosers(): { prCount: number; referencedIssues: number[]; flagged: SoleUnmergedCloserRow[]; } {
  const unmergedPrs = fetchClosedUnmergedPrs();
  const prNumbers = unmergedPrs.map((p) => p.number);
  const closingRefsByPr = fetchClosingIssueRefs(prNumbers);
  const referencedIssues = [...new Set([...closingRefsByPr.values()].flat())];
  if (referencedIssues.length === 0) return { prCount: prNumbers.length, referencedIssues, flagged: [] };
  const closedIssues = fetchClosedCompletedIssues().filter((i) => referencedIssues.includes(i.number));
  const mergedRefsByIssue = fetchClosingPrRefs(referencedIssues);
  const flagged = soleUnmergedCloserRows(closedIssues, closingRefsByPr, mergedRefsByIssue);
  return { prCount: prNumbers.length, referencedIssues, flagged };
}

/**
 * The `OK` line for closed, unmerged pull requests that name no closing issue.
 * @param prCount how many closed, unmerged pull requests were checked
 */
function reportNoClosingReference(prCount: number): 0 {
  process.stdout.write(`OK  ${prCount} closed, unmerged PR(s) checked, none declares a `
    + `closing issue\n`);
  return 0;
}

/**
 * The `OK` line for the rows named by closed, unmerged pull requests, when a merged pull request recognises each one as closed.
 * @param referencedCount how many rows the closed, unmerged pull requests name
 */
function reportAllRecognisedAsMerged(referencedCount: number): 0 {
  process.stdout.write(`OK  ${referencedCount} row(s) named by a closed-unmerged PR checked, `
    + `every one is also recognised as closed by a merged PR\n`);
  return 0;
}

/**
 * One `REOPEN` line per candidate, then the count on stderr.
 * @param flagged the closed rows that rest on a pull request that never merged
 */
function reportReopenCandidates(flagged: SoleUnmergedCloserRow[]): void {
  for (const row of flagged) {
    process.stdout.write(`REOPEN  ${rowName(row.number)} "${row.title}" was closed by PR #${row.closedBy}, which `
      + `never merged, and no other PR is currently recognised as closing it -- closed ${row.closedAt}. `
      + `The work may have shipped elsewhere; this check cannot see that, only that this closing reference `
      + `did not.\n`);
  }
  process.stderr.write(`\n${flagged.length} closed row(s) rest on a PR that never merged, with nothing `
    + `else currently closing them -- \`gh issue reopen\` is the ruling, run by a person: this audit `
    + `reports the debris, it does not act on the tracker.\n`);
}

/**
 * Pure: which CLOSED issues were declared closed by a PR that never merged, with no OTHER PR currently
 * recognised as closing them?
 *
 * `mergedRefsByIssue` (from `fetchClosingPrRefs`, the issue's own `closedByPullRequestsReferences`) is
 * the "no LATER MERGED PR references the row" half -- if GitHub still shows a merged closer for this
 * issue, the row is NOT a candidate, whether or not an earlier, abandoned PR also once claimed it (#159
 * and #132's real shape: their own field shows the PR that actually shipped the work, not the one this
 * audit's naive population would have quoted). An issue absent from `unmergedClosingRefsByPr`'s reversed
 * index -- no closed-unmerged PR ever named it at all -- is out of this check's population entirely; it
 * closed some other way and this check has nothing to say about it.
 *
 * `unmergedClosingRefsByPr` may name more than one PR per issue; "sole closing reference" means exactly
 * one closed-unmerged PR names it AND no merged PR does.
 *
 * @param closedIssues the list of ClosedIssue
 * @param unmergedClosingRefsByPr PR number -> issue numbers it would close
 * @param mergedRefsByIssue issue number -> PRs GitHub currently recognises
 *   as closing it (from `fetchClosingPrRefs`)
 */
function soleUnmergedCloserRows(closedIssues: ClosedIssue[], unmergedClosingRefsByPr: Map<number, number[]>, mergedRefsByIssue: Map<number, ClosingPrRef[]>): SoleUnmergedCloserRow[] {
  const closersByIssue = closersByIssueOf(unmergedClosingRefsByPr);
  const flagged: SoleUnmergedCloserRow[] = [];
  for (const issue of closedIssues) {
    const row = soleUnmergedCloserRowOf(issue, closersByIssue, mergedRefsByIssue);
    if (row !== null) flagged.push(row);
  }
  return flagged;
}

/**
 * The closed, unmerged pull requests that name each issue, read from the pull requests' side.
 * @param unmergedClosingRefsByPr PR number -> issue numbers it would close
 */
function closersByIssueOf(unmergedClosingRefsByPr: Map<number, number[]>): Map<number, number[]> {
  const closersByIssue: Map<number, number[]> = new Map();
  for (const [pr, issues] of unmergedClosingRefsByPr) {
    for (const issue of issues) recordCloser(closersByIssue, { issue, pr });
  }
  return closersByIssue;
}

/**
 * Adds one pull request to the closers of one issue.
 * @param closersByIssue issue number -> the pull requests that name it, updated in place
 * @param given the pair to record
 * @param given.issue the issue number
 * @param given.pr the pull request number
 */
function recordCloser(closersByIssue: Map<number, number[]>, { issue, pr }: { issue: number; pr: number; }): void {
  const list = closersByIssue.get(issue) ?? [];
  list.push(pr);
  closersByIssue.set(issue, list);
}

/**
 * The sole-closer row of one closed issue, or null when it has no sole unmerged closer or a merged one.
 * @param issue the closed issue
 * @param closersByIssue issue number -> the closed, unmerged pull requests that name it
 * @param mergedRefsByIssue issue number -> the pull requests that would close it
 */
function soleUnmergedCloserRowOf(issue: ClosedIssue, closersByIssue: Map<number, number[]>, mergedRefsByIssue: Map<number, ClosingPrRef[]>): SoleUnmergedCloserRow | null {
  const closers = closersByIssue.get(issue.number);
  if (!closers || closers.length !== 1) return null;
  const hasMergedCloser = (mergedRefsByIssue.get(issue.number) ?? [])
    .some((ref) => ref.state === "MERGED" && ref.mergedAt);
  if (hasMergedCloser) return null;
  return { number: issue.number, title: issue.title, closedAt: issue.closedAt, closedBy: closers[0] };
}

/**
 * The issues a closed, UNMERGED PR declares it would close, queried from the PR's OWN side --
 * `closingIssuesReferences`, never the issue-side `closedByPullRequestsReferences` this file's own
 * `fetchClosingPrRefs` reads for a DIFFERENT question (`readyRowsAlreadyMerged`'s "is a merge already
 * done"), which cannot see a reference from a PR that closed without merging.
 * @param prNumbers the closed, unmerged pull requests to ask about
 * @returns PR number -> the issue numbers it would have closed
 */
function fetchClosingIssueRefs(prNumbers: number[]): Map<number, number[]> {
  return readRefusing(() => hostRows().closingIssueReferencesOf({ repo: codeRepo(), numbers: prNumbers, run: ghRun() }),
    "could not resolve closing issue references -- refusing to guess.").references;
}

/**
 * Every CLOSED PR that never merged -- `mergedAt`, never `merge_commit_sha`, which is populated on both
 * states and would make this list indistinguishable from "every closed PR".
 */
function fetchClosedUnmergedPrs(): ClosedPr[] {
  const parsed = listUntilShort({ what: "closed PRs", repo: codeRepo(), list: pullPages({ state: "closed", fields: ["number", "mergedAt"] }) });
  return parsed
    .map((p) => ({ number: p.number as number, mergedAt: p.mergedAt ?? null }))
    .filter((p) => p.mergedAt === null);
}
