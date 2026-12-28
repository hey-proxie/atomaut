/** HEY-515: the same order with the worker's own faults, which ask for no merge base */
import assert from "node:assert/strict";
import { test } from "node:test";

import { written } from "./break-check.e2e.test.support.ts";
import { assertFirstAndCaught, CATCHING, FAR, NEARER, NO_SANDBOX, ON, OWN, recorded } from "./break-check-changed-tests.e2e.test.support.ts";
import { assertLines, checked } from "./own-forms.e2e.test.support.ts";

test("HEY-515: with --faults, a test of the change runs first", async () => {
  const { root, runs } = recorded(ON, { [FAR]: CATCHING });
  written(root, { "faults.json": OWN });
  await assertFirstAndCaught(root, runs, ["--base", "HEAD", "--faults", "faults.json"]);
});

test("HEY-515: with --faults and no merge base the faults are still tried, in the old order", async () => {
  const { root, runs } = recorded(ON, { [FAR]: CATCHING });
  written(root, { "faults.json": OWN });
  const { code, report } = await checked(root, ["--base", "no-such-ref", "--faults", "faults.json"], NO_SANDBOX);
  assert.equal(code, 0, report);
  assertLines(report, "1 caught, 0 not caught, 0 not reached.");
  assert.equal(runs()[0], NEARER.slice(0, 8).join(" "));
});
