/**
 * What `check-plan.ts` and `selection-bench.ts` ask git, and the adapter that runs it. A question git cannot answer throws, or answers null or false where its type says so; none answers with an empty list.
 * `src/packaging/plan-git/plan-git-memory.test.support.ts` answers the same questions from memory, and `src/packaging/plan-git/plan-git.e2e.test.ts` holds the two to one list of cases.
 *
 * @module
 */
import { spawnSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../src/lib/git-environment.ts";
import type { BenchGit, MergePair } from "./plan-git.types.ts";
export type { PlanGit } from "./plan-git.types.ts";
export type { BenchGit } from "./plan-git.types.ts";

/** `git` in `root` with `arguments_`, its output; a failure throws with what `git` said. */
const git = (root: string, arguments_: readonly string[]): string => {
  const result = spawnSync("git", arguments_, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${arguments_.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
};

const lines = (text: string): string[] => text.split("\n").filter(Boolean);

function mergeBase(root: string, { head, other }: MergePair): string | null {
  const result = spawnSync("git", ["merge-base", head, other], { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

function isCommit(root: string, ref: string): boolean {
  try {
    git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export const planGitCli: BenchGit = {
  mergeBase,
  listedFiles: (root) => lines(git(root, ["ls-files", "--cached", "--others", "--exclude-standard"])),
  changedNames: (root, base) => lines(git(root, ["diff", "--name-only", "--no-renames", base])),
  untracked: (root) => lines(git(root, ["ls-files", "--others", "--exclude-standard"])),
  pathsAt: (root, { rev, paths }) => lines(git(root, ["ls-tree", "-r", "--name-only", rev, "--", ...paths])),
  textAt: (root, rev, path) => git(root, ["show", `${rev}:${path}`]),
  commitOf: (root, ref) => git(root, ["rev-parse", "--verify", `${ref}^{commit}`]).trim(),
  isCommit,
  cloneInto: (root, clone) => void git(root, ["clone", "--quiet", "--shared", "--no-checkout", ".", clone]),
  checkoutDetached: (clone, head) => void git(clone, ["checkout", "--quiet", "--force", "--detach", head]),
  firstParentLine: (root, base) => lines(git(root, ["rev-list", "--first-parent", base])),
  mergesSince: (root, { commit, base }) => lines(git(root, ["rev-list", "--first-parent", "--merges", "--reverse", `${commit}..${base}`])),
  merges: (root, { base, count, skip }) => lines(git(root, ["rev-list", "--first-parent", "--merges", `--skip=${skip}`, `--max-count=${count}`, base])),
  namesBetween: (root, from, to) => lines(git(root, ["diff", "--name-only", "--no-renames", from, to])),
};
