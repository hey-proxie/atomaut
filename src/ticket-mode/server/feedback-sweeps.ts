/**
 * The cadences of the board's timers (A11-106, A11-306) and the sweeps `serve` schedules on them: each sweep, the line its failure is said as, and the interval it runs on.
 */
import { createPool } from "../pool/pool.ts";
import { isBoardStopping } from "../pool/board-stop.ts";
import { log } from "../pool/pool-state.ts";
import { CLONE_INSTALL_MS } from "../clone-install/sweep.ts";

/** How often the tracker is asked whether finished runs' tickets are done. A merge is not urgent news, and every read is a Linear request. */
export const TRACKER_MS = 120_000;
/** How often the open pull requests of runs Ready to merge are read for new feedback. Each is one GitHub request per pull request. */
export const FEEDBACK_MS = 180_000;
/**
 * How often the open pull requests are looked at for a head whose checks have gone green and that has no review (A11-306). The first review starts at the first look that reads the head's checks green, so this is the longest
 * the board leaves a green head unreviewed: well inside the 2 minutes it is to start within (`REVIEW_START_LIMIT_MS`), where the feedback cadence above left up to 3 minutes. `ATOMAUT_REVIEW_START_MS` shortens it for the load script, as `ATOMAUT_FEEDBACK_MS` does the rest.
 */
export const REVIEW_START_MS = 60_000;

/** The pool's sweeps answer a promise (A11-356: they wait on the code host's reads), and a stand-in that does the work at once answers none: the server waits for whichever it is given. */
export type Sweeping<P> = { [K in keyof P]: K extends "watchFeedback" | "releaseReviewers" | "retargetStacked" | "reviewNewHeads" | "startGreenReviewers" | "recoverStalledReviewers" ? (() => void | Promise<void>) | Extract<P[K], undefined> : P[K] };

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
 * @param board.ciLedger writes the CI ledger
 * @param board.history cuts the history the ledger has not counted
 * @param board.cloneInstall refreshes the clones' installs
 */
type FeedbackPool = Sweeping<Pick<ReturnType<typeof createPool>, "watchFeedback" | "releaseReviewers" | "retargetStacked" | "rebaseStacked" | "reviewNewHeads"> & Partial<Pick<ReturnType<typeof createPool>, "startGreenReviewers" | "recoverStalledReviewers" | "cloneMissing" | "keepRunsCapped">>>;

type BoardSweeps = { dependencyUpdates?: () => void | Promise<void>; unroutedWaits?: () => void | Promise<void>; idleBlockers?: () => void | Promise<void>; idleFill?: () => void | Promise<void>; retro?: () => void | Promise<void>; operator?: () => void | Promise<void>; ciLedger?: () => void; history?: () => void; cloneInstall?: () => void | Promise<void> };

type FeedbackSweep = { sweep: () => unknown; failure: string; ms?: number };

export function startFeedbackSweeps(pool: FeedbackPool, every: (run: () => void, ms: number) => unknown, board: BoardSweeps = {}): void {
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
  ];
}

function runOnTurn(sweep: () => unknown, failure: string): () => void {
  let running = false;
  return () => {
    if (running || isBoardStopping()) return;
    const done = sweepNow(sweep, failure);
    if (!(done instanceof Promise)) return;
    running = true;
    done.catch((err: unknown) => said(failure, err)).finally(() => { running = false; });
  };
}

function sweepNow(sweep: () => unknown, failure: string): unknown {
  try {
    return sweep();
  } catch (err) {
    said(failure, err);
    return undefined;
  }
}

function said(failure: string, err: unknown): void {
  log(`${failure}: ${String((err as Error)?.message ?? err)}`);
}

/** The sweep of the CI ledger and, after it, that of the history, which keeps what the ledger has not counted (HEY-274); none for a `board` that has no such sweep. PURE. */
const ledgerSweeps = (board: Readonly<{ ciLedger?: () => void; history?: () => void }>): { sweep: () => void; failure: string }[] => [
  ...(board.ciLedger === undefined ? [] : [{ sweep: board.ciLedger, failure: "the CI ledger could not be written" }]),
  ...(board.history === undefined ? [] : [{ sweep: board.history, failure: "the history that nothing reads any more could not be cut" }]),
];

/** The sweep that continues, then replaces, a reviewer herdr calls working that retries a provider error or says nothing (HEY-260), for a `pool` that has it. */
function stalledReviewerSweeps(pool: Readonly<{ recoverStalledReviewers?: () => void | Promise<void> }>): { sweep: () => unknown; failure: string; ms: number }[] {
  return pool.recoverStalledReviewers === undefined ? [] : [{ sweep: () => pool.recoverStalledReviewers?.(), failure: "the stalled reviewers could not be recovered", ms: REVIEW_START_MS }];
}
