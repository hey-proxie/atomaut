/** Tests of `dispute-escalation.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { present } from "../../../lib/present.ts";
import { dependenciesOf, fakeWorld, heldRow, proposedRow } from "../../../packaging/row-claim-own-pr-health-rule/own-pr-health-fixture.ts";
import { disputedRow } from "../../../packaging/row-claim-own-pr-health-rule/review-dispute.test.support.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { escalateDisputeToCeo } from "./dispute-escalation.ts";

afterEach(() => forgetActivation());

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
