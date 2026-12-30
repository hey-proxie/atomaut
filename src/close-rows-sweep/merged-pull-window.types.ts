/** A merged pull request the sweep names by its number. */
export type MergedPr = { number: number; };

/** One read of the merged pull request, which a retry may run again. */
export type ReadAttempt<T> = () => T;

/** The wait between two attempts of a read, in milliseconds. */
export type Pause = (ms: number) => void;

/** A failed attempt to read a merged pull request: its cause, which attempt it was, and the wait before the next. */
export type FailedAttempt = { cause: unknown; attempt: number; pause: Pause; };
