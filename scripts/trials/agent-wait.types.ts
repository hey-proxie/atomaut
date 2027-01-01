import type { ChildProcess } from "node:child_process";

/** A made-up run to make: the slice it is made in, the CPUs it is pinned to, its name, and whether it is made as a release before HEY-676 made one. */
export type MadeRun = Readonly<{ slice: string; cpus: string; name: string; isAsBefore?: boolean }>;

/** A run that was made: its shell, which takes a command on each line of its input, its scope's name and cgroup directory, its bare scope's directory where it has one, and what the shell has printed. */
export type Run = Readonly<{ shell: ChildProcess; unit: string; scope: string; own: string; bare: string | null; said: () => string }>;

/** What the stand-in of an agent waited: the time beyond its sleep and work, by percentile, and what the scheduler counted it as waiting, each in ms. */
export type Waits = Readonly<{ p50: number; p95: number; p99: number; scheduledPerSecond: number }>;

/** Where a run or a check of the trial is made: its slice and the CPUs it is pinned to. */
export type Place = Pick<MadeRun, "slice" | "cpus">;

/** How a check ended and how long it took. */
export type Checked = Readonly<{ status: number | null; seconds: number }>;

/** A reading: the CPUs, for how long the stand-in ran, and the check to time, if one was given. */
export type Reading = Readonly<{ cpus: string; seconds: number; check: string | undefined }>;
