import type { HostSample } from "../sample.types.ts";

/** The processors' time since the host booted, in the kernel's ticks: all of it, and the part that was not idle. */
export type ProcessorTicks = Readonly<{ busy: number; total: number }>;

/** What `/proc/stat` says: the processors' time, and the tasks runnable as it was read. */
export type ProcessorStat = Readonly<{ ticks: ProcessorTicks; runnable: number | null }>;

/** One reading of the processors' time, and when. */
export type TicksAt = Readonly<{ at: number; ticks: ProcessorTicks }>;

/** Gives a sample the share of the processors in use over the last looks. */
export type WatchProcessors = (sample: HostSample) => HostSample;
