
/** One attempt at a Linear call: it is given the signal that cuts it, and resolves to the answer. */
export type LinearAttempt<T> = (signal: AbortSignal) => Promise<T>;

/** The body of a Linear request: its GraphQL query. */
export type QueryBody = { query: string };
