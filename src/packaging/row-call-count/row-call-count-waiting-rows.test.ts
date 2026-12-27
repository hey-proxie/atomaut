/**
 * #3384: THE CALL-COUNT SIGNAL AUDITS A ROW THAT IS ONLY WAITING. #2905's one open item was a word from the chairman, and a standing seat
 * holding it kept working on other things, so the row's count climbed through the whole wait and cost `product-manager` three audits.
 *
 * A row that declares a wait is left out; a row whose wait has been lifted is counted from the lifting. Every case runs a row WITH the
 * wait and the same row WITHOUT it, so a predicate that excludes nothing (or everything) cannot pass.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { FakeRowEvent } from "../../plugins/fakes/checks/code-host-gate.ts";
import { readWaitClearedAt, rowDeclaresWait } from "../../work-gate/row-call-count-orders.ts";
import type { ClaimedRowWait, LiftedLabel } from "./row-call-count-waiting-rows.types.ts";

const SESSION = "orchestrator";
/**
 * A claimed row, plus whatever makes it wait.
 * @param number the row's number
 * @param extra the wait to add: labels, a body line, or blocking rows
 * @param extra.labels the labels that make the row wait
 * @param extra.body the row's body, where a Not-before or hold line may sit
 * @param extra.blockedBy the rows that block this one
 */
const claimedRow = (number: number, extra: ClaimedRowWait = {}) => ({
  number, body: extra.body ?? "", blockedBy: extra.blockedBy ?? { nodes: [] },
  labels: ["in-progress", `session:${SESSION}`, ...(extra.labels ?? [])].map((name) => ({ name })),
});

afterEach(() => forgetActivation());

/**
 * The fake code host in place, holding row `number`'s history: the labels taken off it, as `{ name, at }`. The command the GitHub plugin sends for it is held beside the operation (`plugins/github/rows/gate-reads.test.ts`).
 * @param number the row whose history is set
 * @param lifted the labels taken off the row, each with the time it was taken off
 */
function historyOf(number: number, ...lifted: LiftedLabel[]) {
  const host = createFakeCodeHost();
  host.rowsWorld.gate.events.set(number, lifted.map(({ name, at }): FakeRowEvent => ({ event: "unlabeled", label: name, actor: "ceo", at })));
  substituteCodeHost(host);
  return host.rowsWorld;
}

test("(2) a wait that has ENDED is no wait: a closed blocker and a past Not-before do not silence", () => {
  const now = Date.now();
  assert.equal(rowDeclaresWait(claimedRow(1, { blockedBy: { nodes: [{ number: 9, state: "CLOSED" }] } }), now), false);
  assert.equal(rowDeclaresWait(claimedRow(1, { body: "Not-before: 2020-01-01" }), now), false);
  assert.equal(rowDeclaresWait(claimedRow(1), now), false);
});

test("readWaitClearedAt: the latest lifting of a WAIT label, a passed Not-before, and nothing for other labels", () => {
  historyOf(1, { name: "needs:chairman", at: "2026-10-03T12:00:00Z" }, { name: "parked", at: "2026-10-03T13:00:00Z" }, { name: "epic", at: "2026-10-03T23:00:00Z" });
  assert.equal(readWaitClearedAt(claimedRow(1)), Date.parse("2026-10-03T13:00:00Z"),
    "the later wait label wins and the unlabeled `epic` is not a wait");
  assert.equal(readWaitClearedAt(claimedRow(1, { body: "Not-before: 2026-10-03T14:00:00Z" })), Date.parse("2026-10-03T14:00:00Z"),
    "a Not-before that has passed is the clearing when it is the latest");
  historyOf(1, { name: "epic", at: "2026-10-03T23:00:00Z" });
  assert.equal(readWaitClearedAt(claimedRow(1)), 0, "no wait ever lifted: 0, not null");
});
