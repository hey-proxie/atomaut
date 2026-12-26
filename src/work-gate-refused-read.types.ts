/** A read the test runs, which may write to stderr. */
export type ReadBody = () => void;
/** A test body that runs in a temporary directory, which is named for it. */
export type InDirectoryBody = (directory: string) => void;
/** A pull request as the test reads it back, with the patch ids it was enriched with. */
export type EnrichedPr = { patchIds?: Record<string, string> };
