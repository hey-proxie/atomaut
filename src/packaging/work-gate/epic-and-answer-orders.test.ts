/** Epics with no sub-issues, rows that owe an answer, and the lane limits on their orders. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { CAUSES, START_CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { answersOwed, answerOrders } from "../../work-gate/causes/rows-answers.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { owedRow } from "./gate-builders-fixture.ts";
import type { NumberedRow, OrderCauseKey } from "./index.types.ts";
import type { AnswerOwedOrder } from "./epic-and-answer-orders.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

test("epic-unfiled is classified in all three registries", () => {
  assert.ok(CAUSES.includes("epic-unfiled"));
  assert.ok(START_CAUSES.includes("epic-unfiled"),
    "splitting an epic MANUFACTURES work, which is what a drain window exists to stop");
});

test("a row labelled answer:<session> wakes THAT session, not the pool", () => {
  const [order] = answerOrders([owedRow(914, "product-manager")]) as
    AnswerOwedOrder[];
  assert.equal(order.session, "product-manager");
  assert.equal(order.cause, "answer-owed");
  assert.match(order.prompt, /#914/);
  assert.match(order.prompt, /remove its `answer:product-manager` label/,
    "removing the label IS the act of answering -- there must be no second state to maintain");
});

test("two sessions owing answers get one order each, never one combined", () => {
  const owed = answersOwed([owedRow(1, "ceo"), owedRow(2, "product-manager"), owedRow(3, "ceo")]);
  assert.deepEqual(owed.keys().toArray().toSorted(compareCodeUnits), ["ceo", "product-manager"]);
  assert.deepEqual(owed.get("ceo")?.map((r: NumberedRow) => r.number), [1, 3]);
  assert.equal(answerOrders([owedRow(1, "ceo"), owedRow(2, "product-manager")]).length, 2);
});

test("EACH ROW IS ITS OWN QUESTION, so answering one does not re-ask the others", () => {
  const both = answerOrders([owedRow(1, "ceo"), owedRow(2, "ceo")]) as OrderCauseKey[];
  assert.deepEqual(both.map((o) => o.causeKey),
    ["ceo/answer-owed/row-1", "ceo/answer-owed/row-2"]);
  const after = answerOrders([owedRow(1, "ceo")]) as OrderCauseKey[];
  assert.equal(after[0].causeKey, both[0].causeKey,
    "row 1's key is UNCHANGED by row 2 being answered -- that is the whole point");
});

test("a bare `answer:` names no session and is ignored", () => {
  assert.equal(answersOwed([{ number: 1, labels: [{ name: "answer:" }] }]).size, 0);
  assert.equal(answersOwed([{ number: 1, labels: [{ name: "answer: " }] }]).size, 0);
});

test("rows owing nobody an answer produce nothing", () => {
  assert.deepEqual(answerOrders([{ number: 1, labels: [{ name: "backlog" }] }]), []);
  assert.deepEqual(answerOrders([]), []);
  assert.deepEqual(answerOrders(undefined as never), []);
});

test("answer-owed is a WAKE cause and a FINISH cause, unlike the other three", () => {
  assert.ok(CAUSES.includes("answer-owed"));
  assert.ok(!START_CAUSES.includes("answer-owed"), "a drain must not withhold an answer someone waits on");
});

test("answer-label-unexplained is FINISH and an ACTION cause, `claim-stalled`'s own classification", () => {
  assert.ok(CAUSES.includes("answer-label-unexplained"));
  assert.ok(!START_CAUSES.includes("answer-label-unexplained"),
    "its subject is a row the holder already holds, which a drain exists to land");
  assert.ok(!JUDGMENT_CAUSES.includes("answer-label-unexplained"),
    "the two remedies -- post the question, remove the label -- are one command each, not a standing "
    + "judgment to re-ask");
});
