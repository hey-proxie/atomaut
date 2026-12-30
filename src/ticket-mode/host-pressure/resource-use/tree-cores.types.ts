import type { Lease } from "../../jobserver/index.types.ts";
import type { HostSample, TreeCores } from "../sample.types.ts";
import type { LeaseUses } from "./lease-trees.types.ts";

/** What a watch over the trees reads of each lease. */
export type WatchedLease = Pick<Lease, "id" | "parked" | "detached">;

/** Takes a host sample with what each lease's tree holds, and the leases, and returns it with the cores each tree used outside its lease's own scope added. */
export type WatchTrees = (sample: HostSample, leases: readonly WatchedLease[]) => HostSample;

/** The CPU time a lease's tree had added up to at a look. */
export type TreeAt = Readonly<{ at: number; usec: number }>;

/** What is kept of one lease between looks: its added up readings, and the CPU time of each cgroup at the last look, and whether that look left any out. */
export type TreeHistory = Readonly<{ readings: readonly TreeAt[]; cgroups: ReadonlyMap<string, number>; isPartial: boolean }>;

/** When a look was, and the host's cores. */
export type LookTime = Readonly<{ at: number; cores: number }>;

/** What a look could read of one lease's tree. */
export type ReadUse = Exclude<LeaseUses[string], { unread: true }>;

/** What is kept of a lease after a look, and whether what one of its cgroups used cannot be told. */
export type TreeAdded = Readonly<{ history: TreeHistory; isUnplaced: boolean }>;

/** One look at one lease's tree: what was read of it, when, on how many cores, and what was kept of it before. */
export type TreeCoresLook = Readonly<{ use: LeaseUses[string] | undefined; at: number; cores: number; before: TreeHistory | undefined }>;

/** What one look says of a lease, and what is kept of it for the next. */
export type TreeCoresSeen = Readonly<{ history?: TreeHistory; used?: TreeCores }>;

/** The leases the ledger holds at the look of an index. */
export type LeasesAt = (look: number) => readonly WatchedLease[];
