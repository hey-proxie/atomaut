import type { HostSample } from "./sample.types.ts";

/** Takes a host sample and returns it with the services' history added. */
export type WatchSample = (sample: HostSample) => HostSample;

/** One reading of a service's memory and when it was read. */
export type BytesAt = { at: number; bytes: number };

/** A lease, which names the service it is for. */
export type ServiceLease = { service?: string };
