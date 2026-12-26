import type { HostMemory } from "../host-memory/reading.types.ts";
import type { Psi } from "./psi.types.ts";
import type { MemorySeams } from "../host-memory/reading.types.ts";

export type Resource = "memory" | "cpu" | "io";

/** One scope of the runs' slice: its own name, the run's unit it counts to, what it holds now (as a service's, the page cache and reclaimable slab left out, HEY-290), the CPU time it has used (null when it cannot be read), and what of it is swapped out (0 when the kernel does not say, HEY-246). `cores` is what it used lately, CPU time over wall time, once a watch over the looks has seen it twice (`scope-use.ts`, HEY-446). */
export type ScopeSample = Readonly<{ scope: string; unit: string; bytes: number; cpuUsec: number | null; swapBytes: number; cores?: number }>;

/** A service outside the runs' slice: its unit's name, what it holds now (the page cache and reclaimable slab the kernel counts as available left out), and the most it has lately used, which is what it uses now until a watch over the looks raises it (`services.ts`). */
export type ServiceSample = Readonly<{ service: string; bytes: number; recentBytes: number }>;

/** The host at `at`, when it can be read. */
export type HostSample = HostMemory & Readonly<{ at: number; psi: Readonly<Record<Resource, Psi>>; load: number; cores: number; scopes: readonly ScopeSample[]; services: readonly ServiceSample[] }>;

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
}>;

/** Where the services under a directory are walked from: the seams to read with and the runs' slice. */
export type ServiceWalk = { seams: MemorySeams; runs: string };

/** A run's unit with the memory its scopes hold. */
export type UnitUsage = { unit: string; bytes: number };
