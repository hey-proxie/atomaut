// @ts-check
/**
 * What each lease's process tree holds (HEY-584, `docs/adr/0045-a-leases-memory-is-that-of-its-process-tree.md`): the descendants of its holder, by the parent links of one listing of `/proc`, and every cgroup they run in. A
 * command that starts its work in a scope of its own (`systemd-run --user --scope`) is otherwise read as the little its own scope holds.
 *
 * A CGROUP IS THE LEASE'S WHOLE when every process in it and below it is of the tree, and it stays so while it lives, since a helper whose parent has ended is adopted elsewhere. In a shared one, and one with no memory controller,
 * only the private memory (`RssAnon`) and swap of the lease's own processes count, which leaves out shared and tmpfs pages: it can read low and never charges the lease with somebody else's memory. The `agent` and
 * `commands` groups of a run's scope are always shared (HEY-612).
 *
 * GONE IS NOT UNREAD: a process or cgroup that ends during the look is left out. Anything else that cannot be read makes the lease's use unread for this look, never 0.
 */
import { basename, dirname, join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import { isOfLease } from "../jobserver/lease-parts.ts";
import { isScopeSubGroup, unitNameOfCgroup } from "../run-scope/commands-limit.ts";
import type { CgroupCpu, CgroupUse, Counting, LeaseUse, LeaseUses, Parent, PlacedProcess, Processes, Reader, ReadTrees, Tree, TreeCgroups, TreeFigures, TreeLease, TreeLook } from "./lease-trees.types.ts";
import { parseStat } from "./run-processes.ts";
import type { ProcSeams } from "./run-processes.types.ts";
import { heldBytes } from "./sample.ts";

const CGROUP_ROOT = "/sys/fs/cgroup";

/** How many processes are read at once: every process of the host at once would run out of file descriptors. */
const AT_ONCE = 64;

const GONE = new Set(["ENOENT", "ESRCH", "ENODEV"]);
const REFUSED = new Set(["EACCES", "EPERM"]);

const UNREAD: LeaseUse = { unread: true };

/** A reader over `procs` that keeps, between looks, which cgroups it has seen to be a lease's whole. It never rejects. */
export function leaseTrees(procs: ProcSeams): ReadTrees {
  const reader: Reader = { procs, whole: new Map() };
  return (leases) => readTrees(reader, leases);
}

/** What the tree of each of the `leases` that has one holds, as `reader` reads it. */
async function readTrees(reader: Reader, leases: readonly TreeLease[]): Promise<LeaseUses> {
  forgetEnded(reader, leases);
  const live = leases.filter((lease) => lease.parked === undefined && lease.detached !== true);
  if (live.length === 0) return {};
  const listed = await attemptAsync(() => processesOf(reader.procs, new Set(live.map((lease) => lease.pid))));
  if (!listed.ok) return Object.fromEntries(live.map((lease) => [lease.id, UNREAD]));
  const holders = new Set(leases.filter((lease) => lease.detached !== true).map((lease) => lease.pid));
  const trees = treesOf(listed.value, live, holders);
  const uses = await Promise.all(trees.map(async (tree) => [tree.lease.id, await useOfTree({ procs: reader.procs, processes: listed.value, tree, leases, seen: seenOf(reader, tree.lease.id) })] as const));
  return Object.fromEntries(uses.flatMap(([id, use]) => (use === null ? [] : [[id, use] as const])));
}

/** Drop from what was seen `whole` of each lease that is in `leases` no more. */
function forgetEnded({ whole }: Reader, leases: readonly TreeLease[]): void {
  const ids = new Set(leases.map((lease) => lease.id));
  const ended = whole.keys().filter((id) => !ids.has(id)).toArray();
  for (const id of ended) whole.delete(id);
}

/** The cgroups seen to be `whole` of the lease `id`. */
function seenOf({ whole }: Reader, id: string): Set<string> {
  const seen = whole.get(id) ?? new Set<string>();
  whole.set(id, seen);
  return seen;
}

/** Every process of the host with its parent, read through `procs`. THROWS when `/proc` cannot be listed, or one of the `holders` cannot be read. */
async function processesOf(procs: ProcSeams, holders: ReadonlySet<number>): Promise<Processes> {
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

/** The parent of `pid` as `procs` read it, or null when it is gone. THROWS when it cannot be read. */
async function parentOf(procs: ProcSeams, pid: number): Promise<Parent | null> {
  const text = await readOrGone(procs, join(procs.procRoot, String(pid), "stat"));
  const stat = text === null ? null : parseStat(text);
  return stat === null ? null : { ppid: stat.ppid, ended: /\) [ZX] [^)]*$/.test(text ?? "") };
}

/** As {@link parentOf} of a `pid` that is no holder, read through `procs`: one that is refused is left out too, since whose it is cannot then be told. */
async function strangerParentOf(procs: ProcSeams, pid: number): Promise<Parent | null> {
  const read = await attemptAsync(() => parentOf(procs, pid));
  if (read.ok) return read.value;
  if (REFUSED.has(codeOf(read.error))) return null;
  throw read.error;
}

/** The text of `path` read through `procs`, or null when what it belongs to is gone. THROWS when it cannot be read for another reason. */
async function readOrGone(procs: ProcSeams, path: string): Promise<string | null> {
  const read = await attemptAsync(() => procs.read(path));
  if (read.ok) return read.value;
  if (GONE.has(codeOf(read.error))) return null;
  throw read.error;
}

/** The code of the system `error`, or "". PURE. */
const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? "";

/** The tree of each of the `leases` whose holder is in `processes`: a process under two of the `holders`, a parked lease's among them, is the nearer one's. PURE. */
function treesOf(processes: Processes, leases: readonly TreeLease[], holders: ReadonlySet<number>): Tree[] {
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

/** What the tree of `look` holds, unread when it cannot be read, or null for nothing. */
async function useOfTree(look: TreeLook): Promise<LeaseUse | null> {
  const read = await attemptAsync(() => useOf(look));
  return read.ok ? read.value : UNREAD;
}

/** What the tree of `look` holds beyond its lease's own scope, or null for nothing. THROWS when it cannot be read. */
async function useOf(look: TreeLook): Promise<LeaseUse | null> {
  const found = await cgroupsOfTree(look);
  const counted = await countedOf(look, found);
  const inRun = await inRunOf(look, found);
  if (counted.length > 0) return { ...useFrom(counted, found.holders), ...(inRun !== null && { inRun }) };
  return inRun === null ? null : { ...useFrom(counted, found.holders), inRun, isRunOnly: true };
}

/**
 * The private memory and swap, as `procs` read them, of the processes of the `tree`, by `byCgroup`, in the scopes of the run of its lease when that has no scope and they are not one of the `leases`' own, or null where none is. The ledger counts them in the run's growth, so they are no part of what the
 * lease uses, and they are added to what it is learnt at, which is else a part of it.
 */
async function inRunOf({ procs, tree, leases }: TreeLook, { byCgroup }: TreeCgroups): Promise<TreeFigures | null> {
  const isOfRun = (cgroup: string): boolean => isRunScope(tree.lease, unitNameOfCgroup(cgroup)) && leases.every((lease) => !isOfLease(unitNameOfCgroup(cgroup), lease.scope));
  const pids = [...byCgroup].filter(([cgroup]) => isOfRun(cgroup)).flatMap(([, own]) => own);
  return pids.length === 0 ? null : privateUse(procs, pids);
}

/** The cgroup of each living process of the tree of `look`, and the holder's own. THROWS when one cannot be read. */
async function cgroupsOfTree(look: TreeLook): Promise<TreeCgroups> {
  const living = look.tree.members.values().filter((pid) => look.processes.get(pid)?.ended !== true).toArray();
  const found = await Promise.all(living.map(async (pid) => ({ pid, cgroup: await cgroupOf(look.procs, pid) })));
  const placed = found.filter((each): each is PlacedProcess => each.cgroup !== null);
  const byCgroup = new Map(Map.groupBy(placed, (each) => each.cgroup).entries().map(([cgroup, all]) => [cgroup, all.map((each) => each.pid)]));
  return { byCgroup, holders: placed.find((each) => each.pid === look.tree.lease.pid)?.cgroup ?? null };
}

/** The cgroup of `pid` as `procs` read it, or null when it or its cgroup is gone. THROWS when it cannot be read, or the host has no cgroup of version 2. */
async function cgroupOf(procs: ProcSeams, pid: number): Promise<string | null> {
  const text = await readOrGone(procs, join(procs.procRoot, String(pid), "cgroup"));
  if (text === null) return null;
  const cgroup = /^0::(.*)$/m.exec(text)?.[1];
  if (cgroup === undefined) throw new Error(`process ${pid} is in no cgroup of version 2`);
  return cgroup.endsWith(" (deleted)") ? null : cgroup;
}

/** What each cgroup of the tree of `look` holds that is this lease's to count, of those in `byCgroup`, with the holder's own (`holders`), and those seen whole before: the shallowest first, so none is counted twice. */
async function countedOf(look: TreeLook, { byCgroup, holders }: TreeCgroups): Promise<CgroupUse[]> {
  const candidates = [...new Set(byCgroup.keys()).union(look.seen)].toSorted((a, b) => a.length - b.length);
  const whole = new Set<string>();
  const counted: CgroupUse[] = [];
  const isOurs = (cgroup: string): boolean => !isCountedElsewhere(look, cgroup, holders) && !isBelow(look, cgroup, whole);
  for (const cgroup of candidates) {
    if (isOurs(cgroup)) await count({ counted, whole }, cgroupUse(look, cgroup, byCgroup.get(cgroup) ?? []));
  }
  return counted;
}

/** Keep what `read` found among the `counted`, and its cgroup among the `whole` when it is that. */
async function count({ counted, whole }: Counting, read: Promise<CgroupUse | null>): Promise<void> {
  const use = await read;
  if (use === null) return;
  counted.push(use);
  if (use.isWhole) whole.add(use.cgroup);
}

/**
 * Whether what `cgroup` holds is counted already, or is not that of the lease of the `tree` among the `leases`: its own scope and its parts, another lease's, the holder's (`holders`) when the lease has a scope, and the scopes of the run of a lease with none.
 * PURE.
 */
function isCountedElsewhere({ tree, leases }: TreeLook, cgroup: string, holders: string | null): boolean {
  const { scope, unit } = tree.lease;
  const name = unitNameOfCgroup(cgroup);
  if (leases.some((lease) => isOfLease(name, lease.scope))) return true;
  return scope === undefined ? isRunScope({ scope, unit }, name) : cgroup === holders;
}

/** Whether the cgroup `name` is a scope of the run of a lease of `unit` with no `scope` of its own. PURE. */
const isRunScope = ({ scope, unit }: Pick<TreeLease, "scope" | "unit">, name: string): boolean => scope === undefined && unit !== null && RUN_SCOPE.exec(name)?.[1] === unit;

/** Whether `cgroup` lies below one of `whole`, or below a scope that one of the `leases` names, which holds what is under it. PURE. */
function isBelow({ leases }: TreeLook, cgroup: string, whole: ReadonlySet<string>): boolean {
  for (let parent = dirname(cgroup); parent !== "/" && parent !== "."; parent = dirname(parent)) {
    if (whole.has(parent) || leases.some((lease) => isOfLease(basename(parent), lease.scope))) return true;
  }
  return false;
}

/** The `counted` cgroups as a lease's use, the holder's own (`holders`) apart. A shared cgroup of the holder's has no CPU time and leaves no mark: it holds the waiting shell, not the work. PURE. */
function useFrom(counted: readonly CgroupUse[], holders: string | null): LeaseUse {
  const own = counted.filter((each) => each.cgroup === holders);
  const others = counted.filter((each) => each.cgroup !== holders);
  const cpu = counted.filter((each): each is CgroupUse & CgroupCpu => each.usec !== null).map(({ cgroup, usec }) => ({ cgroup, usec }));
  const isCpuPartial = others.some((each) => each.usec === null);
  return { holder: sumOf(own), outside: sumOf(others), cpu, isElsewhere: others.length > 0, ...(isCpuPartial && { isCpuPartial }) };
}

/** What `all` hold together. PURE. */
const sumOf = (all: readonly TreeFigures[]): TreeFigures => ({ bytes: all.reduce((sum, each) => sum + each.bytes, 0), swapBytes: all.reduce((sum, each) => sum + each.swapBytes, 0) });

/** What `cgroup`, in which the processes `own` of the tree of `look` run, holds for the lease; null when it is gone. */
async function cgroupUse(look: TreeLook, cgroup: string, own: readonly number[]): Promise<CgroupUse | null> {
  const isWhole = await wholeness(look, cgroup);
  if (isWhole === null) return null;
  const read = isWhole ? await wholeUse(look.procs, cgroup) : "no memory figures";
  if (read !== "no memory figures") return read;
  return { ...(await privateUse(look.procs, own)), cgroup, usec: null, isWhole: false };
}

/** Whether every process in `cgroup` is of the tree of `look`, or it was seen so before; null when it is gone. A group of a run's scope never is: it lives as long as the run and holds other commands later (HEY-612). */
async function wholeness(look: TreeLook, cgroup: string): Promise<boolean | null> {
  const pids = await pidsIn(look.procs, cgroup);
  if (pids === null) {
    look.seen.delete(cgroup);
    return null;
  }
  const isWhole = !isScopeSubGroup(cgroup) && (look.seen.has(cgroup) || (await areAllOfTree(look, pids)));
  if (isWhole) look.seen.add(cgroup);
  return isWhole;
}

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

/** The directories of `directory` as `procs` list them, or null when it is gone. THROWS when it cannot be listed. */
async function listedOrGone(procs: ProcSeams, directory: string): Promise<readonly string[] | null> {
  const listed = await attemptAsync(() => procs.children(directory));
  if (listed.ok) return listed.value;
  if (GONE.has(codeOf(listed.error))) return null;
  throw listed.error;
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

/** What the whole `cgroup` holds as `procs` read it, read as a scope is; null when it is gone. */
async function wholeUse(procs: ProcSeams, cgroup: string): Promise<CgroupUse | "no memory figures" | null> {
  const read = (file: string): Promise<string | null> => readOrGone(procs, join(CGROUP_ROOT, cgroup, file));
  const [current, stat, swap, cpu] = await Promise.all([read("memory.current"), read("memory.stat"), read("memory.swap.current"), read("cpu.stat")]);
  if (current === null) return "no memory figures";
  if (stat === null) return null;
  if (!/^\d+\s*$/.test(current)) throw new Error(`the memory of ${cgroup} cannot be read`);
  const usage = /^usage_usec (\d+)$/m.exec(cpu ?? "")?.[1];
  return { cgroup, bytes: heldBytes(Number(current), stat), swapBytes: Number(swap ?? 0), usec: usage === undefined ? null : Number(usage), isWhole: true };
}

/** The private memory and the swap of the processes `pids`, as `procs` read them. */
async function privateUse(procs: ProcSeams, pids: readonly number[]): Promise<TreeFigures> {
  const statuses = await Promise.all(pids.map((pid) => readOrGone(procs, join(procs.procRoot, String(pid), "status"))));
  return sumOf(statuses.map((status) => ({ bytes: kilobytesOf(status ?? "", "RssAnon"), swapBytes: kilobytesOf(status ?? "", "VmSwap") })));
}

/** The bytes of the line `name` of a `/proc/<pid>/status` text `status`, 0 for one it does not have. PURE. */
const kilobytesOf = (status: string, name: string): number => Number(new RegExp(String.raw`^${name}:\s+(\d+) kB$`, "m").exec(status)?.[1] ?? 0) * 1024;
