/** The state lists a ruling check reads: the rows and the pull requests, each `null` when that list was refused. */
/** Work done inside a scratch directory that is removed afterwards, which returns its result. */
export type ScratchWork<T> = (directory: string) => T;

/** Work done inside a scratch directory that is removed afterwards, which resolves to its result. */
export type AsyncScratchWork<T> = (directory: string) => Promise<T>;
