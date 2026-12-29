/** The files a run's worktree still has unmerged (HEY-595): what a release leaves it holding. */
import { statusPaths } from "../../lib/git/status-paths.ts";
import { firstDiffBase } from "../pool-start/pool-overlap.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { BranchRead } from "./read.types.ts";

/** One line of `git diff --raw -z` or `git log --raw -z`: the new blob of a path, all zeros for a deletion. */
const RAW_CHANGE = /:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [A-Z]\d*\0([^\0]+)/g;

const rawChanges = (output: string): [string, string][] => output.matchAll(RAW_CHANGE).map(([, blob, path]): [string, string] => [path, blob]).toArray();

/**
 * The files of `worktree` that are not merged, each once: those changed and not committed or new, and those `HEAD` or a local or `origin` branch named after `branch` changes beyond the default branch, unless the default
 * branch has held that exact version of the file since they parted, so that a squash merge counts as merged however the file changed afterwards. THROWS when git cannot say, or there is no default branch to compare with.
 * @param git the git runner
 * @param worktree the folder of the worktree
 * @param branch the ticket's branch, whose step branches carry its name
 */
export async function unmergedFiles(git: Git, worktree: string, branch: string): Promise<string[]> {
  const base = await firstDiffBase(git, worktree);
  if (base === undefined) throw new Error("the worktree has no default branch to compare with");
  const uncommitted = statusPaths(await git(worktree, ["status", "--porcelain=v1", "--no-renames", "-uall", "-z"]));
  const named = await git(worktree, ["for-each-ref", "--format=%(objectname)", `refs/heads/${branch}*`, `refs/remotes/origin/${branch}*`]);
  const files = new Set(uncommitted);
  const head = await git(worktree, ["rev-parse", "HEAD"]);
  const refs = new Set([head, ...named.split("\n")].map((line) => line.trim()).filter((line) => line !== ""));
  for (const ref of refs) await addUnmerged(files, { git, worktree, base, ref });
  return [...files];
}

/** Add to `files` those `ref` of `worktree` changes since it left `base`, read with `git`, whose version there `base` never held since. */
async function addUnmerged(files: Set<string>, { git, worktree, base, ref }: BranchRead): Promise<void> {
  const fork = await git(worktree, ["merge-base", base, ref]);
  const since = fork.trim();
  const changed = rawChanges(await git(worktree, ["diff", "--raw", "-z", "--no-abbrev", "--no-renames", since, ref]));
  if (changed.length === 0) return;
  const log = await git(worktree, ["log", "--first-parent", "--diff-merges=first-parent", "--raw", "-z", "--no-abbrev", "--no-renames", "--format=", `${since}..${base}`]);
  const held = new Set(rawChanges(log).map(([path, blob]) => `${blob} ${path}`));
  for (const [path, blob] of changed) if (!held.has(`${blob} ${path}`)) files.add(path);
}
