import type { LabelledRowBrief, NamingPull, ReleaseJob, ReleaseRun } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RepositoryArguments, RepositoryLimitArguments } from "../index.types.ts";
import { presentedRows } from "../present-row.ts";
import type { ReleaseJobsArguments, RepositoryWindowArguments, TeamRepositoriesArguments } from "./health-rows.types.ts";

/** One repository per line, tab-separated with its six permission flags: what the access reading parses. */
const TEAM_LISTING_JQ = ".[]|[.full_name,.permissions.admin,.permissions.maintain,.permissions.push,.permissions.triage,.permissions.pull]|@tsv";
const TEAM_PAGE_SIZE = 100;

/**
 * The repositories a team reaches, with the level it reaches them at, every page.
 * @param options the organisation and team to read, and the run that reads them
 * @param options.org the organisation the team is in
 * @param options.team the team's slug
 * @param options.run the executor each `gh` call goes through
 */
export function teamRepositoriesTextOf({ org, team, run }: TeamRepositoriesArguments): string {
  return run(["api", `orgs/${org}/teams/${team}/repos?per_page=${TEAM_PAGE_SIZE}`, "--paginate", "--jq", TEAM_LISTING_JQ]);
}

/**
 * The newest-UPDATED `window` closed pull requests of `repo`, of which the latest `merged_at` is printed raw (`null` for an empty list): merging updates the pull request, so every recent merge is among them.
 * @param options the repository and window to read, and the run that reads them
 * @param options.repo the repository, as `owner/name`
 * @param options.window how many closed pull requests to read
 * @param options.run the executor each `gh` call goes through
 */
export function lastMergeTextOf({ repo, window, run }: RepositoryWindowArguments): string {
  return run(["api", `repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=${window}`, "--jq", "[.[] | select(.merged_at != null) | .merged_at] | max"]);
}

/**
 * The newest `window` runs of `release.yml` on `main`, as `{ id, event, status, conclusion, sha, createdAt, updatedAt, url }`. THROWS when the answer is refused or is not JSON.
 * @param options the repository and window to read, and the run that reads them
 * @param options.repo the repository, as `owner/name`
 * @param options.window how many runs to read
 * @param options.run the executor each `gh` call goes through
 */
export function releaseRunsOf({ repo, window, run }: RepositoryWindowArguments): ReleaseRun[] {
  return JSON.parse(run(["api", "--method", "GET", `repos/${repo}/actions/workflows/release.yml/runs`, "-f", "branch=main", "-f", `per_page=${window}`,
    "--jq", "[.workflow_runs[] | {id, event, status, conclusion, sha: .head_sha, createdAt: .created_at, updatedAt: .updated_at, url: .html_url}]"]));
}

/**
 * The jobs of one run: `named` is `{ name, conclusion }` of each, `failed` is the failed ones with the steps that failed. THROWS when the answer is refused or is not JSON.
 * @param options the run to read, its shape, and the run that reads it
 * @param options.repo the repository, as `owner/name`
 * @param options.runId the id of the workflow run
 * @param options.window how many jobs to read per page
 * @param options.shape `named` for each job's name and conclusion, `failed` for the failed jobs and their failed steps
 * @param options.run the executor each `gh` call goes through
 */
export function releaseJobsOf({ repo, runId, window, shape, run }: ReleaseJobsArguments): ReleaseJob[] {
  const jq = shape === "named" ? "[.jobs[] | {name, conclusion}]" : "[.jobs[] | select(.conclusion == \"failure\") | {id, name, steps: [.steps[] | select(.conclusion == \"failure\") | .name]}]";
  return presentedRows<ReleaseJob>(JSON.parse(run(["api", `repos/${repo}/actions/runs/${runId}/jobs?per_page=${window}`, "--jq", jq])));
}

/** The `.changeset` tree of `main` as the Git Trees API answers it: `truncated` is the API's own statement that it cut the list, and `names` are the files (blobs) in it. */
const CHANGESET_TREE_JQ = "{truncated, names: [.tree[] | select(.type == \"blob\") | .path]}";

/**
 * The names of the files in `.changeset/` on `main`. THROWS when the answer is refused or is not JSON, and when the API says it cut the list short: a cut list is never handed back as a whole one.
 *
 * It reads the folder's git TREE, not the Contents API: that lists at most 1000 entries and says nothing when it cut, while the Trees API holds 100,000 and says `truncated` when it cuts.
 * @param options the repository to read, and the run that reads it
 * @param options.repo the repository, as `owner/name`
 * @param options.run the executor each `gh` call goes through
 */
export function changesetNamesOf({ repo, run }: RepositoryArguments): string[] {
  const tree = JSON.parse(run(["api", `repos/${repo}/git/trees/main:.changeset`, "--jq", CHANGESET_TREE_JQ]));
  if (tree?.truncated !== false || !Array.isArray(tree.names)) {
    throw new Error(`the .changeset/ tree of ${repo} on main was cut short by GitHub's Git Trees API (its limit is 100,000 entries), so its list of changesets is not whole`);
  }
  return tree.names;
}

/**
 * The newest `limit` open rows of `repo` with their number and labels. THROWS when the answer is refused or is not JSON.
 * @param options the repository and limit to read, and the run that reads them
 * @param options.repo the repository, as `owner/name`
 * @param options.limit how many open rows to read
 * @param options.run the executor each `gh` call goes through
 */
export function openRowLabelsOf({ repo, limit, run }: RepositoryLimitArguments): LabelledRowBrief[] {
  return JSON.parse(run(["issue", "list", "-R", repo, "--state", "open", "--limit", String(limit), "--json", "number,labels"]));
}

/**
 * The newest `limit` open pull requests of `repo` with the number, body, branch and labels the rows-left-open reading names a row by. THROWS when the answer is refused or is not JSON.
 * @param options the repository and limit to read, and the run that reads them
 * @param options.repo the repository, as `owner/name`
 * @param options.limit how many open pull requests to read
 * @param options.run the executor each `gh` call goes through
 */
export function openPullsNamingRowsOf({ repo, limit, run }: RepositoryLimitArguments): NamingPull[] {
  return JSON.parse(run(["pr", "list", "-R", repo, "--state", "open", "--limit", String(limit), "--json", "number,body,headRefName,labels"]));
}

/**
 * The operations of this group. A read that fails throws, and what a caller makes of it (`null`, a stated unknown, never an empty list) stays in core.
 */
export const healthRows = { teamRepositoriesTextOf, lastMergeTextOf, releaseRunsOf, releaseJobsOf, changesetNamesOf, openRowLabelsOf, openPullsNamingRowsOf };
