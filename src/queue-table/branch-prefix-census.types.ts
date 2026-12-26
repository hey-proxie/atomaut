/** The remote's branch names read for the census, and how many remote refs there are in all. */
export type BranchCensusReading = { branches: string[]; remoteCount: number; };

/** The census result: every branch counted, and the names that carry no owner prefix. */
export type BranchPrefixCount = { total: number; noPrefix: string[]; };
