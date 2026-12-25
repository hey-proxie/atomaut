/** A check list as GraphQL answers it: its checks, and whether another page follows. */
export type Contexts = Readonly<{ pageInfo?: Readonly<{ hasNextPage?: boolean; endCursor?: string | null }>; nodes?: readonly unknown[] }>;

/** The check list as far as it was read, and why it stops short of the whole (null when it is whole). */
export type ReadRollup = Readonly<{ contexts: Contexts; cut: string | null }>;

/** The owner and name of the repository whose commit's check list is read. */
export type CheckRepository = Readonly<{ owner: string; name: string }>;

/** The commit a later check page is asked of, and the cursor to read after. */
export type CommitPageAt = Readonly<{ oid: string; cursor: string }>;

/** Reads the page of a check list after a cursor, answering `gh`'s text for it. */
export type CheckPageReader = (cursor: string) => Promise<string>;

/** Reads the page of a check list after a cursor, answering `gh`'s text for it, without yielding. */
export type CheckPageReaderSync = (cursor: string) => string;
