/**
 * The check for closed rows that rest only on a pull request that never merged.
 */
import { rows as hostRows } from "../../plugins/rows.ts";
import type { ClosedIssue } from "../index.types.ts";
import type { ClosingPrRef } from "../merged-closer-checks.types.ts";
import { fetchClosedCompletedIssues } from "../tracker-walk.ts";
import { codeRepository, rowName } from "../tracker-walk/audit-scope.ts";
import { ghRun, listUntilShort, pullPages, readRefusing } from "../tracker-walk/page-walk.ts";
import { fetchClosingPrRefs } from "./closing-pr-refs.ts";
import type { ClosedPr, CloserPair, SoleUnmergedCloserRow, SoleUnmergedRead } from "./sole-unmerged-closer.types.ts";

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
function readSoleUnmergedClosers(): SoleUnmergedRead {
  const unmergedPrs = fetchClosedUnmergedPrs();
  const prNumbers = unmergedPrs.map((p) => p.number);
  const closingRefsByPr = fetchClosingIssueRefs(prNumbers);
  const referencedIssues = [...new Set(closingRefsByPr.values().toArray().flat())];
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
function recordCloser(closersByIssue: Map<number, number[]>, { issue, pr }: CloserPair): void {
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
 * `closingIssuesReferences`, never the issue-side `closedByPullRequestsReferences` that
 * `fetchClosingPrRefs` reads for a DIFFERENT question (`readyRowsAlreadyMerged`'s "is a merge already
 * done"), which cannot see a reference from a PR that closed without merging.
 * @param prNumbers the closed, unmerged pull requests to ask about
 * @returns PR number -> the issue numbers it would have closed
 */
function fetchClosingIssueRefs(prNumbers: number[]): Map<number, number[]> {
  return readRefusing(() => hostRows().closingIssueReferencesOf({ repo: codeRepository(), numbers: prNumbers, run: ghRun() }),
    "could not resolve closing issue references -- refusing to guess.").references;
}

/**
 * Every CLOSED PR that never merged -- `mergedAt`, never `merge_commit_sha`, which is populated on both
 * states and would make this list indistinguishable from "every closed PR".
 */
function fetchClosedUnmergedPrs(): ClosedPr[] {
  const parsed = listUntilShort({ what: "closed PRs", repository: codeRepository(), list: pullPages({ state: "closed", fields: ["number", "mergedAt"] }) });
  return parsed
    .map((p) => ({ number: p.number as number, mergedAt: p.mergedAt ?? null }))
    .filter((p) => p.mergedAt === null);
}
