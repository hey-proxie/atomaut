/** What elastic leases hold above what they started with: the jobs, their memory, and the least one of those jobs takes. */
export type Lent = Readonly<{ jobs: number; memoryBytes: number; leastPerJobBytes: number }>;
