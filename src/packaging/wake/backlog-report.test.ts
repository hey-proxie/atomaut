import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { handoffBacklog, waitedFor } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import { backlogOf } from "./stand-ins-fixture.ts";

afterEach(() => forgetActivation());

test("ONE DIALECT FOR A WAIT: minutes under the hour, hours above it", () => {
  assert.equal(waitedFor(40 * 60_000), "40 minute(s)");
  assert.equal(waitedFor(0), "0 minute(s)");
  assert.equal(waitedFor(-5), "0 minute(s)", "a clock that went backwards is not a negative wait");
  assert.equal(waitedFor(-2 * 3_600_000), "0 minute(s)",
    "and the magnitude that actually distinguishes the clamp: unclamped this reads -120 minute(s)");
  assert.equal(waitedFor(9.7 * 3_600_000), "9.7h", "the reading this row was filed on");
  assert.equal(waitedFor(60 * 60_000), "1.0h", "and the boundary belongs to hours");
});

test("THE BACKLOG IS A READING PER TARGET: count, oldest, and how many are stale", () => {
  const now = 10 * 60 * 60 * 1000;
  const got = handoffBacklog([...backlogOf("product-manager", 57, { now }),
    ...backlogOf("ceo", 1, { now, gap: 1 })], now);

  assert.equal(got.length, 2, "one row per target, never one per order");
  assert.deepEqual(got.map((b) => b.session), ["product-manager", "ceo"],
    "WORST FIRST: the session whose oldest order has waited longest is the one to look at, and a "
    + "name sort would put `ceo` first");
  assert.equal(got[0].waiting, 57);
  assert.equal(waitedFor(got[0].oldestMs), "9.5h", "57 orders 10 minutes apart");
  assert.equal(got[0].stale, 46, "and how many of them passed the two-hour line");
  assert.equal(got[1].waiting, 1);
  assert.equal(got[1].stale, 0, "a one-minute-old order is the ordinary case");
});

test("equal ages sort by NAME, so the same queue prints the same way twice", () => {
  const now = 1_000_000;
  const same = [{ id: "a", session: "zzz", prompt: "x", queuedAt: now - 5 },
    { id: "b", session: "aaa", prompt: "x", queuedAt: now - 5 }];
  assert.deepEqual(handoffBacklog(same, now).map((b) => b.session), ["aaa", "zzz"]);
  assert.deepEqual(handoffBacklog([...same].toReversed(), now).map((b) => b.session), ["aaa", "zzz"]);
});
