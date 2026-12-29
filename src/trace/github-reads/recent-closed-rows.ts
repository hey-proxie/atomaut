/**
 * The rows CLOSED most recently in a repository, read from its issues list newest-updated first, and the rule that stops that list as early as it can.
 */
import { everyItemShaped } from "../../lib/shaped.ts";
import type { conditionalReader } from "./conditional-github-reads.ts";
import type { DisplaceInput, GatherInput, IssueListItem, ListedIssue, RecentWindow, WantedRow } from "./recent-closed-rows.types.ts";

const CLOSED_ROWS_PAGE = 100;
export const CLOSED_ROWS_MAX_PAGES = 30;

/**
 * Issues (not pull requests, which the issues endpoint also lists) closed on or after `since`.
 *
 * @param issues the issues as the issues endpoint lists them
 * @param since the earliest closing time, in milliseconds
 */
const closedSince = (issues: ListedIssue[], since: number) => issues.filter((issue) => !issue.pull_request && closedAt(issue) >= since);

const closedAt = (issue: ListedIssue) => Date.parse(issue.closed_at ?? "");

const newestFirst = (issues: ListedIssue[]) => issues.toSorted((one, other) => closedAt(other) - closedAt(one));

/**
 * The rows CLOSED most recently in `repository`, newest closing first, each with the `updated_at` its page is drawn from: closed issues that are not pull requests, closed on or after `since`. This is the REST issues list on the `core` pool; the
 * search API it replaces (30 calls a minute per user) is not used (a11ign/a11ign#3695).
 *
 * THE LIST IS READ NEWEST-UPDATED FIRST AND STOPPED EARLY (#4077). An issue closed at T was updated at or after T, so `closed_at <= updated_at`; once `count` qualifying rows are in hand and the page just read ends on an issue updated
 * BEFORE the `count`-th newest closing, every issue not yet read was updated earlier still and so closed earlier still, and cannot displace one. MEASURED 2026-10-08 against the tracker repository: one page of 100, where creation order
 * (the order this read in before, for the reason that a comment cannot move an issue between two pages) needed 13, and the same six rows. The record issue (#928, closed 2026-09-12) is commented on all day and so heads this list; `closed_at` keeps it
 * out of the answer and it costs only its place on a page. A list not finished, or not provably finished, in CLOSED_ROWS_MAX_PAGES is REFUSED, not cut short, because a swimlane missing its newest row prints as a quieter week.
 * @param repository the repository whose closed rows are read
 * @param wanted which rows are wanted
 * @param wanted.count how many of them, newest closing first
 * @param wanted.since the earliest closing, in ms
 * @param readFresh the fresh reader the pages are read with
 */
export function recentClosedRows(repository: string, { count, since }: RecentWindow, readFresh: ReturnType<typeof conditionalReader>["readFresh"]): WantedRow[] {
  if (count === 0) return [];
  const closed: ListedIssue[] = [];
  for (let page = 1; page <= CLOSED_ROWS_MAX_PAGES; page += 1) {
    if (gatherClosedPage({ repository, since, page, count, closed, readFresh })) return newestFirst(closed).slice(0, count).map((issue) => ({ row: issue.number, input: issue.updated_at ?? null }));
  }
  throw new Error(`${repository} has more than ${CLOSED_ROWS_MAX_PAGES * CLOSED_ROWS_PAGE} issues closed and updated since ${new Date(since).toISOString()}; a list cut short could miss the newest rows, so narrow the window`);
}

/** Adds the rows closed since `since` on page `page` of `repository` to `closed`, read by `readFresh`; true when no unread page can change the newest `count`. */
function gatherClosedPage({ repository, since, page, count, closed, readFresh }: GatherInput) {
  const path = `repos/${repository}/issues?state=closed&since=${new Date(since).toISOString()}&sort=updated&direction=desc&per_page=${CLOSED_ROWS_PAGE}&page=${page}`;
  const listed = readFresh(path, (reply) => listedIssues(reply, path));
  closed.push(...closedSince(listed, since));
  return listed.length < CLOSED_ROWS_PAGE || isNothingUnreadCanDisplace({ closed, count, lastUpdated: listed.at(-1)?.updated_at });
}

/**
 * What of an issue the closed-rows list needs, and so what is kept: a page of 100 issues is not.
 *
 * @param reply the parsed page of the list
 * @param path the request path, named in the error when the reply is not a list
 */
function listedIssues(reply: unknown, path: string): ListedIssue[] {
  if (!Array.isArray(reply)) throw new TypeError(`gh api ${path}: the reply carried no list where one was expected`);
  return everyItemShaped<IssueListItem>(reply, `gh api ${path}`).map((issue) => ({ number: issue.number, closed_at: issue.closed_at, updated_at: issue.updated_at, pull_request: issue.pull_request !== undefined }));
}

/**
 * Whether the `count`-th newest closing in `closed` is later than the last issue read was updated, so that nothing further down a newest-updated list can be closed later than it.
 *
 * @param options the closed issues, the count wanted, and the `updated_at` of the last issue read
 * @param options.closed the closed issues read so far
 * @param options.count how many closings are wanted
 * @param options.lastUpdated the `updated_at` of the last issue read
 */
function isNothingUnreadCanDisplace({ closed, count, lastUpdated }: DisplaceInput) {
  return closed.length >= count && Date.parse(lastUpdated ?? "") < closedAt(newestFirst(closed)[count - 1]);
}
