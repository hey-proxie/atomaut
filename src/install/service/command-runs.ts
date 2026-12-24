// @ts-check
/** Runs the service manager's commands with a time limit, and refuses a result that did not exit 0. */
import { spawnSync } from "node:child_process";
import { refuseUnderTests } from "../../plugins/real-seams.ts";
import { ServiceRefusal } from "../service-refusal.ts";
import { MS_PER_SECOND } from "../time-limit.ts";
import type { Run, RunResult } from "./service-types.ts";

/** The longest one `launchctl`, `systemctl` or `herdr` call may take: the limit `agent-tool-update.ts` gives herdr. A call that passes it is killed and answers a non-zero result that says so. */
const RUN_TIMEOUT_MS = 120_000;

export const defaultRun: Run = (file, args) => runWithin(file, args, RUN_TIMEOUT_MS);

/**
 * `spawnSync` with a time limit (A11-225): a call that does not finish in `timeoutMs` is a failed result whose `stderr` names it, never a wait without an end.
 * The exposure's `tailscale` goes through here when the service runs it itself, so a test that reaches it is refused as `realExec` refuses it (A11-279).
 * @param file the program to run
 * @param args its arguments
 * @param timeoutMs the time limit in milliseconds
 */
export function runWithin(file: string, args: readonly string[], timeoutMs: number): RunResult {
  const refused = refuseUnderTests(file, process.env);
  if (refused !== null) return { status: null, stdout: "", stderr: refused };
  const result = spawnSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT") return { status: null, stdout: "", stderr: `\`${[file, ...args].join(" ")}\` did not finish within ${timeoutMs / MS_PER_SECOND}s` };
  if (result.error) return { status: null, stdout: "", stderr: result.error.message };
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function must(result: RunResult, what: string) {
  if (result.status !== 0) throw new ServiceRefusal(`${what} failed: ${(result.stderr || result.stdout).trim() || `exit ${result.status}`}`);
}
