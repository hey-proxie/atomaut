/**
 * The priority of a process that holds a slot for itself: its niceness and its I/O class, lowered for every thread it has.
 */
import { type ChildProcess, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { getPriority, setPriority } from "node:os";

import { IONICE_CLASS, NICE_LEVEL } from "../suite-slots-program/holder-terms.ts";
import { SuiteSlotRefusalError } from "../suite-slots-program/refusal.ts";
import { endHolder } from "./holder-process.ts";

const MAX_NICE = 19;

/** Refused before queueing when `ionice` cannot set the class at all: the second load would otherwise wait to start its suite again, only to be refused again. */
export function requireIdleClass(ionice: string): void {
  setIdleClass(ionice, ["/bin/sh", "-c", ":"]);
}

/** {@link lowerPriority} with `ionice`, and when it throws, the slot `holder` has is free before the same error is thrown on. */
export async function lowerPriorityOrFree(ionice: string, holder: ChildProcess): Promise<void> {
  try {
    lowerPriority(ionice);
  } catch (error) {
    await endHolder(holder);
    throw error;
  }
}

/**
 * Lower the priority of every thread this process has, with `ionice` for the disk: Linux keeps niceness and the I/O class per thread, and a thread or process started later takes
 * its starter's. `ionice` goes first: its class can be set again by the config's second load, but a niceness is added to, and this process may not take it back.
 */
function lowerPriority(ionice: string): void {
  const threads = readdirSync("/proc/self/task").map(Number);
  setIdleClass(ionice, ["-p", ...threads.map(String)]);
  for (const thread of threads) setPriority(thread, Math.min(MAX_NICE, getPriority(thread) + NICE_LEVEL));
}

/**
 * Put `target`, the threads or the command `ionice` is given, in the suites' I/O class.
 *
 * @throws {SuiteSlotRefusalError} when `ionice` fails or cannot be started
 */
function setIdleClass(ionice: string, target: string[]): void {
  const result = spawnSync(ionice, ["-c", String(IONICE_CLASS), ...target], { encoding: "utf8" });
  if (result.status === 0) return;
  const why = result.error?.message ?? result.stderr.trim();
  throw new SuiteSlotRefusalError(`suite-slots: \`ionice\` failed (${why}), so this suite is NOT being run at normal I/O priority`);
}
