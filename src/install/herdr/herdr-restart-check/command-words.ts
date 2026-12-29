/** The command's name, and what a thrown error says. */
export const COMMAND = "herdr:restart-check";

/** What `error` says. */
export const messageOf = (error: unknown): string => (Error.isError(error) ? error.message : String(error));
