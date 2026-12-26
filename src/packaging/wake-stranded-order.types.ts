/** A delivery that takes the herdr runner it is given and returns whatever the delivery returns. */
export type DeliverTo = (run: (arguments_: string[]) => string) => unknown;

/** A test body that is handed the scratch directory it may write into. */
export type ScratchBody<T> = (directory: string) => T;

/** The fields of one queued order a test builds with `order`. */
export type OrderOptions = { session: string; text: string; ageHours?: number; extra?: object };
