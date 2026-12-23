// @ts-check
/**
 * The limits on a new-ticket request. This file must import nothing from Node: the board's page imports it, and `writer.ts` reads `node:fs`.
 * The server enforces these limits and the atomaut UI's New ticket dialog shows them, so they are defined here once.
 */

/** The longest request a new-ticket run takes, in characters. */
export const WRITER_REQUEST_CHARS = 8000;

/** The most tickets one writer run may create: the hook refuses a twenty-sixth creation. Room for an epic of 20 ideas in one repository, and a cap on a runaway run. */
export const MAX_CREATED = 25;
