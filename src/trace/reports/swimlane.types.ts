/**
 * The types of `swimlane.ts` and its test: a bar, a wait and an arrow of the picture, and the inputs its pieces take.
 */
import type { TraceEvent } from "../store.ts";

/** A repeat the waterfall found in a row, named in the picture and in the list of repeats. */
export type Repeat = { kind: string; at: number; phase: string; summary: string; evidence: string[] };

/** The kind of a bar: a turn, an order, a CI run, a merge-queue entry, a review or a compaction. */
export type BarKind = "turn" | "order" | "ci" | "queue" | "review" | "compaction";

/** A bar of the picture: one event drawn on its lane, from its start to its end. */
export type Bar = { id: string; lane: string; kind: BarKind; from: number; to: number; text: string; costUsd?: number; model?: string; cause?: string; note?: string; repeat?: Repeat };

/** A wait of the picture: a stretch of time a session or a row waited on something. */
export type WaitSegment = { lane: string; from: number; to: number; text: string; source: string; inferred: boolean; evidence: string[] };

/** An order's arrow: the order bar and the turn it woke. */
export type Arrow = { order: Bar; turn: Bar };

/** The bars and the waits of a row, as the picture draws them. */
export type BarsAndWaits = { bars: Bar[]; waits: WaitSegment[]; };

/** Everything a swimlane is drawn from: the bars, the waits, the arrows, and the sessions with no lane. */
export type SwimlaneModel = BarsAndWaits & { arrows: Arrow[]; unlaned: Map<string, number>; };

/** The input of a swimlane: the row's events, the reading's time and the page's title. */
export type SwimlaneInput = { events: TraceEvent[]; now: number; title: string; };

/** The first and last instants a picture covers, in milliseconds. */
export type AxisBounds = { start: number; end: number; };

/** Anything that starts at `from`, which the picture sorts by. */
export type StartsAt = { from: number; };

/** Where one lane sits in the picture, and the bars and waits it holds. */
export type LanePlacement = { name: string; top: number; model: BarsAndWaits; xOf: (ms: number) => number; };

/** An item packed into a row of its lane. */
export type PackedItem<T> = T & { row: number; };

/** The first and last coordinates of an item placed in a lane. */
export type ItemBounds = { x0: number; x1: number; };

/** Records the end of a label that was put on, at the given instant. */
export type LabelCloser = (put: TraceEvent, to: number) => void;

/** The options of a GitHub record in the fixture: the pull request it is about, and the fields it adds. */
export type GhRecordOptions = { extra?: object; subject?: { pr: number } };

/** The options of a review in the fixture: the head it is at. */
export type ReviewOptions = { headSha: string; };

/** The options of a check-run in the fixture: its window and the head it ran at. */
export type RunOptions = { started: string; completed: string; headSha: string; };

/** The options of a turn in the fixture: where it ends, and what it cost. */
export type TurnOptions = { end: string; costUsd: number | null; extra?: object };

/** The options of a wake in the fixture: the cause it names. */
export type WakeOptions = { causeKey: string; extra?: object };
