/**
 * The shapes a waterfall is built from: spans, waits, runs, phases and the reading of one row.
 */
import type { TraceEvent } from "../store.ts";

/** from and to, in ms */
export type Span = [number, number];

/** A source of waits: the stretches it holds the row for, and the evidence it names. */
export type WaitSource = { source: string; label: string; inferred: boolean; evidence: string[]; spans: Span[] };

/** One wait a run has, and the time it took. */
export type Wait = { source: string; label: string; inferred: boolean; evidence: string[]; ms: number };

/** a run before it is classified: `to` is `null` while it is open */
export type Cut = { phase: string; label: string; from: number; to: number | null; state: "ended" | "open" | "cut"; note?: string };

/** The turns' spend: how many, how many priced, their dollars and tokens. */
export type Spend = { turns: number; priced: number; unpriced: number; dollars: number; tokens: number };

/** A thing that happened again: its kind, when, the phase it belongs to, and the evidence. */
export type Repeat = { kind: string; at: number; phase: string; summary: string; evidence: string[] };

/** Everything one pull request's events say, in the order the waterfall needs them. */
export type Pull = { number: number; opened?: TraceEvent; ready?: TraceEvent; heads: TraceEvent[]; reviews: TraceEvent[]; ci: TraceEvent[]; adds: TraceEvent[]; removes: TraceEvent[];
  merged?: TraceEvent; closed?: TraceEvent };

/** The events of one row and the reading's time, as the waterfall reads them. */
export type Context = { events: TraceEvent[]; turns: TraceEvent[]; wakes: TraceEvent[]; now: number; stop: number | null; filed?: TraceEvent; claim?: TraceEvent;
  pulls: Pull[]; rowClosed: TraceEvent[] };

/** The runs a phase has, and why it has none when it has none. */
export type Built = { runs: Cut[]; why: string | null };

/** a run with its end settled: an open one ends at the reading */
export type Resolved = Cut & { end: number };

/** A run, classified into working, waiting and unexplained time. */
export type Run = { phase: string; label: string; from: number; to: number | null; end: number; state: "ended" | "open" | "cut"; note?: string; wallClockMs: number;
  workingMs: number; waits: Wait[]; unexplainedMs: number };

/** A phase of the row: its state, its runs and its totals. */
export type Phase = { phase: string; state: "ended" | "open" | "cut" | "not reached" | "not held"; why: string | null; runs: Run[]; wallClockMs: number; exclusiveMs: number; workingMs: number;
  waits: Wait[]; unexplainedMs: number; spend: Spend & { bySession: Record<string, Spend>; }; repeats: Repeat[] };

/** The whole of one row's waterfall. */
export type Waterfall = {
  start: number | null; end: number | null; open: boolean; whole: { wallClockMs: number; workingMs: number; waits: Wait[]; unexplainedMs: number; };
  phases: Phase[]; between: Phase; spend: Spend & { bySession: Record<string, Spend>; }; repeats: Repeat[]; rows: number[];
};

/** The working stretches of a run, and the sources its waits are claimed from. */
export type WorkingAndWaits = { working: Span[]; sources: WaitSource[]; };
