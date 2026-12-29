import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";

/** What the read-back expects of the release pair: the milestone, the out-of-release label and the kind label. */
export type ReleaseExpectation = { milestone: string | null; releaseLabel: string | null; kindLabel: string | null; };

/** The options of `openMilestones`: the runner, and the repository whose milestones are read (the home one by default). */
export type OpenMilestonesOptions = { run?: typeof defaultRun; repo?: string; };
