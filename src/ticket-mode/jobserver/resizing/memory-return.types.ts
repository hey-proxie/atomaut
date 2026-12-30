import type { HostSample } from "../../host-pressure/sample.types.ts";
import type { Lease, Look, ReadLook } from "../index.types.ts";

/** What the running rule reads: the host with its leases, and the time now. */
export type ReturnSeen = Readonly<{ look: Look; now: number }>;

/** The same on a host that can be read. */
export type ReadSeen = Readonly<{ look: ReadLook; now: number }>;

/** A sample of the host, and when it is read. */
export type UseSeen = Readonly<{ sample: HostSample; now: number }>;

/** What the scopes of a lease held at each look of late, and since when they have been seen without a break. */
export type RecentUse = Readonly<{ since: number; looks: readonly Readonly<{ at: number; bytes: number }>[] }>;

/** A lease whose booking follows what its command uses: one that gives back and whose scope has been seen. */
export type Returning = Lease & Readonly<{ scope: string; peakBytes: number }>;

/** What a lease's booking is worked out over: the `most` jobs it has held, the `share` of them it holds now, and the bytes it is `allowed` for the most. */
export type Booking = Readonly<{ most: number; share: number; allowed: number }>;

/** A lease whose scope has been seen. */
export type Peaked = Lease & Readonly<{ peakBytes: number }>;
