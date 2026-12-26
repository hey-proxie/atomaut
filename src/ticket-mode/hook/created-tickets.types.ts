/** Reads the text of a file at a path: the writer's mark is read with one. */
export type MarkReader = (path: string) => string;

/** A new-ticket run's mark: the tools the board granted it, if the mark names any. */
export type WriterMark = { tools?: unknown };
