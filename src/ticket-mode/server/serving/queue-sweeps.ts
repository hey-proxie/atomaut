// @ts-check
/**
 * The sweeps over a board that ask the model or the ticket writer for something, or queue a run: the retro, the idle blockers, the unrouted waits and the dependency updates.
 */
import { realExecAsync } from "../../../plugins/programs/real-seams.ts";
import { boardDependencySweep } from "../../dependency-updates/board.ts";
import { log } from "../../pool/pool-state.ts";
import { readChoice } from "../../read-routes.ts";
import { askClaude, retroSweep } from "../../retro/retro-job.ts";
import type { SweepRun } from "../../server.types.ts";
import { claimantOf } from "../../settings/instance-identity.ts";
import { idleBlockerSweep } from "../../ticket-picking/idle-blockers.ts";
import { boardUnroutedWaits } from "../../unrouted-waits/board.ts";
import type { WaitSweep } from "../../unrouted-waits/sweep.types.ts";
import type { BoardDependencies } from "../board-types.types.ts";
import type { createBoard } from "../create-board.ts";

/**
 * The daily retro's sweep over a board made by {@link createBoard} (A11-432): it reads the queue's run logs and asks `claude` without holding the loop. `serve` schedules it with the feedback sweeps.
 *
 * @param board the board whose store is read
 * @param dependencies the dependencies the board was made with
 */
export function retroOf(board: Pick<ReturnType<typeof createBoard>, "store">, dependencies: BoardDependencies): SweepRun {
  const { settings } = dependencies;
  return retroSweep({
    on: () => settings.lessons === true, stateDir: settings.stateDir, runLog: () => board.store.get().runLog ?? {}, ask: askClaude(realExecAsync, settings.stateDir),
    now: dependencies.now ?? Date.now, log,
  });
}

/**
 * The sweep over a ticket that holds queued runs back, is In Progress and has no run (A11-347), over a board made by {@link createBoard}: it completes the ticket whose pull requests all merged, one of them closing it, and queues
 * any other on the saved choice. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 *
 * @param board the board's store and its queue add
 * @param dependencies the dependencies the board was made with
 */
export function idleBlockersOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets">, dependencies: BoardDependencies): SweepRun {
  const { settings, source } = dependencies;
  return idleBlockerSweep({
    source, store: board.store, queueTickets: board.queueTickets, takenStates: settings.takenStates, claimant: () => claimantOf(settings),
    runChoice: () => { const { model, effort } = readChoice(dependencies.choicePath); return { model, effort }; }, log,
  });
}

/**
 * The sweep for the health signal `unrouted-human-wait` (A11-461), over a board made by {@link createBoard}: it fires the signal for a wait on a person that names no item of the escalation list, and files, or comments on, the ticket of its kind. Its `requests`
 * go to the dependency sweep ({@link dependencyUpdatesOf}), which asks the writer for them. `serve` schedules `sweep` with the feedback sweeps.
 *
 * @param board the board whose store is read
 * @param dependencies the dependencies the board was made with
 */
export function unroutedWaitsOf(board: Pick<ReturnType<typeof createBoard>, "store">, dependencies: BoardDependencies): WaitSweep {
  return boardUnroutedWaits({ store: board.store, source: dependencies.source, queuePath: dependencies.queuePath, stateDir: dependencies.settings.stateDir, now: dependencies.now ?? Date.now });
}

/**
 * The sweep that turns a Dependabot major, or a group that stays red, into a ticket by the writer path (A11-255), over a board made by {@link createBoard}. `serve` schedules it with the feedback sweeps
 * (`startFeedbackSweeps`).
 *
 * @param board the board's store, its queue add and its wake
 * @param dependencies the dependencies the board was made with
 * @param waits the wait sweep whose requests this sweep also asks the writer for
 */
export function dependencyUpdatesOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "wake">, dependencies: BoardDependencies, waits?: Pick<WaitSweep, "requests">): SweepRun {
  const { settings, source, codeHost, queuePath, repositories } = dependencies;
  return boardDependencySweep({ settings, source, codeHost, queuePath, repositories, store: board.store, queueTickets: board.queueTickets, wake: board.wake, choice: () => readChoice(dependencies.choicePath), now: dependencies.now ?? Date.now, ...(waits !== undefined && { moreRequests: waits.requests }) });
}
