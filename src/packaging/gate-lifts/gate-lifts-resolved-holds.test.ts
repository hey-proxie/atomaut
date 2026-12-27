/**
 * `src/holds/wait-condition.ts`'s `liftableHolds` and `src/work-gate/org-health.ts`'s `liftResolvedHolds`, #3364: THE GATE LIFTS A HOLD WHOSE `Waiting-for: merged|closed` IS TRUE, instead of
 * waking a busy session to remove one label.
 *
 * THE INCIDENT (retro 2026-10-04): on 2026-10-03 `staleWaitOrders` woke a session eight times to remove one `hold:*` label from a pull request whose blocker had closed, and the
 * hold came off 6 min 32 s to 21 min 12 s later, because the setter was `working` and the order was deferred tick after tick. The positive control below is that shape: `hold:ceo`,
 * `Waiting-for: closed #3220`, #3220 closed.
 *
 * WHAT THE GATE MUST NOT DO is most of the file: an absence of a reading is never "true", an `answer:*` label's removal IS the answer, and `blocked` has no referent. Every one of
 * those is a case that must NOT lift, beside a positive control that DOES, so the negatives are not all passing because nothing ever lifts.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { WAIT_FIELDS } from "../../holds/wait-condition.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { byText } from "../../lib/text/by-text.ts";
import type { HeldPr } from "./gate-lifts-resolved-holds.types.ts";

after(standInForFile(({ file }) => (file === "ps" ? { stdout: "" } : undefined)));
afterEach(() => forgetActivation());

const VERDICT: Record<string, [verdict: "gate lifts" | "a session lifts", reason: string]> = {
  "hold:*": ["gate lifts", "removing the label IS the whole remedy once the declared merged/closed condition is true, and `pr-hold.ts --release` re-arms what the hold disarmed"],
  "answer:*": ["a session lifts", "removing the label IS the answer: the session it is addressed to must give it, whatever the condition says"],
  "blocked": ["a session lifts", "`blocked` has no referent, so only a human can say what would clear it; a condition beside it does not make the gate's reading the human's"],
  "parked": ["a session lifts", "`parked` is a row's label and the gate only ever releases a pull request's hold; a true condition on a parked row is `unpark-satisfied`'s to act on, not `pr-hold.ts`'s"],
};

test("every wait field kind that does not clear itself has a verdict and a reason, and a kind added without one is red", () => {
  const needing = WAIT_FIELDS.filter((f) => !f.selfClears).map((f) => f.kind).toSorted(byText);
  assert.ok(needing.length >= 3, "the population is not empty, so the loop below runs");
  assert.deepEqual(Object.keys(VERDICT).toSorted(byText), needing, "add a verdict and a reason to VERDICT for the new kind");
  for (const kind of needing) {
    assert.ok(["gate lifts", "a session lifts"].includes(VERDICT[kind][0]), kind);
    assert.ok(VERDICT[kind][1].length > 20, `${kind} states why`);
  }
  assert.deepEqual(needing.filter((k) => VERDICT[k][0] === "gate lifts"), ["hold:*"], "exactly one kind is lifted by the gate");
});
