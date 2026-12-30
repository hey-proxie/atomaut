/** Tests of `orphaned-branch.ts`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { orphanedCommitsFrom } from "./orphaned-branch.ts";

test("orphanedCommitsFrom: ahead_by 0 after a merge means the branch was fully absorbed", () => {
  const result = orphanedCommitsFrom({ ahead_by: 0, commits: [] });
  assert.ok(result);
  assert.equal(result.count, 0);
  assert.deepEqual(result.commits, []);
});

test("THE #123 SHAPE: commits landed on the branch that the merge never absorbed", () => {
  const result = orphanedCommitsFrom({
    ahead_by: 1,
    commits: [{ sha: "23a2a3e2abcdef", commit: { message: "add board-report/host-address coverage\n\nbody" } }],
  });
  assert.ok(result);
  assert.equal(result.count, 1);
  assert.deepEqual(result.commits, [{ sha: "23a2a3e2abcdef", message: "add board-report/host-address coverage" }]);
});

test("a failed compare lookup is INCONCLUSIVE, never read as zero orphans", () => {
  assert.equal(orphanedCommitsFrom(null), null);
  assert.equal(orphanedCommitsFrom({}), null, "no ahead_by field at all is a malformed answer, not zero");
});

test("a missing commits array on a clean compare does not crash — ahead_by 0 needs no list", () => {
  const result = orphanedCommitsFrom({ ahead_by: 0 });
  assert.ok(result);
  assert.deepEqual(result.commits, []);
});
