/**
 * Hand-made results for the decision rule's tests: the default plan, and runs in which each case's trials all end one way.
 */
import { readFileSync } from "node:fs";

import { DEFAULT_PLAN_FILE } from "./command.ts";
import { parsePlan, planHash } from "./plan.ts";
import type { ArmName, Results, Trial } from "./results.types.ts";
import type { MadeRun, MadeTrial, TrialChange } from "./trials.test.support.types.ts";

export const PLAN = parsePlan(readFileSync(DEFAULT_PLAN_FILE, "utf8"));

/**
 * Results of `cases` cases, of which the arms pass the first `baseline` and the first `candidate`.
 * @param made how many cases there are and how many each arm passes
 * @param made.cases how many cases
 * @param made.baseline how many of them the baseline passes
 * @param made.candidate how many of them the candidate passes
 * @param made.plan the plan the run is made under
 */
export function runOf({ cases, baseline, candidate, plan = PLAN }: MadeRun): Results {
  const names = Array.from({ length: cases }, (_, index) => `case-${index + 1}`);
  const passing: Record<ArmName, number> = { baseline, candidate };
  const trials = names.flatMap((name, index) => (["baseline", "candidate"] as const).flatMap((arm) =>
    Array.from({ length: plan.trialsPerCase }, (_, at) => trialOf({ case: name, arm, trial: at + 1, outcome: index < passing[arm] ? "passed" : "failed" }))));
  return { version: 1, mode: "simulated", planSha: planHash(plan), baseline: { ref: "main", sha: "a".repeat(40) }, candidate: { ref: "HEAD", sha: "b".repeat(40) }, model: "none", effort: "none", cases: names, trials };
}

/** A trial as `made`, which passes the required check and has every figure known. */
export function trialOf(made: MadeTrial): Trial {
  return { ...made, reason: null, taskCommit: "c".repeat(40), checks: { typecheck: true }, interventions: 0, wallMs: 1000, tokens: 100, costUsd: 1 };
}

/** The `results` with each trial replaced by what `change` answers for it. */
export const withTrials = (results: Results, change: TrialChange): Results => ({ ...results, trials: results.trials.map(change) });
