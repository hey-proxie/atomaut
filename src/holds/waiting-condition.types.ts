/** One timeline event, as `answersGiven` reads it. */
export type TimelineEvent = { event?: string; label?: { name?: string; }; actor?: string; id?: number; created_at?: string; };

/** The claimant, when the claim took the row, and the caller's clock. */
export type ClaimReading = { claimant: string; claimedAt: string; nowMs: number; };

/** One answer the claimant is given: the session that answered, when its label came off, who took it off and the comment that carries it. */
export type AnswerGiven = { answered: string; removedAt: string; removedBy: string | null; commentId: number | null; };

/** One `answer:` removal read against the claim: the session its label names, the claimant, and the three tests of the answer-given window. */
export type AnswerRemoval = { answer: string; claimant: string; reapplied: boolean; inWindow: boolean; removedAt: string; claimedAt: string; };

/** When a label was put on, as the timeline gives it. */
export type LabelTime = { labelledAt: string; };

/** The part of a row a waiting condition reads: its blocking rows, body and labels. */
export type WaitingRow = { blockedBy?: { nodes?: { number?: number; state?: string; }[]; }; body?: string; labels?: ({ name?: string; } | string)[]; };

/** The part of a row a waiting condition reads, with its comments as well. */
export type WaitingRowWithComments = { blockedBy?: { nodes?: { number?: number; state?: string; }[]; }; body?: string; comments?: { body?: string; }[]; labels?: ({ name?: string; } | string)[]; };

/** What a row waits on: its open rows, a date, or the session that owes an answer. */
export type WaitingOn = { kind: "row"; numbers: number[]; } | { kind: "date"; date: string; } | { kind: "answer"; session: string; } | null;

/** What a fleet row waits on: the same as `WaitingOn`, and a fleet hold until a date. */
export type FleetWaitingOn = { kind: "row"; numbers: number[]; } | { kind: "date"; date: string; } | { kind: "answer"; session: string; } | { kind: "fleet-hold"; until: string; } | null;

/** The labels a row is read for an answer owed from. */
export type AnswerRow = { labels?: ({ name?: string; } | string)[]; };

/** A session that owes an answer on a row. */
export type AnswerWait = { kind: "answer"; session: string; };

/** A row's label, as a name or as text. */
export type LabelOrName = { name?: string; } | string;

/** The body and comments a row's `Not-before:` line is read from. */
export type NotBeforeRow = { body?: string; comments?: { body?: string }[] };

/** A waiting condition as it is described: its kind and what it names. */
export type WaitingDescription = { kind: string; numbers?: number[]; date?: string; session?: string; until?: string; };

/** An open row as the prose check reads it: its number, body and blocking rows. */
export type ProseIssue = { number?: number; body?: string; blockedBy?: { totalCount?: number; }; };

/** A row whose prose names a blocker, with the quote that names it. */
export type ProseBlocker = { number: number; quote: string; };
