import type { ProcSeams } from "./run-processes.types.ts";
import type { ScopeSample } from "./sample.types.ts";

/** What the runnable processes are read through: the cgroup directories and the `/proc` files. */
export type RunnableSeams = Pick<ProcSeams, "read" | "children" | "procRoot">;

/** The runnable processes of one scope, and how many of them are pinned to fewer CPUs than the host has. */
export type Runnable = Readonly<{ runnable: number; pinned: number }>;

/** A run with its runnable processes. */
export type RunnableRun = Readonly<{ unit: string; runnable: number }>;

/** What decides whether a scope is held to a share: the cores of its quota, when it has one, what was read of its processes, and the host's cores. */
export type Share = Readonly<{ quota: number | null; counted: Runnable | null; cores: number }>;

/** Scopes as a sample has them, by which a run is judged. */
export type HeldScopes = readonly ScopeSample[];
