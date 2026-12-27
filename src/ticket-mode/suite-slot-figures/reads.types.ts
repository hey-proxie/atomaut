/** One slot to read: the slot folder, the slot, the inodes that are locked now, and where processes are read. */
export type SlotRead = Readonly<{ directory: string; slot: number; locked: ReadonlySet<string | undefined>; procDirectory: string }>;

/** One record of a waiter to check: the slot folder, the record's name, and where processes are read. */
export type WaiterRead = Readonly<{ directory: string; name: string; procDirectory: string }>;
