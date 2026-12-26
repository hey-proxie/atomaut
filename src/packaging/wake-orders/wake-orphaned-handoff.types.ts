/** What a holder row reads as: whether it is open, and the sessions it names, or null when the row is missing. */
export type HolderFacts = { open: boolean; sessions: string[] } | null;
/** The readings an orphaned-handoff test gives: the live labels, the ended sessions with when each ended, and each row's reading. */
export type HandoffReadings = { live: string[]; ended?: [string, number][]; rows: Record<number, HolderFacts> };
