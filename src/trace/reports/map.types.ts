import type { PullRequest } from "../../readings/wakes-per-row.ts";
import type { MergedRowState } from "../../readings/wakes-per-row.types.ts";
import type { TraceEvent } from "../store.ts";
import type { processMap } from "./map.ts";

/** One phase of the chairman's ten, with the label the page prints. */
export type Phase = { id: string; label: string };

/** A phase a row entered, and the time it entered it. */
export type Step = { phase: string; at: number };

/** The priced dollars of some turns, and whether an unpriced turn makes them a floor. */
export type Spend = { dollars: number; floor: boolean };

/** The filters of the map: a repository, a Monday-first week and a wake cause. */
export type MapFilter = { repo?: string; week?: number; cause?: string };

/** The keys of the pull requests of one row repository, and which rows each closes. */
export type Keys = { rowRepo: string; org: string; prRows: Map<string, number[]>; rowPrs: Map<number, string[]> };

/** One loop: how many times the rows went round it, and what those times cost. */
export type Loop = { count: number; dollars: number; floor: boolean };

/** The totals of one loop over every row, with how many of its times were priced. */
export type LoopFigures = { count: number; priced: number; dollars: number; floor: boolean };

/** The events of the store, indexed for the map: turns, wakes and compactions by row, and the events of each pull request or row. */
export type EventIndex = { turns: Map<number, TraceEvent[]>; wakes: Map<number, TraceEvent[]>; compactions: Map<number, TraceEvent[]>; ofPr: Map<string, TraceEvent[]>; ofRow: Map<number, TraceEvent[]>; bySession: Map<string, TraceEvent[]> };

/** A merged row, as the window reads it: its number, repository and merge time. */
export type MergedEntry = { row: number; repo: string; mergedAt: number };

/** A row number alone. */
export type RowRef = { row: number };

/** A time window in ms: from `from`, up to but not including `to`. */
export type TimeWindow = { from: number; to: number };

/** The inputs of the map: the store's events, the pull requests, the row repository, the window and the filter. */
export type MapInput = { events: TraceEvent[]; pulls: PullRequest[]; rowRepo: string; window: TimeWindow; filter?: MapFilter };

/** The inputs of the page: the map's inputs and the time the page says it was made. */
export type MapPageInput = MapInput & { generatedAt: number };

/** The options of a page's rendering: the time the page says it was made. */
export type RenderOptions = { generatedAt: number };

/** The inputs of recording that a pull request closes rows: the two maps, the pull request key, and its rows. */
export type CloseRowsInput = { maps: ClosedMaps; key: string; rows: number[] };

/** The two maps of the pull requests a row closes, both ways: the rows of each pull request, and the pull requests of each row. */
export type ClosedMaps = { prRows: Map<string, number[]>; rowPrs: Map<number, string[]> };

/** The inputs of one merged row's phase times: its merge, its own events, and the events of its pull requests. */
export type EntryTimesInput = { entry: MergedEntry; own: TraceEvent[]; prEvents: TraceEvent[] };

/** The model the map builds over the rows the filters keep. */
export type MapModel = ReturnType<typeof processMap>;

/** A value of the store and how many rows have it. */
export type Tally<T> = { value: T; rows: number };

/** A step between two phases, and how many rows took it. */
export type Edge = { from: string; to: string; rows: number };

/** A point on the page, in SVG units. */
export type Point = { x: number; y: number };

/** The page's position of each node, by its id. */
export type Positions = Map<string, Point>;

/** The options of the dollar figure: whether it is a floor. */
export type MoneyOptions = { floor?: boolean };

/** A label function for the values of a tally. */
export type ValueLabel<Value> = (value: Value) => string;

/** The times of the build and the verify of a row, from its commits. */
export type CommitTimes = { build?: number; verify?: number };

/** The time of an event, for the events of one kind. */
export type TimeOf = (event: TraceEvent) => number;

/** The inputs of one row's path: its merge, the keys and the event index. */
export type RowPathInput = { entry: MergedEntry; keys: Keys; index: EventIndex };

/** The events a row's loops are read from. */
export type LoopInput = { prEvents: TraceEvent[]; turns: TraceEvent[]; compactions: TraceEvent[]; bySession: Map<string, TraceEvent[]> };

/** A box on the page: where it sits, its lines of text, its classes and its id. */
export type NodeBox = { spot: Point; lines: string[]; classes: string; id: string };

/** The part of a step edge that is the same for a neighbouring step: its opening tag, stroke and label. */
export type EdgeOpening = { opening: string; stroke: string; label: string };

/** A step between two neighbouring columns, with its columns apart, signed. */
export type NeighbourEdge = { from: Point; to: Point; columns: number };

/** A drawn edge read back from the page: its rows and stroke width. */
export type DrawnEdge = { rows: number; stroke: number };

/** The options of a test's fixture turn: its cost, and the fields it adds. */
export type TurnOptions = { cost: number | null; extra?: Partial<TraceEvent> };

/** The fields of a fixture event that are not its kind, source or time. */
export type EventBase = { source: TraceEvent["source"]; extra: Partial<TraceEvent> };

/** The options of a fixture pull request's event. */
export type PrEventOptions = { number: number; repo: string | null; extra?: Partial<TraceEvent> };

/** The options of a fixture pull request. */
export type PullOptions = { row: number; mergedIso: string };

/** One phase a row was in: its wait there, and the spend of its turns there. */
export type Visit = { phase: string; waitMs: number | null; spend: Spend | null };

/** One merged row, as the map draws it: its steps, its visits, its spend and the loops it went round. */
export type RowPath = MergedEntry & { steps: Step[]; visits: Visit[]; held: boolean; totalDollars: number | null; totalFloor: boolean; loops: Record<string, Loop> };

/** The parts a model is built from: the window, the filter, the merged rows read and kept, the event index and the rows' paths. */
export type ModelParts = { window: TimeWindow; filter: MapFilter; population: MergedRowState[]; chosen: MergedRowState[]; index: EventIndex; rows: RowPath[] };
