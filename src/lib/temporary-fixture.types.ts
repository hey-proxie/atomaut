/** What removes one directory: a test passes its own to make a removal fail. */
export type DirectoryRemover = (directory: string) => void;

/** Work a test starts and does not wait for, which must settle before its directories are removed. */
export type PendingWrite = () => Promise<unknown>;
