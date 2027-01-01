/**
 * The offline demo: made-up results of two arms, one set for each thing the decision rule must get right. No model runs and no network is used.
 */
import type { MadeDemoTrial, Scenario, ScenarioSpec } from "./demo.types.ts";
import { planHash } from "./plan.ts";
import type { RunPlan } from "./plan.types.ts";
import type { Outcome, Results, Trial } from "./results.types.ts";

const CASES = 40;
const HALF = 20;
const MOST = 28;
/** Enough timeouts that the candidate's loss can be neither shown nor ruled out. */
const TIMEOUTS = 3;
const MINUTE_MS = 60_000;

/** What every scenario's results share, and what marks them as no real run. */
const SIMULATED = { version: 1, mode: "simulated", baseline: { ref: "main", sha: "a".repeat(40) }, model: "no model (simulated)", effort: "none" } as const;

const passesFirst = (count: number) => (index: number): Outcome => (index < count ? "passed" : "failed");

const SCENARIOS: readonly ScenarioSpec[] = [
  { name: "improvement", shows: "the candidate passes 8 cases the baseline fails", baseline: passesFirst(HALF), candidate: passesFirst(MOST) },
  { name: "regression", shows: "the candidate fails 8 cases the baseline passes", baseline: passesFirst(MOST), candidate: passesFirst(HALF) },
  { name: "tie", shows: "both arms pass the same cases", baseline: passesFirst(HALF), candidate: passesFirst(HALF) },
  { name: "timeout", shows: "the candidate runs out of time on 3 cases, which count as not passed", baseline: passesFirst(HALF), candidate: (index) => (index < TIMEOUTS ? "timeout" : passesFirst(HALF)(index)) },
  { name: "missing-revision", shows: "the candidate names a revision that does not exist", baseline: passesFirst(HALF), candidate: () => "missing-revision", candidateRevision: { ref: "no-such-branch", sha: null } },
];

/** Each scenario's simulated results, made under `plan`. */
export function demoScenarios(plan: RunPlan): Scenario[] {
  return SCENARIOS.map((spec) => ({ name: spec.name, shows: spec.shows, results: simulate(spec, plan) }));
}

/**
 * A scenario's results.
 * @param spec what the scenario is made from
 * @param plan the plan the results are made under
 */
function simulate(spec: ScenarioSpec, plan: RunPlan): Results {
  const cases = Array.from({ length: CASES }, (_, index) => `case-${String(index + 1).padStart(2, "0")}`);
  const candidate = spec.candidateRevision ?? { ref: "HEAD", sha: "b".repeat(40) };
  return { ...SIMULATED, planSha: planHash(plan), candidate, cases, trials: trialsOf(spec, cases, plan.trialsPerCase) };
}

/**
 * Every trial of a scenario: each case in each arm, `trialsPerCase` times.
 * @param spec what the scenario is made from
 * @param cases the cases' names
 * @param trialsPerCase the plan's trials
 */
function trialsOf(spec: ScenarioSpec, cases: readonly string[], trialsPerCase: number): Trial[] {
  return cases.flatMap((name, index) => (["baseline", "candidate"] as const).flatMap((arm) =>
    Array.from({ length: trialsPerCase }, (_, at) => trialOf({ case: name, index, arm, trial: at + 1, outcome: spec[arm](index) }))));
}

/** The made-up trial that an `identity` and its case's `index` ask for. Its figures follow from the outcome, so a report's numbers can be checked by hand. */
function trialOf({ index, ...identity }: MadeDemoTrial): Trial {
  const { outcome } = identity;
  if (outcome === "missing-revision") return { ...identity, reason: "the revision does not exist", taskCommit: null, checks: {}, interventions: null, wallMs: null, tokens: null, costUsd: null };
  const run = { ...identity, taskCommit: (index + 1).toString(16).padStart(40, "0"), tokens: 200_000, costUsd: 1 };
  if (outcome === "timeout") return { ...run, reason: "no answer in 30 minutes", checks: {}, interventions: 1, wallMs: 30 * MINUTE_MS };
  return { ...run, reason: null, checks: { typecheck: true }, interventions: outcome === "passed" ? 0 : 1, wallMs: 10 * MINUTE_MS };
}
