import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";

/** The filed row as a fresh read-back sees it. */
export type FilingReadBack = {
  labels: string[]; body: string | null; boardStatus: string | null;
  milestone: string | null;
};

/** What a filing was meant to write, which the read-back is checked against. */
export type FilingExpectation = {
  session: string | null; label: string; status: string; laneLabels: string[];
  milestone: string | null; releaseLabel?: string; kindLabel?: string; projectNumber?: number;
};

/** The options of `fetchIssueBoardStatus`: the runner, and the tracker whose board is read (the home one by default). */
export type FetchBoardStatusOptions = { run?: typeof defaultRun; tracker?: Tracker; };
