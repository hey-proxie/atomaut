import type { RepositoryRowArguments, RunCarrying } from "../index.types.ts";
import type { BranchPull, BranchPullsRequest, CompareArguments, MainTip, MergedPull, PullNumberArguments } from "./gate-pull-reads.types.ts";
import { parsedOrNull } from "./gate-pull-reads/parsed-or-null.ts";

/**
 * Each read takes the `run` the gate hands it and builds the argument list the gate built, so the tick's memo keys and the ledger's lines stay what they are. Each THROWS when `gh` refuses or an answer is not the shape, unless its comment says it answers `null`: "could not read" is never an empty list.
 * This file holds the reads of pulls and commits; `gate-pull-reads/` holds the required checks, the check runs and jobs, and the rows and labels, under the same rule.
 */

/**
 * `main`'s tip commit and its committer date, as GitHub states them (not checked: the gate holds the rule for what a usable tip is). THROWS when the read is refused.
 * @param request the executor the read is made with
 * @param request.run the executor that runs `gh`
 */
export function mainTipOf({ run }: RunCarrying): MainTip | null {
  return parsedOrNull(run(["api", "repos/{owner}/{repo}/commits/main", "--jq", "{sha: .sha, date: .commit.committer.date}"]));
}

/**
 * Every pull request opened from `branch`, whatever its state (`--state all`: a closed one is the point), at most `limit`. `null` when the answer is not a list.
 * @param request the branch to list and the executor that asks
 * @param request.branch the head branch of the pull requests
 * @param request.limit the most pull requests to list
 * @param request.run the executor that runs `gh`
 */
export function pullsOfBranch({ branch, limit, run }: BranchPullsRequest): BranchPull[] | null {
  const parsed = JSON.parse(run(["pr", "list", "--head", branch, "--state", "all", "--limit", String(limit), "--json", "number,state"]));
  return Array.isArray(parsed) ? parsed.map((pr: BranchPull) =>({ number: pr.number, state: String(pr.state) })) : null;
}

/**
 * The newest 100 merged pull requests, in `gh pr list --json` shape. `null` when the answer is not a list. THROWS when the read is refused.
 * @param request the executor the read is made with
 * @param request.run the executor that runs `gh`
 */
export function newestMergedPulls({ run }: RunCarrying): MergedPull[] | null {
  const parsed = JSON.parse(run(["pr", "list", "--state", "merged", "--limit", "100", "--json", "number,headRefName,mergedAt,title,labels"]));
  return Array.isArray(parsed) ? parsed : null;
}

/** The arguments that list the open pull requests, newest `limit` first, with the JSON fields `fields` names. The gate runs them through its own executor, which folds and memoises by them. */
export const openPullListArguments = (limit: number, fields: string): string[] => ["pr", "list", "--state", "open", "--limit", String(limit), "--json", fields];

/**
 * The file names of a pull request past the 100 its listing carries, all pages. THROWS when the read is refused.
 * @param request the pull request and the executor that asks
 * @param request.number the number of the pull request
 * @param request.run the executor that runs `gh`
 */
export function pullFileNamesOf({ number, run }: PullNumberArguments): string[] {
  return run(["api", "--paginate", `repos/{owner}/{repo}/pulls/${number}/files?per_page=100`, "--jq", ".[].filename"]).split("\n").filter(Boolean);
}

/**
 * The shas of a pull request's commits, oldest first. REST and not the list call: `commits` on `gh pr list --limit 100` is refused outright by GraphQL ("requesting up to 1,000,000 possible nodes"), and REST returns every commit.
 * @param request the repository, the pull request and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.number the number of the pull request
 * @param request.run the executor that runs `gh`
 */
export function commitShasOf({ repo, number, run }: RepositoryRowArguments): string[] {
  return run(["api", `repos/${repo}/pulls/${number}/commits`, "--paginate", "--jq", ".[].sha"]).split("\n").map((line) => line.trim()).filter((line) => line !== "");
}

/**
 * The compare API's diff, `base...head`, as text: `merge-base(base, head)..head`, because the gate holds no checkout. Read as a diff and not the JSON's per-file `patch`, which truncates a file's patch silently
 * and would hash two different changes to one id. THROWS when the read is refused, GitHub's own "diff too large" included.
 * @param request the repository, the two ends of the comparison and the executor that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.base the base ref of the comparison
 * @param request.head the head ref of the comparison
 * @param request.run the executor that runs `gh`
 */
export function compareDiffOf({ repo, base, head, run }: CompareArguments): string {
  return run(["api", "-H", "Accept: application/vnd.github.diff", `repos/${repo}/compare/${base}...${head}`]);
}
