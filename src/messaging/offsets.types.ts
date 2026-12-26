/** Options of the offset store: a log line sink, told when the file is present but unusable. */
export type OffsetStoreOptions = { log?: (line: string) => void };

/** The offset store of one file: its path, and reads and writes of the offset it holds. */
export type OffsetStore = { path: string; read: () => number | undefined; write: (offset: number) => void };

/** What the offset file holds: the offset, as one JSON record. */
export type OffsetRecord = { offset: number };
