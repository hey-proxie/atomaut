// @ts-check
/**
 * The board-signals sweep (A11-533): each tracker refresh asks every source of the board's signals to write its list. Each source is its own file and fills its own stub: the tracker's issue limit (A11-535) workflows
 * that never start (A11-534), open pull requests no ticket holds that a review or a red check has blocked (A11-542), any run or pull request with no new event for longer than its stall timeout (A11-552), a target a project's reading misses two periods running (A11-548), a queued run held because its repository moved (HEY-138), after the board has moved on the ones it cannot push for (`away-moves`, HEY-392), a fleet box off the network or off the build too long (`fleet-boxes`, HEY-209), a pull request whose head could not be checked out for its reviewer too long (`review-checkouts`, HEY-262), and one whose reviewer could give no verdict and that no worker is mending (`review-blocks`, HEY-275), the board's own load past a limit (`board-load`, HEY-274), an auto-update that no longer runs or checks (`auto-update-watch`, HEY-280), the alerts firing in the optional monitoring stack (`failure-alerts`, HEY-289), a release workflow that failed on a default branch (`release-runs`, HEY-303), a scheduled workflow that failed on one (`scheduled-runs`, HEY-342), a decision or feedback round dropped because its pull request merged (`dropped-rounds`, HEY-305), a reviewer that is on and not in the pool (`reviewer-missing`, HEY-66), a container of the monitoring store that restarted or was killed for memory (`store-restarts`, HEY-511), a project's dashboard the store host could not install (`dashboard-files`, HEY-534), and a finished run's pull request that is green, or whose check list cannot be read whole, and still has no reviewer (`unreviewed-greens`, HEY-329). Two passes that write no signal of their own kind run here too, since this runs once for each tracker refresh, after its reads: a merged pull request recorded in its run's log and `outcome.json` (`pull-merges`, HEY-171), and a ticket queued by itself once its last blocker is done, with `unblocked-idle` for one that is not (`unblocked`, HEY-171). The sources run one after the other, so no two write `board-signals.json` at once. A source that fails is logged, and never stops the next.
 */
import { syncAutoUpdate } from "../auto-update-watch/sweep.ts";
import { syncBoardLoad } from "../board-load/sweep.ts";
import { syncDashboardFiles } from "../dashboard-files/sweep.ts";
import { syncDroppedRounds } from "../dropped-rounds/sweep.ts";
import { errorLine } from "../failure-alerts/error-line.ts";
import { syncFailureAlerts } from "../failure-alerts/sweep.ts";
import { syncFleetBoxes } from "../fleet-boxes/sweep.ts";
import { syncGithubAllowances } from "../github-allowances/sweep.ts";
import { untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { syncApprovalCoverage } from "../pool-reviewers/pool-approval-coverage/stale-approval-signals.ts";
import { syncPullMerges } from "../pull-merges/sweep.ts";
import { syncReadings } from "../readings/sweep.ts";
import { syncReleaseRuns } from "../release-runs/sweep.ts";
import { syncAwayMoves } from "../repo-holds/away-moves.ts";
import { syncRepositoryMoves } from "../repo-holds/moved-signals.ts";
import { releaseSettledHolds } from "../repo-holds/push-hold.ts";
import { syncReviewBlocks } from "../review-blocks/sweep.ts";
import { syncReviewCheckouts } from "../review-checkouts/sweep.ts";
import { syncReviewerMissing } from "../reviewer-missing/sweep.ts";
import { syncScheduledRuns } from "../scheduled-runs/sweep.ts";
import { syncStalls } from "../stalls/sweep.ts";
import { syncStoreRestarts } from "../store-restarts/sweep.ts";
import { syncSuiteSlotWaits } from "../suite-slot-waits/sweep.ts";
import { syncTicketlessPulls } from "../ticketless-pulls/sweep.ts";
import { syncTrackerUpkeep } from "../tracker-upkeep/sweep.ts";
import { syncUnblocked } from "../unblocked/sweep.ts";
import { syncUnreviewedGreens } from "../unreviewed-greens/sweep.ts";
import { syncWorkflowStartups } from "../workflow-startups/sweep.ts";
import type { BoardSignalSourceRun } from "./sweep.types.ts";

/** The sources, in the order they run: the stalls last, since it is the catch-all and leaves out what the sources before it already name (A11-552). */
export const SOURCES: readonly BoardSignalSourceRun[] = [
  { name: "tracker upkeep", sync: syncTrackerUpkeep },
  { name: "workflow startups", sync: syncWorkflowStartups },
  { name: "ticketless pulls", sync: syncTicketlessPulls },
  { name: "approval coverage", sync: syncApprovalCoverage },
  { name: "readings", sync: syncReadings },
  { name: "away moves", sync: (context) => syncAwayMoves(context) },
  { name: "repo moves", sync: (context) => syncRepositoryMoves(context) },
  { name: "pull merges", sync: syncPullMerges },
  { name: "repo holds", sync: async (context) => releaseSettledHolds(context) },
  { name: "unblocked", sync: syncUnblocked },
  { name: "fleet boxes", sync: (context) => syncFleetBoxes(context) },
  { name: "suite slots", sync: async (context) => syncSuiteSlotWaits(context) },
  { name: "review checkouts", sync: async (context) => syncReviewCheckouts(context) },
  { name: "review blocks", sync: async (context) => syncReviewBlocks(context) },
  { name: "board load", sync: async (context) => syncBoardLoad(context) },
  { name: "auto-update", sync: syncAutoUpdate },
  { name: "failure alerts", sync: syncFailureAlerts },
  { name: "dropped rounds", sync: async (context) => syncDroppedRounds(context) },
  { name: "reviewer missing", sync: (context) => syncReviewerMissing(context) },
  { name: "store restarts", sync: (context) => syncStoreRestarts(context) },
  { name: "dashboard files", sync: (context) => syncDashboardFiles(context) },
  { name: "github allowances", sync: (context) => syncGithubAllowances(context) },
  { name: "unreviewed greens", sync: syncUnreviewedGreens },
  { name: "scheduled runs", sync: (context) => syncScheduledRuns(context) },
  { name: "release runs", sync: (context) => syncReleaseRuns(context) },
  { name: "stalls", sync: syncStalls },
];

/**
 * Run each of `sources` for `context`'s board in turn, the next only once the one before has ended, so their writes of the one file never overlap; log each that failed by name. A failed source is tried again at the next refresh.
 */
export async function syncBoardSignals(context: PoolContext, sources: readonly BoardSignalSourceRun[] = SOURCES): Promise<void> {
  for (const { name, sync } of untilStop(sources)) {
    const [result] = await Promise.allSettled([sync(context)]);
    if (result.status === "rejected") log(errorLine(`board signals: ${name} failed: ${messageOf(result.reason)}`, { code: "signal-source-failed" }));
  }
}
