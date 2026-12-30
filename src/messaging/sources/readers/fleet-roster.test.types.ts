/** How the two files fleet-watch writes are dated, and which workers are not ready in the state file. */
export type FleetFilesOptions = { notReady?: Record<string, number>; wroteAt?: number; stateWroteAt?: number; };
