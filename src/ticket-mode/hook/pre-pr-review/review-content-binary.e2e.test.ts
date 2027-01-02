/**
 * HEY-678: the gate by content, on a real repository: a file git shows no lines of is told apart by its content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertRefused, run } from "./review-content-fixture.ts";

test("HEY-678: a binary file resolved to other bytes after the default branch changed it is refused", () => {
  const it = run();
  it.write("logo.bin", ["\0mine"]);
  it.commit("feat: logo");
  it.review();
  it.git("checkout", "--quiet", "main");
  it.write("logo.bin", ["\0theirs"]);
  it.commit("main adds a logo");
  it.publishMain();
  it.git("checkout", "--quiet", "work");
  assert.throws(() => it.git("merge", "--quiet", "--no-edit", "main"), "the merge conflicts");
  it.write("logo.bin", ["\0neither"]);
  it.commit("merge");
  assertRefused(it.bash("git push origin work"), /logo\.bin/);
});
