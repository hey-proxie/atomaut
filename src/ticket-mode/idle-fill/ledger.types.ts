/** The UTC day and the tickets queued on it, one key for each run queued. */
export type IdleFillLedger = Readonly<{ day: string; keys: readonly string[] }>;

/** Where the ledger is read and written: the file in the board's state directory, or a test's memory. */
export type LedgerStore = Readonly<{ read: () => IdleFillLedger; write: (ledger: IdleFillLedger) => void }>;

/** The tickets the fill queued, and the time (ms) it queued them. */
export type FillAddition = Readonly<{ keys: readonly string[]; now: number }>;
