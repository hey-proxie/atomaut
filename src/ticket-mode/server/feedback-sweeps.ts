/**
 * The cadences of the board's timers (A11-106, A11-306) and the sweeps `serve` schedules on them: each sweep, the line its failure is said as, and the interval it runs on.
 */
import { CLONE_INSTALL_MS } from "../clone-install/sweep.ts";
import { REVIEW_LOOK_MS } from "../held-pulls/review-look.ts";
import { isBoardStopping } from "../pool/board-stop.ts";
import { log } from "../pool/pool-state.ts";
import type { BoardSweeps, EverySchedule, FeedbackPool, FeedbackSweep, LedgerSweepsGiven, Settled, StalledReviewersGiven, SweepRun, TurnRun } from "./feedback-sweeps.types.ts";

/** How often the tracker is asked whether finished runs' tickets are done. A merge is not urgent news, and every read is a Linear request. */
export const TRACKER_MS = 120_000;
/** How often the open pull requests of runs Ready to merge are read for new feedback. Each is one GitHub request per pull request. */
export const FEEDBACK_MS = 180_000;
/**
 * How often the open pull requests are looked at for a head whose checks have gone green and that has no review (A11-306). The first review starts at the first look that reads the head's checks green, so this is the longest
 * the board leaves a green head unreviewed: well inside the 2 minutes it is to start within (`REVIEW_START_LIMIT_MS`), where the feedback cadence above left up to 3 minutes. `ATOMAUT_REVIEW_START_MS` shortens it for the load script, as `ATOMAUT_FEEDBACK_MS` does the rest.
 */
export const REVIEW_START_MS = 60_000;

/**
 * How often each started reviewer's pane is read, for a stall (HEY-260) and for a turn that ended with no verdict posted (HEY-443). The first attempt at that verdict comes within a minute of the end at this cadence (HEY-550): within 45 s, and within 60 s where a frozen working row is left on the pane.
 * `ATOMAUT_STALL_LOOK_MS` shortens it, as `ATOMAUT_FEEDBACK_MS` does the rest.
 */
export const STALL_LOOK_MS = 15_000;

/**
 * The sweeps the server runs on the feedback cadence, each on its own timer (A11-106): one that throws is said, and the others still run on theirs.
 * The release sweep is its own, since `watchFeedback` returns early when no run is watched, and a merged run is no longer watched.
 * Retargeting and reviewing new heads do not wait for a watched run. A missing clone is cloned, so a plan or a worker that names its repository finds it.
 * The green heads' review sweep runs on its own minute, since the wait between a green head and its review is the reviewer's start waiting for a sweep.
 * A sweep is not started over itself, since it waits on the code host's reads and can still be running at its next turn.
 * `every` is what schedules a sweep, which `serve` passes `setInterval` for, so a test sees each sweep and its interval without a timer.
 *
 * @param pool the pool whose sweeps run
 * @param every schedules a sweep at its interval, in ms
 * @param board the board's own sweeps, each absent when its feature is off
 * @param board.dependencyUpdates turns the Dependabot pull requests into tickets
 * @param board.unroutedWaits reads the waits on a person that no escalation item names
 * @param board.idleBlockers completes or queues the tickets that hold queued runs back
 * @param board.idleFill fills the idle slots from the ready backlog
 * @param board.retro writes the daily lessons
 * @param board.operator runs the operator's sweep
 * @param board.triage judges the held findings, and records what it would do
 * @param board.ciLedger writes the CI ledger
 * @param board.history cuts the history the ledger has not counted
 * @param board.cloneInstall refreshes the clones' installs
 */
export function startFeedbackSweeps(pool: FeedbackPool, every: EverySchedule, board: BoardSweeps = {}): void {
  for (const { sweep, failure, ms = FEEDBACK_MS } of [...poolSweeps(pool), ...boardSweeps(board)]) {
    every(runOnTurn(sweep, failure), ms);
  }
}

function poolSweeps(pool: FeedbackPool): FeedbackSweep[] {
  return [...fixedPoolSweeps(pool), ...optionalPoolSweeps(pool)];
}

function fixedPoolSweeps(pool: FeedbackPool): FeedbackSweep[] {
  return [
    { sweep: () => pool.watchFeedback(), failure: "the pull requests' feedback could not be read" },
    { sweep: () => pool.releaseReviewers(), failure: "the reviewers of merged or closed pull requests could not be released" },
    { sweep: () => pool.retargetStacked(), failure: "the stacked pull requests' bases could not be checked" },
    { sweep: () => pool.rebaseStacked(), failure: "the stacked branches could not be rebased" },
    { sweep: () => pool.reviewNewHeads(), failure: "the reviewers of open pull requests could not be started" },
  ];
}

function optionalPoolSweeps(pool: FeedbackPool): FeedbackSweep[] {
  return [
    ...(pool.cloneMissing === undefined ? [] : [{ sweep: () => pool.cloneMissing?.(), failure: "the organisation's repositories could not be cloned" }]),
    ...(pool.startGreenReviewers === undefined ? [] : [{ sweep: () => pool.startGreenReviewers?.(), failure: "the reviewers of green pull requests could not be started", ms: REVIEW_START_MS }]),
    ...stalledReviewerSweeps(pool),
    ...(pool.lookForReviews === undefined ? [] : [{ sweep: () => pool.lookForReviews?.(), failure: "the requested changes that wait for a round could not be looked for", ms: REVIEW_LOOK_MS }]),
    ...(pool.keepRunsCapped === undefined ? [] : [{ sweep: () => pool.keepRunsCapped?.(), failure: "the panes' run scopes and OOM scores could not be checked", ms: REVIEW_START_MS }]),
  ];
}

function boardSweeps(board: BoardSweeps): FeedbackSweep[] {
  return [...featureSweeps(board), ...ledgerSweeps(board), ...(board.cloneInstall === undefined ? [] : [{ sweep: board.cloneInstall, failure: "the clones' installs could not be refreshed", ms: CLONE_INSTALL_MS }])];
}

function featureSweeps(board: BoardSweeps): FeedbackSweep[] {
  return [
    ...(board.dependencyUpdates === undefined ? [] : [{ sweep: board.dependencyUpdates, failure: "the dependency updates could not be turned into tickets" }]),
    ...(board.unroutedWaits === undefined ? [] : [{ sweep: board.unroutedWaits, failure: "the waits on a person that no item of the escalation list names could not be read" }]),
    ...(board.idleBlockers === undefined ? [] : [{ sweep: board.idleBlockers, failure: "the tickets that hold queued runs back with no run could not be completed or queued" }]),
    ...(board.idleFill === undefined ? [] : [{ sweep: board.idleFill, failure: "the idle slots could not be filled from the ready backlog" }]),
    ...(board.retro === undefined ? [] : [{ sweep: board.retro, failure: "the daily retro could not write the lessons" }]),
    ...(board.operator === undefined ? [] : [{ sweep: board.operator, failure: "the operator run could not read the board or its ledger" }]),
    ...(board.triage === undefined ? [] : [{ sweep: board.triage, failure: "the triage run could not read the board or record itself" }]),
  ];
}

function runOnTurn(sweep: SweepRun, failure: string): TurnRun {
  let isRunning = false;
  return () => {
    if (isRunning || isBoardStopping()) return;
    const done = sweepNow(sweep, failure);
    if (!(done instanceof Promise)) return;
    isRunning = true;
    void settleSweep(done, failure, () => { isRunning = false; });
  };
}

async function settleSweep(done: Promise<unknown>, failure: string, onSettled: Settled): Promise<void> {
  try {
    await done;
  } catch (error: unknown) {
    said(failure, error);
  } finally {
    onSettled();
  }
}

function sweepNow(sweep: SweepRun, failure: string): unknown {
  try {
    return sweep();
  } catch (error) {
    said(failure, error);
    return undefined;
  }
}

function said(failure: string, error: unknown): void {
  log(`${failure}: ${String((error as Error)?.message ?? error)}`);
}

/** The sweep of the CI ledger and, after it, that of the history, which keeps what the ledger has not counted (HEY-274); none for a `board` that has no such sweep. PURE. */
const ledgerSweeps = (board: LedgerSweepsGiven): FeedbackSweep[] => [
  ...(board.ciLedger === undefined ? [] : [{ sweep: board.ciLedger, failure: "the CI ledger could not be written" }]),
  ...(board.history === undefined ? [] : [{ sweep: board.history, failure: "the history that nothing reads any more could not be cut" }]),
];

/** The sweep that continues, then replaces, a reviewer herdr calls working that retries a provider error or says nothing (HEY-260), for a `pool` that has it. */
function stalledReviewerSweeps(pool: StalledReviewersGiven): FeedbackSweep[] {
  return pool.recoverStalledReviewers === undefined ? [] : [{ sweep: () => pool.recoverStalledReviewers?.(), failure: "the stalled reviewers could not be recovered", ms: STALL_LOOK_MS }];
}
