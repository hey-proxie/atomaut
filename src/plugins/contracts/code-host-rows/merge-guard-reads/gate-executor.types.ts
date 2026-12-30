/** Types of gate-executor. */

import type { AimedRun, BatchAnswer, BatchCall, GateRunOptions } from "../record-shapes.types.ts";

/** The process of the gate's executor, and its batch of calls. */
export interface RowsGateExecutor {
  /**
   * THE GATE'S EXECUTOR'S PROCESS: `gh`, run to completion or cut at the bound (a call that hits it throws with `code: "ETIMEDOUT"`), aimed at the repository the call names. The gate wraps it in its memo and its budget; the
   * plugin starts the process. A fake has no `gh`, and its `gateRun` throws.
   * @param options the bound on a call, and whether its stderr is captured
   */
  gateRun(options: GateRunOptions): AimedRun;
  /**
   * Several calls started at once, so they wait together: one answer per call, in order. THROWS when the batch did not finish (the caller then runs its calls one by one). A fake has no `gh`, and its `runTogether` throws.
   * @param request the batch to run
   * @param request.calls the calls, each with its arguments and repository
   * @param request.env the environment the calls run in
   * @param request.callMs the bound on each call, in milliseconds
   * @param request.graceMs how long the batch may run past the bound of its calls, in milliseconds
   * @param request.maxBuffer the most output a call may print
   */
  runTogether(request: { calls: BatchCall[]; env: NodeJS.ProcessEnv; callMs: number; graceMs: number; maxBuffer: number }): BatchAnswer[];
}
