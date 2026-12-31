import type { Peak } from "../../host-pressure/resource-use/peaks.types.ts";
import type { Ask } from "../index.types.ts";

/** A peak whose command's lease held jobs, so it can be judged by the job. */
export type MeasuredPeak = Peak & Readonly<{ jobs: number }>;

/** What a test run is sized for: its `workers`, the `margin` over a peak, and the `leastBytes` its ask names. */
export type WorkerSizing = Readonly<{ workers: number; margin: number; leastBytes?: number }>;

/** Whether this many jobs fit what is free. */
export type Fits = (jobs: number) => boolean;

/** What one job may use, of the jobs declared. */
export type PerJob = Readonly<{ allowed: number; declared: number }>;

/** A total of memory named for the jobs declared. */
export type TotalFor = Readonly<{ total: number; declared: number }>;

/** A total of memory and the jobs it is for. */
export type TotalJobs = Readonly<{ total: number; jobs: number }>;

/** The jobs asked about, and those a learnt total is shared over when the ask declared none. */
export type JobsOf = Readonly<{ jobs: number; basis: number }>;

/** The ask a command makes again, and the jobs it is for. */
export type AskedAgain = Readonly<{ again: Ask; jobs: number }>;
