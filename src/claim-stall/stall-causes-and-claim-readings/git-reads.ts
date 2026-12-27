/** The git and filesystem reads the claim-stall readings are made from: one git command that never throws, the error that marks an unreadable answer, and the readers of a worktree's changes and commits. */

import { spawnSync } from "node:child_process";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { GitRun } from "./git-reads.types.ts";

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
