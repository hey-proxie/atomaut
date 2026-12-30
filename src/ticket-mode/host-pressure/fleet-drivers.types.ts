import type { RunProcess } from "./host-readings/run-processes.types.ts";
import type { HostSample } from "./sample.types.ts";

/** What the guard reads: the processes of the scopes named, the argv of the client, and whether a run's current outcome declares a fleet job wait that has not ended. */
export type FleetSeams = Readonly<{
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  fleetCommand: () => readonly string[];
  waitsOnJob: (unit: string) => boolean;
  now: () => number;
}>;

/** What the relief asks of the guard: a look at each sample of the host, and whether a run is protected at a time. */
export type FleetWatch = Readonly<{ look: (sample: HostSample) => Promise<void>; protects: (unit: string, at: number) => boolean }>;

/** A read that takes time and gives its result. */
export type TimedRead<T> = () => Promise<T>;
