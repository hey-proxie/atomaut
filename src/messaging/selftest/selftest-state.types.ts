import type { LedgerLine } from "../ledger/ledger.types.ts";

/** A run that was sent and waits for the seat: its release, the queued entry and its taker, when it was queued, its update and whether `ceo` took it. */
export type PendingRun = { version: string; handoff: LedgerLine["handoff"]; taker: LedgerLine["taker"]; queuedAt: number; updateId: number; degraded: boolean };

/** What the state file holds between ticks. */
export interface SelftestState {
  lastPassed: string | null;
  decidedFor: string | null;
  lastAttemptAt: number | null;
  lastRed: string | null;
  lastReported: string | null;
  pending: PendingRun | null;
}

/** Whether to spawn the self-test, and the line to print when not spawning says something. */
export interface SelftestSpawn {
  spawn: boolean;
  line: string | null;
}

/** What the tick knows when it decides whether a child is worth spawning: the state file, the release, and the time now. */
export type WorthAChildInput = { state: SelftestState; current: string | null; now: number };

/** The release a back-off is for, and how long the back-off still has to run. */
export type BackoffInput = { current: string | null; waitMs: number };

/** The ledger and state files the self-test keeps beside the messaging ledger. */
export type SelftestPaths = { ledger: string; state: string };
