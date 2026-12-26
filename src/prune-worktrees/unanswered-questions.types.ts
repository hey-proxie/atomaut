/** A question about one path, answered with `T`, or with `F` when the answer failed. */
export type PathAskOrFailed<T, F> = (path: string) => T | F;

/** A question about one path, answered with `T`. */
export type PathAsk<T> = (path: string) => T;
