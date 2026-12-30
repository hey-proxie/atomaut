/** What is asked for: the lines since `sinceMs`, to `untilMs` when given, of one host and one unit when named. */
export type ErrorsAsk = Readonly<{ sinceMs: number; untilMs?: number; host?: string; unit?: string }>;

export type FailedUnit = Readonly<{ host: string; unit: string; failed: number; restarts: number; last: string }>;
export type RepeatedError = Readonly<{ host: string; unit: string; kind: string; total: number; example: string }>;
/**
 * `ownHost` is set only on a read of one host's own journal; `partial` when the board's user could not read all of it. `hidden` is the rows left out for a secret and `cut` what was left out for a limit, each only when there is any.
 * `storeDown` says why the other host's store could not be read, on an answer the journal gave in its place.
 */
export type ErrorsRead = Readonly<{ since: number; failedUnits: readonly FailedUnit[]; errors: readonly RepeatedError[]; ownHost?: string; partial?: boolean; hidden?: number; cut?: readonly string[]; storeDown?: string }>;


/** The two queries of one ask: the failed units, and the repeated errors. */
export type QueryPair = Readonly<{ failedUnits: string; errors: string }>;

/** A range the store reads: its address, the time the lines start at, the time they end at when not now, and the signal that gives up the read. */
export type Reading = Readonly<{ logs: string; sinceMs: number; untilMs?: number; signal: AbortSignal; post?: StorePost }>;

/** How a read is made when not as `atomaut errors` makes it: how long it may take, and what posts its queries. */
export type ReadThrough = Readonly<{ readMs?: number; post?: StorePost }>;

/** Posts the fields of one query to a store, given up at `signal`. */
export type StorePost = (url: string, body: URLSearchParams, signal: AbortSignal) => Promise<AskedResponse>;

/** One try's answer from the store: the response, and its text. */
export type AskedResponse = { response: Response; text: string };
