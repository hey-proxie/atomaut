/** The body a temporary-directory helper runs, given the fresh directory it may write in. */
export type TemporaryDirectoryBody = (directory: string) => void;
