// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- drives answerOrders -> readLedger -> undelivered with the ledger as text; `gh` is never reached
/**
 * The replay takes its judgment causes from `cause-declaration.ts`, never a copy, or it would pass whatever that declaration said.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerOrders } from "../../work-gate/causes/rows-answers.ts";
import { JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { readLedger, ledgerLine, WAKE_TTL_MS } from "../../wake/session-endings.ts";
import { undelivered, JUDGMENT_TTL_MS } from "../../wake/seat-reset.ts";
import type { AnswerOwedOrder } from "./answer-owed-reapplied-label.types.ts";

const MINUTE = 60_000;
const DELIVERED = 1_000_000_000_000;
const row3566 = { number: 3566, state: "OPEN", labels: [{ name: "answer:product-manager" }] };

/** The orders the gate emits, as a tick reads GitHub: the label is on the row now, whenever it was applied. */
const orders = () => answerOrders([row3566]) as AnswerOwedOrder[];

/**
 * What `wake` would hand out at `now`, given the ledger text -- `main`'s own composition.
 * @param now the time the tick runs, in milliseconds
 * @param ledger the ledger text, as `readLedger` reads it
 * @param orderList the orders the gate emits, defaulting to `orders()`
 */
const handedOut = (now: number, ledger: string, orderList = orders()) =>
  undelivered(orderList, readLedger("x", { read: () => ledger, now, judgment: new Set(JUDGMENT_CAUSES) })).map((o) => o.causeKey);

test("#3652: the order for a row owing an answer is the same key whenever its label was applied", () => {
  const [order] = orders();
  assert.equal(order.cause, "answer-owed");
  assert.equal(order.causeKey, "product-manager/answer-owed/row-3566");
  assert.deepEqual(orders().map((o) => o.causeKey), [order.causeKey], "built twice: nothing in the key moves");
});

test("#3652: delivered, label removed, label re-applied inside two hours: the order is delivered again", () => {
  const ledger = ledgerLine(DELIVERED, orders()[0].causeKey);
  const reapplied = DELIVERED + 56 * MINUTE + 46_000;
  assert.ok(reapplied - DELIVERED < JUDGMENT_TTL_MS, "inside the window the old classification held");
  assert.deepEqual(handedOut(reapplied, ledger), ["product-manager/answer-owed/row-3566"]);
});

test("#3652: it is still not re-handed inside the twenty-minute window, and is the moment that window passes", () => {
  const ledger = ledgerLine(DELIVERED, orders()[0].causeKey);
  assert.deepEqual(handedOut(DELIVERED + 2 * MINUTE, ledger), [], "two minutes after a delivery: the tick must not re-ask");
  assert.deepEqual(handedOut(DELIVERED + WAKE_TTL_MS - 1, ledger), [], "the last millisecond of the window");
  assert.deepEqual(handedOut(DELIVERED + WAKE_TTL_MS, ledger), ["product-manager/answer-owed/row-3566"]);
});

test("#3652 positive control: a real judgment cause delivered at the same moment is still held for two hours", () => {
  const held = { session: "product-manager", cause: "ready-queue-empty", causeKey: "product-manager/ready-queue-empty/1" };
  const ledger = ledgerLine(DELIVERED, held.causeKey);
  assert.ok(JUDGMENT_CAUSES.includes("ready-queue-empty"));
  assert.deepEqual(handedOut(DELIVERED + 56 * MINUTE, ledger, [held] as never), []);
  assert.deepEqual(handedOut(DELIVERED + JUDGMENT_TTL_MS, ledger, [held] as never), [held.causeKey]);
});

test("#3652: answer-owed is no longer declared a judgment cause", () => {
  assert.equal(JUDGMENT_CAUSES.includes("answer-owed"), false);
});
