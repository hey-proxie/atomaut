/** One timeline event, as `answersGiven` reads it. */
/** The part of a row a waiting condition reads, with its comments as well. */
export type WaitingRowWithComments = { blockedBy?: { nodes?: { number?: number; state?: string; }[]; }; body?: string; comments?: { body?: string; }[]; labels?: (string | { name?: string; })[]; };

/** What a row waits on: its open rows, a date, or the session that owes an answer. */
export type WaitingOn = { kind: "row"; numbers: number[]; } | { kind: "date"; date: string; } | { kind: "answer"; session: string; } | null;

/** The labels a row is read for an answer owed from. */
export type AnswerRow = { labels?: (string | { name?: string; })[]; };

/** A session that owes an answer on a row. */
export type AnswerWait = { kind: "answer"; session: string; };

/** A row's label, as a name or as text. */
export type LabelOrName = string | { name?: string; };

/** The body and comments a row's `Not-before:` line is read from. */
export type NotBeforeRow = { body?: string; comments?: { body?: string }[] };

/** An open row as the prose check reads it: its number, body and blocking rows. */
export type ProseIssue = AnswerRow & { number?: number; body?: string; blockedBy?: { totalCount?: number; }; };

/** A row whose prose names a blocker, with the quote that names it. */
export type ProseBlocker = { number: number; quote: string; };
