// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the pull requests are in memory; nothing here spawns `gh`
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewBlocked } from "../../work-gate/causes/pr-reviews.ts";
import { reviewBlockedOrders } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import type { DraftOptions, Pr } from "./work-gate-review-blocked-draft.types.ts";

const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-10T16:00:00Z" }];
const RED = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-10-10T16:00:00Z" }];
const OLD = "0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0ld0";
const HEAD = "4ead4ead4ead4ead4ead4ead4ead4ead4ead4ead";

/**
 * A green, unheld draft. `refusedAt` is the head the draft was refused at, `unrefused` makes it one nobody refused, and `session` labels it to its holder.
 *
 * @param number the pull request's number
 * @param given the draft's refusal, label and other fields
 * @param given.refusedAt the head the refusal was posted at
 * @param given.unrefused true when nobody refused the draft
 * @param given.session the session the draft is labelled to, when there is one
 * @param given.over fields to replace on the draft
 */
const draft = (number: number, { refusedAt = HEAD, unrefused = false, session, over = {} }: DraftOptions = {}): Pr => ({
  number, headRefOid: HEAD, isDraft: true, statusCheckRollup: GREEN, updatedAt: "2026-10-10T16:59:00Z", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN",
  headRefName: `agent/some-slug-${number}`, comments: [], closingIssuesReferences: [], author: { login: "worker-1" },
  reviewDecision: unrefused ? "REVIEW_REQUIRED" : "CHANGES_REQUESTED",
  labels: session === undefined ? [] : [{ name: `session:${session}` }],
  reviews: unrefused ? [] : [{ state: "CHANGES_REQUESTED", commit: { oid: refusedAt }, submittedAt: "2026-10-10T15:00:00Z" }],
  ...over,
});

/**
 * The orders the gate would send for these pull requests.
 *
 * @param prs the pull requests, as the gate reads them
 */
const blockedOrders = (prs: Pr[]) => reviewBlockedOrders(reviewBlocked(prs, null));

test("a draft refused at its current head produces one order, to its labelled holder", () => {
  const orders = blockedOrders([draft(8001, { session: "worker-8001" })]);
  assert.deepEqual(orders.map((o) => [o.session, o.cause, o.causeKey]),
    [["worker-8001", "pr-review-blocked", "worker-8001/pr-review-blocked/pr-8001/REFUSED"]],
    "directly to the session on its label, as an undrafted refusal is");
  assert.match(orders[0].prompt, /The refusal was posted AT the current head `4ead4ead`: it is live and the rework is yours\./);
});

test("positive control: the same draft with no refusal produces no order", () => {
  assert.deepEqual(reviewBlocked([draft(8002, { unrefused: true, session: "worker-8002" })], null), []);
  assert.deepEqual(blockedOrders([draft(8002, { unrefused: true, session: "worker-8002" })]), []);
});

test("an unlabelled refused draft goes to the manager's set order, as an unlabelled undrafted one does", () => {
  const orders = blockedOrders([draft(8003)]);
  assert.deepEqual(orders.map((o) => [o.session, o.causeKey]), [["product-manager", "product-manager/pr-review-blocked/8003:REFUSED"]]);
});

test("every other exclusion holds: a red, held, conflicting or older-head refused draft is not ordered, beside a refused draft that is", () => {
  const live = blockedOrders([draft(8004, { session: "worker-8004" })]);
  assert.equal(live.length, 1, "the control: a refused draft at its head is ordered");
  const excluded = [
    draft(8005, { session: "worker-8005", over: { statusCheckRollup: RED } }),
    draft(8006, { session: "worker-8006", over: { labels: [{ name: "session:worker-8006" }, { name: "hold:ceo" }] } }),
    draft(8007, { session: "worker-8007", over: { mergeStateStatus: "DIRTY", mergeable: "CONFLICTING" } }),
    draft(8008, { session: "worker-8008", refusedAt: OLD }),
  ];
  for (const pr of excluded) assert.deepEqual(blockedOrders([pr]), [], `#${pr.number} is outside this cause`);
});
