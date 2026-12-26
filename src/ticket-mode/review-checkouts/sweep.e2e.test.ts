// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real git against a bare remote in a temporary directory; herdr, the code host, the reviewer and the clock are fakes
/**
 * HEY-262: a checkout git really refuses, from the first sweep to the start that succeeds. The clock's rules are in `sweep.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { INSIDE } from "../../review/review-trust.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { healthOf, queueOf } from "../../mcp/board/board-cases.test.support.ts";
import { reviewNewHeads } from "../pool-reviewers/pool-reviewers.ts";
import { defaultGitAsync, prepareReviewCheckoutAsync } from "../reviewer-gate/reviewer-start-async.ts";
import { remoteWithoutPullRef } from "../reviewer-gate/review-head.test.support.ts";
import { contextOf, MINUTE, REPO, signalsOf } from "./sweep.test.support.ts";
import { CHECKOUT_REFUSED_MS, syncReviewCheckouts } from "./sweep.ts";
import type { CheckOut } from "./sweep.types.ts";

/**
 * Git is asked once for each branch: a sweep that tries the same branch again is given what that try found. The retries counted here are the sweep's own, and git would answer them the same.
 */
function oneCheckoutPerBranch<Checkout>() {
  const found = new Map<string, Promise<Checkout>>();
  return (branch: string, checkOut: CheckOut<Checkout>): Promise<Checkout> => {
    const held = found.get(branch) ?? checkOut();
    found.set(branch, held);
    return held;
  };
}

test("HEY-262: a checkout that keeps failing is tried again on each sweep, is one item from 15 minutes on naming the pull request and git's error, and goes when a start succeeds", async () => {
  const world = remoteWithoutPullRef();
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: world.head, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const start = reviewer.start;
  let branch = "gone";
  let tries = 0;
  const checkedOutOnce = oneCheckoutPerBranch<Awaited<ReturnType<typeof prepareReviewCheckoutAsync>>>();
  const checkingOut: typeof reviewer = { ...reviewer, start: async (ref, brief, how) => {
    tries += 1;
    const tree = await checkedOutOnce(branch, () => prepareReviewCheckoutAsync({ pr: 1, session: "reviewer-1", trust: INSIDE, repoRoot: world.clone, root: join(world.dir, "reviews"), git: defaultGitAsync, link: () => null, expected: { head: ref.head, branch } }));
    return "refusal" in tree ? tree : start(ref, brief, how);
  } };
  const { ctx, clock } = await contextOf({ reviewer: checkingOut, codeHost: host });
  const sweptAt = async (ms: number) => {
    clock.ms = ms;
    await reviewNewHeads(ctx);
    syncReviewCheckouts(ctx);
    return signalsOf(ctx);
  };
  assert.deepEqual(await sweptAt(0), []);
  assert.deepEqual(await sweptAt(CHECKOUT_REFUSED_MS - 1), []);
  assert.equal(tries, 2, "a refused start is tried again on the next sweep");
  const [item, ...others] = await sweptAt(CHECKOUT_REFUSED_MS);
  assert.deepEqual(others, []);
  assert.deepEqual([item.kind, item.key, item.target, item.since], ["unread-pull", null, url, 0]);
  assert.match(item.reason, /^a11ign\/nbl-ui-netbox #1 is not reviewed: its head could not be checked out for 15 min: no review checkout for PR #1 at .+ \(fatal: couldn't find remote ref refs\/pull\/1\/head; and from its branch `gone`: fatal: couldn't find remote ref refs\/heads\/gone\)$/);
  assert.match(item.act, /^no board action: /);
  const listed = attentionItems({ asks: [], queue: queueOf([]), health: healthOf({}), signals: signalsOf(ctx) }, clock.ms);
  assert.deepEqual(listed.map(({ kind, lane }) => [kind, lane]), [["unread-pull", "watching"]]);
  const refused = await sweptAt(CHECKOUT_REFUSED_MS + MINUTE);
  assert.equal(refused.length, 1);
  branch = "feat/review-me";
  assert.deepEqual(await sweptAt(CHECKOUT_REFUSED_MS + 2 * MINUTE), []);
  assert.equal(reviewer.started.length, 1);
});
