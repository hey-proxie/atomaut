import type { countedHours, openStore, sendsOfLogs, TraceEvent } from "./store.ts";

/** The counts of one settling pass. */
export type OutcomesReport = { settled: number; wrote: number; noOp: number; escalated: number; unknown: number; countedHours: number; pending: number; failed: string[]; };
/** The state of the served-file reading, shared by its helpers. */
export type ServedTally = { held: ReadonlyMap<string, number>; seen: Set<string>; events: TraceEvent[]; failed: string[]; };

/** The inputs of one settling pass. */
export type SettleOptions = { store: ReturnType<typeof openStore>; ghLedgers: string[]; promptLogs: string[]; servedLogs?: string[]; now: number; light?: boolean; };

/** The inputs of the corrected settling. */
export type CorrectedOptions = { store: ReturnType<typeof openStore>; now: number; report: OutcomesReport; sends: ReturnType<typeof sendsOfLogs>; counted: ReturnType<typeof countedHours>; };

/** The served files to read, and the wakes held by each file. */
export type ServedFiles = { files: string[]; held: ReadonlyMap<string, number>; };

/** The wake events read from the served files, and the files that failed. */
export type ServedEvents = { events: TraceEvent[]; failed: string[]; };

/** Adds one call to an hour and account. */
export type LedgerAdd = (hour: string, account: string, made: number) => void;
