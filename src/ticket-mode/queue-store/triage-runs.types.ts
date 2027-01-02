// @ts-check
import type { Checked, Group, NoteMember } from "../triage/triage.types.ts";

/** Where the record is: the board's state directory. */
export type TriagePlace = Readonly<{ stateDir: string }>;

/** How a run stands or ended: `stopped` when starts were held back midway, `interrupted` when the board ended under it. */
export type TriageRunState = "running" | "done" | "failed" | "stopped" | "interrupted";

/** What a run found, none of it acted on: the tickets it would file, the ids it would close, how many it leaves held, and what asking cost. */
export type TriageFound = Readonly<{
  groups: readonly Group[]; refusedGroups: number; closing: readonly string[]; left: number; unjudged: readonly string[]; failures: readonly string[]; usd: number; readerTokens: number | null;
}>;

/** One run, keyed by its start (ms): how many notes it was handed, why it started, and, once ended, what it found or why it failed. */
export type TriageRun = Readonly<{ at: number; state: TriageRunState; due: string; notes: number; endedAt?: number; reason?: string; found?: TriageFound }>;

/** What one note was judged, by the run that started at `at`: the ids of the findings that were judged, the checked verdict, and the findings' whole text as it was read. */
export type TriageVerdict = Readonly<{ id: string; at: number; members: readonly string[]; verdict: Checked; text: readonly NoteMember[] }>;

/** What the record holds: the last run, and every verdict kept. */
export type TriageRecord = Readonly<{ lastRun: TriageRun | null; verdicts: readonly TriageVerdict[] }>;

/** The record's calls as the board makes them, each off its thread. */
export type RecordCalls = Readonly<{
  triageRecord: (place: TriagePlace) => Promise<TriageRecord | null>;
  recordTriage: (place: TriagePlace, run: TriageRun, verdicts?: readonly TriageVerdict[]) => Promise<void>;
  dropVerdicts: (place: TriagePlace, ids: readonly string[]) => Promise<void>;
  interruptRuns: (place: TriagePlace, now: number) => Promise<number>;
}>;

/** Any of the record's calls, as the thread makes it. */
export type AnyCall = (...given: readonly unknown[]) => unknown;

/** One call a thread is started for: its name, and what it is given. */
export type RecordCall = Readonly<{ name: keyof RecordCalls; given: readonly unknown[] }>;

/** What the thread posts back: what the call answered, or why it threw. */
export type RecordReply = Readonly<{ value: unknown }> | Readonly<{ error: string }>;

/** A row of either table: its record as text. */
export type StoredValueRow = { value: string };
