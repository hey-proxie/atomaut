// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the hold is pure
/**
 * HEY-161: agentFilingHold counts the ledger's day plus the agent requests it does not hold yet, and holds a full tracker
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { agentFilingHold, isTrackerFull, unrecordedAgentRuns } from "./agent-hold.ts";
import { EMPTY_LEDGER, type FilingLedger, withFiled } from "./ledger.ts";

const NOW = Date.UTC(2026, 11, 17, 12);
const run = (id: string, over: Partial<WriterRun> = {}): WriterRun => ({ id, request: "r", mode: "quick", placement: "auto", form: {}, phase: "queued", queuedAt: NOW - 60_000, tickets: [], agent: "mcp", ...over });
const ledgerOf = (filed: number): FilingLedger => Array.from({ length: filed }).reduce<FilingLedger>((each, _, index) => withFiled(each, `found:K-${index}:x`, { key: `K-${index}`, now: NOW, counted: true }), EMPTY_LEDGER);
const ask = (over: Partial<Parameters<typeof agentFilingHold>[0]> = {}) => agentFilingHold({ ledger: EMPTY_LEDGER, writers: [], trackerFull: false, dailyCap: 3, now: NOW, ...over });

test("HEY-161: below the cap nothing holds, and at it the sentence names the cap", () => {
  assert.equal(ask({ ledger: ledgerOf(2) }), null);
  assert.deepEqual(ask({ ledger: ledgerOf(3) }), { why: "cap", text: "held by the daily cap of 3 agent-filed tickets" });
});

test("HEY-161: an agent request the ledger does not hold yet counts with the tickets filed today", () => {
  assert.equal(ask({ ledger: ledgerOf(1), writers: [run("w1")] }), null, "1 + 1 is under 3");
  assert.equal(ask({ ledger: ledgerOf(1), writers: [run("w1"), run("w2")] })?.why, "cap", "1 + 2 reaches 3");
});

test("HEY-161: a request the ledger holds as writer:<id> is counted once, by the ledger, and not again from the run", () => {
  const recorded = withFiled(ledgerOf(1), "writer:w1", { key: "w1", now: NOW, counted: true });
  assert.equal(ask({ dailyCap: 4, ledger: recorded, writers: [run("w1"), run("w2")] }), null, "2 in the ledger + w2 is 3 of 4: counting w1 again would make 4 and hold");
  assert.equal(ask({ dailyCap: 4, ledger: recorded, writers: [run("w1"), run("w2"), run("w3")] })?.why, "cap", "2 + w2 + w3 is 4 of 4");
});

test("HEY-161: a person's request, with no agent, is never counted", () => {
  assert.equal(ask({ writers: [run("w1", { agent: undefined }), run("w2", { agent: undefined }), run("w3", { agent: undefined }), run("w4", { agent: undefined })] }), null);
});

test("HEY-161: the day is the UTC day: a request queued before midnight UTC is not today's, and one just after it is", () => {
  const midnight = Date.UTC(2026, 11, 17, 0, 0, 0);
  const justBefore = run("w1", { queuedAt: midnight - 1 });
  const justAfter = run("w2", { queuedAt: midnight });
  assert.equal(ask({ dailyCap: 1, writers: [justBefore], now: midnight + 1000 }), null);
  assert.equal(ask({ dailyCap: 1, writers: [justAfter], now: midnight + 1000 })?.why, "cap");
});

test("HEY-161: a tracker-full signal holds every request, even under the cap and with a cap of 0 elsewhere", () => {
  assert.deepEqual(ask({ trackerFull: true }), { why: "tracker-full", text: "held because the tracker is near or at its issue limit" });
  assert.equal(isTrackerFull([{ kind: "tracker-full", key: null, reason: "r", since: null, act: "a" }]), true);
  assert.equal(isTrackerFull([{ kind: "stalled", key: null, reason: "r", since: null, act: "a" }]), false);
});

test("HEY-161: a daily cap of 0 holds everything", () => {
  assert.equal(ask({ dailyCap: 0 })?.why, "cap");
});

test("HEY-161: unrecordedAgentRuns leaves out a person's runs, a recorded one and one queued over a week ago", () => {
  const recorded = withFiled(EMPTY_LEDGER, "writer:w2", { key: "w2", now: NOW, counted: true });
  const old = run("w4", { queuedAt: NOW - 8 * 24 * 60 * 60 * 1000 });
  assert.deepEqual(unrecordedAgentRuns(recorded, [run("w1"), run("w2"), run("w3", { agent: undefined }), old], NOW).map(({ id }) => id), ["w1"]);
});
