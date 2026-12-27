/** Answers owed on closed rows and by pull requests, including those owed by a session that has ended. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { answerOrders, withAnswerLabel, rowsOwingAnswers, readClosedAnswerRows } from "../../work-gate/causes/rows-answers.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { seedHost, seedWorld, noGh, owedRow } from "./gate-builders-fixture.ts";
import type { NumberedRow } from "./index.types.ts";
import type { AnswerOrder, OrderKey, PromptedOrder, RowsWithClosedRead } from "./closed-and-ended-answers.types.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

const closedOwedRow = (n: number, session: string) => ({ number: n, state: "CLOSED",
  labels: [{ name: `${ANSWER_PREFIX}${session}` }] });

test("#2202 DONE-WHEN 3: a CLOSED row still wearing answer:<session> wakes that session, and says the row is closed", () => {
  const [order] = answerOrders([closedOwedRow(1936, "orchestrator")]) as AnswerOrder[];
  assert.deepEqual([order.session, order.cause], ["orchestrator", "answer-owed"]);
  assert.match(order.prompt, /THE ROW IS CLOSED/);
  assert.match(order.prompt, /remove its `answer:orchestrator` label/);
  const [open] = answerOrders([owedRow(1936, "orchestrator")]) as PromptedOrder[];
  assert.doesNotMatch(open.prompt, /THE ROW IS CLOSED/, "an open row is not told it is closed -- the control");
});

test("#2202: readClosedAnswerRows returns the CLOSED rows carrying the repo's own answer labels -- driven with a CLOSED row, not by the shape of an argv", () => {
  const world = seedWorld();
  world.rows.set(1936, fakeRow(world, 1936, { state: "CLOSED", labels: ["answer:orchestrator"] }));
  world.rows.set(8, fakeRow(world, 8, { state: "CLOSED", labels: ["backlog"] }));
  world.rows.set(9, fakeRow(world, 9, { labels: ["answer:ceo"] }));
  world.rows.set(10, fakeRow(world, 10, { state: "CLOSED", labels: ["answered"] }));
  const rows = readClosedAnswerRows(noGh);
  assert.deepEqual(rows?.map((r: NumberedRow) => r.number), [1936], "only the row that carries an answer: label, and only a CLOSED one");
});

test("#2202: readClosedAnswerRows refuses rather than reporting nobody owes anything, and asks nothing with no labels", () => {
  const host = seedHost();
  const world = host.rowsWorld;
  world.rows.set(1, fakeRow(world, 1, { state: "CLOSED", labels: ["answer:ceo"] }));
  world.failures.set("labelNamesWithPrefix", new Error("HTTP 502"));
  assert.equal(readClosedAnswerRows(noGh), null);
  world.failures.clear();
  (host.rows as RowsWithClosedRead).closedRowsCarryingLabels = () => null;
  assert.equal(readClosedAnswerRows(noGh), null, "a read answering something that is not the connection is a refusal, never an empty tracker, and a partial answer of \"who owes\" is not the whole list (#5050)");
  const bare = seedHost();
  bare.rows!.closedRowsCarryingLabels = () => { throw new Error("no search with no labels"); };
  assert.deepEqual(readClosedAnswerRows(noGh), [], "no answer: label exists, so nothing can owe -- and no search is made");
});

/**
 * PR #2376 as `readPrs` returns one: `isDraft` and `headRefOid` present, `state` absent (it asks `--state open`).
 * @param names label names to attach
 */
const prWithLabels = (...names: string[]) => ({ number: 2376, isDraft: false, isCrossRepository: false, headRefOid: "abc123",
  labels: names.map((name) => ({ name })) });

test("#2492 DONE-WHEN 2: the same PR WITHOUT the label emits none, and the same label on an ISSUE still emits exactly one", () => {
  const unlabelledPr = withAnswerLabel([prWithLabels("in-progress")]);
  assert.deepEqual(answerOrders(unlabelledPr), [],
    "the negative control: a PR owing nobody wakes nobody");
  const issue = answerOrders([owedRow(2377, "worker-tooling")]) as OrderKey[];
  assert.deepEqual(issue.map((o) => o.causeKey), ["worker-tooling/answer-owed/row-2377"],
    "an issue owing an answer is unchanged");
  const both = answerOrders([owedRow(2377, "worker-tooling"), prWithLabels(`${ANSWER_PREFIX}worker-tooling`)]) as
    OrderKey[];
  assert.deepEqual(both.map((o) => o.causeKey).toSorted(compareCodeUnits),
    ["worker-tooling/answer-owed/row-2376", "worker-tooling/answer-owed/row-2377"],
    "one number is one thing: an issue and a PR are two orders, never one each twice");
});

test("#2492 DONE-WHEN 3: the prompt says pull request for a PR and row for an issue, and a PR with no `state` reads as open", () => {
  const [pr] = answerOrders([prWithLabels(`${ANSWER_PREFIX}ceo`)]) as PromptedOrder[];
  assert.match(pr.prompt, /^#2376 IS A PULL REQUEST WAITING ON AN ANSWER FROM YOU/);
  assert.match(pr.prompt, /ANSWER ON THE PULL REQUEST, then remove its `answer:ceo` label/);
  assert.doesNotMatch(pr.prompt, /THE ROW IS CLOSED|that row's/, "a PR from `readPrs` is open, and is not called a row");
  const [row] = answerOrders([owedRow(2377, "ceo")]) as PromptedOrder[];
  assert.match(row.prompt, /^#2377 IS WAITING ON AN ANSWER FROM YOU/);
  assert.match(row.prompt, /ANSWER ON THE ROW, then remove its `answer:ceo` label/);
  assert.doesNotMatch(row.prompt, /pull request/i, "the control: an issue is never called a pull request");
});

test("#2492: rowsOwingAnswers carries a labelled PR beside the open and closed rows, and a PR without the label adds nothing", () => {
  const reads = { openRows: [owedRow(2377, "ceo")], closedRows: [closedOwedRow(1936, "orchestrator")] };
  const numbers = (openPrs: unknown[]) => (rowsOwingAnswers({ ...reads, openPrs }) as NumberedRow[]).map((r) => r.number);
  assert.deepEqual(numbers([prWithLabels(`${ANSWER_PREFIX}worker-tooling`)]), [2377, 2376, 1936]);
  assert.deepEqual(numbers([prWithLabels("in-progress")]), [2377, 1936], "the negative control: the label decides, not the PR");
  assert.deepEqual(numbers([]), [2377, 1936]);
});
