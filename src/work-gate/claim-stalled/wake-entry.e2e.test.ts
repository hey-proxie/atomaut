// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the only program is the real `git`; nothing reaches `gh` or `herdr`
/** What `wake-entry.test.ts` cannot answer for: git's own deleting and keeping of a branch. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pruneGoneKeptClaims, readKeptClaims } from "../../wake/ci-class-and-spares.ts";
import { keptScratch } from "./wake-entry.test.support.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

function assertPrunedRecordsAreDropped(scratch: ReturnType<typeof keptScratch>) {
  const live = join(scratch.root, "live-tree");
  const goneA = join(scratch.root, "gone-a");
  const goneB = join(scratch.root, "gone-b");
  writeFileSync(scratch.keptPath, JSON.stringify({
    9: scratch.record("agent/merged-9", goneA),
    8: scratch.record("agent/unmerged-8", goneB),
    7: scratch.record("agent/live-7", live),
  }));
  execFileSync("mkdir", [live]);
  const lines = pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} });
  assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"], "exactly the records whose trees are gone are dropped");
  assert.deepEqual(scratch.branches().toSorted(compareCodeUnits), ["agent/unmerged-8", "main"], "the merged branch is deleted; the unmerged one is NEVER deleted");
  assert.equal(lines.length, 2);
  assert.match(lines.find((line) => line.includes("#9")) ?? "", /deleted its merged branch agent\/merged-9/);
  assert.match(lines.find((line) => line.includes("#8")) ?? "", /left the branch agent\/unmerged-8/);
  assert.deepEqual(pruneGoneKeptClaims(scratch.keptPath, { primary: scratch.root, env: {} }), []);
  assert.deepEqual(Object.keys(readKeptClaims(scratch.keptPath)), ["7"]);
}

test("#2864 pruneGoneKeptClaims over a REAL repo: a gone tree's record goes and its MERGED branch with it; an UNMERGED branch stays and is named; an existing tree's record is untouched", () => {
  assertPrunedRecordsAreDropped(keptScratch());
});
