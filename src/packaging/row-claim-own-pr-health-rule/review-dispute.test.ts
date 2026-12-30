/**
 * #2126 (4): the escape from a refusal when two named reviewers disagree at one head, the reader that finds that disagreement, and the escalation to `ceo` it causes.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { present } from "../../lib/present.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { disputeAtHead, inBuildReason, unansweredRefusal } from "../../row-claim/own-pr-health-rule.ts";
import { escalateDisputeToCeo } from "../../row-claim/own-pr-health-rule/dispute-escalation.ts";
import { dependenciesOf, dispute, DISPUTED_HEAD, fakeWorld, heldRow, proposedRow } from "./own-pr-health-fixture.ts";

afterEach(() => forgetActivation());

const disputedRow = { ...proposedRow, number: 2099, openPrNumber: 2105,
  openPrReview: { number: 2105, head: DISPUTED_HEAD, reviewDecision: "CHANGES_REQUESTED", dispute } };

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
 * The world where the disputed row (#2099) is held by `worker-tooling`, with `labels` on it.
 * @param labels the labels the row carries besides its claim
 */
function disputedWorld(labels: string[] = []) {
  const world = fakeWorld();
  heldRow({ world, session: "worker-tooling", number: 2099, over: { labels: ["in-progress", "session:worker-tooling", ...labels] } });
  return world;
}

test("#2126 (4): the escape ESCALATES -- it labels the row `answer:ceo` and writes the dispute on it", () => {
  const world = disputedWorld();
  const lines: string[] = [];
  assert.equal(escalateDisputeToCeo(disputedRow, dependenciesOf(world, (line) => { lines.push(line); })), true);

  assert.ok(present(world.rows.get(2099), "the disputed pull request's row 2099").labels.includes("answer:ceo"),
    "on the row whose pull request is disputed, with the org's own `answer:<session>` spelling -- removing "
    + "the label IS the act of answering, so nothing has to remember this");
  assert.deepEqual(world.labelsCreated, ["answer:ceo"], "the label is created first, so the edit that names it cannot be refused for a label that does not exist");

  const comment = present(world.rows.get(2099), "the disputed pull request's row 2099").comments.at(-1)?.body ?? "";
  assert.match(comment, /#2105/, "naming the pull request");
  assert.match(comment, /e1b8b7bc/, "and the head both verdicts were posted at");
  assert.match(comment, /reviewer-2/);
  assert.match(comment, /reviewer\b/);
  assert.ok(lines.some((line) => line.includes("answer:ceo")),
    "and the claiming session is told on stderr, so the escape is never silent");
});

test("#2126 (4): a row already awaiting ceo is NOT re-labelled and NOT re-commented", () => {
  const world = disputedWorld(["answer:ceo"]);
  assert.equal(escalateDisputeToCeo(disputedRow, dependenciesOf(world, () => {})), false);
  assert.deepEqual(present(world.rows.get(2099), "the disputed pull request's row 2099").comments, [], "nothing is written -- and the control for this emptiness is the test directly above, which asserts "
    + "the same call DOES write against a row with no label");
  assert.deepEqual(world.labelsCreated, []);
});

test("#2126 (4): driving the escape twice writes it once -- the second drive finds the label the first one wrote", () => {
  const world = disputedWorld();
  assert.equal(escalateDisputeToCeo(disputedRow, dependenciesOf(world, () => {})), true);
  assert.equal(escalateDisputeToCeo(disputedRow, dependenciesOf(world, () => {})), false);
  assert.equal(present(world.rows.get(2099), "the disputed pull request's row 2099").comments.length, 1, "and writes no second comment");
});

test("#2126 (4): a failed escalation write never fails the claim, and says what to do by hand", () => {
  const world = disputedWorld();
  world.failures.set("addLabelToRowIn", new Error("gh: 403 rate limited"));
  const lines: string[] = [];
  assert.equal(escalateDisputeToCeo(disputedRow, dependenciesOf(world, (line) => { lines.push(line); })), false,
    "the claim proceeds: a write this rule could not make must not become a refusal it never decided");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /403 rate limited/, "the cause is recorded rather than swallowed");
  assert.match(lines[0], /by hand/, "and the reader is told the one thing the failure cost them");
});

test("#2126 (4): a row with no dispute escalates nothing", () => {
  const world = disputedWorld();
  assert.equal(escalateDisputeToCeo(proposedRow, dependenciesOf(world, () => {})), false);
  assert.deepEqual(world.calls, [], "no read and no write: the control is the escalation test above, which writes on the same shape "
    + "with `dispute` set");
  assert.deepEqual(present(world.rows.get(2099), "the disputed pull request's row 2099").comments, []);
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
