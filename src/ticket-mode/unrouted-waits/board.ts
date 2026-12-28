// @ts-check
import { dirname, join } from "node:path";

import { DEPENDENCY_TICKETS_FILE } from "../dependency-updates/board.ts";
import { callOutcomes } from "../outside-calls/call-outcomes.ts";
import { log } from "../pool/pool-state.ts";
import { readsOf } from "../repeated-reads/board-reads.ts";
import { loadAnswers, sessionAnswersPath, unansweredRuns } from "../session-asks/session-answers.ts";
import type { BoardWaits } from "./board.types.ts";
import { fixRunning } from "./running.ts";
import { waitsPathOf } from "./state.ts";
import { unroutedWaitSweep } from "./sweep.ts";
import type { WaitSweep } from "./sweep.types.ts";

/**
 * The sweep over the board's own collaborators. Whether the board runs a fix is asked of git about the board's own version folder.
 * @param board the board's queue, tracker, paths and clock
 */
export function boardUnroutedWaits(board: BoardWaits): WaitSweep {
  return unroutedWaitSweep({
    store: board.store, source: board.source, fixRunning: (url, merge) => fixRunning(url, merge), statePath: waitsPathOf(board.queuePath), dependencyPath: join(dirname(board.queuePath), DEPENDENCY_TICKETS_FILE),
    unanswered: () => unansweredRuns(board.store.get(), loadAnswers(sessionAnswersPath(board.stateDir))), now: board.now, log, reads: readsOf({ now: board.now, calls: callOutcomes }),
  });
}
