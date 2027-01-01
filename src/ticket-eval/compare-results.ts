/**
 * The verdict of a plan on a run's results. Better and worse need the plan's number of paired cases, its smallest improvement, more cases
 * gone that way than the other and an exact sign test below 0.05, and all of it still with every inconclusive case gone the other way.
 */
import { invalidities } from "./invalidities.ts";
import { pairsOf } from "./pairs.ts";
import { planHash } from "./plan.ts";
import type { RunPlan } from "./plan.types.ts";
import type { Results } from "./results.types.ts";
import { interval, mean, median, signTest, total, unseenShare } from "./statistics.ts";
import type { Change, Comparison, Evidence, Findings, Judgement, Measures, Pair, Totals } from "./verdict.types.ts";

const SIGNIFICANCE = 0.05;
/** Shares of thirds do not add up exactly, so a limit met to this is met. */
const ROUNDING = 1e-9;

/**
 * The comparison of the two arms under the plan. Invalid results are compared no further. PURE.
 * @param results the run's results
 * @param plan the plan written before the run
 */
export function compareResults(results: Results, plan: RunPlan): Comparison {
  const invalid = invalidities(results, plan);
  const { pairs, unpaired } = invalid.length === 0 ? pairsOf(results, plan.trialsPerCase) : { pairs: [], unpaired: [] };
  const evidence = evidenceOf(pairs);
  const totals = totalsOf(pairs);
  const brokenLimits = [...regressedChecks(pairs), ...costRise(results, pairs, plan)];
  const judged = invalid.length === 0 ? judge({ plan, pairs, unpaired: unpaired.length, evidence, totals, brokenLimits }) : { verdict: "invalid" as const, reasons: invalid };
  const { mode, baseline, candidate, model, effort, holdoutUses, scoring } = results;
  return { ...judged, mode, plan, planSha: planHash(plan), provenance: { baseline, candidate, model, effort, ...(holdoutUses !== undefined && { holdoutUses }), ...(scoring !== undefined && { scoring }) }, pairs, unpaired, totals, evidence, brokenLimits };
}

function judge(found: Findings): Judgement {
  const { plan, pairs, evidence, totals } = found;
  if (pairs.length < plan.minimumCases) return { verdict: "insufficient evidence", reasons: [`${pairs.length} paired cases, and the plan asks at least ${plan.minimumCases}`] };
  const delta = totals.quality.delta as number;
  const measured = `the pass rate changed by ${points(delta)} over ${pairs.length} paired cases (${evidence.wins} better, ${evidence.losses} worse, sign test p = ${evidence.p.toFixed(4)})`;
  const direction = Math.sign(delta);
  if (!isShown(found, direction, 0)) return judgeUnshown(measured, found);
  if (!isShown(found, direction, found.unpaired)) return { verdict: "insufficient evidence", reasons: [measured, `it could be overturned by the inconclusive cases (${found.unpaired}), had each gone the other way`] };
  return direction < 0 ? { verdict: "worse", reasons: [measured] } : judgeGain(measured, found);
}

/**
 * Whether the runs show a change in a direction: it is at least the smallest improvement, more cases went that way than the other, and the sign test is below 0.05.
 * The mean and the count of cases can disagree, when a few cases change a lot and many change a little, and then neither side is shown.
 * @param found what the runs showed
 * @param found.plan the plan
 * @param found.pairs the paired cases
 * @param found.evidence the statistics of the paired cases
 * @param found.totals the totals over the paired cases
 * @param direction 1 for a gain, -1 for a loss
 * @param against the inconclusive cases, each counted as gone wholly the other way
 */
function isShown({ plan, pairs, evidence, totals }: Findings, direction: number, against: number): boolean {
  const change = ((totals.quality.delta as number) * direction * pairs.length - against) / (pairs.length + against);
  const [ahead, behind] = direction > 0 ? [evidence.wins, evidence.losses] : [evidence.losses, evidence.wins];
  return change >= plan.minimumImprovement - ROUNDING && ahead > behind + against && signTest(ahead, behind + against) < SIGNIFICANCE;
}

/**
 * A change the runs do not show is no useful difference only when a useful one is ruled out.
 * @param measured what the pass rate did
 * @param found what the runs showed
 */
function judgeUnshown(measured: string, found: Findings): Judgement {
  const minimum = points(found.plan.minimumImprovement);
  if (!isRuledOut(found)) return { verdict: "insufficient evidence", reasons: [measured, `this neither shows a change of ${minimum} nor rules one out`] };
  const [low, high] = found.evidence.interval as [number, number];
  return { verdict: "no useful difference", reasons: [measured, `the 95% interval, ${points(low)} to ${points(high)}, lies inside the smallest useful change of ${minimum}`] };
}

/**
 * Whether a useful change either way is ruled out: by the interval, by enough cases that an unseen kind of case is rarer than that change, and whatever the inconclusive cases did.
 * @param found what the runs showed
 * @param found.plan the plan
 * @param found.pairs the paired cases
 * @param found.evidence the statistics of the paired cases
 * @param found.totals the totals over the paired cases
 * @param found.unpaired how many cases are inconclusive
 */
function isRuledOut({ plan, pairs, evidence, totals, unpaired }: Findings): boolean {
  const minimum = plan.minimumImprovement;
  const [low, high] = evidence.interval ?? [-1, 1];
  const shift = (Math.abs(totals.quality.delta as number) * pairs.length + unpaired) / (pairs.length + unpaired);
  return low > -minimum && high < minimum && unseenShare(pairs.length) < minimum && shift < minimum;
}

/**
 * A shown gain is better only when no limit is broken and the cost limit could be checked.
 * @param measured what the pass rate did
 * @param found what the runs showed
 * @param found.totals the totals over the paired cases
 * @param found.brokenLimits each limit the candidate broke
 */
function judgeGain(measured: string, { totals, brokenLimits }: Findings): Judgement {
  if (brokenLimits.length > 0) return { verdict: "no useful difference", reasons: [measured, "the gain does not count, because a limit is broken", ...brokenLimits] };
  if (totals.costUsd.unknownCases > 0) return { verdict: "insufficient evidence", reasons: [measured, "a trial's cost is unknown, so the cost limit cannot be checked"] };
  return { verdict: "better", reasons: [measured] };
}

const points = (share: number): string => `${share > 0 ? "+" : ""}${(share * 100).toFixed(1)} points`;

function evidenceOf(pairs: readonly Pair[]): Evidence {
  const differences = pairs.map(({ baseline, candidate }) => candidate.quality - baseline.quality);
  const wins = differences.filter((difference) => difference > ROUNDING).length;
  const losses = differences.filter((difference) => difference < -ROUNDING).length;
  const centre = mean(differences) ?? 0;
  const differenceSd = differences.length < 2 ? null : Math.sqrt(total(differences.map((difference) => (difference - centre) ** 2)) / (differences.length - 1));
  return { wins, losses, ties: differences.length - wins - losses, p: signTest(wins, losses), interval: interval(differences), differenceSd };
}

function totalsOf(pairs: readonly Pair[]): Totals {
  const change = (name: "quality" | keyof Measures): Change => {
    const known = pairs.filter(({ baseline, candidate }) => baseline[name] !== null && candidate[name] !== null);
    const before = mean(known.map(({ baseline }) => baseline[name] as number));
    const after = mean(known.map(({ candidate }) => candidate[name] as number));
    return { baseline: before, candidate: after, delta: before === null || after === null ? null : after - before, unknownCases: pairs.length - known.length };
  };
  return { quality: change("quality"), interventions: change("interventions"), wallMs: change("wallMs"), tokens: change("tokens"), costUsd: change("costUsd") };
}

/**
 * Each required check that passed less often in the candidate on some case. Case by case, so a check one case gains never hides the one another loses.
 * @param pairs the paired cases
 */
function regressedChecks(pairs: readonly Pair[]): string[] {
  return pairs.flatMap(({ case: name, baseline, candidate }) =>
    Object.entries(baseline.checks).filter(([check, share]) => (Object.hasOwn(candidate.checks, check) ? candidate.checks[check] : 0) < share).map(([check]) => `the required check ${check} regressed on ${name}`));
}

/**
 * The broken cost limit, when the median cost of a trial rose by more than the plan allows: its `maxMedianCostRise`.
 * @param results the run's results
 * @param pairs the paired cases, whose trials are the ones counted
 */
function costRise(results: Results, pairs: readonly Pair[], { maxMedianCostRise }: RunPlan): string[] {
  const paired = new Set(pairs.map((pair) => pair.case));
  const medianOf = (arm: string) => median(results.trials.filter((trial) => trial.arm === arm && paired.has(trial.case)).map(({ costUsd }) => costUsd).filter((cost) => cost !== null));
  const before = medianOf("baseline");
  const after = medianOf("candidate");
  if (before === null || after === null || after <= before * (1 + maxMedianCostRise) + ROUNDING) return [];
  return [`the median cost of a trial rose from $${before.toFixed(2)} to $${after.toFixed(2)}, more than the ${maxMedianCostRise * 100}% the plan allows`];
}
