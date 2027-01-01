/** The message of `error`, cut to its first line for a note of the report. */
export const firstLine = (error: unknown): string => String((error as Error).message).split("\n", 1)[0];
