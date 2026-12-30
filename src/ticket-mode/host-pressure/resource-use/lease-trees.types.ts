import type { Lease } from "../../jobserver/index.types.ts";
import type { ProcSeams } from "../host-readings/run-processes.types.ts";

/** What a lease's processes hold in some of the cgroups they run in. */
export type TreeFigures = Readonly<{ bytes: number; swapBytes: number }>;

/** The CPU time a cgroup of a lease's tree had used at a look. */
export type CgroupCpu = Readonly<{ cgroup: string; usec: number }>;

/**
 * What one look shows a lease's process tree to hold beyond the lease's own scope: what is in the `holder`'s own cgroup, what is in the `outside` ones, their CPU time, whether any other cgroup was counted (`isElsewhere`), and whether the CPU time of one of those is left out of `cpu` (`isCpuPartial`).
 * For a run's lease with no scope, `inRun` is what its processes hold in the run's own scopes, which is learnt and is no use of the lease; `isRunOnly` says nothing but that was found.
 * Or that it could not be read, so the lease's use is not seen.
 */
export type LeaseUse = Readonly<{ unread: true }> | Readonly<{ holder: TreeFigures; outside: TreeFigures; cpu: readonly CgroupCpu[]; isElsewhere: boolean; isCpuPartial?: true; inRun?: TreeFigures; isRunOnly?: true }>;

/** What the tree of each lease holds, by the lease's id. A lease with nothing to add has no entry. */
export type LeaseUses = Readonly<Record<string, LeaseUse>>;

/** What a tree is read for: of each lease, its holder, its run, its own scope and the service it is in. */
export type TreeLease = Pick<Lease, "id" | "pid" | "unit" | "scope" | "service" | "detached" | "parked">;

/** One process as `/proc/<pid>/stat` names it: its parent, and whether it has ended and is not yet reaped. */
export type Parent = Readonly<{ ppid: number; ended: boolean }>;

/** Every process of the host, by pid. */
export type Processes = Map<number, Parent>;

/** The processes of one lease: its holder and each of its descendants that no nearer holder has. */
export type Tree = Readonly<{ lease: TreeLease; members: ReadonlySet<number> }>;

/** What one cgroup of a lease's tree holds, and its CPU time when that is known. */
export type CgroupUse = TreeFigures & Readonly<{ cgroup: string; usec: number | null; isWhole: boolean }>;

/** Reads what the tree of each lease holds. */
export type ReadTrees = (leases: readonly TreeLease[]) => Promise<LeaseUses>;

/** What a reader reads through, and the cgroups it has seen to be each lease's whole. */
export type Reader = Readonly<{ procs: ProcSeams; whole: Map<string, Set<string>> }>;

/** One lease's tree at one look: the processes of the host, every lease, and the cgroups seen whole before. */
export type TreeLook = Readonly<{ procs: ProcSeams; processes: Processes; tree: Tree; leases: readonly TreeLease[]; seen: Set<string> }>;

/** The processes of a tree by the cgroup each is in, and the holder's own cgroup. */
export type TreeCgroups = Readonly<{ byCgroup: ReadonlyMap<string, readonly number[]>; holders: string | null }>;

/** What a look has counted so far, and the cgroups among it that are the lease's whole. */
export type Counting = { counted: CgroupUse[]; whole: Set<string> };

/** A process of a tree and the cgroup it is in. */
export type PlacedProcess = Readonly<{ pid: number; cgroup: string }>;
