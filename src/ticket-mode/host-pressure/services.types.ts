import type { HostSample } from "./sample.types.ts";

/** Takes a host sample and returns it with the services' history added. */
export type WatchSample = (sample: HostSample) => HostSample;

/** What a watch remembers of one service: what it last used, the least it held since its last spike ended, the spike under way (its peak, when it reached it, and since when it has been under the midpoint), and the spikes that ended. */
export type ServiceTrack = Readonly<{
  bytes: number;
  base: number;
  open: Readonly<{ peak: number; peakAt: number; quietSince: number | null }> | null;
  spikes: readonly Readonly<{ endedAt: number; peak: number }>[];
}>;

/** A lease, which names the service it is for. */
export type ServiceLease = { service?: string };
