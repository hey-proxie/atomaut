import type { Peak } from "../../host-pressure/resource-use/peaks.types.ts";
import type { Ask, Ledger } from "../index.types.ts";

/** A peak whose command's lease held jobs, so it can be judged by the job. */
export type MeasuredPeak = Peak & Readonly<{ jobs: number }>;

/** What a test run is sized for: its `workers`, the `margin` over a peak, and the `leastBytes` its ask names. */
export type WorkerSizing = Readonly<{ workers: number; margin: number; leastBytes?: number }>;

/** How many `workers` a test run is sized for, and the rule (`size`) that sizes it from its peaks. */
export type ByWorkers = Readonly<{ workers: number; size: (kept: readonly MeasuredPeak[], sizing: WorkerSizing) => number }>;

/** What a kept peak says a test run takes. */
export type PeakFigure = (peak: MeasuredPeak) => number;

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

/** The jobs asked about, and the leases they are to fit beside. */
export type NeededSizing = JobsOf & Readonly<{ ledger: Ledger }>;

/** The ask a command makes again, and the jobs it is for. */
export type AskedAgain = Readonly<{ again: Ask; jobs: number }>;
