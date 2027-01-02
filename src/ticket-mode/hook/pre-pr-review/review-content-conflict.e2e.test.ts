/**
 * HEY-678: the gate by content, on a real repository: a conflict's resolution is a change nobody reviewed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertRefused, reviewed, withLine } from "./review-content-fixture.ts";

test("HEY-678: a conflict's resolution is refused", () => {
  const it = reviewed();
  it.git("checkout", "--quiet", "main");
  it.write("app.ts", withLine(20, "theirs"));
  it.commit("main moves");
  it.publishMain();
  it.git("checkout", "--quiet", "work");
  assert.throws(() => it.git("merge", "--quiet", "--no-edit", "main"), "the merge conflicts");
  it.write("app.ts", withLine(20, "mine"));
  it.commit("merge");
  assertRefused(it.bash("git push origin work"), /app\.ts/);
});
