/** Entries, and the blocks they hold on disk. */
export type Figure = Readonly<{ entries: number; bytes: number }>;

/** The blocks `lstat` counts for one entry */
export type EntryBlocks = Readonly<{ blocks: number }>;
