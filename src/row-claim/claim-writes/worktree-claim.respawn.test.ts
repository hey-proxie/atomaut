/** Tests of `worktree-claim.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { BRANCH, WT } from "../../work-gate/claim-stalled/claim-stalled-fixture.ts";
import type { AdoptOver, ClaimDependencies, ReasonOf } from "../../work-gate/claim-stalled/release-decline.types.ts";
import { claimWithWorktree } from "./worktree-claim.ts";

afterEach(() => forgetActivation());

test("#2470 (7b) the respawn's claim ADOPTS the kept tree: nothing is created, nothing is removed, and it is re-stamped to the new instance", () => {
  const order: string[] = [];
  const stamped: [string, string][] = [];
  const claims: ClaimDependencies[] = [];
  const adopt = (over: AdoptOver = {}) => claimWithWorktree(2416, "worker-2416", {
    branch: BRANCH, worktree: WT, adopt: "worker-7",
    run: ((command: string, arguments_: string[]) => { order.push(`${command} ${arguments_.join(" ")}`); return arguments_.includes("symbolic-ref") ? `${over.head ?? BRANCH}\n` : ""; }) as never,
    exists: () => over.exists ?? true, owner: () => (over.owner ?? "worker-7"),
    stamp: (w: string, sess: string) => { stamped.push([w, sess]); },
    claim: ((_n: number, _s: string, dependencies: ClaimDependencies) => { claims.push(dependencies); return over.claimed === false ? { claimed: false, reason: "B2 refused" } : { claimed: true, statusMoved: true }; }) as never });
  const won = adopt();
  assert.equal(won.claimed, true);
  assert.deepEqual(stamped, [[WT, "worker-2416"]], "the tree becomes the new instance's");
  assert.deepEqual(claims.map(({ branch, worktree }) => ({ branch, worktree })), [{ branch: BRANCH, worktree: WT }],
    "the claim RECORDS the existing branch and worktree");
  assert.equal(order.some((c) => /fetch|worktree add|worktree remove/.test(c)), false, "it creates nothing and removes nothing");
  assert.deepEqual(claims.map((c) => c.adoptedBranch), [BRANCH], "#2769: the adopted branch reaches the claim, so B4 can tell its own PR");

  order.length = 0; stamped.length = 0;
  const lost = adopt({ claimed: false });
  assert.equal(lost.claimed, false);
  assert.match((lost as ReasonOf).reason, /left in place, with its work, and re-stamped `worker-7`/);
  assert.deepEqual(stamped, [[WT, "worker-2416"], [WT, "worker-7"]]);
  assert.equal(order.some((c) => /worktree remove|branch -D/.test(c)), false, "unlike a tree the claim just made, this one is never torn down on a lost race");
});
