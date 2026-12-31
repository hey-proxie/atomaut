/** Nothing here calls `LIVE_SESSIONS`, which reaches `gh`. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { decideClaim } from "../../row-claim/claim-writes/claim-decision-and-label-writes.ts";
import { laneReason, runnerReason } from "../../row-claim/eligibility/runner-rule.ts";
import { ROUTED_TO } from "../../work-gate/vocabulary.ts";
import type { RefusedClaim } from "../index.types.ts";

test("no runner: label at all raises nothing -- the common case", () => {
  assert.equal(runnerReason(["backlog", "ready"], "worker-judge"), null);
});

test("#444's own acceptance shape: a reserved row refuses a different session by name", () => {
  const reason = runnerReason(["backlog", "ready", "runner:worker-audit"], "worker-judge");
  assert.ok(reason);
  assert.match(reason as string, /worker-audit/);
});

test("the NAMED runner is admitted -- the reservation is not a lock against everyone", () => {
  assert.equal(runnerReason(["backlog", "ready", "runner:worker-audit"], "worker-audit"), null);
});

test("more than one runner label: any one matching admits the asker", () => {
  assert.equal(runnerReason(["runner:worker-audit", "runner:orchestrator"], "orchestrator"), null);
});

test("more than one runner label, none matching: both are named in the refusal", () => {
  const reason = runnerReason(["runner:worker-audit", "runner:orchestrator"], "worker-judge");
  assert.match(reason as string, /worker-audit/);
  assert.match(reason as string, /orchestrator/);
});

test("#444's literal acceptance script, run against decideClaim itself", () => {
  const decision = decideClaim(["backlog", "ready", "runner:worker-audit"], "worker-judge");
  assert.equal(decision.proceed, false);
  assert.match((decision as RefusedClaim).reason, /worker-audit/);

  const own = decideClaim(["backlog", "ready", "runner:worker-audit"], "worker-audit");
  assert.equal(own.proceed, true);
});

test("a runner: reservation on a row NOT YET claimed still refuses -- #324's own shape", () => {
  const decision = decideClaim(["backlog", "ready", "runner:worker-audit"], "dispatcher");
  assert.equal(decision.proceed, false);
});

test("MUTATION target: removing the runner clause from decideClaim must be exactly what this test catches", () => {
  const decision = decideClaim(["runner:worker-audit"], "worker-judge");
  assert.equal(decision.proceed, false, "a row with ONLY a runner: label (no in-progress) must still refuse a "
    + "non-runner session -- if this passes, the runner clause has been removed or short-circuited");
});

test("lane:any reserves nothing, even when a session is called `any`", () => {
  assert.equal(laneReason(["ready", "lane:any"], "worker-judge", { liveSessions: ["any", "ceo"] }), null);
  assert.ok(laneReason(["ready", "lane:any", "lane:ceo"], "worker-judge", { liveSessions: ["any", "ceo"] })?.startsWith("this row is in ceo's lane"), "CONTROL: a named owner beside it still does");
});

/** A `fleet-gated` row with a `lane:` label: any member of its routed pool may claim it, and the shipped pool is `orchestrator` alone. */
const captureRow = ["backlog", "ready", "fleet-gated", "lane:orchestrator"];
/** A two-member pool, the only input that lets the pool exemption fire, since the shipped pool has one name. */
const twoNamePool = ["orchestrator", "worker-capture"];

test("#2506: a fleet-gated capture row is refused to worker-capture, naming orchestrator", () => {
  const reason = laneReason(captureRow, "worker-capture");
  assert.ok(reason, "worker-capture is retired and no longer in the pool, so orchestrator's lane label refuses it");
  assert.match(reason as string, /orchestrator/);
  assert.equal(decideClaim(captureRow, "worker-capture").proceed, false);
});

test("#1828: orchestrator itself is unaffected -- still claimable exactly as before", () => {
  assert.equal(laneReason(captureRow, "orchestrator"), null);
  assert.equal(decideClaim(captureRow, "orchestrator").proceed, true);
});

function assertRefusedOutsideThePool(outsider: string): void {
  const reason = laneReason(captureRow, outsider);
  assert.ok(reason, `${outsider} must still be refused a fleet-gated row -- it is not in the routed pool`);
  assert.match(reason as string, /orchestrator/);
  assert.equal(decideClaim(captureRow, outsider).proceed, false);
}

test("#2506: the pool is one name -- every other session, a generic spare included, is refused", () => {
  for (const outsider of ["worker-judge", "worker-tooling", "worker-9"]) {
    assertRefusedOutsideThePool(outsider);
  }
});

test("#1828 TWO-NAME POOL: the exemption fires for a member of the pool and only for one", () => {
  assert.equal(laneReason(captureRow, "worker-capture", { pool: twoNamePool }), null,
    "a second pool member is admitted to the lane the other one's label names");
  assert.ok(laneReason(captureRow, "worker-9", { pool: twoNamePool }),
    "and a session outside the two-name pool is still refused");
});

test("#1828 TWO-NAME POOL, MUTATION target: without `fleet-gated` on the row, the exemption must not fire", () => {
  assert.ok(laneReason(["ready", "lane:orchestrator"], "worker-capture", { pool: twoNamePool }),
    "a pool member must still be refused an orchestrator lane row that is not fleet-gated");
});

test("#1828: a lane:ceo row is untouched -- ceo is not in any ROUTED_TO pool", () => {
  assert.ok(laneReason(["ready", "fleet-gated", "lane:ceo"], "orchestrator"),
    "orchestrator is not ceo, and ceo owns this lane regardless of the fleet-gated label");
  assert.ok(laneReason(["ready", "fleet-gated", "lane:ceo"], "worker-capture", { pool: twoNamePool }),
    "and a two-name pool does not change that for a member of it");
});

test("#1828: ROUTED_TO['fleet-gated'] is read directly, so this suite and the pool cannot drift", () => {
  assert.deepEqual(ROUTED_TO["fleet-gated"], ["orchestrator"]);
});
