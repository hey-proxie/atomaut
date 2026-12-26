/** The work that runs in a temporary directory, and the result it gives back. */
export type TemporaryDirectoryBody<T> = (directory: string) => T | Promise<T>;
