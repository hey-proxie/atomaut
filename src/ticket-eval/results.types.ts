/**
 * Types of `results.ts`: what a run of two arms recorded, one trial at a time.
 */

export type ArmName = "baseline" | "candidate";

/** How one trial ended. `missing-revision` and `not-started` say nothing about the arm's behaviour, so they are not judged. */
export type Outcome = "passed" | "failed" | "timeout" | "crashed" | "missing-revision" | "not-started";

export type Trial = Readonly<{
  case: string;
  arm: ArmName;
  /** 1 up to the plan's `trialsPerCase`. */
  trial: number;
  outcome: Outcome;
  reason: string | null;
  /** The commit of the one-commit task tree the builder worked in, which both arms of a case share. */
  taskCommit: string | null;
  /** The required checks of the case's recipe, and whether each passed. */
  checks: Readonly<Record<string, boolean>>;
  interventions: number | null;
  wallMs: number | null;
  tokens: number | null;
  costUsd: number | null;
}>;

/** A version of atomaut under test: what was asked for, and the commit it named, null when it named none. */
export type Revision = Readonly<{ ref: string; sha: string | null }>;

export type Results = Readonly<{
  version: 1;
  mode: "simulated" | "live";
  planSha: string;
  baseline: Revision;
  candidate: Revision;
  model: string;
  effort: string;
  /** Every case the run set out to cover, so one that never started is shown and not lost. */
  cases: readonly string[];
  trials: readonly Trial[];
  /** How often the holdout set had been used on the host when this run ended, this run included. Absent on results no run made. */
  holdoutUses?: number;
  /** Of the cases that were calibrated: how many are scorable, and how many tests were set aside. Absent when none was. */
  scoring?: ScoringTotals;
}>;

export type ScoringTotals = Readonly<{ calibrated: number; scorable: number; setAside: number }>;
