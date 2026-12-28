import type { Lease, Look, ReadLook } from "./index.types.ts";

/** What the running rule reads: the host with its leases, and the time now. */
export type ReturnSeen = Readonly<{ look: Look; now: number }>;

/** The same on a host that can be read. */
export type ReadSeen = Readonly<{ look: ReadLook; now: number }>;

/** A lease whose booking follows what its command uses: one that gives back and whose scope has been seen. */
export type Returning = Lease & Readonly<{ scope: string; peakBytes: number }>;

/** What a lease's booking is worked out over: the `most` jobs it has held, the `share` of them it holds now, and the bytes it is `allowed` for the most. */
export type Booking = Readonly<{ most: number; share: number; allowed: number }>;

/** A lease whose scope has been seen. */
export type Peaked = Lease & Readonly<{ peakBytes: number }>;
