/** One line of the refresh ledger, as the tests read it back. */
export type LedgerLine = { type: string; session?: string; lastRefresh?: string; live?: number; firstRecorded?: boolean; };

/** The callback `withDirectory` runs with a fresh folder. */
export type WithDirectory<T> = (directory: string) => T;

/** One run of the gate: what it wrote on its two streams, its orders, the refresh ledger it wrote, and what the stand-in `herdr` was asked. */
export type GateRun = { ran: { stdout: string; stderr: string }; orders: any[]; ledger: string; herdrAsked: string; };

/** The cache that holds the one gate run the tests share, once it has been started. */
export type GateRunCache = { run?: Promise<GateRun> };
