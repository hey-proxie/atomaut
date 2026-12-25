/** The git and filesystem reads the claim-stall readings are made from: one git command that never throws, the error that marks an unreadable answer, and the readers of a worktree's changes and commits. */

import { spawnSync } from "node:child_process";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { GitRun, HostReads } from "./git-reads.types.ts";

/** A read that could not be made. NEVER an absence: "no commit" is `null`, "could not ask git" is this. */
export class Unreadable extends Error {}

/**
 * `git -C <directory> ...`, never throwing: a timeout or a spawn failure is `status: null`, which every reader above turns into
 * `Unreadable` rather than into "no commits".
 * @param directory the repository or worktree the git command runs in
 * @param commandArguments the git subcommand and its arguments
 */
export const gitRun: GitRun = (directory, commandArguments) => {
  const ran = spawnSync("git", gitInvocation(directory, commandArguments), { encoding: "utf8", env: sandboxGitEnvironment(), timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER });
  return { status: ran.status, out: ran.stdout ?? "" };
};

/**
 * The argv, with `--no-optional-locks` as a GLOBAL option before the subcommand: `git status --no-optional-locks` exits 129 as a usage error.
 * It is on every read, because a plain `status` refreshes the index, and the index's mtime would look like a file change caused by this read.
 * @param directory the repository or worktree the git command runs in
 * @param commandArguments the git subcommand and its arguments
 */
export function gitInvocation(directory: string, commandArguments: string[]): string[] {
  return ["-C", directory, "--no-optional-locks", ...commandArguments];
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
 * @param directory the worktree whose changed paths are read
 */
export function fileMove({ git, mtime }: HostReads, directory: string): number | null {
  const out = mustGit(git, directory, ["status", "--porcelain", "--untracked-files=all", "-z"]);
  const entries = out.split("\0").filter((part) => part !== "");
  const changed = entries.slice(0, MAX_PATHS_STAT).filter((token) => /^[ MADRCU?!]{2} /.test(token));
  let newest = null;
  for (const entry of changed) {
    const at = mtime(`${directory}/${entry.slice(3)}`);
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
 * @param directory the repository or worktree the command runs in
 * @param ref the branch or remote-tracking ref to read
 */
export function newestOwnCommit(git: GitRun, directory: string, ref: string): number | null {
  const exists = git(directory, ["rev-parse", "--verify", "--quiet", ref]);
  if (exists.status === 1) return null;
  if (exists.status !== 0) throw new Unreadable(`git rev-parse ${ref} in ${directory} exited ${exists.status}`);
  const out = mustGit(git, directory, ["log", "-1", "--format=%ct", `origin/main..${ref}`]).trim();
  return out === "" ? null : Number(out) * 1000;
}

/**
 * The output of a git command that must succeed.
 * @param git the reader that runs one git command
 * @param directory the repository or worktree the command runs in
 * @param commandArguments the git subcommand and its arguments
 */
export function mustGit(git: GitRun, directory: string, commandArguments: string[]): string {
  const ran = git(directory, commandArguments);
  if (ran.status !== 0) throw new Unreadable(`git ${commandArguments.slice(0, 2).join(" ")} in ${directory} exited ${ran.status}`);
  return ran.out;
}
