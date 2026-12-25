/**
 * What `check-plan.ts` and `selection-bench.ts` ask git, and the adapter that runs it. A question git cannot answer throws, or answers null or false where its type says so; none answers with an empty list.
 * `src/packaging/plan-git-memory.test.support.ts` answers the same questions from memory, and `src/packaging/plan-git.e2e.test.ts` holds the two to one list of cases.
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { sandboxGitEnv } from "../src/lib/git-env.ts";

/** What a plan asks of the checkout at `root`. */
export interface PlanGit {
  /** The merge base of the `head` and `other` of `pair` in `root`, or null when there is none. */
  mergeBase(root: string, pair: { head: string; other: string }): string | null;
  /** The files of `root` that are tracked, deleted or not, and the untracked ones it does not ignore. */
  listedFiles(root: string): string[];
  /** The tracked paths of `root` that differ between `base` and the live tree, a rename as its two halves. */
  changedNames(root: string, base: string): string[];
  /** The files of `root` that git does not track and does not ignore. */
  untracked(root: string): string[];
  /** Which of the `paths` of `at` the commit `rev` of `root` holds. */
  pathsAt(root: string, at: { rev: string; paths: readonly string[] }): string[];
  /** What `path` held at the commit `rev` of `root`. */
  textAt(root: string, rev: string, path: string): string;
}

/** What the bench asks besides. */
export interface BenchGit extends PlanGit {
  /** The commit `ref` names in `root`. */
  commitOf(root: string, ref: string): string;
  /** Whether `ref` names a commit in `root`. */
  isCommit(root: string, ref: string): boolean;
  /** A scratch clone of `root` in the folder `clone`, with nothing checked out. */
  cloneInto(root: string, clone: string): void;
  /** Check the commit `head` out in `clone`. */
  checkoutDetached(clone: string, head: string): void;
  /** The commits on the first-parent line of `base` in `root`, newest first. */
  firstParentLine(root: string, base: string): string[];
  /** The merges on the first-parent line of `range` in `root` since its `commit`, up to its `base`, oldest first. */
  mergesSince(root: string, range: { commit: string; base: string }): string[];
  /** `count` merges on the first-parent line of the `base` of `range` in `root`, newest first, after `skip` of them. */
  merges(root: string, range: { base: string; count: number; skip: number }): string[];
  /** The paths that differ between the commits `from` and `to` of `root`, a rename as its two halves. */
  namesBetween(root: string, from: string, to: string): string[];
}

/** `git` in `root` with `args`, its output; a failure throws with what `git` said. */
const git = (root: string, args: readonly string[]): string => {
  const result = spawnSync("git", args, { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
};

const lines = (text: string): string[] => text.split("\n").filter(Boolean);

function mergeBase(root: string, { head, other }: { head: string; other: string }): string | null {
  const result = spawnSync("git", ["merge-base", head, other], { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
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
