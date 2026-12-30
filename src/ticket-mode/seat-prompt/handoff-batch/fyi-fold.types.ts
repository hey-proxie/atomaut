/** The facts of a queued order that say whether it is held as an FYI: its session, its declarations, and whether it re-sends a killed order. */
export type FyiFacts = { session: string; decision?: boolean; fyi?: boolean; resume?: boolean; };

/** An order in the queue, as a fold over it reads it: its id, session, text, when it was queued, and whether it has a decision or is an FYI. */
export type FoldedHandoff = { id: string; session: string; queuedAt?: number; decision?: boolean; fyi?: boolean; resume?: boolean; };

/** Tells whether a label is a lead seat. */
export type LeadTest = (label: string) => boolean;

/** The options of {@link foldFyis}: the clock, and the lead-seat test. */
export type FoldFyisOptions = { now?: number; isLead?: LeadTest; };

/** The orders of a fold split into what is delivered, what is held as FYIs, and what has expired. */
export type FoldedFyis<T> = { deliver: T[]; held: T[]; expired: T[]; };
