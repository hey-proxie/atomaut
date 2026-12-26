// @ts-check
/** An object whose fields are read by name. */
export type Fields = Readonly<Record<string, unknown>>;

/** What a queue keeps by ticket key: each ticket's run log, or its CI record. */
export type ByTicket<T> = Readonly<Record<string, T>>;
