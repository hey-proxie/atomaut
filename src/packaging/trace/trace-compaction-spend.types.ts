import type { TraceEvent } from "../../trace/store.ts";

/** The four counts of the usage record one assistant turn carries in a transcript. */
export type TurnUsageCounts = { input: number; output: number; read: number; write: number; };

/** The settings for one turn event built by the aggregate fixtures: its session and its token counts. */
export type TurnEventOptions = { session: string; tokens: NonNullable<TraceEvent["tokens"]>; };

/** The settings for one compaction event built by the aggregate fixtures: its session and any extra fields. */
export type CompactionEventOptions = { session: string; extra?: Partial<TraceEvent>; };

/** The settings for the aggregate week's events: whether the first compaction was measured. */
export type AggregateEventsOptions = { measured: boolean };
