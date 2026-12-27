/**
 * #912: six sessions held standing crons to ask questions one API call answers, so the failures that matter are the ones that would put the org back to sleep or wake all of it.
 * A refused read must never read as quiet: both readers return `null` for a refusal, never `[]`, because a refused `gh` exits non-zero with empty stdout.
 * The positive controls matter as much, because a `decide` that returned `[]` for everything would satisfy every no-order case and wake nobody.
 * The gate remembers a rate-limit refusal for the process, so `beforeEach` must clear it.
 * The wake modules imported below run nothing on import.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { deliver } from "../../wake/fyi-queue/order-delivery.ts";
import { MAX_DELIVERIES } from "../../wake/fyi-delivery-and-limits.ts";
import { escalateStuck } from "../../wake/merge-queue-wait/stuck-escalation.ts";
import { seedWorld, noGh } from "../work-gate/gate-builders-fixture.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * THE FIXTURE ITSELF: two DIFFERENT causes, on two DIFFERENT rows, both at the delivery cap in the SAME
 * run. `escalateStuck` and `stuckRowOf`'s own tests already prove ONE stuck cause labels ONE row; what
 * neither proved is what happens to TWO, when the reason they are both stuck is one shared connectivity
 * failure rather than two genuinely unrelated rows.
 */
const CAPPED_CAUSES = [
  { session: "ceo", causeKey: "ceo/lane-backlog-unpromoted/row-101", prompt: "row #101 is not promoted" },
  { session: "ceo", causeKey: "ceo/org-stalled/row-102", prompt: "row #102 is stalled" },
];

const bothAtCap = () => new Map(CAPPED_CAUSES.map((o) => [o.causeKey, MAX_DELIVERIES]));

test("#2685 BEFORE: two causes capped for a shared reason still escalate as two, absent an outage reading", () => {
  const { stuck, outaged } = deliver(CAPPED_CAUSES, { agents: [], roster: [] }, { counts: bothAtCap() });
  assert.equal(stuck.length, 2, "TODAY's shape: every capped cause is its own stuck entry");
  assert.deepEqual(outaged, [], "nothing here recognises them as sharing one cause");

  const world = seedWorld();
  for (const number of [101, 102]) world.rows.set(number, fakeRow(world, number));
  const labelled = escalateStuck(stuck, { run: noGh, log: () => {} });
  assert.deepEqual(labelled, [101, 102], "TWO rows labelled answer:ceo for what may be one shared outage");
  assert.deepEqual(world.rows.values().map((row) => row.labels).toArray(), [["answer:ceo"], ["answer:ceo"]]);
});
