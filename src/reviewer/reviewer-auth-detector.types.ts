/** One line of the refresh ledger, as the tests read it back. */
export type LedgerLine = { type: string; session?: string; lastRefresh?: string; live?: number; firstRecorded?: boolean; };

/** The callback `withDirectory` runs with a fresh folder. */
export type WithDirectory<T> = (directory: string) => T;
