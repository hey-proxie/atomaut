/**
 * The options one run of the janitor takes, and the budgets and windows it is held to: how long a path stays in use, how many removals and reads it may make, and how long it may take.
 */
/** Imports are relative rather than `@a11ign/...` specifiers, because files in this package run before `pnpm install`, where a package specifier dies. */
import type { defaultRun } from "./open-pull-requests.ts";
import type { PathStatus } from "./entry-age-and-owner.ts";
import type { Family } from "./family-names.ts";
import type { claimRefusal, recordRemoval } from "../worktree/worktree-removal.ts";

/**
 * How long after its newest write a path stops counting as somebody's current work.
 *
 * TWENTY-FOUR HOURS, AND THE WINDOW IS DOING REAL WORK HERE rather than being a formality. `prune-
 * worktrees.mjs` can afford ten minutes because `heldByOwner` carries the fact its window cannot; this
 * file has no such second signal for a LIVE SESSION THAT HAPPENS TO HOLD NO SUBPROCESS AND NO OPEN
 * HANDLE. Measured 2026-09-23: of eight live workspaces, only three had a subprocess whose environment
 * named their current uuid, and only one of the remaining current scratchpads was held open by anything.
 * An org session is idle between wakes by design (#2020's finding, one layer out), so the window has to
 * span a wake gap or it calls a waiting session cold.
 *
 * NAMED FAILURE MODE: a session woken less often than this, that writes nothing to its scratchpad and
 * spawns nothing for a whole day, is invisible to all four authorities and could be pruned. Twenty-four
 * hours is three times the 7-9h coldness measured on the six live processes, which is the margin bought.
 *
 * WHAT MOVING IT COSTS, measured on the host population the same day, so the next reader can price a
 * change rather than argue it: older than 24h is 698 scratchpads / 6,449 MB of the 1,009 / 6,931 MB
 * present; older than 48h is 439 / 2,181 MB. The two largest dead scratchpads (3.5G and 1.1G together)
 * sit between those two marks, so DOUBLING THE WINDOW GIVES UP TWO THIRDS OF THE SPACE. That is the
 * trade, and it is why widening is a decision rather than a tidy-up.
 */
export const MS_PER_HOUR = 60 * 60 * 1000;

export const ACTIVITY_WINDOW_MS = 24 * MS_PER_HOUR;

/**
 * THE BUDGET OF ONE RUN, counted in filesystem removals (a file, or a directory once it is empty). Three hundred is "a few hundred"
 * (chairman, 2026-10-06): small enough that one run cannot hold a directory's dentry lock for the 26 s the lockup began with, and
 * large enough that a one-minute timer clears ~430k entries a day. A tree that does not fit in what is left of the budget is
 * stopped at a leaf and finished by the next run.
 */
export const MAX_REMOVALS_PER_RUN = 300;

/** The pause after EACH removal, so the kernel's dentry work is spread over the run instead of arriving as one burst. */
export const PAUSE_BETWEEN_REMOVALS_MS = 20;

/** The most paths one run will look at, so a `/tmp` of young fixtures costs a bounded number of `stat` calls, not 120,000. */
export const MAX_EXAMINED_PER_RUN = 10 * MAX_REMOVALS_PER_RUN;

/** The most wall-clock time one run spends walking and removing before it stops and leaves the rest to the next: the unit's `TimeoutStartSec` is 50 s, and a run killed mid-way is a state the next run must finish. */
export const MAX_RUN_MS = 30_000;

/** How long a fixture directory must have been untouched. One hour: a test run is minutes, and the HELD check covers a slow one. */
export const FIXTURE_WINDOW_MS = MS_PER_HOUR;

/** How many removals a run has left: each removal, and each path a dry run lists, spends one. */
export class RemovalBudget {
  #left: number;

  constructor(left: number) {
    this.#left = left;
  }

  /** Whether nothing is left to spend. */
  isSpent(): boolean {
    return this.#left <= 0;
  }

  /** Spends one removal. */
  spend(): void {
    this.#left -= 1;
  }
}

export type PruneDeps = {
    dryRun?: boolean; now?: number; windowMs?: number; fixtureWindowMs?: number; env?: NodeJS.ProcessEnv;
    run?: typeof defaultRun; procRoot?: string; remove?: (path: string) => void | boolean;
    claim?: typeof claimRefusal; record?: typeof recordRemoval; pause?: (ms: number) => void;
    maxRemovals?: number; maxExamined?: number; maxMs?: number; families?: Family["family"][]; uid?: number; owner?: (path: string) => PathStatus;
};
