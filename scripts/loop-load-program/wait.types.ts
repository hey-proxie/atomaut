/**
 * The types of `wait.ts`.
 */

/** A check that is made again until it holds: true or false, or a promise of one. */
export type Condition = () => boolean | Promise<boolean>;
