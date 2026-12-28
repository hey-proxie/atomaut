// @ts-check
/** This machine's way to a share: the jobserver's socket and, for a board that does not answer, its own estimate, which it writes in the journal. It loads no ticket-mode setting (HEY-249). */
import { spawn } from "node:child_process";

import { liveSampleSeams, takeSample } from "../host-pressure/sample.ts";
import { pressureState } from "../host-pressure/state.ts";
import { budgetFor } from "./budget.ts";
import { connectJobserver } from "./client.ts";
import type { Budget } from "./index.types.ts";
import type { ShareSeams } from "./index.types.ts";
import type { StateDirectory } from "./share-seams.types.ts";
import { jobserverSocket } from "./socket.ts";

/** The live runs a caller that cannot ask the board counts: itself. */
const CALLER_ALONE = 1;

/** The seams of a caller with `environment`, whose board's state is in the directory `stateDirectory` answers. */
export function liveShareSeams(environment: NodeJS.ProcessEnv, stateDirectory: StateDirectory): ShareSeams {
  return {
    err: (line) => void process.stderr.write(`${line}\n`),
    connect: async () => connectJobserver(jobserverSocket(stateDirectory())),
    local: () => localBudget(environment),
    journal: (line) => writeJournal(line, environment),
  };
}

/** Write `line` in the journal of the host, with `environment`. A host without `systemd-cat`, or whose journal takes nothing, is passed over silently. */
function writeJournal(line: string, environment: NodeJS.ProcessEnv): void {
  const child = spawn("systemd-cat", ["-t", "atomaut-budget"], { env: environment, stdio: ["pipe", "ignore", "ignore"] });
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  child.stdin.end(`${line}\n`);
}

/** What this machine's figures, read as `environment` names them, give one caller that knows of no lease: the estimate of a board that does not answer. */
async function localBudget(environment: NodeJS.ProcessEnv): Promise<Budget> {
  const sample = await takeSample(liveSampleSeams(environment));
  const state = "unavailable" in sample ? null : pressureState(sample, null);
  return budgetFor({ unit: null, pid: process.pid }, { sample, state, ledger: [], runCores: CALLER_ALONE });
}
