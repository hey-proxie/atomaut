/** What a read gave, or the error it threw. */
export type Attempt<T> = Readonly<{ value: T }> | Readonly<{ error: unknown }>;

/** A read that gives a value of type `T`, or throws. */
export type ReadOf<T> = () => Promise<T>;
