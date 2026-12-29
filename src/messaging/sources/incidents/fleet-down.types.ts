/** The fleet-watch state, as the down reading takes it: each worker's name to the time it went non-ready, and when the file was written. */
export type FleetDownReading = { state: Record<string, number | string>; writtenAt?: number | string; };

/** The fleet-watch state before it is checked: any value of either field. */
export type UncheckedFleetState = { state?: unknown; writtenAt?: unknown };
