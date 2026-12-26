/**
 * Stopping a slot holder in a test without leaving it stopped (HEY-235). Test support for `suite-slot-hold.e2e.test.ts`.
 */
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import type { CaseBody } from "./suite-slot-hold.types.ts";

/**
 * How long a holder the file stopped stays stopped when the run of the file is killed: a resumer outside the run's
 * process group sends it `SIGCONT` then. Far above the case's own 3 s window, so a resume cannot free a slot the case
 * is still measuring.
 */
const RESUME_AFTER_S = 60;
/**
 * Test-only: when set to a number of milliseconds, the case stays in its stopped section that long before it lets the
 * stub exit. It gives an outside process (the acceptance of HEY-235) a window of seconds, not milliseconds, in which to
 * kill this run while its holder is stopped. Unset, the case does not wait.
 */
const STOP_HOLD_ENV = "SUITE_SLOT_HOLD_TEST_STOP_MS";

/**
 * Start a process that outlives this run, in a session of its own, and have it send `SIGCONT` to `pid` after
 * `RESUME_AFTER_S`. A killed run executes no `finally` and no `after`, so this is the only bound on a stop.
 * Returns its pid, which is also its process group (negate it to signal the shell and its `sleep` together).
 */
const startResumer = (pid: number): number => {
  const resumer = spawn("sh", ["-c", 'sleep "$1"; kill -CONT "$0" 2>/dev/null', String(pid), String(RESUME_AFTER_S)], {
    detached: true,
    stdio: "ignore",
  });
  resumer.unref();
  return resumer.pid as number;
};

/** Send `signal` to `pid`; a process that is already gone is the outcome the caller wanted. */
const signalIfAlive = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
};

/** Stop `holder`, wait out the test-only hold if one is set, then run `body`. */
const stopThen = async (holder: number, body: CaseBody): Promise<void> => {
  process.kill(holder, "SIGSTOP");
  await sleep(Number(process.env[STOP_HOLD_ENV] ?? 0));
  await body();
};

/**
 * Run `body` with the holder `holder` stopped, and leave it resumed: the resumer is started first, so no moment has a
 * stopped holder that nothing will resume, and `finally` frees both on a pass and on a failed assertion.
 */
export const whileStopped = async (holder: number, body: CaseBody): Promise<void> => {
  const resumer = startResumer(holder);
  try {
    await stopThen(holder, body);
  } finally {
    signalIfAlive(holder, "SIGCONT");
    signalIfAlive(-resumer, "SIGKILL");
  }
};
