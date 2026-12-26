import type { BoardItem, GhRequest } from "../board-snapshot/touched-item-reading.types.ts";

/** The filesystem reads the launch check and the snapshot directory make, injectable so a test drives them with the shapes git writes. */
export type GitFs = { exists: (path: string) => boolean, isDirectory: (path: string) => boolean, read: (path: string) => string };

/** A read the caller hands over, run once and answering a value of type T. */
export type ReadAction<T> = () => T;

/** A mutation the caller hands over, run once the snapshot is written and answering a value of type T. */
export type Mutation<T> = () => T;

/** The read failure that answers every later read in this process: the refusal, or `null` while no read was refused for the token. */
export type ProjectRefusalState = { unreadable: Error | null; };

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

/** The options of the launch check: the directory the launch is from, and the filesystem reads. */
export type LaunchCheckOptions = { cwd?: string; fs?: GitFs; };

/** The options of the launch gate: where its lines are written, and the launch's directory, filesystem and environment. */
export type LaunchGateOptions = { write?: (text: string) => void; cwd?: string; fs?: GitFs; env?: Record<string, string | undefined>; };

/** The options of the launch decision: the launch's directory, filesystem and environment. */
export type LaunchDecisionOptions = { cwd?: string; fs?: GitFs; env?: Record<string, string | undefined>; };

/** What a launch decision answers: the refusal to print, or the notice of an override, and at most one of them. */
export type LaunchDecision = { refusal: string | null; notice: string | null; };

/** The launch directory and filesystem the refusal itself is read from, both given. */
export type LaunchCheckTarget = { cwd: string; fs: GitFs; };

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

/** The two file writes a snapshot is persisted with. */
export type SnapshotWriters = { writeFile: (path: string, data: string) => void; mkdir: (path: string) => void; };

/** The facts a snapshot route is chosen from: the touched issues, or null when none are named, and whether a full snapshot still holds. */
export type SnapshotRouteInput = { touchedIssues: number[] | null; fullSnapshotValid: boolean; };
