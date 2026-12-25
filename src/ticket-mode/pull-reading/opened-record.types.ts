/**
 * A pull request a run opened: its repository (`owner/name`) and its address. A run that wrote `working` has no outcome that lists its pull requests, so this record is the board's only list of them.
 */
export type OpenedPull = Readonly<{ repo: string; url: string }>;

/** The `stdout` field of the Bash tool's response, which a creating command's address is read from. */
export type BashOutput = { stdout?: unknown };

/** The text of a record file as it was read, or why it could not be read. */
export type RecordText = { text: string } | { problem: string };

/**
 * What the record in `ticketDir` holds, oldest first, and what is wrong with it: `problem` is null for a record that read whole (or is not there yet), and otherwise says why part of it was not read, so the caller can say so. A record that cannot be
 * read at all holds no pulls, and a line it cannot parse is left out; neither is read as "the run opened none".
 */
export type OpenedRecord = Readonly<{ pulls: readonly OpenedPull[]; problem: string | null }>;
