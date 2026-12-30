/** Tests of `row-read.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { forgetActivation,substituteCodeHost } from "../../../plugins/active.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../../plugins/fakes/code-host-rows.ts";
import { fetchLabels } from "../../../row-claim-program.ts";
import { REPO } from "../../command/claim-status-report/claimed-row-line.test.support.ts";

afterEach(() => forgetActivation());

test("fetchLabels reads #55 through the code host -- a closed row with no labels, as the recorded REST answer reads (the plugin's test of that recording)", () => {
  const fake = createFakeCodeHost();
  fake.rowsWorld.repo = REPO;
  fake.rowsWorld.rows.set(55, fakeRow(fake.rowsWorld, 55, { title: "A row can be claimed twice", state: "CLOSED", labels: [] }));
  substituteCodeHost(fake);
  const result = fetchLabels(55);
  assert.equal(result.number, 55);
  assert.equal(result.state, "CLOSED");
  assert.deepEqual(result.labels, []);
});

test("#1406 a row the code host cannot read is refused by number and repository, never answered with no labels", () => {
  const fake = createFakeCodeHost();
  fake.rowsWorld.repo = REPO;
  substituteCodeHost(fake);
  assert.throws(() => fetchLabels(56), /could not read issue #56 from a11ign\/a11ign -- refusing to guess whether it is claimed/);
});
