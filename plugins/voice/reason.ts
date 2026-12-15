// @ts-check
/**
 * module: a thrown value in words, for a log line or a doctor row (HEY-70)
 */

/** The message of `error`, or the value itself when it is not an `Error`. */
export const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
