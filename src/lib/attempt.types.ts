/** What a piece of work came to: its value, or what it threw. The caller checks `ok` and decides what a failure means. */
export type Attempted<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** A piece of work that gives its value, or throws. */
export type AttemptWork<T> = () => T;

/** A piece of work that gives its value, or throws, or gives a promise of it. */
export type AttemptAsyncWork<T> = () => Promise<T> | T;
