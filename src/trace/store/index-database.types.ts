/** What reads a whole store into the index, between the enlarged cache and its restore. */
export type WholeStoreLoad = () => void;

/** Puts back the page cache of a connection after a load of a whole store has enlarged it. */
export type CacheRestore = () => void;

/** The work done while the index has its one writer: it returns what the transaction commits. */
export type WriteWork<T> = () => T;

/** The one row `PRAGMA user_version` gives. */
export type UserVersionRow = { user_version: number };
