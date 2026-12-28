/** HEY-489: SIGTERM in the middle of a fault leaves the working tree as it was, says what is done, and a second run goes on */
import assert from "node:assert/strict";
import { test } from "node:test";

import { copiesLeft, processesInCopies } from "./break-check.e2e.test.support.ts";
import { stoppedBy } from "./break-check-signals.e2e.test.support.ts";
import { assertLines } from "./own-forms.e2e.test.support.ts";

/** With no user manager to ask, no scope is made: the run watches its own limits, and starts fewer programs. A run with scopes is stopped in the SIGKILL and HEY-439 tests. */
const WITHOUT_USER_MANAGER = { XDG_RUNTIME_DIR: undefined, DBUS_SESSION_BUS_ADDRESS: undefined };

test("HEY-489: after SIGTERM the tree is unchanged, no copy or process is left, and the second run tries only what is left", async () => {
  const { printed, code, again } = await stoppedBy("SIGTERM", WITHOUT_USER_MANAGER);
  assert.equal(code, 130);
  assertLines(printed, "Stopped: 1 of 2 done, 1 left. Run the same command again to go on.", "| value.mjs:1 | two | caught (exit 1) |", "1 faults, 1 tried, 1 caught");
  assert.doesNotMatch(printed, /hangs/);
  assert.deepEqual(copiesLeft(), []);
  if (process.platform === "linux") assert.deepEqual(processesInCopies(), []);
  const report = await again();
  assertLines(report, "break-check: 2 of 2 done, 0 under way, 0 left", "| value.mjs:1 | hangs | caught (exit 1) |", "2 faults, 2 tried, 2 caught");
  assert.doesNotMatch(report, /: 1 of 2 done/, "the settled fault is not tried again");
});
