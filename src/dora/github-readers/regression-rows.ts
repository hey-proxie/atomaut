/** A repository's `regression` rows and the merged pull request that fixed each closed one. */
import { presentFields } from "../../lib/received.ts";
import { everyItemShaped } from "../../lib/shaped.ts";
import { rows } from "../../plugins/rows.ts";
import { readRowsByLabel } from "../../ticket-port/rows-by-label.ts";
import type { ClosingReference, FixByReferenceOptions, FixedBy, FixOutcome, MergeReader, RegressionListing, RegressionRow } from "../github-readers.types.ts";
import type { Regression } from "../index.types.ts";
import { attempt, ghText } from "../read-budget.ts";

/** The most `regression` rows one read returns, as `gh issue list --state all --limit` was. */
const REGRESSION_ROWS_LIMIT = 200;

/**
 * The `regression` rows of a repository, `[]` for one whose issues are DISABLED (it has no rows and can have none: `gh issue list` refuses it, which would
 * read as `unknown` for every metric of a repository that only exists to hold code, #3171). A failed read of the setting itself throws, and is refused.
 * @param repository the repository whose rows are read
 * @param since the start of the window, as an ISO time
 * @returns the regression rows of the repository
 */
export function regressionRows(repository: string, since: string): Regression[] {
  if (!rows().hasIssuesEnabled({ repo: repository, run: ghText })) return [];
  return regressionRowsOf(repository).map((row) => ({
    number: row.number, openedAt: row.createdAt, closedAt: row.closedAt ?? null,
    ...(row.closedAt && row.closedAt >= since ? fixOf(repository, row.closedByPullRequestsReferences ?? []) : { fixCommit: null, fixMergedAt: null }),
  }));
}

/**
 * The newest {@link REGRESSION_ROWS_LIMIT} rows labelled `regression`, open and closed, in `gh issue list --json` shape. #5076: `--label` was sent as a GitHub SEARCH;
 * the open and the closed rows are two `repository.issues(labels:)` connection reads, merged and cut at the same newest-created window `--state all --limit` gave.
 * A read that fails THROWS, which `regressions` already turns into `unknown`.
 * @param repository @returns {any[]}
 */
function regressionRowsOf(repository: string): RegressionRow[] {
  const select = "number createdAt closedAt closedByPullRequestsReferences(first:10){nodes{number repository{name owner{login}}}}";
  const asked = { label: "regression", select, run: ghText, repo: repository };
  const listed = [...readRowsByLabel({ ...asked, state: "OPEN" }), ...readRowsByLabel({ ...asked, state: "CLOSED", newest: REGRESSION_ROWS_LIMIT })];
  const rows = everyItemShaped<RegressionListing>(listed, `the regression rows of ${repository}`).map((row) => presentFields<RegressionListing>(row));
  return rows.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, REGRESSION_ROWS_LIMIT)
    .map((row) => ({ ...row, closedByPullRequestsReferences: row.closedByPullRequestsReferences?.nodes ?? [] }));
}

const mergeFromGithub: MergeReader = (repository, number) => rows().pullMergeOf({ repo: repository, number, run: ghText });

/**
 * The pull request IN THIS REPOSITORY that closed a regression row: its merge commit and when it merged. The row's own `closedAt` is NOT the merge time, and
 * the window test and the base of every range are measured from the commit, so it is read from the pull request. A row can be closed by a pull request in
 * ANOTHER repository (measured: a row here closed by one in `agent-org`), whose commit is in no history of this one; it is skipped, and the row is named as
 * closed with no release to measure to (`unattributed`). A row closed with no merged pull request behind it has none either.
 * @param repository the repository the row is in
 * @param references the pull requests that closed the row, as GitHub names them
 * @param mergeOf reads the merge of a pull request of `repository`, from GitHub by default
 */
export function fixOf(repository: string, references: ClosingReference[], mergeOf: MergeReader = mergeFromGithub): FixOutcome {
  for (const reference of references) {
    const fix = fixByReference({ repo: repository, reference, mergeOf });
    if (fix !== null) return fix;
  }
  return { fixCommit: null, fixMergedAt: null };
}

/**
 * The merge of one pull request that closed a row, when it is in this repository and merged.
 * @param options the repository and the pull request GitHub names as closing the row
 * @param options.repo the repository the row is in
 * @param options.reference the pull request that closed the row
 * @param options.mergeOf reads the merge of a pull request of `repository`
 */
function fixByReference({ repo: repository, reference, mergeOf }: FixByReferenceOptions): FixedBy | null {
  if (reference.repository === undefined || `${reference.repository.owner.login}/${reference.repository.name}` !== repository) return null;
  const merged = attempt(() => mergeOf(repository, reference.number));
  return merged?.mergeCommit?.oid ? { fixCommit: merged.mergeCommit.oid, fixMergedAt: merged.mergedAt ?? null } : null;
}
