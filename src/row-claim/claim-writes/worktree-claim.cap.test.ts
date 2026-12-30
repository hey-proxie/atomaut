/** Tests of `worktree-claim.ts`. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { afterEach,test } from "node:test";

import { claimIn,inScratchRepository } from "../../packaging/row-claim-refusals/row-claim-worktree-cap.test.support.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

test("a checkout over the cap is refused and names its count (356, the count #3850 measured on 2026-10-06)", () => {
  inScratchRepository((fx) => {
    const order: string[] = [];
    const result = claimIn(fx, { count: 356, order });
    assert.equal(result.claimed, false);
    if (result.claimed) return;
    assert.match(result.reason, /holds 356 live worktrees/);
    assert.equal(existsSync(fx.tree), false, "no tree is made");
    assert.deepEqual(order, [], "the claim is never asked");
  });
});

test("a listing git cannot give is thrown, and no tree is made on a guess", () => {
  inScratchRepository((fx) => {
    const order: string[] = [];
    assert.throws(() => claimIn(fx, { order, listing: () => { throw new Error("fatal: not a git repository"); } }), /could not count the live worktrees/);
    assert.equal(existsSync(fx.tree), false, "no tree is made");
    assert.deepEqual(order, [], "the claim is never asked");
  });
});
