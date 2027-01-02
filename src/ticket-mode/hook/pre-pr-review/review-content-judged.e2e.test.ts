/**
 * HEY-678: the gate by content, on a real repository: where the content cannot be compared, the log judges as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertRefused, reviewed } from "./review-content-fixture.ts";

test("HEY-678: a git failure asks for the review", () => {
  const it = reviewed();
  it.git("update-ref", "-d", "refs/remotes/origin/main");
  it.bash("git commit -m x");
  assertRefused(it.bash("git push origin work"), /it has not run since your last commit/);
  assert.deepEqual(it.review(), { code: 0, say: it.bash("ls").say }, "a review git cannot read is recorded, and told no scope");
  assert.equal(it.bash("git push origin work").code, 0);
});
