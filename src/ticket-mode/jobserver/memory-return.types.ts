import type { Lease, ReadLook } from "./index.types.ts";

/** What the running rule reads: the host with its leases, and the time now. */
export type ReturnSeen = Readonly<{ look: ReadLook; now: number }>;

/** A lease whose booking follows what its command uses: one that gives back and whose scope has been seen. */
export type Returning = Lease & Readonly<{ scope: string; peakBytes: number }>;
