/**
 * The types of `listings.ts`.
 */

import type { budgetedGh } from "../github-budget.ts";
import type { Gh } from "../github-events.types.ts";

/** A merge window: the earliest and the latest merge time, in milliseconds. */
export type MergeWindow = { from: number; to: number; };

/** The inputs of listing one repository's merged pull requests in a window. */
export type MergedPullsInput = { repo: string; window: MergeWindow; gh: Gh; };

/** One pull request of the pull requests list, as far as it is read. */
export type ListedPull = { number: number; created_at: string; updated_at?: string; merged_at: string | null; body: string | null; };

/** One entry of the issues list, as far as the open rows read it. */
export type OpenIssue = { number: number; pull_request?: unknown; };

/** The inputs of the two counted lists a run needs before it places a week: the repositories, the rows' repository, the window, and the budgeted reader. */
export type ListingsInput = { repos: string[]; rowRepo: string; window: MergeWindow; gh: ReturnType<typeof budgetedGh>; budget: number; };

/** The inputs of reading a REST list, one page at a time. */
export type PagedListInput = { gh: Gh; path: string; parameters?: string[]; done?: (page: unknown[]) => boolean; };

/** The inputs of the error a stopped listing throws: the budgeted reader that stopped, the budget, and the cause. */
export type ListingStop = { gh: ReturnType<typeof budgetedGh>; budget: number; cause: unknown; };

/** The inputs of reading the open rows, when the budget may stop the reading. */
export type OpenRowsInput = { rowRepo: string; gh: ReturnType<typeof budgetedGh>; };

/** The inputs of listing the open rows of the rows' repository. */
export type ListedRowsInput = { rowRepo: string; gh: Gh; };

/** The items of one REST list, read page by page, and whether the reading reached what was wanted. */
export type PagedList = { items: unknown[]; reached: boolean; };
