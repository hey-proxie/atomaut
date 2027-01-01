import assert from "node:assert/strict";
import { test } from "node:test";

import { parsePlan, planHash } from "./plan.ts";
import { parseResults } from "./results.ts";
import { PLAN, runOf } from "./trials.test.support.ts";

test("the default plan is the ticket plan's: 10 points, 20 cases, 3 trials, 20% more cost", () => {
  assert.deepEqual(PLAN, { version: 1, primaryMetric: "held-out-pass-rate", minimumImprovement: 0.1, minimumCases: 20, trialsPerCase: 3, maxMedianCostRise: 0.2 });
});

test("a plan's hash follows its values, not the file's layout", () => {
  const reversed = JSON.stringify(Object.fromEntries(Object.entries(PLAN).toReversed()));
  assert.equal(planHash(parsePlan(reversed)), planHash(PLAN));
  assert.notEqual(planHash({ ...PLAN, minimumCases: 21 }), planHash(PLAN));
});

test("a wrong, missing or unknown field of a plan is refused by name", () => {
  const refused = (changed: object, why: RegExp) => assert.throws(() => parsePlan(JSON.stringify({ ...PLAN, ...changed })), why);
  refused({ minimumImprovement: 0 }, /minimumImprovement must be/);
  refused({ minimumImprovement: 10 }, /minimumImprovement must be/);
  refused({ minimumImprovement: "0.5" }, /minimumImprovement must be/);
  refused({ maxMedianCostRise: -1 }, /maxMedianCostRise must be/);
  refused({ minimumCases: 0 }, /minimumCases must be/);
  refused({ trialsPerCase: 1.5 }, /trialsPerCase must be/);
  refused({ maxMedianCostRise: null }, /maxMedianCostRise must be/);
  refused({ primaryMetric: "similarity" }, /primaryMetric must be/);
  refused({ version: 2 }, /version must be/);
  refused({ minimumCase: 1 }, /unknown field, minimumCase/);
  assert.throws(() => parsePlan("{"), /the plan is not JSON/);
  assert.throws(() => parsePlan("[]"), /the plan is not an object/);
});

test("results are read strictly: a wrong field of a run, a revision or a trial is refused by name", () => {
  const results = runOf({ cases: 1, baseline: 1, candidate: 1 });
  const refused = (changed: object, why: RegExp) => assert.throws(() => parseResults(JSON.stringify({ ...results, ...changed })), why);
  const trial = (changed: object) => ({ trials: [{ ...results.trials[0], ...changed }] });
  assert.deepEqual(parseResults(JSON.stringify(results)), results);
  refused({ mode: "real" }, /mode must be simulated or live/);
  for (const holdoutUses of [-1, 1.5, "2"]) refused({ holdoutUses }, /holdoutUses must be a whole number from 0/);
  assert.equal(parseResults(JSON.stringify({ ...results, holdoutUses: 2 })).holdoutUses, 2);
  refused({ cases: ["a", "a"] }, /each once/);
  refused({ cases: [1] }, /a list of case names/);
  refused(trial({ checks: 5 }), /checks must be/);
  refused({ baseline: { ref: "main" } }, /baseline: sha must be/);
  refused({ candidate: { ref: "", sha: null } }, /candidate: ref must be/);
  refused(trial({ outcome: "skipped" }), /trial 1: outcome must be/);
  refused(trial({ arm: "other" }), /arm must be/);
  refused(trial({ costUsd: -1 }), /costUsd must be/);
  refused(trial({ checks: { typecheck: "yes" } }), /checks must be/);
  refused(trial({ extra: 1 }), /unknown field, extra/);
});
