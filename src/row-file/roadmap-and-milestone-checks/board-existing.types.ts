import type { loadLanes } from "../../ownership/lane-ownership.ts";
import type { fetchLabels as fetchIssueLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { fetchIssueBoardStatus } from "../title-kind-and-label-refusals/filing-read-back.ts";
import type { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";

/** The seams of boarding an existing row: the `gh` call, the board and label reads, the writes, and the lanes file. */
export type BoardExistingSeams = {
  run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
  fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
  ensureLabels: typeof ensureLabelsOn; loadLanesConfig: typeof loadLanes;
};

/** The boarding an existing row gets: its Project Status and label, and the lane label it is boarded with. */
export type BoardingChoice = { boarding: { label: string; status: string; }; laneLabel: string; };

/** The lane `--lane=` names, as its label, or the refusal that names why it is not one. */
export type LaneChoice = { label: string; } | { refusal: string; };
