import type { appendFileSync } from "node:fs";

/** One line of the ledger, read back: its kind, when it happened in epoch ms, and its ref. */
export type FailureEntry = { classKey: string, at: number, ref: string };

/** One event a tick saw: its kind, its ref, and when it happened (absent means the tick's own `now`, so an event dated by its source carries its own). */
export type FailureEvent = { classKey: string, ref: string, at?: number };

/** What recording did: how many lines were appended, how many were already logged, and the refusal, if any. */
export type RecordResult = { appended: number, skipped: number, refused: string | null };

/** The seams of the ledger: the appender, the reader and the reporter, each defaulting to the live one. */
export type LedgerIo = { append?: typeof appendFileSync, read?: (path: string) => string, report?: (line: string) => void };

/** The inputs of recording a tick's events: the ledger's file, the events, the tick's time and the seams. */
export type RecordFailuresOptions = { logPath: string, events: FailureEvent[], now: number } & LedgerIo;

/** The inputs of recording one event: the ledger's file, its kind, its ref, its time and the seams. */
export type RecordFailureOptions = { logPath: string, classKey: string, ref: string, now: number } & Pick<LedgerIo, "append" | "report">;

/** The kind and ref of one event, as the ledger writes them. */
export type FailureRef = { classKey: string, ref: string };

/** The body of a test that runs in a scratch directory: the directory, and the ledger's path inside it. */
export type ScratchBody = (directory: string, logPath: string) => void;
