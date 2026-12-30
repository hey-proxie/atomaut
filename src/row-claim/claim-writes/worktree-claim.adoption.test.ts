/** Tests of `worktree-claim.ts`. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { afterEach,test } from "node:test";

import { claimIn, git, inScratchRepository, OWN, ROW, runWith,seedBranch, SESSION } from "../../packaging/row-claim/row-claim-existing-branch.test.support.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { claimWithWorktree } from "./worktree-claim.ts";

afterEach(() => forgetActivation());

test("ADOPTION: a branch carrying this row's number that origin holds is adopted the same way, with no record naming it", () => inScratchRepository((fx) => {
  const tip = seedBranch(fx, OWN, { push: true });
  const result = claimIn(fx, { branch: OWN, records: [] });
  assert.equal(result.claimed, true, `a pushed branch of this row is adopted: ${JSON.stringify(result)}`);
  assert.equal(git(fx.tree, "rev-parse", "HEAD").trim(), tip, "the pushed branch's commits are checked out");
}));

test("an adoption that LOSES leaves the tree and stamps it back to the session it was adopted from", () => inScratchRepository((fx) => {
  git(fx.checkout, "worktree", "add", "-b", OWN, fx.tree, "origin/main");
  const stamped: string[] = [];
  const result = claimWithWorktree(ROW, SESSION, {
    branch: OWN, worktree: fx.tree, clone: fx.checkout, adopt: "worker-before", run: runWith([]), owner: () => "worker-before",
    stamp: (_tree, session) => void stamped.push(session), claim: (() => ({ claimed: false, reason: "another session took the row" })) as never,
  });
  assert.equal(result.claimed, false);
  assert.deepEqual(stamped, [SESSION, "worker-before"], "stamped to the claimant for the claim, and back when it loses");
  assert.equal(existsSync(fx.tree), true, "the tree holds somebody's work and is left");
}));
