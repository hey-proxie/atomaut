/** Where the primary stands against `origin/main`, read off the checkout. */

import { execFileSync } from "node:child_process";

import { isPrimaryWorktree } from "../lib/git/primary-worktree.ts";
import { statusPaths } from "../lib/git/status-paths.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import type { GitRunner, PrimaryDrift } from "../update-primary.types.ts";

/**
 * WHERE THE PRIMARY STANDS AGAINST `origin/main`, READ BY THE GATE EVERY TICK (#2781).
 *
 * `primary:update` runs as `ExecStartPre=-`, so a failure is invisible to systemd and the tick goes on. From 2026-09-28T12:01Z an
 * interactive session's uncommitted edits made every `git checkout --detach origin/main` refuse ("would be overwritten"), and the
 * gate gave orders from 22-hour-old code: 2,652 journal lines and not one signal. The update cannot report its own failure to
 * anyone, so this is a SECOND reader, asked of the checkout rather than of the command, and it covers the case the failure
 * does not: tracked edits that do not conflict yet leave the primary dirty (done-when 4).
 *
 * TRACKED PATHS ONLY (`--untracked-files=no`): the build writes untracked output here and the checkout never refuses over it.
 * NO FETCH: `updatePrimary` fetched a moment ago, and a read that fetches is a second network call per tick. If that fetch
 * failed, HEAD equals the old `origin/main` and this says "current", which is a network blip and not a dirty primary.
 *
 * `null` FOR EVERY UNASKABLE CASE, NEVER A CLEAN READING -- a linked worktree (CI, a reviewer's clone), a repository with no
 * `origin/main`, a git that failed, a blank `root` (a ticket-only host has no primary checkout: git would run with `cwd: ""`, HEY-149). "Could not look" and "looked and it is current" must not share a value.
 *
 * @param root the checkout to read
 * @param run runs a git command and returns its output
 */
export function readPrimaryDrift(root: string, run: GitRunner = (commandArguments) =>
  execFileSync("git", commandArguments, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })): PrimaryDrift | null {
  if (root === "" || !isPrimaryWorktree(root)) return null;
  return driftOrNullWhenUnaskable(run);
}

function driftOrNullWhenUnaskable(run: GitRunner): PrimaryDrift | null {
  try {
    return measureDrift(run);
  } catch {
    return null;
  }
}

function measureDrift(run: GitRunner): PrimaryDrift | null {
  const sha = run(["rev-parse", "HEAD"]).trim();
  const originSha = run(["rev-parse", "refs/remotes/origin/main"]).trim();
  const count = (range: string) => Number(run(["rev-list", "--count", range]).trim());
  const behind = count(`${sha}..${originSha}`);
  const ahead = count(`${originSha}..${sha}`);
  const dirty = statusPaths(run(["status", "--porcelain", "--untracked-files=no", "-z"]));
  return Number.isSafeInteger(behind) && Number.isSafeInteger(ahead) ? { sha, originSha, behind, ahead, dirty } : null;
}
