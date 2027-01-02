/** What Linux's `/proc` says of a process, and ending one. */
import { readFileSync } from "node:fs";

import { until } from "./until.ts";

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
