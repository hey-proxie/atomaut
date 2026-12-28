/** HEY-533: a break check whose copies cannot be looked at starts no further one */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkedWaiting } from "./in-copies.e2e.test.support.ts";
import { restoreAfterEach } from "./own-forms.e2e.test.support.ts";

restoreAfterEach("PATH");

test("HEY-533: without break-check's own cgroup nothing is read and no further copy starts", async () => {
  const { code, report, said, reads } = await checkedWaiting(null, 1);
  assert.equal(code, 0, report);
  assert.equal(reads, 0);
  assert.doesNotMatch(said, /mostly wait|[2-9] under way/);
  assert.doesNotMatch(report, /mostly wait/);
});
