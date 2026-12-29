import type { sendsOfLogs, TraceEvent } from "../store.ts";
import type { TraceIndex } from "../store/trace-index.types.ts";

/** The counts of one settling pass. */
export type OutcomesReport = { settled: number; wrote: number; noOp: number; escalated: number; unknown: number; countedHours: number; pending: number; failed: string[]; };

/** Whether the store holds an id. */
export type HeldIds = { has: (id: string) => boolean; };

/** The state of the served-file reading, shared by its helpers. */
export type ServedTally = { held: HeldIds; seen: Set<string>; events: TraceEvent[]; failed: string[]; };

/** The inputs of one settling pass. */
export type SettleOptions = { index: TraceIndex; ghLedgers: string[]; promptLogs: string[]; servedLogs?: string[]; now: number; light?: boolean; };

/** The inputs of the corrected settling. */
export type CorrectedOptions = { index: TraceIndex; now: number; report: OutcomesReport; sends: ReturnType<typeof sendsOfLogs>; counted: Set<string>; };

/** What a wake is ruled on, past the events of the store. */
export type Ruling = { sends: ReturnType<typeof sendsOfLogs>; readable: (from: number, to: number) => boolean; now: number; };

/** The served files to read, and the wakes held by each file. */
export type ServedFiles = { files: string[]; held: HeldIds; };

/** The wake events read from the served files, and the files that failed. */
export type ServedEvents = { events: TraceEvent[]; failed: string[]; };

/** Adds one call to an hour and account. */
export type LedgerAdd = (hour: string, account: string, made: number) => void;

/** One line of a served-by-run file: a wake a run served, not the wake ledger. */
export type ServedRecord = { servedBy: "run"; at: number; session: string; causeKey: string; runId: string; cause?: unknown; };
