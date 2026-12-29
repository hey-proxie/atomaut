/** Reads a file of the record by its path relative to the checkout, or answers null when it has none. */
export type RecordReader = (relativePath: string) => string | null;
