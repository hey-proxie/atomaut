import type { DecideInput } from "../tick/tick-decisions-and-flags/decide-orders.types.ts";
/** One spawned worker's entry in the fleet capture ledger: its rises and when it last rose. */
export type LedgerWorker = { rises: { at: number; by: number }[]; lastRoseAt: number | null };

/** The inputs of `readFleetCaptures`: the clock, the ledger's path and its reader. */
export type FleetCaptureReadOptions = { now: number; path?: string; read?: (path: string, encoding: "utf8") => string; };

/** What the fleet captured in the window: the count and the last capture's time, `null` when none. */
export type FleetCaptures = { captures24h: number; lastCaptureAt: number | null; };

/** The rows waiting on the fleet: their numbers, and the lab jobs dispatched and not yet ended. */
export type FleetWaiting = { rows: number[]; labJobs: string[]; };

/** The ready rows, pull requests, row branches and open rows that the shelving list is read from. */
export type ShelvingInput = Pick<DecideInput, "readyRows" | "prFiles" | "rowBranches" | "openRows">;

/** The inputs of `idleFact`: the open rows, pull requests, ready rows, shelving list and clock. */
export type IdleFactInput = { openRowsRead: any[] | null; prsRead: any[] | null; readyRead: any[] | null; shelved: Map<number, string> | null; now: number; };

/** The inputs of `shelvedCircleFact`: the open rows, pull requests, keyed pull requests and shelving list. */
export type ShelvedCircleInput = { openRowsRead: any[] | null; prsRead: any[] | null; keyedPrsRead: any[]; shelved: Map<number, string> | null; };
