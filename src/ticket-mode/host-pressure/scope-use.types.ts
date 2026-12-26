import type { HostSample } from "./sample.types.ts";

/** Takes a host sample and returns it with the cores each scope used added. */
export type WatchScopes = (sample: HostSample) => HostSample;

/** One reading of a scope's CPU time and when it was read. */
export type CpuAt = { at: number; cpuUsec: number };

/** The latest reading of a scope's CPU time, null when it cannot be read. */
export type LatestCpu = Readonly<{ at: number; cpuUsec: number | null }>;
