/** HEY-496: the instance gives the pool the commands that wait for a lease, which the board's figures are sent from */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ask } from "../board-figures/budget-figures.test.support.ts";
import { hostReadings } from "./instance.ts";
import type { PoolInputs } from "./instance.types.ts";

test("HEY-496: the pool reads the jobserver's waits each time it asks", () => {
  let waits = [ask({ name: "one" })];
  const inputs = { jobserver: { waiting: () => waits }, around: { served: {}, load: {} }, choicePath: "" } as unknown as PoolInputs;
  const { budgetWaits } = hostReadings(inputs);
  assert.deepEqual(budgetWaits(), waits);
  waits = [ask({ name: "two" })];
  assert.deepEqual(budgetWaits(), waits);
});
