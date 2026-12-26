import type { CanaryState } from "../org-health/fleet-build-readings.ts";

/** One shipped flag: its constant's name, its dotted key, and the source file that declares it. */
export type ShippedFlag = { name: string; key: string; file: string; };

/** A shipped flag that no declaration carries, with the git facts of the merge that added its key. */
export type UnsetFlag = ShippedFlag & {
  /** The date of the merge commit on the first-parent line that added the key, or `null` when git could not say (no history, or the file moved). */
  mergedAt: string | null;
  /** That merge's pull request number, or `null` under the same conditions. */
  pr: number | null;
};

/** An open row as `readOpenRows` returns it: the title, the body and the labels by name. */
export type OpenRow = { title: string; body?: string | null; labels?: { name: string; }[]; };

/** A flag that is absent from the canary state, merged more than two hours before the read, and named by no open row. */
export type CanaryAbsentFlag = UnsetFlag;

/**
 * What the tick reads: `unset` is the declaration violation, `canaryAbsent` the canary violation, and `unknown` is a read that could not be made (never an empty list in its place).
 * `canaryAbsent` is optional so a caller that built a ledger by hand, with no canary half, still type-checks.
 */
export type FlagLedger = { shipped: number; unset: UnsetFlag[]; canaryAbsent?: CanaryAbsentFlag[]; } | { unknown: string; };

/** A read that could not be made, with the reason it refuses the count. */
export type UnreadRefusal = { unknown: string; };

/** The canary state, or the refusal that says it could not be read. */
export type CanaryStateReading = CanaryState | UnreadRefusal;

/** The two git facts of a flag: when the pull request that added its key merged, and which one it was. */
export type FlagGitFacts = { mergedAt: string | null; pr: number | null; };

/** Reads a flag's two git facts. */
export type FlagMerge = (flag: ShippedFlag) => FlagGitFacts;

/** Runs a git command and returns its output. */
export type GitRunner = (arguments_: string[]) => string;

/** One entry of a directory listing: its name and whether it is a directory. */
export type DirectoryEntry = { name: string; directory: boolean; };

/** Lists a directory's entries. */
export type DirectoryLister = (directory: string) => DirectoryEntry[];

/** Reads a file's text. */
export type FileReader = (path: string) => string;

/** Reads the open rows of a repository that carry a label, or the refusal that says why they could not be read. */
export type OwedRowsReader = (repository: string, label: string) => OpenRow[] | OwedRowsRefusal;

/** A refused read of owed rows, with the first line of the error. */
export type OwedRowsRefusal = { refused: string; };

/** A row as the owed-rows read returns its node: the title, the body and the labels it carries. */
export type OwedRowNode = { title: string; body: string | null; labels: { nodes: { name: string; }[]; }; };

/** The inputs of {@link readFlagLedger}: where the tool and the declarations stand, and how they are read. */
export type ReadFlagLedgerInput = {
  toolRoot?: string; projectRoot?: string; hostPath?: string; read?: FileReader; list?: DirectoryLister; merge?: FlagMerge;
  canary?: () => CanaryState | UnreadRefusal; openRows?: readonly OpenRow[] | null; listOwed?: OwedRowsReader; now?: number;
};

/** A function that reads the flag ledger when called. */
export type FlagLedgerReader = () => FlagLedger;

/** The inputs of reading the declaration documents. */
export type DeclarationDocumentsNeed = { projectRoot: string; hostPath: string; read: FileReader; };

/** The declaration documents, or the file that could not be read or parsed. */
export type DeclarationDocuments = { docs: unknown[] } | UnreadRefusal;

/** The inputs of collecting one declaration file into the documents. */
export type CollectDeclarationInput = { path: string; optional: boolean; read: FileReader; declarations: unknown[]; };

/** How one declaration file is read: whether it may be missing, and the reader. */
export type DeclarationRead = { optional: boolean; read: FileReader; };

/** One declaration file's parsed JSON document. */
export type ParsedDocument = { doc: unknown };

/** An optional declaration file that is not there, which holds no key. */
export type AbsentDocument = { absent: true };

/** One declaration file's document: parsed, absent, or the refusal. */
export type DocumentReading = ParsedDocument | AbsentDocument | UnreadRefusal;

/** One declaration file's text: read, absent, or the refusal. */
export type TextReading = { text: string } | AbsentDocument | UnreadRefusal;

/** The inputs of the canary half of the count. */
export type CanaryLedgerInput = {
  shipped: ShippedFlag[]; docs: unknown[]; state: CanaryState | UnreadRefusal; openRows: readonly OpenRow[] | null; listOwed: OwedRowsReader; now: number; merge: FlagMerge;
};

/** The inputs of listing the flags the code ships. */
export type DiscoverFlagsInput = { toolRoot?: string; read?: FileReader; list?: DirectoryLister; };

/** The inputs of the violation that no declaration carries. */
export type UnsetFlagsInput = { shipped: readonly ShippedFlag[]; declarations: readonly unknown[]; anotherHome?: Readonly<Record<string, string>>; };

/** The inputs of the git facts of a flag: the repository root and the git runner. */
export type MergeOfSeams = { toolRoot?: string; run?: GitRunner; };

/** A parsed `project.json` as the other trackers are read from it. */
export type TrackerDocument = { tracker?: unknown };

/** One tracker entry of a project declaration: its key and its repository. */
export type TrackerEntry = { key?: unknown; repo?: unknown; };

/** The inputs of adding one repository's owed rows to the rows read so far. */
export type OwedLabelsInput = { repo: string; list: OwedRowsReader; rows: OpenRow[]; };

/** The inputs of adding one label's owed rows of a repository. */
export type OwedLabelInput = { repo: string; label: string; list: OwedRowsReader; rows: OpenRow[]; };

/** The inputs of the canary violation. */
export type CanaryAbsentInput = {
  shipped: readonly ShippedFlag[]; state: CanaryState; openRows: readonly OpenRow[] | null; otherOwedRows?: () => readonly OpenRow[] | UnreadRefusal; now: number;
  merge: FlagMerge; anotherHome?: Readonly<Record<string, string>>;
};

/** The inputs of recording a flag that is past its window. */
export type PastWindowInput = { flag: ShippedFlag; state: CanaryState; anotherHome: Readonly<Record<string, string>>; now: number; merge: FlagMerge; past: CanaryAbsentFlag[]; };

/** The inputs of the flags past their window that no open row names. */
export type NamelessPastInput = { past: CanaryAbsentFlag[]; openRows: readonly OpenRow[] | null; otherOwedRows: () => readonly OpenRow[] | UnreadRefusal; };
