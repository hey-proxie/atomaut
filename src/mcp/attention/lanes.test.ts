/**
 * HEY-160: `needs_attention` places each item in one of four lanes, and only the first is a person's
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { ATTENTION_KINDS } from "./attention-kinds.ts";
import { ATTENTION_LANES, countsOf, laneOf } from "./lanes.ts";
import type { AttentionLane } from "./lanes.types.ts";

/** Each kind of item and the lane it is in: a person decides in needs-you, the board files held filings itself, the managing agent acts on the rest, and the board's own faults are health. */
const LANE_OF_KIND: Readonly<Record<(typeof ATTENTION_KINDS)[number], AttentionLane>> = {
  "session-ask": "needs-you", "trust-defect": "needs-you", "needs-you": "needs-you", "person-check": "needs-you", "person-check-parked": "watching", "claude-login": "needs-you", "repo-held": "needs-you", "request-failed": "needs-you", "followed-pull": "needs-you", "review-hold-failed": "needs-you",
  "filing-held": "findings-waiting",
  "tracker-full": "health", "workflow-not-starting": "health", "not-starting": "health", "run-frozen": "health", "reviewer-missing": "health", "store-restarted": "health", "dashboard-not-installed": "health", "github-allowance-low": "health", "github-allowance-unread": "health",
  "findings-backlog": "watching", "pressure-cause": "watching", "release-failed": "watching", "scheduled-run-failed": "watching", "scheduled-run-no-machine": "watching", "auto-update-stopped": "watching", "failure-repeats": "watching", "board-load": "watching", "idle-at-prompt": "watching", crashed: "watching", "reviewer-stalled": "watching", "not-merging": "watching", "round-not-done": "watching", "approval-not-covering-head": "watching", "unread-pull": "watching", "queue-held": "watching", "queue-stalled": "watching", "unblocked-idle": "watching", "short-run-waiting": "watching",
  "target-missed": "watching", "ticketless-pull": "watching", "followed-pull-waiting": "watching", stalled: "watching", "long-wait": "watching", "idle-fill-cap": "watching", "pull-conflict": "watching", "pull-red": "watching",
};

const item = (kind: string, reason = "why") => ({ kind, reason });

test("HEY-160: every kind of item is in the lane the plan names, and the table names every kind", () => {
  assert.deepEqual(Object.keys(LANE_OF_KIND).toSorted(compareCodeUnits), [...ATTENTION_KINDS].toSorted(compareCodeUnits));
  for (const kind of ATTENTION_KINDS) assert.equal(laneOf(item(kind)), LANE_OF_KIND[kind], kind);
});

test("HEY-160: a kind this version does not know, which a newer board serves, is watching, and never needs you", () => {
  assert.equal(laneOf(item("a-kind-from-a-newer-board")), "watching");
});

test("HEY-160: a held filing is in needs you when it is held for an escalation item, as the pass words that hold, and waiting otherwise", () => {
  const escalated = "HEY-77's worker found \"ai-server has no jq\" in the escalation list's frozen area: a person decides";
  assert.equal(laneOf(item("filing-held", escalated)), "needs-you");
  assert.equal(laneOf(item("filing-held", "held by the daily cap of 10 agent-filed tickets: would file a defect (found by HEY-77's worker)")), "findings-waiting");
  assert.equal(laneOf(item("filing-held", "held because the tracker is near or at its issue limit: would file a defect")), "findings-waiting");
});

test("HEY-609: a gathered finding read from the signals alone is in the gathered lane, by the words of its hold", () => {
  assert.equal(laneOf(item("filing-held", "A11-1027's worker found \"x\": gathered for a rule, not filed one by one (saved page)")), "gathered");
});

test("HEY-160: an item a source placed itself keeps its lane, whatever its kind", () => {
  assert.equal(laneOf({ ...item("filing-held"), lane: "needs-you" }), "needs-you");
});

test("HEY-160: the counts have a number for each lane, in the lanes' order", () => {
  const counts = countsOf([{ lane: "needs-you" }, { lane: "watching" }, { lane: "watching" }, { lane: "health" }]);
  assert.deepEqual(counts, { "needs-you": 1, "findings-waiting": 0, watching: 2, health: 1, gathered: 0 });
  assert.deepEqual(Object.keys(counts), [...ATTENTION_LANES]);
});
