import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";

/** The options of `moveTrackerStatus`: the `gh` call, and the tracker whose board the move happens on (the home one by default). */
export interface MoveStatusOptions {
  run?: typeof defaultRun;
  tracker?: Tracker;
}

/** A Status move on one tracker's board: the row, the Status it moves to, and the `gh` call. */
export interface StatusMove {
  issueNumber: number;
  statusName: string;
  run: typeof defaultRun;
}

/** The options of `ensureLabelsOn`: the `gh` call, and the repository the labels are ensured in (the home one by default). */
export interface EnsureLabelsOptions {
  run?: typeof defaultRun;
  repo?: string;
}
