/** The git and filesystem reads the claim-stall readings are made from: one git command that never throws, the error that marks an unreadable answer, and the readers of a worktree's changes and commits. */

import { spawnSync } from "node:child_process";
import { sandboxGitEnv as sandboxGitEnvironment } from "../../lib/git-env.ts";
import type { LabelEvent } from "../../claims/claim-provenance.ts";
import type { CloneAnswer } from "../../project/clone-of-key.ts";

/**
 * One process run, WITHOUT a throw: the status decides what an answer MEANS (`rev-parse --verify` exits 1 for "no such ref", which is an answer, and anything else is "could not ask", which is not one).
 */
export type GitRun = (dir: string, commandArguments: string[]) => { status: number | null, out: string };
/**
 * `cloneOf` (#3453) is the seam for WHERE A KEYED REPOSITORY'S CLONE LIVES; absent, it is `host.json`'s declaration ({@link cloneOfKey}).
 * `labelEvents` (#4789) is the row's `labeled`/`unlabeled` history, `null` for a read that could not be made; absent, the caller does not
 * date the session label and a merge counts from the claim record alone, as it did before.
 */
export type HostReads = { git: GitRun, exists: (path: string) => boolean, mtime: (path: string) => number | null, cloneOf?: (key: string) => CloneAnswer,
  labelEvents?: (row: number) => LabelEvent[] | null };

/** A read that could not be made. NEVER an absence: "no commit" is `null`, "could not ask git" is this. */
export class Unreadable extends Error {}

/**
 * `git -C <dir> ...`, never throwing: a timeout or a spawn failure is `status: null`, which every reader above turns into
 * `Unreadable` rather than into "no commits".
 * @param dir the repository or worktree the git command runs in
 * @param args the git subcommand and its arguments
 */
export const gitRun: GitRun = (dir, args) => {
  const ran = spawnSync("git", gitInvocation(dir, args), { encoding: "utf8", env: sandboxGitEnvironment(), timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER });
  return { status: ran.status, out: ran.stdout ?? "" };
};

/**
 * The argv, with `--no-optional-locks` as a GLOBAL option before the subcommand: `git status --no-optional-locks` exits 129 as a usage error.
 * It is on every read, because a plain `status` refreshes the index, and the index's mtime would look like a file change caused by this read.
 * @param dir the repository or worktree the git command runs in
 * @param args the git subcommand and its arguments
 */
export function gitInvocation(dir: string, args: string[]): string[] {
  return ["-C", dir, "--no-optional-locks", ...args];
}
const GIT_TIMEOUT_MS = 20_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;

/** How many changed paths a worktree's mtime reading looks at: an untracked build directory must not cost the tick. */
const MAX_PATHS_STAT = 400;

/**
 * The newest mtime (ms) among the paths a worktree has CHANGED, or `null` for a clean one or none that still exists.
 * {@link gitInvocation} is why it is safe to ask every tick: it never takes the index lock, so this read cannot manufacture the
 * "file change" it looks for. A rename lists its old name as a second token, which is not a path that exists, so a token without a status is skipped.
 * @param io the git and filesystem reads
 * @param io.git the reader that runs one git command
 * @param io.mtime the reader of a path's modification time
 * @param dir the worktree whose changed paths are read
 */
export function fileMove({ git, mtime }: HostReads, dir: string): number | null {
  const out = mustGit(git, dir, ["status", "--porcelain", "--untracked-files=all", "-z"]);
  const entries = out.split("\0").filter((e) => e !== "");
  let newest = null;
  for (const entry of entries.slice(0, MAX_PATHS_STAT).filter((token) => /^[ MADRCU?!]{2} /.test(token))) {
    const at = mtime(`${dir}/${entry.slice(3)}`);
    newest = newerOf(newest, at);
  }
  return newest;
}

/**
 * The newer of two mtimes: `at` when it is a time newer than `newest`, `newest` otherwise, so a read that gave no time
 * leaves the newest seen so far standing.
 * @param newest the newest time seen so far
 * @param at the time just read, when the read gave one
 * @returns the newer of the two
 */
function newerOf(newest: number | null, at: number | null): number | null {
  const isNewer = at !== null && (newest === null || at > newest);
  return isNewer ? at : newest;
}

/**
 * The commit time (ms) of the newest commit `ref` holds that `origin/main` does not, `null` when it holds none or `ref`
 * does not exist. A branch that is not ahead of main has no commit of its own, and its tip's date is main's, not a move.
 * @param git the reader that runs one git command
 * @param dir the repository or worktree the command runs in
 * @param ref the branch or remote-tracking ref to read
 */
export function newestOwnCommit(git: GitRun, dir: string, ref: string): number | null {
  const exists = git(dir, ["rev-parse", "--verify", "--quiet", ref]);
  if (exists.status === 1) return null;
  if (exists.status !== 0) throw new Unreadable(`git rev-parse ${ref} in ${dir} exited ${exists.status}`);
  const out = mustGit(git, dir, ["log", "-1", "--format=%ct", `origin/main..${ref}`]).trim();
  return out === "" ? null : Number(out) * 1000;
}

/**
 * The output of a git command that must succeed.
 * @param git the reader that runs one git command
 * @param dir the repository or worktree the command runs in
 * @param args the git subcommand and its arguments
 */
export function mustGit(git: GitRun, dir: string, args: string[]): string {
  const ran = git(dir, args);
  if (ran.status !== 0) throw new Unreadable(`git ${args.slice(0, 2).join(" ")} in ${dir} exited ${ran.status}`);
  return ran.out;
}
