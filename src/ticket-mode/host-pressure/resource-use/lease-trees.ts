// @ts-check
/**
 * What each lease's process tree holds (HEY-584, `docs/adr/0045-a-leases-memory-is-that-of-its-process-tree.md`): the descendants of its holder, by the parent links of one listing of `/proc`, and every cgroup they run in. A
 * command that starts its work in a scope of its own (`systemd-run --user --scope`) is otherwise read as the little its own scope holds.
 */
import { basename, dirname, join } from "node:path";

import { attemptAsync } from "../../../lib/attempt.ts";
import { RUN_SCOPE } from "../../host-memory/reading.ts";
import { isOfLease } from "../../jobserver/booking/lease-parts.ts";
import { unitNameOfCgroup } from "../../run-scope/commands-limit.ts";
import type { ProcSeams } from "../host-readings/run-processes.types.ts";
import type { CgroupCpu, CgroupUse, Counting, LeaseUse, LeaseUses, PlacedProcess, Reader, ReadTrees, TreeCgroups, TreeFigures, TreeLease, TreeLook } from "./lease-trees.types.ts";
import { cgroupUse } from "./lease-trees/cgroup-use.ts";
import { privateUse, sumOf } from "./lease-trees/memory-figures.ts";
import { readOrGone } from "./lease-trees/proc-reading.ts";
import { processesOf, treesOf } from "./lease-trees/process-tree.ts";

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

/** The `counted` cgroups as a lease's use, the holder's own (`holders`) apart. A shared cgroup of the holder's is not marked as elsewhere: its figure is that of the lease's own processes in it (HEY-616). PURE. */
function useFrom(counted: readonly CgroupUse[], holders: string | null): LeaseUse {
  const own = counted.filter((each) => each.cgroup === holders);
  const others = counted.filter((each) => each.cgroup !== holders);
  const cpu = counted.filter((each): each is CgroupUse & CgroupCpu => each.usec !== null).map(({ cgroup, usec }) => ({ cgroup, usec }));
  const isCpuPartial = others.some((each) => each.usec === null);
  return { holder: sumOf(own), outside: sumOf(others), cpu, isElsewhere: others.length > 0, ...(isCpuPartial && { isCpuPartial }) };
}
