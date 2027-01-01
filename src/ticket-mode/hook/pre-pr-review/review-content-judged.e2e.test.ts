/**
 * HEY-678: the gate by content, on a real repository: where the content cannot be compared, the log judges as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertRefused, reviewed, run } from "./review-content-fixture.ts";

test("HEY-678: a git failure asks for the review", () => {
  const it = reviewed();
  it.git("update-ref", "-d", "refs/remotes/origin/main");
  it.bash("git commit -m x");
  assertRefused(it.bash("git push origin work"), /it has not run since your last commit/);
  it.review();
  assert.equal(it.bash("git push origin work").code, 0);
});

test("HEY-678: a diff of more files than the gate compares is judged by the log", () => {
  const it = run();
  for (let at = 0; at <= 150; at += 1) it.write(`many/${at}.ts`, ["x"]);
  it.commit("feat: many");
  it.review();
  assert.equal(it.bash("git push origin work").code, 0);
  it.bash("git commit -m x");
  assertRefused(it.bash("git push origin work"), /it has not run since your last commit/);
});
