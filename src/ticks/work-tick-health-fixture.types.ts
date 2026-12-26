
/** The work a test does inside a temporary directory, given its path. */
export type InTemporaryDirectory<T> = (directory: string) => T;
