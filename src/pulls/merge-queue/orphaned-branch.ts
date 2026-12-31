/**
 * What a compare with main says the merge left behind on the branch, and the record of each check in the orphaned-branch log.
 */

import { appendFileSync } from "node:fs";

import { gitCommonDirectory } from "../../merge-guard/reconciliation.ts";
import type { CompareResult, LogAppend, OrphanedCommits, PullToMerge } from "./orphaned-branch.types.ts";

export function orphanedBranchLogPath() {
  return `${gitCommonDirectory()}/orphaned-branch-log.jsonl`;
}

export function orphanRecord(pr: PullToMerge, orphaned: ReturnType<typeof orphanedCommitsFrom>) {
  return {
    prNumber: pr.number, branch: pr.headRefName, at: new Date().toISOString(),
    orphanedCommitCount: orphaned?.count ?? null,
  };
}

/**
 * Never a silent no-op -- the record is the point, exactly like #201's disagreement log.
 * @param path the orphaned-branch log file
 * @param entry the record, written as one JSON line
 * @param append the appender, `appendFileSync` by default
 */
export function appendJsonl(path: string, entry: object, append: LogAppend = appendFileSync) {
  try {
    append(path, `${JSON.stringify(entry)}\n`);
  } catch (error) {
    throw new Error(`could not write the orphaned-branch log at ${path}: `
      + `${(error as Error).message}`, { cause: error });
  }
}

/**
 * A BRANCH'S POST-MERGE COMMITS ARE INVISIBLE, AND THE EVIDENCE THAT WOULD CATCH IT CAN ITSELF VANISH (#152).
 *
 * Found recovering #123: commit `23a2a3e2` on `agent/ci-rebuild` added real test coverage, but it landed
 * on that branch AFTER PR #109 had already merged an earlier point of it. Nobody decided against the
 * commit; it fell down the gap between "this branch's PR merged" and "this branch stopped moving". The
 * obvious after-the-fact check -- `git log origin/<branch> --not origin/main` -- caught nothing on a
 * second run, because the branch ref had ALREADY moved (a force-push, a reset, or `--delete-branch`
 * itself), erasing the exact evidence it needs. **The check is only useful run SOON after a merge, not as
 * a standing audit of history.**
 *
 * So this checks at THE ONE POINT the evidence is guaranteed reachable: right after `gh pr merge`, before
 * the branch is deleted. `main` now contains everything the PR's head had; if the LIVE branch ref still
 * has commits `main` does not, something landed on it that this merge never absorbed. `ahead_by` from
 * `compare/main...<branch>` is that fact, asked of GitHub directly -- no local fetch of an arbitrary
 * contributor's branch required.
 *
 * @param compareResult the compare answer from GitHub, or null when it could not be read
 * @returns null means INCONCLUSIVE
 */
export function orphanedCommitsFrom(compareResult: CompareResult | null): OrphanedCommits | null {
  if (!compareResult || typeof compareResult.ahead_by !== "number") return null;
  return {
    count: compareResult.ahead_by,
    commits: (compareResult.commits ?? []).map((c) => (
      { sha: c.sha, message: String(c.commit?.message ?? "").split("\n", 1)[0] }
    )),
  };
}
