import assert from "node:assert/strict";
import { test } from "node:test";
import { STALL_INTERVAL_MS } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { IDLE_CLAIMANT_MINUTES, STOPPED_CLAIMANT_MINUTES, WAIT_FIELDS, idleClaimantReading, isStoppedHolder, stoppedNudgePrompt } from "./idle-claimant.ts";

const MIN = 60_000;
const T0 = Date.parse("2026-10-10T09:00:00Z");
const STOPPED_MINUTES = STOPPED_CLAIMANT_MINUTES;
const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];
const listing = (workers: Record<string, string>) => [...STANDING, ...Object.entries(workers).map(([label, status]) => ({ label, status }))];

test("the figure is the row's: measured, at most 10 minutes, below the 30-minute idle clock, which stays beside the 120-minute no-progress clock", () => {
  assert.equal(STOPPED_MINUTES, 10);
  assert.ok(STOPPED_MINUTES <= 10 && STOPPED_MINUTES < IDLE_CLAIMANT_MINUTES);
  assert.equal(IDLE_CLAIMANT_MINUTES, 30, "N is the chairman's 30 (a11ign#4957 cause 3, agent-org#860)");
  assert.equal(STALL_INTERVAL_MS, 120 * MIN, "and so is the no-progress clock");
});

test("`canary-hour` is a field the idle reading names: a holder whose wait kind is the canary's reads waiting with that field", () => {
  assert.deepEqual(idleClaimantReading({ session: "worker-9", built: true, waitKinds: ["canary-hour"] }, { now: T0, agents: listing({ "worker-9": "idle" }), idleSince: null }),
    { kind: "waiting", fields: ["canary-hour"] });
});

test("the order is told apart by its facts: isStoppedHolder is the one definition the reading and the text both ask", () => {
  assert.equal(isStoppedHolder({ built: true, prs: [] }), true);
  assert.equal(isStoppedHolder({ built: true }), true);
  assert.equal(isStoppedHolder({ built: true, prs: [{ number: 1 }] as never }), false);
  assert.equal(isStoppedHolder({ built: false, prs: [] }), false);
  assert.equal(isStoppedHolder({ prs: [] }), false, "a caller that does not say is N's, as it was");
  const text = stoppedNudgePrompt({ row: 4001, branch: "agent/x-4001", idleMinutes: 10, releaseMinutes: 45, canRelease: true });
  const rowFields = Object.values(WAIT_FIELDS).filter((w) => w.on === "row");
  for (const field of rowFields) assert.ok(text.includes(field.spelling), `spells ${field.spelling}`);
  assert.match(text, /RELEASED/);
  assert.doesNotMatch(stoppedNudgePrompt({ row: 4001, branch: null, idleMinutes: 10, releaseMinutes: 45, canRelease: false }), /RELEASED/);
});
