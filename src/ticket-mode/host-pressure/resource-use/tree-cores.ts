// @ts-check
/**
 * What CPU each lease's process tree used outside the lease's own scope over the last {@link SCOPE_WINDOW_MS} (HEY-603). PURE, but for what {@link treeWatch} remembers.
 *
 * THE CPU TIME OF A LEASE'S CGROUPS IS ADDED UP AS ONE COUNTER, which rises at each look by what each cgroup used since the last one. A cgroup that has ended keeps what it added, so a command that makes one short scope
 * after another is not read as idle between them.
 *
 * A CGROUP FIRST SEEN counts from nothing when the lease was seen at the look before and its CPU time fits what the host's cores could use since then. Else it is old: its time is only where it starts, as is that of a counter that went down.
 *
 * A LOOK THAT MISSED SOME CPU TIME IS NOT COMPARED WITH: the figure starts again from that look, so time that passed unread is never read as none used. After one with CPU time left out, no cgroup first seen counts from nothing, since
 * it may be the one that was left out, with all it ever used.
 *
 * WHAT CANNOT BE TOLD IS "unseen", never 0: a tree that could not be read, one with CPU time left out (`isCpuPartial`), and one with a cgroup that has had one look only and cannot be counted from nothing.
 */
import type { TreeCores } from "../sample.types.ts";
import { SCOPE_WINDOW_MS } from "./scope-use.ts";
import type { LookTime, ReadUse, TreeAdded, TreeCoresLook, TreeCoresSeen, TreeHistory, WatchedLease, WatchTrees } from "./tree-cores.types.ts";

const USEC_PER_MS = 1000;

/** A watch over the trees of the leases: what each used outside its own scope goes into the sample as `treeCores`, by the lease's id. A lease with nothing running elsewhere has no entry. One that is gone, parked, detached or unread is forgotten. */
export function treeWatch(): WatchTrees {
  let history: ReadonlyMap<string, TreeHistory> = new Map();
  return (sample, leases) => {
    const seen = leases.filter(isFollowed).map(({ id }) => [id, lookedAt({ use: sample.leaseUses?.[id], at: sample.at, cores: sample.cores, before: history.get(id) })] as const);
    history = new Map(seen.flatMap(([id, look]) => (look.history === undefined ? [] : [[id, look.history] as const])));
    return { ...sample, treeCores: Object.fromEntries(seen.flatMap(([id, { used }]) => (used === undefined ? [] : [[id, used] as const]))) };
  };
}

/** Whether the tree of a lease is read at all: not for one that is `parked` or `detached`. PURE. */
const isFollowed = ({ parked, detached }: WatchedLease): boolean => parked === undefined && detached !== true;

/** What a look `at` a time, on a host of `cores`, says of a lease's tree by its `use` and what was kept `before`, and what to keep of it. PURE. */
function lookedAt({ use, at, cores, before }: TreeCoresLook): TreeCoresSeen {
  if (use !== undefined && "unread" in use) return { used: "unseen" };
  const { history, isUnplaced } = added(before, use, { at, cores });
  const used = isUnplaced || use?.isCpuPartial === true ? "unseen" : usedOver(history);
  return { history, ...(used !== undefined && { used }) };
}

/** `before` with the look `at` a time, on a host of `cores`, at what is in the `use`, and whether what one of its cgroups used since the last look cannot be told (`isUnplaced`). PURE. */
function added(before: TreeHistory | undefined, use: ReadUse | undefined, { at, cores }: LookTime): TreeAdded {
  const last = before?.readings.at(-1);
  const most = last === undefined || before?.isPartial === true ? -1 : cores * (at - last.at) * USEC_PER_MS;
  const cgroups = new Map((use?.cpu ?? []).map(({ cgroup, usec }) => [cgroup, usec]));
  const rises = cgroups.entries().map(([cgroup, usec]) => riseOf(usec, before?.cgroups.get(cgroup), most)).toArray();
  const usec = rises.reduce<number>((sum, rise) => sum + (rise ?? 0), last?.usec ?? 0);
  const isUnplaced = rises.includes(null);
  const isPartial = use?.isCpuPartial === true;
  const comparable = isUnplaced || isPartial ? [] : (before?.readings ?? []).filter((each) => at - each.at <= SCOPE_WINDOW_MS);
  return { history: { readings: [...comparable, { at, usec }], cgroups, isPartial }, isUnplaced };
}

/** What a cgroup at `usec` used since the last look, where it had `previous`; one not seen then used all of it when that is no more than `most`. Null when that cannot be told: an older one, or a counter that went down. PURE. */
function riseOf(usec: number, previous: number | undefined, most: number): number | null {
  if (previous !== undefined) return usec < previous ? null : usec - previous;
  return usec <= most ? usec : null;
}

/** The cores used over the `readings` of a history; "unseen" when a tree with `cgroups` has one reading only, and nothing when nothing runs or ran elsewhere. PURE. */
function usedOver({ readings, cgroups }: TreeHistory): TreeCores | undefined {
  const hasCgroups = cgroups.size > 0;
  const first = readings[0];
  const last = readings.at(-1);
  if (first === undefined || last === undefined || last.at <= first.at) return hasCgroups ? "unseen" : undefined;
  if (!hasCgroups && last.usec === first.usec) return undefined;
  return (last.usec - first.usec) / ((last.at - first.at) * USEC_PER_MS);
}
