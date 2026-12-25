/** The rows the chairman labelled, read as an injection by `check`; `null` when the read is unreadable. */
export type ChairmanRowsRead = (where?: { repo?: string; }) => ReadonlySet<number> | null;
