/** The text of a Decision as the ticket held it before and as it was written: the ticket's text before the write, or undefined when it could not be read, and the Decision's text. */
export type WrittenDecision = { before: string | undefined; text: string };

/** The part of a refused write's response body that names the tracker's error. */
export type RefusedBody = { error?: unknown };

/** A review as the gate's read gives it: its state, its author (a login, or an object that names one) and its text. */
export type GivenReview = { state?: string; author?: { login?: string }; body?: unknown };
