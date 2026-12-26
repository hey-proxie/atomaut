/** Decisions a round added to a ticket, and when. */
export type DecisionsAddedAt = { added: readonly string[]; now: number };

/** Decisions a hold added to a ticket: the first line of them, why no round started, whether the worker is briefed, and when. */
export type HeldAddedDecisions = Readonly<{ added: readonly string[]; why: string; atWork?: true; now: number }>;
