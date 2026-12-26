/** The board's fix for a held check: the ticket it filed, or a writer run asked for one that has not ended. */
export type FixOwner = Readonly<{ ticket: string } | { requested: true }>;

/**
 * One read of the board's fix tickets: the fix that owns a check in a repository (`owner/name`), or null when none is filed or being filed; the last fix of the check that merged, or null; and whether a ticket's pull
 * requests merged.
 */
export type FixReads = Readonly<{ ownerOf: (repository: string, check: string) => FixOwner | null; lastMerged: (repository: string, check: string) => string | null; merged: (ticket: string) => boolean }>;

/** Reads the board's fix tickets as they are now. */
export type FixReadsReader = () => FixReads;
