// @ts-check
/** The memory, swap and CPU figures of a whole cgroup, and of single processes. */
import { join } from "node:path";

import type { ProcSeams } from "../../host-readings/run-processes.types.ts";
import { heldBytes } from "../../sample.ts";
import type { CgroupUse, TreeFigures } from "../lease-trees.types.ts";
import { readOrGone } from "./proc-reading.ts";

export const CGROUP_ROOT = "/sys/fs/cgroup";

/** What the whole `cgroup` holds as `procs` read it, read as a scope is; null when it is gone. */
export async function wholeUse(procs: ProcSeams, cgroup: string): Promise<CgroupUse | "no memory figures" | null> {
  const read = (file: string): Promise<string | null> => readOrGone(procs, join(CGROUP_ROOT, cgroup, file));
  const [current, stat, swap, cpu] = await Promise.all([read("memory.current"), read("memory.stat"), read("memory.swap.current"), read("cpu.stat")]);
  if (current === null) return "no memory figures";
  if (stat === null) return null;
  if (!/^\d+\s*$/.test(current)) throw new Error(`the memory of ${cgroup} cannot be read`);
  const usage = /^usage_usec (\d+)$/m.exec(cpu ?? "")?.[1];
  return { cgroup, bytes: heldBytes(Number(current), stat), swapBytes: Number(swap ?? 0), usec: usage === undefined ? null : Number(usage), isWhole: true };
}

/** The private memory and the swap of the processes `pids`, as `procs` read them. */
export async function privateUse(procs: ProcSeams, pids: readonly number[]): Promise<TreeFigures> {
  const statuses = await Promise.all(pids.map((pid) => readOrGone(procs, join(procs.procRoot, String(pid), "status"))));
  return sumOf(statuses.map((status) => ({ bytes: kilobytesOf(status ?? "", "RssAnon"), swapBytes: kilobytesOf(status ?? "", "VmSwap") })));
}

/** The bytes of the line `name` of a `/proc/<pid>/status` text `status`, 0 for one it does not have. PURE. */
const kilobytesOf = (status: string, name: string): number => Number(new RegExp(String.raw`^${name}:\s+(\d+) kB$`, "m").exec(status)?.[1] ?? 0) * 1024;

/** What `all` hold together. PURE. */
export const sumOf = (all: readonly TreeFigures[]): TreeFigures => ({ bytes: all.reduce((sum, each) => sum + each.bytes, 0), swapBytes: all.reduce((sum, each) => sum + each.swapBytes, 0) });
