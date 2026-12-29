import type { StorePost } from "../../ticket-mode/failure-alerts/errors.types.ts";

/** Where the door reads and passes on to: the two stores, and the port of the collector that takes the shipper's figures. */
export type DoorStores = Readonly<{ logs: string; metrics: string; write: string }>;

/** What the door is made of: its folder (where the floor is), the addresses, its clock, its one line for each read, and the limits a test shortens. */
export type DoorOptions = Readonly<{ directory: string; stores: DoorStores; now?: () => number; say?: (line: string) => void; limits?: Partial<DoorLimits> }>;

/** How long one store query and a whole errors read may take, how long a third read waits for a slot, and how much of a store's answer is read. */
export type DoorLimits = Readonly<{ queryMs: number; readMs: number; waitMs: number; storeBytes: number }>;

/** What a read is given: the request's parameters, the time it came in, and the door it came to. */
export type ReadInput = Readonly<{ params: URLSearchParams; now: number; directory: string; stores: DoorStores; limits: DoorLimits }>;

/** What a read answers: the status, the body as sent, and what the door's log line says of it. */
export type ReadAnswer = Readonly<{ status: number; body: Readonly<Record<string, unknown>>; log?: ReadLog }>;

/** What the log line of an answered read says: never the text looked for, the expression or a row. */
export type ReadLog = Readonly<{ sinceMs: number; untilMs: number; rows: number; cut: readonly string[]; hidden: number }>;

export type Read = (input: ReadInput) => Promise<ReadAnswer>;

/** The stretch of time a read covers. */
export type Window = Readonly<{ sinceMs: number; untilMs: number }>;

/** A window with what was shortened in it, or why the request names none. */
export type WindowOutcome = Readonly<{ window: Window; cut: string[] }> | Readonly<{ error: string }>;

/** A row of an answer: its text fields by name. */
export type Row = Readonly<Record<string, string | number>>;

/** Rows after the secret check and the cut of long fields: those kept, how many were hidden, and how many had a field cut. */
export type Judged<T> = Readonly<{ rows: T[]; hidden: number; shortened: number }>;

/** A store's answer as far as it was read: whether the door stopped before its end. */
export type StoreAnswer = Readonly<{ response: Response; text: string; isStopped: boolean }>;

/** A query posted to a store: its address, its fields, and how long and how much the door waits for. */
export type StorePostInput = Readonly<{ url: string; body: URLSearchParams; signal: AbortSignal; limits: DoorLimits }>;

/** The lines asked for: the LogsQL filter the door built, whether it searches their text, and how many of the newest. */
export type LinesAsk = Readonly<{ filter: string; isSearch: boolean; limit: number; cut: string[] }>;

/** A post for the log store, whether its last answer was stopped, and what to say when one was. */
export type WholeRows = Readonly<{ post: StorePost; isStopped: () => boolean; cut: () => string[] }>;

/** A search of the log store: its filter and window, the post it goes by, and when it is given up. */
export type Search = Readonly<{ filter: string; window: Window; post: StorePost; signal: AbortSignal }>;

/** A page of a search: how many of the newest are left out, and how many are asked for. */
export type Page = Readonly<{ offset: number; size: number }>;

/** The newest lines that are shown, and whether more matched. */
export type NewestLines = Judged<Row> & Readonly<{ hasMore: boolean }>;

/** One series as VictoriaMetrics sends it. */
export type StoredSeries = Readonly<{ metric: Record<string, string>; values: [number, string][] }>;

/** One series as the door answers it. */
export type Series = Readonly<{ labels: Record<string, string>; points: [number, string][] }>;

/** A figures ask that the door takes: the expression, the step in seconds, and what was changed of it. */
export type FiguresAsk = Readonly<{ query: string; step: number; cut: string[] }>;
