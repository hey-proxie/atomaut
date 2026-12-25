import type { spawnSync } from "node:child_process";

/** One line of the refresh ledger, as the tests read it back. */
export type LedgerLine = { type: string; session?: string; lastRefresh?: string; live?: number; firstRecorded?: boolean; };

/** The callback `withDirectory` runs with a fresh folder. */
export type WithDirectory<T> = (directory: string) => T;

/** One run of the real gate: the process that ran, its orders, the refresh ledger it wrote, and what the stand-in `herdr` was asked. */
export type GateRun = { ran: ReturnType<typeof spawnSync>; orders: any[]; ledger: string; herdrAsked: string; };

/** The cache that holds the one gate run the tests share, once it has been made. */
export type GateRunCache = { run?: GateRun; };
