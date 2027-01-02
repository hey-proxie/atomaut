/** What Linux's `/proc` says of a process, and ending one. */
import { readFileSync } from "node:fs";

import { until } from "./until.ts";

/**
 * Those of `pids` that run with a path under `folder` in their environment: the proof that what runs in that folder started them, so
 * a reused pid is never ended. The process asking is never among them.
 */
export function startedUnder(pids: readonly number[], folder: string): number[] {
  const others = pids.filter((pid) => pid !== process.pid && isAlive(pid));
  return others.filter((pid) => processParts(pid, "environ").some((variable) => variable.includes(`${folder}/`)));
}

/** SIGKILL `pid` and wait until it has ended. */
export async function end(pid: number): Promise<void> {
  process.kill(pid, "SIGKILL");
  await until(`pid ${pid} to end`, () => !isAlive(pid));
}

/** Whether `pid` runs; a process that has ended and is not yet reaped has no command line, so it does not. */
export function isAlive(pid: number): boolean {
  return processParts(pid, "cmdline").length > 0;
}

/** The NUL-separated parts of the `file` of `/proc/<pid>`, or none when the process `pid` is gone. */
export function processParts(pid: number, file: "environ" | "cmdline"): string[] {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8").split("\0").filter(Boolean);
  } catch {
    return [];
  }
}
