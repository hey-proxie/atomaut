/** A read the test runs, which may write to stderr. */
/** A test body that runs in a temporary directory, which is named for it. */
export type InDirectoryBody = (directory: string) => void;
