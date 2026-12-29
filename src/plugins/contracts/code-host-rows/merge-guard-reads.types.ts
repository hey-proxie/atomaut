import type { RowsArmedState } from "./merge-guard-reads/armed-state.types.ts";
import type { RowsArming } from "./merge-guard-reads/arming.types.ts";
import type { RowsDispatcher } from "./merge-guard-reads/dispatcher.types.ts";
import type { RowsGateExecutor } from "./merge-guard-reads/gate-executor.types.ts";
import type { RowsGuardReads } from "./merge-guard-reads/guard-reads.types.ts";
import type { RowsQueueSeat } from "./merge-guard-reads/queue-seat.types.ts";
import type { RowsRowHistory } from "./merge-guard-reads/row-history.types.ts";
import type { RowsSweepReads } from "./merge-guard-reads/sweep-reads.types.ts";
import type { RowsWaitReads } from "./merge-guard-reads/wait-reads.types.ts";

/**
 * The row-mode reads the merge guard, the arming path and the merge-queue sweep make of pull requests, with the gate's own executor and its batch of calls.
 */

export interface RowsMergeGuardReads extends RowsArmedState, RowsArming, RowsQueueSeat, RowsSweepReads, RowsGuardReads, RowsDispatcher,
  RowsGateExecutor, RowsRowHistory, RowsWaitReads {}
