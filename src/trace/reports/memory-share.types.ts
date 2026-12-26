import type { ShareSeams } from "../../ticket-mode/jobserver/index.types.ts";

/** What is measured: the ingest, the process map, and one row's page. */
export type TraceJob = "ingest" | "map" | "row";

/** The largest peak of each day of one job. */
export type History = Record<string, number>;

/** What the lease is taken through: the jobserver, this process, the clock, the host's memory and the history's file. */
export type TraceShareDependencies = Readonly<{ seams: ShareSeams; env: NodeJS.ProcessEnv; pid: number; now: () => number; totalBytes: number; file: string }>;

/** A lease held: give it back with `close`, and say with `killed` that the kernel killed the job it was for. */
export type Held = Readonly<{ close: () => void; killed: (job: TraceJob) => void }>;

/** A lease put off, and why. */
export type PutOff = Readonly<{ putOff: string }>;

/** The inputs of what a lease needs: the file of the peaks, the clock and the host's memory. */
export type NeedInput = Readonly<{ file: string; now: () => number; totalBytes: number }>;

/** The inputs of keeping a peak: the file of the peaks and the time it is kept at. */
export type PeakRecord = Readonly<{ file: string; now: number }>;

/** The options of a test's world: whether the desk is served, the environment of the process, and the local estimate. */
export type WorldOptions = Readonly<{ served?: boolean; env?: NodeJS.ProcessEnv; localBytes?: number }>;
