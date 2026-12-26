/** A fake board that can be closed. */
export type ClosableBoard = { close: () => Promise<void> };

/** A run that resolves to a value. */
export type PendingRun<T> = () => Promise<T>;
