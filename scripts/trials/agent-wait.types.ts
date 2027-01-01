import type { ChildProcess } from "node:child_process";

/** A made-up run to make: the slice it is made in, the CPUs it is pinned to, its name, and whether it is made as a release before HEY-676 made one. */
export type MadeRun = Readonly<{ slice: string; cpus: string; name: string; asBefore?: boolean }>;

/** A run that was made: its shell, which takes a command on each line of its input, its scope's cgroup directory and, where it has one, its bare scope's. */
export type Run = Readonly<{ shell: ChildProcess; unit: string; scope: string; own: string; bare: string | null; said: () => string }>;

/** What the stand-in of an agent waited: the time beyond its sleep and work, by percentile, and what the scheduler counted it as waiting, each in ms. */
export type Waits = Readonly<{ p50: number; p95: number; p99: number; scheduledPerSecond: number }>;
