import type { adopterRowKind } from "../work-gate/org-health/milestone-clock-rows.ts";
import type { defaultRun } from "./issue-body-and-region-checks.ts";
import type { Tracker } from "./issue-body-and-region-checks.types.ts";
import type { RoadmapField } from "./roadmap-value-reading.types.ts";

/** The declaration `primaryMilestoneRefusal` reads: the trackers (which one has milestones) and the `code` and `dora` lists `adopterRowKind` judges a Region by. */
export type AdopterDeclaration = Parameters<typeof adopterRowKind>[1] & { tracker: Tracker[]; };

/** What the read-back expects of the release pair: the milestone, the out-of-release label and the kind label. */
export type ReleaseExpectation = { milestone: string | null; releaseLabel: string | null; kindLabel: string | null; };

/** The options of `openMilestones`: the runner, and the repository whose milestones are read (the home one by default). */
export type OpenMilestonesOptions = { run?: typeof defaultRun; repo?: string; };

/** One `--label` in argv: where it starts, how many argv entries it spans, and the label names it gives. */
export type LabelOccurrence = { start: number; span: 1 | 2; values: string[]; };

/** The board label a filing gets, and the Project Status option of the same name. */
export type FilingBoarding = { label: string; status: "Backlog" | "Ready"; };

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

/** A parent row a filing is filed under: its repository and number. */
export type ParentRef = { repo: string; number: number };

/** What a filing owes the board's Roadmap value: a refusal, or the value to set (`null` when none is owed) and a warning. */
export type RoadmapPlan = { refusal: string } | { set: { field: RoadmapField; option: { id: string; name: string } } | null; warning: string | null };
