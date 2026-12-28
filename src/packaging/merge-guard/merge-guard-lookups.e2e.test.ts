/** #455: the branch tip, asked of the real `git`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { lookupBranchTip } from "../../merge-guard/lookups.ts";

test("lookupBranchTip reads the real tip of a real branch in this repo", () => {
  const tip = lookupBranchTip("main");
  assert.ok(tip, "main always has a tip");
  assert.match(tip as string, /^[0-9a-f]{40}$/, "a full sha, not an abbreviation or a ref name");
});

test("lookupBranchTip returns null for a branch that does not exist, never an empty string", () => {
  const tip = lookupBranchTip("this-branch-does-not-exist-294");
  assert.equal(tip, null);
});
