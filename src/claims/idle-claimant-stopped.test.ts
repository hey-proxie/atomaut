import assert from "node:assert/strict";
import { test } from "node:test";
import { idleClaimantReading, isStoppedHolder } from "./idle-claimant.ts";

const T0 = Date.parse("2026-10-10T09:00:00Z");
const STANDING = [{ label: "ceo", status: "done" }, { label: "orchestrator", status: "done" }];
const listing = (workers: Record<string, string>) => [...STANDING, ...Object.entries(workers).map(([label, status]) => ({ label, status }))];

test("`canary-hour` is a field the idle reading names: a holder whose wait kind is the canary's reads waiting with that field", () => {
  assert.deepEqual(idleClaimantReading({ session: "worker-9", built: true, waitKinds: ["canary-hour"] }, { now: T0, agents: listing({ "worker-9": "idle" }), idleSince: null }),
    { kind: "waiting", fields: ["canary-hour"] });
});

test("a stopped holder is told apart by its facts: it built something and has no open pull request", () => {
  assert.equal(isStoppedHolder({ built: true, prs: [] }), true);
  assert.equal(isStoppedHolder({ built: true }), true);
  assert.equal(isStoppedHolder({ built: true, prs: [{ number: 1 }] as never }), false);
  assert.equal(isStoppedHolder({ built: false, prs: [] }), false);
  assert.equal(isStoppedHolder({ prs: [] }), false, "a caller that does not say is N's, as it was");
});
