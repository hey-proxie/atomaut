// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- #3448. `decide` and `requiredWhenNeeded` are pure over the pull requests and the required list handed to them, and `performActions` marks ready through the fake code host's rows (A11-160, step 6), which record the pull request they were asked to.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { performActions } from "../../work-gate/orders.ts";
import { requiredWhenNeeded } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PrOrder, PullRequestReport } from "./ready-flip-on-green-checks.types.ts";

afterEach(() => forgetActivation());

const HEAD = "a".repeat(40);
const OLDER = "b".repeat(40);
const REQUIRED = ["gate"];
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];
const RED_STAMP = { state: "red", reasons: ["no worktree of a11ign is at head aaaaaaaaa, so there is no stamp for it"], project: "a11ign" };

const verdict = (head: string, by: string, word: string) => ({ body: `Review of #7 at \`${head.slice(0, 8)}\`, by \`${by}\`: ${word}.` });
/**
 * The positive control: a convinced draft at HEAD, a RED stamp, and the one required check green at HEAD.
 * @param over the fields a test sets differently from the positive control
 */
const draft = (over: PullRequestReport = {}): PullRequestReport => ({
  number: 7, isDraft: true, headRefOid: HEAD, body: "b", headRefName: "agent/x",
  statusCheckRollup: GREEN, author: { login: "a11ign-ai-workers" }, isCrossRepository: false, labels: [{ name: "session:worker-1" }],
  comments: [verdict(HEAD, "reviewer-7", "convinced")], verifyStamp: RED_STAMP, ...over,
});

const noFlip = (pr: PullRequestReport, required: string[] | null = REQUIRED) => tick(pr, required).calls;
/**
 * What the tick does with the pull request: the orders `decide` builds, and then what `performActions` runs and delivers.
 * Over a convinced draft, CI's verdict on the required checks stands in for the verify stamp, which is red when the author's worktree is not on the stamping host.
 * The rollup is the current head's, so a verdict at an older head does not count; the author's own verdict wakes product-manager, because a human should look, and a running check wakes nobody.
 * @param pr the pull request as the code host reports it
 * @param required the required check names, or null when they were not read
 */
function tick(pr: PullRequestReport, required: string[] | null = REQUIRED) {
  const orders = decide({ prs: [pr], readyRows: [], required: required ?? undefined }) as PrOrder[];
  const host = createFakeCodeHost();
  host.rowsWorld.pulls.set(7, { number: 7, body: "", headRefName: "agent/x", labels: [], isDraft: true, armed: false, merged: false, mergedAt: null, createdAt: "t", comments: [] });
  substituteCodeHost(host);
  const { delivered } = performActions(orders, undefined, () => {});
  const calls = host.rowsWorld.calls.filter((call) => call.startsWith("markPullReady ")).map((call) => call.slice("markPullReady ".length));
  return { calls, delivered: delivered as PrOrder[] };
}

test("#3448 (1): a convinced draft with a RED stamp and every required check green at its head is marked ready, and no session is woken", () => {
  const { calls, delivered } = tick(draft());
  assert.deepEqual(calls, ["#7"], "POSITIVE CONTROL: the draft is marked ready through the code host");
  assert.deepEqual(delivered, [], "and nothing is delivered to any session -- not the author, not product-manager");
});

test("#3448 (1): the same with NO stamp at all is marked ready, as it always was", () => {
  assert.deepEqual(tick(draft({ verifyStamp: undefined })).calls, ["#7"]);
});

test("#3448 (1): one field differing from the positive control withholds the flip", () => {
  const redRequired = draft({ statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }] });
  const running = draft({ statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS", conclusion: null }] });
  const olderHead = draft({ comments: [verdict(OLDER, "reviewer-7", "convinced")] });
  const ownVerdict = draft({ comments: [verdict(HEAD, "a11ign-ai-workers", "convinced")] });
  const notConvinced = draft({ comments: [verdict(HEAD, "reviewer-7", "not convinced")] });
  const withWhy = Object.entries({ "a required check red": redRequired, "a required check still running": running,
    "the verdict is at an older head": olderHead, "the verdict is the author's own": ownVerdict, "the verdict is not convinced": notConvinced });
  for (const [why, pr] of withWhy) {

    assert.deepEqual(tick(pr).calls, [], `${why}: no \`gh pr ready\``);
  }
});

test("#3448 (1): the stamp stays the rule when CI's verdict on the required checks was not READ, or names no check on this head", () => {
  assert.deepEqual(noFlip(draft(), null), [], "required unread (`null`): every check would count, which is the fail-open reading -- the stamp withholds, as #3215 says");
  assert.deepEqual(noFlip(draft(), ["some-other-check"]), [], "a required list that names nothing on the head settles nothing");
  const [order] = tick(draft(), null).delivered;
  assert.equal(order.session, "worker-1", "and the order is the author's, told to run verify");
  assert.match(order.prompt, /WILL NOT mark it ready/);
});

test("#3448: the required list is read when a draft is green or anything is red, and never for a queue of ready pull requests", () => {
  const reads: string[] = [];
  const read = () => { reads.push("branches/main"); return REQUIRED; };
  assert.deepEqual(requiredWhenNeeded([draft()], read), REQUIRED, "a green draft asks");
  assert.deepEqual(requiredWhenNeeded([draft({ isDraft: false, statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }] })], read), REQUIRED, "a red check asks, draft or not");
  assert.equal(reads.length, 2, "CONTROL: the two asking cases each paid one read");
  assert.equal(requiredWhenNeeded([draft({ isDraft: false })], read), null, "a green READY pull request asks nothing");
  assert.equal(requiredWhenNeeded([draft({ statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS", conclusion: null }] })], read), null, "a draft still running asks nothing");
  assert.equal(reads.length, 2, "and neither of those paid a read");
});
