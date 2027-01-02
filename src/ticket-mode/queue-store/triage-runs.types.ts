// @ts-check
import type { Checked, Group, Importance, NoteMember } from "../triage/triage.types.ts";

/** Where the record is: the board's state directory. */
export type TriagePlace = Readonly<{ stateDir: string }>;

/** How a run stands or ended: `stopped` when starts were held back midway, `interrupted` when the board ended under it. */
export type TriageRunState = "running" | "done" | "failed" | "stopped" | "interrupted";

/** What a run found, none of it acted on: the tickets it would file, the ids it would close, how many it leaves held, and what asking cost. */
export type TriageFound = Readonly<{
  groups: readonly Group[]; refusedGroups: number; closing: readonly string[]; left: number; unjudged: readonly string[]; failures: readonly string[]; usd: number; readerTokens: number | null;
  /** What the board did with it; absent while `tickets.triage.act` is off. */
  acted?: TriageActed;
}>;

/** What one run did on the board: the keys it filed and queued, the ids of the notes it closed, and of those it added to an open ticket. */
export type TriageActed = Readonly<{ filed: readonly string[]; queued: readonly string[]; closed: readonly string[]; added: readonly string[] }>;

/**
 * One ticket the board set out to file, written BEFORE the tracker is asked, so that the day's ceiling counts it. `key` is set once it is filed, `unmarked` holds the ids still to be marked as in it, `serves` says it is to be
 * queued, until `queuedAt` or `isQueueDropped` says there is no more to do.
 */
export type TriageFiling = Readonly<{
  /** When it was first asked for, kept while a try may have reached the tracker. */
  since?: number;
  id: string; at: number; ids: readonly string[]; importance: Importance; serves: boolean; key?: string; unmarked?: readonly string[]; queuedAt?: number; isQueueDropped?: boolean;
}>;

/** One run, keyed by its start (ms): how many notes it was handed, why it started, and, once ended, what it found or why it failed. */
export type TriageRun = Readonly<{ at: number; state: TriageRunState; due: string; notes: number; endedAt?: number; reason?: string; found?: TriageFound }>;

/** What one note was judged, by the run that started at `at`: the ids of the findings that were judged, the checked verdict, and the findings' whole text as it was read. */
export type TriageVerdict = Readonly<{
  id: string; at: number; members: readonly string[]; verdict: Checked; text: readonly NoteMember[];
  /** The ticket the run's grouping put the note in, which is filed when a ceiling allows. */
  group?: Group;
  /** When triage closed the note, and the dismissal's words. A person's reopening removes it. */
  closed?: Readonly<{ at: number; reason: string }>;
  /** When a person opened it again: triage never closes it after that. */
  reopened?: number;
  /** Why the note is left to the owner, when acting on it cannot succeed. */
  owner?: string;
  /** Set on the verdict of the second try at an unsure note: there is no third. */
  isRetried?: boolean;
}>;

/** What the record holds: the last run, the last that ended `done` having judged, filed or closed a note, every verdict kept and every ticket set out to be filed. */
export type TriageRecord = Readonly<{ lastRun: TriageRun | null; lastDone: TriageRun | null; verdicts: readonly TriageVerdict[]; filings: readonly TriageFiling[] }>;

/** The record's calls as the board makes them, each off its thread. */
export type RecordCalls = Readonly<{
  triageRecord: (place: TriagePlace) => Promise<TriageRecord | null>;
  recordTriage: (place: TriagePlace, run: TriageRun, verdicts?: readonly TriageVerdict[]) => Promise<void>;
  dropVerdicts: (place: TriagePlace, ids: readonly string[]) => Promise<void>;
  interruptRuns: (place: TriagePlace, now: number) => Promise<number>;
  saveVerdicts: (place: TriagePlace, verdicts: readonly TriageVerdict[]) => Promise<void>;
  saveFiling: (place: TriagePlace, filing: TriageFiling) => Promise<void>;
  dropFiling: (place: TriagePlace, id: string) => Promise<void>;
}>;

/** Any of the record's calls, as the thread makes it. */
export type AnyCall = (...given: readonly unknown[]) => unknown;

/** One call a thread is started for: its name, and what it is given. */
export type RecordCall = Readonly<{ name: keyof RecordCalls; given: readonly unknown[] }>;

/** What the thread posts back: what the call answered, or why it threw. */
export type RecordReply = Readonly<{ value: unknown }> | Readonly<{ error: string }>;

/** A row of either table: its record as text. */
export type StoredValueRow = { value: string };
