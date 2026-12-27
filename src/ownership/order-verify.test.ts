/**
 * The ledger lines are written by the real `ledgerLine` in `wake.ts`, so a change to the format breaks these tests.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ledgerLine } from "../wake/delivery-ledger.ts";
import { wakeIdOf } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import { deliveriesIn, verifyOrder } from "./order-verify-program.ts";

const AT = 1_791_000_000_000;
const LATER = AT + 60_000;
const SESSION = "worker-5147";
const KEY = `${SESSION}/pr-merge-conflict/pr-1/abcd1234`;
const VOIDED_LINE = `${LATER}\tVOIDED\t${KEY}\t${AT}\n`;

test("an id the gate issued verifies, and names the session and the causeKey it was delivered under", () => {
  const raw = ledgerLine(AT, KEY, { recipient: SESSION });
  const verdict = verifyOrder(raw, wakeIdOf(SESSION, AT));
  assert.deepEqual(verdict, { verified: true, session: SESSION, at: AT, causeKey: KEY });
});

test("an order delivered with no-clear still verifies, because the recipient rides before the flag", () => {
  const raw = ledgerLine(AT, KEY, { recipient: SESSION, noClear: true });
  assert.equal(verifyOrder(raw, wakeIdOf(SESSION, AT)).verified, true);
});

test("a made-up id does not verify: wrong time, wrong session, or not an order id at all", () => {
  const raw = ledgerLine(AT, KEY, { recipient: SESSION });
  assert.equal(verifyOrder(raw, wakeIdOf(SESSION, LATER)).verified, false, "a time the gate never wrote");
  assert.equal(verifyOrder(raw, wakeIdOf("worker-9999", AT)).verified, false, "a session the gate never wrote it for");
  assert.equal(verifyOrder(raw, "made-up-id").verified, false, "not the wake id shape");
});

test("a delivery that a restart VOIDED does not verify, and a marker line is never a delivery", () => {
  const raw = ledgerLine(AT, KEY, { recipient: SESSION }) + VOIDED_LINE;
  assert.equal(verifyOrder(raw, wakeIdOf(SESSION, AT)).verified, false);
  assert.deepEqual(deliveriesIn(raw), []);
  assert.equal(deliveriesIn(ledgerLine(AT, KEY, { recipient: SESSION })).length, 1, "the control: the same line without the VOIDED one counts");
});
