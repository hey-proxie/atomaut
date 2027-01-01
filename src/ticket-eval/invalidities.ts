/**
 * What makes a run's results no evidence at all, whatever they show: a comparison of them is invalid.
 */
import { planHash } from "./plan.ts";
import type { RunPlan } from "./plan.types.ts";
import type { Results, Trial } from "./results.types.ts";

/**
 * Why the results cannot be judged by this plan, or nothing when they can. PURE.
 * @param results the run's results
 * @param plan the plan they are compared under
 */
export function invalidities(results: Results, plan: RunPlan): string[] {
  const { baseline, candidate, trials } = results;
  const found = [
    results.planSha === planHash(plan) ? null : "the results were made under another plan",
    baseline.sha !== null && baseline.sha === candidate.sha ? `both arms are the same revision, ${baseline.sha}` : null,
    ...judgedWithoutRevision(results),
    ...trials.map((trial) => strayTrial(trial, results, plan)),
    ...repeated(trials),
    ...results.cases.map((name) => differentTasks(name, trials)),
  ];
  return [...new Set(found.filter((why) => why !== null))];
}

/**
 * Why a trial is none the run set out to make, by the cases of `results` and the plan's `trialsPerCase`. A trial beyond that number could be one chosen after the others were seen.
 * @param trial the recorded trial to check
 * @param results the run's results
 */
function strayTrial(trial: Trial, results: Results, { trialsPerCase }: RunPlan): string | null {
  if (!results.cases.includes(trial.case)) return `a trial names ${trial.case}, which is not one of the run's cases`;
  return trial.trial <= trialsPerCase ? null : `${trial.case} has a trial ${trial.trial}, and the plan asks ${trialsPerCase}`;
}

/** Each arm of `results` that has trials with a result although its revision names no commit. */
function judgedWithoutRevision(results: Results): (string | null)[] {
  return (["baseline", "candidate"] as const).map((arm) => {
    const isRun = results.trials.some((trial) => trial.arm === arm && trial.outcome !== "missing-revision" && trial.outcome !== "not-started");
    return isRun && results[arm].sha === null ? `the ${arm} names no commit, and it has trials with a result` : null;
  });
}

function repeated(trials: readonly Trial[]): string[] {
  const ids = trials.map(({ case: name, arm, trial }) => `${name} ${arm} trial ${trial}`);
  return ids.filter((id, at) => ids.indexOf(id) !== at).map((id) => `${id} is recorded twice`);
}

/**
 * Why a case's trials did not all work on the same task code.
 * @param name the case
 * @param trials every trial of the run
 */
function differentTasks(name: string, trials: readonly Trial[]): string | null {
  const commits = new Set(trials.filter((trial) => trial.case === name && trial.taskCommit !== null).map(({ taskCommit }) => taskCommit));
  return commits.size > 1 ? `${name} was not run on identical task code` : null;
}
