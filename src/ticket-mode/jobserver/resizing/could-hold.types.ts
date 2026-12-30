import type { Look, SmallLease } from "../index.types.ts";

/** One figure for the leases the board can resize (`wide`), and one for all others (`fixed`). */
export type ByLease = Readonly<{ wide: number; fixed: number }>;

/** The free `cores` that live leases could hold, and the `seconds` the oldest `could hold` line has stood. */
export type CouldHold = Readonly<{ cores: ByLease; seconds: ByLease }>;

/** What the figures are worked out from at a look: the host and its leases, the leases said to hold too little, and the time. */
export type CouldHoldSeen = Readonly<{ look: Look; small: readonly SmallLease[]; now: number }>;
