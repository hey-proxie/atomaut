/** A ledger line's tab-separated fields, and whether the line ends with the pool's counter. */
export type LedgerLine = { fields: string[]; shaped: boolean; };

/** The pool's counter a ledger line ends with: the calls used and the epoch the window resets at. */
export type LedgerCounter = { used: number; reset: number };
