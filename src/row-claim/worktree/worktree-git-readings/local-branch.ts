/**
 * What a local branch of the claim's name holds: its tip, whether `origin/main` has it, and which worktree stands on it.
 */

import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import { exitStatusOf } from "./git-refs.ts";
import type { HolderListing, Holding, LocalBranchReading, MergeReading } from "./local-branch.types.ts";

/**
 * What a local branch of the claim's name holds, so that a leftover holding nothing is not a collision. A multi-slice row leaves its first slice's branch behind after its pull request merges, and the next claim for the row derives the same name.
 * The test is the loss the refusal guards against: the tip must be an ancestor of `origin/main`, so recreating the name loses no commit, and no worktree may hold the branch. Any reading that is not free refuses, and one git cannot answer is never free.
 * `origin/main` is the ref as this clone last fetched it, so a stale one refuses a branch that is in fact merged and never frees one that is not.
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function localBranchReading(branch: string, run: typeof defaultRun): LocalBranchReading {
  const tip = localBranchTip(branch, run);
  if (tip === null) return { exists: false };
  const holder = worktreeHolding(branch, run);
  const merged = mergedIntoMain(branch, run);
  const standing = merged.merged ? "merged into origin/main" : merged.why;
  if (holder.held) return { exists: true, free: false, held: true, why: `${standing}, and held by the worktree ${holder.path ?? holder.why}` };
  if (!merged.merged) return { exists: true, free: false, held: false, why: standing };
  return { exists: true, free: true, tip };
}

/**
 * The tip of `refs/heads/<branch>`, or `null` when there is no such branch. Any other failure throws: creating a branch on a guess is how the incident started.
 * @param branch the local branch
 * @param run the function that runs commands
 * @returns the tip commit, or `null`
 */
export function localBranchTip(branch: string, run: typeof defaultRun): string | null {
  try {
    return String(run("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).trim();
  } catch (error) {
    if (exitStatusOf(error) === 1) return null;
    throw new Error(`row-claim: could not ask git whether branch ${branch} locally exists -- refusing to create it on a guess. `
      + `${(error as Error).message}`, { cause: error });
  }
}

/**
 * Is the tip of the local `branch` an ancestor of `origin/main`? A "no" counts the commits it is ahead by; a git failure is its own answer, never a yes.
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function mergedIntoMain(branch: string, run: typeof defaultRun): MergeReading {
  return ancestorReading(branch, run) ?? aheadReading(branch, run);
}

function ancestorReading(branch: string, run: typeof defaultRun): MergeReading | null {
  try {
    run("git", ["merge-base", "--is-ancestor", `refs/heads/${branch}`, "origin/main"]);
    return { merged: true };
  } catch (error) {
    if (exitStatusOf(error) === 1) return null;
    return { merged: false, why: `NOT known to be merged into origin/main (git could not say: ${(error as Error).message.split("\n", 1)[0]})` };
  }
}

function aheadReading(branch: string, run: typeof defaultRun): MergeReading {
  try {
    const ahead = String(run("git", ["rev-list", "--count", `origin/main..refs/heads/${branch}`])).trim();
    return { merged: false, why: `NOT merged into origin/main, ${ahead} commit(s) ahead` };
  } catch {
    return { merged: false, why: "NOT merged into origin/main (the commits ahead could not be counted)" };
  }
}

/**
 * The worktree whose HEAD is `refs/heads/<branch>` (`git worktree list --porcelain`, the main one included). A listing git cannot give is `held` with no path, never "not held".
 * @param branch the local branch
 * @param run the function that runs commands
 */
export function worktreeHolding(branch: string, run: typeof defaultRun): Holding {
  const listed = holderListing(run);
  if ("why" in listed) return { held: true, why: listed.why };
  return holderIn(listed.listing, branch);
}

function holderListing(run: typeof defaultRun): HolderListing {
  try {
    return { listing: String(run("git", ["worktree", "list", "--porcelain"])) };
  } catch (error) {
    return { why: `(git could not list the worktrees: ${(error as Error).message.split("\n", 1)[0]})` };
  }
}

function holderIn(listing: string, branch: string): Holding {
  for (const entry of listing.split(/\n\n+/)) {
    const lines = entry.split("\n");
    if (lines.includes(`branch refs/heads/${branch}`)) return holderOf(lines);
  }
  return { held: false };
}

function holderOf(lines: string[]): Holding {
  const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
  return { held: true, path, why: "(a worktree)" };
}
