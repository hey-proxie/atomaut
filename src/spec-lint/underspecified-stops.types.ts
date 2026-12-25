/** One stop: when the comment that made it was written, the row it is on (null when unknown), and the spec field it names. */
export type UnderspecifiedStop = { at: number; row: number | null; field: string };

/** The stops of a window counted by field: the total, and the fields above the daily limit. */
export type UnderspecifiedReading = { status: "read"; total: number; byField: Record<string, number>; overLimit: string[] };

/** The window of comment times a read covers, in milliseconds from the epoch. */
export type StopWindow = { since: number; until: number };

/** The three fields of a row comment a stop is read from, each as GitHub returns it, so none is trusted until it is checked. */
export type RowCommentFields = { body?: unknown; created_at?: unknown; issue_url?: unknown };
