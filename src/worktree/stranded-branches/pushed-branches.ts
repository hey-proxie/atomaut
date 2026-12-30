/** The pushed branches as git has them: which exist, which never had a pull request, and how far each is ahead of main. */
import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { assertNoLeakInArgv } from "../../lib/leak-patterns.ts";
import type { CommandRun } from "../carry-branch.types.ts";
import type { RunDependencies, StrandedCandidate } from "../stranded-branches.types.ts";

export const defaultRun: CommandRun = (command, arguments_): string => {
  assertNoLeakInArgv(command, arguments_);
  return execFileSync(command, arguments_,
    { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
};

/**
 * A branch with no PR and no commits ahead of main is not a candidate: it is an empty push, or its tip equals main's, and neither is stranded work.
 * @param noPRBranches the pushed branches that never had a PR
 * @param aheadCounts how many commits each branch carries that main lacks
 */
export function strandedCandidates(noPRBranches: string[], aheadCounts: Map<string, number>): StrandedCandidate[] {
  return noPRBranches
    .map((branch) => ({ branch, aheadCount: aheadCounts.get(branch) ?? 0 }))
    .filter((c) => c.aheadCount > 0);
}

/**
 * How many commits `branch` carries that `origin/main` lacks. Trustworthy only for a branch already known to have no PR: on a squash-merged branch it reproduces the false positive this tool exists to avoid.
 * @param branch the branch name, without the `origin/` prefix
 * @param deps the injected git runner; the real one when absent
 * @param deps.run the function that runs git
 */
export function aheadCount(branch: string, { run = defaultRun }: RunDependencies = {}): number {
  try {
    return Number(run("git", ["rev-list", "--count", `origin/main..origin/${branch}`]).trim());
  } catch (error) {
    throw new Error(`stranded-branches: could not compute how far ${branch} is ahead of main -- `
      + `refusing to guess. ${(error as Error).message}`, { cause: error });
  }
}

/**
 * Which pushed branches have never had a PR, of any state. A squash merge needs a PR, so a branch that never had one cannot have been squash-merged, which is what makes the commit count trustworthy. `worktrees:prune` and `merge-guard` cannot see such a branch by design, since one asks about merges and the other takes a PR number.
 * @param pushed the pushed branch names
 * @param prHeadRefs the head branch of every PR, in any state
 */
export function branchesWithNoPR(pushed: string[], prHeadRefs: Set<string>): string[] {
  return pushed.filter((branch) => !prHeadRefs.has(branch));
}

/**
 * Every branch pushed under `origin/agent/*` or `origin/lead/*`, the two prefixes this repo's own worktree and branch convention uses (see `prune-worktrees.ts`'s `isStandingBranch`), with the `origin/` prefix stripped so it matches a PR's `headRefName` verbatim.
 * @param deps the injected git runner; the real one when absent
 * @param deps.run the function that runs git
 */
export function fetchPushedBranches({ run = defaultRun }: RunDependencies = {}): string[] {
  const raw = readPushedRefs(run);
  return raw.split("\n").map((line) => line.trim()).filter(Boolean).map((r) => r.replace(/^origin\//, ""));
}

function readPushedRefs(run: CommandRun): string {
  try {
    return run("git", ["for-each-ref", "--format=%(refname:short)",
      "refs/remotes/origin/agent", "refs/remotes/origin/lead"]);
  } catch (error) {
    throw new Error(`stranded-branches: could not list pushed branches -- refusing to guess. `
      + `${(error as Error).message}`, { cause: error });
  }
}
