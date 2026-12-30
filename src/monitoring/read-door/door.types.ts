import type { StorePost } from "../../ticket-mode/failure-alerts/errors.types.ts";
import type { Slots } from "./slots.types.ts";

/** Where the door reads and passes on to: the two stores, and the port of the collector that takes the shipper's figures. */
export type DoorStores = Readonly<{ logs: string; metrics: string; write: string }>;

/** What the door is made of: its folder (where the floor is), the addresses, its clock, its one line for each read, and the limits a test shortens. */
export type DoorOptions = Readonly<{ directory: string; stores: DoorStores; now?: () => number; say?: (line: string) => void; limits?: Partial<DoorLimits> }>;

/** How long one store query and a whole errors read may take, how long a third read waits for a slot, and how much of a store's answer is read. */
export type DoorLimits = Readonly<{ queryMs: number; readMs: number; waitMs: number; storeBytes: number }>;

/** A listening door: what it is made of, and the slots its reads take. */
export type Door = Readonly<{ options: DoorOptions; slots: Slots }>;

/** What a read of the stores is given: the request's parameters, the time it came in, and the stores and limits it is read with. */
export type StoreInput = Readonly<{ parameters: URLSearchParams; now: number; stores: DoorStores; limits: DoorLimits }>;

/** What a read of the door is given: that, and the folder of the door, where its floor is. */
export type ReadInput = StoreInput & Readonly<{ directory: string }>;

/** What a read answers: the status, the body as sent, and what the door's log line says of it. */
export type ReadAnswer = Readonly<{ status: number; body: Readonly<Record<string, unknown>>; log?: ReadLog }>;

/** What the log line of an answered read says: never the text looked for, the expression or a row. A read with `match` or an expression says no `hidden`, because the line is itself read through the door. */
export type ReadLog = Readonly<{ sinceMs: number; untilMs: number; rows: number; cut: readonly string[]; hidden?: number }>;

export type Read = (input: ReadInput) => Promise<ReadAnswer>;

/** A request's path as received, and the parameters after it. */
export type AskedPath = Readonly<{ path: string; parameters: URLSearchParams }>;

/** A read that was asked for: its name in the log, what answers it, and its parameters. */
export type ReadRequest = Readonly<{ name: string; read: Read; parameters: URLSearchParams }>;

/** The stretch of time a read covers. */
export type Window = Readonly<{ sinceMs: number; untilMs: number }>;

/** A window, and what was shortened in it. */
export type CutWindow = Readonly<{ window: Window; cut: string[] }>;

/** Why a request is refused. */
export type Refused = Readonly<{ error: string }>;

/** The host and unit a request names. */
export type Names = Readonly<{ host?: string; unit?: string }>;

/** A row of an answer: its text fields by name. */
export type Row = Readonly<Record<string, string | number>>;

/** Gives the thread back, and resolves when it may be held again. */
export type Turn = () => Promise<void>;

/** Rows that are judged in one turn of the thread, and how many characters their texts hold together. */
export type Slice<T> = { rows: T[]; chars: number };

/** Rows after the secret check and the cut of long fields: those kept, how many were hidden, and how many had a field cut. */
export type Judged<T> = Readonly<{ rows: T[]; hidden: number; shortened: number }>;

/** The rows that fit in one answer, and what to say when some did not. */
export type Fitted<T> = Readonly<{ rows: T[]; cut: string[] }>;

/** What was read of a store's answer: its text, and whether the door stopped before its end. */
export type ReadText = Readonly<{ text: string; isStopped: boolean }>;

/** A store's answer as far as it was read. */
export type StoreAnswer = ReadText & Readonly<{ response: Response }>;

/** A query posted to a store: its address, its fields, and how long and how much the door waits for. */
export type StorePostInput = Readonly<{ url: string; body: URLSearchParams; signal: AbortSignal; limits: DoorLimits }>;

/** A post for the log store, whether its last answer was stopped, and what to say when one was. */
export type WholeRows = Readonly<{ post: StorePost; isStopped: () => boolean; cut: () => string[] }>;

/** The rows of an errors read as they are answered. */
export type ErrorRows = Readonly<{ failedUnits: Row[]; errors: Row[]; hidden: number; cut: string[] }>;

/** The named fields of a lines ask. */
export type LineFields = Names & Readonly<{ level: string | null; match: string | null }>;

/** The lines asked for: the LogsQL filter the door built, whether it searches their text, and how many of the newest. */
export type LinesAsk = Readonly<{ filter: string; isSearch: boolean; limit: number; cut: string[] }>;

/** A search of the log store: its filter and window, the post it goes by, whether the last answer was stopped, and when it is given up. */
export type Search = Readonly<{ filter: string; window: Window; post: StorePost; isStopped: () => boolean; signal: AbortSignal }>;

/** A page of a search: how many of the newest are left out, and how many are asked for. */
export type Page = Readonly<{ offset: number; size: number }>;

/** How far a search has got: the lines of the store it has passed, those of them with no secret, and whether there are no more. */
export type SearchSoFar = Readonly<{ offset: number; clean: readonly Row[]; isDone: boolean }>;

/** What a search is made over and by. */
export type SearchFor = Readonly<{ window: Window; store: WholeRows }>;

/** The newest lines that are shown, and whether more matched. */
export type NewestLines = Judged<Row> & Readonly<{ hasMore: boolean }>;

/** One series as VictoriaMetrics sends it. */
export type StoredSeries = Readonly<{ metric: Record<string, string>; values: [number, string][] }>;

/** A list of label names or values as VictoriaMetrics sends it. */
export type LabelList = Readonly<{ data: string[] }>;

/** A VictoriaMetrics answer, as far as the door reads it. */
export type MatrixAnswer = Readonly<{ data: { result: StoredSeries[] } }>;

/** One series as the door answers it. */
export type Series = Readonly<{ labels: Record<string, string>; points: [number, string][] }>;

/** The series of a store's answer, and what was cut on the way. */
export type FoundSeries = Readonly<{ series: readonly StoredSeries[]; cut: string[] }>;

/** The series that are shown, and what was cut. */
export type ShownSeries = Readonly<{ series: Series[]; cut: string[] }>;

/** A figures ask that the door takes: the expression, the step in seconds, and what was changed of it. */
export type FiguresAsk = Readonly<{ query: string; step: number; cut: string[] }>;
