// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the hold is pure
/**
 * HEY-161: agentFilingHold counts the ledger's day plus the agent requests logged today, and holds a full tracker
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentFilingHold, isTrackerFull } from "./agent-hold.ts";
import { EMPTY_LEDGER, type FilingLedger, withFiled } from "./ledger.ts";

const NOW = Date.UTC(2026, 11, 17, 12);
const ledgerOf = (filed: number): FilingLedger => Array.from({ length: filed }).reduce<FilingLedger>((each, _, index) => withFiled(each, `found:K-${index}:x`, { key: `K-${index}`, now: NOW, counted: true }), EMPTY_LEDGER);
const ask = (over: Partial<Parameters<typeof agentFilingHold>[0]> = {}) => agentFilingHold({ ledger: EMPTY_LEDGER, requestedToday: 0, trackerFull: false, dailyCap: 3, now: NOW, ...over });

test("HEY-161: below the cap nothing holds, and at it the sentence names the cap", () => {
  assert.equal(ask({ ledger: ledgerOf(2) }), null);
  assert.deepEqual(ask({ ledger: ledgerOf(3) }), { why: "cap", text: "held by the daily cap of 3 agent-filed tickets" });
});

test("HEY-161: the agent requests logged today count with the tickets filed", () => {
  assert.equal(ask({ ledger: ledgerOf(1), requestedToday: 1 }), null, "1 + 1 is under 3");
  assert.equal(ask({ ledger: ledgerOf(1), requestedToday: 2 })?.why, "cap", "1 + 2 reaches 3");
  assert.equal(ask({ requestedToday: 3 })?.why, "cap");
});

test("HEY-161: a tracker-full signal holds every request, even under the cap", () => {
  assert.deepEqual(ask({ trackerFull: true }), { why: "tracker-full", text: "held because the tracker is near or at its issue limit" });
  assert.equal(isTrackerFull([{ kind: "tracker-full", key: null, reason: "r", since: null, act: "a" }]), true);
  assert.equal(isTrackerFull([{ kind: "stalled", key: null, reason: "r", since: null, act: "a" }]), false);
});

test("HEY-161: a daily cap of 0 holds everything", () => {
  assert.equal(ask({ dailyCap: 0 })?.why, "cap");
});
