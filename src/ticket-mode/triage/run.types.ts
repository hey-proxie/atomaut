/**
 * Types of `run.ts` and the stages it runs.
 */
import type { Budget } from "./budget.types.ts";
import type { Checked, Group, Note, Seams, TriageAsk } from "./triage.types.ts";

export type RunContext = Readonly<{ ask: TriageAsk; seams: Seams; folder: string; budget: Budget; batches: readonly (readonly Note[])[] }>;

export type Judged = Readonly<{ verdicts: readonly Checked[]; unjudged: readonly string[]; failures: readonly string[] }>;

export type Looked = Readonly<{ verdict: Checked; tokens: number | null }>;

export type LookedAgain = Readonly<{ verdicts: readonly Checked[]; tokens: number | null }>;

export type Grouped = Readonly<{ proposed: readonly Group[]; failures: readonly string[] }>;
