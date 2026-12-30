// @ts-check
/** The update lock, `<tool>/update.lock`: who holds it, taking it, and taking over one whose process is gone. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { LockTake, ProcessCheck, TextRead, Work } from "./update-lock.types.ts";

/**
 * Run `work` holding `<tool>/update.lock`, so two updates (the timer's and a person's, or the drain's forced start) never build the same folder at once. A lock whose process is gone is taken over. REFUSES,
 * naming the process, while another update holds it.
 *
 * @param tool the tool's install directory, which holds the lock
 * @param work the work to run while the lock is held
 * @param isRunning tells whether a process id is running, so an abandoned lock can be taken over
 */
export function withUpdateLock<T>(tool: string, work: Work<T>, isRunning: ProcessCheck = isProcessAlive): T {
  const lock = updateLock(tool);
  mkdirSync(tool, { recursive: true });
  takeLock(lock, isRunning);
  return releaseAfter(lock, work);
}

/**
 * Whether an update holds `<tool>/update.lock` now.
 * @param tool the tool's install directory
 * @param read a file's text, or null when it cannot be read
 * @param isRunning whether a process id is running
 */
export function isUpdateRunning(tool: string, read: TextRead, isRunning: ProcessCheck = isProcessAlive): boolean {
  const holder = Number(read(updateLock(tool))?.trim());
  return Number.isSafeInteger(holder) && holder > 0 && isRunning(holder);
}

const updateLock = (tool: string): string => join(tool, "update.lock");

function takeLock(lock: string, isRunning: ProcessCheck): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      writeFileSync(lock, `${process.pid}\n`, { flag: "wx" });
      break;
    } catch (error) {
      clearAbandonedLock(error, lock, { isRunning, attempt });
    }
  }
}

function clearAbandonedLock(error: unknown, lock: string, { isRunning, attempt }: LockTake): void {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  const holder = Number(readFileSync(lock, "utf8").trim());
  if (attempt === 0 && isRunning(holder)) throw new Error(`another atomaut update is running (pid ${holder}): ${lock}`);
  rmSync(lock, { force: true });
}

function releaseAfter<T>(lock: string, work: Work<T>): T {
  try {
    return work();
  } finally {
    rmSync(lock, { force: true });
  }
}

/**
 * Whether a process id is running: signal 0 only asks, and a process that exists but is not this user's still counts.
 *
 * @param pid the process id to ask about
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
