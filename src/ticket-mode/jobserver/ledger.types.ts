/** What elastic leases hold above what they started with: the jobs, their memory, and the least one of those jobs takes. */
export type Lent = Readonly<{ jobs: number; memoryBytes: number; leastPerJobBytes: number }>;

/** Who a new lease is for: its run, and the service outside the runs that holds it. */
export type LeaseHolder = Readonly<{ unit: string | null; service: string | null }>;
