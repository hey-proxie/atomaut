import type { PullRequest, RowReading } from "../../readings/wakes-per-row.ts";
import type { TraceEvent } from "../store.ts";
import type { cutFigures, rowFigures } from "./row-figures.ts";
import type { HeldWindow, MergedRow, Move, Tally, TrackerClass } from "./index.types.ts";
import type { Keys } from "./pull-keys.types.ts";
import type { Placed, TurnsOf } from "./turn-index.types.ts";

/** The inputs of one reading: the store's events and pull requests, the window the store holds, and what the run read of each week. */
export type ReadingInputs = { events: TraceEvent[]; pulls: PullRequest[]; rowRepo: string; now: number; held: HeldWindow; readings: Map<number, RowReading[]>; unreadable: string[]; unreadRows: number[]; trackerOf: Map<number, TrackerClass> | null; moves: Move[]; pullPaths: Map<string, string[]>; };

/** What every week of one reading is computed from. `events` are repriced. */
export type WeekContext = {
  events: TraceEvent[]; traceEvents: TraceEvent[]; turns: TraceEvent[]; placed: Placed[]; turnsOf: TurnsOf; byRow: Map<number, Tally>; keys: Keys;
  everyMerge: MergedRow[]; claims: Map<number, number>; wakeCounts: Map<number, number>; unreadSet: Set<number>; cutHeld: Parameters<typeof cutFigures>[1];
  now: number; held: HeldWindow; readings: Map<number, RowReading[]>; unreadable: string[];
  trackerOf: Map<number, TrackerClass> | null; moves: Move[]; pullPaths: Map<string, string[]>;
};

/** The options of `aggregate`: the reading's inputs, as the caller gives them. */
export type AggregateOptions = {
  events: TraceEvent[]; pulls: PullRequest[]; rowRepo: string; now: number; since: number; held: HeldWindow;
  readings?: Map<number, RowReading[]>; unreadable?: string[]; unreadRows?: number[]; openRows?: number[] | null; moves?: Move[]; pullPaths?: Map<string, string[]>;
  trackerOf?: Map<number, TrackerClass> | null;
};

/** The merged rows of a week, and the rows' figures, from which the phase shares are read. */
export type PhaseInputs = { merged: MergedRow[]; rows: ReturnType<typeof rowFigures>[]; };

/** What `partialReason` reads: the week, the time of the reading, the store's window, and the rows the run did not read. */
export type PartialReasonOptions = { start: number; now: number; held: HeldWindow; unread: number; regionsUnread: number; };

/** The inputs of `unmerged`: the rows with turns, the merged rows, and the rows GitHub says are open. */
export type UnmergedInput = { byRow: Map<number, Tally>; merged: MergedRow[]; openRows: number[] | null; };
