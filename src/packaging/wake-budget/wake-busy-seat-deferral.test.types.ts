/** A body that runs over a temporary directory, and what it returns. */
export type OverDirectory<T> = (directory: string) => T;
