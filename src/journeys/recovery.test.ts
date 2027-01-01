/**
 * J-RECOVER-01, J-RECOVER-03 and J-RECOVER-04: a crashed worker, a provider outage and a merge conflict, each followed by the four checks.
 * `--fault` with one of these ids has the board's comment posted twice in that journey's scenario, which the checks report.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { KEYS, runScenario, SCENARIOS } from "../ticket-mode/fault-injection/scenarios.ts";
import type { Scenario } from "../ticket-mode/fault-injection/scenarios.types.ts";
import { JOURNEY_FAULT_ENV } from "./journey-environment.ts";

/**
 * Both runs of a scenario end with one status, and nothing was made twice, lost, left claimed or read as complete when it is not.
 * @param name the scenario
 * @param journey the journey's id
 * @param status what each run reads
 */
async function assertRecovered(name: string, journey: string, status: string): Promise<void> {
  const { runs, violations } = await runScenario(scenarioOf(name, journey));
  assert.deepEqual(violations, []);
  assert.deepEqual(Object.fromEntries(runs.map((run) => [run.key, run.status])), Object.fromEntries(KEYS.map((key) => [key, status])));
}

/**
 * A scenario, with a comment made twice when its journey is the one `--fault` names.
 * @param name the scenario
 * @param journey the journey's id
 */
function scenarioOf(name: string, journey: string): Scenario {
  const scenario = present(SCENARIOS.find((each) => each.name === name), name);
  if (process.env[JOURNEY_FAULT_ENV] !== journey) return scenario;
  return {
    ...scenario,
    inject: async (fixture, crew) => {
      await scenario.inject(fixture, crew);
      for (const body of ["posted", "posted"]) await fixture.tracker.comment(KEYS[0], body);
    },
  };
}

test("after a worker crash a Retry ends every run on its worker's own outcome, with the four checks holding", async () => {
  await assertRecovered("worker-crash", "J-RECOVER-01", "checked");
});

test("after a provider outage every run ends on its worker's own outcome, with the four checks holding", async () => {
  await assertRecovered("provider-outage", "J-RECOVER-03", "checked");
});

test("after a merge conflict every pull request merges and its ticket reads completed, with the four checks holding", async () => {
  await assertRecovered("merge-conflict", "J-RECOVER-04", "completed");
});
