
/** A fixture that closes. */
export type Closable = { close(): Promise<void> };

/** The entries an answer lists. */
export type EntriesReply = { entries: unknown[] };

/** The terminal an answer names. */
export type TerminalReply = { terminal: string };

/** Whether an answer says the board is paused. */
export type PausedReply = { paused: boolean };

/** A tracker or queue answer that refused, with the reason. */
export type ErrorBody = { error: string };

/** The status and body of a raw answer. */
export type RawReply = { status: number; body: string };

/** A boolean answer. */
export type ValueReply = { value: boolean };

/** The answer of a connection that is gone: its error and the last value it had. */
export type GoneBody = { error: string; lastKnown: { value: unknown; readAt: string } };

/** The labels an answer lists. */
export type LabelsReply = { labels?: unknown };
