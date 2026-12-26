/** One cause delivery on the ledger: when it was made, its cause key, and the session it went to. */
export type LedgerDelivery = { at: number; key: string; session: string; };

/** One line of the ledger being applied, with the deliveries kept so far. */
export type LedgerLine = { line: string; kept: LedgerDelivery[]; };
