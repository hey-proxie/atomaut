/**
 * Types of `plan.ts`: the rule a run is judged by, written down before any result exists.
 */

/** The rule a run is judged by. */
export type RunPlan = Readonly<{
  version: 1;
  primaryMetric: "held-out-pass-rate";
  /** The smallest rise of the pass rate worth having, as a share: 0.1 is 10 points. */
  minimumImprovement: number;
  /** The fewest paired cases a verdict is given on. */
  minimumCases: number;
  trialsPerCase: number;
  /** The most the median cost of a trial may rise, as a share of the baseline's. */
  maxMedianCostRise: number;
}>;
