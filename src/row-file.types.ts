import type { loadLanes } from "./ownership/lane-ownership.ts";
import type { fetchLabels as fetchIssueLabels } from "./row-claim.ts";
import type { defaultRun } from "./row-file/issue-body-and-region-checks.ts";
import type { fetchIssueBoardStatus } from "./row-file/title-kind-and-label-refusals.ts";
import type { ensureLabelsOn, moveTrackerStatus } from "./row-file/roadmap-and-milestone-checks.ts";

/** The seams that replace the real GitHub and lane reads and writes of the board path, each defaulting to the real one. */
export type BoardRowDependencies = {
  run?: typeof defaultRun; fetchBoardStatus?: typeof fetchIssueBoardStatus;
  fetchLabels?: typeof fetchIssueLabels; moveStatus?: typeof moveTrackerStatus;
  ensureLabels?: typeof ensureLabelsOn; loadLanesConfig?: typeof loadLanes;
};
