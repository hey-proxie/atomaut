/** The work the worktrees of a run hold: what `retry` reads before it closes a finished planning run's workspace (HEY-499). */
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { statusPaths } from "../../lib/git/status-paths.ts";
import { DEFAULT_BRANCH_REFS } from "../generated-files/read.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { HeldWork } from "./held-work.types.ts";

/** The most file names one worktree's words list. */
const NAMED_FILES = 5;

/**
 * What each worktree of `repositories` under `folder` holds: commits its default branch lacks, and uncommitted or untracked files. Nothing for a clean one. A worktree `git` cannot read counts as holding work.
 * @param git runs git
 * @param folder the run's folder
 * @param repositories the worktrees' folder names
 */
export async function heldWorkIn(git: Git, folder: string, repositories: readonly string[]): Promise<HeldWork[]> {
  const read = await Promise.all(repositories.map(async (repository) => {
    const holds = await holdsIn(git, join(folder, repository));
    return holds === null ? [] : [{ repository, holds }];
  }));
  return read.flat();
}

/** The words for what `worktree` holds as `git` reads it, or null when it holds nothing. */
async function holdsIn(git: Git, worktree: string): Promise<string | null> {
  const read = await attemptAsync(async () => {
    const files = statusPaths(await git(worktree, ["status", "--porcelain=v1", "-uall", "-z"]));
    return wordsOf(await commitsIn(git, worktree), files);
  });
  return read.ok ? read.value : `git cannot read it: ${String((read.error as Error)?.message ?? read.error).split("\n", 1)[0]}`;
}

/** The commits the HEAD of `worktree` has beyond the first default branch ref `git` finds in it. THROWS when it has none of them, since no commit can then be ruled out. */
async function commitsIn(git: Git, worktree: string): Promise<number> {
  const base = await defaultBranchRef(git, worktree);
  const counted = await git(worktree, ["rev-list", "--count", `${base}..HEAD`]);
  return Number(counted.trim());
}

/** The first of {@link DEFAULT_BRANCH_REFS} that `git` finds in `worktree`. THROWS when it finds none. */
async function defaultBranchRef(git: Git, worktree: string): Promise<string> {
  for (const base of DEFAULT_BRANCH_REFS) {
    const known = await attemptAsync(() => git(worktree, ["rev-parse", "--verify", "--quiet", base]));
    if (known.ok) return base;
  }
  throw new Error(`it has none of ${DEFAULT_BRANCH_REFS.join(", ")}`);
}

/** The words for `commits` commits and the changed `files`, as in `holds 1 commit and 2 changed files: a.ts, b.ts`, or null for neither. PURE. */
function wordsOf(commits: number, files: readonly string[]): string | null {
  const counted = [...(commits > 0 ? [plural(commits, "commit")] : []), ...(files.length > 0 ? [plural(files.length, "changed file")] : [])];
  if (counted.length === 0) return null;
  const rest = files.length - NAMED_FILES;
  const named = files.length === 0 ? "" : `: ${files.slice(0, NAMED_FILES).join(", ")}${rest > 0 ? `, and ${rest} more` : ""}`;
  return `holds ${counted.join(" and ")}${named}`;
}

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;
