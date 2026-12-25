/** The last turn of the seat's transcript: its cache read, and the model it ran on. */
export type LastTurn = { cacheRead: number; model: string };

/** A host file parsed, which may hold a `tickets` block. */
export type ParsedHost = { tickets?: unknown };
