/** Reads the status text of one fleet job, by its ID. */
export type FleetJobStatusRead = (id: string) => Promise<string>;

/** An error from a child process, which says whether it was killed for running too long. */
export type KilledError = { killed?: boolean };
