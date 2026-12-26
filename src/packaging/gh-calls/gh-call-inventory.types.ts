import type ts from "typescript";

/**
 * What the scan found in one file: its spawn sites, its call shapes and its labels.
 * A shape is counted wherever it sits in the file, because most files spawn through a one-line wrapper and write their arguments at its call sites.
 * Read and write are not told apart for labels: that needs the data flow, and a guess would be a number nobody can check.
 * A file that calls a parser in another file is not followed for `parsesCloses`.
 * A file that spawns with its arguments built in another file has `spawns` and no shapes, which is a fact about the file and not a gap to be hidden.
 */
export type FileEntry = {
  /** The number of spawn sites that name `gh` as their command, literally. */
  spawns: number;
  /** Shape to the number of array literals of that shape in the file. */
  calls: Record<string, number>;
  /** Label constants the file references and label-flag arguments it writes, sorted. */
  labels: string[];
  /** Whether the file holds a regular expression that names `Closes`. */
  parsesCloses: boolean;
};

/** A cause the inventory lists, with its group and the files that name it. */
export type CauseEntry = {
  /** The group the cause is declared in. */
  group: string;
  /** Files in the inventory that name this cause as a string literal: where an order for it is built or read. Their entries are the lookup. */
  namedIn: string[];
};

/**
 * A call is a call site in the source, never a runtime call, so the numbers size the port and say nothing about how many requests a tick spends (`GH_READS` in `work-gate.ts` is that table).
 */
export type Inventory = {
  generatedBy: string;
  summary: { files: number; spawns: number; calls: number; shapes: Record<string, number> };
  files: Record<string, FileEntry>;
  causes: Record<string, CauseEntry>;
};

/** The spawn, call and shape totals of an inventory's files. */
export type InventoryTotals = { spawns: number; calls: number; shapes: Record<string, number> };

/** A cause a declaration names, with the group it is declared in. */
export type DeclaredCause = { cause: string; group: string };

/** Whether a file found by the walk is kept, given its path and its name. */
export type FileFilter = (path: string, name: string) => boolean;

/** The state of one file's scan: its syntax tree, what it has counted so far, and the label names it refers to. */
export type FileScan = { source: ts.SourceFile; entry: FileEntry; labelNames: Set<string> };

/** Whether the inventory of a merge experiment is a file committed on each branch. */
export type MergeArrangement = { committed: boolean };

/** Whether each order of the two experiment branches merged clean. */
export type MergeOutcome = { aThenB: boolean; bThenA: boolean };

/** The throwaway repository a merge experiment runs in, and whether its inventory is committed. */
export type MergeRepository = { root: string; committed: boolean };

/** A throwaway tree, and the function that removes it. */
export type TemporaryTree = { root: string; done: () => void };

/** A tree with source files, and a bare tree with none under `scripts/` or `plugins/`. */
export type SourceDirectoryTrees = { root: string; bare: string };

/** The base tree, and the same tree with one extra file that spawns the command. */
export type ExtraSpawnerTrees = { withoutRoot: string; withExtraRoot: string };

/** A tree, and the test-file paths the inventory of the real tree lists. */
export type ListedTestFiles = { root: string; listed: string[] };

/** The checkout the gate names, and the copy a layout overlays beside it. */
export type OverlayTrees = { checkoutRoot: string; laidOutRoot: string };

/** A fixture tree, and the causes the real tree's declarations name. */
export type CauseLookup = { root: string; real: Inventory["causes"] };
