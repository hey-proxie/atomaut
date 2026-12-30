// @ts-check
/**
 * How many quiet samples in a row end pressure. On its own and importing nothing, so that the runner's wait for a quiet disk reads the same count as `state.ts` (HEY-551).
 * @module
 */

/** The samples under the marks it takes to leave `pressure`: 15 s at one sample in 5 s. */
export const QUIET_SAMPLES = 3;
