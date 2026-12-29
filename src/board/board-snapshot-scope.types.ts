import type { BoardItem, GhRequest } from "../board-snapshot/touched-item-reading.types.ts";

/** A mutation the caller hands over, run once the snapshot is written and answering a value of type T. */
export type Mutation<T> = () => T;

/** The reads, writes and clock a scoped snapshot is made with, plus the caller's reuse check. */
export type ScopedSnapshotDependencies = {
  request: GhRequest; log: (line: string) => void; at: Date; now: () => Date; maxAgeMs: number;
  stillValid: (snapshot: { path: string; takenAt: Date; } | undefined) => boolean;
  writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void;
};

/** A scoped snapshot this process holds: the file it was written to, when it was taken, and the item's Status as that read saw it. */
export type HeldScopedSnapshot = { path: string; takenAt: Date; status: string | null; };

/** Only the path of a snapshot file, which is all a reuse line names. */
export type SnapshotHandle = { path: string; };

/** The reads and writes a scoped snapshot file is written with, each defaulting to the live one when left out. */
export type ScopedWriteDependencies = {
  request: GhRequest; maxAgeMs: number; writeFile?: (path: string, data: string) => void;
  mkdir?: (path: string) => void; now?: () => Date;
};

/** The reads, writes and clock a touched-items snapshot is taken with, each one given. */
export type SnapshotTouchedDependencies = {
  request: GhRequest; maxAgeMs: number; writeFile: (path: string, data: string) => void;
  mkdir: (path: string) => void; now: () => Date;
};

/** A snapshot written for touched items: its path, and the items the read returned. */
export type TouchedSnapshot = { path: string; items: BoardItem[]; };

/** What the scoped snapshot record is built from: the touched issues, the reuse age, when it was taken, and what was read. */
export type ScopedSnapshotRecordInput = {
  issueNumbers: number[]; maxAgeMs: number; takenAt: Date; items: BoardItem[]; notOnBoard: number[];
};

/** The facts a snapshot route is chosen from: the touched issues, or null when none are named, and whether a full snapshot still holds. */
export type SnapshotRouteInput = { touchedIssues: number[] | null; fullSnapshotValid: boolean; };
