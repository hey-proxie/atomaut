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

/** Anything that starts at `from`, which the picture sorts by. */
export type StartsAt = { from: number; };
