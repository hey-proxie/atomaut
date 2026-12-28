import type { Lease } from "./index.types.ts";

/** A made-up elastic lease, and the jobs it was then told it may have under way. */
export type GrownLease = Readonly<{ lease: Lease; jobs: number }>;

/** The jobs a lease had under way, and those it was then told it may have. */
export type PersonsShare = Readonly<{ had: number; told: number }>;
