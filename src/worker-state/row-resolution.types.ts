/**
 * The types of resolving a declaration's rows: the trackers they are read from, the rows found, and the outcomes of each resolution step.
 */
import type { Declaration, DoneWhenReading, Refusal, RowComment, RowFact, RowLook } from "./index.types.ts";

/** A tracker the project declares: its key as typed, and its `owner/name`. */
export type TrackerRef = { key: string; repo: string; };

/** A row found in one tracker. */
export type FoundRow = { tracker: TrackerRef; row: RowFact; };

/** Which of a declaration's two rows is being resolved: the one the worker holds, or the one it waits on. */
export type RowRole = "held" | "on";

/** A refusal, as the outcome of a step that makes none. */
export type RefusedOutcome = { refused: Refusal; };

/** The Done-when reader a `done` reading is checked with. */
export type DoneWhenDependencies = { doneWhenOf: (body: string) => string[]; };

/** The dependencies a resolution reads with: the trackers, the row reader and the session label. */
export type RowReadDependencies = { trackers: readonly TrackerRef[]; look: RowLook; sessionLabel: string; };

/** The dependencies of resolving a `done`: the row reading ones, and the Done-when reader. */
export type ResolveDoneDependencies = RowReadDependencies & DoneWhenDependencies;

/** The outcome of resolving a `done`: its declaration and the Done-when texts, or the refusal. */
export type ResolveDoneOutcome = { declaration: Declaration; items: string[]; } | { refused: Refusal; };

/** The row a `done` holds, as read: its repository, its comments and its body. */
export type HeldRow = { repo: string; comments: RowComment[]; body: string; };

/** The part of the held row a reading is checked against: its repository and its comments. */
export type HeldRowFacts = { repo: string; comments: RowComment[]; };

/** The arguments of reading a `done`'s Done-when items: the row's number and the Done-when reader. */
export type DoneItemsArguments = { number: number; dependencies: DoneWhenDependencies; };

/** The outcome of reading a row's Done-when items: the texts, or the refusal. */
export type DoneItemsOutcome = { items: string[]; } | { refused: Refusal; };

/** What a reading is checked against: the Done-when texts, the held row and its number. */
export type ReadingCheck = { items: string[]; held: HeldRowFacts; number: number; };

/** The outcome of checking a `done`'s readings: the readings, or the refusal. */
export type ReadingsOutcome = { met: DoneWhenReading[]; } | { refused: Refusal; };

/** The row a declaration names, as a number and the tracker key typed in front of it, when one was typed. */
export type RowRef = { number: number; rowKey?: string; };

/** The outcome of resolving a `blocked` declaration's rows: the declaration with its repositories, and the held row's comments. */
export type ResolveBlockedOutcome = { declaration: Declaration; comments: RowComment[]; } | { refused: Refusal; };

/** The arguments of resolving one row reference: the reference, and the dependencies it reads with and the role it plays. */
export type ResolveRowRefDependencies = RowReadDependencies & { role: RowRole; };

/** One row reference, resolved: its repository, its comments and its body. */
export type ResolvedRowRef = { repo: string; comments: RowComment[]; body: string; } | { refused: Refusal; };

/** The trackers a reference may name: every declared one, or the one it names. */
export type TrackersNamedOutcome = { trackers: TrackerRef[]; } | { refused: Refusal; };

/** The arguments of choosing one row among the trackers that have it. */
export type ChosenRowArguments = { found: FoundRow[]; number: number; sessionLabel: string; };

/** The arguments of refusing a closed row: the tracker it is in, its state, its number and the role it plays. */
export type ClosedRowArguments = { tracker: TrackerRef; state: string; number: number; role: RowRole; };

/** The arguments of reading the candidate trackers for one row number. */
export type CandidatesArguments = { candidates: TrackerRef[]; look: RowLook; number: number; };

/** The outcome of reading the candidate trackers: the rows found, or the refusal. */
export type CandidatesOutcome = { found: FoundRow[]; } | { refused: Refusal; };

/** The arguments of reading one row in one tracker. */
export type RowLookupArguments = { look: RowLook; tracker: TrackerRef; number: number; };

/** The outcome of reading one row in one tracker: the row, or none, or the refusal. */
export type RowLookupOutcome = { row: RowFact | null; } | { refused: Refusal; };
