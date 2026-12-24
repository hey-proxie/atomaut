// @ts-check
import { dirname, join } from "node:path";
import { DEPENDENCY_TICKETS_FILE } from "../dependency-updates/board.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { loadAnswers, sessionAnswersPath, unansweredRuns } from "../session-asks/session-answers.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { fixRunning } from "./running.ts";
import { unroutedWaitSweep, type WaitSweep } from "./sweep.ts";
import { waitsPathOf } from "./state.ts";

export type { WaitSweep } from "./sweep.ts";

/** What the board gives the sweep: its queue, tracker, where its queue file and state directory are, and its clock. */
export type BoardWaits = Readonly<{ store: Readonly<{ get: () => Queue }>; source: Pick<TicketSource, "read" | "comment" | "pullStates">; queuePath: string; stateDir: string; now: () => number }>;

/**
 * The sweep over the board's own collaborators. Whether the board runs a fix is asked of git about the board's own version folder.
 * @param board the board's queue, tracker, paths and clock
 */
export function boardUnroutedWaits(board: BoardWaits): WaitSweep {
  return unroutedWaitSweep({
    store: board.store, source: board.source, fixRunning: (url, merge) => fixRunning(url, merge), statePath: waitsPathOf(board.queuePath), dependencyPath: join(dirname(board.queuePath), DEPENDENCY_TICKETS_FILE),
    unanswered: () => unansweredRuns(board.store.get(), loadAnswers(sessionAnswersPath(board.stateDir))), now: board.now, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
  });
}
