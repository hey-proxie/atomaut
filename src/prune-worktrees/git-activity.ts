/**
 * Whether a worktree's private git directory moved inside a window of time: the git activity a session leaves in a tree it is standing in.
 */
import { statSync } from "node:fs";
import { join } from "node:path";
import { defaultRun } from "../lib/worktree-git.ts";
import { ACTIVITY_WINDOW_MS } from "./prune-limits.ts";

/**
 * Whether `worktreePath` shows GIT ACTIVITY within `windowMs` of `now` -- the mtime of its own PRIVATE
 * gitdir's `index`, `HEAD` and `logs/HEAD` (whichever exist), newest wins. TRISTATE for the same reason
 * as `mergeStatus`/`isWorkingTreeClean`: `git rev-parse --absolute-git-dir` failing (a corrupted worktree,
 * a `.git` file pointing nowhere) must read `"unknown"`, never `false` -- collapsing "could not check"
 * into "no recent activity" is exactly the shape this row exists to close, one layer further in.
 *
 * NAMED FAILURE MODE (see this file's own header for why this signal over the other two candidates): a
 * session editing files through a non-git tool, with no `git add`/`stash`/`commit`/`checkout` inside the
 * window, is invisible to this check and could still be pruned. Narrower than the incident this closes,
 * not a claim of completeness.
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @param deps.now the time the window is measured back from
 * @param deps.windowMs how recent counts as active, in milliseconds
 */
export function recentGitActivity(worktreePath: string, { run = defaultRun, now = Date.now(), windowMs = ACTIVITY_WINDOW_MS }: { run?: typeof defaultRun; now?: number; windowMs?: number; } = {}): boolean | "unknown" {
  const gitDir = gitDirOf(worktreePath, { run });
  if (gitDir === null) return "unknown";
  const newestMs = newestGitMtime(gitDir);
  if (newestMs === null) return "unknown";
  return now - newestMs < windowMs;
}

function gitDirOf(worktreePath: string, { run }: { run: typeof defaultRun; }): string | null {
  try {
    return run("git", ["rev-parse", "--absolute-git-dir"], { cwd: worktreePath }).trim();
  } catch {
    return null;
  }
}

/**
 * The newest mtime of the three files that move with git activity. A file that does not exist (no reflog yet) is not an error:
 * only all three missing is unknown, which reads as `null`.
 *
 * @param gitDir the worktree's private git directory
 */
function newestGitMtime(gitDir: string): number | null {
  const mtimes = ["index", "HEAD", join("logs", "HEAD")].map((f) => mtimeOf(join(gitDir, f))).filter((m): m is number => m !== null);
  return mtimes.length === 0 ? null : Math.max(...mtimes);
}

function mtimeOf(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return null;
  }
}
