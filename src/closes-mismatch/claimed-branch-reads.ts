// @ts-check
/**
 * The claimed-branch direction's reads of GitHub, and the types they hand over: the open claimed rows of each declared tracker, the head branch of a
 * pull request, and the tracker list a pull request can close a row of. A read that fails is `null` and never an empty list.
 */
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { claimRecordOf } from "../claims/claim-record.ts";
import type { RowComment } from "../claims/claim-record.types.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { rows } from "../plugins/rows.ts";

/** What the PR's head says: its branch, and whether it comes from a fork (a fork's branch name is nobody's claim). */
export type PrHead = { branch: string, fork: boolean };
/**
 * An open claimed row as the lookup read it. `unreadable` is true when the row has more comments than the window read and the claim
 * record is not among them: the record may exist, so the row can be neither matched nor ruled out.
 */
export type ClaimedRow = { number: number, repo?: string, comments: RowComment[], unreadable: boolean };
/**
 * The open claimed rows of every tracker asked, and the trackers that could not be read at all. A bare array of rows is the one-tracker shorthand
 * `claimedBranchReport` takes (`repo` absent: the default tracker's).
 */
export type ClaimedRows = { rows: ClaimedRow[], unreadTrackers: string[] };

/** Comments read per row: the newest, because a re-claim after a release is the record `claimRecordOf` takes. */
const CLAIM_COMMENT_WINDOW = 100;
/** Open claimed rows read in one page: more than this and the page is not the population, which is `null` and not a short list. */
const CLAIMED_ROWS_PAGE = 100;

/** The two reads the third direction makes, injectable so the wiring is testable without GitHub. */
export type ClaimedBranchReads = { head: (prNumber: number, prRepo: string) => PrHead | null, rows: (prRepo: string) => ClaimedRow[] | ClaimedRows | null };

/**
 * Pure. The trackers a pull request of `prRepo` can close a row of: the one its repository files into (the tracker of the same key, when the
 * project declares one) first, then EVERY declared tracker -- a layer repository's pull request closes a row of the primary tracker by the full
 * form of `Closes`, so the tracker its own key names is not the only place its branch can be claimed.
 * @param prRepo the repository of the pull request
 * @param declaration the project's declared trackers and code repositories, the live declaration when absent
 */
export function trackerReposFor(prRepo: string, declaration: Pick<ReturnType<typeof homeProjectDeclaration>, "tracker" | "code"> = homeProjectDeclaration()): string[] {
  const key = declaration.code.find((entry) => entry.repo === prRepo)?.key;
  const own = declaration.tracker.filter((tracker) => tracker.key === key);
  return [...new Set([...own, ...declaration.tracker].map((tracker) => tracker.repo))];
}

/**
 * The open claimed rows of each of `repos`, with the ones that could not be read named and never read as empty (agent-org#744). One tracker's
 * failure costs only its own rows: the others' are still returned, so a match among them still decides.
 * @param repos the trackers to read, by `owner/name`
 * @param read the reader of one tracker's open claimed rows, `null` when it could not be read
 */
export function lookupClaimedRowsOfTrackers(repos: readonly string[], read: (repo: string) => ClaimedRow[] | null = lookupOpenClaimedRows): ClaimedRows {
  const rows: ClaimedRow[] = [];
  const unreadTrackers: string[] = [];
  for (const repo of repos) {
    const got = read(repo);
    if (got === null) unreadTrackers.push(repo);
    else rows.push(...got);
  }
  return { rows, unreadTrackers };
}

/**
 * The open claimed rows of ONE tracker with the comments their claim records are read from -- ONE query. `null` on failure or when the
 * page is not the whole population (`totalCount` beyond it): an unread row is not an unclaimed one, the same rule as every lookup in
 * `merge-guard/lookups.ts`. Each row carries the repository it was read from. `lookupClaimedRowsOfTrackers` is the one over several.
 * @param [repo] the tracker's `owner/name`; the default tracker's when absent
 * @param [run] the caller's own `gh` (agent-org#1501: the host gate asks through its own)
 */
export function lookupOpenClaimedRows(repo: string = REPO, run: (args: string[]) => string = gh): ClaimedRow[] | null {
  return lookup(() => {
    const page = rows().claimedRowsWithComments({ repo, label: CLAIM_LABEL, count: CLAIMED_ROWS_PAGE, window: CLAIM_COMMENT_WINDOW, run });
    if (page.total > page.rows.length) throw new Error("the claimed rows exceed one page");
    return page.rows.map(({ number, comments, commentsTotal }) => ({ number, repo, comments, unreadable: commentsTotal > comments.length && claimRecordOf(comments) === null }));
  });
}

/**
 * The PR's head branch and whether it is a fork's, by REST (`core`, not the GraphQL pool the closing-reference lookup spends). `null` on failure.
 * @param prNumber the pull request's number
 * @param prRepo the repository the pull request is in
 */
export function lookupPrHead(prNumber: number, prRepo: string): PrHead | null {
  return lookup(() => rows().headBranchAndForkOf({ repo: prRepo, number: prNumber, run: gh }));
}
