/** Writes the one line a failed read leaves. */
export type LineLogger = (line: string) => void;

/** The events a reader returns, or a promise of them. */
export type EventsReader = () => Promise<Record<string, unknown>[]> | Record<string, unknown>[];

/** The clock, in epoch milliseconds, and the writer of the failed reads of one annotation. */
export type MeaningOptions = { log: LineLogger; now: number };

/** `progressing` marks a source that could not be read YET. */
export type ProgressMark = { progressing?: true };

/** Anything an error may carry, which a `progressing` mark is read from. */
export type MaybeProgressing = { progressing?: unknown };

/** A source that could not be read, and why; `progressing` when it is still being worked through. */
export type CannotAsk = { source: string; reason: string; progressing?: true };

/** A source that is not in the project, and the reason it has nothing to read. */
export type Unread = { source: string; reason: string };

/** What one reader gave: its events, the sources it could not ask, and the ones the project does not have. */
export type Observation = { events: Record<string, unknown>[]; cannotAsk: CannotAsk[]; notApplicable?: Unread[] };

/** The open row that holds the fix, and the newest comment an org account left on it (absent: the org has said nothing there yet). */
export type FixRow = { number: number; comment?: { author: string; at: number | string; text: string } };

/** By the event's key; `null` is "no row is open", a throw is "could not ask". */
export type FixRowReader = (key: string) => Promise<FixRow | null> | FixRow | null;

/** What the org has done about an incident: a row, no row, or nothing known. */
export type FixReading = { status: "row"; row: FixRow } | { status: "none" } | { status: "unknown" };

/** A read that always refuses: it never answers, it throws. */
export type ReadThatThrows = () => never | Promise<never>;
