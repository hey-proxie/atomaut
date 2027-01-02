/** HEY-496: the instance gives the pool the commands that wait for a lease, which the board's figures are sent from */
import assert from "node:assert/strict";
import { test } from "node:test";

import { runningToolVersion } from "../../install/tool-copy/tool-versions.ts";
import { slotDirectory } from "../../suite-slots/suite-slots-program.ts";
import { ask } from "../board-figures/budget-figures.test.support.ts";
import { defaultDoctor } from "../board-routes/doctor-route.ts";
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

test("HEY-506: the pool is given the host's slot folder, whose figures it sends", () => {
  const inputs = { jobserver: {}, around: { served: {}, load: {} }, choicePath: "" } as unknown as PoolInputs;
  assert.equal(hostReadings(inputs).suiteSlotDirectory, slotDirectory());
});

test("HEY-653: the pool writes the rows of the doctor that `/api/doctor` shares", () => {
  const inputs = { jobserver: {}, around: { served: {}, load: {} }, choicePath: "" } as unknown as PoolInputs;
  delete process.env.ATOMAUT_DOCTOR_ROWS;
  assert.equal(hostReadings(inputs).doctorRows, defaultDoctor);
});

test("HEY-641: the pool is given what starts a competition", () => {
  const inputs = { jobserver: {}, around: { served: {}, load: {} }, choicePath: "" } as unknown as PoolInputs;
  assert.equal(typeof hostReadings(inputs).competition?.setting, "function");
});

test("HEY-717: the pool is given this machine's reads for the scope figures, and this release", () => {
  const inputs = { jobserver: {}, around: { served: {}, load: {} }, choicePath: "" } as unknown as PoolInputs;
  delete process.env.ATOMAUT_DOCTOR_ROWS;
  const { scopeFigures } = hostReadings(inputs);
  assert.equal(scopeFigures?.release, runningToolVersion() ?? "checkout");
  assert.equal(typeof scopeFigures?.sliceDir, "function");
});
