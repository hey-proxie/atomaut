/**
 * The REST lists: the merged pull requests of each code repository and the open rows, page by page.
 */

import { everyItemShaped } from "../../../lib/shaped.ts";
import type { PullRequest } from "../../../readings/wakes-per-row.ts";
import { BUDGET_SPENT,isSpent } from "../github-budget.ts";
import type { ListedPull, ListedRowsInput, ListingsInput, ListingStop, MergedPullsInput, MergeWindow, OpenIssue,OpenRowsInput, PagedList, PagedListInput } from "./listings.types.ts";

const LIST_PAGE = 100;

export const LIST_MAX_PAGES = 30;

/**
 * What the run must know before it can place a single week: the merged pull requests of every code repository, then which rows are open. Both are counted calls. Without the pull
 * requests there is no list of merged rows, so a stop (the budget, or the floor) that cannot list them is an ERROR (a partial list would print smaller weeks); the open rows are optional, and a stop
 * before them leaves them unknown (`null`, printed `not asked`).
 * @param listing the repositories to list, the rows' repository, the window, the reader and the budget
 * @param listing.repos the code repositories whose pull requests are listed
 * @param listing.rowRepo the repository of the rows
 * @param listing.window the start and end of the merge window, in milliseconds: from the earliest merge time to the latest
 * @param listing.gh the budgeted gh reader
 * @param listing.budget the most calls the run may make
 */
export function readListings({ repos, rowRepo, window, gh, budget }: ListingsInput) {
  try {
    const pulls = repos.flatMap((repository) => listMergedPulls({ repo: repository, window, gh }));
    return { pulls, openRows: openRowsWithin({ rowRepo, gh }) };
  } catch (error) {
    if (!isSpent(error)) throw error;
    throw listingStopped({ gh, budget, cause: error });
  }
}

/**
 * Merged pull requests of one repository in the window, one counted call per page of the pull requests list, NEWEST UPDATE FIRST, read until a page reaches a pull request last updated
 * before the window: a pull request merged in the window was updated at or after its merge, so none can be further down. This is the REST list on the `core` pool; the search API it replaces
 * (30 calls a minute per user, 1,000 results at most) is not used. A list that is not finished in LIST_MAX_PAGES is REFUSED, not cut short, because a week missing its pull requests
 * prints as a smaller week: `--since` is narrowed instead.
 * The list is in update order, which moves between two runs, so the sort fixes the order of tied lines.
 * @param listing the repository to list, the window, and the reader
 * @param listing.repo the repository whose pull requests are listed
 * @param listing.window the start and end of the merge window, in milliseconds: from the earliest merge time to the latest
 * @param listing.gh the budgeted gh reader
 */
export function listMergedPulls({ repo, window, gh }: MergedPullsInput): PullRequest[] {
  const { items, reached } = pagedList({ gh, path: `repos/${repo}/pulls`, parameters: ["state=closed", "sort=updated", "direction=desc"], done: (page) => everyItemShaped<ListedPull>(page, `a page of the closed pull requests of ${repo}`).some((pull) => Date.parse(pull.updated_at ?? "") < window.from) });
  if (!reached) throw new Error(`${repo} has more than ${LIST_MAX_PAGES * LIST_PAGE} closed pull requests updated since ${new Date(window.from).toISOString()}; a list cut short would print smaller weeks, so narrow --since`);
  const inWindow = everyItemShaped<ListedPull>(items, `the closed pull requests of ${repo}`).flatMap((pull) => mergedIn(pull, { repo, window }));
  return inWindow.toSorted((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt) || a.number - b.number);
}

const isWithin = (at: number, { from, to }: MergeWindow) => at >= from && at <= to;

/**
 * The pull request as the store keeps it, in an array of one, or none when it was not merged in the window.
 * @param pull one entry of the pull requests list
 * @param listing the repository listed, and the merge window
 * @param listing.repo the repository whose pull requests are listed
 * @param listing.window the start and end of the merge window
 */
function mergedIn(pull: ListedPull, { repo, window }: Omit<MergedPullsInput, "gh">): PullRequest[] {
  if (!pull.merged_at || !isWithin(Date.parse(pull.merged_at), window)) return [];
  return [{ repo, number: pull.number, createdAt: pull.created_at, mergedAt: pull.merged_at, body: pull.body ?? "" }];
}

/**
 * Every item of a REST list, one counted call per page, until a page comes back short (the end of the list), `done` says the pages read hold what was wanted, or LIST_MAX_PAGES have been
 * read: that last is `reached: false`, and a caller must refuse it rather than print a list that stops part way without saying so.
 * @param list the list to read
 * @param list.gh the reader of gh api answers
 * @param list.path the REST path of the list
 * @param list.parameters the extra name=value parameters sent with each page
 * @param list.done whether a page reached what was wanted, which stops the reading
 */
export function pagedList({ gh, path, parameters = [], done = () => false }: PagedListInput): PagedList {
  const items: unknown[] = [];
  for (let page = 1; page <= LIST_MAX_PAGES; page += 1) {
    const reply = appendPage(items, gh(["-X", "GET", path, ...parameters.flatMap((parameter) => ["-f", parameter]), "-f", `per_page=${LIST_PAGE}`, "-f", `page=${page}`]), path);
    if (reply.length < LIST_PAGE || done(reply)) return { items, reached: true };
  }
  return { items, reached: false };
}

function appendPage(items: unknown[], reply: unknown, path: string): unknown[] {
  if (!Array.isArray(reply)) throw new TypeError(`gh api ${path}: the reply carried no list where one was expected`);
  items.push(...reply);
  return reply;
}

/**
 * The error of a run that a stop kept from listing the merged pull requests: what stopped it, and what to do. It carries the stop's code, so the entry point prints it without a stack.
 * @param stopped the stop and the budget it ran under
 * @param stopped.gh the budgeted reader that stopped
 * @param stopped.budget the calls the run was given
 * @param stopped.cause the error the listing threw
 */
function listingStopped({ gh, budget, cause }: ListingStop) {
  const reason = gh.stopped?.reason;
  const why = reason === "floor" ? `stopped at the floor: ${gh.stopped?.message} to list the merged pull requests` : (reason === "failure" ? `${gh.stopped?.message}, listing the merged pull requests` : `--calls ${budget} is too small to list the merged pull requests`);
  const remedy = reason === "floor" ? "wait for the pool to refill" : (reason === "failure" ? "run it again" : "raise --calls");
  return Object.assign(new Error(`${why} (${gh.calls} made): no week can be placed without that list, and a part of it would print smaller weeks; ${remedy}`, { cause }), { code: BUDGET_SPENT });
}

function openRowsWithin({ rowRepo, gh }: OpenRowsInput): number[] | null {
  try {
    return listOpenRows({ rowRepo, gh });
  } catch (error) {
    if (isSpent(error)) return null;
    throw error;
  }
}

/**
 * The rows GitHub says are open now, one counted call per page, pull requests (which the issues endpoint also lists) left out.
 * @param asked the rows' repository and the gh reader
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.gh the reader of gh api answers
 */
export function listOpenRows({ rowRepo, gh }: ListedRowsInput): number[] {
  const { items, reached } = pagedList({ gh, path: `repos/${rowRepo}/issues`, parameters: ["state=open"] });
  if (!reached) throw new Error(`gh api repos/${rowRepo}/issues: more than ${LIST_MAX_PAGES} pages; refusing to call a row open on part of the list`);
  return everyItemShaped<OpenIssue>(items, `the open issues of ${rowRepo}`).filter((item) => !item.pull_request).map((item) => item.number);
}
