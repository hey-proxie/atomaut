/** How an attempt ended, from the comparison of its results (HEY-642). Only live results, a shown gain, no broken limit and a plan no laxer than the default qualify. PURE. */
import type { RunPlan } from "../../ticket-eval/plan.types.ts";
import type { Results } from "../../ticket-eval/results.types.ts";
import { total } from "../../ticket-eval/statistics.ts";
import type { Comparison } from "../../ticket-eval/verdict.types.ts";
import type { Ending } from "./verdict.types.ts";

/** The verdict of `comparison`, with `floor` the plan its own may be no laxer than. */
export function endingOf(comparison: Comparison, floor: RunPlan): Ending {
  const { mode, verdict, reasons, brokenLimits } = comparison;
  if (mode !== "live") return { verdict: "simulated", reason: `simulated: ${verdict}` };
  if (verdict === "invalid") return { verdict: "inconclusive", reason: `invalid results: ${reasons.join("; ")}` };
  if (brokenLimits.length > 0) return { verdict: "rejected", reason: `a broken limit: ${brokenLimits.join("; ")}` };
  if (verdict === "worse") return { verdict: "rejected", reason: verdict };
  if (verdict !== "better") return { verdict: "inconclusive", reason: verdict };
  return isAsStrict(comparison.plan, floor) ? { verdict: "qualified", reason: verdict } : { verdict: "inconclusive", reason: "better, under a plan laxer than default-plan.json" };
}

/** Whether `plan` asks at least what `floor` asks, in every field. */
const isAsStrict = (plan: RunPlan, floor: RunPlan): boolean =>
  plan.minimumImprovement >= floor.minimumImprovement && plan.minimumCases >= floor.minimumCases && plan.trialsPerCase >= floor.trialsPerCase && plan.maxMedianCostRise <= floor.maxMedianCostRise;

/** What the `trials` of a run in `mode` cost: 0 for simulated ones, which call no model, and null when a live trial's cost is unknown. */
export function costOf({ mode, trials }: Results): number | null {
  if (mode !== "live") return 0;
  const costs = trials.map(({ costUsd }) => costUsd);
  return costs.includes(null) ? null : total(costs as number[]);
}
