/**
 * The types of the `blocked` ruling tests: the arguments of the comment fixtures, and what a repeat declaration returns.
 */

/** The arguments of the worker's own `BLOCKED` comment fixture: the session that declared it, and the comment's number. */
export type BlockedCommentArguments = { session: string; id: number; };

/** The arguments of a seat's comment fixture: the seat, when it was posted, its number and its own words. */
export type SeatCommentArguments = { seat: string; createdAt: string; id: number; text?: string; };

/** What a repeat `blocked` declaration asked the code host to write, and what it printed. */
export type RedeclareResult = { written: string[]; lines: string[]; };
