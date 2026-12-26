/** A promise and the call that resolves it. */
export type Deferred<T> = Readonly<{ promise: Promise<T>; resolve: Resolve<T> }>;

/** The call that resolves a promise with `value`. */
export type Resolve<T> = (value: T) => void;
