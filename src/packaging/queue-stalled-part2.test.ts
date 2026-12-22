/**
 * Split out of `src/packaging/queue-stalled.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { ejectionQueryArgs } from "../pr-armed-state.ts";
import { readEjections } from "../work-gate/causes/pr-ejected.ts";
import { decide } from "../work-gate/tick/tick-decisions-and-flags.ts";
import { stallReasonOf, STALL_REASON } from "../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetActivation } from "../plugins/active.ts";

import { EJECTED_16, GREEN_16, fakeGh } from "./queue-stalled.test.support.ts";

afterEach(() => forgetActivation());

test("#3019 done-when 1, the ORDER: it goes to the PR's owner, names the failed run and its subtests, and is NOT pr-green-unarmed", () => {
  const split = readEjections([16], fakeGh({ "16": EJECTED_16 }));
  const ejection = split?.ejections.get(16);
  assert.deepEqual(ejection, { removedAt: "2026-10-02T13:15:05Z", runId: 37011501222,
    failingTests: ["#2174: work-gate.ts loads in a tree with NO node_modules", "the count of non-test files carrying the literal"] },
  "the run is the newest failed merge_group run no later than the removal (13:12:50Z, not the 13:09:54Z one)");
  const pr = { ...GREEN_16, armed: false, ejection };
  assert.equal(stallReasonOf(pr, ["gate"]), STALL_REASON.EJECTED);
  assert.equal(stallReasonOf({ ...pr, ejection: undefined }, ["gate"]), STALL_REASON.UNARMED, "THE CONTROL: without the stamp it is `unarmed` as before");
  const orders = decide({ prs: [pr], readyRows: [], required: ["gate"], unarmed: split?.unarmed }) as { session: string, cause: string, prompt: string }[];
  const [order, ...rest] = orders.filter((o) => o.cause === "pr-checks-failing" || o.cause === "pr-green-unarmed");
  assert.ok(orders.length > 0, "THE CONTROL on the population: the PR was ordered at all, so `rest` below is not empty for want of an order");
  assert.deepEqual(rest, [], "one order, and none of it is pr-green-unarmed");
  assert.equal(order?.cause, "pr-checks-failing");
  assert.equal(order?.session, "worker-16", "the PR's owner (`ownerOfPr`), never product-manager");
  assert.match(order?.prompt ?? "", /run 37011501222/);
  assert.match(order?.prompt ?? "", /#2174: work-gate\.ts loads in a tree with NO node_modules/);
  assert.match(order?.prompt ?? "", /RE-ARMING IT WITHOUT A PUSH WILL FAIL THE SAME WAY/);
});

test("#3019 the order says so when the run or the subtests could not be read, and never invents them", () => {
  const unreadable = fakeGh({ "16": EJECTED_16 }, { runs: "throw" });
  const ejection = readEjections([16], unreadable)?.ejections.get(16);
  assert.deepEqual(ejection, { removedAt: "2026-10-02T13:15:05Z", runId: null, failingTests: null });
  const orders = decide({ prs: [{ ...GREEN_16, armed: false, ejection }], readyRows: [], required: ["gate"] }) as { cause: string, prompt: string }[];
  const order = orders.find((o) => o.cause === "pr-checks-failing");
  assert.match(order?.prompt ?? "", /run id could NOT be read/);
  assert.match(order?.prompt ?? "", /failing subtests could NOT be read/);
});

test("#3019 the query names the three things the reading depends on", () => {
  const query = ejectionQueryArgs({ number: 16, repo: "a11ign/agent-org" }).join(" ");
  for (const needle of ["REMOVED_FROM_MERGE_QUEUE_EVENT", "PULL_REQUEST_COMMIT", "HEAD_REF_FORCE_PUSHED_EVENT", "reason"]) {
    assert.ok(query.includes(needle), `without ${needle} the reading cannot tell an ejection from a push or a manual dequeue`);
  }
});
