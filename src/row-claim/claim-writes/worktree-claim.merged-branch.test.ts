/** Tests of `worktree-claim.ts`. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach,test } from "node:test";

import type { RefusedClaim } from "../../packaging/index.types.ts";
import { CELLS,ROW, withProbe } from "../../packaging/row-claim/row-claim-merged-branch.test.support.ts";
import type { Probe } from "../../packaging/row-claim/row-claim-merged-branch.types.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { claimWithWorktree } from "./worktree-claim.ts";

afterEach(() => forgetActivation());

/**
 * Asserts that a claim over `branch` is refused, and that the refusal happens before any stamp or claim is written.
 * @param probe the probe repository
 * @param branch the branch the claim is made over
 */
function assertClaimRefusedBeforeWrite(probe: Probe, branch: string): void {
  const worktree = join(probe.dir, `wt-${branch.split("/", 2)[1]}`);
  const got = claimWithWorktree(ROW, "worker-9", {
    branch, worktree, run: probe.run as never, stamp: () => assert.fail("a refused claim stamps nothing"),
    claim: (() => assert.fail("a refused claim claims nothing")) as never,
  });
  assert.equal(got.claimed, false, branch);
  assert.match((got as RefusedClaim).reason, /ALREADY EXISTS locally/);
}

test("#3745 THE CLAIM over each of the other three refuses before any write and moves no branch", () => {
  withProbe((probe) => {
    const before = probe.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
    for (const branch of [CELLS.mergedHeld, CELLS.unmergedFree, CELLS.unmergedHeld]) assertClaimRefusedBeforeWrite(probe, branch);
    assert.equal(probe.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"), before);
  });
});
