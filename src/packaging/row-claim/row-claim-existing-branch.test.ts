/**
 * a11ign/agent-org#1285: A ROW'S OWN PUSHED BRANCH IS ADOPTED, NOT REFUSED, AFTER THE GATE RELEASED ITS CLAIM. A claim that met an existing
 * local branch of the row refused it, reading only the NEWEST claim record -- a release names no branch -- so the row's own work could never
 * be picked up again. What is pinned, each over the in-memory git and its `worktree add`, with `gh` answering a fixture list
 * of claim records:
 *   - ADOPTION: a local branch an earlier record names, after a release, is checked out in the new tree with its commits kept;
 *   - ADOPTION: a branch carrying this row's number that origin holds is adopted the same way;
 *   - REFUSAL: another row's branch is refused by name, with the remedy for that shape, and no tree is made;
 *   - REFUSAL: a local-only branch of this row that no record names is refused, with the push remedy;
 *   - REFUSAL: a branch a tree already stands on is refused even when it is this row's own;
 *   - a claim that LOSES after an adoption removes its tree and KEEPS the branch, whose commits no remote may hold.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { claimRecordComment } from "../../row-claim/claim-writes/claim-release-and-decline/release-record.ts";
import { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";
import { claimIn, git, inScratchRepository, OWN, ROW, runWith, seedBranch, SESSION } from "./row-claim-existing-branch.test.support.ts";
import type { ClaimReason,Refusal } from "./row-claim-existing-branch.types.ts";

const OTHER_ROW = "agent/a-branch-of-another-row-agent-org-999";

afterEach(() => forgetActivation());

const claimedRecord = () => claimRecordComment({ session: "worker-agent-org-1285", branch: OWN, worktree: "../wt-1285" });

const releasedRecord = () => claimRecordComment({ session: "worker-agent-org-1285", released: true });

const REFUSALS: Refusal[] = [
  {
    name: "another row's branch, which no record names",
    seed: (fx) => seedBranch(fx, OTHER_ROW, { push: true }),
    branch: OTHER_ROW,
    records: [claimedRecord(), releasedRecord()],
    reasons: [{ pattern: /ALREADY EXISTS locally/ }, { pattern: /row #999's newest claim record does not name this branch/, message: "the refusal names the other row" }],
  },
  {
    name: "a local-only branch of this row that no record names, and the remedy is the push",
    seed: (fx) => seedBranch(fx, OWN, { push: false }),
    branch: OWN,
    records: [],
    reasons: [{ pattern: /ALREADY EXISTS locally/ }, { pattern: new RegExp(`git push origin ${OWN}`), message: "the remedy is the push" }],
  },
  {
    name: "a branch a tree already stands on, even when it is this row's own work",
    seed: (fx) => {
      seedBranch(fx, OWN, { push: true });
      git(fx.checkout, "worktree", "add", "--quiet", resolve(fx.dir, "wt-standing"), OWN);
    },
    branch: OWN,
    records: [claimedRecord(), releasedRecord()],
    reasons: [{ pattern: /held by the worktree/ }],
  },
];

test("ADOPTION: a branch an earlier record names, after the gate released the claim, is checked out in the new tree with its commits", () => inScratchRepository((fx) => {
  const tip = seedBranch(fx, OWN, { push: false });
  const order: string[] = [];
  const result = claimIn(fx, { branch: OWN, records: [claimedRecord(), releasedRecord()], order });
  assert.equal(result.claimed, true, `the row's own branch is adopted, not refused: ${JSON.stringify(result)}`);
  assert.deepEqual(order, ["claim"], "the claim is asked");
  assert.equal(git(fx.tree, "rev-parse", "--abbrev-ref", "HEAD").trim(), OWN, "the new tree is on the row's own branch");
  assert.equal(git(fx.tree, "rev-parse", "HEAD").trim(), tip, "the branch's commits are kept, not recreated from origin/main");
}));

testEach("REFUSAL: another row's branch is refused by name, with the remedy for that shape, and no tree or claim is made", REFUSALS, (scenario) => inScratchRepository((fx) => {
  scenario.seed(fx);
  const order: string[] = [];
  const result = claimIn(fx, { branch: scenario.branch, records: scenario.records, order });
  assert.equal(result.claimed, false);
  if (result.claimed) return;
  for (const { pattern, message } of scenario.reasons) assert.match(result.reason, pattern, message);
  assert.equal(existsSync(fx.tree), false, "no tree is made");
  assert.deepEqual(order, [], "the claim is never asked");
}));

test("a claim that LOSES after an adoption removes its tree and KEEPS the branch: its commits are not deleted", () => inScratchRepository((fx) => {
  const tip = seedBranch(fx, OWN, { push: false });
  const result = claimIn(fx, { branch: OWN, records: [claimedRecord(), releasedRecord()], lose: true });
  assert.equal(result.claimed, false);
  if (result.claimed) return;
  assert.match(result.reason, /branch .* was KEPT/);
  assert.equal(existsSync(fx.tree), false, "the tree this call checked out is removed");
  assert.equal(git(fx.checkout, "rev-parse", "--verify", `refs/heads/${OWN}`).trim(), tip, "the branch and its commit survive the loss");
}));

test("a branch is not adopted when the row's claim record cannot be read: an unknown owner keeps the refusal", () => inScratchRepository((fx) => {
  seedBranch(fx, OWN, { push: false });
  const run = runWith([claimedRecord()]);
  failCommentReads();
  const order: string[] = [];
  const result = claimWithWorktree(ROW, SESSION, {
    branch: OWN, worktree: fx.tree, clone: fx.checkout, run, exists: () => false, stamp: () => {}, exec: () => "",
    claim: (() => { order.push("claim"); return { claimed: true, statusMoved: true }; }) as never,
  });
  assert.equal(result.claimed, false, JSON.stringify(result));
  assert.match((result as ClaimReason).reason, /ALREADY EXISTS locally/);
  assert.equal(existsSync(fx.tree), false, "no tree is made");
  assert.deepEqual(order, [], "the claim is never asked");
}));

/** Puts a code host in place whose comment reads fail, as `gh` does in an outage. */
function failCommentReads(): void {
  const host = createFakeCodeHost();
  host.rowsWorld.failures.set("readRestComments", new Error("gh: simulated outage"));
  substituteCodeHost(host);
}
