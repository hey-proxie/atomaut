// @ts-check
/**
 * Reading a process or a cgroup that may end during the look.
 *
 * GONE IS NOT UNREAD: a process or cgroup that ends during the look is left out. Anything else that cannot be read makes the lease's use unread for this look, never 0.
 */
import { join } from "node:path";

import { attemptAsync } from "../../../../lib/attempt.ts";
import { parseStat } from "../../host-readings/run-processes.ts";
import type { ProcSeams } from "../../host-readings/run-processes.types.ts";
import type { Parent } from "../lease-trees.types.ts";

/** Microseconds in one clock tick of `/proc/<pid>/stat`: Linux's USER_HZ is 100. */
const USEC_PER_TICK = 10_000;

const GONE = new Set(["ENOENT", "ESRCH", "ENODEV"]);
const REFUSED = new Set(["EACCES", "EPERM"]);

/** As {@link parentOf} of a `pid` that is no holder, read through `procs`: one that is refused is left out too, since whose it is cannot then be told. */
export async function strangerParentOf(procs: ProcSeams, pid: number): Promise<Parent | null> {
  const read = await attemptAsync(() => parentOf(procs, pid));
  if (read.ok) return read.value;
  if (REFUSED.has(codeOf(read.error))) return null;
  throw read.error;
}

/** The parent of `pid` as `procs` read it, or null when it is gone. THROWS when it cannot be read. */
export async function parentOf(procs: ProcSeams, pid: number): Promise<Parent | null> {
  const text = await readOrGone(procs, join(procs.procRoot, String(pid), "stat"));
  const stat = text === null ? null : parseStat(text);
  return stat === null ? null : { ppid: stat.ppid, ended: /\) [ZX] [^)]*$/.test(text ?? "") };
}

/** The CPU time of the processes `pids` and of the children they have reaped, as `procs` read it; one that is gone adds none. THROWS when one cannot be read. */
export async function processUsec(procs: ProcSeams, pids: readonly number[]): Promise<number> {
  const texts = await Promise.all(pids.map((pid) => readOrGone(procs, join(procs.procRoot, String(pid), "stat"))));
  let usec = 0;
  for (const text of texts) usec += usecOf(text);
  return usec;
}

/** The CPU time in the `stat` `text` of a process and of the children it has reaped, 0 for one that is gone. PURE. */
function usecOf(text: string | null): number {
  const stat = text === null ? null : parseStat(text);
  return stat === null ? 0 : (stat.cpuTicks + stat.reapedTicks) * USEC_PER_TICK;
}

/** The text of `path` read through `procs`, or null when what it belongs to is gone. THROWS when it cannot be read for another reason. */
export async function readOrGone(procs: ProcSeams, path: string): Promise<string | null> {
  const read = await attemptAsync(() => procs.read(path));
  if (read.ok) return read.value;
  if (GONE.has(codeOf(read.error))) return null;
  throw read.error;
}

/** The code of the system `error`, or "". PURE. */
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? "";

/** The directories of `directory` as `procs` list them, or null when it is gone. THROWS when it cannot be listed. */
export async function listedOrGone(procs: ProcSeams, directory: string): Promise<readonly string[] | null> {
  const listed = await attemptAsync(() => procs.children(directory));
  if (listed.ok) return listed.value;
  if (GONE.has(codeOf(listed.error))) return null;
  throw listed.error;
}
