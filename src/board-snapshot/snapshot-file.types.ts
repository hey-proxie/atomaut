/** The two file writes a snapshot is persisted with. */
export type SnapshotWriters = { writeFile: (path: string, data: string) => void; mkdir: (path: string) => void; };
