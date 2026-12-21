// @ts-check
/** This machine's way to a share: the jobserver's socket and, for a board that does not answer, its own estimate. It loads no ticket-mode setting (HEY-249). */
import { liveSampleSeams, takeSample } from "../host-pressure/sample.ts";
import { pressureState } from "../host-pressure/state.ts";
import { type Budget, budgetFor } from "./budget.ts";
import type { ShareSeams } from "./budget-share.ts";
import { connectJobserver } from "./client.ts";
import { jobserverSocket } from "./socket.ts";

/** The live runs a caller that cannot ask the board counts: itself. */
const CALLER_ALONE = 1;

/** The seams of a caller with `env`, whose board's state is in the directory `stateDir` answers. */
export function liveShareSeams(env: NodeJS.ProcessEnv, stateDir: () => string): ShareSeams {
  return {
    err: (line) => void process.stderr.write(`${line}\n`),
    connect: async () => connectJobserver(jobserverSocket(stateDir())),
    local: () => localBudget(env),
  };
}

/** What this machine's figures, read as `env` names them, give one caller that knows of no lease: the estimate of a board that does not answer. */
async function localBudget(env: NodeJS.ProcessEnv): Promise<Budget> {
  const sample = await takeSample(liveSampleSeams(env));
  const state = "unavailable" in sample ? null : pressureState(sample, null);
  return budgetFor({ unit: null, pid: process.pid }, { sample, state, ledger: [], runs: CALLER_ALONE });
}
