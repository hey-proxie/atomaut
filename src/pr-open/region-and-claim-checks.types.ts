import type { ClosesReference } from "../acceptance-commands/command-classes-and-declarations.ts";
import type { CodeRepository } from "../project/project-config.types.ts";
import type { CommandRead } from "./index.types.ts";

/** Prints one line of a note or a refusal. */
export type PrintLine = (line: string) => void;

/** Reads a row's body from GitHub: by its number, and by its repository when it named one. */
export type RowBodyReader = (number: number, repository?: string) => string;

/** Lists a repository's open pull requests, or null when they cannot be listed. */
export type OpenPullsReader = (repository: string) => OpenPull[] | null;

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

/** The changed files of a diff, or the reason git could not list them. */
export type ChangedFiles = { files: string[]; } | { why: string; };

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
