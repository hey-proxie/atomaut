/**
 * The decision rule, each value worked out by hand. A sign test of w wins and no loss is 2 / 2^w, and each case is one pair whatever its trials.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { compareResults } from "./compare-results.ts";
import { interval, median, signTest, unseenShare } from "./statistics.ts";
import { PLAN, runOf, trialOf, withTrials } from "./trials.test.support.ts";
import type { MadeRun } from "./trials.test.support.types.ts";

/**
 * A run in which 15 cases go from no trial passing to all in one arm, and 30 lose one trial of three in that same arm.
 * @param big the arm the 15 cases favour
 */
function unevenRun(big: "baseline" | "candidate") {
  return withTrials(runOf({ cases: 45, baseline: 0, candidate: 0 }), (trial) => {
    const isBig = Number(trial.case.slice("case-".length)) <= 15;
    const isPassing = isBig ? trial.arm === big : trial.arm !== big && trial.trial === 1;
    return { ...trial, outcome: isPassing ? "passed" : "failed" };
  });
}

/**
 * The verdict on a run whose last `missing` cases never started in the candidate.
 * @param made the run
 * @param missing how many cases never started
 */
function verdictWithMissing(made: MadeRun, missing: number) {
  const results = withTrials(runOf(made), (trial) =>
    (Number(trial.case.slice("case-".length)) > made.cases - missing && trial.arm === "candidate" ? { ...trial, outcome: "not-started" } : trial));
  return compareResults(results, PLAN).verdict;
}

/** That `found` has a significant, large change of the mean and still shows neither side. */
function assertUnshown(found: ReturnType<typeof compareResults>) {
  assert.ok(found.evidence.p < 0.05);
  assert.ok(Math.abs(found.totals.quality.delta as number) > 0.1);
  assert.equal(found.verdict, "insufficient evidence");
}

const verdictOf = (cases: number, baseline: number, candidate: number) => compareResults(runOf({ cases, baseline, candidate }), PLAN).verdict;

test("the sign test is the exact two-sided one, and ties are left out", () => {
  assert.equal(signTest(6, 0), 2 / 64);
  assert.equal(signTest(5, 0), 2 / 32);
  assert.equal(signTest(8, 1), 2 * (1 + 9) / 512);
  assert.equal(signTest(1, 8), signTest(8, 1));
  assert.equal(signTest(3, 3), 1);
  assert.equal(signTest(0, 0), 1);
  assert.ok(signTest(600, 600) > 0.95, "no underflow to 0 with 1200 pairs");
  assert.ok(signTest(700, 500) < 0.001);
});

test("the median takes the middle, and the interval needs two pairs", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([]), null);
  assert.equal(interval([1]), null);
  const [low, high] = interval([0, 1]) as [number, number];
  assert.deepEqual([low.toFixed(3), high.toFixed(3)], ["-5.853", "6.853"]);
});

test("20 cases with 6 more passing are better, and 19 are not enough", () => {
  assert.equal(verdictOf(20, 10, 16), "better");
  assert.equal(verdictOf(19, 10, 16), "insufficient evidence");
  assert.match(compareResults(runOf({ cases: 19, baseline: 10, candidate: 16 }), PLAN).reasons[0], /19 paired cases, and the plan asks at least 20/);
});

test("20 cases with a small difference give insufficient evidence", () => {
  assert.equal(verdictOf(20, 10, 11), "insufficient evidence");
  assert.equal(verdictOf(20, 10, 12), "insufficient evidence", "the smallest improvement, but p = 0.5");
  assert.equal(verdictOf(20, 10, 15), "insufficient evidence", "p = 0.0625");
});

test("20 cases with 6 fewer passing are worse", () => {
  assert.equal(verdictOf(20, 16, 10), "worse");
});

test("cases that all tie rule out a 10-point change from 29 cases, and not from 28", () => {
  assert.equal(unseenShare(29).toFixed(3), "0.098");
  assert.equal(verdictOf(29, 10, 10), "no useful difference");
  assert.equal(verdictOf(28, 10, 10), "insufficient evidence");
  assert.equal(verdictOf(20, 10, 10), "insufficient evidence");
});

test("the mean and the count of cases must agree before either side is shown", () => {
  for (const arm of ["candidate", "baseline"] as const) assertUnshown(compareResults(unevenRun(arm), PLAN));
});

test("inconclusive cases that could overturn a result leave the evidence insufficient", () => {
  assert.equal(verdictWithMissing({ cases: 60, baseline: 0, candidate: 20 }, 40), "insufficient evidence", "20 paired wins, 40 never started");
  assert.equal(verdictWithMissing({ cases: 60, baseline: 20, candidate: 0 }, 40), "insufficient evidence");
  assert.equal(verdictWithMissing({ cases: 41, baseline: 0, candidate: 40 }, 1), "better", "one missing case cannot overturn 40 wins");
  assert.equal(verdictWithMissing({ cases: 60, baseline: 20, candidate: 20 }, 1), "no useful difference");
  assert.equal(verdictWithMissing({ cases: 60, baseline: 20, candidate: 20 }, 10), "insufficient evidence");
});

test("a trial with no task commit is not judged, and an arm that names no commit can have no result", () => {
  const results = runOf({ cases: 20, baseline: 10, candidate: 16 });
  const uncommitted = compareResults(withTrials(results, (trial) => (trial.arm === "candidate" ? { ...trial, taskCommit: null } : trial)), PLAN);
  assert.equal(uncommitted.pairs.length, 0);
  assert.match(uncommitted.unpaired[0].why, /candidate has 0 of 3 trials \(no task commit recorded\)/);
  const nameless = compareResults({ ...results, candidate: { ref: "gone", sha: null } }, PLAN);
  assert.equal(nameless.verdict, "invalid");
  assert.deepEqual(nameless.reasons, ["the candidate names no commit, and it has trials with a result"]);
});

test("a required check the candidate never ran has regressed, whatever its name", () => {
  const results = withTrials(runOf({ cases: 20, baseline: 10, candidate: 16 }), (trial) => ({ ...trial, checks: Object.fromEntries(trial.arm === "baseline" ? [["constructor", true]] : []) }));
  assert.equal(compareResults(results, PLAN).brokenLimits.length, 20);
});

test("a significant change under the smallest improvement is not better", () => {
  const found = compareResults(runOf({ cases: 200, baseline: 100, candidate: 110 }), PLAN);
  assert.equal(found.evidence.p, 2 / 1024);
  assert.equal(found.verdict, "no useful difference");
});

test("trials never inflate the sample: a case is one pair", () => {
  const plan = { ...PLAN, trialsPerCase: 30 };
  const found = compareResults(runOf({ cases: 5, baseline: 0, candidate: 5, plan }), plan);
  assert.equal(found.pairs.length, 5);
  assert.equal(found.verdict, "insufficient evidence");
});

test("a required check that regresses on one case stops a better verdict, though another case gains it", () => {
  const results = withTrials(runOf({ cases: 20, baseline: 10, candidate: 16 }), (trial) => {
    const isBroken = trial.case === "case-1" && trial.arm === "candidate";
    const isGained = trial.case === "case-2" && trial.arm === "baseline";
    return isBroken || isGained ? { ...trial, checks: { typecheck: false } } : trial;
  });
  const found = compareResults(results, PLAN);
  assert.deepEqual(found.brokenLimits, ["the required check typecheck regressed on case-1"]);
  assert.equal(found.verdict, "no useful difference");
});

/** The comparison of a gaining run whose candidate trials each cost `costUsd`, the baseline's costing 1. */
function costing(costUsd: number) {
  return compareResults(withTrials(runOf({ cases: 20, baseline: 10, candidate: 16 }), (trial) => (trial.arm === "candidate" ? { ...trial, costUsd } : trial)), PLAN);
}

test("a median cost 21% up stops a better verdict, and 20% does not", () => {
  assert.equal(costing(1.2).verdict, "better");
  assert.equal(costing(1.21).verdict, "no useful difference");
  assert.match(costing(1.21).brokenLimits[0], /rose from \$1\.00 to \$1\.21/);
});

test("an unknown cost never gives a better verdict, and is counted", () => {
  const results = withTrials(runOf({ cases: 20, baseline: 10, candidate: 16 }), (trial) => (trial.case === "case-1" ? { ...trial, costUsd: null } : trial));
  const found = compareResults(results, PLAN);
  assert.equal(found.verdict, "insufficient evidence");
  assert.equal(found.totals.costUsd.unknownCases, 1);
});

test("a timeout and a crash count as not passed, and a missing side is shown and never dropped", () => {
  const results = withTrials(runOf({ cases: 3, baseline: 3, candidate: 3 }), (trial) => {
    if (trial.arm !== "candidate") return trial;
    if (trial.case === "case-1") return { ...trial, outcome: trial.trial === 1 ? "timeout" : "crashed" };
    return trial.case === "case-2" && trial.trial === 1 ? { ...trial, outcome: "not-started", reason: "the cost limit was reached" } : trial;
  });
  const found = compareResults(results, PLAN);
  assert.equal(found.pairs[0].candidate.quality, 0);
  assert.deepEqual(found.unpaired, [{ case: "case-2", why: "candidate has 2 of 3 trials (not-started: the cost limit was reached)" }]);
  assert.equal(found.pairs.length, 2);
});

test("a case with no trial at all is inconclusive", () => {
  const results = runOf({ cases: 1, baseline: 1, candidate: 1 });
  assert.deepEqual(compareResults({ ...results, cases: ["case-1", "case-9"] }, PLAN).unpaired, [{ case: "case-9", why: "baseline has 0 of 3 trials; candidate has 0 of 3 trials" }]);
});

test("results made under another plan, or that are no fair comparison, are invalid and compared no further", () => {
  const results = runOf({ cases: 20, baseline: 10, candidate: 16 });
  const invalid = (changed: typeof results, plan = PLAN) => {
    const found = compareResults(changed, plan);
    assert.equal(found.verdict, "invalid");
    assert.equal(found.pairs.length, 0);
    return found.reasons.join("\n");
  };
  assert.match(invalid(results, { ...PLAN, minimumCases: 6 }), /another plan/);
  assert.match(invalid({ ...results, candidate: results.baseline }), /both arms are the same revision/);
  assert.match(invalid({ ...results, trials: [...results.trials, trialOf({ case: "case-1", arm: "candidate", trial: 1, outcome: "passed" })] }), /case-1 candidate trial 1 is recorded twice/);
  assert.match(invalid({ ...results, trials: [...results.trials, trialOf({ case: "case-1", arm: "candidate", trial: 4, outcome: "passed" })] }), /has a trial 4, and the plan asks 3/);
  assert.match(invalid({ ...results, trials: [...results.trials, trialOf({ case: "other", arm: "candidate", trial: 1, outcome: "passed" })] }), /not one of the run's cases/);
  assert.match(invalid(withTrials(results, (trial) => (trial.case === "case-1" && trial.arm === "candidate" ? { ...trial, taskCommit: "d".repeat(40) } : trial))), /case-1 was not run on identical task code/);
});
