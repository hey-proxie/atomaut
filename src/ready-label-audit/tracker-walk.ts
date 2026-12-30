/**
 * The reads of the tracker's issues that the audit's checks start from, the open ones compared with GitHub's search index.
 * The scope a check runs in, the walk over every page and the reads by label are in `tracker-walk/`.
 */
import type { ListedIssue } from "../plugins/contracts/code-host-rows-audit.types.ts";
import { rows as hostRows } from "../plugins/rows.ts";
import type { ClosedIssue, LabelledIssue } from "./index.types.ts";
import type { IssueListRequest, OpenIssueRead, OpenIssueSetSummary, StatedIssue } from "./tracker-walk.types.ts";
import { trackerRepository } from "./tracker-walk/audit-scope.ts";
import { FIRST_ASK, ghRun, issuePages, listUntilShort, readRefusing } from "./tracker-walk/page-walk.ts";

/**
 * Reads the open issues and checks them against GitHub's own search index, refusing the whole read as partial when the two differ.
 * A query-based population must be checked against the search as well as its result, because an audit that counts only what its query could see reports a clean result regardless.
 * A mismatch is re-read once, since a live tracker moves between reads; the retry's result is named on stderr, and a second disagreement still refuses.
 */
export function fetchOpenIssuesChecked(): OpenIssueRead {
  const issues = fetchOpenIssues();
  const reportedNumbers = fetchReportedOpenIssueNumbers();
  const first = openIssueSetSummary(issues.map((i) => i.number), reportedNumbers);
  if (first.agree) return { issues, reportedCount: reportedNumbers.length };
  return fetchOpenIssuesAgain(first);
}

/**
 * The second read after a disagreement: it is accepted only when it agrees with the search index, and then the first read's disagreement is named on stderr.
 * @param first the summary of the disagreeing first read
 */
function fetchOpenIssuesAgain(first: OpenIssueSetSummary): OpenIssueRead {
  const retryIssues = fetchOpenIssues();
  const retryReportedNumbers = fetchReportedOpenIssueNumbers();
  const second = openIssueSetSummary(retryIssues.map((i) => i.number), retryReportedNumbers);
  if (!second.agree) throw bothReadsDisagreeError(second);
  process.stderr.write(`ready-label-audit: the first read disagreed with GitHub's search index -- `
    + `examined-only: ${first.onlyExamined.join(", ") || "none"}; search-only: `
    + `${first.onlyReported.join(", ") || "none"}. A live tracker moving between two reads is the `
    + `ordinary state; the second read agrees, so this is named here rather than counted as partial.\n`);
  return { issues: retryIssues, reportedCount: retryReportedNumbers.length };
}

/**
 * The refusal for two reads that both disagree with the search index.
 * @param second the summary of the second read
 */
function bothReadsDisagreeError(second: OpenIssueSetSummary): Error {
  return new Error(`ready-label-audit: examined open issues disagree with GitHub's search index on BOTH `
    + `reads -- refusing to audit a population that may have shrunk (or grown) for real, not merely `
    + `raced. Examined but not in search: ${second.onlyExamined.join(", ") || "none"}. In search but `
    + `not examined: ${second.onlyReported.join(", ") || "none"}.`);
}

/**
 * Reads every open issue's labels from the real board. Throws when `gh` fails or answers with an unknown shape, because a broken query must never read as an empty, clean sweep.
 */
export function fetchOpenIssues(): LabelledIssue[] {
  return fetchIssues({ state: "open", limit: 200 });
}

/**
 * Reads issues from the real board, at the given state. Throws when `gh` fails, answers with an unknown shape, or returns exactly `limit` rows, since a full page is a bounded listing and not an answer.
 * A missing state reads as neither open nor closed, and `closedDebris` never reports such a row as closed.
 * @param given the read to make
 * @param given.state the issue state to read
 * @param given.limit how many issues the first ask requests
 */
function fetchIssues({ state, limit = FIRST_ASK }: IssueListRequest): StatedIssue[] {
  const listed = listUntilShort({ first: limit, what: `${state} issues`, list: issuePages({ state, fields: ["number", "title", "labels", "state"] }) });
  return listed.map((object: ListedIssue, index: number) => labelledIssueOf(object, index));
}

/**
 * One listed issue as a checked row: a malformed entry is refused by its index, never guessed at.
 * @param object the listed issue
 * @param index the entry's position in the listing
 */
function labelledIssueOf(object: ListedIssue, index: number): StatedIssue {
  if (typeof object.number !== "number" || typeof object.title !== "string" || !Array.isArray(object.labels)) {
    throw new TypeError(`ready-label-audit: entry ${index} is missing number/title/labels -- refusing to guess. `
      + `Got: ${JSON.stringify(object).slice(0, 300)}`);
  }
  const state = object.state === "OPEN" || object.state === "CLOSED" ? object.state : undefined;
  return state === undefined
    ? { number: object.number, title: object.title, labels: object.labels }
    : { number: object.number, title: object.title, labels: object.labels, state };
}

/**
 * The open issue numbers GitHub's search index reports, asked the same question a second way so that it can be compared with `fetchIssues`.
 * It is not the repository's `open_issues_count`, which counts pull requests too and would never match the issue count.
 * It returns the numbers, not a count, so a disagreement can name the row. It throws on any failure: an empty list would read as no issues being open.
 */
export function fetchReportedOpenIssueNumbers(): number[] {
  return readRefusing(() => hostRows().reportedOpenIssueNumbersOf({ repo: trackerRepository(), run: ghRun() }),
    `could not read GitHub's reported open-issue numbers -- refusing to guess whether the examined population is complete.`).numbers;
}

/**
 * Pure: do two sets of open-issue numbers agree, and if not, which numbers are in one and not the other?
 * The sets are compared by number, because two counts of 66 and 65 cannot say which row differs.
 * @param examined the open issue numbers this file read
 * @param reported the open issue numbers GitHub's search index reports
 */
function openIssueSetSummary(examined: number[], reported: number[]): OpenIssueSetSummary {
  const examinedSet = new Set(examined);
  const reportedSet = new Set(reported);
  const onlyExamined = examined.filter((n) => !reportedSet.has(n));
  const onlyReported = reported.filter((n) => !examinedSet.has(n));
  return { agree: onlyExamined.length === 0 && onlyReported.length === 0, onlyExamined, onlyReported };
}

/** Every issue, open and closed, in one call. `mutexViolations` keeps reading only the open ones. */
export function fetchAllIssues(): StatedIssue[] {
  return fetchIssues({ state: "all" });
}

/**
 * Every issue closed `COMPLETED` -- `stateReason`, never bare `state`, because a row closed
 * `NOT_PLANNED` is a decision this check has nothing to say about.
 */
export function fetchClosedCompletedIssues(): ClosedIssue[] {
  const parsed = listUntilShort({ what: "closed issues", list: issuePages({ state: "closed", fields: ["number", "title", "closedAt", "stateReason"] }) });
  return parsed.map((i) =>
    ({ number: i.number as number, title: i.title as string, closedAt: i.closedAt as string, stateReason: i.stateReason ?? null }));
}
