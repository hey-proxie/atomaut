import type { HostSample } from "../sample.types.ts";

/** Takes a host sample and returns it with the cores each scope used added. */
export type WatchScopes = (sample: HostSample) => HostSample;

/** The quota periods a scope has counted, and those it was throttled in, where it has them. */
export type Periods = { periods?: number; throttled?: number };

/** One reading of a scope's CPU time, and of its quota periods, and when it was read. */
export type CpuAt = Periods & { at: number; cpuUsec: number };

/** The latest reading of a scope's CPU time, null when it cannot be read. */
export type LatestCpu = Readonly<{ at: number; cpuUsec: number | null; periods?: number; throttled?: number }>;
