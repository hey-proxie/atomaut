import type { Tracker } from "../../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../../issue-body-and-region-checks/command-run.ts";
import type { roadmapItemsOf } from "../../roadmap-value-reading.ts";
import type { ensureLabelsOn } from "../board-writes.ts";
import type { TrackerDeclaration } from "../index.types.ts";
import type { RoadmapSet } from "../roadmap-value.types.ts";

/** The arguments `ensureReleaseLabel` is given: the create call's arguments, its tracker, the declaration and the seams. */
export type ReleaseLabelArguments = {
  filedArgv: string[]; tracker: Tracker; declaration: TrackerDeclaration; run: typeof defaultRun; ensureLabels: typeof ensureLabelsOn;
};

/** The arguments `setRoadmapOrExplain` is given: the filed row, its tracker and Roadmap value, and the reads the set makes. */
export type RoadmapSetArguments = {
  issueNumber: number; tracker: Tracker; set: RoadmapSet | null; run: typeof defaultRun; roadmapItems: typeof roadmapItemsOf;
};

/** The row `gh issue create` made: its number and URL. */
export type CreatedIssue = { issueNumber: number; url: string; };

/** An error from `gh` that may carry the exit status it failed with. */
export type FailedCreate = { status?: number; };
