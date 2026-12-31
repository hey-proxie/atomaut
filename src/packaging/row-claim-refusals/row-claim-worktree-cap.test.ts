import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { WORKTREE_CAP } from "../../row-claim/claim-runners-and-vocabulary.ts";
import { claimIn,inScratchRepository } from "./row-claim-worktree-cap.test.support.ts";

test("NEGATIVE CONTROL: a checkout one under the cap is claimed as before -- the tree is made and the claim runs", () => {
  inScratchRepository((fx) => {
    const order: string[] = [];
    const result = claimIn(fx, { count: WORKTREE_CAP - 1, order });
    assert.equal(result.claimed, true, `a claim under the cap is not refused: ${JSON.stringify(result)}`);
    assert.ok(existsSync(fx.tree), "the worktree the claim asked for is made");
    assert.deepEqual(order, ["claim"], "the claim is asked");
  });
});

test("a checkout AT the cap is refused by name: the count, the cap and the prune, with no tree made and no claim asked", () => {
  inScratchRepository((fx) => {
    const order: string[] = [];
    const result = claimIn(fx, { count: WORKTREE_CAP, order });
    assert.equal(result.claimed, false);
    if (result.claimed) return;
    assert.match(result.reason, new RegExp(`holds ${WORKTREE_CAP} live worktrees, at or over the cap of ${WORKTREE_CAP}`));
    assert.match(result.reason, /pnpm run worktrees:prune -- --apply/);
    assert.equal(existsSync(fx.tree), false, "no tree is made");
    assert.deepEqual(order, [], "the claim is never asked");
  });
});
