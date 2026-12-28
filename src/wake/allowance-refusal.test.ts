/**
 * HEY-79: the one rule for who is out of usage allowance, asked by the tick, the early drain and `prompt:session`.
 *
 * `exit-and-limits.ts` reads the project's declaration when it is imported: the test runner lays a fixture host before this file loads (HEY-74).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { type AccountLimit } from "../accounts/account-limit.ts";
import { pauseRefusal } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import { allowanceRefusal } from "../ticket-mode/seat-prompt/seat-allowance.ts";

const PAUSE: AccountLimit = { limitedUntil: Date.parse("2026-10-13T11:00:00Z"), seenOn: "ceo", text: "You've hit your session limit" };
const own = (label: string) => `${label} says so itself`;

test("during a pause a Claude seat is refused for the pause, without being asked itself", () => {
  const asked: string[] = [];
  const refusal = allowanceRefusal(PAUSE, (label) => { asked.push(label); return null; });
  assert.equal(refusal("worker-11"), pauseRefusal(PAUSE));
  assert.deepEqual(asked, []);
});

test("during a pause a Codex reviewer instance answers for itself", () => {
  assert.equal(allowanceRefusal(PAUSE, own)("reviewer-18"), "reviewer-18 says so itself");
  assert.equal(allowanceRefusal(PAUSE, () => null)("reviewer-18"), null);
});

test("with no pause every seat answers for itself", () => {
  for (const label of ["worker-11", "reviewer-18"]) assert.equal(allowanceRefusal(null, own)(label), `${label} says so itself`);
});
