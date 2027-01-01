// @ts-check
/**
 * What one cgroup of a lease's tree holds for the lease.
 *
 * A CGROUP IS THE LEASE'S WHOLE when every process in it and below it is of the tree, and it stays so while it lives, since a helper whose parent has ended is adopted elsewhere. In a shared one, and one with no memory controller,
 * only the private memory (`RssAnon`) and swap of the lease's own processes count, which leaves out shared and tmpfs pages: it can read low and never charges the lease with somebody else's memory. Their CPU time is
 * that of each process and of the children it has reaped (HEY-616), so a command in a person's shell, whose cgroup is the shell's, has a figure too. The `agent` and
 * `commands` groups of a run's scope are always shared (HEY-612), and so is its bare scope (HEY-676).
 */
import { join } from "node:path";

import { attemptAsync } from "../../../../lib/attempt.ts";
import { isScopeSubGroup, unitNameOfCgroup } from "../../../run-scope/commands-limit.ts";
import { isBareScope } from "../../../run-scope/end-left-scopes/scope-names.ts";
import type { ProcSeams } from "../../host-readings/run-processes.types.ts";
import type { CgroupUse, TreeLook } from "../lease-trees.types.ts";
import { CGROUP_ROOT, privateUse, wholeUse } from "./memory-figures.ts";
import { listedOrGone, processUsec, readOrGone, strangerParentOf } from "./proc-reading.ts";

/** What `cgroup`, in which the processes `own` of the tree of `look` run, holds for the lease; null when it is gone. */
export async function cgroupUse(look: TreeLook, cgroup: string, own: readonly number[]): Promise<CgroupUse | null> {
  const isWhole = await wholeness(look, cgroup);
  if (isWhole === null) return null;
  const read = isWhole ? await wholeUse(look.procs, cgroup) : "no memory figures";
  if (read !== "no memory figures") return read;
  return { ...(await privateUse(look.procs, own)), cgroup, usec: await processUsec(look.procs, own), isWhole: false };
}

/** Whether every process in `cgroup` is of the tree of `look`, or it was seen so before; null when it is gone. A group of a run's scope never is, nor its bare scope: each lives as long as the run and holds other commands later (HEY-612, HEY-676). */
async function wholeness(look: TreeLook, cgroup: string): Promise<boolean | null> {
  const pids = await pidsIn(look.procs, cgroup);
  if (pids === null) {
    look.seen.delete(cgroup);
    return null;
  }
  const isWhole = !isLongLived(cgroup) && (look.seen.has(cgroup) || (await areAllOfTree(look, pids)));
  if (isWhole) look.seen.add(cgroup);
  return isWhole;
}

/** Whether `cgroup` is a group of a run's scope or its bare scope. PURE. */
const isLongLived = (cgroup: string): boolean => isScopeSubGroup(cgroup) || isBareScope(unitNameOfCgroup(cgroup));

/** The pids in `cgroup` and below it as `procs` read them, or null when it is gone. THROWS when it cannot be read. */
async function pidsIn(procs: ProcSeams, cgroup: string): Promise<number[] | null> {
  const directory = join(CGROUP_ROOT, cgroup);
  const own = await readOrGone(procs, join(directory, "cgroup.procs"));
  const names = own === null ? null : await listedOrGone(procs, directory);
  if (own === null || names === null) return null;
  const below = await Promise.all(names.map((name) => pidsIn(procs, join(cgroup, name))));
  const listed = own.split("\n").filter((line) => /^\d+$/.test(line)).map(Number);
  return [...listed, ...below.flatMap((pids) => pids ?? [])];
}

/** Whether each of the `pids` is of the tree of `look`. */
async function areAllOfTree(look: TreeLook, pids: readonly number[]): Promise<boolean> {
  for (const pid of pids) {
    if (!(await isOfTree(look, pid))) return false;
  }
  return true;
}

/** Whether `pid`, listed in a cgroup, is of the tree of `look`, or started after `/proc` was listed under one that is. A process that is gone or ended is nobody's, so it is taken to be. */
async function isOfTree(look: TreeLook, pid: number): Promise<boolean> {
  const { procs, processes, tree } = look;
  if (tree.members.has(pid)) return true;
  if (processes.has(pid)) return processes.get(pid)?.ended === true;
  const parent = await strangerParentOf(procs, pid);
  if (parent === null) return !(await isThere(procs, pid));
  return parent.ended || isOfTree(look, parent.ppid);
}

/** Whether `pid` still has a `stat` that `procs` read, or are refused. */
async function isThere(procs: ProcSeams, pid: number): Promise<boolean> {
  const read = await attemptAsync(() => readOrGone(procs, join(procs.procRoot, String(pid), "stat")));
  return !read.ok || read.value !== null;
}
