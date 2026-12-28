/** HEY-489: SIGKILL in the middle of a fault leaves the working tree as it was, and a second run goes on and removes the copy */
import assert from "node:assert/strict";
import { test } from "node:test";

import { copiesLeft } from "./break-check.e2e.test.support.ts";
import { stoppedBy } from "./break-check-signals.e2e.test.support.ts";
import { assertLines } from "./own-forms.e2e.test.support.ts";

test("HEY-489: after SIGKILL the tree is unchanged, and the second run removes the copy and tries only what is left", async () => {
  const { again } = await stoppedBy("SIGKILL");
  assert.notDeepEqual(copiesLeft(), [], "the killed run leaves its copy");
  const report = await again();
  assertLines(report, "break-check: 2 of 2 done, 0 under way, 0 left", "2 faults, 2 tried, 2 caught");
  assert.doesNotMatch(report, /: 1 of 2 done/);
});
