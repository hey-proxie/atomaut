import type { loadLanes } from "../../ownership/lane-ownership.ts";
import type { fetchLabels as fetchIssueLabels } from "../../row-claim-program.ts";
import type { rowTracker } from "../../row-tracker.ts";
import type { BlastVerdict } from "../../trunk/blast-radius.types.ts";
import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { roadmapFieldOf, roadmapItemsOf } from "../roadmap-value-reading.ts";
import type { fetchIssueBoardStatus } from "../title-kind-and-label-refusals/filing-read-back.ts";
import type { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";
import type { TrackerDeclaration } from "./index.types.ts";
import type { RoadmapSet } from "./roadmap-value.types.ts";

/** The seams `createIssue` is given: each one not given is the real one. */
export type CreateIssueSeams = {
  spawnGh?: (argv: string[]) => string; run?: typeof defaultRun;
  fetchBoardStatus?: typeof fetchIssueBoardStatus; fetchLabels?: typeof fetchIssueLabels;
  moveStatus?: typeof moveTrackerStatus; ensureLabels?: typeof ensureLabelsOn;
  loadLanesConfig?: typeof loadLanes; declaration?: Parameters<typeof rowTracker>[1] & TrackerDeclaration;
  roadmapItems?: typeof roadmapItemsOf; roadmapField?: typeof roadmapFieldOf;
};

/** The facts a filing is made from once its tracker is chosen: the body, the session and the tracker. */
export type FilingFacts = { body: string; session: string; tracker: Tracker; };

/** The body and session a filing is checked with, or the refusal that stops it. */
export type CheckedFiling = { refusal: string; } | { body: string; session: string; };

/** The tracker a row is filed in, with the note to print when its Region could not be read, or the refusal. */
export type TrackerChoice = { tracker: Tracker; note: string | null; } | { refusal: string; };

/** The outcome of the checks before the lanes: the refusal, or the blast radius verdict that passed. */
export type BlastCheck = { refusal: string; } | { blast: BlastVerdict; };

/** The facts of a planned row that the lanes and the blast radius were judged for. */
export type PlanParts = FilingFacts & { blast: BlastVerdict; laneLabels: string[]; };

/** A filing's facts with its lane labels, from which the create call's arguments are made. */
export type LabelledFiling = FilingFacts & { laneLabels: string[]; };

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
