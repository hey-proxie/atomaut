/**
 * The code host's runner for the tick's own writes and reads: bounded in time, and quiet on stderr.
 */
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";

const HEARTBEAT_TIMEOUT_MS = 30_000;

/**
 * THE CODE HOST'S OWN RUNNER for the heartbeat's two writes and the tick record's reads and writes (agent-org#1208): the bound a call may take, and what it prints on stderr kept to the failure (a refusal throws with
 * `stderr` on the error, which `whatGhSaid` and `recordSlowTick` say). Asked when a call is made, so a tick that cannot reach the code host says so in the line of the write that needed it (A11-160, step 9).
 * @returns
 */
export function ghRun(): RowsRun {
  return rows().runnerWith({ timeoutMs: HEARTBEAT_TIMEOUT_MS, echo: false });
}
