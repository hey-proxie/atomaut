/** J-RECOVER-05: the board and its runs through a tracker outage. `--fault J-RECOVER-05` wedges one run's worker, so its expected outcome never comes. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { KEYS, runScenario, SCENARIOS } from "../ticket-mode/fault-injection/scenarios.ts";
import type { Scenario } from "../ticket-mode/fault-injection/scenarios.types.ts";
import { JOURNEY_FAULT_ENV } from "./journey-environment.ts";

const outage = present(SCENARIOS.find(({ name }) => name === "linear-5xx"), "the tracker outage scenario");

const broken: Scenario = {
  ...outage,
  inject: async (fixture, crew) => {
    await fixture.pass();
    crew.step();
    crew.wedge(KEYS[0]);
    await outage.inject(fixture, crew);
  },
};

test("after a tracker outage every run ends on its worker's own outcome", async () => {
  const { runs, journal } = await runScenario(process.env[JOURNEY_FAULT_ENV] === "J-RECOVER-05" ? broken : outage);
  assert.ok(journal.some((line) => line.includes("Linear answered 503")), "the board met the outage");
  assert.deepEqual(runs.map(({ key, status }) => [key, status]), KEYS.map((key) => [key, "checked"]));
});
