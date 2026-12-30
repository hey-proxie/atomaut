/**
 * The rows closed in a window, read from GitHub with their labels and closing pull request.
 */

import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import type { SinceRead } from "../../../ticket-port/rows-since.ts";
import { asListJson,readRowsSince, sincePageSize } from "../../../ticket-port/rows-since.ts";
import { HAIKU_TIER_LABEL } from "../../../worker-profile.ts";
import type { ClosedRow, GhIssue, GhRepository, GhRunner } from "../haiku-tier-report.types.ts";

/** The strict reader (agent-org#530): a repository it cannot read throws with the row number and the keys seen. The report itself reads rows through `closedRowOrUnresolved`.
 * @param issue the closed issue, as gh lists it
 */
export function closedRowOf(issue: GhIssue): ClosedRow {
  const row = closedRowOrUnresolved(issue);
  if (row.unresolved) throw new Error(`#${issue.number}: its closing pull request names no repository the report can read (keys: ${Object.keys(issue.closedByPullRequestsReferences?.[0]?.repository ?? {}).join(",") || "none"})`);
  return row;
}

/** One closed row. A closing pull request whose repository cannot be read is kept as `unresolved` with `pr: null`, so the report counts it and prints it: `null` alone
 * would read as "no pull request" and fold into "none merged".
 * @param issue the closed issue, as gh lists it
 */
export function closedRowOrUnresolved(issue: GhIssue): ClosedRow {
  const closer = (issue.closedByPullRequestsReferences ?? [])[0];
  const repository = closer ? repositoryOf(closer.repository) : null;
  return { number: issue.number, haiku: (issue.labels ?? []).some((label) => label.name === HAIKU_TIER_LABEL), closedAt: Date.parse(issue.closedAt),
    pr: closer && repository ? { repo: repository, number: closer.number } : null, unresolved: closer !== undefined && repository === null };
}

/** `owner/name`, the form the store's `gh:<repo>#<n>:` event ids carry. `null` where the repository names neither `nameWithOwner` nor `owner.login` and `name`.
 * @param repository the repository as gh lists it, if any
 */
function repositoryOf(repository: GhRepository | undefined): string | null {
  if (repository?.nameWithOwner) return repository.nameWithOwner;
  if (repository?.owner?.login && repository.name) return `${repository.owner.login}/${repository.name}`;
  return null;
}

/** The most closed rows UPDATED inside one window that the read holds (ten pages of a hundred). A window of more is refused, never cut: see `issuesClosedBetween`. */
export const CLOSED_ROWS_LIMIT = 1000;

const MS_PER_SECOND = 1000;

/**
 * Runs `gh` and returns its stdout; injected so a test can stand in for it.
 * @param arguments_ the arguments to run `gh` with
 */
const ghOutput: GhRunner = (arguments_) => rows().runnerWith({})(arguments_);

/** The selection of one closed row, as `closedRowOrUnresolved` reads it: the labels, and the closing pull request with the repository's owner and name. */
const CLOSED_ROW_SELECT = "number closedAt labels(first:50){nodes{name}} closedByPullRequestsReferences(first:10){nodes{number repository{name owner{login}}}}";

/** The second a time falls in, in ms: GitHub's timestamps carry no more, and the window's ends are read to the second.
 * @param ms the time, in milliseconds
 */
const toSecond = (ms: number): number => Math.floor(ms / MS_PER_SECOND) * MS_PER_SECOND;

/** The closed rows with their labels and closing pull request, for the rows closed from `from` to `to`.
 * @param from the window's start, in milliseconds
 * @param to the window's end, in milliseconds
 * @param gh runs `gh` and returns its output; a test passes its own
 */
export function readClosedRows(from: number, to: number, gh: GhRunner = ghOutput): ClosedRow[] {
  return issuesClosedBetween(from, to, gh).map(closedRowOrUnresolved);
}

/**
 * Every row closed in `[from, to]`, read as a CONNECTION (a GitHub search read spent the installation's search allowance).
 * A connection cannot filter by closing time, so the closed rows are read newest-UPDATED first back to `from` and each is kept by its own `closedAt`: a row closed at or after
 * `from` was updated at or after it, so none is missed, and a row opened before the cut and closed inside the window is read. A window of more than
 * `CLOSED_ROWS_LIMIT` updated rows THROWS, rather than report a count short by the rows it left behind.
 * @param from the window's start, in milliseconds
 * @param to the window's end, in milliseconds
 * @param gh runs `gh` and returns its output
 */
function issuesClosedBetween(from: number, to: number, gh: GhRunner): GhIssue[] {
  const ask: SinceRead = { kind: "issues", states: ["CLOSED"], orderBy: "UPDATED_AT", repo: REPO, select: CLOSED_ROW_SELECT, since: new Date(toSecond(from)).toISOString(),
    maxPages: CLOSED_ROWS_LIMIT / sincePageSize() };
  return readRowsSince({ ask, run: gh }).map(asListJson).filter((row) => {
    const at = Date.parse(String(row.closedAt));
    return at >= toSecond(from) && at <= toSecond(to);
  }) as GhIssue[];
}
