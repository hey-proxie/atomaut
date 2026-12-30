/**
 * The types of `expectations.ts`.
 */

/** A check of one value: whether the value holds. */
export type Holds<T> = (value: T) => boolean;
