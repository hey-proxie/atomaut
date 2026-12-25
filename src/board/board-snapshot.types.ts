import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import type { readTouchedItems } from "../board-snapshot/touched-item-reading.ts";
import type { GhRun } from "./board-data.types.ts";
import type { Mutation } from "./board-snapshot-scope.types.ts";

/** The snapshot this process holds: the file it was written to, and when it was taken. */
export type ProcessSnapshot = { path: string; takenAt: Date; };

/** The snapshot this process has taken, held in an object so the module state can be set from inside a function. */
export type ProcessSnapshotState = { snapshot: ProcessSnapshot | null; };

/** Says whether a snapshot this process holds still covers the board: it is on disk and inside the age bound. */
export type SnapshotValidity = (snapshot: ProcessSnapshot | null | undefined) => boolean;

/** The options of the open-ready read: the gh call it is made through, and the most rows it may return. */
export type ReadyIssueOptions = { run?: RowsRun; limit?: number; };

/** Lists the open ready issue numbers, as `fetchReadyIssueNumbers` does. */
export type ReadyIssueFetch = (options?: ReadyIssueOptions) => number[];

/** The seams of a scoped Status read: the gh call, the log, the disk checks and writes, and the clock. */
export type ScopedStatusDependencies = {
  run?: RowsRun; log?: (line: string) => void; exists?: (path: string) => boolean;
  writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
};

/** The seams of the board item read: the gh call, the open-ready read, the per-issue read, and the issue kept out of the floor. */
export type BoardItemsDependencies = {
  run?: RowsRun; fetchReady?: ReadyIssueFetch;
  readTouched?: typeof readTouchedItems; excludeIssueNumber?: number | null;
};

/** The seams of a full board snapshot write. */
export type WriteSnapshotDependencies = {
  run?: RowsRun; fetchReady?: ReadyIssueFetch;
  writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
  excludeIssueNumber?: number | null;
};

/** The seams and options of a board-mutating call's snapshot: the gh call, the disk checks, the clock, the issue kept out, and the issues it touches. */
export type SnapshotDependencies = {
  run?: RowsRun; fetchReady?: ReadyIssueFetch;
  writeFile?: (path: string, data: string) => void; mkdir?: (path: string) => void; now?: () => Date;
  log?: (line: string) => void; exists?: (path: string) => boolean;
  excludeIssueNumber?: number | null; touches?: number | number[];
};

/** What a snapshot is taken with: the seams for the write, the clock, the log, and the instant it was taken. */
export type SnapshotPlan = {
  snapshotDeps: Omit<SnapshotDependencies, "log" | "exists" | "touches">; now: () => Date; at: Date; log: (line: string) => void;
};

/** A scoped mutation's plan: the snapshot plan, and the check that says whether a held snapshot still covers the items. */
export type ScopedMutationPlan = SnapshotPlan & { stillValid: SnapshotValidity };

/** What a held snapshot's reuse is logged and run with: the instant, the log, and the mutation. */
export type HeldSnapshotReuse<T> = { at: Date; log: (line: string) => void; mutate: Mutation<T> };

/** The options of the discriminating read for ready rows missing from the items: the gh call, the per-issue read, and the issue kept out. */
export type UnaccountedReadyRowsOptions = { run: RowsRun; readTouched: typeof readTouchedItems; excludeIssueNumber: number | null; };

/** The per-issue read a classification makes: the gh call, and the read itself when a test replaces it. */
export type AbsentRowsRead = { request: GhRun; readTouched?: typeof readTouchedItems; };

/** How the ready rows absent from the items classify: off the board, on the board but not yet enumerated, or undecided, with the reason. */
export type AbsentRowsClassification = {
    offBoard: number[]; boardedButNotEnumerated: number[]; undecided: number[];
    undecidedReason: string | null;
};

/** The ready rows each cause of a missing-Status refusal accounts for, and why the discriminating read failed. */
export type MissingStatusCauses = {
    offBoard: number[]; boardedButNotEnumerated: number[]; boardedWithoutStatus: number[];
    undecided: number[]; undecidedReason: string | null;
};

/** The ready rows the items connection did not carry, and the ready rows it carried with no Status. */
export type ReadyRowsMissingStatus = { absentFromItems: number[]; boardedWithoutStatus: number[]; };

/** A board item as the snapshot reads it, typed by the page reader that produces it. */
export type BoardItem = import("../board-snapshot/touched-item-reading.types.ts").BoardItem;

/** Says whether a path is on disk. */
export type PathCheck = (path: string) => boolean;

/** A row of the Project's page as the ready read reads it: the issue number, when the row has one. */
export type NumberedEntry = { number?: unknown; };
