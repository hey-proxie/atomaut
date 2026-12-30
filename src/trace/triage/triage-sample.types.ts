import type { TraceEvent } from "../store.ts";
import type { scoreTriage } from "./triage-sample-program/score.ts";

/** One row of the labelled sheet: its position, its session and cause, its ledger key, its cost, and the label a person gave it. */
export type LabelRow = { position: number; session: string; cause: string; causeKey: string; cost: string; label: string; excluded: boolean };

/** The labelled sheet: the definition of each label, and its rows. */
export type LabelSheet = { definitions: Record<string, string>; rows: LabelRow[]; };

/** The figures of a set of rows scored against predictions: the agreement, the confusion of each label, and the positions of the wakes missed. */
export type Figures = { n: number; agree: number; confusion: Record<string, Record<string, number>>; missedWakes: number[] };

/** A cause class's bar: the readable rows and the wake rows it needs. */
export type Bar = Readonly<{ minRows: number; minWakeRows: number; }>;

/** The flags `parseArguments` reads from the command line. */
export type Arguments = {
  seed: string; size: number; from: number; to: number; store: string; json: boolean;
  score: string | null; labels: string | null; causes: string[]; prompt: boolean;
};

/** What `scored` reads: the predictions file, the labels file when one is named, and whether to print JSON. */
export type ScoredInput = { predictionsPath: string; labelsPath: string | null; json: boolean; };

/** The inputs of a draw: the events, the seed, the size and window, the sessions and the causes. */
export type SampleInput = { events: TraceEvent[]; seed: string; size?: number; from: number; to: number; sessions?: string[]; causes?: string[]; };

/** The manager wakes of a window: the window's ends and the sessions whose wakes are kept. */
export type WakeWindow = { from: number; to: number; sessions: string[]; };

/** A class's readable rows, its wake rows and its missed wakes, which the bar is applied to. */
export type ClassCounts = { n: number; wakeRows: number; missed: number; };

/** A class's verdict against the bar: whether it passed, and in words. */
export type BarVerdict = { passed: boolean; verdict: string; };

/** What one wake cost: its dollars when priced, the state of its cost, and how many turns it has. */
export type WakeCost = { usd: number | null; state: string; turns: number; };

/** One drawn row of the sample. */
export type SampleRow = { wakeId: string; n: number; cause: string; causeKey: string | null; session: string; cost: WakeCost; };

/** One stratum of the sample: its cause, how many wakes it has, and how many places it drew. */
export type SampleStratum = { cause: string; wakes: number; drawn: number; };

/** The drawn sample: its rows, its strata, the population it was drawn from, and the causes it was restricted to. */
export type TriageSample = { rows: SampleRow[]; strata: SampleStratum[]; population: number; causes: string[]; };

/** The seed, the window's ends and the command's inputs, which the provenance of a draw states. */
export type ProvenanceOptions = { seed: string; from: number; to: number; };

/** The window's ends, as epoch milliseconds. */
export type WindowTimes = { from: number; to: number; };

/** The parsed flags of a command line, and the causes it named. */
export type FlagsAndCauses = { flags: Map<string, string>; causes: string[]; };

/** Reads a key of an item. */
export type KeyOf<T> = (item: T) => string;

/** One step of a seeded generator, giving a number in [0, 1). */
export type RandomStep = () => number;

/** A drawn sample, as the tests read it: its rows, its strata and its population. */
export type SampleLike = { rows: SampleRow[]; strata?: SampleStratum[]; population?: number; };

/** A scored sample, as the tests read it: the figures with and without the unreadable rows, the excluded rows, and the classes. */
export type ScoreLike = { withExcluded?: Figures; withoutExcluded?: Figures; excluded?: { positions: number[]; predicted: { position: number; label: string; predicted: string | undefined; }[]; }; classes: ReturnType<typeof scoreTriage>["classes"]; bar?: Readonly<{ minRows: 5; }>; };

/** The cost of one wake, as its sheet line prints it. */
export type CostText = { usd: number | null; state: string; };

/** One entry of a predictions file: the sheet row it is about, and the label predicted. */
export type Prediction = { position: number; label: string };

/** A wake of a test's store: the manager it is for, the cause its ledger line names, and its time from the window's start. */
export type WakeSpec = { session?: string; cause: string | null; at: number; };

/** A turn of a test's store: the wake it answers, what it cost, and whether a subagent ran it. */
export type TurnSpec = { of: TraceEvent; cost: number; sidechain?: boolean; session?: string; ordinal?: number; };
