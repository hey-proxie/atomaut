/**
 * #2618 (child 3c of #69): THE GATE AND WAKE ENUMERATE EVERY REPOSITORY THE PROJECT DECLARES, AND A SEAT NAME CANNOT COLLIDE ACROSS TWO.
 *
 * ADR 0040, decision 2. A pull request or row number is only unique WITHIN a repository, so with a second one declared `reviewer-7` names two
 * pull requests and `engineers/ready-row-unclaimed/7` names two rows -- one ledger key, so a `RESET` written for one would silence the other.
 * The grammar, and where each half is asserted below:
 *
 *   name        `<role>-<n>` for the EMPTY key (the primary project's first repository), `<role>-<key>-<n>` otherwise
 *   ledger key  the bare `<n>` for the empty key, `<key>#<n>` otherwise -- so the primary's wake ledger, its `VOIDED` markers and the handoff queue
 *               are read by the new code with NO conversion and by the old code unchanged, which is what makes a rollback a unit edit
 *
 * POSITIVE CONTROLS ARE IN THIS FILE, AND EACH NAMES THE ASSERTION IT SERVES (`.claude/rules/guards-and-assertions.md`). Every "distinct" claim is
 * made over a NON-EMPTY population: the recorded fixture, the ledger sample, the two-scope order lists and the second tracker's ready rows each
 * carry an explicit `length > 0` before anything is compared to them, so a gate that emitted nothing cannot equal an empty fixture.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { scopesOf } from "../../work-gate/vocabulary.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { ledgerLine, readLedger } from "../../wake/delivery-ledger.ts";
import { readLedgerDeliveries } from "../../wake/merge-queue-wait/ledger-deliveries-reading.ts";
import { stuckRowOf } from "../../wake/merge-queue-wait/stuck-cause-keys.ts";
import { reviewerMismatch, orderPullRequest, orderPullRequestRef, noReviewCheckoutFor, liveReviewers } from "../../wake/reviewer-tokens-and-checkouts.ts";
import { isReviewerOrder } from "../../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { isPerRowInstance } from "../../ticket-mode/seat-prompt/context-window.ts";
import { codeRepositoryOf } from "../../ticket-mode/reviewer-gate/repository-scopes.ts";
import { parityOwner, reviewerSeat, reviewerInstance, reviewerInstanceNumber, seatName, subjectRef, subjectMention }
  from "../../review/review-attribution.ts";

/** A ledger reader that returns `text`, typed as the `readFileSync` the ledger functions default to. */
const reads = (text: string) => (() => text) as never;

/** The primary project (empty key) and a second one (key `other`), each with a code repository and a tracker. */
const PRIMARY_DECLARATION = { tracker: [{ key: "", repo: "acme/main" }], code: [{ key: "", repo: "acme/main" }] };
const OTHER_DECLARATION = { tracker: [{ key: "other", repo: "acme/other" }], code: [{ key: "other", repo: "acme/other" }] };

afterEach(() => forgetActivation());

test("the scopes: one per KEY, the primary's (empty) key FIRST, and a key declared twice REFUSES naming it", () => {
  const scopes = scopesOf([OTHER_DECLARATION, PRIMARY_DECLARATION]);
  assert.deepEqual(scopes.map((s) => s.key), ["", "other"], "the primary is first whatever order the declarations came in");
  assert.deepEqual(scopes[1], { key: "other", code: { repo: "acme/other" }, tracker: { repo: "acme/other" } });
  const layer = scopesOf([PRIMARY_DECLARATION, { tracker: [], code: [{ key: "layer", repo: "acme/layer" }] }]);
  assert.deepEqual(layer[1], { key: "layer", code: { repo: "acme/layer" }, tracker: null });
  assert.deepEqual(scopesOf([PRIMARY_DECLARATION]).map((s) => s.key), [""]);
  assert.throws(() => scopesOf([PRIMARY_DECLARATION, OTHER_DECLARATION, OTHER_DECLARATION]), /key `other` declares a tracker repository twice/);
  assert.throws(() => scopesOf([PRIMARY_DECLARATION, { tracker: [], code: [{ key: "", repo: "acme/x" }] }]), /key \(empty\) declares a code repository twice/);
});

test("the subject of an order is the bare number in the primary's repository and `<key>#<n>` in another's", () => {
  assert.equal(subjectRef("", 7), "7");
  assert.equal(subjectRef("other", 7), "other#7");
});

test("the seat grammar: `<role>-<n>` for the empty key and `<role>-<key>-<n>` otherwise, READ from the right, and `reviewer-2` retired for that one name only", () => {
  assert.equal(seatName("reviewer", "", 12), "reviewer-12");
  assert.equal(seatName("reviewer", "agent-org", 12), "reviewer-agent-org-12");
  assert.equal(seatName("worker", "agent-org", 7), "worker-agent-org-7");
  assert.equal(parityOwner(7), "reviewer-7");
  assert.deepEqual([1, 2, 3].map(parityOwner), ["reviewer-1", "reviewer-2", "reviewer-3"], "`map` hands parityOwner an index, which must NOT become a key");
  assert.equal(reviewerSeat({ number: 7 }), "reviewer-7");
  assert.equal(reviewerSeat({ repoKey: "", number: 7 }), "reviewer-7");
  assert.equal(reviewerSeat({ repoKey: "nvda-worker", number: 12 }), "reviewer-nvda-worker-12");
  assert.equal(subjectMention({ number: 7 }), "#7");
  assert.equal(subjectMention({ repoKey: "agent-org", number: 7 }), "agent-org#7");
  for (const [key, n] of [["", 7], ["agent-org", 12], ["nvda-worker", 3], ["a1", 40]] as const) {
    assert.deepEqual(reviewerInstance(reviewerSeat({ repoKey: key, number: n })), { key, number: n }, `${key || "(empty)"}#${n} round-trips`);
  }
  assert.equal(reviewerInstance("reviewer-2"), null, "the retired standing pane is no instance");
  assert.deepEqual(reviewerInstance("reviewer-agent-org-2"), { key: "agent-org", number: 2 }, "and the retirement is of that ONE name");
  for (const notOne of ["reviewer", "reviewer-x", "reviewer-a-3-12", "worker-agent-org-7", "reviewer-", "reviewer-agent-org-0"]) {
    assert.equal(reviewerInstance(notOne), null, `${notOne} is no reviewer instance (a key ending in -<digits> would parse two ways)`);
  }
  assert.equal(reviewerInstanceNumber("reviewer-7"), 7);
  assert.equal(reviewerInstanceNumber("reviewer-agent-org-7"), null);
});

/**
 * A recorded sample of the LIVE wake ledger, read 2026-09-26 from `~/.cache/a11ign/wake-ledger` (4,971 lines): one line of each shape the ADR names
 * -- `.../N`, `.../row-N`, `.../N:STATE`, `.../pr-N/head`, a recipient, the no-clear field, and the three markers.
 * Each line is read alone, because the reader drops a key after its 20-minute live window and the sample spans hours.
 */
const LEDGER_SAMPLE = [
  "1790426322840\tengineers/ready-row-unclaimed/2620\tworker-2620\n",
  "1790426673219\tceo/answer-owed/row-2649\n",
  "1790410549749\tproduct-manager/pr-review-blocked/2630:REFUSED\n",
  "1790425919681\tworker-2667/pr-checks-failing/pr-2669/ed8208fe\t\tno-clear\n",
  "1790426180371\tproduct-manager/unclaimed-blocker-cleared/row-2620/2616.2658\n",
  "1790426175330\tRESET\tproduct-manager/ready-queue-empty/2\n",
  "1790410184375\tRESET\tproduct-manager/pr-review-blocked/2630:AWAITING_REVIEW\n",
  "1790426568909\tESCALATED\tworker-2632/pr-checks-failing/pr-2649/c1d23a21\n",
];

test("DONE-WHEN 4: today's ledger lines are READ by the new code unchanged, and the new code WRITES the same bytes for a primary entry", () => {
  assert.ok(LEDGER_SAMPLE.length >= 8, "POSITIVE CONTROL: the sample is not empty, so 'read unchanged' is not satisfied by reading nothing");
  const text = LEDGER_SAMPLE.join("");
  let read = 0;
  for (const line of LEDGER_SAMPLE) {
    if (assertDeliveryLineKept(line)) read += 1;
  }
  assert.equal(read, 5, "five delivery lines were read, of eight (three are markers, which `endedRuns` and the escalation writer own)");
  const deliveries = readLedgerDeliveries("ledger", reads(text));
  assert.deepEqual(deliveries.map((d) => d.key), ["engineers/ready-row-unclaimed/2620", "ceo/answer-owed/row-2649", "product-manager/pr-review-blocked/2630:REFUSED",
    "worker-2667/pr-checks-failing/pr-2669/ed8208fe", "product-manager/unclaimed-blocker-cleared/row-2620/2616.2658"]);
  assert.equal(deliveries[0].session, "worker-2620", "a recipient is read as before");
  assert.equal(ledgerLine(1790426322840, "engineers/ready-row-unclaimed/2620", { recipient: "worker-2620" }), LEDGER_SAMPLE[0]);
  assert.equal(ledgerLine(1790426673219, "ceo/answer-owed/row-2649"), LEDGER_SAMPLE[1]);
  assert.equal(ledgerLine(1790410549749, "product-manager/pr-review-blocked/2630:REFUSED"), LEDGER_SAMPLE[2]);
  assert.equal(ledgerLine(1790425919681, "worker-2667/pr-checks-failing/pr-2669/ed8208fe", { noClear: true }), LEDGER_SAMPLE[3]);
  const keyed = "engineers/ready-row-unclaimed/other#2620";
  assert.equal(ledgerLine(5, keyed, { recipient: "worker-other-2620" }), `5\t${keyed}\tworker-other-2620\n`);
  assert.deepEqual(readLedgerDeliveries("l", reads(`5\t${keyed}\tworker-other-2620\n5\tRESET\t${keyed}\n`)).map((d) => d.key), [keyed]);
  assert.equal(readLedger("l", { read: () => ledgerLine(Date.now(), keyed), now: Date.now() }).has(keyed), true);
  assert.equal(readLedger("l", { read: () => `${ledgerLine(Date.now(), keyed)}${ledgerLine(Date.now(), "engineers/ready-row-unclaimed/2620")}`, now: Date.now() }).size, 2,
    "the primary's row 2620 and the other's are TWO live keys, so neither's delivery silences the other");
});

function assertDeliveryLineKept(line: string): boolean {
  const [at, first, second = "no recipient"] = line.trimEnd().split("\t", 3);
  if (first === "RESET" || first === "ESCALATED") return false;
  assert.ok(readLedger("ledger", { read: () => line, now: Number(at) + 1000 }).has(first), `the ledger reader keeps \`${first}\` exactly as written (${second})`);
  return true;
}

test("wake: `reviewer-7` and `reviewer-other-7` each refuse an order about the OTHER's PR 7, and accept their own", () => {
  const mine = { causeKey: "reviewer-7/draft-awaiting-verdict/pr-7/abc12345" };
  const theirs = { causeKey: "reviewer-other-7/draft-awaiting-verdict/pr-other#7/abc12345" };
  assert.equal(reviewerMismatch(mine, "reviewer-7"), null, "POSITIVE CONTROL: each accepts its own");
  assert.equal(reviewerMismatch(theirs, "reviewer-other-7"), null);
  assert.match(String(reviewerMismatch(theirs, "reviewer-7")), /"reviewer-7" reviews PR #7 and nothing else, and this order is about PR other#7/);
  assert.match(String(reviewerMismatch(mine, "reviewer-other-7")), /"reviewer-other-7" reviews PR other#7 and nothing else, and this order is about PR #7/);
  assert.notEqual(reviewerMismatch({ causeKey: "reviewer-other-7/x/pr-third#7/abc" }, "reviewer-other-7"), null, "and a THIRD repository's PR 7 is refused by both");
  assert.notEqual(reviewerMismatch({ causeKey: "engineers/ready-row-unclaimed/7" }, "reviewer-other-7"), null, "an order about no pull request is refused (fail closed)");
  assert.deepEqual(orderPullRequestRef(theirs), { key: "other", number: 7 });
  assert.deepEqual(orderPullRequestRef(mine), { key: "", number: 7 });
  assert.equal(orderPullRequest(mine), 7);
  assert.equal(orderPullRequest(theirs), null, "the number-only reader answers for the primary alone");
  assert.equal(orderPullRequestRef({ causeKey: "x/pr-07/y" }), null, "a leading zero is not a pull request number");
  assert.equal(isReviewerOrder({ session: "reviewer-other-7", cause: "draft-awaiting-verdict" }), true);
  assert.equal(isReviewerOrder({ session: "worker-other-7", cause: "draft-awaiting-verdict" }), false);
  assert.deepEqual(liveReviewers([{ label: "reviewer-7" }, { label: "reviewer-other-7" }, { label: "reviewer-2" }, { label: "worker-4" }] as never),
    ["reviewer-7", "reviewer-other-7"]);
  assert.equal(isPerRowInstance("reviewer-other-7"), true, "a keyed reviewer is a per-row instance and is never /clear-ed between orders (#2483)");
});

test("wake: a keyed reviewer is REFUSED a checkout, by name, because the tick's `origin` is the primary's repository", () => {
  assert.equal(noReviewCheckoutFor("reviewer-7"), null, "POSITIVE CONTROL: the primary's instance gets one");
  assert.match(String(noReviewCheckoutFor("reviewer-other-7")), /no review checkout for "reviewer-other-7".*ADR 0040, decision 3 -- child 3f.*WRONG repository's pull request/);
  assert.equal(noReviewCheckoutFor("worker-4"), null, "a session that is not a reviewer instance is not this function's to refuse");
  assert.equal(codeRepositoryOf("other"), null, "and a key the declaration does not list is UNREADABLE, never the primary's repository");
});

test("wake: a keyed cause key never parses as a PRIMARY row or pull request -- the parsers read nothing rather than the wrong row", () => {
  assert.equal(stuckRowOf("ceo/answer-owed/row-2649"), 2649, "POSITIVE CONTROL: the primary's still parses");
  assert.equal(stuckRowOf("worker-x/pr-checks-failing/pr-2649/abc"), 2649);
  assert.equal(stuckRowOf("ceo/answer-owed/row-other#2649"), null, "escalating a keyed row by its bare number would label the PRIMARY's row");
  assert.equal(stuckRowOf("worker-other-x/pr-checks-failing/pr-other#2649/abc"), null);
});
