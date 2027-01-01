/**
 * The trials of a run, laid out as one pair for each case. A case is one pair whatever its trials, so more trials never make a larger sample.
 */
import type { PairedRun, TrialFigure, TrialPredicate } from "./pairs.types.ts";
import type { ArmName, Results, Trial } from "./results.types.ts";
import { mean, total } from "./statistics.ts";
import type { Measures, Pair, Side, Unpaired } from "./verdict.types.ts";

/** A timeout and a crash are what the arm did, so they are judged and count as not passed. */
const JUDGED = new Set<Trial["outcome"]>(["passed", "failed", "timeout", "crashed"]);

/** A trial is judged by its `outcome`, and only with a `taskCommit`: without one it cannot be shown to have worked on the same code as the other arm. */
const isJudged = ({ outcome, taskCommit }: Trial): boolean => JUDGED.has(outcome) && taskCommit !== null;
const ARMS: readonly ArmName[] = ["baseline", "candidate"];

/**
 * The paired cases, and each case one of whose sides has fewer judged trials than the plan asks. PURE.
 * @param results the run's results
 * @param trialsPerCase the plan's trials for each case and arm
 */
export function pairsOf(results: Results, trialsPerCase: number): PairedRun {
  const laid = results.cases.map((name) => caseOf(name, results.trials.filter((trial) => trial.case === name), trialsPerCase));
  return { pairs: laid.filter((each): each is Pair => "baseline" in each), unpaired: laid.filter((each): each is Unpaired => "why" in each) };
}

/**
 * A case's pair, or why it has none.
 * @param name the case
 * @param trials the case's trials, of both arms
 * @param wanted the plan's trials for each arm
 */
function caseOf(name: string, trials: readonly Trial[], wanted: number): Pair | Unpaired {
  const [baseline, candidate] = ARMS.map((arm) => trials.filter((trial) => trial.arm === arm));
  const why = [whyUnjudged("baseline", baseline, wanted), whyUnjudged("candidate", candidate, wanted)].filter((reason) => reason !== null);
  return why.length === 0 ? { case: name, baseline: sideOf(baseline), candidate: sideOf(candidate) } : { case: name, why: why.join("; ") };
}

/**
 * Why an arm's side of a case cannot be judged, or null when it can.
 * @param arm which side of the case
 * @param trials the arm's trials of the case
 * @param wanted the plan's trials for each case
 */
function whyUnjudged(arm: ArmName, trials: readonly Trial[], wanted: number): string | null {
  const judged = trials.filter((trial) => isJudged(trial)).length;
  if (judged === wanted) return null;
  const why = trials.filter((trial) => !isJudged(trial)).map(({ outcome, reason }) => {
    if (JUDGED.has(outcome)) return "no task commit recorded";
    return reason === null ? outcome : `${outcome}: ${reason}`;
  });
  return `${arm} has ${judged} of ${wanted} trials${why.length === 0 ? "" : ` (${[...new Set(why)].join(", ")})`}`;
}

/** One arm of a case over its `trials`, all judged. */
function sideOf(trials: readonly Trial[]): Side {
  const quality = shareOf(trials, ({ outcome }) => outcome === "passed");
  return {
    quality,
    variance: total(trials.map(({ outcome }) => ((outcome === "passed" ? 1 : 0) - quality) ** 2)) / trials.length,
    failures: trials.filter(({ outcome }) => outcome !== "passed").map(({ trial, outcome, reason }) => ({ trial, outcome, reason })),
    checks: checkSharesOf(trials),
    ...measuresOf(trials),
  };
}

const shareOf = (trials: readonly Trial[], isCounted: TrialPredicate): number => trials.filter(isCounted).length / trials.length;

/** For each check any of `trials` ran, the share of all of them that passed it. */
function checkSharesOf(trials: readonly Trial[]): Record<string, number> {
  const checks = [...new Set(trials.flatMap((trial) => Object.keys(trial.checks)))];
  return Object.fromEntries(checks.map((name) => [name, shareOf(trials, (trial) => trial.checks[name] === true)]));
}

/** The mean of each figure over `trials`, null when any of them does not know it. */
function measuresOf(trials: readonly Trial[]): Measures {
  const known = (read: TrialFigure) => {
    const values = trials.map(read).filter((value) => value !== null);
    return values.length === trials.length ? mean(values) : null;
  };
  return { interventions: known((trial) => trial.interventions), wallMs: known((trial) => trial.wallMs), tokens: known((trial) => trial.tokens), costUsd: known((trial) => trial.costUsd) };
}
