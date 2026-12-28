/** HEY-439: `break-check` over a made-up repository, whose faults never end, stopped by the watch */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertBothStopped, EMPTY, ENDLESS, repository } from "./break-check.e2e.test.support.ts";

test("HEY-439: two faults that never end are each stopped by their own limit and caught, with no scope to hold them", async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), async () => false);
  assert.match(report, /No systemd scope can be made here/);
});
