/** The clock the shared answers are kept by: the time in milliseconds. */
export type Clock = () => number;

/** A write to GitHub that answers a value. */
export type Write<T> = () => T;

/** A write to GitHub that answers a promise of a value. */
export type AsyncWrite<T> = () => Promise<T>;

/** Drops what was read of the given repositories, so the next read of them is a fresh one. */
export type Drop = (repositories: readonly string[]) => void;
