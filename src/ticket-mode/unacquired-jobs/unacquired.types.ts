import type { CiJob } from "../../plugins/contracts/code-host.ts";

/** The jobs of a run whose attempt ended at `end`. */
export type JobsEndedAt = (end: number) => readonly CiJob[];

/** A way a job can stand when a run is read, and whether its count of tries is kept. */
export type CountedJob = Readonly<{ name: string; over: Partial<CiJob>; kept: boolean }>;
