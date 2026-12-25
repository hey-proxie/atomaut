// @ts-check
/**
 * module: the programs and pids the voice plugin touches, as a seam a test replaces (HEY-70)
 *
 * Every program is started without waiting on it, and its pid is held: an interrupt has to kill the player another process started.
 */
import { type ChildProcess, spawn, type SpawnOptions } from "node:child_process";
import type { EventEmitter } from "node:events";

/** What is used of a `ChildProcess`. */
export type Child = Pick<ChildProcess, "pid" | "stdin" | "stdout" | "stderr" | "kill"> & Pick<EventEmitter, "once">;

export type Processes = Readonly<{
  spawn: (file: string, commandArguments: readonly string[], options: SpawnOptions) => Child;
  isAlive: (pid: number) => boolean;
  signal: (pid: number, signal: NodeJS.Signals) => void;
}>;

export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export const realProcesses: Processes = Object.freeze({
  spawn: (file: string, commandArguments: readonly string[], options: SpawnOptions) => spawn(file, [...commandArguments], options),
  isAlive: (pid: number) => pid === process.pid || isThere(pid),
  signal: signalProcess,
});

/** Signal 0 asks whether `pid` is there without touching it. */
function isThere(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isAnotherUsers(error);
  }
}

/** Whether `error` says the process is there but not ours. Only "no such process" means it is gone; anything else is thrown. */
function isAnotherUsers(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  if (code !== "ESRCH" && code !== "EPERM") throw error;
  return code === "EPERM";
}

/** Sends `signal` to `pid`. A process already gone is what the signal was for. */
function signalProcess(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch (error) {
    isAnotherUsers(error);
  }
}

/** How `child` ended: its exit status, null when a signal ended it. Rejects when it could not start. Ask at once after `spawn`. */
export function exitOf(child: Child): Promise<number | null> {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (status: number | null) => resolve(status));
  });
}

/** Kills `child` when `signal` aborts. The returned release forgets the signal and kills a child that is still running. */
export function killOnAbort(child: Child, signal: AbortSignal | undefined): () => void {
  const stop = () => { child.kill(); };
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted === true) stop();
  return () => {
    signal?.removeEventListener("abort", stop);
    stop();
  };
}
