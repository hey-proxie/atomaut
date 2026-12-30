/**
 * The cap on live worktrees: how many there are, and the refusal at the cap.
 */

import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import { WORKTREE_CAP } from "../../claim-runners-and-vocabulary.ts";

/**
 * The live worktree count of the checkout `run` is in, the main one included: one `worktree` line per entry of `git worktree list --porcelain`. A listing git cannot give throws, since a count that cannot be read is not a count under the cap.
 * @param run the function that runs commands
 */
export function liveWorktreeCount(run: typeof defaultRun): number {
  return listingToCount(run).split("\n").filter((line) => line.startsWith("worktree ")).length;
}

function listingToCount(run: typeof defaultRun): string {
  try {
    return String(run("git", ["worktree", "list", "--porcelain"]));
  } catch (error) {
    throw new Error(`row-claim: could not count the live worktrees -- refusing to create one on a guess. ${(error as Error).message}`, { cause: error });
  }
}

/**
 * The refusal at the cap, before any write. It names the count and the prune, since a claim creates a worktree and only the prune brings the count down.
 * @param live the live worktree count
 */
export function worktreeCapReason(live: number): string {
  return `this checkout holds ${live} live worktrees, at or over the cap of ${WORKTREE_CAP} (agent-org#1036). Refusing before any write: `
    + "a claim creates a worktree, and the count falls only when the prune removes some. Run the prune "
    + "(`pnpm run worktrees:prune -- --apply`, the form the hourly unit runs), then claim again.";
}
