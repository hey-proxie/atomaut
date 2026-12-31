// @ts-check
/** Runs the service manager's commands with a time limit, and refuses a result that did not exit 0. */
import { spawnSync } from "node:child_process";

import { refuseUnderTests } from "../../plugins/programs/real-seams.ts";
import { MS_PER_SECOND } from "../time-limit.ts";
import type { Guarded } from "./command-runs.types.ts";
import type { Run, RunResult } from "./index.types.ts";
import { ServiceRefusalError } from "./service-refusal.ts";

/** The longest one `launchctl`, `systemctl` or `herdr` call may take: the limit `agent-tool-update.ts` gives herdr. A call that passes it is killed and answers a non-zero result that says so. */
const RUN_TIMEOUT_MS = 120_000;

export const defaultRun: Run = (file, arguments_) => runWithin(file, arguments_, RUN_TIMEOUT_MS);

/**
 * `spawnSync` with a time limit (A11-225): a call that does not finish in `timeoutMs` is a failed result whose `stderr` names it, never a wait without an end.
 * The exposure's `tailscale` goes through here when the service runs it itself, so a test that reaches it is refused as `realExec` refuses it (A11-279).
 * @param file the program to run
 * @param arguments_ its arguments
 * @param timeoutMs the time limit in milliseconds
 */
export function runWithin(file: string, arguments_: readonly string[], timeoutMs: number): RunResult {
  return runGuarded(file, arguments_, { timeoutMs });
}

/**
 * {@link runWithin} with its seams: nothing is started for a call a test run may not make.
 * @param file the program to run
 * @param arguments_ its arguments
 * @param guarded the time limit and the seams
 * @param guarded.timeoutMs the time limit in milliseconds
 * @param guarded.env the environment the call is judged and run in
 * @param guarded.spawn what starts the program
 */
export function runGuarded(file: string, arguments_: readonly string[], { timeoutMs, env: environment = process.env, spawn = spawnSync }: Guarded): RunResult {
  const refused = refuseUnderTests(file, environment, arguments_);
  if (refused !== null) return { status: null, stdout: "", stderr: refused };
  const result = spawn(file, arguments_, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs, env: environment });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") return { status: null, stdout: "", stderr: `\`${[file, ...arguments_].join(" ")}\` did not finish within ${timeoutMs / MS_PER_SECOND}s` };
  if (result.error) return { status: null, stdout: "", stderr: result.error.message };
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, ...(result.signal && { signal: result.signal }) };
}

export function must(result: RunResult, what: string) {
  if (result.status !== 0) throw new ServiceRefusalError(`${what} failed: ${(result.stderr || result.stdout).trim() || `exit ${result.status}`}`);
}
