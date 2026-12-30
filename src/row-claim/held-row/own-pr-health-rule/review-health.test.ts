/** Tests of `review-health.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { dependenciesOf,fakeWorld, pullOf, REFUSED_HEAD } from "../../../packaging/row-claim-own-pr-health-rule/own-pr-health-fixture.ts";
import { NODE_LIMIT, reviewWorld } from "../../../packaging/row-claim-own-pr-health-rule/review-refusal.test.support.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { lookupOpenPrReviewHealth, OPEN_PR_LIMIT } from "./review-health.ts";

afterEach(() => forgetActivation());

test("#2126/#2316: with no pull request CHANGES_REQUESTED the review-health read is exactly ONE call", () => {
  const world = fakeWorld();
  for (const number of [2107, 2108, 2109]) pullOf(world, number, { headRefOid: REFUSED_HEAD, ...(number === 2109 && { reviewDecision: "APPROVED" }) });
  const health = lookupOpenPrReviewHealth(dependenciesOf(world));
  assert.deepEqual(world.calls.map((call) => call.split(" ", 1)[0]), ["openPullReviewsOf"], "one read of the queue and no read of any commits");
  assert.equal(health?.length, 3);
});

test("#2316: `commits` is read PER PULL REQUEST, and only for a CHANGES_REQUESTED one", () => {
  const world = fakeWorld();
  pullOf(world, 2107, { headRefOid: REFUSED_HEAD, reviewDecision: "CHANGES_REQUESTED" });
  pullOf(world, 2108, { headRefOid: REFUSED_HEAD, reviewDecision: "APPROVED" });
  pullOf(world, 2109, { headRefOid: REFUSED_HEAD });
  lookupOpenPrReviewHealth(dependenciesOf(world));
  assert.equal(world.calls.length, 2, "one list, one view");
  assert.deepEqual(world.calls.filter((call) => call.startsWith("commitsOfPull")), [`commitsOfPull ${world.repo}#2107`], "the refused pull request and no other");
});

test("#2316: a read GitHub REFUSES is REPORTED with GitHub's reason, and a healthy read prints nothing", () => {
  const lines: string[] = [];
  const world = fakeWorld();
  const healthy = lookupOpenPrReviewHealth(dependenciesOf(world, (line) => { lines.push(line); }));
  assert.deepEqual(healthy, []);
  assert.equal(lines.length, 0, "a healthy read is silent");

  const refused = Object.assign(new Error("Command failed: gh pr list --json ..."), { stderr: `${NODE_LIMIT}\n` });
  world.failures.set("openPullReviewsOf", refused);
  const failed = lookupOpenPrReviewHealth(dependenciesOf(world, (line) => { lines.push(line); }));
  assert.equal(failed, null, "still `null`: an unanswerable read refuses nothing");
  assert.deepEqual(lines, [`B2 review-health read FAILED: ${NODE_LIMIT}; claims are not being checked for unanswered refusals`]);

  const viewFails = reviewWorld();
  viewFails.failures.set("commitsOfPull", new Error("gh: 502"));
  assert.equal(lookupOpenPrReviewHealth(dependenciesOf(viewFails, (line) => { lines.push(line); })), null);
  assert.match(lines[1], /^B2 review-health read FAILED: gh: 502; claims are not/);
});

test("#2126: `gh pr list`'s own default of THIRTY is overridden, or the window would be invisible", () => {
  const world = fakeWorld();
  lookupOpenPrReviewHealth(dependenciesOf(world));
  assert.deepEqual(world.calls, [`openPullReviewsOf ${world.repo} limit ${OPEN_PR_LIMIT}`],
    "the bound SENT is the declared one -- a `pr list` with no `--limit` silently applies thirty");
});
