/** The record's state: the standing comment's id, the standing row the tick created, and the refused write (with its first time and reason) until one lands. */
export type TickRecordState = { commentId: number | null; row: number | null; unwritten: { since: number; why: string } | null };

/** What reading the state file gave: its text, or that it is missing, or why it could not be read. */
export type RecordStateRead = { text: string } | { missing: true } | { unreadable: string };

/** The state file's text with the path it was read from and the current time, for parsing it. */
export type RecordStateToParse = { text: string; path: string; now: number };
