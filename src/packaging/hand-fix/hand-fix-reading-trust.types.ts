/** The counts of one window of the ledger's fixture: the changes examined, those unread, those a human made, and the day they landed. */
export interface Fixture { examined: number; unread: number; human?: number; at?: string }

/** The hand-fix figure a reading carries. */
export type HandFixNumbers = { handFixes: number };

/** A reading of yesterday that was read, with the hand-fix figure it held. */
export type ReadYesterday = { status: "read"; numbers: HandFixNumbers };
