import type { HostMemory, MemorySeams } from "../host-memory/reading.types.ts";
import type { ProcessorTicks } from "./host-readings/processor-use.types.ts";
import type { Psi } from "./host-readings/psi.types.ts";
import type { ProcSeams } from "./host-readings/run-processes.types.ts";
import type { LeaseUses } from "./resource-use/lease-trees.types.ts";

export type Resource = "memory" | "cpu" | "io";

/** One scope of the runs' slice: its own name, the run's unit it counts to, what it holds now (as a service's, the page cache and reclaimable slab left out, HEY-290), the CPU time it has used (null when it cannot be read), and what of it is swapped out (0 when the kernel does not say, HEY-246). `cores` is what it used lately, CPU time over wall time, once a watch over the looks has seen it twice (`scope-use.ts`, HEY-446). `periods` and `throttled` are the quota periods its `cpu.stat` counts and those it was stopped in, and `throttledShare` the part of the latter over that watch (HEY-501); `cpuSome` is its `cpu.pressure`; `quota` is the cores its `cpu.max` allows, absent when it has no quota (HEY-477); `runnable` and `isHeld` are its runnable processes and whether it is held to a share (`runnable.ts`, HEY-451). */
export type ScopeSample = Readonly<{ scope: string; unit: string; bytes: number; cpuUsec: number | null; swapBytes: number; cores?: number; periods?: number; throttled?: number; throttledShare?: number; cpuSome?: number; quota?: number; runnable?: number; isHeld?: boolean }>;

/** A service outside the runs' slice: its unit's name, what it holds now (the page cache and reclaimable slab the kernel counts as available left out), and `recentBytes`, the level it is held to have on its way back to: what it uses now until a watch over the looks raises it for a spike that is under way or repeated (`services.ts`, HEY-553). The field keeps its name because boards of other versions read it in `/api/host`. */
export type ServiceSample = Readonly<{ service: string; bytes: number; recentBytes: number; cpuSome?: number; isHeld?: boolean }>;

/** The cores a lease's process tree used outside the lease's own scope, or that they cannot be told. */
export type TreeCores = number | "unseen";

/** The host at `at`, when it can be read. `processors` is the time of `/proc/stat`, `runnable` its runnable tasks, and `inUse` the share of the processors in use over the last looks (`processor-use.ts`, HEY-451). `unreadServices` are the services left out of `services` because their `memory.stat` could not be read (HEY-553), and `unreadBytes` what each of those last used, once a watch over the looks has seen it: a lease it holds has still grown into that. `leaseUses` is what each lease's process tree holds beyond its own scope (`lease-trees.ts`, HEY-584), and `treeCores` the cores it used there (`tree-cores.ts`, HEY-603), which the jobserver adds. */
export type HostSample = HostMemory & Readonly<{ at: number; psi: Readonly<Record<Resource, Psi>>; load: number; cores: number; scopes: readonly ScopeSample[]; services: readonly ServiceSample[]; unreadServices?: readonly string[]; unreadBytes?: Readonly<Record<string, number>>; processors?: ProcessorTicks; runnable?: number; inUse?: number; leaseUses?: LeaseUses; treeCores?: Readonly<Record<string, TreeCores>> }>;

/** A service as one look found it: its figures, or only its name when its `memory.stat` could not be read. */
export type ServiceRead = ServiceSample | Readonly<{ service: string; unread: true }>;

/** A host that cannot be read: why, with what a local estimate is made of. */
export type UnreadSample = Readonly<{ at: number; unavailable: string; cores: number; freeBytes: number }>;

export type Sample = HostSample | UnreadSample;

/** What a sample reads through. The memory seams are `reading.ts`'s, so a test names a fake directory for the slice. */
export type SampleSeams = MemorySeams & Readonly<{
  pressure: (resource: Resource) => Promise<string>;
  load: () => number;
  cores: () => number;
  freeBytes: () => number;
  now: () => number;
  /** The text of `/proc/stat`. Absent or refused, the share of the processors in use is not known. */
  processorStat?: () => Promise<string>;
  /** The directories below a cgroup, without which no runnable process is read. */
  children?: ProcSeams["children"];
  /** How `/proc` is read for the process tree of each lease, without which a lease is read by its own scope alone (HEY-584). */
  procs?: ProcSeams;
}>;

/** Where the services under a directory are walked from: the seams to read with, the runs' slice, and what a service's processes are judged by. */
export type ServiceWalk = { seams: SampleSeams; runs: string; judged: Judged };

/** What a scope's processes are judged by: the host's cores, and whether they are read at this look. */
export type Judged = Readonly<{ cores: number; isAsked: boolean }>;

/** A run's unit with the memory its scopes hold. */
export type UnitUsage = { unit: string; bytes: number };
