/** The label and the comments a test puts on a draft pull request. */
export type DraftOptions = { labelled?: boolean; comments?: Record<string, unknown>[] };

/** An order `decide` returns, as these tests read it: only the cause that raised it. */
export type CausedOrder = { cause: string };

/** A pull request `reviewBlocked` reports, as these tests read it: its number and the code it was reported under. */
export type ReviewBlockedCode = { number: number; code: string };

/** A pull request as the label-age read leaves it: the time the label was applied, when it was read. */
export type AwaitingSinceRead = { awaitingSince?: string };
