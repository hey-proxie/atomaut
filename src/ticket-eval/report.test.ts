import assert from "node:assert/strict";
import { test } from "node:test";

import { compareResults } from "./compare-results.ts";
import { renderMarkdown, renderSummary } from "./report.ts";
import { parseResults } from "./results.ts";
import { PLAN, runOf, withTrials } from "./trials.test.support.ts";

const reportOf = (results: ReturnType<typeof runOf>) => renderMarkdown(compareResults(results, PLAN));

test("a change is signed only when it is a rise, and a figure no trial knows shows as unknown", () => {
  const same = reportOf(runOf({ cases: 30, baseline: 10, candidate: 10 }));
  assert.match(same, /\| Quality \| 33\.3% \| 33\.3% \| 0\.0 points \|\n/);
  assert.match(same, /\| Tokens \| 100 \| 100 \| 0 \|\n/);
  assert.match(reportOf(runOf({ cases: 20, baseline: 10, candidate: 16 })), /\| Quality \| 50\.0% \| 80\.0% \| \+30\.0 points \|\n/);
  const unknown = reportOf(withTrials(runOf({ cases: 2, baseline: 1, candidate: 1 }), (trial) => ({ ...trial, tokens: null })));
  assert.match(unknown, /\| Tokens \| \? \| \? \| \? \(2 unknown left out\) \|\n/);
});

test("a case whose trials disagreed is counted in the arm where they did", () => {
  const results = withTrials(runOf({ cases: 3, baseline: 3, candidate: 3 }), (trial) =>
    (trial.case === "case-1" && trial.arm === "candidate" && trial.trial === 1 ? { ...trial, outcome: "failed" } : trial));
  assert.match(reportOf(results), /Cases whose trials disagreed: baseline 0, candidate 1\n/);
});

test("totals and evidence are shown for paired cases only, and the summary leaves out the case rows", () => {
  const paired = runOf({ cases: 2, baseline: 1, candidate: 1 });
  assert.match(reportOf(paired), /## Paired totals over 2 cases[\s\S]*## Evidence[\s\S]*## Cases/);
  assert.doesNotMatch(renderSummary(compareResults(paired, PLAN)), /## Cases/);
  assert.doesNotMatch(reportOf({ ...paired, trials: [] }), /Paired totals|## Evidence/);
});

test("the spread between cases needs two of them", () => {
  assert.equal(compareResults(runOf({ cases: 1, baseline: 0, candidate: 1 }), PLAN).evidence.differenceSd, null);
  assert.equal(compareResults(runOf({ cases: 2, baseline: 0, candidate: 1 }), PLAN).evidence.differenceSd?.toFixed(3), "0.707");
});

test("the report says how often the holdout set was used, and nothing where it never was", () => {
  const run = runOf({ cases: 1, baseline: 1, candidate: 1 });
  assert.match(reportOf({ ...run, holdoutUses: 2 }), /The holdout set has been used 2 times on this host/);
  for (const results of [run, { ...run, holdoutUses: 0 }]) assert.doesNotMatch(reportOf(results), /holdout set has been used/);
});

test("the report says how many cases are scorable and how many tests were set aside, and the results file keeps it", () => {
  const results = { ...runOf({ cases: 1, baseline: 1, candidate: 1 }), scoring: { calibrated: 20, scorable: 14, setAside: 31 } };
  const kept = parseResults(JSON.stringify(results));
  assert.match(reportOf(kept), /- Scoring: 14 of 20 calibrated cases are scorable, and 31 tests were set aside\n/);
  assert.doesNotMatch(reportOf(runOf({ cases: 1, baseline: 1, candidate: 1 })), /Scoring/);
  assert.throws(() => parseResults(JSON.stringify({ ...results, scoring: { ...results.scoring, setAside: -1 } })), /scoring: setAside must be a whole number from 0/);
  assert.throws(() => parseResults(JSON.stringify({ ...results, scoring: 3 })), /scoring must be an object/);
});
