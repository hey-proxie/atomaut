// @ts-check
/** module: the first line of an error, for a message */

/**
 * The first line of an error, for a message. PURE.
 * @param error the error, or anything thrown
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];
