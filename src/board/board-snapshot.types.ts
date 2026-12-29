import type { ReadyIssueFetch } from "../board-snapshot/ready-rows/ready-issue-numbers.types.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { Mutation } from "./board-snapshot-scope.types.ts";

/** The snapshot this process holds: the file it was written to, and when it was taken. */
export type ProcessSnapshot = { path: string; takenAt: Date; };

/** The snapshot this process has taken, held in an object so the module state can be set from inside a function. */
export type ProcessSnapshotState = { snapshot: ProcessSnapshot | null; };

/** Says whether a snapshot this process holds still covers the board: it is on disk and inside the age bound. */
export type SnapshotValidity = (snapshot: ProcessSnapshot | undefined) => boolean;

/** The seams of a scoped Status read: the gh call, the log, the disk checks and writes, and the clock. */
export type ScopedStatusDependencies = {
  run?: RowsRun; log?: (line: string) => void; exists?: (path: string) => boolean;
  writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
};

/** The seams of a full board snapshot write. */
export type WriteSnapshotDependencies = {
  run?: RowsRun; fetchReady?: ReadyIssueFetch;
  writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
  excludeIssueNumber?: number;
};

/** The seams and options of a board-mutating call's snapshot: the gh call, the disk checks, the clock, the issue kept out, and the issues it touches. */
export type SnapshotDependencies = {
  run?: RowsRun; fetchReady?: ReadyIssueFetch;
  writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
  log?: (line: string) => void; exists?: (path: string) => boolean;
  excludeIssueNumber?: number; touches?: number | number[];
};

/** What a snapshot is taken with: the seams for the write, the clock, the log, and the instant it was taken. */
export type SnapshotPlan = {
  snapshotDeps: Omit<SnapshotDependencies, "log" | "exists" | "touches">; now: () => Date; at: Date; log: (line: string) => void;
};

/** A scoped mutation's plan: the snapshot plan, and the check that says whether a held snapshot still covers the items. */
export type ScopedMutationPlan = SnapshotPlan & { stillValid: SnapshotValidity };

/** What a held snapshot's reuse is logged and run with: the instant, the log, and the mutation. */
export type HeldSnapshotReuse<T> = { at: Date; log: (line: string) => void; mutate: Mutation<T> };

/** Says whether a path is on disk. */
export type PathCheck = (path: string) => boolean;
