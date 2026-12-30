import type { Elastic, Lease } from "../index.types.ts";

/** What elastic leases hold above what they started with: the jobs, their memory, and the least one of those jobs takes. */
export type Lent = Readonly<{ jobs: number; memoryBytes: number; leastPerJobBytes: number }>;

/** Who a new lease is for: its run, and the service outside the runs that holds it. */
export type LeaseHolder = Readonly<{ unit: string | null; service: string | null }>;

/** The record of a wide lease, which names its `workers`. */
export type WideElastic = Elastic & Readonly<{ workers: number }>;

/** A `Holder` of an elastic record that is a wide one's. */
export type WideOf<Holder> = Holder & Readonly<{ elastic: WideElastic }>;

/** Whether a lease is one of those meant. */
export type LeaseTest = (lease: Lease) => boolean;
