import { existsSync, readFileSync } from "node:fs";

import { startThrowawayInstance } from "../loop-load-program/instance.ts";
import { readRounds } from "../loop-load-program/reads.ts";
import { isPassing,report } from "../loop-load-program/report.ts";
import type { Result } from "../loop-load-program/report.types.ts";
import { waitFor } from "../loop-load-program/wait.ts";

export async function measureAndPrint(directory: string): Promise<void> {
  const result = await measure(directory);
  process.stdout.write(process.argv.includes("--json") ? `${JSON.stringify(result, null, 2)}\n` : report(result));
  process.exitCode = result.pass ? 0 : 1;
}

/**
 * Starts the throwaway instance, waits for a sweep's first `gh` call, and reads every route while the sweeps run.
 * @param directory the throwaway folder
 */
async function measure(directory: string): Promise<Result> {
  const { port, ghLog, stop } = await startThrowawayInstance(directory);
  try {
    return await readUnderSweeps(port, ghLog);
  } finally {
    await stop();
  }
}

async function readUnderSweeps(port: number, ghLog: string): Promise<Result> {
  await waitFor("a sweep's first gh call", () => existsSync(ghLog));
  const { routes, health, rounds } = await readRounds(port);
  const ghCalls = readFileSync(ghLog, "utf8").split("\n").filter(Boolean).length;
  return { routes, health, rounds, ghCalls, pass: isPassing(routes, health, rounds) };
}

export { HOLD_LOG, QUIET_LOG } from "./loop-load-stand-ins.ts";
