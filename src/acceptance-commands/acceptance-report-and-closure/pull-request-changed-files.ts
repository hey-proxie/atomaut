/**
 * Reads the files this pull request adds or changes from the merge commit the checkout builds, so the reports read the PR's own diff and not what its base did since.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "../../lib/git-env.ts";
import { changedFiles } from "../../lib/changed-files.ts";
import { type DiffReading } from "./mutation-measured-and-first-flow-records.ts";

const MERGE_PARENTS = 2;

/** What the reading asks of the checkout. A question git cannot answer THROWS. `pull-request-changed-files-memory.test.support.ts` answers the same from memory. */
export interface PullRequestGit {
  /** How many parents of `HEAD` the checkout holds. */
  parentCount(): number;
  /** Fetch one more level of history from `origin`. */
  deepen(): void;
  /** The paths `HEAD^1..HEAD` changes that git's `--diff-filter` letters `filter` name. */
  changed(filter: string): string[];
}

/**
 * The files THIS pull request adds or changes, read from the merge commit `actions/checkout` builds for a
 * `pull_request` event: its first parent is the base, so `HEAD^1..HEAD` is the PR's own diff and not
 * whatever the base did since. The checkout is depth 1, so the parent is fetched when it is missing. A HEAD that is not
 * a merge commit would show only its LAST commit and under-read the PR, so it is UNREADABLE, not guessed at.
 * Deleted files are excluded: there is no test left to owe a mutant.
 * @param cwd the checkout the merge commit is read from
 * @param git what answers for that checkout
 */
export function changedFilesOfThisPullRequest(cwd: string = process.cwd(), git: PullRequestGit = pullRequestGitIn(cwd)): DiffReading {
  try {
    return mergeCommitDiff(git);
  } catch (error) {
    return { ok: false, why: `git said: ${(error as Error).message.split("\n")[0]}` };
  }
}

/**
 * The answers of git, run in `cwd`.
 * @param cwd the checkout the merge commit is read from
 */
export function pullRequestGitIn(cwd: string): PullRequestGit {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv() });
  return {
    parentCount: () => git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(/\s+/).length - 1,
    deepen: () => void git("fetch", "--deepen=1", "origin"),
    changed: (filter) => changedFiles([`--diff-filter=${filter}`, "HEAD^1", "HEAD"], { repoRoot: cwd }),
  };
}

/**
 * Reads the files a merge commit changes. A depth-1 checkout has cut HEAD's parents off, so one more level is fetched only when they are missing. A merge commit that has lost its parents is a superseded one that GitHub's merge ref still names, so the reader says to re-push or update the branch.
 * @param git what answers for the checkout
 */
function mergeCommitDiff(git: PullRequestGit): DiffReading {
  if (git.parentCount() < MERGE_PARENTS) git.deepen();
  if (git.parentCount() < MERGE_PARENTS) return { ok: false, why: "the merge commit this run checked out is not a parent-bearing merge: re-push or update the branch; a rerun reuses it" };
  const files = git.changed("ACMR");
  return { ok: true, files, added: git.changed("A") };
}
