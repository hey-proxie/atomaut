/** What a lease has booked and, when its scope is seen, what it uses now (HEY-560). */
export type LeaseMemory = Readonly<{ name: string; unit: string | null; service?: string; bookedBytes: number; usedBytes?: number }>;

/** The cores that the scopes of a lease use (HEY-581); left out when that cannot be seen. */
export type LeaseCores = Readonly<{ usedCores?: number }>;
