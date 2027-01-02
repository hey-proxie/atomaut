/**
 * HEY-678: the gate by content, on a real repository: what was reviewed before it was committed counts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { run, withLine } from "./review-content-fixture.ts";

test("HEY-678: a change reviewed before it was committed passes, and a file only the review's tree held does not loop the gate", () => {
  const it = run();
  it.write("app.ts", withLine(2, "mine"));
  it.write("scratch.txt", ["notes"]);
  it.review();
  it.git("add", "app.ts");
  it.git("commit", "--quiet", "--message", "fix: mine");
  assert.equal(it.bash("git push -u origin work 2>&1 | tail -3").code, 0);
});
