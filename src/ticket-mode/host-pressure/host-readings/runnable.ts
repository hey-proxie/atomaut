// @ts-check
/**
 * The runnable processes of a scope or a service (HEY-451): how many it has, and whether it is held to a share of the host, so that its waiting is not the host's. A leaf: the host's sample reads through it.
 *
 * A SCOPE, OR A SERVICE, IS HELD to a share when its `cpu.max` has a quota under the host's cores, or when more than half of its runnable processes are pinned to fewer CPUs than the host has.
 *
 * A PROCESS IS COUNTED BY ITS MAIN THREAD, one read each: reading every thread would cost thousands of reads per look on a loaded host. A run whose worker threads do the work is under-counted and not taken for held.
 */
import { join } from "node:path";

import { attemptAsync } from "../../../lib/attempt.ts";
import { groupBy } from "../../../lib/values/group-by.ts";
import { pidsUnder } from "./run-processes.ts";
import type { Runnable, RunnableRun, RunnableSeams, SampleScopes, Share } from "./runnable.types.ts";

/** The cores the `cpu.max` text `text` allows, or null for no quota or a text that says none. PURE. */
export function quotaCores(text: string): number | null {
  const found = /^(\d+) (\d+)/.exec(text);
  return found === null || Number(found[2]) === 0 ? null : Number(found[1]) / Number(found[2]);
}

/** Whether a scope with this `share` is held to it. PURE. */
export function isHeldToShare(share: Share): boolean {
  const { quota, counted, cores } = share;
  return (quota !== null && quota < cores) || (counted !== null && counted.pinned * 2 > counted.runnable);
}

/** The runnable processes of the scope at `directory`, on a host of `cores`, as `seams` read them. A process that ends while it is read is left out. Never rejects. */
export async function readRunnable(seams: RunnableSeams, directory: string, cores: number): Promise<Runnable> {
  const statuses = await statusesOf(seams, directory);
  const running = statuses.filter((status) => /^State:\s+R/m.test(status));
  return { runnable: running.length, pinned: running.filter((status) => isPinned(status, cores)).length };
}

/** The `/proc/<pid>/status` of each process of the scope at `directory`, as `seams` read them: empty for one that ended. */
async function statusesOf(seams: RunnableSeams, directory: string): Promise<string[]> {
  const listed = await attemptAsync(() => pidsUnder(seams, directory));
  return Promise.all((listed.ok ? listed.value : []).map(async (pid) => {
    const status = await attemptAsync(() => seams.read(join(seams.procRoot, String(pid), "status")));
    return status.ok ? status.value : "";
  }));
}

/** Whether the process of this `status` is allowed fewer CPUs than the host's `cores`. PURE. */
function isPinned(status: string, cores: number): boolean {
  const list = /^Cpus_allowed_list:\s+(\S+)/m.exec(status)?.[1];
  return list !== undefined && cpuCount(list) < cores;
}

/** The number of CPUs the `Cpus_allowed_list` text `list` names, such as `0-3,8`. PURE. */
export function cpuCount(list: string): number {
  let count = 0;
  for (const range of list.split(",")) {
    const [from, to = from] = range.split("-").map(Number);
    count += to - from + 1;
  }
  return count;
}

/** The units of the runs of `scopes` that are held to a share: a run is when one of its scopes is. PURE. */
export const heldUnits = (scopes: SampleScopes): ReadonlySet<string> => new Set(scopes.filter((scope) => scope.isHeld === true).map(({ unit }) => unit));

/** The run of `scopes` with the most runnable processes and their number, or null when no run has one. PURE. */
export function mostRunnable(scopes: SampleScopes): RunnableRun | null {
  const runs = [...groupBy(scopes, (scope) => scope.unit)].map(([unit, all]) => ({ unit, runnable: all.reduce((sum, scope) => sum + (scope.runnable ?? 0), 0) }));
  const most = runs.toSorted((a, b) => b.runnable - a.runnable)[0];
  return most === undefined || most.runnable === 0 ? null : most;
}
