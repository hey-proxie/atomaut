import type { ClosesReference } from "../acceptance-commands/command-classes-and-declarations.ts";
import type { ClaimedRow, ClaimedRows } from "../closes-mismatch-check-program.ts";
import type { CodeRepository } from "../project/project-config.types.ts";
import type { TreeRoot } from "../region-paths/tree-root.types.ts";
import type { CommandRead } from "./index.types.ts";

/** Prints one line of a note or a refusal. */
export type PrintLine = (line: string) => void;

/** Reads a row's body from GitHub: by its number, and by its repository when it named one. */
export type RowBodyReader = (number: number, repository?: string) => string;

/** Lists a repository's open pull requests, or null when they cannot be listed. */
export type OpenPullsReader = (repository: string) => OpenPull[] | null;

/** Lists the rows claimed on a branch in a repository, or null when they cannot be read. */
export type ClaimedRowsReader = (prRepository: string) => ClaimedRow[] | ClaimedRows | null;

/** agent-org#923: an open pull request, as the other half of a row reads it: its number and its body. */
export type OpenPull = { number: number; body: string; };

/** agent-org#923: one row the body closes, as its Region reads: the repositories its entries are read in, in no order. */
export type RegionRow = { reference: ClosesReference; name: string; repositories: string[]; };

/** The verdict of the Region check: the text to refuse with, or the one line to print. */
export type RegionVerdict = { refusal: string | null; note: string | null; };

/** The Region of every row a body closes, or the row that could not be read. */
export type RegionRead = { kind: "region"; region: string[]; rows: RegionRow[]; } | { kind: "unread"; why: string; } | { kind: "no-section"; row: string; };

/** The part of {@link RegionRead} that is a failure: a row that could not be read, or one with no Region section. */
export type RegionFailure = Exclude<RegionRead, { kind: "region"; }>;

/** One row read for its paths: the row, or why it could not be read. */
export type RowRead = { kind: "row"; row: RegionRow; paths: string[]; } | { kind: "unread"; why: string; } | { kind: "no-section"; row: string; };

/** A row's body as text, or the reason it could not be read. */
export type RowText = { text: string; } | { why: string; };

/** The changed files of a diff, or the reason git could not list them. */
export type ChangedFiles = { files: string[]; } | { why: string; };

/** The identity of a tree: its key in the project's declaration, and its repository. */
export type TreeIdentity = { key: string; repo: string | undefined; };

/** What the Region check reads for the rows of a body, with the code repositories asked for when none is given. */
export type RegionReads = { rowBody: RowBodyReader; root: Partial<TreeRoot>; tree: TreeIdentity; code?: readonly CodeRepository[]; };

/** What reading one row needs: the readers, the tree, and the code repositories. */
export type RowReads = { rowBody: RowBodyReader; root: Partial<TreeRoot>; tree: TreeIdentity; code: readonly CodeRepository[]; };

/** The rows read so far: the union of their Region paths, and the rows themselves. */
export type RegionAccumulator = { union: Set<string>; rows: RegionRow[]; };

/** What the path of a row's Region entries is read from. */
export type RegionPathReads = { declared: string[]; text: string; reference: ClosesReference; tree: TreeIdentity; };

/** What the repositories of a row's Region entries are read from. */
export type RepositoryReads = { declared: string[]; text: string; code: readonly CodeRepository[]; };

/** What the other half of a row that spans repositories is read from. */
export type OtherHalfReads = { prRepo: string; openPulls: OpenPullsReader; };

/** One row, with the repository that is not this tree's, as its other half is asked for. */
export type OtherHalfRow = { row: RegionRow; key: string; prRepo: string; openPulls: OpenPullsReader; };

/** One repository of a row's Region, asked for its open pull requests. */
export type OtherRepositoryRead = { row: RegionRow; repo: string; spans: string; key: string; openPulls: OpenPullsReader; };

/** The facts a refusal about files outside the Region is made of. */
export type OutsideFacts = { base: string; outside: string[]; malformed: string[]; };

/** The Region check's seams for a single pull request's diff. */
export type DiffRegionDependencies = { git: CommandRead; code?: readonly CodeRepository[]; region: string[]; rows: string; prRepo: string; treeKey: string; };

/** The Region check's seams, as {@link checkRegion} takes them. */
export type RegionDependencies = { git?: CommandRead; rowBody: RowBodyReader; rootFiles?: Set<string>; code?: readonly CodeRepository[]; openPulls?: OpenPullsReader; };

/** The Region step's seams, as {@link regionStep} takes them: the same readers, and the two output lines. */
export type RegionStepDependencies = { git?: CommandRead; rowBody?: RowBodyReader; rootFiles?: Set<string>; code?: readonly CodeRepository[]; openPulls?: OpenPullsReader; out: PrintLine; err: PrintLine; };

/** The seams of the closed-rows check: the rows the body closes, and the readers. */
export type ClosedRowsDependencies = { references: ClosesReference[]; git: CommandRead; rowBody: RowBodyReader; rootFiles?: Set<string>; code?: readonly CodeRepository[]; openPulls?: OpenPullsReader; };

/** The bare-Closes check's seams: the caller's arguments, the rows the body closes, and the readers the repository's name asks. */
export type BareClosesDependencies = { rest: string[]; references: ClosesReference[]; git: CommandRead; code?: readonly CodeRepository[]; };

/** The seams of the flag hint: the checkout's git reader and the project's code repositories. */
export type FlagHintReads = { git: CommandRead; code?: readonly CodeRepository[]; };

/** The seams of the claimed-row step, as {@link claimedRowStep} takes them. */
export type ClaimedRowStepDependencies = { git?: CommandRead; code?: readonly CodeRepository[]; claimedRows?: ClaimedRowsReader; out: PrintLine; err: PrintLine; };

/** The two output lines a step prints to. */
export type ReportLines = { out: PrintLine; err: PrintLine; };

/** The bare-Closes check's verdict: its refusal and no note, or null when the rows name no bare reference. */
export type BareClosesRefusal = { refusal: string; note: null; } | null;
