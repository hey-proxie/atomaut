// @ts-check
/** The processes of the host, and which of them are in each lease's tree. */
import type { ProcSeams } from "../../host-readings/run-processes.types.ts";
import type { Parent, Processes, Tree, TreeLease } from "../lease-trees.types.ts";
import { parentOf, strangerParentOf } from "./proc-reading.ts";

/** How many processes are read at once: every process of the host at once would run out of file descriptors. */
const AT_ONCE = 64;

/** Every process of the host with its parent, read through `procs`. THROWS when `/proc` cannot be listed, or one of the `holders` cannot be read. */
export async function processesOf(procs: ProcSeams, holders: ReadonlySet<number>): Promise<Processes> {
  const names = await procs.children(procs.procRoot);
  const pids = names.filter((name) => /^\d+$/.test(name)).map(Number);
  const processes: Processes = new Map();
  const add = (pid: number): Promise<void> => addProcess(processes, pid, holders.has(pid) ? parentOf(procs, pid) : strangerParentOf(procs, pid));
  for (let from = 0; from < pids.length; from += AT_ONCE) await Promise.all(pids.slice(from, from + AT_ONCE).map(add));
  return processes;
}

/** Keep in `processes` what `read` says of `pid`, when it is there. */
async function addProcess(processes: Processes, pid: number, read: Promise<Parent | null>): Promise<void> {
  const parent = await read;
  if (parent !== null) processes.set(pid, parent);
}

/** The tree of each of the `leases` whose holder is in `processes`: a process under two of the `holders`, a parked lease's among them, is the nearer one's. PURE. */
export function treesOf(processes: Processes, leases: readonly TreeLease[], holders: ReadonlySet<number>): Tree[] {
  const childrenOf = Map.groupBy(processes, ([, { ppid }]) => ppid);
  const living = leases.filter((lease) => processes.has(lease.pid));
  const firstOfEach = new Map(living.toReversed().map((lease) => [lease.pid, lease]));
  return firstOfEach.values().map((lease) => ({ lease, members: descendantsOf(lease.pid, childrenOf, holders) })).toArray();
}

/** `holder` and every process below it in `childrenOf` that no other of the `holders` has. PURE. */
function descendantsOf(holder: number, childrenOf: ReadonlyMap<number, readonly (readonly [number, Parent])[]>, holders: ReadonlySet<number>): ReadonlySet<number> {
  const members = new Set([holder]);
  const waiting = [holder];
  const isNew = (child: number): boolean => !holders.has(child) && !members.has(child);
  const take = (pid: number): void => {
    const below = (childrenOf.get(pid) ?? []).map(([child]) => child).filter(isNew);
    for (const child of below) members.add(child);
    waiting.push(...below);
  };
  for (let pid = waiting.pop(); pid !== undefined; pid = waiting.pop()) take(pid);
  return members;
}
