/**
 * #2126 (4): the escape from a refusal when two named reviewers disagree at one head, the reader that finds that disagreement, and the escalation to `ceo` it causes.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { disputeAtHead,inBuildReason, unansweredRefusal } from "../../row-claim/held-row/own-pr-health-rule.ts";
import { DISPUTED_HEAD } from "./own-pr-health-fixture.ts";
import { disputedRow } from "./review-dispute.test.support.ts";

afterEach(() => forgetActivation());

test("#2126 (4): contradictory verdicts at the SAME head are NOT refused", () => {
  assert.equal(unansweredRefusal(disputedRow), null);
  assert.equal(inBuildReason([disputedRow]), null,
    "`reviewDecision` still reads CHANGES_REQUESTED -- it is the dispute, not the field, that lifts this");
  assert.ok(inBuildReason([{ ...disputedRow,
    openPrReview: { ...disputedRow.openPrReview, dispute: null } }]),
  "the POSITIVE CONTROL for the escape: the identical row with the dispute removed IS refused, so the "
    + "clearance above comes from the dispute and not from the fixture being harmless");
});

/**
 * Org sessions share one GitHub identity, so a verdict's reviewer name lives in its own `, by <name>:` opener and not in the author login.
 * @param state the review state GitHub reports
 * @param oid the commit the review was posted at
 * @param by the reviewer's name, read from the opener
 */
const review = (state: string, oid: string, by: string) => ({ state, commit: { oid },
  body: `**Review of #2105 at \`${oid.slice(0, 8)}\`, by ${by}: `
    + `${state === "APPROVED" ? "convinced" : "not convinced"} (provisional).**` });

test("#2126: two DIFFERENT named reviewers disagreeing at one head is a dispute", () => {
  const found = disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    review("CHANGES_REQUESTED", "b45c57304938cfa00a005d1de2c0cab78bac2429", "reviewer-2"),
    review("CHANGES_REQUESTED", "2939fc02b6db9a2e67443e5d5d292c598542dd37", "reviewer"),
    review("APPROVED", DISPUTED_HEAD, "reviewer-2"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
  ] });
  assert.equal(found?.approved.by, "reviewer-2");
  assert.equal(found?.refused.by, "reviewer");
  assert.equal(found?.head, DISPUTED_HEAD, "and only the CURRENT head counts -- the two earlier refusals "
    + "at `b45c5730` and `2939fc02` are a review history, not a disagreement");
});

test("#2126: the same reviewer REVERSING ITSELF at one head is not a dispute", () => {
  assert.equal(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    review("APPROVED", DISPUTED_HEAD, "reviewer"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
  ] }), null);
});

test("#2126: an UNATTRIBUTED pair is not a dispute, because it cannot be told from a reversal", () => {
  const nameless = (state: string) => ({ state, commit: { oid: DISPUTED_HEAD },
    body: "**Re-read: convinced.**" });
  assert.equal(disputeAtHead({ headRefOid: DISPUTED_HEAD,
    reviews: [nameless("APPROVED"), nameless("CHANGES_REQUESTED")] }), null,
  "`reviewVerdict` returns `null` for an opener naming nobody and this clause must not default it to a "
    + "name -- the same discipline #1259 states for a clock");
});

test("#2126: ONE named verdict against ONE unattributed one is not a dispute either", () => {
  assert.equal(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    { state: "APPROVED", commit: { oid: DISPUTED_HEAD }, body: "**Re-read: convinced.**" },
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
  ] }), null);
});

test("#2126: a reviewer's SUPERSEDED approval is not a side, even with a second reviewer refusing", () => {
  assert.equal(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    review("APPROVED", DISPUTED_HEAD, "reviewer-2"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer-2"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
  ] }), null, "the claim must be REFUSED as an unanswered refusal, not waved through and sent to `ceo` "
    + "as a dispute nobody is having -- a guard declining to refuse is the bad direction of error");
  const live = disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer-2"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
    review("APPROVED", DISPUTED_HEAD, "reviewer-2"),
  ] });
  assert.equal(live?.approved.by, "reviewer-2");
  assert.equal(live?.refused.by, "reviewer");
});

test("#2126: LATEST is read from `submittedAt`, not from where the review sits in the array", () => {
  assert.equal(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    { ...review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"), submittedAt: "2026-09-23T13:00:00Z" },
    { ...review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer-2"), submittedAt: "2026-09-23T12:30:00Z" },
    { ...review("APPROVED", DISPUTED_HEAD, "reviewer-2"), submittedAt: "2026-09-23T12:00:00Z" },
  ] }), null, "`reviewer-2`'s 12:00Z approval is superseded by its own 12:30Z refusal, whatever order "
    + "the array happens to be in");
  assert.ok(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    { ...review("APPROVED", DISPUTED_HEAD, "reviewer-2"), submittedAt: "2026-09-23T12:00:00Z" },
    { ...review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"), submittedAt: "2026-09-23T12:30:00Z" },
  ] }), "two different names, one stamp each: still an ordinary dispute");
});

test("#2126: COMMENTED and DISMISSED decide nothing, so they are not a side of a dispute", () => {
  assert.equal(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    review("COMMENTED", DISPUTED_HEAD, "reviewer-2"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
  ] }), null, "a reviewer's running commentary is not an approval");
  assert.ok(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    review("APPROVED", DISPUTED_HEAD, "reviewer-2"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
  ] }), "the control: swap the COMMENTED for an APPROVED and the same shape IS a dispute");
  assert.ok(disputeAtHead({ headRefOid: DISPUTED_HEAD, reviews: [
    review("APPROVED", DISPUTED_HEAD, "reviewer-2"),
    review("COMMENTED", DISPUTED_HEAD, "reviewer-2"),
    review("CHANGES_REQUESTED", DISPUTED_HEAD, "reviewer"),
  ] }), "a COMMENTED review is not that reviewer's latest VERDICT -- collapsing on it would erase an "
    + "approval GitHub still counts");
});
