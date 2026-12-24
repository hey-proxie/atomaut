/**
 * The shapes a waterfall is built from: spans, waits, runs, phases and the reading of one row.
 */
import type { TraceEvent } from "../store.ts";

/** from and to, in ms */
export type Span = [number, number];

export type WaitSource = { source: string; label: string; inferred: boolean; evidence: string[]; spans: Span[] };

export type Wait = { source: string; label: string; inferred: boolean; evidence: string[]; ms: number };

/** a run before it is classified: `to` is `null` while it is open */
export type Cut = { phase: string; label: string; from: number; to: number | null; state: "ended" | "open" | "cut"; note?: string };

export type Spend = { turns: number; priced: number; unpriced: number; dollars: number; tokens: number };

export type Repeat = { kind: string; at: number; phase: string; summary: string; evidence: string[] };

export type Pull = { number: number; opened?: TraceEvent; ready?: TraceEvent; heads: TraceEvent[]; reviews: TraceEvent[]; ci: TraceEvent[]; adds: TraceEvent[]; removes: TraceEvent[];
  merged?: TraceEvent; closed?: TraceEvent };

export type Context = { events: TraceEvent[]; turns: TraceEvent[]; wakes: TraceEvent[]; now: number; stop: number | null; filed?: TraceEvent; claim?: TraceEvent;
  pulls: Pull[]; rowClosed: TraceEvent[] };

export type Built = { runs: Cut[]; why: string | null };

/** a run with its end settled: an open one ends at the reading */
export type Resolved = Cut & { end: number };

export type Run = { phase: string; label: string; from: number; to: number | null; end: number; state: "ended" | "open" | "cut"; note?: string; wallClockMs: number;
  workingMs: number; waits: Wait[]; unexplainedMs: number };

export type Phase = { phase: string; state: "ended" | "open" | "cut" | "not reached" | "not held"; why: string | null; runs: Run[]; wallClockMs: number; exclusiveMs: number; workingMs: number;
  waits: Wait[]; unexplainedMs: number; spend: Spend & { bySession: Record<string, Spend>; }; repeats: Repeat[] };

export type Waterfall = {
  start: number | null; end: number | null; open: boolean; whole: { wallClockMs: number; workingMs: number; waits: Wait[]; unexplainedMs: number; };
  phases: Phase[]; between: Phase; spend: Spend & { bySession: Record<string, Spend>; }; repeats: Repeat[]; rows: number[];
};
