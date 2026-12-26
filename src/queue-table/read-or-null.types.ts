/** A read that may throw: called with no arguments, it returns the value read. */
export type ReadAttempt<T> = () => T;
