// @ts-check
/**
 * The claimed-branch direction's reads of GitHub, and the types they hand over: the open claimed rows of each declared tracker, the head branch of a
 * pull request, and the tracker list a pull request can close a row of. A read that fails is `null` and never an empty list.
 */
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { claimRecordOf } from "../claims/claim-record.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { rows } from "../plugins/rows.ts";
import type { ClaimedRow, ClaimedRowReader, ClaimedRows, GhRunner, PrHead } from "./claimed-branch-reads.types.ts";

/** Comments read per row: the newest, because a re-claim after a release is the record `claimRecordOf` takes. */
const CLAIM_COMMENT_WINDOW = 100;
/** Open claimed rows read in one page: more than this and the page is not the population, which is `null` and not a short list. */
const CLAIMED_ROWS_PAGE = 100;

/**
 * Pure. The trackers a pull request of `prRepository` can close a row of: the one its repository files into (the tracker of the same key, when the
 * project declares one) first, then EVERY declared tracker -- a layer repository's pull request closes a row of the primary tracker by the full
 * form of `Closes`, so the tracker its own key names is not the only place its branch can be claimed.
 * @param prRepository the repository of the pull request
 * @param declaration the project's declared trackers and code repositories, the live declaration when absent
 */
export function trackerReposFor(prRepository: string, declaration: Pick<ReturnType<typeof homeProjectDeclaration>, "tracker" | "code"> = homeProjectDeclaration()): string[] {
  const key = declaration.code.find((entry) => entry.repo === prRepository)?.key;
  const own = declaration.tracker.filter((tracker) => tracker.key === key);
  return [...new Set([...own, ...declaration.tracker].map((tracker) => tracker.repo))];
}

/**
 * The open claimed rows of each of `repos`, with the ones that could not be read named and never read as empty (agent-org#744). One tracker's
 * failure costs only its own rows: the others' are still returned, so a match among them still decides.
 * @param repos the trackers to read, by `owner/name`
 * @param read the reader of one tracker's open claimed rows, `null` when it could not be read
 */
export function lookupClaimedRowsOfTrackers(repos: readonly string[], read: ClaimedRowReader = lookupOpenClaimedRows): ClaimedRows {
  const rows: ClaimedRow[] = [];
  const unreadTrackers: string[] = [];
  for (const repository of repos) {
    const got = read(repository);
    if (got === null) unreadTrackers.push(repository);
    else rows.push(...got);
  }
  return { rows, unreadTrackers };
}

/**
 * The open claimed rows of ONE tracker with the comments their claim records are read from -- ONE query. `null` on failure or when the
 * page is not the whole population (`totalCount` beyond it): an unread row is not an unclaimed one, the same rule as every lookup in
 * `merge-guard/lookups.ts`. Each row carries the repository it was read from. `lookupClaimedRowsOfTrackers` is the one over several.
 * @param [repository] the tracker's `owner/name`; the default tracker's when absent
 * @param [run] the caller's own `gh` (agent-org#1501: the host gate asks through its own)
 */
export function lookupOpenClaimedRows(repository: string = REPO, run: GhRunner = gh): ClaimedRow[] | null {
  return lookup(() => {
    const page = rows().claimedRowsWithComments({ repo: repository, label: CLAIM_LABEL, count: CLAIMED_ROWS_PAGE, window: CLAIM_COMMENT_WINDOW, run });
    if (page.total > page.rows.length) throw new Error("the claimed rows exceed one page");
    return page.rows.map(({ number, comments, commentsTotal }) => ({ number, repo: repository, comments, unreadable: commentsTotal > comments.length && claimRecordOf(comments) === null }));
  });
}

/**
 * The PR's head branch and whether it is a fork's, by REST (`core`, not the GraphQL pool the closing-reference lookup spends). `null` on failure.
 * @param prNumber the pull request's number
 * @param prRepository the repository the pull request is in
 */
export function lookupPrHead(prNumber: number, prRepository: string): PrHead | null {
  return lookup(() => rows().headBranchAndForkOf({ repo: prRepository, number: prNumber, run: gh }));
}
