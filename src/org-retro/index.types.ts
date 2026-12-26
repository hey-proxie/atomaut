/** A window of time, in epoch ms, from its start to its end. */
export type TimeWindow = { since: number; until: number };

/** A line of the tick journal or the wake ledger's text: when it was written, in epoch ms, and what it says. */
export type JournalLine = { at: number; message: string };

/** One delivery in the wake ledger: when it was written, its cause key, and the marker it carries when it is a marker line. */
export type LedgerEntry = { at: number; key: string; marker: string | null };
