/**
 * The readers that fetch a repository's releases, merged pull requests, regression rows and promotion records from GitHub and the npm registry.
 */
import { presentFields } from "../lib/received.ts";
import { everyItemShaped } from "../lib/shaped.ts";
import { rows } from "../plugins/rows.ts";
import { readMergedPullRequests, sincePageSize } from "../ticket-port/rows-since.ts";
import type { ComparedPage, MergedListing } from "./github-readers.types.ts";
import { parentOf } from "./github-readers/commit-lookups.ts";
import { distributionTagsOf, isNpm, npmReleases } from "./github-readers/npm-registry.ts";
import { regressionRows } from "./github-readers/regression-rows.ts";
import { promotionRecords, tagReleases } from "./github-readers/release-listings.ts";
import type { Readers } from "./index.types.ts";
import { ghText } from "./read-budget.ts";

/** The most merged pull requests one read returns, as `gh pr list --limit` was (a window with more is refused; `since: null` is the newest of them). */
const MERGED_PRS_LIMIT = 1000;

/**
 * The repository's merged pull requests since `since` (all of them, newest first, when `null`), in `gh pr list --json` shape. #5076: a connection read, not `--search merged:>=`,
 * which GitHub sends as a SEARCH. A window of more than {@link MERGED_PRS_LIMIT} merges THROWS, so a count is never a quiet undercount.
 * @param repository @param {string | null} since @returns {any[]}
 */
function mergedPullRequestsOf(repository: string, since: string | null): MergedListing[] {
  const select = "number mergeCommit{oid} files(first:100){nodes{path}} body";
  const asked = { repo: repository, select, run: ghText };
  const window = since === null ? { newest: MERGED_PRS_LIMIT } : { since, maxPages: MERGED_PRS_LIMIT / sincePageSize() };
  return everyItemShaped<MergedListing>(readMergedPullRequests({ ...asked, window }), `the merged pull requests of ${repository}`).map((pr) => presentFields<MergedListing>(pr));
}

export const githubReaders: Readers = {
  releases: (repository, window) => (isNpm(repository) ? npmReleases(repository, window) : tagReleases(repository, window)),
  mergedPrs: (repository, { since }) => mergedPullRequestsOf(repository.repo, since).map((pr) => ({
    number: pr.number, mergedAt: pr.mergedAt, mergeCommit: pr.mergeCommit?.oid ?? null, paths: Array.isArray(pr.files) ? pr.files.map((f) => f.path) : null, body: pr.body ?? null,
  })),
  regressions: (repository, { since }) => regressionRows(repository.repo, since),
  promotions: (repository) => (isNpm(repository) ? promotionRecords(repository) : null),
  distTags: (repository) => (repository.release.kind === "npm" ? distributionTagsOf(repository.release.package) : null),
  parentOf: (repository, commit) => parentOf(repository.repo, commit),
  range: (repository, { base, head }) => {
    const pages = everyItemShaped<ComparedPage>(rows().compareRangeOf({ repo: repository.repo, base, head, run: ghText }), `the comparison ${base}...${head} of ${repository.repo}`);
    return { status: pages[0].status, commits: pages.flatMap((page) => page.commits.map((commit) => commit.sha))};
  },
};
