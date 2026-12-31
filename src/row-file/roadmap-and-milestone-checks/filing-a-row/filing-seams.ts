/**
 * The reads and writes a filing is made with, each defaulted to its real one.
 */
import { loadLanes } from "../../../ownership/lane-ownership.ts";
import { rows } from "../../../plugins/rows.ts";
import { homeProjectDeclaration } from "../../../project/project-config.ts";
import { fetchLabels as fetchIssueLabels } from "../../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import { defaultRun } from "../../issue-body-and-region-checks/command-run.ts";
import { roadmapFieldOf, roadmapItemsOf } from "../../roadmap-value-reading.ts";
import { fetchIssueBoardStatus } from "../../title-kind-and-label-refusals/filing-read-back.ts";
import { openMilestones } from "../../title-kind-and-label-refusals/release-declaration.ts";
import { ensureLabelsOn, moveTrackerStatus } from "../board-writes.ts";
import type { CreateIssueSeams } from "../filing-a-row.types.ts";
import { primaryMilestoneTitles } from "../filing-refusals.ts";

/** The longest the filing waits for the `gh issue create`: it had no bound before it moved, and the code host's own 30 s cut would report "nothing was filed" for a create GitHub then applied, so the row would be filed twice. */
const FILE_ROW_CALL_MS = 600_000;

/**
 * The seams `createIssueForRow` takes, each defaulted to its real one: a test replaces any of them, and nothing else reads them. The defaults are one spread, not a default per property, because each default is its own branch for the complexity gate.
 * @param dependencies the seams a test replaces, merged over the real ones
 */
export function filingSeamsOf(dependencies: CreateIssueSeams) {
  return {
    spawnGh: spawnGhIssueCreate, run: defaultRun, fetchBoardStatus: fetchIssueBoardStatus,
    fetchLabels: fetchIssueLabels, moveStatus: moveTrackerStatus, ensureLabels: ensureLabelsOn,
    loadLanesConfig: loadLanes, milestones: openMilestones, primaryMilestones: primaryMilestoneTitles, declaration: homeProjectDeclaration(),
    roadmapItems: roadmapItemsOf, roadmapField: roadmapFieldOf, ...dependencies,
  };
}

/**
 * Every argument, unchanged, straight to the real `gh issue create`. Its stdout is captured rather than inherited, because the filing reads the created issue's URL to board and verify it.
 * @param argv the create call's arguments, unchanged
 * @returns gh's own stdout, trimmed
 */
function spawnGhIssueCreate(argv: string[]): string {
  const code = rows();
  return code.fileRowFromArguments({ argv, run: code.ownRunWithin(FILE_ROW_CALL_MS) });
}
