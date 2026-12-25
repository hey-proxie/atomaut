/** A gh call: runs gh with its arguments and returns its stdout. */
export type GhRun = (arguments_: string[]) => string;

/** The options of a listing: the gh call it is read through, when one is handed in. */
export type ListingDependencies = { run?: GhRun; };

/** The options of the issues listing: the gh call it is read through, and the tracker asked. */
export type IssuesDependencies = { run?: GhRun; repo?: string; };

/** A merged pull request as the reconciliation reads it: its number, and its merge commit when GitHub reports one. */
export type MergedPull = { number: number; mergeCommit?: { oid?: string; }; };
