/** What a lease has booked and, when its scope is seen, what it uses now (HEY-560). */
export type LeaseMemory = Readonly<{ name: string; unit: string | null; service?: string; bookedBytes: number; usedBytes?: number }>;
