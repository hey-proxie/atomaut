import type { loadLanes } from "../../ownership/lane-ownership.ts";
import type { fetchLabels as fetchIssueLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { roadmapFieldOf, roadmapItemsOf } from "../roadmap-value-reading.ts";
import type { rowTracker } from "../row-tracker.ts";
import type { fetchIssueBoardStatus } from "../title-kind-and-label-refusals/filing-read-back.ts";
import type { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";
import type { TrackerDeclaration } from "./index.types.ts";

/** The seams `createIssueForRow` is given: each one not given is the real one. */
export type CreateIssueSeams = {
  spawnGh?: (argv: string[]) => string; run?: typeof defaultRun;
  fetchBoardStatus?: typeof fetchIssueBoardStatus; fetchLabels?: typeof fetchIssueLabels;
  moveStatus?: typeof moveTrackerStatus; ensureLabels?: typeof ensureLabelsOn;
  loadLanesConfig?: typeof loadLanes; declaration?: Parameters<typeof rowTracker>[1] & TrackerDeclaration;
  roadmapItems?: typeof roadmapItemsOf; roadmapField?: typeof roadmapFieldOf;
};
