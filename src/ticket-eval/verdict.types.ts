/**
 * Types of `pairs.ts` and `compare-results.ts`: a case seen from both arms, and what the plan concludes from all of them.
 */
import type { RunPlan } from "./plan.types.ts";
import type { Results, Revision, Trial } from "./results.types.ts";

export type Verdict = "better" | "worse" | "no useful difference" | "insufficient evidence" | "invalid";

/** The measures a report compares, each null when a trial of it is unknown. */
export type Measures = Readonly<{ interventions: number | null; wallMs: number | null; tokens: number | null; costUsd: number | null }>;

/** One arm of one case, over its trials. */
export type Side = Measures & Readonly<{
  /** The share of the trials whose held-out acceptance passed. */
  quality: number;
  /** The variance of a trial's pass (0 or 1) over the trials. */
  variance: number;
  /** Each trial that did not pass. */
  failures: readonly Pick<Trial, "trial" | "outcome" | "reason">[];
  /** For each required check, the share of the trials that passed it. */
  checks: Readonly<Record<string, number>>;
}>;

export type Pair = Readonly<{ case: string; baseline: Side; candidate: Side }>;

/** A case one of whose sides could not be judged, and why. */
export type Unpaired = Readonly<{ case: string; why: string }>;

export type Change = Readonly<{ baseline: number | null; candidate: number | null; delta: number | null; unknownCases: number }>;

export type Totals = Readonly<Record<"quality" | keyof Measures, Change>>;

export type Evidence = Readonly<{ wins: number; losses: number; ties: number; p: number; interval: [number, number] | null; differenceSd: number | null }>;

export type Comparison = Readonly<{
  verdict: Verdict;
  reasons: readonly string[];
  mode: Results["mode"];
  plan: RunPlan;
  planSha: string;
  provenance: Readonly<{ baseline: Revision; candidate: Revision; model: string; effort: string; holdoutUses?: number; scoring?: Results["scoring"] }>;
  pairs: readonly Pair[];
  unpaired: readonly Unpaired[];
  totals: Totals;
  evidence: Evidence;
  brokenLimits: readonly string[];
}>;

/** What the runs showed, for the plan to conclude from. */
export type Findings = Readonly<{ plan: RunPlan; pairs: readonly Pair[]; unpaired: number; evidence: Evidence; totals: Totals; brokenLimits: readonly string[] }>;

export type Judgement = Readonly<{ verdict: Verdict; reasons: readonly string[] }>;
