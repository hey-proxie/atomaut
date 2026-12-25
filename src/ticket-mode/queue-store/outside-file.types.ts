// @ts-check
/** The field that says the board's state is in a database, and in which file. An older release writes the queue without it. */
export type Marked = Readonly<{ database?: string }>;
