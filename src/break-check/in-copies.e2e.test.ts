/** HEY-533: a break check whose copies only wait starts more of them, seen by a stand-in for scopes that only runs what it is given, and readings the test makes up */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkedWaiting } from "./in-copies.e2e.test.support.ts";
import { restoreAfterEach } from "./own-forms.e2e.test.support.ts";

restoreAfterEach("PATH");

test("HEY-533: copies that only wait make room for more on the same lease, and the report says the tests wait", async () => {
  const { code, report, said } = await checkedWaiting("/user.slice/run.scope");
  assert.equal(code, 0, report);
  assert.match(said, /the copies mostly wait \(0\.0 of 1 cores\): up to \d+ at once now/);
  assert.match(said, /, [2-9] under way/);
  assert.match(report, /^Tests mostly wait \(\d+% of their time\).*: the test command \(\d+ s of \d+ s\)\./m);
});
