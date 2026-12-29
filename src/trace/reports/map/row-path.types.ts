import type { TraceEvent } from "../../store.ts";
import type { EventIndex, Keys } from "./event-index.types.ts";

/** A phase a row entered, and the time it entered it. */
export type Step = { phase: string; at: number };

/** The priced dollars of some turns, and whether an unpriced turn makes them a floor. */
export type Spend = { dollars: number; floor: boolean };

/** One loop: how many times the rows went round it, and what those times cost. */
export type Loop = { count: number; dollars: number; floor: boolean };

/** A merged row, as the window reads it: its number, repository and merge time. */
export type MergedEntry = { row: number; repo: string; mergedAt: number };

/** The inputs of one merged row's phase times: its merge, its own events, and the events of its pull requests. */
export type EntryTimesInput = { entry: MergedEntry; own: TraceEvent[]; prEvents: TraceEvent[] };

/** The times of the build and the verify of a row, from its commits. */
export type CommitTimes = { build?: number; verify?: number };

/** The time of an event, for the events of one kind. */
export type TimeOf = (event: TraceEvent) => number;

/** The inputs of one row's path: its merge, the keys and the event index. */
export type RowPathInput = { entry: MergedEntry; keys: Keys; index: EventIndex };

/** The events a row's loops are read from. */
export type LoopInput = { prEvents: TraceEvent[]; turns: TraceEvent[]; compactions: TraceEvent[]; bySession: Map<string, TraceEvent[]> };

/** One phase a row was in: its wait there, and the spend of its turns there. */
export type Visit = { phase: string; waitMs: number | null; spend: Spend | null };

/** One merged row, as the map draws it: its steps, its visits, its spend and the loops it went round. */
export type RowPath = MergedEntry & { steps: Step[]; visits: Visit[]; held: boolean; totalDollars: number | null; totalFloor: boolean; loops: Record<string, Loop> };
