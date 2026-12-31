import type { loadLanes } from "../ownership/lane-ownership.ts";
import type { fetchLabels } from "../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { defaultRun } from "./issue-body-and-region-checks/command-run.ts";
import type { ensureLabelsOn, moveTrackerStatus } from "./roadmap-and-milestone-checks/board-writes.ts";
import type { fetchIssueBoardStatus } from "./title-kind-and-label-refusals/filing-read-back.ts";

/** The seams that replace the real GitHub and lane reads and writes of the board path, each defaulting to the real one. */
export type BoardRowDependencies = {
  run?: typeof defaultRun; fetchBoardStatus?: typeof fetchIssueBoardStatus;
  fetchLabels?: typeof fetchLabels; moveStatus?: typeof moveTrackerStatus;
  ensureLabels?: typeof ensureLabelsOn; loadLanesConfig?: typeof loadLanes;
};
