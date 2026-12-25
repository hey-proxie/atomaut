/**
 * Asks `flock` about a slot's lock file, one start of it per question, so that the run counts every one. Asking takes a free lock for an instant: ask only when no run is waiting for that slot.
 */
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";

/** Whether `lockFile` can be locked now. */
export const isLockFree = (lockFile: string): boolean => spawnSync("flock", ["--nonblock", lockFile, "true"]).status === 0;

/**
 * Whether `lockFile` could be locked within `seconds`: one `flock` that blocks until it is free. It does not block this process, whose timers a case may be waiting on.
 * @param lockFile the slot's lock file
 * @param seconds how long `flock` waits before it gives up
 */
export function lockFreedWithin(lockFile: string, seconds: number): Promise<boolean> {
  return new Promise((done, fail) => {
    const waiter = spawn("flock", ["--wait", String(seconds), lockFile, "true"], { stdio: "ignore" });
    waiter.on("error", fail);
    waiter.on("close", (status) => done(status === 0));
  });
}

/** Whether `/proc/locks` shows a lock taken as a slot is, tried on a file in `directory`: a sandbox with a pid namespace of its own, as a reviewer has, is shown none. */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function needs no question word, and it is imported by name in several test files
export const locksAreListed = (directory: string): boolean => {
  const script = 'exec 9>>"$0"; flock -n 9; grep -q ":$(stat -c %i "$0") " /proc/locks';
  return spawnSync("sh", ["-c", script, join(directory, "lock")]).status === 0;
};
