/**
 * The words that mark a row comment as the chairman's verified answer. A LEAF THAT IMPORTS NOTHING, because row mode reads it (`work-gate/causes/rows-chairman.ts`): read from
 * `answers.ts`, it held row mode and the messaging modules in one import cycle, and `check:changed` selected the tests of both for a change to either (HEY-80).
 *
 * @module
 */

/** The words the chairman's answer line starts with. Only `answers.ts` writes the line. */
export const PROVENANCE = "Chairman answered via Telegram, verified id";
