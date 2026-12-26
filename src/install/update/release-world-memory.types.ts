/**
 * Types of `release-world-memory.ts`: the checkout a clone makes, named by its remote and its folder.
 */

/** A clone to make: the remote's folder, and the folder the checkout goes into. */
export type CheckoutClone = { work: string; directory: string };
